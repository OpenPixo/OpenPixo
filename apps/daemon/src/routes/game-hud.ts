import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { GAME_HUD_STYLES, gameHudEvidence, parseGameHudApplyRequest, parseGameHudPreviewRequest, parseGameHudUndoRequest, type GameHudApplyResponse, type GameHudPresetsResponse, type GameHudPreviewResponse, type GameHudUndoResponse } from '@openpixo/contracts';
import { gameChangedSince } from '../game/changed-since.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { applyHud, undoable, undoHud } from '../game/hud/apply.js';
import { HUD_NEEDS } from '../game/hud/guide.js';
import { GameHudError, hudManifest, installedHud, numbersShow, presetsFor, previewSides, type HudGame } from '../game/hud/kit.js';
import { hudPreview } from '../game/hud/preview.js';
import { HudReceipts } from '../game/hud/receipts.js';
import type { GameMidChange } from '../game/mid-change.js';
import { gameVerifyArtifactDir, latestPlaytest } from '../game/verify-store.js';
import { publicErrorMessage } from '../http/api-errors.js';
import { authorizeProjectCaller, projectCallerRoute, type ProjectCaller } from '../http/project-caller.js';
import type { ProjectMutations } from '../projects/mutations.js';
import { noteRunFileWrites } from '../projects/run-file-writes.js';
import { resolveProjectDir } from '../projects.js';
import type { RegisterGameMapRoutesDeps } from './game-map.js';
import { publicFileMutationHandler } from './public-file-mutation-handler.js';

export interface RegisterGameHudRoutesDeps extends RegisterGameMapRoutesDeps {
  /** One change of a project's files at a time. */
  publicFileMutations: ProjectMutations;
  midChange?: GameMidChange;
}

/** Ready-made treatments for damage numbers and health: looked at in a made-up fight, put into the game as its own files, and taken back. */
export function registerGameHudRoutes(app: Express, ctx: RegisterGameHudRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http, receipts = new HudReceipts(ctx.db), base = '/api/projects/:id/game/hud';
  const look = { operation: 'game:verify', write: false } as const, change = { operation: 'game:hud:write', write: true, refusals: { planning: 'Changing the HUD waits until the user approves the plan' } } as const;
  const gameOf = ({ project }: ProjectCaller): HudGame => {
    const projectDir = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    return { projectDir, sdkDir: ctx.sdkDir, profile: detectEngineProfile(projectDir, { resolveOnPath: () => null }) };
  };
  async function answer<T>(res: Response, work: () => Promise<T>): Promise<void> {
    try {
      const body = await work();
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) {
      const status = error instanceof GameHudError ? error.status : (error as { code?: unknown }).code === 'EPATHESCAPE' ? 403 : 500;
      sendApiError(res, status, ({ 400: 'BAD_REQUEST', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 500: 'INTERNAL_ERROR' } as const)[status], publicErrorMessage(error));
    }
  }
  /** What the caller got wrong, in the words of whoever found it. */
  const asked = (error: unknown): never => { throw new GameHudError(400, publicErrorMessage(error)); };
  const parsed = <T>(parse: (body: unknown) => T, req: Request): T => { try { return parse(req.body); } catch (error) { return asked(error); } };
  /** The caller is checked again in the queue: the game may be gone by then, or its plan open again. */
  const writes = <T>(work: (game: HudGame, caller: ProjectCaller, req: Request) => Promise<T>) => projectCallerRoute(ctx, change, (req, res, _caller, next) => publicFileMutationHandler(ctx.publicFileMutations, async () => {
    const caller = await authorizeProjectCaller(ctx, req, res, String(req.params.id), change);
    if (caller) await answer(res, () => work(gameOf(caller), caller, req));
  }, ctx.midChange)(req, res, next));
  const noted = ({ projectDir }: HudGame, { grant }: ProjectCaller, files: { file: string; change: string }[]) => noteRunFileWrites(grant?.runId, files.filter(one => !['kept', 'unchanged'].includes(one.change)).map(one => path.resolve(projectDir, one.file)));

  app.get(`${base}/presets`, requireLocalDaemonRequest, projectCallerRoute(ctx, look, (_req, res, caller) => answer(res, async (): Promise<GameHudPresetsResponse> => {
    const game = gameOf(caller), manifest = await hudManifest(ctx.sdkDir), { last, written } = receipts.read(caller.project.id), played = await latestPlaytest(gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, caller.project.id)), installed = await installedHud(game, manifest, written);
    return { engine: game.profile.engine, version: manifest.version, presets: presetsFor(manifest, game.profile).map(one => ({ ...one, needs: HUD_NEEDS[one.part] })), scenarios: manifest.scenarios,
      installed, limits: GAME_HUD_STYLES, undo: await undoable(game.projectDir, last),
      playtest: played && { atMs: played.atMs, changedSince: await gameChangedSince(game.projectDir, played.atMs), evidence: gameHudEvidence(played.report, await numbersShow(game, installed)) } };
  })));

  app.post(`${base}/preview`, requireLocalDaemonRequest, projectCallerRoute(ctx, look, (req, res, caller) => answer(res, async (): Promise<GameHudPreviewResponse> => {
    const request = parsed(parseGameHudPreviewRequest, req), manifest = await hudManifest(ctx.sdkDir), sides = await previewSides(gameOf(caller), manifest, request);
    return hudPreview({ sdkDir: ctx.sdkDir, manifest, sides, request }).catch(asked);
  })));

  app.post(`${base}/apply`, requireLocalDaemonRequest, writes(async (game, caller, req): Promise<GameHudApplyResponse> => {
    const done = await applyHud(game, receipts, caller.project.id, parsed(parseGameHudApplyRequest, req));
    // Most of these names stand in no command of the agent (run-file-writes.ts).
    if (!done.dryRun) noted(game, caller, done.files);
    return done;
  }));

  app.post(`${base}/undo`, requireLocalDaemonRequest, writes(async (game, caller, req): Promise<GameHudUndoResponse> => {
    const done = await undoHud(game.projectDir, receipts, caller.project.id, parsed(parseGameHudUndoRequest, req));
    noted(game, caller, done.files);
    return done;
  }));
}
