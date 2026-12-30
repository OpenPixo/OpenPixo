import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { freezeGame, gameFrozenDir, isBeforeTurnCopy, removeRunFrozenGames } from '../../src/game/frozen-copy.js';
import { runGameCli } from '../../src/game/verify-cli.js';
import { checkpointStore } from '../../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { registerProjectCheckpointRoutes, type RegisterProjectCheckpointRoutesDeps } from '../../src/routes/project-checkpoints.js';
import { openPlanGame, type PlanGame } from './plan-game-fixture.js';

/**
 * "It is too easy" was answered in three games of the first bench round without the old number, so nobody
 * could say whether it was harder now. Both versions are played with one player, from one command each.
 */
const profile = { engine: 'phaser', commands: {}, languages: [], assetRoots: [], evidence: [], confidence: 'verified', importMetadata: 'none' } as unknown as EngineProfile;
let game: PlanGame, frozenDir: string, base: string, close: () => Promise<unknown>;
const put = async (file: string, bytes: string | Buffer) => { const full = path.join(game.folder(), file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, bytes); };
const checkpoints = () => new ProjectCheckpoints(game.folder(), undefined, checkpointStore(game.root, 'game'), true);
const begin = (runId: string) => checkpoints().snapshot({ runId, conversationId: 'chat', summary: 'Make it harder' });

beforeEach(async () => {
  game = await openPlanGame({ realTime: true });
  frozenDir = gameFrozenDir(game.artifactsRoot, 'game');
  const app = express(), listening = app.listen(0, '127.0.0.1');
  app.get('/api/projects/:id/game/verify/context', (_req, res) => { res.json({ projectDir: game.folder(), frozenDir, profile, runId: 'run-2' }); });
  registerProjectCheckpointRoutes(app, { db: game.db, paths: { PROJECTS_DIR: game.projectsRoot, RUNTIME_DATA_DIR: game.root }, isProjectBusy: () => true, planKept: () => true,
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterProjectCheckpointRoutesDeps);
  await once(listening, 'listening');
  base = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  close = () => new Promise(done => { listening.close(done); listening.closeAllConnections(); });
});
afterEach(async () => { vi.restoreAllMocks(); process.exitCode = undefined; await close(); await game.close(); });

async function freeze(...args: string[]): Promise<{ frozen: string; dir: string; changedInTurn?: number; error?: { message: string } }> {
  let text = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { text += String(chunk); return true; });
  try { await runGameCli(['freeze', ...args, '--project', 'game', '--daemon-url', base, '--json']); } finally { out.mockRestore(); }
  return JSON.parse(text);
}

it('copies the game as this turn found it, with the checks as they are now', async () => {
  await put('src/enemy.js', 'export const speed = 1;\n');
  await put('art/hero.png', Buffer.from([137, 80, 0, 255, 10, 13]));
  await put('src/easy.js', 'export const lives = 9;\n');
  await put('.gitignore', '*.local\n');
  await begin('run-1');
  await put('src/enemy.js', 'export const speed = 2;\n');
  await begin('run-2');
  await put('src/enemy.js', 'export const speed = 5;\n');
  await put('art/hero.png', Buffer.from([1, 2, 3]));
  await rm(path.join(game.folder(), 'src/easy.js'));
  await put('src/new/boss.js', 'export const boss = true;\n');
  await put('checks/player.js', 'export default () => ({});\n');

  const { frozen, dir, changedInTurn } = await freeze('--before-turn');
  expect(isBeforeTurnCopy(frozen)).toBe(true);
  expect(changedInTurn).toBe(5);
  const text = (file: string) => readFile(path.join(dir, file), 'utf8');
  expect(await text('src/enemy.js')).toBe('export const speed = 2;\n');
  expect(await text('src/easy.js')).toBe('export const lives = 9;\n');
  expect(await readFile(path.join(dir, 'art/hero.png'))).toEqual(Buffer.from([137, 80, 0, 255, 10, 13]));
  expect(existsSync(path.join(dir, 'src/new/boss.js'))).toBe(false);
  expect(await text('checks/player.js')).toContain('export default');
  // The game itself stays as the turn made it.
  expect(await readFile(path.join(game.folder(), 'src/enemy.js'), 'utf8')).toBe('export const speed = 5;\n');
  expect(isBeforeTurnCopy((await freeze()).frozen)).toBe(false);
});

it('says so when the app kept nothing from before', async () => {
  await put('src/enemy.js', 'export const speed = 1;\n');
  expect((await freeze('--before-turn')).error!.message).toContain('kept no state of this game from before the turn');
  expect(process.exitCode).toBe(1);
});

it('stays beside the last two copies of the run, and goes with them', async () => {
  await put('src/enemy.js', 'now');
  const copy = async (turn: boolean, minutesAgo: number) => {
    const made = await freezeGame({ profile, projectDir: game.folder(), frozenDir, runId: 'run-2', ...(turn ? { turn: { paths: ['src/enemy.js', '../outside.js', 'node_modules/a.js'], before: async () => Buffer.from('before') } } : {}) });
    const then = new Date(Date.now() - minutesAgo * 60_000);
    await utimes(made.dir, then, then);
    return made.dir;
  };
  const before = await copy(true, 9), first = await copy(false, 8), second = await copy(false, 7), third = await copy(false, 6);
  expect(await readFile(path.join(before, 'src/enemy.js'), 'utf8')).toBe('before');
  expect(existsSync(path.join(before, 'node_modules'))).toBe(false);
  expect(existsSync(path.join(path.dirname(before), 'outside.js'))).toBe(false);
  expect([before, first, second, third].map(dir => existsSync(dir))).toEqual([true, false, true, true]);
  const again = await copy(true, 5);
  expect([before, again, second].map(dir => existsSync(dir))).toEqual([false, true, true]);
  await removeRunFrozenGames(frozenDir, 'run-2');
  expect([again, second, third].map(dir => existsSync(dir))).toEqual([false, false, false]);
});
