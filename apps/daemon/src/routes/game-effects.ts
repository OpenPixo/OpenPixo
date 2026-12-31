import type { Express } from 'express';
import type { GameEffectKitResponse } from '@openpixo/contracts';
import { gameEffectKit } from '../game/effects/kit.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { projectCallerRoute } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import type { RegisterGameMapRoutesDeps } from './game-map.js';

/** Reading only: `pixo game effect` writes its files inside the caller's own process, like `pixo game map`. */
export function registerGameEffectRoutes(app: Express, ctx: RegisterGameMapRoutesDeps): void {
  app.get('/api/projects/:id/game/effects/kit', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false }, async (_req, res, { project }) => {
    const dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    res.setHeader('Cache-Control', 'no-store');
    res.json(await gameEffectKit(dir, ctx.sdkDir, detectEngineProfile(dir, { resolveOnPath: () => null })) satisfies GameEffectKitResponse);
  }));
}
