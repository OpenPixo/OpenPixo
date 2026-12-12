import type { Express, Request, Response } from 'express';
import { gamePlanIsPending, isGameContentRequest } from '@openpixo/contracts';
import { getProject } from '../db.js';
import { applyGameContent, GameContentError, readGameContent } from '../game/content.js';
import { bearerTokenFromRequest } from '../http/tool-request-auth.js';
import { resolveProjectDir } from '../projects.js';
import { checkpointStore } from '../projects/checkpoint-store.js';
import type { ProjectMutations } from '../projects/mutations.js';
import type { RouteDeps } from '../server-context.js';
import { toolTokenRegistry } from '../tool-tokens.js';
import { publicFileMutationHandler } from './public-file-mutation-handler.js';

export interface RegisterGameContentRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  publicFileMutations?: ProjectMutations;
}

export function registerGameContentRoutes(app: Express, ctx: RegisterGameContentRoutesDeps): void {
  const { sendApiError, requireLocalDaemonRequest, isLocalSameOrigin, resolvedPortRef } = ctx.http;
  const endpoint = '/api/projects/:id/game/content';

  async function respond(req: Request, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const body: unknown = req.method === 'GET' ? undefined : req.body;
      const write = req.method === 'POST' && req.body?.action === 'replace';
      const mode = write ? { mode: 'write' as const, capability: 'writeFiles' as const } : { mode: 'read' as const };
      const token = bearerTokenFromRequest(req);
      if (token?.startsWith('pixott_')) {
        const grant = toolTokenRegistry.validate(token, { operation: write ? 'game:content:write' : 'game:content:read', endpoint });
        if (!grant.ok || grant.grant.projectId !== id) {
          sendApiError(res, 403, 'FORBIDDEN', 'A content token for this project is required');
          return;
        }
        if (!await ctx.authorizeProjectToolRequest(res, id, mode)) return;
      } else {
        if (req.method === 'POST' && !isLocalSameOrigin(req, resolvedPortRef.current)) {
          sendApiError(res, 403, 'FORBIDDEN', 'Local origin required');
          return;
        }
        if (!await ctx.authorizeProjectRequest(req, res, id, mode)) return;
      }
      const project = getProject(ctx.db, id);
      if (!project) { sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'Project not found'); return; }
      if (write && gamePlanIsPending(project.metadata)) {
        sendApiError(res, 409, 'GAME_PLAN_NOT_APPROVED', 'Approve the game plan before saving content');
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
  app.post(endpoint, requireLocalDaemonRequest, publicFileMutationHandler(ctx.publicFileMutations, respond));
}
