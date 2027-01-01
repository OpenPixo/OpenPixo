import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Response } from 'express';
import type { GameDrawingFault, GameRunStatus, GameVerifyResult, GameVerifyStep } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { GameMidChange } from '../../src/game/mid-change.js';
import { gameVerifyArtifactDir } from '../../src/game/verify-store.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { registerGameRunRoutes, type RegisterGameRunRoutesDeps } from '../../src/routes/game-run.js';
import { registerGameTuningRoutes } from '../../src/routes/game-tuning.js';
import { registerGameVerifyRoutes } from '../../src/routes/game-verify.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

// 2027-01-01: somebody played a finished stage while the AI built the next one, and took the newer version that was offered.
// The AI had moved the loading of all pictures into a new file, and nothing started that file yet. Every file fitted every
// other and nothing threw an error: the game ran without its pictures, and the good version was gone for two minutes.

let root: string, game: string, base: string, runs: { createdAt: number }[], midChange: GameMidChange;
let control: ReturnType<typeof registerGameRunRoutes>['control'];
let stop: () => Promise<void>;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-mid-change-'));
  game = path.join(root, 'game');
  const data = path.join(root, 'data'), bin = path.join(root, 'bin');
  await Promise.all([mkdir(path.join(game, 'src'), { recursive: true }), mkdir(path.join(game, 'public'), { recursive: true }), mkdir(data), mkdir(bin), ...['phaser', 'vite'].map(name => mkdir(path.join(game, 'node_modules', name), { recursive: true }))]);
  await writeFile(path.join(game, 'package.json'), JSON.stringify({ dependencies: { phaser: '3.90.0' }, devDependencies: { vite: '7' }, scripts: { dev: 'vite' } }));
  await writeFile(path.join(game, 'index.html'), '<!doctype html>');
  const script = path.join(bin, 'server.cts');
  await writeFile(script, `const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
    require('node:http').createServer((req, res) => res.end('game')).listen(port, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + port + '/'));`);
  await writeFile(path.join(bin, `npm${process.platform === 'win32' ? '.cmd' : ''}`), process.platform === 'win32'
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);

  const db = openDatabase(root, { dataDir: data });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: game }, createdAt: 1, updatedAt: 1 });
  runs = [];
  midChange = new GameMidChange({ list: () => runs }, () => game);
  const app = express(); app.use(express.json());
  const deps = { db, paths: { PROJECTS_DIR: path.join(root, 'projects'), RUNTIME_DATA_DIR: data, ARTIFACTS_DIR: path.join(root, 'artifacts') }, midChange,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: Response, code: number, error: string, message: string) => res.status(code).json({ error, message }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true } as unknown as RegisterGameRunRoutesDeps;
  const dispose = registerGameRunRoutes(app, deps);
  control = dispose.control;
  registerGameVerifyRoutes(app, deps as unknown as Parameters<typeof registerGameVerifyRoutes>[1]);
  registerGameTuningRoutes(app, deps as unknown as Parameters<typeof registerGameTuningRoutes>[1]);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/projects/game/game`;
  stop = async () => { await dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase(); };
  await save('src/main.ts');
});
afterEach(async () => {
  await stop(); vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Time passes between any two things an AI does. */
const moment = () => new Promise(resolve => setTimeout(resolve, 20));
async function save(file: string, content = String(Math.random())): Promise<void> {
  await moment();
  await mkdir(path.dirname(path.join(game, file)), { recursive: true });
  await writeFile(path.join(game, file), content);
  await moment();
}
const turnStarts = async () => { await moment(); runs = [{ createdAt: Date.now() }]; await moment(); };
const turnEnds = () => { runs = []; };
const status = async () => await (await fetch(`${base}/run`)).json() as GameRunStatus;
const half = async () => (await status()).midChange === true;
const startGame = async () => {
  await fetch(`${base}/run`, { method: 'POST' });
  await vi.waitFor(async () => { const now = await status(); expect(now.status, now.logTail ?? now.message).toBe('running'); }, { timeout: 15_000 });
};
const step = (name: GameVerifyStep['name'], more: Partial<GameVerifyStep> = {}): GameVerifyStep =>
  ({ name, argv: [name], exitCode: 0, durationMs: 1, logRef: randomUUID(), timedOut: false, status: 'passed', ...more });
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
/** What `pixo game verify` sends when it is done. `who`: with the token of the AI's run, or without one. */
async function verified(steps: GameVerifyStep[], { who = 'ai', ...more }: Partial<GameVerifyResult> & { who?: 'ai' | 'user' } = {}): Promise<void> {
  const dir = gameVerifyArtifactDir(path.join(root, 'artifacts'), 'game'), ref = randomUUID();
  await mkdir(dir, { recursive: true });
  for (const { logRef } of steps) await writeFile(path.join(dir, `${logRef}.log`), '');
  await writeFile(path.join(dir, `${ref}.png`), Buffer.from(PICTURE, 'base64'));
  const ran = steps.some(({ name }) => name === 'run');
  const result: GameVerifyResult = { status: 'passed', steps, screenshots: ran ? [{ ref, width: 1, height: 1 }] : [], missingTools: [], ...more };
  const token = who === 'ai' ? toolTokenRegistry.mint({ projectId: 'game', runId: 'run' }).token : null;
  const response = await fetch(`${base}/verify/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ result }) });
  expect(response.status, await response.text()).toBe(200);
}

it('is half changed from the first file the AI writes until it has run the game, and again with the next file, until its turn ends', async () => {
  await startGame();
  expect(await half()).toBe(false);
  await turnStarts();
  expect(await half()).toBe(false);
  await save('src/pictures.ts');
  expect(await half()).toBe(true);
  // Every type fits every other: that says nothing about the game.
  await verified([step('check')]);
  expect(await half()).toBe(true);
  await save('src/main.ts');
  await verified([step('check'), step('build'), step('run')]);
  expect(await half()).toBe(false);
  // The type check after it takes nothing back.
  await verified([step('check')]);
  expect(await half()).toBe(false);
  await save('src/race.ts');
  expect(await half()).toBe(true);
  turnEnds();
  expect(await half()).toBe(false);
}, 30_000);

it('leaves alone who changes files without an AI, and what the last turn left is whole when the next one starts', async () => {
  await startGame();
  await save('src/main.ts');
  expect(await half()).toBe(false);
  await turnStarts(); await save('src/main.ts'); turnEnds(); await turnStarts();
  expect(await half()).toBe(false);
  // The end of the last turn makes the dev server read its files again, after the next has begun.
  expect(await control.refresh('game', ['src/main.ts'])).toBe(true);
  expect(await half()).toBe(false);
  await save('src/main.ts');
  await control.refresh('game', ['src/main.ts']);
  expect(await half()).toBe(true);
}, 30_000);

it('goes on past what is no part of the game', async () => {
  await turnStarts();
  for (const file of ['openpixo-plan.md', 'AGENTS.md', 'checks/race.json', 'concept/title.png', '.pixo-skills/art/SKILL.md', 'art/picture/parts.json', 'art/prompts/hero.txt', 'dist/index.html']) await save(file);
  expect(await midChange.is('game')).toBe(false);
  await save('public/art/hero.png');
  expect(await midChange.is('game')).toBe(true);
});

it('takes a value that the user saves meanwhile for theirs', async () => {
  await save('src/tuning.json', JSON.stringify({ speed: { value: 4, min: 1, max: 9 } }));
  await turnStarts();
  const set = async (value: number) => {
    const { parameters: [parameter] } = await (await fetch(`${base}/tuning`)).json() as { parameters: { id: string; fileHash: string }[] };
    const response = await fetch(`${base}/tuning`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: parameter!.id, fileHash: parameter!.fileHash, value }) });
    expect(response.status, await response.text()).toBe(200);
  };
  await set(5);
  expect(await midChange.is('game')).toBe(false);
  await save('src/main.ts');
  await set(6);
  expect(await midChange.is('game')).toBe(true);
}, 30_000);

const missing: GameDrawingFault = { kind: 'missing-picture', name: 'hero' }, small: GameDrawingFault = { kind: 'size', name: 'hero', shown: [10, 10], wanted: [20, 20] };
const differs = 'hero is shown at 10×10, but about 20×20 in the picture. Show it at the picture\'s size.';
it.each<[string, boolean, GameVerifyStep[], Partial<GameVerifyResult>]>([
  ['a run with a picture of the game', true, [step('run')], {}],
  ['a run that only looks different from its picture', true, [step('run', { status: 'failed', message: differs })], { status: 'failed', drawing: [small] }],
  ['a playtest', true, [step('run')], { playtest: {} as never }],
  ['a playtest that found something', false, [step('run')], { status: 'failed', playtest: {} as never }],
  ['a run that failed', false, [step('run', { status: 'failed', exitCode: 1, message: 'TypeError' })], { status: 'failed' }],
  ['a run that shows placeholders for pictures', false, [step('run')], { drawing: [missing] }],
  ['a server that started, with nobody looking', false, [step('run')], { screenshots: [] }],
  ['a run of an older copy', false, [step('run')], { frozen: 'stage-1' }],
  ['a check and a build', false, [step('check'), step('build')], { screenshots: [] }],
])('after %s it is whole: %s', async (_, whole, steps, more) => {
  await turnStarts(); await save('src/main.ts');
  midChange.checked('game', { status: 'passed', screenshots: [{ ref: 'a', width: 1, height: 1 }], missingTools: [], steps, ...more });
  expect(await midChange.is('game')).toBe(!whole);
});

it('does not count a look at the game that began before the change', async () => {
  await turnStarts(); await save('src/main.ts');
  midChange.checked('game', { status: 'passed', screenshots: [{ ref: 'a', width: 1, height: 1 }], missingTools: [], steps: [step('run', { durationMs: 5_000 })] });
  expect(await midChange.is('game')).toBe(true);
});

it('asks the user nothing of a check they made themselves while the AI works', async () => {
  await turnStarts(); await save('src/main.ts');
  await verified([step('run')], { who: 'user' });
  expect(await midChange.is('game')).toBe(true);
});

it('looks through the files no more once it knows', async () => {
  await turnStarts(); await save('src/main.ts');
  expect(await midChange.is('game')).toBe(true);
  const old = new Date(Date.now() - 60_000);
  await utimes(path.join(game, 'src', 'main.ts'), old, old);
  expect(await midChange.is('game')).toBe(true);
});
