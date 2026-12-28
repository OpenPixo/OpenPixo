import type { Express } from 'express';
import { GAME_WORKER_ROLES, type GameWorkerGuideResponse, type GameWorkerRole } from '@openpixo/contracts';
import { projectCallerRoute } from '../http/project-caller.js';
import type { RouteDeps } from '../server-context.js';
import type { GameWorkerGuides } from '../game/worker-guides.js';

export interface RegisterGameWorkerRoutesDeps extends RouteDeps<'db' | 'http' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  guides: GameWorkerGuides;
}

/** Only an agent inside a run has a worker to instruct, so there is nothing here for the app's own pages. */
export function registerGameWorkerRoutes(app: Express, ctx: RegisterGameWorkerRoutesDeps): void {
  app.get('/api/projects/:id/game/worker/:role', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false, tokenOnly: true,
    refusals: { token: 'Worker instructions belong to an agent’s run. Start the worker from a chat.' } }, async (req, res, { grant }) => {
    const role = GAME_WORKER_ROLES.find(known => known === req.params.role) as GameWorkerRole | undefined;
    if (!role) { ctx.http.sendApiError(res, 400, 'BAD_REQUEST', `Choose a worker: ${GAME_WORKER_ROLES.join(' or ')}`); return; }
    const guide = grant ? ctx.guides.guide(grant.runId, role) : null;
    if (!guide) { ctx.http.sendApiError(res, 409, 'CONFLICT', 'This run has no such worker. The main agent does this job itself.'); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ role, guide } satisfies GameWorkerGuideResponse);
  }));
}
