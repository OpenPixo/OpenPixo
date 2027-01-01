import type { Express, Request, Response } from 'express';
import type { GameTuningSetRequest } from '@openpixo/contracts';
import type { GameMidChange } from '../game/mid-change.js';
import { discoverGameTuning, GameTuningError, setGameTuningValue } from '../game/tuning.js';
import { checkpointStore } from '../projects/checkpoint-store.js';
import { authorizeProjectCaller } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import type { RouteDeps } from '../server-context.js';
import { recheckUserApproval } from '../http/user-approval.js';
import type { ProjectMutations } from '../projects/mutations.js';
import { publicFileMutationHandler } from './public-file-mutation-handler.js';

export interface RegisterGameTuningRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  publicFileMutations?: ProjectMutations;
  midChange?: GameMidChange;
}

export function registerGameTuningRoutes(app: Express, ctx: RegisterGameTuningRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest } = ctx.http;
  function error(res: Response, caught: unknown): void {
    const code = caught instanceof GameTuningError ? caught.code : 'TUNING_READ_FAILED';
    const status = code === 'TUNING_CONFLICT' ? 409 : code === 'TUNING_NOT_FOUND' ? 404 : code === 'TUNING_UNSAFE_PATH' ? 403
      : code === 'TUNING_INVALID_VALUE' || code === 'TUNING_INVALID_REQUEST' ? 400 : 500;
    sendApiError(res, status, code, caught instanceof GameTuningError ? caught.message : 'Tuning source is unavailable');
  }
  async function authorize(req: Request, res: Response, write: boolean): Promise<string | null> {
    const caller = await authorizeProjectCaller(ctx, req, res, String(req.params.id), { operation: write ? 'game:tuning:write' : 'game:tuning:read', write,
      refusals: { token: 'A tuning token for this project is required' } });
    return caller && resolveProjectDir(ctx.paths.PROJECTS_DIR, caller.project.id, caller.project.metadata);
  }
  app.get('/api/projects/:id/game/tuning', requireLocalDaemonRequest, async (req, res) => {
    try {
      const root = await authorize(req, res, false); if (!root) return;
      res.setHeader('Cache-Control', 'no-store'); res.json(await discoverGameTuning(root));
    } catch (caught) { error(res, caught); }
  });
  app.patch('/api/projects/:id/game/tuning', requireLocalDaemonRequest, publicFileMutationHandler(ctx.publicFileMutations, async (req, res) => {
    try {
      const root = await authorize(req, res, true); if (!root || !recheckUserApproval(req, res)) return;
      const body: unknown = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).some(key => !['id', 'value', 'fileHash'].includes(key))
        || !['number', 'boolean', 'string'].includes(typeof (body as GameTuningSetRequest).value)) {
        throw new GameTuningError('TUNING_INVALID_REQUEST', 'A literal value, parameter id and file hash are required');
      }
      res.setHeader('Cache-Control', 'no-store'); res.json(await setGameTuningValue(root, body as GameTuningSetRequest, { checkpointStore: checkpointStore(ctx.paths.RUNTIME_DATA_DIR, String(req.params.id)) }));
    } catch (caught) { error(res, caught); }
  }, ctx.midChange));
}
