import type { Express } from 'express';
import { gameMomentsOf, type GameMomentsResponse } from '@openpixo/contracts';
import { detectEngineProfile } from '../game/engine-detect.js';
import { untriedPlaces } from '../game/map/used.js';
import { readGameMoments } from '../game/moments-store.js';
import type { GamePlanKeeper } from '../game/plan-keeper.js';
import { gameVerifyArtifactDir } from '../game/verify-store.js';
import { projectCallerRoute } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterGameMomentsRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  planKeeper: Pick<GamePlanKeeper, 'view'>;
}

/** What the plan promises, beside the pictures playtests took of it. Reading only: a playtest is what adds to it. */
export function registerGameMomentsRoutes(app: Express, ctx: RegisterGameMomentsRoutesDeps): void {
  app.get('/api/projects/:id/game/moments', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false }, async (_req, res, { project }) => {
    const view = project.metadata?.gamePlan?.status === 'approved' ? await ctx.planKeeper.view(project.id) : null;
    const kept = await readGameMoments(gameVerifyArtifactDir(ctx.paths.ARTIFACTS_DIR, project.id)), dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    // Before the first playtest nobody has tried anything, and that needs no telling.
    const places = kept ? await untriedPlaces(dir, detectEngineProfile(dir, { resolveOnPath: () => null }), kept.walked).catch(() => []) : [];
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...(view ? gameMomentsOf(view, kept) : { moments: [], tracked: false, currentStage: null, unseen: [], unknown: [] }), ...(places.length ? { places } : {}) } satisfies GameMomentsResponse);
  }));
}
