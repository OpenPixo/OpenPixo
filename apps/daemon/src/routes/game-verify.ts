import { PRODUCT_CLI_NAME, GAME_SCREENSHOT_HOST_UNAVAILABLE, parseGameCaptureCondition, parseGameCaptureWait, parseGameCompareTarget, parseGameUrlQuery,
  parseGameViewport } from '@openpixo/contracts';
import { mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { GAME_VERIFY_STEPS, type EngineProfile, type GameInstallDepsResult, type GameVerifyContext, type GameVerifyResult, type GameVerifyRequest, type GameWebCaptureRequest } from '@openpixo/contracts';
import { readAppConfig } from '../app-config.js';
import { getProject } from '../db.js';
import { gameChangedSince } from '../game/changed-since.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { writeFontCache } from '../game/font-cache.js';
import { gameDependenciesInstalled, resolveGameCommandDirectory } from '../game/install-deps.js';
import type { GameMidChange } from '../game/mid-change.js';
import { gameLocalUrl, gameToolResolver, verifyGame, type GameWebCapture } from '../game/verify.js';
import { gameFrozenDir } from '../game/frozen-copy.js';
import { firstScreenReview, gameVerifyArtifact, gameVerifyArtifactDir, gameVerifyImage, onlyLatestPicture, registerGameVerifyResult, withLatestPicture } from '../game/verify-store.js';
import { authorizeProjectCaller } from '../http/project-caller.js';
import { isAgentToken } from '../http/tool-request-auth.js';
import { recheckUserApproval } from '../http/user-approval.js';
import { resolveProjectDir } from '../projects.js';
import type { RouteDeps } from '../server-context.js';
import type { ToolTokenGrant } from '../tool-tokens.js';
import { gameVerifiedProperties, type GameFunnelRecorder } from '../game/game-funnel.js';

export interface RegisterGameVerifyRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  captureGameWeb?: GameWebCapture | null;
  /** Installs a game's missing packages the way Run does. */
  installPackages?: (projectId: string) => Promise<GameInstallDepsResult>;
  /** Counts verification and playtest outcomes, with the user's consent; absent in tests. */
  gameFunnel?: GameFunnelRecorder;
  /** Learns when the AI has run the game and it went well. */
  midChange?: GameMidChange;
}

/**
 * A web game that was never run here, such as a copy, has no packages yet, and its scripts would
 * end in a tool that is not found. Installs them first; answers the request when that fails.
 */
export async function gamePackagesReady(ctx: RegisterGameVerifyRoutesDeps, req: Request, res: Response, projectDir: string, { engine, commands }: EngineProfile): Promise<boolean> {
  const command = commands.run ?? commands.build ?? commands.check;
  if (!ctx.installPackages || !command || !['phaser', 'threejs', 'web-generic'].includes(engine)) return true;
  if (await gameDependenciesInstalled(await resolveGameCommandDirectory(projectDir, command.cwd))) return true;
  if (!recheckUserApproval(req, res)) return false;
  if ((await ctx.installPackages(String(req.params.id))).status === 'installed') return true;
  ctx.http.sendApiError(res, 409, 'CONFLICT', "The game's packages could not be installed. Press Run first.", { details: { reasonCode: 'DEPENDENCIES_MISSING' } });
  return false;
}

function parseRequest(body: unknown): GameVerifyRequest {
  const value = (body ?? {}) as GameVerifyRequest;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['steps', 'screenshot', 'runId', 'viewport', 'compare', 'waitMs', 'waitFor', 'query'].includes(key))
    || (value.steps !== undefined && (!Array.isArray(value.steps) || value.steps.length > 3 || value.steps.some(step => !GAME_VERIFY_STEPS.includes(step))))
    || (value.screenshot !== undefined && typeof value.screenshot !== 'boolean')
    || (value.runId !== undefined && (typeof value.runId !== 'string' || value.runId.length > 200))) throw new Error('Invalid game verification request');
  return { ...value, ...(value.viewport === undefined ? {} : { viewport: parseGameViewport(value.viewport) }),
    ...(value.compare === undefined ? {} : { compare: parseGameCompareTarget(value.compare) }),
    ...(value.waitMs === undefined ? {} : { waitMs: parseGameCaptureWait(value.waitMs) }),
    ...(value.waitFor === undefined ? {} : { waitFor: parseGameCaptureCondition(value.waitFor) }),
    ...(value.query === undefined ? {} : { query: parseGameUrlQuery(value.query) }) };
}

/** Recheck the stored first-screen proof and say which screen it is and why it no longer counts. */
async function withFirstScreen(result: GameVerifyResult, dir: string, projectDir: string, target: string): Promise<GameVerifyResult> {
  const review = await firstScreenReview(dir, projectDir, target);
  result.visualReview = review.status;
  result.firstScreen = review;
  return result;
}

export function registerGameVerifyRoutes(app: Express, ctx: RegisterGameVerifyRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest, isLocalSameOrigin, resolvedPortRef } = ctx.http;
  const error = (res: Response, caught: unknown) => sendApiError(res, 400, 'BAD_REQUEST', caught instanceof Error ? caught.message : String(caught));
  // A CLI-registered result was produced elsewhere; the engine the daemon last recorded is enough to group it.
  const registeredEngine = (id: string) => getProject(ctx.db, id)?.metadata?.engineProfile?.engine;
  async function authorize(req: Request, res: Response, write: boolean): Promise<{ grant?: ToolTokenGrant } | null> {
    const caller = await authorizeProjectCaller(ctx, req, res, String(req.params.id), { operation: 'game:verify', write,
      refusals: { token: 'A valid verification token for this project is required' } });
    return caller && (caller.grant ? { grant: caller.grant } : {});
  }
  async function context(req: Request, grant?: ToolTokenGrant): Promise<GameVerifyContext> {
    const id = String(req.params.id);
    const project = getProject(ctx.db, id)!;
    const projectDir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata);
    // A managed project's folder appears on first write; a brand-new game may not have one yet.
    await mkdir(projectDir, { recursive: true });
    const config = await readAppConfig(ctx.paths.RUNTIME_DATA_DIR);
    const toolPaths = config.gameEnginePaths ?? {};
    return { profile: detectEngineProfile(projectDir, { enginePaths: toolPaths }), projectDir, runtimeDataDir: ctx.paths.RUNTIME_DATA_DIR,
      artifactDir: gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, id), frozenDir: gameFrozenDir(ctx.paths.ARTIFACTS_DIR, id), toolPaths,
      ...(project.metadata?.templateId === 'phaser3-vite' && project.metadata.gamePlan?.visualTarget
        ? { visualTarget: project.metadata.gamePlan.visualTarget } : {}),
      webCaptureAvailable: typeof ctx.captureGameWeb === 'function', ...(grant ? { runId: grant.runId } : {}) };
  }

  app.get('/api/projects/:id/game/verify/context', requireLocalDaemonRequest, async (req, res) => {
    try {
      const auth = await authorize(req, res, true); if (!auth) return;
      const body = await context(req, auth.grant);
      await mkdir(body.artifactDir, { recursive: true });
      // The commands that ask for this draw words into their pictures, inside the agent's sandbox.
      await writeFontCache();
      res.setHeader('Cache-Control', 'no-store'); res.json(body);
    } catch (caught) { error(res, caught); }
  });
  app.post('/api/projects/:id/game/verify', requireLocalDaemonRequest, async (req, res) => {
    // Reject even expired/revoked agent tokens. This route must never become a sandbox escape.
    if (isAgentToken(req)) { sendApiError(res, 403, 'FORBIDDEN', `Agent verification must execute inside the ${PRODUCT_CLI_NAME} CLI process`); return; }
    if (!isLocalSameOrigin(req, resolvedPortRef.current)) { sendApiError(res, 403, 'FORBIDDEN', 'local origin required'); return; }
    try {
      if (!await authorize(req, res, true)) return;
      const request = parseRequest(req.body);
      const prepared = await context(req);
      if (!await gamePackagesReady(ctx, req, res, prepared.projectDir, prepared.profile)) return;
      // Only the game view calls this route (agents verify in the CLI). Its `compare` is the last
      // result's target sent again, so an image renamed or deleted since must not block screenshots.
      const result = await verifyGame({ ...prepared, request, resolveTool: gameToolResolver(prepared.toolPaths), whenCompareMissing: 'skip',
        ...(ctx.captureGameWeb ? { captureWeb: ctx.captureGameWeb } : {}) });
      const registered = await registerGameVerifyResult(prepared.artifactDir, result, undefined, prepared.visualTarget);
      if (prepared.visualTarget && registered.visualReview === 'needs-replay') {
        await withFirstScreen(registered, prepared.artifactDir, prepared.projectDir, prepared.visualTarget);
      }
      ctx.gameFunnel?.record(req, 'game_verified', gameVerifiedProperties({ result: registered, engine: prepared.profile.engine, actor: 'user', mode: 'verify' }));
      res.json(await withLatestPicture(prepared.artifactDir, registered));
    } catch (caught) { error(res, caught); }
  });
  app.post('/api/projects/:id/game/verify/register', requireLocalDaemonRequest, async (req, res) => {
    try {
      const auth = await authorize(req, res, true); if (!auth) return;
      const request = parseRequest({ runId: req.body?.runId });
      if (auth.grant && request.runId && request.runId !== auth.grant.runId) throw new Error('runId must match the tool token');
      const id = String(req.params.id), dir = gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, id);
      const meta = getProject(ctx.db, id)?.metadata;
      const firstTarget = meta?.templateId === 'phaser3-vite' ? meta.gamePlan?.visualTarget : undefined;
      const registered = await registerGameVerifyResult(dir, req.body?.result, auth.grant?.runId, firstTarget);
      if (auth.grant) ctx.midChange?.checked(id, registered);
      if (firstTarget && registered.visual?.target === firstTarget && registered.status === 'passed') {
        await withFirstScreen(registered, dir, resolveProjectDir(ctx.paths.PROJECTS_DIR, id, meta), firstTarget);
      }
      ctx.gameFunnel?.record(req, 'game_verified', gameVerifiedProperties({ result: registered, engine: registeredEngine(id),
        actor: auth.grant ? 'agent' : 'user', mode: 'verify' }));
      res.json(registered);
    } catch (caught) { error(res, caught); }
  });
  app.post('/api/projects/:id/game/verify/capture', requireLocalDaemonRequest, async (req, res) => {
    try {
      if (!await authorize(req, res, true)) return;
      const input = req.body as GameWebCaptureRequest;
      if (!input || !gameLocalUrl(input.url) || !Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 120_000) throw new Error('Invalid local game capture request');
      parseGameCaptureWait(input.waitMs);
      if (input.viewport !== undefined) parseGameViewport(input.viewport);
      if (input.waitFor !== undefined) {
        if (input.playtest !== undefined) throw new Error('A playtest capture cannot also wait for a condition');
        parseGameCaptureCondition(input.waitFor);
      }
      if (input.enlarge !== undefined && typeof input.enlarge !== 'boolean') throw new Error('Invalid local game capture request');
      res.json(ctx.captureGameWeb ? await ctx.captureGameWeb(input) : GAME_SCREENSHOT_HOST_UNAVAILABLE);
    } catch (caught) { error(res, caught); }
  });
  app.get('/api/projects/:id/game/verify/latest', requireLocalDaemonRequest, async (req, res) => {
    try {
      if (!await authorize(req, res, false)) return;
      const dir = gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, String(req.params.id));
      res.setHeader('Cache-Control', 'no-store');
      try {
        const latest = path.join(dir, 'latest.json');
        const result = JSON.parse(await readFile(latest, 'utf8')) as GameVerifyResult;
        const id = String(req.params.id), meta = getProject(ctx.db, id)?.metadata, live = req.get('X-OpenPixo-Live') === '1';
        const projectDir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, meta);
        const target = meta?.templateId === 'phaser3-vite' ? meta.gamePlan?.visualTarget : undefined;
        // Live polls pick up frames cheaply. Look through the game's files once the turn settles.
        if (target && !live) await withFirstScreen(result, dir, projectDir, target);
        if (!live && await gameChangedSince(projectDir, (await stat(latest)).mtimeMs)) result.gameChangedSince = true;
        res.json(await withLatestPicture(dir, result));
      }
      catch (caught) { if ((caught as NodeJS.ErrnoException).code === 'ENOENT') res.json(await onlyLatestPicture(dir)); else throw caught; }
    } catch (caught) { error(res, caught); }
  });
  app.get('/api/projects/:id/game/verify/:ref', requireLocalDaemonRequest, async (req, res) => {
    try {
      if (!await authorize(req, res, false)) return;
      const dir = gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, String(req.params.id));
      const ref = String(req.params.ref);
      let file: string;
      try { file = await gameVerifyArtifact(dir, ref, 'log'); }
      catch { file = (await gameVerifyImage(dir, ref)).path!; }
      res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
      res.type(file.endsWith('.jpg') ? 'jpeg' : file.endsWith('.png') ? 'png' : 'text/plain').send(await readFile(file));
    } catch { sendApiError(res, 404, 'NOT_FOUND', 'Verification artifact not found'); }
  });
}
