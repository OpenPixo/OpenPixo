import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { createRunCheckpointHook } from '../../src/projects/checkpoint-run.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { GameRunManager, type GameRunContext } from '../../src/game/run.js';
import { gameToolResolver } from '../../src/game/verify.js';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { registerProjectCheckpointRoutes, type RegisterProjectCheckpointRoutesDeps } from '../../src/routes/project-checkpoints.js';

// D4 (2026-12-17, 毒茶 run): after an agent turn edited a scene, the preview that Run started
// kept serving the old module. Its dev server never saw the change (the Windows watcher
// missed it), yet a touch made it serve the new code at once.

let root: string, projectDir: string, dataDir: string, fakeTool: string;
const managers: GameRunManager[] = [];
const dropMarker = () => path.join(dataDir, 'drop-watch-events');

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-run-refresh-'));
  projectDir = path.join(root, 'project'); dataDir = path.join(root, 'data');
  const bin = path.join(root, 'bin');
  await Promise.all([mkdir(path.join(projectDir, 'src'), { recursive: true }), mkdir(path.join(projectDir, 'node_modules'), { recursive: true }), mkdir(dataDir), mkdir(bin)]);
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  await writeFile(path.join(projectDir, 'src', 'scene.ts'), 'export const pour = "old";\n');
  const config = path.join(root, 'gitconfig');
  await writeFile(config, '');
  vi.stubEnv('GIT_CONFIG_GLOBAL', config);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  vi.stubEnv('XDG_CONFIG_HOME', root);
  // A dev server like Vite: a module is read once and again only when the watcher reports it.
  // While the marker exists the watcher's events are lost, as D4's were.
  const script = path.join(bin, 'dev-server.cts');
  await writeFile(script, `
    const fs = require('node:fs'); const http = require('node:http'); const path = require('node:path');
    const args = process.argv.slice(2); const port = Number(args[args.indexOf('--port') + 1]);
    const drop = path.join(process.env.PIXO_DATA_DIR, 'drop-watch-events');
    const file = path.join(process.cwd(), 'src', 'scene.ts');
    let served = fs.readFileSync(file, 'utf8');
    fs.watch(path.dirname(file), (_event, name) => {
      if (name === 'scene.ts' && !fs.existsSync(drop)) served = fs.readFileSync(file, 'utf8');
    });
    http.createServer((req, res) => { res.setHeader('Cache-Control', 'no-store'); res.end(req.url === '/src/scene.ts' ? served : 'game'); })
      .listen(port, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + port + '/'));
  `);
  fakeTool = path.join(bin, `npm${process.platform === 'win32' ? '.cmd' : ''}`);
  await writeFile(fakeTool, process.platform === 'win32'
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
});

afterEach(async () => {
  await Promise.all(managers.splice(0).map(manager => manager.dispose()));
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

function context(): GameRunContext {
  const profile: EngineProfile = { detectorVersion: 1, engine: 'phaser', confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none',
    tools: [], detectedAt: 0, commands: { run: { argv: ['npm', 'run', 'dev'], cwd: '.', timeoutMs: 30_000 } } };
  return { profile, projectDir, resolveTool: gameToolResolver({ npm: fakeTool }) };
}

async function runningPreview(): Promise<{ runs: GameRunManager; url: string }> {
  const runs = new GameRunManager(dataDir); managers.push(runs);
  await runs.start('game', async () => context());
  await vi.waitFor(() => {
    const state = runs.status('game');
    expect(state.status, state.message ?? state.logTail?.slice(-800)).toBe('running');
  }, { timeout: 15_000 });
  return { runs, url: runs.status('game').url! };
}

const served = async (url: string) => (await fetch(new URL('src/scene.ts', url))).text();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** An agent run in this project, through the same checkpoint hook every Run is started with. */
function agentRun(runs: GameRunManager) {
  const run = { id: 'run-1', projectId: 'game', conversationId: 'conversation-1', status: 'running' };
  let settle!: () => void;
  const terminal = new Promise<void>(resolve => { settle = resolve; });
  const hook = createRunCheckpointHook({
    projectDirectory: () => projectDir,
    runs: { wait: () => terminal, isTerminal: status => ['succeeded', 'failed', 'canceled'].includes(status) },
    onRunChanges: ({ projectId, changes }) => runs.refresh(projectId, changes.map(change => change.path)),
  });
  return {
    /** Starts the run; `worked` settles once the agent's own writes are done. */
    start: (work: () => Promise<void>) => {
      let done!: () => void;
      const worked = new Promise<void>(resolve => { done = resolve; });
      const finished = hook(run, { body: { message: 'Pour the tea' }, requestAnalyticsContext: null }, async () => {
        await work();
        done();
        return 'spawned';
      });
      return { finished, worked };
    },
    end: () => { run.status = 'succeeded'; settle(); },
  };
}

it('serves every file a run changed when the run ends, even when the dev server missed the writes, then reloads the view', async () => {
  await new ProjectCheckpoints(projectDir).enable();
  const { runs, url } = await runningPreview();
  expect(await served(url)).toContain('"old"');
  expect(runs.status('game').refreshedAt).toBeUndefined();
  const agent = agentRun(runs);
  const { finished, worked } = agent.start(async () => {
    await writeFile(dropMarker(), '');
    await writeFile(path.join(projectDir, 'src', 'scene.ts'), 'export const pour = "teapot";\n');
    await sleep(500);
    await rm(dropMarker());
  });
  await worked;
  // The precondition D4 found: the file on disk is new, the preview is not.
  expect(await served(url)).toContain('"old"');
  agent.end();
  expect(await finished).toBe('spawned');
  await vi.waitFor(async () => expect(await served(url)).toContain('"teapot"'), { timeout: 5_000 });
  expect(await readFile(path.join(projectDir, 'src', 'scene.ts'), 'utf8')).toBe('export const pour = "teapot";\n');
  // Then the game view is told to reload.
  await vi.waitFor(() => expect(runs.status('game').refreshedAt).toEqual(expect.any(Number)), { timeout: 5_000 });
}, 30_000);

// 2026-12-25: a dev server does not report a changed picture that no module imports, so after an
// undo the game on screen still showed the picture that was undone.
it('reloads the view when an undo changes or removes files', async () => {
  await mkdir(path.join(projectDir, 'public'));
  const hero = path.join(projectDir, 'public', 'hero.png');
  await writeFile(hero, 'first');
  const checkpoints = new ProjectCheckpoints(projectDir);
  await checkpoints.enable();
  const { runs } = await runningPreview();
  const agent = agentRun(runs);
  const { finished, worked } = agent.start(() => writeFile(path.join(projectDir, 'public', 'extra.png'), 'added'));
  await worked; agent.end(); await finished;
  await vi.waitFor(() => expect(runs.status('game').refreshedAt).toEqual(expect.any(Number)), { timeout: 5_000 });
  const before = runs.status('game').refreshedAt!;

  const db = openDatabase(root, { dataDir });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const app = express(); app.use(express.json());
  registerProjectCheckpointRoutes(app, { db, paths: { PROJECTS_DIR: root, RUNTIME_DATA_DIR: dataDir }, isProjectBusy: () => false, refreshGamePreview: runs.refresh.bind(runs),
    http: { sendApiError, requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 } },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true } as unknown as RegisterProjectCheckpointRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/projects/game/checkpoints`;
  try {
    const { checkpoints: [checkpoint] } = await (await fetch(base)).json() as { checkpoints: Array<{ id: string }> };
    const undone = await fetch(`${base}/${checkpoint!.id}/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirmed: true }) });
    expect(await undone.json()).toMatchObject({ restoredFiles: [{ path: 'public/extra.png', status: 'deleted' }] });
    await vi.waitFor(() => expect(runs.status('game').refreshedAt).toBeGreaterThan(before), { timeout: 5_000 });
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase(); }
}, 60_000);

// Somebody who pressed Run in the middle of a build plays the newest version when the build ends. Vite reports every touched
// file as changed, so the game said that there was a newer one.
it('touches only what was written while the server ran, and says when that was', async () => {
  const scene = path.join(projectDir, 'src', 'scene.ts'), early = path.join(projectDir, 'src', 'early.ts');
  await writeFile(early, 'export {};\n');
  await sleep(50);
  const { runs } = await runningPreview();
  const before = (await stat(early)).mtimeMs;
  await writeFile(scene, 'export const pour = "cup";\n');
  const written = (await stat(scene)).ctimeMs;
  await sleep(300);
  expect(await runs.refresh('game', ['src/early.ts', 'src/scene.ts'])).toBe(true);
  expect((await stat(early)).mtimeMs).toBe(before);
  expect((await stat(scene)).mtimeMs).toBeGreaterThan(written + 200);
  expect(runs.status('game').filesChangedAt).toBe(written);
  // Nobody can tell any more when a file went.
  await runs.refresh('game', ['src/gone.ts', 'src/early.ts']);
  expect(runs.status('game').filesChangedAt).toBeGreaterThan(written + 200);
}, 30_000);

it('leaves the preview alone after a run that changed nothing', async () => {
  await new ProjectCheckpoints(projectDir).enable();
  const { runs } = await runningPreview();
  const before = (await stat(path.join(projectDir, 'src', 'scene.ts'))).mtimeMs;
  const agent = agentRun(runs);
  const { finished, worked } = agent.start(async () => {});
  await worked;
  agent.end();
  await finished;
  await sleep(1_000);
  expect(runs.status('game').refreshedAt).toBeUndefined();
  expect((await stat(path.join(projectDir, 'src', 'scene.ts'))).mtimeMs).toBe(before);
}, 30_000);

it('touches only existing files inside the running game’s folder', async () => {
  const outside = path.join(root, 'outside.txt');
  await writeFile(outside, 'not the game\n');
  const old = new Date(Date.now() - 60_000);
  const { utimes } = await import('node:fs/promises');
  const { runs } = await runningPreview();
  await utimes(outside, old, old);
  await utimes(path.join(projectDir, 'src', 'scene.ts'), old, old);
  await runs.refresh('game', ['../outside.txt', outside, 'src/gone.ts', 'src/scene.ts']);
  expect((await stat(outside)).mtimeMs).toBe(old.getTime());
  expect((await stat(path.join(projectDir, 'src', 'scene.ts'))).mtimeMs).toBeGreaterThan(old.getTime());
  expect(await readFile(path.join(projectDir, 'src', 'scene.ts'), 'utf8')).toBe('export const pour = "old";\n');
}, 30_000);

it('never lets a failing refresh fail the run', async () => {
  await new ProjectCheckpoints(projectDir).enable();
  const warn = vi.fn();
  const run = { id: 'run-2', projectId: 'game', status: 'running' };
  let settle!: () => void;
  const terminal = new Promise<void>(resolve => { settle = resolve; });
  const hook = createRunCheckpointHook({
    projectDirectory: () => projectDir, warn,
    runs: { wait: () => terminal, isTerminal: status => status === 'succeeded' },
    onRunChanges: () => { throw new Error('preview gone'); },
  });
  expect(await hook(run, { body: {}, requestAnalyticsContext: null }, async () => {
    await writeFile(path.join(projectDir, 'src', 'scene.ts'), 'export const pour = "teapot";\n');
    run.status = 'succeeded'; settle();
    return 'spawned';
  })).toBe('spawned');
  await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[checkpoints] a run-changes observer failed', expect.objectContaining({ runId: 'run-2' })));
}, 30_000);

it('does nothing for a project whose game is not running', async () => {
  const runs = new GameRunManager(dataDir); managers.push(runs);
  const old = new Date(Date.now() - 60_000);
  const { utimes } = await import('node:fs/promises');
  await utimes(path.join(projectDir, 'src', 'scene.ts'), old, old);
  expect(await runs.refresh('game', ['src/scene.ts'])).toBe(false);
  expect((await stat(path.join(projectDir, 'src', 'scene.ts'))).mtimeMs).toBe(old.getTime());
});
