import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { GameVerifyResult } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { gameChangedSince, touchWithCheck } from '../../src/game/changed-since.js';
import { gameVerifyArtifactDir } from '../../src/game/verify-store.js';
import { registerGameVerifyRoutes, type RegisterGameVerifyRoutesDeps } from '../../src/routes/game-verify.js';

const CHECKED = Date.parse('2026-12-31T04:00:00Z');
let root: string, game: string;
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'changed-since-')); game = path.join(root, 'game'); });
afterEach(async () => { closeDatabase(); await rm(root, { recursive: true, force: true }); });

/** A file of the game, written so many minutes after the check (before it when negative). */
async function put(name: string, minutes: number): Promise<void> {
  const file = path.join(game, name), at = new Date(CHECKED + minutes * 60_000);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, name);
  await utimes(file, at, at);
}

it('sees a later change of code, data, scenes and art, wherever it lies', async () => {
  await put('src/main.ts', -5);
  await put('levels/one.json', -5);
  expect(await gameChangedSince(game, CHECKED)).toBe(false);
  for (const name of ['src/scenes/battle.ts', 'levels/two.json', 'main.tscn', 'scripts/hero.gd', 'public/art/hero.png', 'audio/hit.ogg']) {
    await put(name, 3);
    expect(await gameChangedSince(game, CHECKED), name).toBe(true);
    await put(name, -3);
  }
  expect(await gameChangedSince(game, CHECKED)).toBe(false);
});

it('leaves out what is not the game: notes, sketches, tests, packages, builds and what an engine writes beside a file', async () => {
  await put('src/main.ts', -5);
  for (const name of ['openpixo-plan.md', 'README.md', 'concept/title.png', 'references/hud.png', 'derived/report.json', 'checks/fight.json', 'tests/rules.test.ts',
    'node_modules/phaser/index.js', 'dist/index.html', 'release/game/app.js', '.godot/imported/hero.ctex', '.git/index', 'art/hero.png.import', 'game/hero.gd.uid',
    'page.html.artifact.json', 'tsconfig.tsbuildinfo', 'run.log']) await put(name, 3);
  expect(await gameChangedSince(game, CHECKED)).toBe(false);
  expect(await gameChangedSince(path.join(root, 'gone'), CHECKED)).toBe(false);
});

it('tells the game view that the last check is about an older game', async () => {
  const artifacts = path.join(root, 'artifacts'), latest = path.join(gameVerifyArtifactDir(artifacts, 'game'), 'latest.json');
  const stored: GameVerifyResult = { status: 'passed', missingTools: [], screenshots: [], steps: [] };
  await mkdir(path.dirname(latest), { recursive: true });
  await writeFile(latest, JSON.stringify(stored));
  await utimes(latest, new Date(CHECKED), new Date(CHECKED));
  await put('src/main.ts', -5);
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: game }, createdAt: 1, updatedAt: 1 });
  const app = express();
  registerGameVerifyRoutes(app, { db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: artifacts, RUNTIME_DATA_DIR: root }, authorizeProjectRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number) => res.status(status).json({}) } } as unknown as RegisterGameVerifyRoutesDeps);
  const listening = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listening.once('listening', resolve));
  try {
    const read = async (headers: Record<string, string> = {}) => await (await fetch(
      `http://127.0.0.1:${(listening.address() as { port: number }).port}/api/projects/game/game/verify/latest`, { headers })).json() as GameVerifyResult;
    expect(await read()).toEqual(stored);
    await put('src/main.ts', 3);
    expect(await read()).toEqual({ ...stored, gameChangedSince: true });
    // Asked every two seconds while an agent works: not worth a walk through the folder.
    expect(await read({ 'X-OpenPixo-Live': '1' })).toEqual(stored);
  } finally { listening.close(); }
});

it('keeps a check that was up to date when a running game is only told to load its files again', async () => {
  const check = path.join(root, 'latest.json'), stale = async () => gameChangedSince(game, (await stat(check)).mtimeMs);
  // The window asks as soon as a file's time changes, half a second before the game has loaded it again (2026-12-31: "changed since" under a game just checked).
  let whileLoading: boolean | null = null;
  const touch = async (now: Date) => { await utimes(path.join(game, 'src/main.ts'), now, now); whileLoading = await stale().catch(() => null); return 'touched'; };
  const checkedAt = async (minutes: number) => { await writeFile(check, '{}'); await utimes(check, new Date(CHECKED + minutes * 60_000), new Date(CHECKED + minutes * 60_000)); };
  await put('src/main.ts', -3);
  await checkedAt(0);
  expect(await touchWithCheck(check, game, touch)).toBe('touched');
  expect(whileLoading).toBe(false);
  expect(await stale()).toBe(false);
  // What somebody writes after that is a change again.
  const later = new Date(Date.now() + 60_000);
  await utimes(path.join(game, 'src/main.ts'), later, later);
  expect(await stale()).toBe(true);

  // Changed after the check, by an undo for one: loading it again proves nothing.
  await put('src/main.ts', 3);
  await checkedAt(0);
  await touchWithCheck(check, game, touch);
  expect(await stale()).toBe(true);
  // Never checked: nothing to keep, and nothing in the way.
  expect(await touchWithCheck(path.join(root, 'none.json'), game, touch)).toBe('touched');
});
