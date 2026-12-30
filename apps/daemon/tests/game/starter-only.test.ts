import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Response } from 'express';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { GameRunStatus } from '@openpixo/contracts';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { registerGameRunRoutes, type RegisterGameRunRoutesDeps } from '../../src/routes/game-run.js';

/*
 * First-time user, 2026-12-30: they pressed Run while the AI was building. For ten minutes the starter's dark screen
 * with a green square stood where the picture they had chosen had been, and nothing said that it was not their game.
 */
const templatesRoot = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));
let root: string, game: string, base: string;
let stop: () => Promise<void>;

async function open(templateId: string | undefined, files = templateId): Promise<void> {
  if (files) await cp(path.join(templatesRoot, files, 'files'), game, { recursive: true });
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: game, ...(templateId ? { templateId } : {}) } as never, createdAt: 1, updatedAt: 1 });
  const app = express(); app.use(express.json());
  const dispose = registerGameRunRoutes(app, {
    db, paths: { PROJECTS_DIR: path.join(root, 'projects'), RUNTIME_DATA_DIR: root }, templatesRoot,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: Response, code: number, error: string, message: string) => res.status(code).json({ error, message }) },
    authorizeProjectRequest: async () => true,
  } as unknown as RegisterGameRunRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/projects/game/game/run`;
  stop = async () => { await dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase(); };
}
const status = async () => (await (await fetch(base)).json()) as GameRunStatus;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-starter-only-'));
  game = path.join(root, 'game');
});
afterEach(async () => {
  await stop();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it.each([['phaser3-vite', 'src/main.ts'], ['threejs-vite', 'src/main.ts'], ['godot4-2d', 'game/game.gd']])(
  'says that %s still shows only its starter, until the AI writes the first screen', async (id, entry) => {
    await open(id);
    expect(await status()).toEqual({ status: 'idle', starterOnly: true });
    // Rules, numbers and art come first in a build, and none of them is on the screen yet. Git may change line endings.
    await writeFile(path.join(game, path.dirname(entry), 'rules.ts'), 'export const letters = 5;\n');
    const file = path.join(game, entry), text = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
    await writeFile(file, text.replaceAll('\n', '\r\n'));
    expect(await status()).toHaveProperty('starterOnly', true);
    await writeFile(file, `${text}\n// the game\n`);
    expect(await status()).toEqual({ status: 'idle' });
  });

it('a change to the starter\'s numbers alone is still the starter', async () => {
  await open('phaser3-vite');
  await writeFile(path.join(game, 'src/tuning.ts'), 'export const tuning = { playerSpeed: 1 };\n');
  expect(await status()).toHaveProperty('starterOnly', true);
});

it.each([
  ['a starter that is a game already', 'phaser3-survivors', 'phaser3-survivors'],
  ['the sample game', 'phaser3-sample-platformer', 'phaser3-sample-platformer'],
  ['a game OpenPixo did not start', undefined, 'phaser3-vite'],
  ['a starter this version no longer has', 'phaser2-vite', 'phaser3-vite'],
])('does not take %s for an empty one', async (_what, id, files) => {
  await open(id, files);
  expect(await status()).toEqual({ status: 'idle' });
});
