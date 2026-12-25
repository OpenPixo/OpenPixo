import type { Express, Request, Response } from 'express';
import type { EngineProfileResponse, GamePlanStarter } from '@openpixo/contracts';
import { readAppConfig } from '../../app-config.js';
import { getProject, updateProject } from '../../db.js';
import { detectEngineProfile, ENGINE_DETECTOR_VERSION } from '../../game/engine-detect.js';
import { publicErrorMessage } from '../../http/api-errors.js';
import { resolveProjectDir } from '../../projects.js';
import type { PathDeps, RouteDeps } from '../../server-context.js';

export interface RegisterProjectEngineRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest'> {}

/**
 * After an undo to `at`, which can bring back the files of another starter. They are back by now, so this never fails it.
 * `mixed`: files of runs that went on beside the undone one stayed.
 */
export async function followRestoredStarter({ db, paths }: RouteDeps<'db'> & { paths: Pick<PathDeps, 'PROJECTS_DIR' | 'RUNTIME_DATA_DIR'> }, id: string, at: number, mixed: boolean): Promise<void> {
  try {
    if (!getProject(db, id)?.metadata?.engineProfile) return;
    const config = await readAppConfig(paths.RUNTIME_DATA_DIR);
    const metadata = getProject(db, id)?.metadata;
    if (!metadata?.engineProfile) return;
    const profile = detectEngineProfile(resolveProjectDir(paths.PROJECTS_DIR, id, metadata), { enginePaths: config.gameEnginePaths ?? {} });
    const { gamePlan, templateId: _undone, ...rest } = metadata;
    const starters: GamePlanStarter[] = gamePlan?.starters ?? [], sameEngine = profile.engine === metadata.engineProfile.engine;
    // Files that stayed can be the swap itself. Then the engine did not change either.
    const then = mixed && sameEngine ? undefined : starters.filter(starter => starter.at <= at).at(-1);
    if (gamePlan && then && then !== starters.at(-1)) {
      const { templateId } = then;
      updateProject(db, id, { metadata: { ...rest, gamePlan: { ...gamePlan, starters: [...starters, { ...then, at: Date.now() }] }, ...(templateId ? { templateId } : {}), engineProfile: profile } });
    } else if (!sameEngine) updateProject(db, id, { metadata: { ...metadata, engineProfile: profile } });
  } catch (error) { console.warn('[checkpoints] the starter did not go back with the files', { projectId: id, error }); }
}

export function registerProjectEngineRoutes(app: Express, ctx: RegisterProjectEngineRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest, isLocalSameOrigin, resolvedPortRef } = ctx.http;
  async function respond(req: Request, res: Response, refresh: boolean): Promise<void> {
    try {
      const id = String(req.params.id);
      const project = getProject(ctx.db, id);
      if (!project) { sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found'); return; }
      if (!await ctx.authorizeProjectRequest(req, res, id, { mode: 'read' })) return;
      const authorized = getProject(ctx.db, id);
      if (!authorized) { sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found'); return; }
      if (authorized.metadata?.baseDir !== project.metadata?.baseDir) {
        sendApiError(res, 409, 'CONFLICT', 'Project folder changed. Reload before detecting its engine.');
        return;
      }
      if (refresh && !isLocalSameOrigin(req, resolvedPortRef.current)) {
        sendApiError(res, 403, 'FORBIDDEN', 'local origin required'); return;
      }
      let profile = authorized.metadata?.engineProfile;
      // An unknown engine is not an answer to keep: a new game gets one when it is built.
      if (refresh || !profile || profile.engine === 'unknown' || profile.detectorVersion !== ENGINE_DETECTOR_VERSION) {
        const config = await readAppConfig(ctx.paths.RUNTIME_DATA_DIR);
        // Config loading is asynchronous: preserve any metadata written while it was read.
        const latest = getProject(ctx.db, id);
        if (!latest) { sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found'); return; }
        if (latest.metadata?.baseDir !== authorized.metadata?.baseDir) {
          sendApiError(res, 409, 'CONFLICT', 'Project folder changed. Reload before detecting its engine.');
          return;
        }
        const dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, latest.metadata);
        profile = detectEngineProfile(dir, { enginePaths: config.gameEnginePaths ?? {} });
        updateProject(ctx.db, id, { metadata: { kind: 'other', ...latest.metadata, engineProfile: profile } });
      }
      const body: EngineProfileResponse = { profile };
      res.setHeader('Cache-Control', 'no-store');
      res.json(body);
    } catch (error) {
      sendApiError(res, 400, 'BAD_REQUEST', publicErrorMessage(error));
    }
  }
  app.get('/api/projects/:id/engine', requireLocalDaemonRequest, (req, res) => respond(req, res, false));
  app.post('/api/projects/:id/engine/refresh', requireLocalDaemonRequest, (req, res) => respond(req, res, true));
}
