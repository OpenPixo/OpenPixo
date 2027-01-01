import type { Express, Request, Response } from 'express';
import { gamePlanIsPending, isGameContentRequest } from '@openpixo/contracts';
import { applyGameContent, GameContentError, readGameContent } from '../game/content.js';
import type { GameMidChange } from '../game/mid-change.js';
import { authorizeProjectCaller, GAME_PLAN_NOT_APPROVED } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import { checkpointStore } from '../projects/checkpoint-store.js';
import type { ProjectMutations } from '../projects/mutations.js';
import type { RouteDeps } from '../server-context.js';
import { publicFileMutationHandler } from './public-file-mutation-handler.js';

export interface RegisterGameContentRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  publicFileMutations?: ProjectMutations;
  midChange?: GameMidChange;
}

export function registerGameContentRoutes(app: Express, ctx: RegisterGameContentRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest } = ctx.http;
  const endpoint = '/api/projects/:id/game/content';
  const planning = 'Approve the game plan before saving content';

  async function respond(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const body: unknown = req.method === 'GET' ? undefined : req.body;
      const write = req.method === 'POST' && req.body?.action === 'replace';
      const caller = await authorizeProjectCaller(ctx, req, res, id, { operation: write ? 'game:content:write' : 'game:content:read', write,
        refusals: { token: 'A content token for this project is required', origin: 'Local origin required', planning } });
      if (!caller) return;
      const { project } = caller;
      // The content table comes from the plan, so here the user waits for it too.
      if (write && gamePlanIsPending(project.metadata)) {
        sendApiError(res, 409, GAME_PLAN_NOT_APPROVED, planning);
        return;
      }
      const root = resolveProjectDir(ctx.paths.PROJECTS_DIR, id, project.metadata);
      res.setHeader('Cache-Control', 'no-store');
      if (req.method === 'GET' || req.method === 'HEAD') {
        res.json(await readGameContent(root));
        return;
      }
      if (!isGameContentRequest(body)) {
        sendApiError(res, 400, 'CONTENT_INVALID_REQUEST', 'Expected a content document and a valid action. Saving requires the original file hash.');
        return;
      }
      res.json(await applyGameContent(root, body, checkpointStore(ctx.paths.RUNTIME_DATA_DIR, id)));
    } catch (error) {
      if (error instanceof GameContentError) sendApiError(res, error.status, error.code, error.message);
      else sendApiError(res, 500, 'CONTENT_UNAVAILABLE', 'Could not access the project content file');
    }
  }

  app.get(endpoint, requireLocalDaemonRequest, respond);
  app.post(endpoint, requireLocalDaemonRequest, publicFileMutationHandler(ctx.publicFileMutations, respond, ctx.midChange));
}
