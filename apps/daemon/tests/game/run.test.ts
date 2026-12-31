import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { watch } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Response } from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile, GameRunStatus } from '@openpixo/contracts';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { GAME_RUN_LOG_LIMIT, GameRunManager, gamePortsFromOutput, gameWebServerArgs, gameRunUrlFromOutput, type GameRunContext } from '../../src/game/run.js';
import { gameToolResolver } from '../../src/game/verify.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { registerGameRunRoutes, type RegisterGameRunRoutesDeps } from '../../src/routes/game-run.js';

let root: string, projectDir: string, dataDir: string, fakeTool: string;
const managers: GameRunManager[] = [];

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-run-'));
  projectDir = path.join(root, 'project'); dataDir = path.join(root, 'data');
  const bin = path.join(root, 'bin');
  await Promise.all([mkdir(projectDir), mkdir(dataDir), mkdir(bin)]);
  const script = path.join(bin, 'fake.cts');
  await writeFile(script, `
    const fs = require('node:fs'); const cp = require('node:child_process'); const http = require('node:http'); const path = require('node:path');
    const args = process.argv.slice(2); const data = process.env.PIXO_DATA_DIR;
    if (args[0] === 'install') { fs.mkdirSync(path.join(process.cwd(), 'node_modules'), { recursive: true }); console.log('dependencies ready'); process.exit(0); }
    fs.appendFileSync(path.join(data, 'starts.log'), 'started\\n');
    fs.writeFileSync(path.join(data, 'launch-args.json'), JSON.stringify(args));
    fs.writeFileSync(path.join(data, 'launch-mode.json'), JSON.stringify(process.env.NODE_ENV ?? null));
    if (args.includes('--import')) {
      if (process.env.PIXO_GAME_RUN_TEST_MODE === 'import-hangs') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
      fs.mkdirSync('.godot', { recursive: true });
      if (fs.existsSync('hero.png')) fs.writeFileSync('hero.png.import', 'imported');
      console.log('\\u001b[31mhero.png\\u001b[39m: broken picture');
      process.exit(process.env.PIXO_GAME_RUN_TEST_MODE === 'import-fails' ? 1 : 0);
    }
    if (process.env.PIXO_GAME_RUN_TEST_MODE === 'exit') { console.error('game ended'); process.exit(0); }
    if (process.env.PIXO_GAME_RUN_TEST_MODE === 'fail') { console.error('game crashed'); process.exit(7); }
    const descendant = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
    fs.writeFileSync(path.join(data, 'process.json'), JSON.stringify({ descendantPid: descendant.pid, args, data }));
    const at = args.indexOf('--port');
    if (at >= 0 || (args[0] === 'run' && process.env.PORT)) {
      const says = /^elsewhere:(.*)$/.exec(process.env.PIXO_GAME_RUN_TEST_MODE ?? '');
      // A server with its own fixed port: it listens and answers, but not where OpenPixo looks.
      if (says && says[1].includes('BOTH')) http.createServer((_req, res) => res.end('game')).listen(Number(process.env.PORT), '127.0.0.1');
      const port = says ? 0 : Number(at >= 0 ? args[at + 1] : process.env.PORT);
      const server = http.createServer((req, res) => { if (req.url === '/dies') { console.error("EBUSY: resource busy or locked, watch"); process.exit(1); } res.end('game'); });
      server.listen(port, says && says[1].includes('SIX') ? '::1' : '127.0.0.1', () => {
        if (says) {
          const actual = server.address().port;
          if (says[1].includes('CLOSED')) server.close();
          fs.writeFileSync(path.join(data, 'ports.json'), JSON.stringify({ actual, given: Number(process.env.PORT) }));
          console.log(says[1].replace(/PORT|CLOSED|BOTH|SIX/, actual));
        } else {
          process.stdout.write('x'.repeat(${GAME_RUN_LOG_LIMIT + 128}));
          if (process.env.PIXO_GAME_RUN_TEST_MODE !== 'silent') console.log('\\nLocal: http://127.0.0.1:' + port + '/');
        }
      });
    } else { console.log('Godot is running'); setInterval(() => {}, 1000); }
  `);
  fakeTool = path.join(bin, `npm${process.platform === 'win32' ? '.cmd' : ''}`);
  await writeFile(fakeTool, process.platform === 'win32'
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(managers.splice(0).map(manager => manager.dispose()));
  vi.unstubAllEnvs(); vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

function profile(engine: EngineProfile['engine'] = 'phaser', tool = 'npm'): EngineProfile {
  return { detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', tools: [], detectedAt: 0,
    commands: engine === 'unknown' ? {} : { run: { argv: engine === 'godot' ? [tool, '--path', '.'] : [tool, 'run', 'dev'], cwd: '.', timeoutMs: 30_000 } } };
}

function manager(): GameRunManager {
  const value = new GameRunManager(dataDir); managers.push(value); return value;
}

function context(engine: EngineProfile['engine'] = 'phaser', tool = 'npm'): GameRunContext {
  return { profile: profile(engine, tool), projectDir, resolveTool: gameToolResolver({ [tool]: fakeTool }) };
}

it('starts a game in its own mode, not the packaged daemon\u2019s', async () => {
  await mkdir(path.join(projectDir, 'node_modules'));
  vi.stubEnv('NODE_ENV', 'production');
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => {
    const state = runs.status('game');
    expect(state.status, state.message ?? state.logTail?.slice(-1200)).toBe('running');
  }, { timeout: 10_000 });
  expect(JSON.parse(await readFile(path.join(dataDir, 'launch-mode.json'), 'utf8'))).toBeNull();
  const records = path.join(dataDir, 'game-processes', 'active');
  const filename = (await readdir(records)).find(name => name.endsWith('.json'));
  expect(filename).toBeTruthy();
  const record = JSON.parse(await readFile(path.join(records, filename!), 'utf8'));
  expect(record).toMatchObject({ ownerPid: process.pid, pid: expect.any(Number), spawnedAtMs: expect.any(Number), ownerStartedAtMs: expect.any(Number) });
  expect(record.spawnReturnedAtMs).toBeGreaterThanOrEqual(record.spawnedAtMs);
  await runs.stop('game');
  await vi.waitFor(async () => expect(await readdir(records)).toEqual([]));
});

// 2026-11-28 review: `--strictPort` is Vite's own flag; other dev servers refuse to start with it.
it.each([['vite', true], ['webpack serve', false], ['node log.js dev & vite --config vite/config.dev.mjs', true]] as const)('passes --strictPort to a dev script that runs %s only when it is Vite', async (dev, strict) => {
  await mkdir(path.join(projectDir, 'node_modules'));
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: { dev } }));
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('running'), { timeout: 10_000 });
  const args = JSON.parse(await readFile(path.join(dataDir, 'launch-args.json'), 'utf8')) as string[];
  expect(args).toEqual(expect.arrayContaining(['--host', '127.0.0.1', '--port']));
  expect(args.includes('--strictPort')).toBe(strict);
});

it('asks for an install when only some of a game\u2019s packages are there', async () => {
  // What the packaged app left behind: the game's own packages, without its tools.
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ dependencies: { phaser: '3.90.0' }, devDependencies: { vite: '7.1.12', '@types/node': '24' } }));
  for (const name of ['phaser', '@types/node']) await mkdir(path.join(projectDir, 'node_modules', name), { recursive: true });
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('failed'), { timeout: 10_000 });
  expect(runs.status('game').reasonCode).toBe('DEPENDENCIES_MISSING');
  // A workspace keeps shared packages in a folder above; that counts as installed.
  await mkdir(path.join(root, 'node_modules', 'vite'), { recursive: true });
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('running'), { timeout: 10_000 });
});

// 2026-12-25: a browser keeps saves and best scores for an address, port included. Every start took
// a random port, so a story, survivors or Phaser game forgot everything after Stop and Run.
it('opens a game at the address of its last run, and no other game there', async () => {
  await mkdir(path.join(projectDir, 'node_modules'));
  const play = async (runs: GameRunManager, id: string) => {
    await runs.start(id, async () => context());
    await vi.waitFor(() => expect(runs.status(id).status, runs.status(id).message).toBe('running'), { timeout: 10_000 });
    return runs.status(id).url!;
  };
  const before = manager();
  const [game, other] = await Promise.all([play(before, 'game'), play(before, 'other')]);
  expect(other).not.toBe(game);
  await before.stop('game');
  expect(await play(before, 'game')).toBe(game);
  await before.dispose();
  // Also after OpenPixo starts again, and when the other game starts first.
  const after = manager();
  expect(await play(after, 'other')).toBe(other);
  expect(await play(after, 'game')).toBe(game);
  expect(after.status('game').usualAddressTaken).toBeUndefined();
  await after.stop('game');

  // Another program has the port: the game still starts, says why its saves are not there, and
  // is back at them the next time.
  const program = createServer().listen(Number(new URL(game).port), '127.0.0.1');
  await new Promise<void>(resolve => program.once('listening', resolve));
  const moved = await play(after, 'game');
  expect([game, other]).not.toContain(moved);
  expect(after.status('game').usualAddressTaken).toBe(true);
  await after.stop('game');
  expect(await play(after, 'game')).toBe(moved);
  expect(after.status('game').usualAddressTaken).toBe(true);
  await after.stop('game');
  await new Promise(resolve => program.close(resolve));
  expect(await play(after, 'game')).toBe(game);
  expect(after.status('game').usualAddressTaken).toBeUndefined();
}, 60_000);

// 2026-12-30: a first-time user approved a plan with the starter running. The skills copied into the game's folder
// for the first building turn ended Vite with "EBUSY … watch", and the first thing they saw was a red error.
it('starts a game again at its address when its server dies under it, and gives up on one that keeps dying', async () => {
  await mkdir(path.join(projectDir, 'node_modules'));
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('running'), { timeout: 10_000 });
  const url = runs.status('game').url!;
  const starts = async () => (await readFile(path.join(dataDir, 'starts.log'), 'utf8')).trim().split('\n').length;
  const die = () => fetch(`${url}dies`).catch(() => undefined);
  for (const time of [2, 3, 4]) {
    await die();
    await vi.waitFor(async () => { expect(await starts()).toBe(time); expect(runs.status('game')).toMatchObject({ status: 'running', url }); }, { timeout: 30_000 });
    expect(await (await fetch(url)).text()).toBe('game');
  }
  await die();
  await vi.waitFor(() => expect(runs.status('game')).toMatchObject({ status: 'failed', reasonCode: 'PROCESS_EXITED', exitCode: 1 }), { timeout: 30_000 });
  expect(await starts()).toBe(4);
}, 150_000);

it('does not bring back a game that was stopped while its server was coming back', async () => {
  await mkdir(path.join(projectDir, 'node_modules'));
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('running'), { timeout: 10_000 });
  await fetch(`${runs.status('game').url!}dies`).catch(() => undefined);
  await vi.waitFor(() => expect(runs.status('game').status).toBe('starting'), { timeout: 10_000, interval: 5 });
  await runs.stop('game');
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(runs.status('game').status).toBe('exited');
  await expect(readdir(path.join(dataDir, 'game-processes', 'active'))).resolves.toEqual([]);
}, 30_000);

it.each([
  ['is damaged', async (file: string) => writeFile(file, '{"game": [')],
  ['holds something else', async (file: string) => writeFile(file, JSON.stringify({ game: 'port', other: [0, 99_999, 'x'] }))],
  ['cannot be read', async (file: string) => { await mkdir(file); }],
])('starts a game when the list of remembered ports %s', async (_name, spoil) => {
  await mkdir(path.join(projectDir, 'node_modules'));
  await spoil(path.join(dataDir, 'game-run-ports.json'));
  const runs = manager();
  await runs.start('game', async () => context());
  await vi.waitFor(() => expect(runs.status('game').status).toBe('running'), { timeout: 10_000 });
  // No other program is the reason, so none is blamed.
  expect(runs.status('game').usualAddressTaken).toBeUndefined();
});

it('accepts only complete loopback HTTP URLs at the selected port', () => {
  expect(gameRunUrlFromOutput('Local: http://localhost:51')).toBeNull();
  expect(gameRunUrlFromOutput('\x1b[32mLocal:\x1b[0m http://localhost:5199/\n', 5199)).toBe('http://localhost:5199/');
  expect(gameRunUrlFromOutput('http://[::1]:5199/\n', 5199)).toBe('http://[::1]:5199/');
  for (const url of ['https://localhost:5199/', 'http://example.com:5199/', 'http://127.0.0.1.evil:5199/', 'http://user@localhost:5199/', 'http://localhost:5200/']) {
    expect(gameRunUrlFromOutput(`${url}\n`, 5199)).toBeNull();
  }
});

it('reads the port a server says it opened, and nothing else', () => {
  const ports = (output: string) => gamePortsFromOutput(output, 41234);
  expect(ports('  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\n  Network: http://192.168.1.5:5173/\n')).toEqual([5173]);
  expect(ports('API listening on :3001, game at http://0.0.0.0:3000\n')).toEqual([3000, 3001]);
  for (const line of ['Listening on 3000', 'Server started on port: 3000', 'running at 127.0.0.1:3000', '\u670d\u52a1\u5668\u8fd0\u884c\u5728\u7aef\u53e3 3000']) expect(ports(`${line}\n`), line).toEqual([3000]);
  for (const line of ['Local: http://localhost:41234/', 'Port 5173 is in use, trying another one...', 'Error: listen EADDRINUSE: address already in use :::3000',
    'Debugger listening on ws://127.0.0.1:9229/1f', 'started at 12:30:45', 'ready in 3000 ms', 'See https://example.com:8443/']) expect(ports(`${line}\n`), line).toEqual([]);
  // A port split across two chunks is read when the rest arrives.
  expect(ports('http://localhost:51')).toEqual([]);
});

it('returns explicit unsupported, dependency, and missing-tool fixes without launching commands', async () => {
  const runs = manager();
  expect(await runs.start('unknown', async () => context('unknown'))).toMatchObject({ status: 'failed', reasonCode: 'UNSUPPORTED_ENGINE' });
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.33.2' }));
  expect(await runs.start('missing-deps', async () => context('phaser', 'pnpm'))).toMatchObject({ status: 'failed', reasonCode: 'DEPENDENCIES_MISSING', installCommand: 'pnpm install' });
  expect(await runs.start('missing-node', async () => ({ ...context('phaser'), resolveTool: () => null }))).toMatchObject({ status: 'failed', reasonCode: 'NODE_MISSING' });
  expect(await runs.start('missing-tool', async () => ({ ...context('godot', 'godot'), resolveTool: () => null }))).toMatchObject({
    status: 'failed', reasonCode: 'MISSING_TOOL', missingToolGuidance: [{ tool: 'godot', name: 'Godot', installUrl: 'https://godotengine.org/download' }],
  });
  expect(await readdir(dataDir)).toEqual([]);
});

it('reserves one instance during preflight and cancels a late launch when stopped', async () => {
  const runs = manager();
  let release!: (value: GameRunContext) => void;
  const prepared = new Promise<GameRunContext>(resolve => { release = resolve; });
  const first = runs.start('game', () => prepared);
  const duplicate = vi.fn(async () => context());
  expect(await runs.start('game', duplicate)).toEqual({ status: 'starting' });
  const stopped = runs.stop('game');
  release(context());
  await Promise.all([first, stopped]);
  expect(duplicate).not.toHaveBeenCalled();
  expect(runs.status('game')).toMatchObject({ status: 'exited' });
  expect(await readdir(dataDir)).toEqual([]);
  await runs.dispose();
  expect(await runs.start('after-shutdown', duplicate)).toMatchObject({ status: 'failed', reasonCode: 'START_FAILED' });
  expect(duplicate).not.toHaveBeenCalled();
});

it.each([['exit', 'exited', 0], ['fail', 'failed', 7]] as const)('reports Godot %s without editor/headless flags or a URL', async (mode, status, exitCode) => {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', mode);
  const runs = manager();
  await runs.start('game', async () => context('godot', 'godot'));
  await vi.waitFor(() => expect(runs.status('game')).toMatchObject({ status, exitCode, logTail: expect.stringContaining(mode === 'exit' ? 'game ended' : 'game crashed') }), { timeout: 5000 });
  expect(runs.status('game')).not.toHaveProperty('url');
  expect(JSON.parse(await readFile(path.join(dataDir, 'launch-args.json'), 'utf8'))).toEqual(['--path', expect.any(String)]);
  if (mode === 'fail') expect(runs.status('game').reasonCode).toBe('PROCESS_EXITED');
});

it('uses the Godot 3 profile tool with fixed main-scene arguments', async () => {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', 'exit');
  const runs = manager();
  const prepared = context('godot', 'godot');
  prepared.profile.commands = { check: { argv: ['godot', '--no-window', '--path', '.', '--editor', '--quit'], cwd: '.', timeoutMs: 30_000 } };
  await runs.start('godot3', async () => prepared);
  await vi.waitFor(() => expect(runs.status('godot3').status).toBe('exited'), { timeout: 5000 });
  expect(JSON.parse(await readFile(path.join(dataDir, 'launch-args.json'), 'utf8'))).toEqual(['--path', expect.any(String)]);
});

// 2026-12-25: the running game reads art from Godot's import, which only the editor fills. A copied
// game started without its pictures, and an undone picture stayed on screen even after Stop and Run.
const importFirst = (timeoutMs = 30_000): GameRunContext => {
  const prepared = context('godot', 'godot');
  prepared.profile.commands.check = { argv: ['godot', '--headless', '--path', '.', '--import', '--quit'], cwd: '.', timeoutMs };
  return prepared;
};
const starts = async () => (await readFile(path.join(dataDir, 'starts.log'), 'utf8')).split('\n').filter(Boolean).length;

it('imports a Godot game before it starts when its files are not the imported ones', async () => {
  const hero = path.join(projectDir, 'hero.png');
  await writeFile(hero, 'first');
  const runs = manager();
  const play = async () => {
    const before = await starts().catch(() => 0);
    await runs.start('game', async () => importFirst());
    await vi.waitFor(() => expect(runs.status('game')).toMatchObject({ status: 'running', logTail: expect.stringContaining('Godot is running') }), { timeout: 10_000 });
    await runs.stop('game');
    return await starts() - before;
  };
  expect(await play()).toBe(2);
  // Nothing changed since; what the import wrote itself does not count.
  expect(await play()).toBe(1);
  // An undo or a newer picture, also one that keeps an old date.
  await writeFile(hero, 'second');
  await utimes(hero, new Date(0), new Date(0));
  expect(await play()).toBe(2);
  expect(await play()).toBe(1);
  await rm(path.join(projectDir, '.godot'), { recursive: true });
  expect(await play()).toBe(2);
}, 60_000);

it('starts a Godot game whose import fails, with its errors in the log', async () => {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', 'import-fails');
  const runs = manager();
  await runs.start('game', async () => importFirst());
  await vi.waitFor(() => expect(runs.status('game')).toMatchObject({ status: 'running', logTail: expect.stringMatching(/hero\.png: broken picture[\s\S]*import did not finish \(1\)[\s\S]*Godot is running/u) }), { timeout: 10_000 });
});

it('stops a Godot import with the run, and starts the game when the import never ends', async () => {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', 'import-hangs');
  const runs = manager();
  expect(await runs.start('game', async () => importFirst())).toMatchObject({ status: 'starting' });
  expect(await runs.stop('game')).toMatchObject({ status: 'exited' });
  await runs.start('game', async () => importFirst(3_000));
  await vi.waitFor(() => expect(runs.status('game')).toMatchObject({ status: 'running', logTail: expect.stringContaining('Godot is running') }), { timeout: 15_000 });
}, 30_000);

it('fails a silent web startup exactly at its profile deadline', async () => {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', 'silent');
  await mkdir(path.join(projectDir, 'node_modules'));
  const runs = manager();
  const watcher = watch(dataDir);
  const ready = new Promise<void>(resolve => watcher.on('change', (_event, file) => { if (file === 'process.json') resolve(); }));
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await runs.start('silent', async () => context());
    // Wait for the real descendant before advancing the virtual startup deadline.
    await ready;
    await vi.advanceTimersByTimeAsync(29_999);
    expect(runs.status('silent').status).toBe('starting');
    await vi.advanceTimersByTimeAsync(1);
    expect(runs.status('silent')).toMatchObject({ status: 'failed', reasonCode: 'START_TIMEOUT' });
    vi.useRealTimers();
    await runs.stop('silent');
  } finally { watcher.close(); vi.useRealTimers(); }
});

/*
 * 2026-12-23: a game whose server had its own fixed port was stopped after 30 s with
 * "did not report a local URL", which names neither the reason nor the fix.
 */
async function runUntilDeadline(says: string): Promise<{ state: GameRunStatus; actual: number; given: number }> {
  vi.stubEnv('PIXO_GAME_RUN_TEST_MODE', `elsewhere:${says}`);
  await mkdir(path.join(projectDir, 'node_modules'));
  const runs = manager();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await runs.start('game', async () => context());
  // The log is read by people, so it comes without the colours of a terminal.
  const printed = says.split(/PORT|CLOSED|BOTH|SIX/u)[0]!.replace(/\u001b\[\d+m/gu, '');
  // The real child has to have said it before the virtual startup deadline.
  await vi.waitFor(() => expect(runs.status('game').logTail).toContain(printed), { timeout: 10_000 });
  expect(runs.status('game').status).toBe('starting');
  await vi.advanceTimersByTimeAsync(30_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(runs.status('game').status).toBe('failed'), { timeout: 5000 });
  const state = runs.status('game');
  await runs.stop('game');
  return { state, ...JSON.parse(await readFile(path.join(dataDir, 'ports.json'), 'utf8')) };
}

// Vite, started through another command, listens on `::1` alone.
const ipv6 = Object.values(networkInterfaces()).some(addresses => addresses?.some(({ address }) => address === '::1'));
it.each([...(ipv6 ? ['  Local:   http://localhost:SIX/'] : []), 'Game ready at http://localhost:PORT/', 'Local: \x1b[36mhttp://127.0.0.1:\x1b[1mPORT\x1b[22m/\x1b[39m', 'Server listening on port PORT', '服务器已启动，端口：PORT'])(
  'says which port the game opened when it is not the one it was given (%j)', async says => {
    const { state, actual, given } = await runUntilDeadline(says);
    expect(state).toMatchObject({ status: 'failed', reasonCode: 'WRONG_PORT', actualPort: actual, expectedPort: given });
    expect(state.message).toContain(String(actual));
    expect(state.message).toContain(String(given));
    expect(state.message).toContain('process.env.PORT');
    expect(state.logTail).toContain(state.message);
    expect(state).not.toHaveProperty('url');
  });

it.each([
  ['nothing listens there', 'Then open http://localhost:CLOSED/'],
  ['the game does use the port it was given', 'Chat server listening on port BOTH'],
])('does not blame a port the game mentions when %s', async (_why, says) => {
  const { state, actual, given } = await runUntilDeadline(says);
  expect(state).toMatchObject({ status: 'failed', reasonCode: 'START_TIMEOUT' });
  expect(state).not.toHaveProperty('actualPort');
  expect(state.message).toContain(String(given));
  expect(state.message).toContain('process.env.PORT');
  expect(state.message).not.toContain(String(actual));
});

it('runs the HTTP lifecycle once per project, bounds logs, and stops the entire tree on stop and daemon disposal', async () => {
  // Real pipes, server readiness, and process-tree termination are the behavior under test.
  for (const name of ['phaser', 'vite']) await mkdir(path.join(projectDir, 'node_modules', name), { recursive: true });
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ dependencies: { phaser: '3.90.0' }, devDependencies: { vite: '7' }, scripts: { dev: 'vite' } }));
  const db = openDatabase(root, { dataDir });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const app = express(); app.use(express.json());
  const authorize = vi.fn(async () => true);
  const dispose = registerGameRunRoutes(app, {
    db, paths: { PROJECTS_DIR: root, RUNTIME_DATA_DIR: dataDir },
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: Response, code: number, error: string, message: string) => res.status(code).json({ error, message }) },
    authorizeProjectRequest: authorize,
  } as unknown as RegisterGameRunRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/projects/game/game/run`;
  let descendantPid: number | undefined;
  try {
    expect(await (await fetch(base)).json()).toEqual({ status: 'idle' });
    const forbidden = await fetch(base, { method: 'POST', headers: { authorization: 'Bearer pixott_expired' } });
    expect(forbidden.status).toBe(403);
    const installBase = base.replace(/run$/, 'install-deps');
    expect((await fetch(installBase, { method: 'POST', headers: { authorization: 'Bearer pixott_expired' } })).status).toBe(403);
    expect((await fetch(installBase, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ argv: ['anything'] }) })).status).toBe(400);
    expect(await (await fetch(installBase, { method: 'POST' })).json()).toMatchObject({ status: 'installing' });
    await vi.waitFor(async () => expect(await (await fetch(installBase)).json()).toMatchObject({
      status: 'installed', packageManager: 'npm', logTail: expect.stringContaining('dependencies ready'),
    }), { timeout: 5000 });
    const injected = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ argv: ['dangerous-command'] }) });
    expect(injected.status).toBe(400);
    const starts = await Promise.all([fetch(base, { method: 'POST' }), fetch(base, { method: 'POST' })]);
    expect(starts.every(response => response.ok)).toBe(true);
    let running!: GameRunStatus;
    await vi.waitFor(async () => { running = await (await fetch(base)).json() as GameRunStatus; expect(running.status, running.logTail?.slice(-1200) ?? running.message).toBe('running'); }, { timeout: 5000 });
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(running).not.toHaveProperty('pid');
    expect(await (await fetch(installBase, { method: 'POST' })).json()).toMatchObject({ status: 'failed', reasonCode: 'INSTALL_BUSY' });
    expect(Buffer.byteLength(running.logTail ?? '')).toBeLessThanOrEqual(GAME_RUN_LOG_LIMIT);
    expect(await (await fetch(running.url!)).text()).toBe('game');
    expect(await readFile(path.join(dataDir, 'starts.log'), 'utf8')).toBe('started\n');
    const processInfo = JSON.parse(await readFile(path.join(dataDir, 'process.json'), 'utf8'));
    descendantPid = processInfo.descendantPid;
    expect(processInfo.args).toEqual(expect.arrayContaining(['--host', '127.0.0.1', '--strictPort']));
    expect(processInfo.data).toBe(dataDir);
    expect(await (await fetch(`${base}/logs/${running.logRef}`)).text()).toBe(running.logTail);
    expect((await fetch(`${base}/logs/not-a-ref`)).status).toBe(404);
    expect(await (await fetch(base, { method: 'DELETE' })).json()).toMatchObject({ status: 'exited' });
    expect(() => process.kill(descendantPid!, 0)).toThrow();
    descendantPid = undefined;
    expect((await readdir(path.join(dataDir, 'logs', 'game-runs'))).some(file => file === `${running.logRef}.log`)).toBe(true);
    expect((await readdir(projectDir)).sort()).toEqual(['node_modules', 'package.json']);
    await fetch(base, { method: 'POST' });
    await vi.waitFor(async () => expect(await (await fetch(base)).json()).toMatchObject({ status: 'running' }), { timeout: 5000 });
    descendantPid = JSON.parse(await readFile(path.join(dataDir, 'process.json'), 'utf8')).descendantPid;
    await dispose();
    expect(() => process.kill(descendantPid!, 0)).toThrow();
    descendantPid = undefined;
    expect(await (await fetch(base, { method: 'POST' })).json()).toMatchObject({ status: 'failed', reasonCode: 'START_FAILED' });
  } finally {
    await dispose();
    if (descendantPid) { try { process.kill(descendantPid, 'SIGKILL'); } catch {} }
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase();
  }
});

it.each([
  ['vite --configLoader native --host 127.0.0.1', ['--host', '127.0.0.1', '--port', '5001', '--strictPort']],
  ['vite preview', ['--host', '127.0.0.1', '--port', '5001', '--strictPort']],
  ['next dev', ['--hostname', '127.0.0.1', '--port', '5001']],
  ['parcel index.html', ['--host', '127.0.0.1', '--port', '5001']],
  ['node scripts/server.js', []],
  ['react-scripts start', []],
  ['echo vite && node serve.js', []],
  // The package manager adds the flags after the script's last command. Phaser's own starters are the first two.
  ['node log.js dev & vite --config vite/config.dev.mjs', ['--host', '127.0.0.1', '--port', '5001', '--strictPort']],
  ['node log.js dev & next dev -p 8080', ['--hostname', '127.0.0.1', '--port', '5001']],
  ['npm run levels && cross-env NODE_ENV=development npx vite', ['--host', '127.0.0.1', '--port', '5001', '--strictPort']],
  ['vite & node watch.js', []],
] as const)('selects only flags understood by %s', (script, extra) => {
  expect(gameWebServerArgs(script, ['npm','run','dev'], 5001)).toEqual(['run','dev', ...(extra.length ? ['--'] : []), ...extra]);
  expect(gameWebServerArgs(script, ['pnpm','run','dev'], 5001)).toEqual(['run','dev', ...extra]);
});
