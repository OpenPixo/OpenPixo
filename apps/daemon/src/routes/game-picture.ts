import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';
import type { GamePicturePlayerResponse } from '@openpixo/contracts';
import { projectCallerRoute } from '../http/project-caller.js';
import type { RouteDeps } from '../server-context.js';

export interface RegisterGamePictureRoutesDeps extends RouteDeps<'db' | 'http' | 'authorizeProjectRequest' | 'authorizeProjectToolRequest'> {
  /** The bundled `game-sdk` folder. */
  sdkDir: string;
}

/**
 * `pixo game picture` cuts and writes inside the caller's own process, like `game verify`, and paints
 * through the media route. All it needs from here is the player's source, which ships with the app.
 */
export function registerGamePictureRoutes(app: Express, ctx: RegisterGamePictureRoutesDeps): void {
  app.get('/api/projects/:id/game/picture/player', ctx.http.requireLocalDaemonRequest, projectCallerRoute(ctx, { operation: 'game:verify', write: false }, async (req, res) => {
    try {
      const godot = req.query.engine === 'godot', home = path.join(ctx.sdkDir, 'openpixo-picture'), player = path.join(home, godot ? 'godot' : 'phaser');
      const names = (await readdir(player)).filter(name => name.endsWith(godot ? '.gd' : '.ts')).sort();
      const files = await Promise.all([...names.map(name => ({ name, file: path.join(player, name) })), { name: 'README.md', file: path.join(godot ? player : home, 'README.md') }]
        .map(async ({ name, file }) => ({ name, text: await readFile(file, 'utf8') })));
      res.setHeader('Cache-Control', 'no-store');
      res.json({ files } satisfies GamePicturePlayerResponse);
    } catch { ctx.http.sendApiError(res, 500, 'INTERNAL_ERROR', 'The picture player is missing from this installation.'); }
  }));
}
