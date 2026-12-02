import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Response as ExpressResponse } from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { GAME_PLAYTEST_PRESET_IDS, gamePlaytestPreset, parseGamePlaytestRequest } from '@openpixo/contracts';
import { runGameCli } from '../../src/game/verify-cli.js';
import { registerGamePlaytestRoutes } from '../../src/game/playtest-routes.js';
import type { RegisterGameVerifyRoutesDeps } from '../../src/routes/game-verify.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
const roots: string[] = [];
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); process.exitCode = undefined;
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const report = { completed: true, durationMs: 100, frames: [], console: [], pageErrors: [], fps: { min: 50, avg: 60, samples: 5 }, inputSupported: true };
it('normal CLI uses the UI playtest endpoint with file input and duration, and emits JSON', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-cli-')); roots.push(root);
  const file = path.join(root, 'inputs.json'); await writeFile(file, '[{"key":"Space","press":true}]');
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const request = vi.fn(async () => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report }));
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['playtest', '--project', 'my game', '--script', file, '--duration', '0.1', '--daemon-url', 'http://127.0.0.1:7456', '--json']);
  expect(request.mock.calls[0]).toEqual(['http://127.0.0.1:7456/api/projects/my%20game/game/playtest',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ durationMs: 100, captureIntervalMs: 1000, script: [{ key: 'Space', press: true, holdMs: 80 }] }) })]);
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toMatchObject({ status: 'passed', playtest: report });
});
it('agent CLI uses only the confined verification context/capture/register boundary and retains lineage', async () => {
  vi.stubEnv('PIXO_PROJECT_ID', 'game'); vi.stubEnv('PIXO_TOOL_TOKEN', 'pixott_fixture');
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ projectDir: '/', artifactDir: '/', toolPaths: {}, webCaptureAvailable: false, runId: 'lineage',
      profile: { engine: 'unity', commands: {} } });
    if (String(url).endsWith('/register')) {
      const value = JSON.parse(String(init?.body));
      expect(value.runId).toBe('lineage');
      return Response.json({ ...value.result, runId: value.runId });
    }
    throw new Error('Agent CLI must not ask the daemon to execute a project command');
  });
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['playtest', '--daemon-url', 'http://127.0.0.1:7456', '--json']);
  expect(request.mock.calls.map(call => String(call[0]).split('/').at(-1))).toEqual(['context', 'register']);
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toMatchObject({ runId: 'lineage', status: 'unavailable', playtest: { reasonCode: 'UNSUPPORTED_ENGINE' } });
  expect(process.exitCode).toBe(2);
});
it('rejects agent execution tokens before project lookup or execution at the HTTP endpoint', async () => {
  const authorize = vi.fn();
  const app = express(); app.use(express.json());
  registerGamePlaytestRoutes(app, { db: null, http: { requireLocalDaemonRequest,
    sendApiError: (res: ExpressResponse, status: number, _code: string, message: string) => res.status(status).json({ error: message }) },
    authorizeProjectRequest: authorize } as unknown as RegisterGameVerifyRoutesDeps);
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const response = await fetch('http://127.0.0.1:' + (server.address() as {port:number}).port + '/api/projects/game/game/playtest',
      { method: 'POST', headers: { authorization: 'Bearer pixott_expired', 'Content-Type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(403); expect(await response.text()).toContain('CLI process'); expect(authorize).not.toHaveBeenCalled();
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
it('expands --preset/--seed through the shared preset functions and keeps --json output a single document', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
    playtest: { ...report, preset: 'monkey', seed: 42 }, echo: JSON.parse(String(init?.body)) }));
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['playtest', '--project', 'game', '--preset', 'monkey', '--seed', '42', '--daemon-url', 'http://127.0.0.1:7456', '--json']);
  const body = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(body).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('monkey', { seed: 42 })));
  expect(output).toHaveBeenCalledOnce(); expect(log).not.toHaveBeenCalled();
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toMatchObject({ playtest: { preset: 'monkey', seed: 42 } });
});
it('prints a replay command for seeded runs and draws a seed when none is given', async () => {
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    return Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: { ...report, preset: body.preset, seed: body.seed } });
  });
  vi.stubGlobal('fetch', request);
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
  await runGameCli(['playtest', '--project', 'game', '--preset', 'random', '--daemon-url', 'http://127.0.0.1:7456']);
  const body = JSON.parse(String(request.mock.calls[0]?.[1]?.body));
  expect(Number.isInteger(body.seed)).toBe(true);
  expect(lines.join('\n')).toContain('--preset random --seed ' + body.seed);
});
// 2026-12-02: a portrait game's agent wrote its own headless-Chrome harness for 540x960 shots.
it('sends --viewport with a script, scales a preset to it, and prints it in the replay command', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-cli-')); roots.push(root);
  const file = path.join(root, 'inputs.json'); await writeFile(file, '[{"click":[500,900]}]');
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  const viewport = { width: 540, height: 960 };
  const request = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    return Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [],
      playtest: { ...report, ...(body.preset ? { preset: body.preset, seed: body.seed } : {}), viewport: body.viewport } });
  });
  vi.stubGlobal('fetch', request);
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
  await runGameCli(['playtest', '--project', 'game', '--script', file, '--viewport', '540x960', '--daemon-url', 'http://127.0.0.1:7456']);
  expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({ durationMs: 5000, captureIntervalMs: 1000, script: [{ click: [500, 900] }], viewport });
  expect(lines).toContain('Playtest: passed (100 ms, 540x960)');
  await runGameCli(['playtest', '--project', 'game', '--preset', 'monkey', '--seed', '9', '--viewport', '540x960', '--daemon-url', 'http://127.0.0.1:7456']);
  expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual(parseGamePlaytestRequest(gamePlaytestPreset('monkey', { seed: 9, viewport })));
  expect(lines.join('\n')).toContain('--preset monkey --seed 9 --viewport 540x960');
});
it('refuses a --viewport out of bounds and a script point outside the chosen viewport', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-cli-')); roots.push(root);
  const file = path.join(root, 'inputs.json'); await writeFile(file, '[{"click":[1000,100]}]');
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('an invalid request must not reach the daemon'); }));
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  for (const args of [['--viewport', '100x960'], ['--viewport', '4000x2000'], ['--viewport', 'phone'], ['--script', file, '--viewport', '540x960']]) {
    output.mockClear(); process.exitCode = undefined;
    await runGameCli(['playtest', '--project', 'game', ...args, '--daemon-url', 'http://127.0.0.1:7456', '--json']);
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toHaveProperty('error.message');
    expect(process.exitCode).toBe(1);
  }
});
it('refuses at the HTTP endpoint a playtest whose pointer steps leave its viewport', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-http-')); roots.push(root);
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: root }, createdAt: 1, updatedAt: 1 });
  const app = express(); app.use(express.json());
  registerGamePlaytestRoutes(app, { db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: root, RUNTIME_DATA_DIR: root },
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: ExpressResponse, status: number, _code: string, message: string) => res.status(status).json({ error: message }) },
    authorizeProjectRequest: async () => true } as unknown as RegisterGameVerifyRoutesDeps);
  const server = app.listen(0, '127.0.0.1'); await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const url = 'http://127.0.0.1:' + (server.address() as {port:number}).port + '/api/projects/game/game/playtest';
    for (const body of [{ viewport: { width: 540, height: 960 }, script: [{ click: [600, 100] }] }, { viewport: { width: 4000, height: 960 } }]) {
      const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(response.status).toBe(400); expect(await response.text()).toMatch(/Invalid/);
    }
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase(); }
});
it('lists presets as clean JSON without a project and rejects contradictory preset flags', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('listing presets must not contact the daemon'); }));
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['playtest', '--list-presets', '--json']);
  expect(JSON.parse(String(output.mock.calls[0]?.[0])).presets.map((preset: { id: string }) => preset.id)).toEqual([...GAME_PLAYTEST_PRESET_IDS]);
  for (const args of [['--preset', 'observe', '--seed', '1'], ['--seed', '1'], ['--preset', 'nope'], ['--preset', 'random', '--seed', '-3'],
    ['--preset', 'random', '--seed', '4294967296'], ['--preset', 'observe', '--script', '-']]) {
    output.mockClear(); process.exitCode = undefined;
    await runGameCli(['playtest', '--project', 'game', ...args, '--json']);
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toHaveProperty('error.message');
    expect(process.exitCode).toBe(1);
  }
});
// C20 (2026-11-21): agents piped or redirected the JSON to keep it; `--report` saves it instead.
it('saves the playtest JSON with --report next to the printed summary', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-cli-')); roots.push(root);
  vi.stubEnv('PIXO_TOOL_TOKEN', '');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ status: 'passed', steps: [], screenshots: [], missingTools: [], playtest: report })));
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
  const file = path.join(root, 'checks', 'playtest.json');
  await runGameCli(['playtest', '--project', 'game', '--duration', '0.1', '--report', file, '--daemon-url', 'http://127.0.0.1:7456']);
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ status: 'passed', playtest: report });
  expect(lines.join('\n')).toContain('Playtest: passed');
  expect(lines).toContain('Report: ' + file);
});
