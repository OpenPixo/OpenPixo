import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { canUseGameStyleReference, isLocalRecipe, isRecipeRelativePath, OPENPIXO_IMAGE_SIZES, parseOpenPixoResolution, type OpenPixoGenerationAspect, type ArtStyle, type AssetOpRequest, type EngineProfile, type Recipe, type RecipeDetail, type RecipeRun, type RecipeRunOrigin, type RecipeRunRequest } from '@openpixo/contracts';
import { hashAssetFile } from '../assets/paths.js';
import { recordAssetProvenance } from '../assets/provenance-store.js';
import { runAssetOp } from '../assets/ops/index.js';
import { finishResumedHostedImage, generateMedia, imageRefFromBytes, resolveProjectImageRefs, type ImageRef } from '../media/index.js';
import type { createMediaTaskStore } from '../media/task-store.js';
import { mimeFor } from '../projects.js';
import type { MediaModel } from '../media/models.js';
import { HOSTED_CANCELLED, HOSTED_DAEMON_STOPPING, hostedJobState, type OpenPixoHostedMedia } from '../media/openpixo-hosted.js';
import type { AgentHostedDecision, AgentHostedRequest } from '../game/art-budget-spend.js';
import { getCharacter } from './characters.js';
import { LOCAL_RECIPE_MODEL } from './models.js';
import { checkIconCells, checkRecipeFile, iconCellItems } from './checks.js';
import { recipeFileName, recipePath } from './paths.js';
import { pictureCharacter, recipeVariables, renderRecipeParams, renderRecipeTemplate, standInPicture, validateRecipeInputs, type RecipeCharacterFields } from './template.js';
import { mergeImageArtStyle } from '../media/art-style.js';
import { referenceLimit, withStyleReference } from '../media/style-reference.js';
import { resolveStyleImages } from '../media/project-image-request.js';
import { applyRecipePostprocessStyle, type RecipePostprocessStep } from './postprocess-style.js';
import { recipeLook, recipeStyleSlot, type RecipeLook } from './game-look.js';
import { spriteExportFormat } from '../assets/ops/export-spritesheet.js';
import { detectEngineProfile } from '../game/engine-detect.js';

export const RECIPE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const terminal = (run: RecipeRun) => ['ready', 'failed', 'cancelled'].includes(run.status);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
function recipeFailure(error: unknown): { error: string; errorCode?: string; errorReason?: string } {
  const failure = error as { code?: unknown; reason?: unknown; reasonCode?: unknown } | null;
  const code = failure?.code ?? failure?.reasonCode;
  return { error: message(error), ...(typeof code === 'string' ? { errorCode: code } : {}),
    ...(typeof failure?.reason === 'string' ? { errorReason: failure.reason } : {}) };
}
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const imageBytes = (ref: ImageRef) => Buffer.from(ref.dataUrl.slice(ref.dataUrl.indexOf(',') + 1), 'base64');
const errorCode = (error: unknown) => (error as { code?: unknown } | null)?.code;
/** The daemon stopped while a paid job was on its way; the job is paid and the next start follows it. */
const daemonStopping = (error: unknown) => errorCode(error) === HOSTED_DAEMON_STOPPING;
const CANCELLED_UNSENT = 'Cancelled before it was sent; nothing was charged for it.';
const INTERRUPTED_UNSENT = 'Interrupted by a restart before it was sent; nothing was charged for it.';
interface StoredRun {
  run: RecipeRun; prompt: string; resolution?: string | undefined; background?: 'transparent' | undefined; output: { dir: string; name: string }; referenceHashes: string[];
  /** A video recipe's clip: its exact length, size and whether it loops back to its picture. */
  video?: RecipeVideo | undefined;
  /** The chat turn whose agent started it. Stopping that turn stops this run. */
  chatRunId?: string | undefined;
  /**
   * The recipe's output templates, kept so a run made with no game is saved at the paths of
   * the game it goes into. Absent on runs recorded before no-game runs, and on runs whose
   * output names a character: those are saved only at the paths they were made with.
   */
  outputTemplate?: { dir: string; name: string } | undefined;
  /** The stand-in a picture gave in place of a saved character, so its output names render again on saving. */
  standIn?: RecipeCharacterFields | undefined;
  /**
   * What happens to a candidate's file once it arrives, kept so a paid job that outlives its
   * daemon is finished the same way by the next start. Absent on older runs: those stage the
   * delivered file as it came.
   */
  finish?: RecipeFinish | undefined;
}
interface RecipeFinish {
  steps: RecipePostprocessStep[];
  checks: NonNullable<Recipe['checks']>;
  variables: Record<string, unknown>;
  aspect?: string | undefined;
}
/** Matches every run, whichever game it was made for, or none: the 生成 page's own view. */
export const ALL_GAMES = Symbol('all games');
/** Which runs a lookup may see: one game's, the runs made with no game (null), or all of them. */
export type RunScope = string | null | typeof ALL_GAMES;
const inScope = (run: RecipeRun, scope: RunScope) => scope === ALL_GAMES || run.projectId === scope;
/** A game's history also lists art made with no game and then saved into it. */
const listedFor = (run: RecipeRun, scope: RunScope) => inScope(run, scope)
  || (typeof scope === 'string' && run.projectId === null && run.candidates.some(candidate => candidate.adoptedProjectId === scope));
/** The game a candidate is saved into, and its engine, which decides a no-game run's paths. */
export interface AdoptTarget { projectId: string; root: string; engine?: EngineProfile | null | undefined }
export interface RecipeExecutorDeps {
  runtimeDataDir: string;
  projectRoot: string;
  db: Database.Database;
  mediaTasks: ReturnType<typeof createMediaTaskStore>;
  generate?: typeof generateMedia;
  postprocess?: typeof runAssetOp;
  /** Told once when a run started in this process ends: ready, failed or cancelled. Must not throw. */
  onRunSettled?: (run: RecipeRun) => void;
  /**
   * The hosted module, so a paid job a restart interrupted is followed back into its run
   * instead of the run being called failed. Without it such a run fails as before.
   */
  hosted?: OpenPixoHostedMedia | undefined;
  /** Whether the chat turn that asked for a run was stopped since (`cancelEndsMedia`). */
  turnStopped?: ((chatRunId: string) => boolean) | undefined;
}
/** What a video recipe fixes about its clip (`generation.video`). */
export interface RecipeVideo { duration: number; resolution?: string | undefined; loop?: boolean | undefined }
export interface PreparedRecipe { inputs: Record<string, unknown>; variables: Record<string, unknown>; references: string[];
  /** The project picture is independent of recipe fields such as picture or character. */
  styleImage?: { path: string; index: number; digest: string };
  /** Internal only. The bytes used for pricing and staging cannot change between candidates. */
  resolvedImageRefs?: ImageRef[];
  /** A picture given in place of a saved character, standing in for it in the templates. */
  standIn?: RecipeCharacterFields | undefined }

/** What one hosted candidate is priced on, the same for the art budget and for the user's own quote. */
export interface RecipePricingInput {
  resolvedImageRefs?: ImageRef[] | undefined;
  prompt: string;
  /** Project-relative reference images. */
  references: string[];
  aspect?: string | undefined;
  /** An image recipe's `resolution` input (`1k`, `2k`, `4k`); a hosted service prices it. */
  resolution?: string | undefined;
  background?: 'transparent' | undefined;
  voice?: string | undefined;
  duration?: number | undefined;
}

/**
 * How a recipe pays a hosted model. Every candidate is paid for before the run
 * starts, so a refusal is the request's answer rather than a failed run.
 *
 * - `budget`: an agent's run, each candidate priced and reserved against the
 *   project's art budget as the agent's own hosted request would be.
 * - `confirmed`: a run the user started, carrying the price the user confirmed for
 *   every candidate (`POST …/recipe-runs/quote`). It is sent exactly as priced.
 */
export type RecipeHostedSpending =
  | { kind: 'budget'; media: OpenPixoHostedMedia;
      /** Prices and reserves one candidate; `variant` keeps identical candidates apart. */
      prepare(input: RecipePricingInput & { variant: number }): Promise<AgentHostedDecision>;
      /** Gives back a reservation that never reached the cloud. */
      releaseIfNeverSubmitted(requestId: string): void }
  | { kind: 'confirmed'; media: OpenPixoHostedMedia; requests: readonly AgentHostedRequest[]; styleImage?: PreparedRecipe['styleImage'];
      /** Recheck the user's authority after resolving all input images, before recording a paid run. */
      beforeStart(): void };

/** Everything a run will do, worked out before anything is spent or written. */
export interface RecipePlan {
  recipe: Recipe;
  prepared: PreparedRecipe;
  prompt: string;
  resolution?: string | undefined;
  background?: 'transparent' | undefined;
  output: { dir: string; name: string };
  count: number;
  steps: RecipePostprocessStep[];
  aspect?: string | undefined;
  video?: RecipeVideo | undefined;
  /** What each hosted candidate is priced on. */
  pricing: RecipePricingInput;
}

/** The art budget would not pay for this recipe; nothing was spent. */
export class RecipeSpendRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
/** Only the daemon can attach an authorized staged source. JSON requests cannot provide symbol keys. */
export const STAGED_RECIPE_SOURCE = Symbol('staged recipe source');

export async function prepareRecipe(detail: RecipeDetail, projectRoot: string, request: RecipeRunRequest & { [STAGED_RECIPE_SOURCE]?: ImageRef }, engine?: EngineProfile | null, look?: RecipeLook | null): Promise<PreparedRecipe> {
  const recipe = detail.manifest.pixo!.recipe!;
  const staged = request[STAGED_RECIPE_SOURCE];
  const supplied = { ...request.inputs };
  if (request.prompt !== undefined) {
    const slot = recipe.inputs.find(input => input.name === 'prompt') ?? recipe.inputs.find(input => input.type === 'text');
    if (!slot) throw new Error('Recipe has no free-text prompt slot');
    supplied[slot.name] = request.prompt;
  }
  const inputs = validateRecipeInputs(recipe, supplied);
  const characters = await Promise.all(recipe.inputs.filter(field => field.type === 'character-ref' && inputs[field.name])
    .map(field => getCharacter(projectRoot, String(inputs[field.name]))));
  if (characters.length > 1) throw new Error('Only one character-ref input is supported per recipe');
  const references = [...new Set([...recipe.inputs.filter(field => field.type === 'image-ref' && inputs[field.name]).map(field => String(inputs[field.name])), ...characters.flatMap(card => card.references)])];
  if (references.length > 5) throw new Error('At most five reference images are supported');
  for (const field of recipe.inputs.filter(field => ['image-ref', 'asset-ref', 'file'].includes(field.type ?? '') && inputs[field.name])) {
    if (staged && field.name === 'source' && inputs.source === staged.path) continue;
    const file = await recipePath(projectRoot, String(inputs[field.name]));
    if (!(await stat(file)).isFile()) throw new Error(`Reference is not a file: ${inputs[field.name]}`);
  }
  for (const ref of references) {
    if (ref === staged?.path) continue;
    const file = await recipePath(projectRoot, ref);
    if (!(await stat(file)).isFile() || !String(mimeFor(file)).startsWith('image/')) throw new Error(`Image reference required: ${ref}`);
  }
  const picture = characters.length ? null : standInPicture(recipe, inputs);
  const standIn = picture ? pictureCharacter(picture) : undefined;
  const prepared: PreparedRecipe = { inputs, variables: recipeVariables(inputs, engine, characters[0] ?? standIn), references, ...(standIn ? { standIn } : {}) };
  if (look?.referenceImage && !request.noReference && canUseGameStyleReference(recipe)) {
    const snapshot = await resolveStyleImages(projectRoot, look.referenceImage, references, 5, undefined, staged);
    if (!snapshot.ok) {
      if (request.quoteId || request.selectionId) throw new RecipeSpendRefused(409, 'RECIPE_QUOTE_MISMATCH', snapshot.message);
      throw new Error(snapshot.message);
    }
    prepared.references = snapshot.references.map(ref => ref.path);
    prepared.resolvedImageRefs = snapshot.references;
    prepared.styleImage = { path: look.referenceImage.path, index: snapshot.index, digest: hash(imageBytes(snapshot.references[snapshot.index]!)) };
  } else if (staged) {
    prepared.resolvedImageRefs = await resolveProjectImageRefs(undefined, references, projectRoot, undefined, staged);
  }
  return prepared;
}

export class RecipeExecutor {
  readonly root: string;
  private records = new Map<string, StoredRun>();
  private controllers = new Map<string, AbortController>();
  private jobs = new Map<string, Promise<void>>();
  private writes = new Map<string, Promise<void>>();
  private adopting = new Set<string>();
  readonly initialized: Promise<void>;
  constructor(private readonly deps: RecipeExecutorDeps) {
    this.root = path.join(deps.runtimeDataDir, 'recipe-runs');
    this.initialized = this.load();
  }
  private async load(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name)) continue;
      try {
        const record = JSON.parse(await readFile(await recipePath(this.root, `${entry.name}/record.json`), 'utf8')) as StoredRun;
        if (record.run.id !== entry.name || !Array.isArray(record.run.candidates) || !isRecipeRelativePath(record.output.dir)) throw new Error('Invalid run record');
        this.records.set(record.run.id, record);
        if (await this.resumable(record)) this.resumeHosted(record, this.deps.hosted!);
        else if (!terminal(record.run)) { record.run.status = 'failed'; record.run.error = 'Recipe interrupted by daemon restart'; await this.save(record); }
      } catch (error) { console.warn(`[recipes] Cannot restore ${entry.name}: ${message(error)}`); }
    }
    await this.cleanup();
  }
  private save(record: StoredRun): Promise<void> {
    record.run.updatedAt = Date.now();
    const json = JSON.stringify(record);
    const pending = (this.writes.get(record.run.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const dir = await recipePath(this.root, record.run.id);
      await mkdir(dir, { recursive: true });
      const temporary = path.join(dir, 'record.tmp');
      await writeFile(temporary, json);
      await rename(temporary, path.join(dir, 'record.json'));
    });
    this.writes.set(record.run.id, pending);
    return pending;
  }
  async cleanup(now = Date.now()): Promise<void> {
    for (const [id, record] of this.records) {
      if (terminal(record.run) && !this.adopting.has(id) && !this.jobs.has(id) && now - record.run.updatedAt > RECIPE_RETENTION_MS) {
        const dir = await recipePath(this.root, id);
        await rm(dir, { recursive: true, force: true });
        this.records.delete(id); this.writes.delete(id);
      }
    }
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^[a-f0-9-]{36}$/.test(entry.name) || this.records.has(entry.name)) continue;
      const dir = await recipePath(this.root, entry.name);
      if (now - (await stat(dir)).mtimeMs > RECIPE_RETENTION_MS) await rm(dir, { recursive: true, force: true });
    }
  }
  async get(scope: RunScope, id: string): Promise<RecipeRun> {
    await this.initialized;
    const record = this.records.get(id);
    if (!record || !inScope(record.run, scope)) throw Object.assign(new Error('Recipe run not found'), { code: 'ENOENT' });
    return structuredClone(record.run);
  }
  /** Absolute path of one staged candidate file, re-resolved inside the run's staging dir. */
  async stagedFile(scope: RunScope, id: string, candidateId: string, index: number): Promise<{ file: string; mime: string }> {
    const run = await this.get(scope, id);
    const candidate = run.candidates.find(item => item.id === candidateId);
    const staged = candidate?.stagedFiles[index];
    if (!candidate || !staged) throw Object.assign(new Error('Staged file not found'), { code: 'ENOENT' });
    const candidateRoot = await recipePath(this.root, `${id}/${candidate.id}`);
    return { file: await recipePath(candidateRoot, path.relative(candidateRoot, staged.ref)), mime: staged.mime };
  }
  /**
   * The staged candidate file a run in scope reported at this absolute path, re-resolved inside its
   * candidate's staging dir; null when no run in scope has one there. For `pixo look`.
   */
  async stagedFileAt(scope: RunScope, file: string): Promise<string | null> {
    await this.initialized;
    const wanted = path.resolve(file);
    for (const { run } of this.records.values()) {
      if (!inScope(run, scope)) continue;
      for (const candidate of run.candidates) {
        const index = candidate.stagedFiles.findIndex(staged => path.relative(staged.ref, wanted) === '');
        if (index >= 0) return (await this.stagedFile(scope, run.id, candidate.id, index)).file;
      }
    }
    return null;
  }
  /** One game's runs, the no-game ones, or all, on this machine, newest first. Nothing about them is kept anywhere else. */
  async list(scope: RunScope, filter: { surface?: string | undefined; origin?: string | undefined; limit?: number | undefined } = {}): Promise<RecipeRun[]> {
    await this.initialized;
    return [...this.records.values()].map(record => record.run)
      .filter(run => listedFor(run, scope) && (!filter.surface || run.surface === filter.surface) && (!filter.origin || run.origin === filter.origin))
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, filter.limit ?? 100).map(run => structuredClone(run));
  }
  async wait(scope: RunScope, id: string): Promise<RecipeRun> { await this.initialized; await this.jobs.get(id); return this.get(scope, id); }
  /**
   * Renders the run without starting it: prompt, output, count, post-processing and
   * the pricing input. A quote and the run it pays for both come from here, so the
   * run sends what was priced. A paid run makes one candidate unless asked for more.
   */
  async plan(detail: RecipeDetail, projectRoot: string, request: RecipeRunRequest, model: MediaModel, engine?: EngineProfile | null, lookOrStyle: RecipeLook | ArtStyle | null = null, selected?: PreparedRecipe): Promise<RecipePlan> {
    const recipe = detail.manifest.pixo!.recipe!;
    if (recipe.surface === 'code') throw new Error(`No media backend for surface: ${recipe.surface}`);
    const paid = model.provider === 'openpixo';
    const look = recipeLook(lookOrStyle);
    const artStyle = look.artStyle;
    const prepared = selected ?? await prepareRecipe(detail, projectRoot, request, engine, look);
    // Read each subject once, including a character's own references, before a batch is priced.
    if (!prepared.resolvedImageRefs && prepared.references.length && !isLocalRecipe(recipe)) {
      prepared.resolvedImageRefs = await resolveProjectImageRefs(undefined, prepared.references, projectRoot);
    }
    if (prepared.styleImage && prepared.references.length > referenceLimit(model)) {
      throw new Error('This model cannot take the game style alongside these pictures. Choose another model or use --no-reference.');
    }
    // A style slot the request left empty takes the game's look, never a look of the recipe's own.
    if (recipe.inputs.some(input => input.name === 'style') && !String(prepared.inputs.style ?? '').trim()) {
      prepared.variables.style = recipeStyleSlot(look, prepared.references.length > 0);
    }
    // A local tool draws nothing: no prompt, no art style, and its steps run exactly as written.
    const local = isLocalRecipe(recipe);
    // Background removal draws nothing either: the picture comes back as it was, less its background.
    const keepsPicture = local || (recipe.models?.requires ?? []).includes('remove-bg');
    const basePrompt = local ? '' : renderRecipeTemplate(recipe.prompt!, prepared.variables);
    const negativePrompt = recipe.negative ? renderRecipeTemplate(recipe.negative, prepared.variables) : undefined;
    const imageRequest = recipe.surface === 'image' && !keepsPicture ? mergeImageArtStyle({ prompt: basePrompt, negativePrompt }, artStyle) : null;
    const merged = imageRequest?.prompt ?? basePrompt + (negativePrompt ? `\nAvoid: ${negativePrompt}` : '');
    const prompt = prepared.styleImage ? withStyleReference(merged, prepared.styleImage.index, prepared.references.length) : merged;
    const output = { dir: renderRecipeTemplate(recipe.output!.dir, prepared.variables), name: recipeFileName(renderRecipeTemplate(recipe.output!.name, prepared.variables)) };
    if (!isRecipeRelativePath(output.dir)) throw new Error('Rendered output.dir must be relative and contain no ..');
    await recipePath(projectRoot, `${output.dir}/${output.name}`);
    const countInput = recipe.inputs.find(input => input.type === 'count');
    // Each paid candidate costs credits, so a paid run makes one unless asked for more.
    const askedCount = countInput && request.inputs?.[countInput.name] !== undefined ? Number(prepared.inputs[countInput.name]) || undefined : undefined;
    const count = paid ? request.count ?? askedCount ?? 1
      : request.count ?? (countInput ? Number(prepared.inputs[countInput.name]) || undefined : undefined) ?? recipe.generation?.count.default ?? 1;
    // The same steps on the same picture make the same file, so a local tool makes one.
    if (!Number.isInteger(count) || count < 1 || count > (local ? 1 : recipe.generation?.count.max ?? 4)) throw new Error('Count exceeds recipe limit');
    if (local && !prepared.inputs.source) throw new Error('A local tool needs a source picture');
    // Render the entire pipeline before submitting paid tasks.
    const rendered = (recipe.postprocess ?? []).map(step => ({ ...step, params: renderRecipeParams(step.params, prepared.variables) }));
    const steps = keepsPicture ? rendered : applyRecipePostprocessStyle(rendered,
      recipe.surface === 'image' ? artStyle : null, recipe.surface === 'image' ? prepared.inputs : {}, recipe.surface === 'image' && look.pixelGrid === true);
    for (const step of steps) {
      if (step.op === 'export-spritesheet' && (step.params.format === undefined || step.params.format === 'auto')) {
        step.params.format = spriteExportFormat(engine?.engine ?? detectEngineProfile(projectRoot, { resolveOnPath: () => null }).engine);
      }
    }
    for (const check of recipe.checks ?? []) if (check.check !== 'icon-cell') renderRecipeParams(check.params, prepared.variables);
    iconCellItems(recipe.checks, prepared.variables, steps);
    const aspectField = recipe.inputs.find(input => input.type === 'aspect');
    const aspect = aspectField && prepared.inputs[aspectField.name] ? String(prepared.inputs[aspectField.name]) : recipe.generation?.aspect ? renderRecipeTemplate(recipe.generation.aspect, prepared.variables) : undefined;
    // A recipe that always wants a cutout says so; the plain image recipe lets the user choose.
    const background = recipe.surface === 'image' && (recipe.generation?.background === 'transparent' || prepared.inputs.transparent === true) ? 'transparent' as const : undefined;
    const duration = Number(prepared.variables.duration ?? prepared.variables.lengthSec);
    const voice = prepared.variables.voice;
    // An image recipe may let the user pick a resolution; an own tool gets it as a pixel size hint.
    const picked = recipe.surface === 'image' ? parseOpenPixoResolution(prepared.inputs.resolution) : undefined;
    const pickedSize = picked ? OPENPIXO_IMAGE_SIZES[picked][(aspect ?? '1:1') as OpenPixoGenerationAspect] : undefined;
    const resolution = pickedSize ? `${pickedSize.width}x${pickedSize.height}` : imageRequest?.resolution;
    const pricing: RecipePricingInput = { prompt, references: prepared.references, ...(aspect ? { aspect } : {}), ...(picked ? { resolution: picked } : {}), ...(background ? { background } : {}),
      ...(prepared.resolvedImageRefs ? { resolvedImageRefs: prepared.resolvedImageRefs } : {}),
      ...(recipe.surface === 'audio' && typeof voice === 'string' && voice ? { voice } : {}),
      ...(recipe.surface === 'audio' && Number.isFinite(duration) ? { duration } : {}) };
    const video = recipe.surface === 'video' ? recipe.generation?.video : undefined;
    return { recipe, prepared, prompt, ...(resolution ? { resolution } : {}), ...(background ? { background } : {}),
      output, count, steps, ...(aspect ? { aspect } : {}), pricing, ...(video ? { video } : {}) };
  }
  /**
   * `projectId` null is a run the user made on the 生成 page with no game: `projectRoot` is
   * then the daemon's generate area, where its uploaded references live.
   */
  async start(detail: RecipeDetail, projectId: string | null, projectRoot: string, request: RecipeRunRequest, model: MediaModel, engine?: EngineProfile | null, look: RecipeLook | ArtStyle | null = null, hosted?: RecipeHostedSpending, origin: RecipeRunOrigin = 'user', selected?: PreparedRecipe, checkPlan?: (plan: RecipePlan) => void, chatRunId?: string): Promise<RecipeRun> {
    const artStyle = recipeLook(look).artStyle;
    await this.initialized;
    const recipe = detail.manifest.pixo!.recipe!;
    if (recipe.surface === 'code') throw new Error(`No media backend for surface: ${recipe.surface}`);
    if (model.provider === 'stub' && process.env.NODE_ENV !== 'test') throw new Error('Stub provider is only allowed in tests');
    const paid = model.provider === 'openpixo';
    if (paid && !hosted) throw new RecipeSpendRefused(403, 'GENERATION_CONFIRMATION_REQUIRED', 'This recipe would spend credits: the user confirms a price first, or an agent pays from the art budget.');
    const plan = await this.plan(detail, projectRoot, request, model, engine, look, selected);
    const { prepared, prompt, output, steps, aspect } = plan;
    let count = plan.count;
    if (paid && hosted!.kind === 'confirmed') {
      // What the user confirmed is what runs: as many candidates as were priced.
      count = hosted!.requests.length;
      if (count < 1 || count > (recipe.generation?.count.max ?? 4)) throw new Error('Count exceeds recipe limit');
    }
    const id = randomUUID();
    const referenceBytes = prepared.resolvedImageRefs
      ? prepared.resolvedImageRefs.map(ref => ({ bytes: imageBytes(ref), ext: path.extname(ref.path) }))
      : await Promise.all(prepared.references.map(async ref => ({ bytes: await readFile(await recipePath(projectRoot, ref)), ext: path.extname(ref) })));
    const referenceHashes = referenceBytes.map(ref => hash(ref.bytes));
    checkPlan?.(plan);
    const style = prepared.styleImage;
    if (hosted?.kind === 'confirmed' && (hosted.styleImage?.path !== style?.path || hosted.styleImage?.digest !== style?.digest || hosted.styleImage?.index !== style?.index)) {
      throw new RecipeSpendRefused(409, 'RECIPE_QUOTE_MISMATCH', 'The game style image changed. Review the reference and request a new price.');
    }
    // In order, so each reservation sees the ones before it; one refusal gives the others back.
    const paidRequests: AgentHostedRequest[] = [];
    const budget = paid && hosted!.kind === 'budget' ? hosted! : null;
    const releasePaid = () => { if (budget) for (const reserved of paidRequests) budget.releaseIfNeverSubmitted(reserved.cloudRequestId); };
    if (budget) {
      let total = 0;
      let available = Number.POSITIVE_INFINITY;
      for (let variant = 0; variant < count; variant++) {
        const decision = await budget.prepare({ ...plan.pricing, variant }).catch((error: unknown) => { releasePaid(); throw error; });
        if (!decision.ok) { releasePaid(); throw new RecipeSpendRefused(decision.status, decision.code, decision.message); }
        paidRequests.push(decision.hosted);
        if (decision.newCharge) {
          total += decision.newCharge.credits;
          available = Math.min(available, decision.newCharge.available);
          if (total > available) {
            releasePaid();
            throw new RecipeSpendRefused(402, 'INSUFFICIENT_CREDITS', 'Not enough credits for all candidates. Reduce the count or add credits.');
          }
        }
      }
    } else if (paid && hosted!.kind === 'confirmed') {
      hosted!.beforeStart();
      const beforeSubmit = hosted!.beforeStart;
      paidRequests.push(...hosted!.requests.map(request => ({ ...request, beforeSubmit })));
    }
    const surface = recipe.surface as Exclude<Recipe['surface'], 'code'>;
    const namesCharacter = recipe.inputs.some(field => field.type === 'character-ref' && prepared.inputs[field.name]);
    const record: StoredRun = { run: { id, projectId, recipeId: detail.id, recipeVersion: detail.version, surface, origin, inputs: prepared.inputs, ...(recipe.surface === 'image' ? { styleId: artStyle?.id ?? null } : {}),
      ...(style ? { styleReference: style.path } : {}),
      model: { provider: model.provider, id: model.id }, status: 'queued', candidates: Array.from({ length: count }, (_, index) => ({ id: randomUUID(), index, stagedFiles: [], checks: [] })), createdAt: Date.now(), updatedAt: Date.now() },
      prompt, ...(plan.resolution ? { resolution: plan.resolution } : {}),
      ...(plan.background ? { background: plan.background } : {}), ...(plan.video ? { video: plan.video } : {}), ...(chatRunId ? { chatRunId } : {}), output, referenceHashes,
      ...(namesCharacter ? {} : { outputTemplate: { dir: recipe.output!.dir, name: recipe.output!.name } }), ...(prepared.standIn ? { standIn: prepared.standIn } : {}),
      ...(paid ? { finish: { steps, checks: recipe.checks ?? [], variables: prepared.variables, ...(aspect ? { aspect } : {}) } } : {}) };
    // Preparing takes seconds. From here on `cancelForChatRun` finds the run.
    if (chatRunId && this.deps.turnStopped?.(chatRunId)) {
      releasePaid();
      throw new RecipeSpendRefused(409, 'MEDIA_CANCELLED', 'The user stopped this turn, so the recipe was not started.');
    }
    this.records.set(id, record);
    try { await this.save(record); }
    catch (error) { releasePaid(); throw error; }
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const paidFor = paid ? { media: hosted!.media, requests: paidRequests } : undefined;
    const job = this.execute(record, surface, model, referenceBytes, steps, recipe.checks ?? [], prepared.variables, controller.signal, aspect, paidFor)
      .catch(async error => { if (record.run.status !== 'cancelled') { record.run.status = 'failed'; Object.assign(record.run, recipeFailure(error)); await this.save(record); } })
      // A candidate cancelled or failed before its submit leaves its reservation unused.
      .finally(() => {
        releasePaid(); this.jobs.delete(id); this.controllers.delete(id);
        if (terminal(record.run)) { try { this.deps.onRunSettled?.(structuredClone(record.run)); } catch { /* observers never affect a run */ } }
      });
    this.jobs.set(id, job);
    return structuredClone(record.run);
  }
  private async execute(record: StoredRun, surface: 'image' | 'audio' | 'video' | 'model3d', model: MediaModel,
    refs: Array<{ bytes: Buffer; ext: string }>, steps: RecipePostprocessStep[],
    checks: NonNullable<Recipe['checks']>,
    variables: Record<string, unknown>, signal: AbortSignal, aspect?: string,
    paidFor?: { media: OpenPixoHostedMedia; requests: readonly AgentHostedRequest[] }): Promise<void> {
    const run = record.run;
    const cancelled = () => signal.aborted || run.status === 'cancelled';
    if (cancelled()) return;
    run.status = 'generating'; await this.save(record);
    let interrupted = false;
    await Promise.all(run.candidates.map(async candidate => {
      if (cancelled()) return;
      const candidateRoot = await recipePath(this.root, `${run.id}/${candidate.id}`);
      await mkdir(candidateRoot, { recursive: true });
      const images: string[] = [];
      for (const [index, ref] of refs.entries()) {
        const name = `references/${index}${ref.ext}`;
        const file = await recipePath(candidateRoot, name); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, ref.bytes); images.push(name);
      }
      if (cancelled()) return;
      if (model.provider === LOCAL_RECIPE_MODEL.provider) {
        await this.finishLocalTool(record, candidate, candidateRoot, refs, { steps, checks, variables }, cancelled);
        return;
      }
      // A media task belongs to a game; a run with no game keeps its state in this record only.
      const gameId = run.projectId;
      const task = gameId === null ? detachedTask() : this.deps.mediaTasks.createMediaTask(randomUUID(), gameId, { surface, model: model.id,
        // Used when the game is deleted. A run paid with credits is followed to its files.
        ...(paidFor ? {} : { stop: () => this.controllers.get(run.id)?.abort() }) });
      task.status = 'running';
      // Saved before the generate, so a run a restart interrupts still knows its task.
      if (gameId !== null) { candidate.mediaTaskId = task.id; this.deps.mediaTasks.persistMediaTask(task as LiveTask); await this.save(record); }
      let paidFile = false;
      const stop = () => cancelled() && !paidFile;
      try {
        const audioKind = model.caps.includes('tts') ? 'speech' : model.caps.includes('sfx') ? 'sfx' : 'music';
        const paidRequest = paidFor?.requests[candidate.index];
        const meta = await (this.deps.generate ?? generateMedia)({ projectRoot: this.deps.projectRoot, runtimeDataDir: this.deps.runtimeDataDir, signal,
          // What was priced is sent as priced; the job counts against the project, the file lands in staging.
          ...(paidFor && paidRequest ? { openpixoHosted: paidFor.media, hosted: { ...paidRequest, taskId: task.id, projectId: gameId ?? NO_GAME_HOSTED_PROJECT } } : {}),
          projectsRoot: path.dirname(candidateRoot), projectId: path.basename(candidateRoot), surface, model: model.id,
          prompt: record.prompt, output: `primary.${surface === 'image' ? 'png' : surface === 'audio' ? 'wav' : surface === 'model3d' ? 'glb' : 'mp4'}`,
          // A staged file may change while a job waits. Send the reviewed bytes to every tool.
          resolvedImageRefs: refs.map((ref, index) => imageRefFromBytes(images[index]!, path.join(candidateRoot, images[index]!), ref.bytes)),
          images, ...(record.resolution ? { resolution: record.resolution } : {}), ...(aspect ? { aspect } : {}), ...(surface === 'audio' ? { audioKind } : {}),
          ...(surface === 'image' && record.background ? { background: record.background } : {}),
          ...(Number.isFinite(Number(variables.duration ?? variables.lengthSec)) ? { duration: Number(variables.duration ?? variables.lengthSec) } : {}),
          // A video recipe's clip is fixed by the recipe: exact length, size, and the picture as last frame too.
          ...(record.video ? { length: record.video.duration, ...(record.video.resolution ? { resolution: record.video.resolution } : {}), ...(record.video.loop ? { loop: true } : {}) } : {}),
          ...(typeof variables.voice === 'string' ? { voice: variables.voice } : {}),
          ...(typeof variables.language === 'string' ? { language: variables.language } : {}),
          onProgress: line => { if (gameId !== null) this.deps.mediaTasks.appendTaskProgress(task as LiveTask, line); },
        });
        if (meta.providerError || ((meta.providerId === 'stub' || model.provider === 'stub' || meta.intentionalStub || meta.usedStubFallback) && process.env.NODE_ENV !== 'test')) throw new Error(meta.providerError || 'Stub provider output rejected');
        task.status = 'done';
        // A delivered paid file is paid for: a cancel no longer throws it away, and it is finished like any other.
        paidFile = Boolean(paidFor);
        if (stop()) return;
        const primary = await recipePath(candidateRoot, meta.name);
        if (stop()) return;
        // A staged file has no project filename yet; legacy media cards must not resolve it against game files.
        task.file = { ref: primary, mime: meta.mime, recipeRunId: run.id, candidateId: candidate.id };
        candidate.stagedFiles.push({ role: 'primary', ref: primary, mime: meta.mime });
        run.status = 'postprocessing'; await this.save(record);
        await this.finishCandidate(candidate, candidateRoot, meta.name, { steps, checks, variables }, stop);
        this.promotePostprocessedAudio(surface, candidate, task, run.id);
      } catch (error) {
        if (daemonStopping(error)) { interrupted = true; return; }
        const failure = recipeFailure(error);
        // A cancel explains a free candidate's end, and a paid one's only when it stopped before its submit.
        if (!cancelled() || (paidFor && errorCode(error) !== HOSTED_CANCELLED)) Object.assign(candidate, failure);
        if (task.status !== 'done') { task.status = 'failed'; task.error = { message: failure.error, ...(failure.errorCode ? { code: failure.errorCode } : {}) }; }
      } finally {
        // A job the daemon stopped following is still running: its task stays open for the next start.
        if (!interrupted) task.endedAt = Date.now();
        if (gameId !== null) { this.deps.mediaTasks.persistMediaTask(task as LiveTask); this.deps.mediaTasks.notifyTaskWaiters(task as LiveTask); }
        if (stop()) { candidate.stagedFiles = []; candidate.checks = []; }
        await this.save(record);
      }
    }));
    // Left as it is, so the next start follows the paid job back into this run.
    if (interrupted) return;
    await this.settle(record, cancelled());
  }
  /**
   * A local tool's candidate: its source picture goes straight into the steps. The source is not
   * staged (the result is what the steps made), so the first picture they keep is the primary file.
   * No media task is opened: nothing was generated and nothing was paid for.
   */
  private async finishLocalTool(record: StoredRun, candidate: RecipeRun['candidates'][number], candidateRoot: string,
    refs: Array<{ bytes: Buffer; ext: string }>, finish: Pick<RecipeFinish, 'steps' | 'checks' | 'variables'>, cancelled: () => boolean): Promise<void> {
    try {
      const source = refs[0];
      if (!source) throw new Error('A local tool needs a source picture');
      const name = `source${source.ext || '.png'}`;
      await writeFile(await recipePath(candidateRoot, name), source.bytes);
      record.run.status = 'postprocessing'; await this.save(record);
      await this.finishCandidate(candidate, candidateRoot, name, finish, cancelled);
      const first = candidate.stagedFiles.findIndex(file => file.mime.startsWith('image/'));
      if (first < 0) throw new Error('The tool made no picture');
      const [primary] = candidate.stagedFiles.splice(first, 1);
      candidate.stagedFiles.unshift({ ...primary!, role: 'primary' });
    } catch (error) {
      if (!cancelled()) Object.assign(candidate, recipeFailure(error));
    } finally {
      if (cancelled()) { candidate.stagedFiles = []; candidate.checks = []; }
      await this.save(record);
    }
  }
  /**
   * Post-processes and checks a candidate's primary file. `stop` says the run was cancelled
   * and the file may be dropped; a paid file never stops.
   */
  private async finishCandidate(candidate: RecipeRun['candidates'][number], candidateRoot: string, primaryName: string,
    finish: Pick<RecipeFinish, 'steps' | 'checks' | 'variables'>, stop: () => boolean): Promise<void> {
    let current = [primaryName];
    let gridSources = current;
    const icons = iconCellItems(finish.checks, finish.variables, finish.steps);
    for (const [index, step] of finish.steps.entries()) {
      if (stop()) return;
      try {
        if (step.op === 'slice') gridSources = current;
        const report = await (this.deps.postprocess ?? runAssetOp)({ projectRoot: candidateRoot }, { op: step.op, inputs: current, params: step.params, out: `derived/${index}-${step.op}` });
        if (report.counts.failed) throw new Error(report.results.find(result => result.error)?.error ?? `${step.op} failed`);
        // A pixel style may add more image steps after resize. Only the last one
        // supplies the finished icons, in the same reading order as the slice.
        const finalIcons = icons && index === finish.steps.length - 1;
        const results = finalIcons ? await checkIconCells(candidateRoot, icons, report.results, candidate) : report.results;
        const outputs = [...new Set(results.flatMap(result => [result.output, ...result.extraOutputs ?? []]))].filter((file): file is string => Boolean(file));
        // An intermediate step (`keep: false`) feeds the next one without being staged.
        if (step.keep !== false && (!icons || finalIcons)) for (const file of outputs) {
          const ref = await recipePath(candidateRoot, file);
          candidate.stagedFiles.push({ role: 'derived', ref, mime: String(mimeFor(file)) });
        }
        const mediaOutputs = outputs.filter(file => /\.(png|jpe?g|webp|wav|mp3|ogg|flac|mp4)$/i.test(file));
        if (finalIcons || (mediaOutputs.length && step.op !== 'seamless-check')) {
          current = icons && step.op === 'slice' ? mediaOutputs.slice(0, icons.length) : mediaOutputs;
        }
      } catch (error) {
        if (!step.optional) throw error;
        candidate.checks.push({ check: `postprocess:${step.op}`, ok: false, detail: message(error) });
      }
    }
    for (const check of finish.checks) {
      if (stop()) return;
      if (check.check === 'icon-cell') continue;
      const files = check.check === 'grid-divisible' ? gridSources : current;
      for (const file of files) candidate.checks.push(await checkRecipeFile(await recipePath(candidateRoot, file), check, finish.variables));
    }
  }
  /**
   * Ends a run whose candidates have all ended: ready with any file, else failed. A cancelled
   * run is ready only with a file it had already paid for; the candidates it stopped say so.
   */
  private async settle(record: StoredRun, wasCancelled: boolean): Promise<void> {
    const run = record.run;
    const kept = run.candidates.some(candidate => candidate.stagedFiles.length && !candidate.error);
    if (wasCancelled && !kept) { run.status = 'cancelled'; await this.save(record); return; }
    if (wasCancelled) for (const candidate of run.candidates) if (!candidate.stagedFiles.length && !candidate.error) candidate.error = CANCELLED_UNSENT;
    run.status = kept ? 'ready' : 'failed';
    if (run.status === 'failed') {
      const failure = run.candidates.find(candidate => candidate.errorCode) ?? run.candidates.find(candidate => candidate.error);
      run.error = failure?.error ?? 'All candidates failed';
      if (failure?.errorCode) run.errorCode = failure.errorCode;
      if (failure?.errorReason) run.errorReason = failure.errorReason;
    }
    await this.save(record);
  }
  /**
   * Stops a run. What has not reached the cloud stops and costs nothing. A paid job the cloud
   * may already have is paid whatever happens, so it is followed to its file and the run ends
   * ready with it; until then the run keeps its status.
   */
  async cancel(scope: RunScope, id: string): Promise<RecipeRun> {
    await this.get(scope, id);
    const record = this.records.get(id)!;
    if (!terminal(record.run)) {
      // No await between this check and the abort: the hosted module checks the signal right
      // before it records a job, so a candidate is either recorded here or never submitted.
      const paidJobRecorded = await this.paidJobRecorded(record);
      const paidOnItsWay = paidJobRecorded();
      this.controllers.get(id)?.abort();
      if (!paidOnItsWay) { record.run.status = 'cancelled'; await this.save(record); }
    }
    // Free providers that finish after abort still leave their results quarantined.
    return this.get(scope, id);
  }
  /** The user stopped a chat turn: stops the runs its agent started, on the same terms as `cancel`. */
  async cancelForChatRun(chatRunId: string): Promise<void> {
    await Promise.all([...this.records.values()]
      .filter(record => record.chatRunId === chatRunId && !terminal(record.run))
      .map(record => this.cancel(ALL_GAMES, record.run.id)));
  }
  /** A check, synchronous once made, of whether any of the run's candidates has a hosted job. */
  private async paidJobRecorded(record: StoredRun): Promise<() => boolean> {
    if (record.run.model.provider !== 'openpixo') return () => false;
    const roots = await Promise.all(record.run.candidates.map(candidate => recipePath(this.root, `${record.run.id}/${candidate.id}`)));
    return () => roots.some(root => hostedJobState(this.deps.db, root) !== null);
  }
  /**
   * Whether a run a restart interrupted was paying the hosted cloud for a job that is still
   * open: unfinished, or ended (failed, or cancelled) while a paid file had not arrived yet.
   */
  private async resumable(record: StoredRun): Promise<boolean> {
    if (!this.deps.hosted || record.run.model.provider !== 'openpixo') return false;
    if (!terminal(record.run)) return true;
    if (record.run.status === 'ready') return false;
    for (const candidate of record.run.candidates) {
      if (hostedJobState(this.deps.db, await recipePath(this.root, `${record.run.id}/${candidate.id}`)) === 'open') return true;
    }
    return false;
  }
  /**
   * Finishes a run a restart interrupted from the paid jobs it left: each candidate whose job
   * is open (or delivered, while the run was unfinished) is followed to its file and
   * post-processed as it would have been. A candidate with no job never reached the cloud.
   */
  private resumeHosted(record: StoredRun, hosted: OpenPixoHostedMedia): void {
    const run = record.run;
    const wasUnfinished = !terminal(run);
    const unsent = run.status === 'cancelled' ? CANCELLED_UNSENT : INTERRUPTED_UNSENT;
    const finish: RecipeFinish = record.finish ?? { steps: [], checks: [], variables: {} };
    let interrupted = false;
    const job = (async () => {
      run.status = 'generating';
      delete run.error; delete run.errorCode; delete run.errorReason;
      await this.save(record);
      await Promise.all(run.candidates.map(async candidate => {
        const candidateRoot = await recipePath(this.root, `${run.id}/${candidate.id}`);
        const state = hostedJobState(this.deps.db, candidateRoot);
        if (state === null) {
          // Never sent, so its art-budget reservation was already given back at boot
          // (`ArtBudgetLedger.releaseUnsentAtBoot`).
          if (!candidate.stagedFiles.length && !candidate.error) candidate.error = unsent;
          return;
        }
        if (state === 'delivered' && !wasUnfinished) return;
        if (state === 'failed' && candidate.error) return;
        const task = candidate.mediaTaskId ? this.deps.mediaTasks.getLiveMediaTask(candidate.mediaTaskId) : null;
        try {
          let file = await hosted.delivery(candidateRoot)!;
          candidate.stagedFiles = []; candidate.checks = [];
          delete candidate.error; delete candidate.errorCode; delete candidate.errorReason;
          if (run.surface === 'image') {
            file = await finishResumedHostedImage(file, { projectsRoot: path.dirname(candidateRoot), projectId: path.basename(candidateRoot),
              aspect: finish.aspect, background: record.background, prompt: record.prompt });
          }
          const primary = await recipePath(candidateRoot, file.name);
          candidate.stagedFiles.push({ role: 'primary', ref: primary, mime: file.mime });
          if (task) {
            // The hosted module finished the task with its own file record; a staged file has no game path.
            task.status = 'done'; task.error = null;
            task.file = { ref: primary, mime: file.mime, recipeRunId: run.id, candidateId: candidate.id };
          }
          run.status = 'postprocessing'; await this.save(record);
          await this.finishCandidate(candidate, candidateRoot, file.name, finish, () => false);
          this.promotePostprocessedAudio(run.surface, candidate, task, run.id);
        } catch (error) {
          if (daemonStopping(error)) { interrupted = true; return; }
          Object.assign(candidate, recipeFailure(error));
        } finally {
          if (task && !interrupted) { task.endedAt ??= Date.now(); this.deps.mediaTasks.persistMediaTask(task); this.deps.mediaTasks.notifyTaskWaiters(task); }
          await this.save(record);
        }
      }));
      if (!interrupted) await this.settle(record, false);
    })().catch(async error => {
      console.warn(`[recipes] Cannot finish ${run.id} after a restart: ${message(error)}`);
      if (!interrupted) { run.status = 'failed'; Object.assign(run, recipeFailure(error)); await this.save(record).catch(() => {}); }
    }).finally(() => {
      this.jobs.delete(run.id);
      if (!interrupted && terminal(run)) { try { this.deps.onRunSettled?.(structuredClone(run)); } catch { /* observers never affect a run */ } }
    });
    this.jobs.set(run.id, job);
  }
  /** For an audio recipe whose postprocess produced the final track, replace the raw unlooped/untrimmed primary with it. */
  private promotePostprocessedAudio(
    surface: RecipeRun['surface'],
    candidate: RecipeRun['candidates'][number],
    task: Pick<LiveTask, 'file'> | null,
    runId: string,
  ): void {
    if (surface !== 'audio') return;
    const derivedIndex = candidate.stagedFiles.findIndex((staged, index) => index > 0 && staged.mime.startsWith('audio/'));
    if (derivedIndex < 0) return;
    const [finalAudio] = candidate.stagedFiles.splice(derivedIndex, 1);
    candidate.stagedFiles[0] = { ...finalAudio!, role: 'primary' };
    if (task) task.file = { ref: finalAudio!.ref, mime: finalAudio!.mime, recipeRunId: runId, candidateId: candidate.id };
  }
  /**
   * Saves candidates into a game. A game's run goes only into its own game, at the paths
   * worked out when it ran. A run made with no game goes into any game, at the paths that
   * game's engine gives the recipe's output; saving it into another game later copies it again.
   */
  async adopt(scope: RunScope, id: string, candidateIds: string[], target: AdoptTarget): Promise<RecipeRun> {
    await this.get(scope, id);
    const record = this.records.get(id)!;
    const { projectId, root: projectRoot } = target;
    if (record.run.projectId !== null && record.run.projectId !== projectId) {
      throw Object.assign(new Error('This result belongs to another game; it can be saved only into that game.'), { code: 'EEXIST' });
    }
    if (record.run.status !== 'ready') throw new Error('Recipe run is not ready for adoption');
    const output = record.run.projectId === null ? this.outputFor(record, target.engine) : record.output;
    if (this.adopting.has(id)) throw new Error('Adoption already in progress');
    const candidates = [...new Set(candidateIds)].map(candidateId => {
      const candidate = record.run.candidates.find(candidate => candidate.id === candidateId);
      if (!candidate || candidate.error || !candidate.stagedFiles.length) throw new Error('Candidate is unavailable');
      return candidate;
    });
    this.adopting.add(id);
    try {
      for (const candidate of candidates) {
        if (candidate.adoptedPaths?.length && (candidate.adoptedProjectId ?? record.run.projectId) === projectId) continue;
        const written: string[] = [];
        try {
          const candidateRoot = await recipePath(this.root, `${id}/${candidate.id}`);
          for (const [index, file] of candidate.stagedFiles.entries()) {
            const source = await recipePath(candidateRoot, path.relative(candidateRoot, file.ref));
            const stem = recipeFileName(index === 0 ? output.name : `${output.name}_${path.basename(file.ref, path.extname(file.ref))}`);
            let rel = '';
            for (let suffix = 0; ; suffix++) {
              rel = path.posix.join(output.dir.replaceAll('\\', '/'), `${stem}${suffix ? `_${suffix}` : ''}${path.extname(file.ref)}`);
              const destination = await recipePath(projectRoot, rel); await mkdir(path.dirname(destination), { recursive: true });
              await recipePath(projectRoot, rel);
              try { await copyFile(source, destination, constants.COPYFILE_EXCL); written.push(rel); break; }
              catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
            }
          }
          // Slice/atlas descriptors refer to staged files; suffixes and adoption must move those references too.
          const adopted = new Map(candidate.stagedFiles.map((file, index) => [path.relative(candidateRoot, file.ref).replaceAll('\\', '/'), written[index]!]));
          for (const [index, file] of candidate.stagedFiles.entries()) {
            if (path.extname(file.ref).toLowerCase() === '.tres') {
              const destination = written[index]!;
              const sourceDir = path.posix.dirname(path.relative(candidateRoot, file.ref).replaceAll('\\', '/'));
              const target = await recipePath(projectRoot, destination);
              const source = await readFile(target, 'utf8');
              const rewritten = source.replace(/\bpath=("(?:[^"\\]|\\.)*")/g, (field, quoted: string) => {
                const value = JSON.parse(quoted) as string;
                const reference = value.startsWith('res://') ? value.slice(6) : path.posix.join(sourceDir, value);
                const mapped = adopted.get(reference);
                return mapped ? `path=${JSON.stringify(`res://${mapped}`)}` : field;
              });
              await writeFile(target, rewritten);
              continue;
            }
            if (path.extname(file.ref).toLowerCase() !== '.json') continue;
            const sourceDir = path.posix.dirname(path.relative(candidateRoot, file.ref).replaceAll('\\', '/'));
            const destination = written[index]!;
            const rewrite = (value: unknown): unknown => {
              if (typeof value === 'string') {
                const direct = adopted.get(value); if (direct) return direct;
                const sibling = adopted.get(path.posix.join(sourceDir, value));
                return sibling ? path.posix.relative(path.posix.dirname(destination), sibling) : value;
              }
              if (Array.isArray(value)) return value.map(rewrite);
              if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, val]) => [key, rewrite(val)]));
              return value;
            };
            const target = await recipePath(projectRoot, destination);
            const descriptor: unknown = JSON.parse(await readFile(target, 'utf8'));
            await writeFile(target, `${JSON.stringify(rewrite(descriptor), null, 2)}\n`);
          }
          // Hashed once the descriptors hold their final bytes, as a stream and before the transaction
          // opens: a large result read whole and synchronously stalled every request the daemon served.
          const hashes = new Map<string, string>();
          for (const rel of written) hashes.set(rel, await hashAssetFile(path.join(projectRoot, rel)));
          this.deps.db.transaction(() => {
            for (const rel of written) {
              const contentHash = hashes.get(rel)!;
              recordAssetProvenance(this.deps.db, { projectId, relPath: rel, contentHash, origin: 'generated', recipeRunId: id,
                ...(candidate.mediaTaskId ? { mediaTaskId: candidate.mediaTaskId } : {}), provider: record.run.model.provider, model: record.run.model.id,
                promptText: record.prompt, referenceHashes: record.referenceHashes, params: { recipeId: record.run.recipeId, recipeVersion: record.run.recipeVersion, inputs: record.run.inputs, ...(record.run.styleId !== undefined ? { styleId: record.run.styleId } : {}) } });
            }
          })();
          candidate.adoptedPaths = written;
          if (record.run.projectId === null) candidate.adoptedProjectId = projectId;
          await this.save(record);
        } catch (error) {
          if (candidate.adoptedPaths !== written) for (const rel of written) await rm(await recipePath(projectRoot, rel), { force: true });
          throw error;
        }
      }
      return this.get(scope, id);
    } finally { this.adopting.delete(id); }
  }
  /** A no-game run's output folder and name, rendered for the engine of the game it is saved into. */
  private outputFor(record: StoredRun, engine: EngineProfile | null | undefined): { dir: string; name: string } {
    if (!record.outputTemplate) return record.output;
    const variables = recipeVariables(record.run.inputs, engine, record.standIn);
    const dir = renderRecipeTemplate(record.outputTemplate.dir, variables);
    if (!isRecipeRelativePath(dir)) throw new Error('Rendered output.dir must be relative and contain no ..');
    return { dir, name: recipeFileName(renderRecipeTemplate(record.outputTemplate.name, variables)) };
  }
}

/**
 * The project id a no-game run's hosted job is recorded under. The job table has no link to
 * projects and delivers into the run's staging folder (`write_root`), so it names no game.
 */
export const NO_GAME_HOSTED_PROJECT = '';

type LiveTask = ReturnType<RecipeExecutorDeps['mediaTasks']['createMediaTask']>;
/** The fields of a media task a candidate updates, for a run with no game, which keeps no task. */
function detachedTask(): Pick<LiveTask, 'id' | 'status' | 'file' | 'error' | 'endedAt'> {
  return { id: randomUUID(), status: 'queued' } as Pick<LiveTask, 'id' | 'status' | 'file' | 'error' | 'endedAt'>;
}

