import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gamePlaytestPreset, parseGamePlaytestRequest, type EngineProfile, type GameWebCaptureResult } from '@openpixo/contracts';
import { assertGamePlaytestProvenance, playtestGame, godotMovieArgs } from '../../src/game/playtest.js';
import { registerGameVerifyResult } from '../../src/game/verify-store.js';
import { normalizeGamePlaytestReport } from '../../src/game/playtest-store.js';
import { GODOT_HOME_DIRNAME } from '../../src/game/godot-home.js';

let root: string, projectDir: string, artifactDir: string;
// A PNG a real decoder accepts: frames are re-encoded, not stored byte for byte.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC';
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-playtest-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'artifacts');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir)]);
});
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
function profile(argv: string[], engine: EngineProfile['engine'] = 'phaser'): EngineProfile {
  return { detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [],
    importMetadata: 'none', commands: { run: { argv, cwd: '.', timeoutMs: 5000 } }, tools: [], detectedAt: 0 };
}
const captured = (errors: string[] = []): GameWebCaptureResult => ({ status: 'passed', pngBase64: png, width: 1, height: 1,
  playtest: { completed: true, durationMs: 100, frames: [{ pngBase64: png, width: 1, height: 1, atMs: 80, label: 'jump' }],
    console: [{ level: 'warning', text: 'fixture warning', atMs: 10 }], pageErrors: errors,
    fps: { min: 50, avg: 60, samples: 6 } } });

it('drives a fake run command through the capture host, stores frames, and stops its process', async () => {
  // A real child process proves URL detection and cleanup; the capture host performs no browser waits.
  const pidFile = path.join(projectDir, 'pid');
  const script = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); console.log('Local: http://127.0.0.1:5199/'); setInterval(()=>{},1000);`;
  const captureWeb = vi.fn(async () => captured());
  const result = await playtestGame({ profile: profile(['node', '-e', script]), projectDir, artifactDir,
    request: { durationMs: 100, script: [{ capture: 'jump' }] }, resolveTool: () => process.execPath, captureWeb });
  expect(result).toMatchObject({ status: 'passed', playtest: { completed: true, durationMs: 100, fps: { min: 50, avg: 60 }, frames: [{ label: 'jump' }] } });
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://127.0.0.1:5199/', playtest: expect.objectContaining({ durationMs: 100 }) }));
  const pid = Number(await readFile(pidFile, 'utf8'));
  expect(() => process.kill(pid, 0)).toThrow();
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest).toEqual(result.playtest);
  expect((await readFile(result.playtest.frames[0]!.path!)).subarray(0, 3).toString('hex')).toBe('ffd8ff');
  // One image of the whole run, so an agent opens one file instead of every frame.
  expect(result.playtest.overview).toEqual({ ref: expect.any(String), width: expect.any(Number), height: expect.any(Number),
    path: path.join(artifactDir, `${result.playtest.overview!.ref}.jpg`) });
  expect(registered.playtest?.overview).toEqual(result.playtest.overview);
});

it.each(['pass', 'wrong value', 'missing'] as const)('evaluates actual labeled state and keeps it in the registered report: %s', async mode => {
  const result = await playtestGame({
    profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, resolveTool: () => process.execPath,
    request: { durationMs: 100, script: [{ capture: 'before' }, { capture: 'after' }],
      assertions: [{ step: 'after', path: 'coins', op: 'increased', from: 'before' }] },
    captureWeb: async () => {
      const capture = await captured();
      if (capture.status !== 'passed' || !capture.playtest) throw new Error('Invalid fixture');
      const frame = capture.playtest.frames[0]!;
      capture.playtest.frames = [{ ...frame, label: 'before' }, { ...frame, label: 'after' }];
      if (mode !== 'missing') capture.playtest.snapshots = [
        { step: 'before', state: { coins: 2 } },
        { step: 'after', state: { coins: mode === 'pass' ? 3 : 1 } },
      ];
      return capture;
    },
  });
  expect(result.status).toBe(mode === 'pass' ? 'passed' : 'failed');
  expect(result.playtest.assertions).toMatchObject({ ok: mode === 'pass', checks: [{ step: 'after', path: 'coins', ok: mode === 'pass' }] });
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest?.assertions).toEqual(result.playtest.assertions);
  expect(registered.playtest?.snapshots).toEqual(result.playtest.snapshots);
  if (mode === 'wrong value') {
    await expect(registerGameVerifyResult(artifactDir, { ...result, status: 'passed' }, 'agent')).rejects.toThrow();
  }
});

it('rejects oversized or duplicate state and conflicting assertion summaries during registration', () => {
  const snapshot = { step: 'finish', state: { coins: 2 } };
  const report = { completed: true, durationMs: 100, inputSupported: true, frames: [], console: [], pageErrors: [], fps: null,
    snapshots: [snapshot], assertions: { ok: true, checks: [{ step: 'finish', path: 'coins', message: '', ok: true }] } };
  expect(() => normalizeGamePlaytestReport({ ...report, snapshots: [snapshot, snapshot] }, [])).toThrow();
  expect(() => normalizeGamePlaytestReport({ ...report, snapshots: [{ step: 'finish', state: { data: 'a'.repeat(17000) } }] }, [])).toThrow();
  expect(() => normalizeGamePlaytestReport({ ...report, assertions: { ...report.assertions, ok: false } }, [])).toThrow();
});

it('refuses a registered overview that is not one of its own saved images', async () => {
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request: { durationMs: 100 }, resolveTool: () => process.execPath, captureWeb: async () => captured() });
  await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, overview: { ref: '../escape', width: 1, height: 1 } } }))
    .rejects.toThrow();
});

it('prunes old playtest files from disk each time a result is registered', async () => {
  const stale = path.join(artifactDir, '00000000-0000-4000-8000-000000000001.jpg');
  await writeFile(stale, 'x');
  await utimes(stale, new Date(Date.now() - 2 * 24 * 3600_000), new Date(Date.now() - 2 * 24 * 3600_000));
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request: { durationMs: 100 }, resolveTool: () => process.execPath, captureWeb: async () => captured() });
  await registerGameVerifyResult(artifactDir, result);
  expect(await readdir(artifactDir)).not.toContain(path.basename(stale));
});

it('fails on captured page errors even when the server was ready', async () => {
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request: { durationMs: 100 }, resolveTool: () => process.execPath, captureWeb: async () => captured(['Uncaught fixture failure']) });
  expect(result.status).toBe('failed'); expect(result.playtest.pageErrors).toEqual(['Uncaught fixture failure']);
});

/** A package-manager stand-in that records its arguments and serves a page. */
async function packageManagerShim(name: string): Promise<{ tool: string; argsFile: string }> {
  const argsFile = path.join(root, `${name}-args.json`), script = path.join(root, `${name}.cts`);
  await writeFile(script, `require('node:fs').writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
console.log('Local: http://127.0.0.1:5199/'); setInterval(()=>{},1000);`);
  const tool = path.join(root, process.platform === 'win32' ? `${name}.cmd` : name);
  await writeFile(tool, process.platform === 'win32'
    ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  return { tool, argsFile };
}

// 2026-11-28 review: the starters ask for pnpm. Run and publish used npm when pnpm was missing;
// playtest reported `missingTools: ['pnpm']` on a computer with only Node and npm.
it('plays a game that asks for pnpm with npm when pnpm is not installed', async () => {
  const npm = await packageManagerShim('npm');
  const resolveTool = (id: string) => id === 'npm' ? npm.tool : id === 'node' ? process.execPath : null;
  const result = await playtestGame({ profile: profile(['pnpm', 'run', 'dev']), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool, captureWeb: async () => captured() });
  expect(result).toMatchObject({ status: 'passed', missingTools: [], steps: [{ argv: ['npm', 'run', 'dev'] }] });
  expect(JSON.parse(await readFile(npm.argsFile, 'utf8'))).toEqual(['run', 'dev']);
});

it('names the package manager the game asks for when neither it nor npm is there', async () => {
  const result = await playtestGame({ profile: profile(['pnpm', 'run', 'dev']), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool: () => null, captureWeb: async () => captured() });
  expect(result).toMatchObject({ status: 'unavailable', missingTools: ['pnpm'] });
});

it('preflights unavailable hosts, tools and unsupported engines without spawning a game', async () => {
  const resolveTool = vi.fn(() => process.execPath);
  expect(await playtestGame({ profile: profile(['node']), projectDir, artifactDir, resolveTool }))
    .toMatchObject({ status: 'unavailable', playtest: { reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', completed: false } });
  expect(resolveTool).not.toHaveBeenCalled();
  expect(await playtestGame({ profile: profile(['unity'], 'unity'), projectDir, artifactDir, resolveTool }))
    .toMatchObject({ status: 'unavailable', playtest: { reasonCode: 'UNSUPPORTED_ENGINE' } });
});

it('constructs Godot movie argv with a real renderer, bounded frames and a hidden window', () => {
  const argv = godotMovieArgs(['godot', '--path', '.'], '/artifacts/movie/frame.png', 2000);
  expect(argv).toEqual(expect.arrayContaining(['--write-movie', '/artifacts/movie/frame.png', '--fixed-fps', '30', '--quit-after', '60', '--minimized']));
  expect(argv).not.toContain('--headless');
  expect(() => godotMovieArgs(['godot', '--headless'], '/frame.png', 100)).toThrow(/headless/i);
});

it('samples Godot frames and treats SCRIPT ERROR on stdout as failure even after exit 0', async () => {
  const script = path.join(projectDir, 'fixture.cts');
  await writeFile(script, `const fs=require('node:fs'); const p=process.argv[process.argv.indexOf('--write-movie')+1]; fs.writeFileSync(p.replace('.png','00001.png'), Buffer.from('${png}','base64'));process.stdout.write('x'.repeat(1024 * 1024 + 1024) + '\\n');console.log('\\x1b[31mSCRIPT ERROR: fixture\\x1b[0m');`);
  const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(result).toMatchObject({ status: 'failed', playtest: { frames: [{ width: 1 }], fps: null, pageErrors: [expect.stringContaining('SCRIPT ERROR')] } });
  // The movie folder is gone; Godot's own folders stay for the next run.
  expect((await readdir(artifactDir)).every(file => file.includes('.') || file === GODOT_HOME_DIRNAME)).toBe(true);
});

it('returns Godot SCRIPT ERROR diagnostics even when it exits before producing any frames', async () => {
  const script = path.join(projectDir, 'no-frames.cts');
  await writeFile(script, "console.error('SCRIPT ERROR: no scene');");
  const result = await playtestGame({ profile: profile(['node', script], 'godot'),
    projectDir, artifactDir, request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(await readFile(path.join(artifactDir, result.steps[0]!.logRef + '.log'), 'utf8')).toContain('SCRIPT ERROR: no scene');
  expect(result).toMatchObject({ status: 'failed', playtest: { frames: [], completed: false, pageErrors: ['SCRIPT ERROR: no scene'] } });
});

it('records seeded preset provenance in the report and keeps it through registration', async () => {
  const request = gamePlaytestPreset('monkey', { seed: 4242 });
  const captureWeb = vi.fn(async () => captured());
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request, resolveTool: () => process.execPath, captureWeb });
  expect(result).toMatchObject({ status: 'passed', playtest: { preset: 'monkey', seed: 4242 } });
  // The capture host receives the same normalized pointer steps the preset produced.
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ playtest: expect.objectContaining({ preset: 'monkey', seed: 4242,
    script: expect.arrayContaining([expect.objectContaining({ drag: expect.objectContaining({ durationMs: expect.any(Number) }) })]) }) }));
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest).toMatchObject({ preset: 'monkey', seed: 4242 });
  const { seed: _seed, ...unseeded } = result.playtest;
  expect(() => normalizeGamePlaytestReport(unseeded, result.screenshots)).toThrow();
  expect(() => normalizeGamePlaytestReport({ ...result.playtest, preset: 'observe' }, result.screenshots)).toThrow();
});

// 2026-12-02: a portrait game's agent wrote its own headless-Chrome harness for 540x960 shots.
it('opens a web playtest at the requested viewport and records it, with the preset scaled to that size', async () => {
  const viewport = { width: 540, height: 960 };
  const request = gamePlaytestPreset('clickGrid', { viewport });
  const captureWeb = vi.fn(async () => captured());
  const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request, resolveTool: () => process.execPath, captureWeb });
  expect(result).toMatchObject({ status: 'passed', playtest: { preset: 'clickGrid', viewport } });
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ viewport, playtest: expect.objectContaining({ viewport }) }));
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toMatchObject({ viewport });
  // The 1280x720 script claimed for a wide viewport is not that preset's output there.
  await expect(playtestGame({ profile: profile(['node']), projectDir, artifactDir, resolveTool: () => process.execPath,
    request: { ...gamePlaytestPreset('clickGrid'), viewport: { width: 1920, height: 1080 } } })).rejects.toThrow(/preset and seed/);
  expect(() => normalizeGamePlaytestReport({ ...result.playtest, viewport: { width: 10, height: 10 } }, result.screenshots)).toThrow();
});

it('refuses a script that does not match its declared preset and seed before spawning anything', async () => {
  const resolveTool = vi.fn(() => process.execPath);
  const request = gamePlaytestPreset('random', { seed: 1 });
  await expect(playtestGame({ profile: profile(['node']), projectDir, artifactDir, resolveTool,
    request: { ...request, seed: 2 } })).rejects.toThrow(/preset and seed/);
  await expect(playtestGame({ profile: profile(['node']), projectDir, artifactDir, resolveTool,
    request: { ...gamePlaytestPreset('clickGrid'), script: [{ click: [1, 1] }] } })).rejects.toThrow(/preset and seed/);
  expect(resolveTool).not.toHaveBeenCalled();
  expect(() => assertGamePlaytestProvenance(parseGamePlaytestRequest(gamePlaytestPreset('drag')))).not.toThrow();
});

it.each([[true, '.'], [false, '.'], [true, 'client']] as const)('isolates Godot input and requires evidence of complete playback (ack=%s, cwd=%s)', async (ack, cwd) => {
  const game = path.join(projectDir, cwd);
  await mkdir(game, { recursive: true });
  const project = 'config_version=5\n[autoload]\nExisting="*res://keep.gd"\n';
  const fixture = path.join(root, 'driver.cts');
  await writeFile(path.join(game, 'project.godot'), project);
  await writeFile(path.join(game, 'override.cfg'), '[application]\nconfig/name="test"\n');
  await writeFile(fixture, `
    const fs = require('node:fs'), assert = require('node:assert');
    assert.notEqual(process.cwd(), ${JSON.stringify(game)});
    assert.match(fs.readFileSync('project.godot','utf8'), /Existing/);
    assert.match(fs.readFileSync('override.cfg','utf8'), /config\\/name="test"/);
    const schedule = fs.readdirSync('.').find(name => /^pixo_input_.*[.]json$/.test(name));
    assert(schedule);
    assert(JSON.parse(fs.readFileSync(schedule)).events.length > 1);
    const movie = process.argv[process.argv.indexOf('--write-movie')+1];
    for(let i=0; i<30; i++) fs.writeFileSync(movie.replace('.png', i+'.png'), Buffer.from('${png}','base64'));
    if (${ack}) fs.writeFileSync(schedule.replace('.json','.done'), 'ok');
  `);
  const engine = profile(['node', fixture], 'godot');
  engine.commands.run!.cwd = cwd;
  const result = await playtestGame({ profile: engine, projectDir, artifactDir, resolveTool: () => process.execPath,
    request: { durationMs: 1000, script: [{ click: [25, 30] }, { wait: 200 }, { capture: 'clicked' }] } });
  expect(result).toMatchObject({ status: ack ? 'passed' : 'failed', playtest: { inputSupported: true, completed: ack, fps: null } });
  if (ack) expect(result.playtest.frames).toContainEqual(expect.objectContaining({ label: 'clicked', atMs: 200 }));
  else expect(result.steps[0]!.message).toMatch(/playback/i);
  expect(await readFile(path.join(game, 'project.godot'), 'utf8')).toBe(project);
  expect((await readdir(game)).sort()).toEqual(['override.cfg', 'project.godot']);
  expect((await readdir(artifactDir)).every(file => file.includes('.') || file === GODOT_HOME_DIRNAME)).toBe(true);
});

// C20 (2026-11-21): Godot wrote its user folder in the profile, outside Codex's sandbox, so
// every Godot playtest asked the user for approval.
it.runIf(process.platform === 'win32' || process.platform === 'linux')("records Godot with its own folders in the game's verification data", async () => {
  const script = path.join(projectDir, 'env.cts');
  await writeFile(script, `const fs=require('node:fs'); const p=process.argv[process.argv.indexOf('--write-movie')+1]; fs.writeFileSync(p.replace('.png','00001.png'), Buffer.from('${png}','base64'));
    console.log('ENV=' + JSON.stringify({ APPDATA: process.env.APPDATA ?? null, XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? null }));`);
  const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(result.status).toBe('passed');
  const line = (await readFile(path.join(artifactDir, result.steps[0]!.logRef + '.log'), 'utf8')).split(/\r?\n/).find(entry => entry.startsWith('ENV='))!;
  const home = path.join(artifactDir, GODOT_HOME_DIRNAME);
  expect(JSON.parse(line.slice(4))).toMatchObject(process.platform === 'win32'
    ? { APPDATA: path.join(home, 'Roaming') } : { XDG_DATA_HOME: path.join(home, 'data') });
});

// 2026-12-23: a playtest ended after 30 real seconds, so an eight-minute game shipped that a player
// who stands still nearly wins. The fast clock plays the whole round.
const fastCapture = (change: Partial<NonNullable<Extract<GameWebCaptureResult, { status: 'passed' }>['playtest']>> = {}): GameWebCaptureResult => {
  const capture = captured();
  if (capture.status !== 'passed' || !capture.playtest) throw new Error('Invalid fixture');
  capture.playtest = { ...capture.playtest, durationMs: 480_000, fps: null, played: true,
    frames: [{ ...capture.playtest.frames[0]!, atMs: 480_000, label: 'final' }], console: [{ level: 'log', text: 'boss', atMs: 479_000 }],
    states: [{ atMs: 240_000, state: { hp: 60 } }, { atMs: 480_000, state: { hp: 55, phase: 'boss' } }], ...change };
  return capture;
};
const fastRun = (captureWeb: () => Promise<GameWebCaptureResult>, request: object = {}) => playtestGame({
  profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]), projectDir, artifactDir,
  request: { fast: true, durationMs: 480_000, player: 'checks/player.js', ...request }, resolveTool: () => process.execPath, captureWeb });

it('reports a whole round on the fast clock in game time and keeps it through registration', async () => {
  const captureWeb = vi.fn(async (_input: unknown) => fastCapture());
  const result = await fastRun(captureWeb as never);
  // Eight minutes of game time still fit the ordinary time limit of one capture.
  expect(captureWeb.mock.calls[0]![0]).toMatchObject({ playtest: { fast: true, player: 'checks/player.js', durationMs: 480_000 } });
  expect((captureWeb.mock.calls[0]![0] as { timeoutMs: number }).timeoutMs).toBeLessThanOrEqual(90_000);
  expect(result).toMatchObject({ status: 'passed', playtest: { fast: true, player: 'checks/player.js', durationMs: 480_000, fps: null, inputReplayed: true,
    states: [{ atMs: 240_000, state: { hp: 60 } }, { atMs: 480_000, state: { hp: 55, phase: 'boss' } }] } });
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest).toEqual(result.playtest);
});

it('says how far a fast round came when the real time ran out, and keeps what it saw', async () => {
  const result = await fastRun(async () => fastCapture({ completed: false, durationMs: 190_000, played: false }));
  expect(result.status).toBe('failed');
  expect(result.steps[0]!.message).toMatch(/reached 3:10 of 8:00 game time/);
  expect(result.playtest.states).toHaveLength(2);
  expect(result.playtest).not.toHaveProperty('inputReplayed');
});

it('refuses fast claims without the fast clock, invented states and a fast run of another engine', async () => {
  const result = await fastRun(async () => fastCapture());
  const { fast: _fast, ...slow } = result.playtest;
  expect(() => normalizeGamePlaytestReport(slow, result.screenshots)).toThrow();
  for (const states of [[{ atMs: 5, state: {} }, { atMs: 4, state: {} }], [{ atMs: 2_000_000, state: {} }], [{ atMs: 1 }], Array.from({ length: 41 }, () => ({ atMs: 1, state: {} }))]) {
    expect(() => normalizeGamePlaytestReport({ ...result.playtest, states: states as never }, result.screenshots)).toThrow();
  }
  expect(() => normalizeGamePlaytestReport({ ...result.playtest, player: '../outside.js' }, result.screenshots)).toThrow();
  await expect(playtestGame({ profile: profile(['godot'], 'godot'), projectDir, artifactDir, request: { fast: true }, resolveTool: () => null })).rejects.toThrow(/--fast/);
});
