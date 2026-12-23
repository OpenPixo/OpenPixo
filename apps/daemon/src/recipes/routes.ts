import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { skillFitsEngine } from '../game/default-skills.js';
import type { Express, NextFunction, Request, Response } from 'express';
import { gamePlanIsPending, isLocalRecipe, PRODUCT_CLI_NAME, recipeActsOnResultOf, RecipeAdoptRequestSchema, RecipeQuoteRequestSchema, RecipeRunRequestSchema, resolveLocalizedText, type CharacterUpdateRequest, type EngineProfile, type RecipeCodeRunResponse, type RecipeDetail, type RecipeQuoteRequest, type RecipeRun, type RecipeRunListResponse, type RecipeRunQuote, type RecipeRunRequest } from '@openpixo/contracts';
import { getProject } from '../db.js';
import { ensureProject, resolveProjectDir } from '../projects.js';
import { readMaskedConfig } from '../media/config.js';
import type { HttpDeps, PathDeps, ResourceDeps } from '../server-context.js';
import type { RecipeExecutorDeps } from './executor.js';
import type { AuthorizeProjectRequest, AuthorizeProjectToolRequest } from '../projects/project-access.js';
import { publicErrorMessage } from '../http/api-errors.js';
import { sendValidatedFile } from '../http/send-file.js';
import { bearerTokenFromRequest } from '../http/tool-request-auth.js';
import { requireUserApproval, sendRunStarted, UNSIGNED_WHILE_RUNNING_MESSAGE } from '../http/user-approval.js';
import { toolTokenRegistry, type ToolTokenGrant } from '../tool-tokens.js';
import type { ArtBudgetLedger } from '../game/art-budget.js';
import { planHostedRequest, prepareAgentHostedRequest, type AgentHostedRequest } from '../game/art-budget-spend.js';
import { accountError } from '../account/errors.js';
import type { MediaModel } from '../media/models.js';
import type { OpenPixoHostedMedia } from '../media/openpixo-hosted.js';
import { resolveProjectExtensions } from '../services/project-extensions.js';
import { discoverRecipes, findRecipe, recipeSummaries, resolveRecipeExamplePicture } from './catalog.js';
import { ALL_GAMES, STAGED_RECIPE_SOURCE, RecipeExecutor, RecipeSpendRefused, prepareRecipe, type PreparedRecipe, type RecipeHostedSpending, type RecipePricingInput, type RecipePlan, type RunScope } from './executor.js';
import { configuredRecipeProviders, hostedRecipeModelIds, LOCAL_RECIPE_MODEL, modelsForRecipe, RecipeNoModelError, selectRecipeModel } from './models.js';
import { createCharacter, deleteCharacter, getCharacter, listCharacters, updateCharacter } from './characters.js';
import { renderRecipeTemplate } from './template.js';
import { resolveArtStyleForGeneration } from '../styles/service.js';
import { gameLookFromMetadata, type RecipeLook } from './game-look.js';
import { registerGenerateRoutes } from './generate-routes.js';
import { GAME_PLAN_NOT_APPROVED } from '../http/project-caller.js';
import { GENERATE_AREA_DIR, assertNoGameRequest, pictureType, saveGenerateReference } from './generate-area.js';
import { imageRefFromBytes } from '../media/index.js';
import { NOOP_GAME_FUNNEL, recipeCandidatesAdoptedProperties, recipeRunSettledProperties, type GameFunnelRecorder } from '../game/game-funnel.js';

export interface RecipeRoutesDeps {
  db: RecipeExecutorDeps['db'];
  paths: Pick<PathDeps, 'RUNTIME_DATA_DIR' | 'PROJECT_ROOT' | 'PROJECTS_DIR' | 'USER_SKILLS_DIR' | 'SKILLS_DIR'> & { BUNDLED_PLUGINS_DIR: string };
  http: HttpDeps;
  authorizeProjectRequest: AuthorizeProjectRequest;
  authorizeProjectToolRequest: AuthorizeProjectToolRequest;
  mediaTasks: RecipeExecutorDeps['mediaTasks'];
  resources: Pick<ResourceDeps, 'listAllSkills'>;
  /** What lets a recipe pay a hosted model, from the art budget or at a price the user confirmed; without it recipes never spend. */
  artBudget?: {
    ledger: ArtBudgetLedger;
    openpixoHosted: OpenPixoHostedMedia;
    hasSession: () => Promise<boolean>;
    availableCredits: () => Promise<number>;
  } | undefined;
  /** The image model the user picked for every agent (`agentImageModel`); image recipes try it first. */
  readAgentImageModel?: () => Promise<string | undefined>;
  /** Counts finished runs and kept candidates, with the user's consent; absent in tests. */
  gameFunnel?: GameFunnelRecorder;
}

/** A price the user was shown for every candidate of one run, held until it is spent or expires. */
interface HeldRecipeQuote {
  styleImage?: PreparedRecipe['styleImage'];
  /** The game it was priced for, or null for a run with no game; a run elsewhere cannot spend it. */
  projectId: string | null;
  /** The request it priced, in canonical form; a run must ask for exactly this. */
  key: string;
  snapshot: string;
  credits: number;
  available: number;
  model: MediaModel;
  requests: AgentHostedRequest[];
  expiresAt: number;
  /** The run this price paid for; asking again returns it instead of starting another. */
  started?: Promise<RecipeRun> | undefined;
}
/** How long a spent price still answers with its run, so a retried request finds it. */
const SPENT_QUOTE_KEPT_MS = 60 * 60 * 1000;

/** Same request, same string, whatever order its object keys came in. */
function canonical(value: unknown): string {
  const sort = (item: unknown): unknown => Array.isArray(item) ? item.map(sort)
    : item && typeof item === 'object' ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, sort(entry)])) : item;
  return JSON.stringify(sort(value));
}
const quotedRequest = (request: RecipeRunRequest) => { const { quoteId: _quote, selectionId: _selection, conversationId: _conversation, agentId: _agent, ...rest } = request; return createHash('sha256').update(canonical(rest)).digest('hex'); };

/** Hold hashes, never raw prompts or files. Image order, defaults and output all affect consent. */
function recipeSnapshot(plan: RecipePlan, model: MediaModel, root: string): string {
  const { resolvedImageRefs, ...pricing } = plan.pricing;
  const digests = resolvedImageRefs?.map(ref => createHash('sha256').update(ref.dataUrl).digest('hex'));
  return createHash('sha256').update(canonical({ root, provider: model.provider, id: model.id,
    count: plan.count, output: plan.output, steps: plan.steps, pricing, digests, style: plan.prepared.styleImage })).digest('hex');
}

/** The request body a hosted candidate is shaped and priced from: only its shape is read. */
function hostedBody(pricing: RecipePricingInput) {
  return { images: pricing.references, ...(pricing.aspect ? { aspect: pricing.aspect } : {}), ...(pricing.resolution ? { resolution: pricing.resolution } : {}), ...(pricing.background ? { background: pricing.background } : {}),
    ...(pricing.voice !== undefined ? { voice: pricing.voice } : {}), ...(pricing.duration !== undefined ? { duration: pricing.duration } : {}) };
}

/**
 * Where a run happens: a game (`id`, its record and folder), or no game (`id` null), whose
 * folder is the daemon's generate area. `grant` is an agent's token, which only a game has.
 */
export interface RunTarget {
  id: string | null;
  value: NonNullable<ReturnType<typeof getProject>> | null;
  grant: ToolTokenGrant | null;
  root: string;
}

/** What the per-game routes and the 鐢熸垚 page's `/api/generate/*` routes share. */
export interface RecipeRunHandlers {
  executor: RecipeExecutor;
  http: HttpDeps;
  fail(res: Response, error: unknown): void;
  /** A game the request may read or write, with its folder; sends the refusal and returns null otherwise. */
  game(req: Request, res: Response, write: boolean, id: string): Promise<RunTarget | null>;
  /** No game: refuses an agent's token, and a write from anywhere but the local app or CLI. */
  noGame(req: Request, res: Response, write: boolean): Promise<RunTarget | null>;
  /** True when the request carries an agent's token (sends a refusal for a bad one and returns null). */
  agentGrant(req: Request, res: Response): ToolTokenGrant | null | undefined;
  quote(target: RunTarget, request: RecipeQuoteRequest, req: Request, res: Response): Promise<void>;
  run(target: RunTarget, request: RecipeRunRequest, req: Request, res: Response, next: NextFunction): Promise<void>;
  list(scope: RunScope, query: Request['query']): Promise<RecipeRunListResponse>;
  generateRoot: string;
  /** Records which candidates were kept; never throws. */
  adopted(req: Request, run: RecipeRun, candidateIds: readonly string[]): void;
}

export function registerRecipeRoutes(app: Express, ctx: RecipeRoutesDeps): RecipeExecutor {
  const quotes = new Map<string, HeldRecipeQuote>();
  const pruneQuotes = () => {
    const now = Date.now();
    for (const [key, held] of quotes) if (held.expiresAt + (held.started ? SPENT_QUOTE_KEPT_MS : 0) <= now) quotes.delete(key);
  };
  const heldQuote = (id: string): HeldRecipeQuote | undefined => { pruneQuotes(); return quotes.get(id); };
  const funnel = ctx.gameFunnel ?? NOOP_GAME_FUNNEL;
  const executor = new RecipeExecutor({ runtimeDataDir: ctx.paths.RUNTIME_DATA_DIR, projectRoot: ctx.paths.PROJECT_ROOT, db: ctx.db, mediaTasks: ctx.mediaTasks,
    onRunSettled: run => funnel.record(null, 'recipe_run_settled', recipeRunSettledProperties(run, Date.now())),
    // A paid job a restart interrupted is followed back into its run.
    hosted: ctx.artBudget?.openpixoHosted });
  const adopted = (req: Request, run: RecipeRun, candidateIds: readonly string[]) =>
    funnel.record(req, 'recipe_candidates_adopted', recipeCandidatesAdoptedProperties(run, candidateIds, Date.now()));
  void executor.initialized.catch(error => console.error('[recipes] Initialization failed', error));
  const catalog = () => discoverRecipes(ctx.paths.BUNDLED_PLUGINS_DIR);
  const generateRoot = path.join(ctx.paths.RUNTIME_DATA_DIR, GENERATE_AREA_DIR);
  const { requireLocalDaemonRequest, sendApiError, isLocalSameOrigin, resolvedPortRef } = ctx.http;
  function fail(res: Response, error: unknown): void {
    if (error instanceof RecipeSpendRefused) { sendApiError(res, error.status, error.code, error.message); return; }
    const code = (error as NodeJS.ErrnoException).code;
    sendApiError(res, error instanceof RecipeNoModelError ? 409 : code === 'ENOENT' ? 404 : code === 'EEXIST' ? 409 : 400,
      error instanceof RecipeNoModelError ? error.code : 'RECIPE_INVALID', publicErrorMessage(error));
  }
  function mediaGrant(req: Request, res: Response): ToolTokenGrant | null | undefined {
    const token = bearerTokenFromRequest(req);
    if (!token?.startsWith('pixott_')) return undefined;
    // Recipes reuse the media generation capability, which already permits generation and project writes.
    const result = toolTokenRegistry.validate(token, { operation: 'media:generate', endpoint: '/api/tools/media/generate' });
    if (!result.ok) { sendApiError(res, 403, result.code, result.message); return null; }
    return result.grant;
  }
  async function game(req: Request, res: Response, write: boolean, id: string): Promise<RunTarget | null> {
    const grant = mediaGrant(req, res); if (grant === null) return null;
    if (grant && grant.projectId !== id) { sendApiError(res, 403, 'FORBIDDEN', 'Project does not match tool token'); return null; }
    const value = getProject(ctx.db, id);
    if (!value) { sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found'); return null; }
    const options = write ? { mode: 'write' as const, capability: 'writeFiles' as const } : { mode: 'read' as const };
    if (grant) { if (!await ctx.authorizeProjectToolRequest(res, id, options)) return null; }
    else {
      if (write && !isLocalSameOrigin(req, resolvedPortRef.current)) { sendApiError(res, 403, 'FORBIDDEN', 'local origin required'); return null; }
      if (!await ctx.authorizeProjectRequest(req, res, id, options)) return null;
    }
    // A managed project gets its folder on its first write; a run, a quote or an adopt may be that first write.
    const root = write ? await ensureProject(ctx.paths.PROJECTS_DIR, id, value.metadata) : resolveProjectDir(ctx.paths.PROJECTS_DIR, id, value.metadata);
    return { id, value, grant: grant ?? null, root: root as string };
  }
  async function noGame(req: Request, res: Response, write: boolean): Promise<RunTarget | null> {
    const grant = mediaGrant(req, res); if (grant === null) return null;
    // An agent makes art for the game it is working on, from that game's art budget.
    if (grant) { sendApiError(res, 403, 'FORBIDDEN', 'An agent\'s token makes art only for its own game.'); return null; }
    if (write && !isLocalSameOrigin(req, resolvedPortRef.current)) { sendApiError(res, 403, 'FORBIDDEN', 'local origin required'); return null; }
    await mkdir(generateRoot, { recursive: true });
    return { id: null, value: null, grant: null, root: generateRoot };
  }
  const project = (req: Request, res: Response, write: boolean) => game(req, res, write, String(req.params.id));
  const engineOf = (target: RunTarget): EngineProfile | null | undefined => target.value?.metadata?.engineProfile;
  /**
   * An action recipe run on a result that is not saved yet (`sourceCandidate`): the result's
   * final picture becomes the recipe's `source` input. For a game, the source is a virtual name
   * tied to the staged bytes. Never open or create hidden user files to deliver a staged picture;
   * with no game it is an uploaded 生成 reference. An agent reaches only its own game's results.
   */
  async function withSource<T extends RecipeQuoteRequest>(target: RunTarget, request: T): Promise<T> {
    const source = request.sourceCandidate;
    if (!source) return withToolName(request);
    const recipe = findRecipe(catalog(), request.recipeId).manifest.pixo!.recipe!;
    if (!recipe.acts || !recipe.inputs.some(input => input.name === 'source' && input.type === 'image-ref')) throw new Error('Only an action recipe that takes a picture can act on a result');
    const scope: RunScope = target.grant ? target.id : ALL_GAMES;
    const made = await executor.get(scope, source.runId);
    if (!recipeActsOnResultOf(recipe.acts, made.recipeId)) throw new Error(`This action works only on results of ${(recipe.acts.recipes ?? []).join(', ')}`);
    const candidate = made.candidates.find(item => item.id === source.candidateId);
    const index = candidate && !candidate.error ? candidate.stagedFiles.map(file => file.mime.startsWith('image/')).lastIndexOf(true) : -1;
    if (index < 0) throw Object.assign(new Error('That result has no picture to act on'), { code: 'ENOENT' });
    const { file } = await executor.stagedFile(scope, source.runId, source.candidateId, index);
    const info = await stat(file);
    if (!info.isFile() || info.nlink > 1) throw new Error('The staged picture is no longer available.');
    const bytes = await readFile(file);
    let ref: string;
    if (target.id === null) ref = (await saveGenerateReference(target.root, bytes)).ref;
    else {
      const type = pictureType(bytes);
      if (!type) throw new Error('That result is not a PNG, JPEG or WebP picture');
      ref = `.openpixo/sources/${createHash('sha256').update(bytes).digest('hex')}.${type.ext}`;
    }
    // A tool's result keeps the name of what it was made from, so its file sits beside that one.
    const madeName = [made.inputs.name, made.inputs.setName].find((value): value is string => typeof value === 'string' && value.length > 0)
      ?? made.recipeId.slice(made.recipeId.lastIndexOf('/') + 1);
    const named = recipe.inputs.some(input => input.name === 'name') && request.inputs?.name === undefined ? { name: madeName } : {};
    return { ...request, inputs: { ...request.inputs, ...named, source: ref },
      [STAGED_RECIPE_SOURCE]: imageRefFromBytes(ref, file, bytes) };
  }
  /** An action run on a saved picture is named after that picture's file, unless the request names it. */
  function withToolName<T extends RecipeQuoteRequest>(request: T): T {
    const recipe = findRecipe(catalog(), request.recipeId).manifest.pixo?.recipe;
    const source = request.inputs?.source;
    if (!recipe?.acts || !recipe.inputs.some(input => input.name === 'name') || request.inputs?.name !== undefined || typeof source !== 'string') return request;
    const base = path.posix.basename(source.replaceAll('\\', '/'), path.posix.extname(source));
    // An uploaded picture is named by its hash; its result gets a short name from it.
    return { ...request, inputs: { ...request.inputs, name: /^[a-f0-9]{64}$/u.test(base) ? `picture_${base.slice(0, 8)}` : base } };
  }
  /** The recipe a request names, refused where it cannot run: the wrong engine, or no game for code or a character. */
  function recipeFor(target: RunTarget, request: RecipeQuoteRequest): RecipeDetail {
    const detail = findRecipe(catalog(), request.recipeId);
    const recipe = detail.manifest.pixo!.recipe!;
    const engine = engineOf(target);
    if (!recipe.engines.includes('any') && !recipe.engines.includes(engine?.engine ?? 'unknown')) throw new Error('Recipe does not support this project engine');
    if (target.id === null) assertNoGameRequest(detail, request);
    return detail;
  }
  /**
   * The hosted models a recipe may use: once every own tool is out, or first when the
   * user picked credits as their image model (`selectRecipeModel`). For an
   * agent, only while the art budget can pay, by the same test the run's prompt uses.
   * For the user, whenever they are signed in: the run then needs a price they
   * confirmed (`鈥?quote`).
   */
  async function hostedFallback(detail: RecipeDetail, target: RunTarget, hasReferences: boolean): Promise<string[]> {
    const recipe = detail.manifest.pixo!.recipe!;
    if (!ctx.artBudget || recipe.surface === 'code') return [];
    if (target.grant) {
      const budget = ctx.artBudget.ledger.read(target.id!);
      if (!budget || budget.limitCredits === 0 || budget.remainingCredits <= 0) return [];
    }
    if (!await ctx.artBudget.hasSession().catch(() => false)) return [];
    return hostedRecipeModelIds(recipe, hasReferences);
  }
  /** Prices and reserves each candidate as an agent's own hosted request would be. */
  function hostedSpending(target: RunTarget, grant: ToolTokenGrant, service: string, surface: string): RecipeHostedSpending {
    const { ledger, openpixoHosted } = ctx.artBudget!;
    return {
      kind: 'budget',
      media: openpixoHosted,
      prepare: input => prepareAgentHostedRequest({ ledger, hosted: openpixoHosted, grant, projectId: target.id!,
        metadata: target.value?.metadata, projectDir: target.root, service, surface, prompt: input.prompt,
        // The executor resizes without pixel-art resampling, so it is priced that way too.
        pixelArt: false, body: hostedBody(input), resolvedImageRefs: input.resolvedImageRefs, variant: input.variant }),
      releaseIfNeverSubmitted: requestId => ledger.releaseIfNeverSubmitted(requestId),
    };
  }
  /** The model a media recipe run would use, by the same rule the run itself applies. */
  async function chooseModel(detail: RecipeDetail, target: RunTarget, request: RecipeRunRequest, engine: EngineProfile | null | undefined, look: RecipeLook | null) {
    const recipe = detail.manifest.pixo!.recipe!;
    // A local tool runs on this computer whatever is configured, and is never paid.
    if (isLocalRecipe(recipe)) {
      if (request.model && request.model !== LOCAL_RECIPE_MODEL.id) throw new Error('A local tool runs on this computer; it takes no model');
      return { model: LOCAL_RECIPE_MODEL, hosted: [] as string[], prepared: undefined };
    }
    const config = await readMaskedConfig(ctx.paths.PROJECT_ROOT);
    const prepared = await prepareRecipe(detail, target.root, request, engine, look);
    const hosted = await hostedFallback(detail, target, prepared.references.length > 0);
    const override = prepared.styleImage && request.model === 'openpixo-image' ? 'openpixo-image-edit' : request.model;
    const picked = recipe.surface === 'image' ? await ctx.readAgentImageModel?.().catch(() => undefined) : undefined;
    const model = selectRecipeModel(recipe, modelsForRecipe(recipe), configuredRecipeProviders(config, process.env.NODE_ENV === 'test'),
      override, hosted, prepared.styleImage ? prepared.references.length : 0,
      picked ? { id: picked, references: prepared.references.length } : undefined);
    return { model, hosted, prepared };
  }
  /**
   * The look an image recipe is made in (`recipes/game-look.ts`). With no game there is no
   * game style to fall back to: only a style the request names. In a game, the user's own
   * look from Game setup fills a style slot the request left empty.
   */
  const lookFor = async (detail: RecipeDetail, target: RunTarget, request: RecipeRunRequest): Promise<RecipeLook | null> => {
    if (detail.manifest.pixo!.recipe!.surface !== 'image') return null;
    const artStyle = await resolveArtStyleForGeneration(ctx.db, ctx.paths.PROJECT_ROOT, target.id ?? undefined, target.id === null ? request.styleId ?? null : request.styleId);
    if (target.id === null) return { artStyle };
    return { artStyle, inGame: true, ...gameLookFromMetadata(target.value?.metadata ?? getProject(ctx.db, target.id)?.metadata) };
  };

  // Prices every candidate of a run for the user to confirm. Nothing is spent here. Only the
  // local UI or the user's own CLI may ask: an agent's recipes are paid from the art budget.
  async function quote(target: RunTarget, request: RecipeQuoteRequest, req: Request, res: Response): Promise<void> {
    if (target.grant) { sendApiError(res, 403, 'GENERATION_CONFIRMATION_REQUIRED', 'An agent\'s recipes are paid from the art budget; only the user confirms a price.'); return; }
    request = await withSource(target, request);
    const detail = recipeFor(target, request);
    const recipe = detail.manifest.pixo!.recipe!;
    if (recipe.surface === 'code') throw new Error('A code recipe starts an agent run and has no price here');
    const engine = engineOf(target);
    const look = await lookFor(detail, target, request);
    const { model, prepared } = await chooseModel(detail, target, request, engine, look);
    const plan = await executor.plan(detail, target.root, request, model, engine, look, prepared);
    const { styleImage } = plan.prepared;
    const style = styleImage ? { styleReference: styleImage.path } : {};
    const snapshot = recipeSnapshot(plan, model, target.root);
    if (model.provider !== 'openpixo') {
      const selectionId = isLocalRecipe(recipe) ? null : randomUUID();
      if (selectionId) {
        pruneQuotes();
        quotes.set(selectionId, { projectId: target.id, key: quotedRequest(request), model, requests: [],
          snapshot, credits: 0, available: 0, expiresAt: Date.now() + 15 * 60_000, styleImage });
      }
      const body: RecipeRunQuote = { paid: false, model: { provider: model.provider, id: model.id }, count: plan.count,
        ...(selectionId ? { selectionId } : {}), ...style };
      res.json(body);
      return;
    }
    // The user's own price: the desktop app's signature, or no agent run anywhere.
    const approval = await requireUserApproval(req, res, ctx.http, { action: 'recipe-quote', projectId: target.id, refusal: 'Only the user can ask for a price.' });
    if (!approval) return;
    const { openpixoHosted } = ctx.artBudget!;
    const requests: AgentHostedRequest[] = [];
    const candidates: Array<{ credits: number }> = [];
    let available = Number.POSITIVE_INFINITY;
    let expiresAt = Number.POSITIVE_INFINITY;
    const planned = await planHostedRequest({ hosted: openpixoHosted, service: model.id, surface: recipe.surface, prompt: plan.pricing.prompt,
      pixelArt: false, body: hostedBody(plan.pricing), projectDir: target.root, resolvedImageRefs: plan.pricing.resolvedImageRefs });
    if (!planned.ok) { sendApiError(res, planned.status, planned.code, planned.message); return; }
    for (let variant = 0; variant < plan.count; variant++) {
      if (!approval.stillHolds()) { sendRunStarted(res); return; }
      const { prompt, aspect, resolution, style, duration, references, warnings } = planned.plan;
      let cloudQuote;
      try {
        cloudQuote = await openpixoHosted.quote(model.id, { prompt, ...(aspect ? { aspect } : {}), ...(resolution ? { resolution } : {}), ...(style !== undefined ? { style } : {}),
          ...(duration !== undefined ? { duration } : {}) }, references);
      } catch (error) { const failure = accountError(error); res.status(failure.status).json(failure.response()); return; }
      requests.push({ quoteId: cloudQuote.quoteId, cloudRequestId: `recipe-${randomUUID()}`, prompt, aspect, ...(resolution ? { resolution } : {}),
        ...(style !== undefined ? { style } : {}), ...(duration !== undefined ? { duration } : {}), warnings });
      candidates.push({ credits: cloudQuote.credits });
      available = Math.min(available, cloudQuote.available);
      expiresAt = Math.min(expiresAt, Date.parse(cloudQuote.expiresAt) || Date.now());
    }
    if (!approval.stillHolds()) { sendRunStarted(res); return; }
    const quoteId = randomUUID();
    pruneQuotes();
    const credits = candidates.reduce((sum, candidate) => sum + candidate.credits, 0);
    quotes.set(quoteId, { projectId: target.id, key: quotedRequest(request), model, requests, expiresAt, styleImage, snapshot,
      credits, available });
    const body: RecipeRunQuote = { paid: true, quoteId, model: { provider: model.provider, id: model.id }, count: plan.count, ...style,
      credits, available, candidates,
      expiresAt: new Date(expiresAt).toISOString(), warnings: [...new Set(requests.flatMap(entry => entry.warnings))] };
    res.json(body);
  }

  async function run(target: RunTarget, request: RecipeRunRequest, req: Request, res: Response, next: NextFunction): Promise<void> {
    // Every route that starts a run comes through here (the per-game route and the 生成 page's,
    // which `pixo recipe run` uses), so the planning hold lives here and not on a path.
    if (target.grant && gamePlanIsPending(target.value?.metadata)) {
      sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, 'Asset recipes wait until the user approves the plan'); return;
    }
    const approval = target.grant ? undefined : await requireUserApproval(req, res, ctx.http, {
      action: 'recipe-run', projectId: target.id, refusal: 'Only the user can start this recipe.',
    });
    if (approval === null) return;
    request = await withSource(target, request);
    const detail = recipeFor(target, request);
    const recipe = detail.manifest.pixo!.recipe!;
    const engine = engineOf(target);
    if (recipe.surface === 'code') {
      const gameId = target.id!;
      const prepared = await prepareRecipe(detail, target.root, request, engine);
      const query = renderRecipeTemplate(resolveLocalizedText(detail.manifest.pixo!.useCase!.query, target.value?.metadata?.locale), prepared.variables);
      const catalogSkills = await ctx.resources.listAllSkills();
      const enabled = await resolveProjectExtensions({ dataDir: ctx.paths.RUNTIME_DATA_DIR, projectId: gameId,
        skillsRoots: [ctx.paths.USER_SKILLS_DIR, ctx.paths.SKILLS_DIR], catalogSkills });
      const known = new Map([...catalogSkills, ...enabled.skills].map(skill => [skill.id, skill] as const));
      // A recipe for several engines names each engine's skill; only this project's ride along.
      const required = (detail.manifest.pixo!.context?.skills ?? []).map(ref => ref.ref ?? ref.path ?? '').filter(Boolean)
        .map(ref => ref.replace(/\/SKILL\.md$/, '').split('/').at(-1)!)
        .filter(id => { const skill = known.get(id); return !skill || skillFitsEngine(skill, engine?.engine); });
      // A recipe skill that exists in the catalog rides along as a per-turn skill (like an @-mention), in full;
      // only refs that resolve nowhere block the run. The project's enabled skills are not repeated here: the
      // run lists them in its skill index as on any turn, instead of inlining every one of them.
      const missingSkills = required.filter(ref => !known.has(ref));
      if (missingSkills.length) { const body: RecipeCodeRunResponse = { query, missingSkills, status: 'missing-skills' }; res.status(409).json(body); return; }
      // Continue through the existing /api/runs handler; it owns authorization, pins, and internalRunCreation.start.
      req.body = { projectId: gameId, message: query, skillIds: [...new Set(required)],
        ...(request.conversationId ? { conversationId: request.conversationId } : {}), ...(request.agentId ? { agentId: request.agentId } : {}),
        ...(request.model ? { model: request.model } : {}) };
      const json = res.json.bind(res);
      res.json = body => json(res.statusCode < 400 ? { ...body, query, missingSkills, status: 'started' } : body);
      if (approval && !approval.stillHolds()) return sendRunStarted(res);
      req.url = '/api/runs'; next(); return;
    }
    if (request.quoteId || request.selectionId) {
      // The user confirmed this price; it pays for exactly the run it was given for, once.
      if (target.grant) { sendApiError(res, 403, 'GENERATION_CONFIRMATION_REQUIRED', 'A price the user confirmed cannot pay for an agent\'s run.'); return; }
      if (!approval) return;
      const held = heldQuote((request.quoteId ?? request.selectionId)!);
      if (!held || held.projectId !== target.id) { sendApiError(res, 409, 'RECIPE_QUOTE_UNKNOWN', 'This price has expired or was never given. Ask for a new one.'); return; }
      if (held.available < held.credits) { sendApiError(res, 402, 'INSUFFICIENT_CREDITS', 'Not enough credits for all candidates. Check your balance and ask for a new price.'); return; }
      if (!!request.quoteId === !!request.selectionId || !!request.quoteId !== (held.model.provider === 'openpixo') || held.key !== quotedRequest(request)) { sendApiError(res, 409, 'RECIPE_QUOTE_MISMATCH', 'This run asks for something other than what was priced. Ask for a new price.'); return; }
      if (!held.started) {
        // Claim the quote before resolving style metadata so two confirmations share one start.
        const beforeStart = () => {
          if (!approval.stillHolds()) throw new RecipeSpendRefused(409, 'RUN_ACTIVE', UNSIGNED_WHILE_RUNNING_MESSAGE);
          if (held.expiresAt <= Date.now()) throw new RecipeSpendRefused(409, 'RECIPE_QUOTE_UNKNOWN', 'This price has expired. Ask for a new one.');
        };
        const confirmed: RecipeHostedSpending | undefined = request.quoteId ? {
          kind: 'confirmed', media: ctx.artBudget!.openpixoHosted, requests: held.requests, styleImage: held.styleImage, beforeStart,
        } : undefined;
        held.started = lookFor(detail, target, request).then(async look => {
          // Recheck the wallet only on the first start. Retries must still find a paid run.
          if (confirmed && held.requests.length > 1) {
            beforeStart();
            let available;
            try { available = await ctx.artBudget!.availableCredits(); }
            catch (error) {
              const failure = accountError(error);
              throw new RecipeSpendRefused(failure.status, failure.code, failure.message);
            }
            beforeStart();
            if (!Number.isSafeInteger(available) || available < held.credits) {
              throw new RecipeSpendRefused(402, 'INSUFFICIENT_CREDITS', 'Not enough credits for all candidates. Reduce the count or add credits.');
            }
          }
          const choice = confirmed ? { model: held.model, prepared: undefined } : await chooseModel(detail, target, request, engine, look);
          if (choice.model.id !== held.model.id || choice.model.provider !== held.model.provider) {
            throw new RecipeSpendRefused(409, 'RECIPE_QUOTE_MISMATCH', 'The selected model changed. Review the available tools and try again.');
          }
          return executor.start(detail, target.id, target.root, request, choice.model, engine, look, confirmed, 'user', choice.prepared, plan => {
            beforeStart();
            if (recipeSnapshot(plan, choice.model, target.root) !== held.snapshot) {
              throw new RecipeSpendRefused(409, 'RECIPE_QUOTE_MISMATCH', 'The model, references or output changed. Review them and request a new price.');
            }
          });
        });
        held.started.catch(() => { held.started = undefined; });
      }
      res.status(202).json(await held.started);
      return;
    }
    const artStyle = await lookFor(detail, target, request);
    const { model, hosted, prepared } = await chooseModel(detail, target, request, engine, artStyle);
    if (model.provider === 'openpixo' && !target.grant) {
      sendApiError(res, 403, 'GENERATION_CONFIRMATION_REQUIRED', `This run spends credits. Price it first (\`${PRODUCT_CLI_NAME} recipe quote\`) and run it with that quote.`);
      return;
    }
    if (!target.grant && prepared?.styleImage) {
      sendApiError(res, 409, 'RECIPE_QUOTE_UNKNOWN', 'Review the automatic style reference with recipe quote and pass --selection to confirm.');
      return;
    }
    const spending = hosted.includes(model.id) && target.grant ? hostedSpending(target, target.grant, model.id, recipe.surface) : undefined;
    if (approval && !approval.stillHolds()) return sendRunStarted(res);
    res.status(202).json(await executor.start(detail, target.id, target.root, request, model, engine, artStyle, spending, target.grant ? 'agent' : 'user', prepared, () => {
      if (approval && !approval.stillHolds()) throw new RecipeSpendRefused(409, 'RUN_ACTIVE', UNSIGNED_WHILE_RUNNING_MESSAGE);
    }));
  }

  async function list(scope: RunScope, query: Request['query']): Promise<RecipeRunListResponse> {
    const limit = typeof query.limit === 'string' ? Number(query.limit) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 500)) throw new Error('limit must be an integer from 1 to 500');
    return { runs: await executor.list(scope, {
      ...(typeof query.surface === 'string' ? { surface: query.surface } : {}),
      ...(typeof query.origin === 'string' ? { origin: query.origin } : {}), ...(limit !== undefined ? { limit } : {}) }) };
  }

  app.get('/api/recipes', requireLocalDaemonRequest, (req, res) => {
    try {
      if (mediaGrant(req, res) === null) return;
      res.json(recipeSummaries(catalog(), {
        ...(typeof req.query.surface === 'string' ? { surface: req.query.surface } : {}),
        ...(typeof req.query.category === 'string' ? { category: req.query.category } : {}),
        ...(typeof req.query.engine === 'string' ? { engine: req.query.engine } : {}),
        ...(req.query.tools === 'true' ? { tools: true } : {}),
      }));
    } catch (error) { fail(res, error); }
  });
  app.get('/api/recipes/:recipeId', requireLocalDaemonRequest, (req, res) => {
    try { if (mediaGrant(req, res) !== null) res.json(findRecipe(catalog(), String(req.params.recipeId))); }
    catch (error) { fail(res, error); }
  });
  // An example's picture for 生成's preset cards, from the recipe's own folder.
  app.get('/api/recipes/:recipeId/examples/:index/:which', requireLocalDaemonRequest, async (req, res) => {
    try {
      const file = await resolveRecipeExamplePicture(ctx.paths.BUNDLED_PLUGINS_DIR, String(req.params.recipeId),
        Number(req.params.index), String(req.params.which));
      if (!file) { sendApiError(res, 404, 'RECIPE_EXAMPLE_NOT_FOUND', 'No such example picture'); return; }
      res.setHeader('Cache-Control', 'public, max-age=3600');
      sendValidatedFile(res, file);
    } catch (error) { fail(res, error); }
  });
  // One game's runs: the same runs `/api/generate/*` serves, for an agent and older callers.
  app.get('/api/projects/:id/recipe-runs', requireLocalDaemonRequest, async (req, res) => {
    try {
      const target = await project(req, res, false); if (!target) return;
      const body = await list(target.id, req.query);
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) { fail(res, error); }
  });
  app.post('/api/projects/:id/recipe-runs/quote', requireLocalDaemonRequest, async (req, res) => {
    try {
      const target = await project(req, res, true); if (!target) return;
      await quote(target, RecipeQuoteRequestSchema.parse(req.body), req, res);
    } catch (error) { fail(res, error); }
  });
  app.post('/api/projects/:id/recipe-runs', requireLocalDaemonRequest, async (req, res, next) => {
    try {
      const target = await project(req, res, true); if (!target) return;
      await run(target, RecipeRunRequestSchema.parse(req.body), req, res, next);
    } catch (error) { fail(res, error); }
  });
  app.get('/api/projects/:id/recipe-runs/:runId', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, false); if (target) { res.setHeader('Cache-Control', 'no-store'); res.json(await executor.get(target.id, String(req.params.runId))); } }
    catch (error) { fail(res, error); }
  });
  app.get('/api/projects/:id/recipe-runs/:runId/candidates/:candidateId/files/:index', requireLocalDaemonRequest, async (req, res) => {
    try {
      const target = await project(req, res, false); if (!target) return;
      const staged = await executor.stagedFile(target.id, String(req.params.runId), String(req.params.candidateId), Number(req.params.index));
      res.setHeader('Cache-Control', 'no-store');
      sendValidatedFile(res.type(staged.mime), staged.file);
    } catch (error) { fail(res, error); }
  });
  app.post('/api/projects/:id/recipe-runs/:runId/adopt', requireLocalDaemonRequest, async (req, res) => {
    try {
      const target = await project(req, res, true); if (!target) return;
      const request = RecipeAdoptRequestSchema.parse(req.body);
      const result = await executor.adopt(target.id, String(req.params.runId), request.candidateIds, { projectId: target.id!, root: target.root, engine: engineOf(target) });
      adopted(req, result, request.candidateIds);
      res.json(result);
    } catch (error) { fail(res, error); }
  });
  app.post('/api/projects/:id/recipe-runs/:runId/cancel', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, true); if (target) res.json(await executor.cancel(target.id, String(req.params.runId))); }
    catch (error) { fail(res, error); }
  });
  app.get('/api/projects/:id/characters', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, false); if (target) res.json(await listCharacters(target.root)); }
    catch (error) { fail(res, error); }
  });
  app.get('/api/projects/:id/characters/:slug', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, false); if (target) res.json(await getCharacter(target.root, String(req.params.slug))); }
    catch (error) { fail(res, error); }
  });
  app.post('/api/projects/:id/characters', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, true); if (target) res.status(201).json(await createCharacter(target.root, req.body)); }
    catch (error) { fail(res, error); }
  });
  app.put('/api/projects/:id/characters/:slug', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, true); if (target) res.json(await updateCharacter(target.root, String(req.params.slug), req.body as CharacterUpdateRequest)); }
    catch (error) { fail(res, error); }
  });
  app.delete('/api/projects/:id/characters/:slug', requireLocalDaemonRequest, async (req, res) => {
    try { const target = await project(req, res, true); if (target) { await deleteCharacter(target.root, String(req.params.slug)); res.json({ deleted: true }); } }
    catch (error) { fail(res, error); }
  });
  registerGenerateRoutes(app, { executor, http: ctx.http, fail, game, noGame, agentGrant: mediaGrant, quote, run, list, generateRoot, adopted });
  return executor;
}

export { ALL_GAMES };
