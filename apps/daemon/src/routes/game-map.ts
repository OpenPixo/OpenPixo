import type { Express } from 'express';
import { isGameMapName, type GameMapReaderResponse, type GameMapsResponse } from '@openpixo/contracts';
import { detectEngineProfile } from '../game/engine-detect.js';
import { drawMap } from '../game/map/draw.js';
import { lookAtMap, mapFolder, MapWatch } from '../game/map/files.js';
import { drawOver } from '../game/map/over/draw.js';
import { mapReader } from '../game/map/reader.js';
import { drawSide } from '../game/map/side/draw.js';
import { projectCallerRoute, type ProjectCaller } from '../http/project-caller.js';
import { resolveProjectDir } from '../projects.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterGameMapRoutesDeps extends RouteDeps<'db' | 'http' | 'paths' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  /** The bundled `game-sdk` folder. */
  sdkDir: string;
}

/**
 * The maps of a game, checked and drawn. Reading only: `pixo game map` writes its files inside the
 * caller's own process, like `game picture` and `game verify`, so they stay in the agent's sandbox.
 */
export function registerGameMapRoutes(app: Express, ctx: RegisterGameMapRoutesDeps): void {
  const { requireLocalDaemonRequest, sendApiError } = ctx.http, access = { operation: 'game:verify', write: false } as const;
  const watches = new Map<string, MapWatch>();
  const game = ({ project }: ProjectCaller) => {
    const dir = resolveProjectDir(ctx.paths.PROJECTS_DIR, project.id, project.metadata);
    return { dir, profile: detectEngineProfile(dir, { resolveOnPath: () => null }) };
  };

  app.get('/api/projects/:id/game/maps', requireLocalDaemonRequest, projectCallerRoute(ctx, access, async (_req, res, caller) => {
    const { dir, profile } = game(caller), folder = await mapFolder(dir, profile), key = `${dir}\n${folder}`, watch = watches.get(key) ?? new MapWatch(dir, folder);
    watches.delete(key);
    watches.set(key, watch);
    if (watches.size > 20) watches.delete(watches.keys().next().value!);
    // The app asks again after every change of a file, and no longer waits for its last question.
    const maps = await watch.look(() => !res.destroyed);
    if (res.destroyed) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ maps } satisfies GameMapsResponse);
  }));

  app.get('/api/projects/:id/game/maps/reader', requireLocalDaemonRequest, projectCallerRoute(ctx, access, async (req, res, caller) => {
    const { dir, profile } = game(caller);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ reader: await mapReader(dir, ctx.sdkDir, profile, req.query.for === 'side' ? 'side' : 'iso') } satisfies GameMapReaderResponse);
  }));

  /** The drawing of a place, or of the first trip through a wild area. */
  app.get('/api/projects/:id/game/maps/:map/drawing', requireLocalDaemonRequest, projectCallerRoute(ctx, access, async (req, res, caller) => {
    const { dir, profile } = game(caller), name = String(req.params.map), looked = isGameMapName(name) ? await lookAtMap(dir, await mapFolder(dir, profile), name, 'first') : null;
    if (looked?.side) {
      res.setHeader('Cache-Control', 'no-store');
      res.type('png').send(await drawSide(looked.side, looked.report.findings));
      return;
    }
    if (looked?.laid) {
      res.setHeader('Cache-Control', 'no-store');
      res.type('png').send(await drawOver(looked.laid));
      return;
    }
    const one = looked?.trips?.[0] ?? looked;
    if (!one?.map || !one.checked?.floor) { sendApiError(res, 404, 'NOT_FOUND', 'There is no such map to draw'); return; }
    res.setHeader('Cache-Control', 'no-store');
    res.type('png').send(await drawMap(one.map, one.checked.floor, one.checked.view!, one.checked.report.findings, one.checked.open));
  }));
}
