import { mkdtemp, mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gamePlaytestPreset, parseGamePlaytestRequest, type EngineProfile, type GamePlaytestStep, type GameWebCaptureResult } from '@openpixo/contracts';
import { assertGamePlaytestProvenance, playtestGame, godotMovieArgs } from '../../src/game/playtest.js';
import { createGodotErrorCollector } from '../../src/game/playtest-diagnostics.js';
import { gameScreenStates, picturesComparedBy, registerGameVerifyResult } from '../../src/game/verify-store.js';
import { normalizeGamePlaytestReport } from '../../src/game/playtest-store.js';
import { pruneGameVerifyArtifacts } from '../../src/game/frame-store.js';
import { readGameOpenings } from '../../src/game/openings-store.js';
import { GODOT_HOME_DIRNAME } from '../../src/game/godot-home.js';
import { GODOT_SAVES_DIRNAME } from '../../src/game/godot-saves.js';
import { godotMovieBytes } from './fixtures/godot-movie.js';

let root: string, projectDir: string, artifactDir: string;
// A PNG a real decoder accepts: frames are re-encoded, not stored byte for byte.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC';
const movie = (frames: number) => godotMovieBytes(Array.from({ length: frames }, () => Buffer.from(png, 'base64'))).toString('base64');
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
const captured = (errors: string[] = []): GameWebCaptureResult => ({ status: 'passed',
  playtest: { completed: true, durationMs: 100, frames: [{ imageBase64: png, width: 1, height: 1, atMs: 80, label: 'jump' }],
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

// 堕天, 2026-12-29: `verify --compare` sees only the screen a game opens on, so a builder edited the entry for each.
it('puts a named picture beside the picture its step names, and the plan counts that screen', async () => {
  const target = 'concept/screen-bag.png';
  await mkdir(path.join(projectDir, 'concept'));
  await writeFile(path.join(projectDir, target), Buffer.from(png, 'base64'));
  const captureWeb = vi.fn(async () => captured());
  const play = (compare: string) => playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request: { durationMs: 100, script: [{ capture: 'jump', compare }] }, resolveTool: () => process.execPath, captureWeb });
  await expect(play('concept/typo.png')).rejects.toThrow('No image at concept/typo.png in the project folder');
  expect(captureWeb).not.toHaveBeenCalled();
  const result = await play(target);
  expect(result.playtest.comparisons).toMatchObject([{ step: 'jump', target, image: { ref: expect.any(String) }, closeups: { ref: expect.any(String) } }]);
  expect(await gameScreenStates(artifactDir, projectDir, [target])).toEqual(new Map([[target, { check: 'none', faults: 0 }]]));
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent');
  expect(registered.playtest?.comparisons).toEqual(result.playtest.comparisons);
  expect(await gameScreenStates(artifactDir, projectDir, [target])).toEqual(new Map([[target, { check: 'compared', faults: 0 }]]));
  // A replay that measured nothing does not clear what a verification measured on that screen.
  const { playtest, ...verified } = result, [{ step: _step, ...comparison }] = playtest.comparisons as [NonNullable<typeof playtest.comparisons>[number]];
  await registerGameVerifyResult(artifactDir, { ...verified, status: 'failed', comparison, drawing: [{ kind: 'missing-picture', name: 'frame' }] }, 'agent');
  await registerGameVerifyResult(artifactDir, result, 'later agent');
  expect(await gameScreenStates(artifactDir, projectDir, [target])).toEqual(new Map([[target, { check: 'faults', faults: 1 }]]));
  // It still counts as the run that looked at the screen last.
  expect(await picturesComparedBy(artifactDir, [target, 'concept/other.png'], 'later agent')).toEqual([target]);
  expect(await picturesComparedBy(artifactDir, [target], 'agent')).toEqual([]);
  // One that measured the screen speaks for it, whatever stood there before, and never fails for it.
  const states = async (drawing: object[]) => {
    const measured = { ...result, playtest: { ...playtest, comparisons: [{ ...playtest.comparisons![0]!, drawing }] } } as typeof result;
    expect((await registerGameVerifyResult(artifactDir, measured, 'agent')).playtest?.comparisons).toEqual(measured.playtest.comparisons);
    return (await gameScreenStates(artifactDir, projectDir, [target])).get(target);
  };
  expect(await states([])).toEqual({ check: 'compared', faults: 0 });
  expect(await states([{ kind: 'size', name: 'hero', shown: [100, 160], wanted: [150, 240] }, { kind: 'missing-picture', name: 'frame' }])).toEqual({ check: 'faults', faults: 2 });
  await expect(states([{ kind: 'other', name: 'x' }])).rejects.toThrow('Invalid drawing evidence');
  const wrong = [{ ...playtest.comparisons![0]!, step: 'other' }];
  await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...playtest, comparisons: wrong } } as typeof result)).rejects.toThrow('Invalid playtest comparison');
});

// A maker played whole evenings of four minutes to see one repaired moment, which the agent opened with `?at=…` (2026-12-31).
it('remembers with what the game opens at a screen, for the user to start there', async () => {
  const target = 'concept/big.png';
  await mkdir(path.join(projectDir, 'concept'));
  await writeFile(path.join(projectDir, target), Buffer.from(png, 'base64'));
  const play = async (query: string | undefined, atMs = 60) => {
    const result = await playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]), projectDir, artifactDir,
      request: { durationMs: 100, script: [{ capture: 'jump', compare: target }], ...(query ? { query } : {}) }, resolveTool: () => process.execPath, captureWeb: vi.fn(async () => captured()) });
    const { playtest } = result;
    await registerGameVerifyResult(artifactDir, { ...result, playtest: { ...playtest, durationMs: 30_000, frames: playtest.frames.map(frame => ({ ...frame, atMs })) } } as typeof result, 'agent');
    return (await gameScreenStates(artifactDir, projectDir, [target])).get(target)?.opensAt;
  };
  // From the start of the game, with the dice fixed, or after a while of playing: the parameters do not lead to that screen.
  expect(await play(undefined)).toBeUndefined();
  expect(await play('seed=7')).toBeUndefined();
  expect(await play('at=boss', 20_000)).toBeUndefined();
  expect(await play('at=finale&seed=7')).toBe('at=finale&seed=7');
  // Reached by hand later, it still opens there. A newer way in takes the place of the old one.
  expect(await play(undefined)).toBe('at=finale&seed=7');
  expect(await play('at=dawn')).toBe('at=dawn');
  // One the plan has no picture for is kept as well, with what it looked like: the user gets there too.
  await play('at=dawn&seed=9', 20_000);
  expect((await readGameOpenings(artifactDir)).map(({ opensAt, targets }) => [opensAt, targets])).toEqual([['at=dawn&seed=9', [target]], ['at=finale&seed=7', []], ['at=boss', []]]);
  const old = (await readGameOpenings(artifactDir)).at(-1)!.image!;
  expect(await readdir(artifactDir)).toContain(`${old}.jpg`);
  await pruneGameVerifyArtifacts(artifactDir, { keep: 0, now: Date.now() + 86_400_000 });
  expect(await readdir(artifactDir)).toContain(`${old}.jpg`);
  await writeFile(path.join(artifactDir, 'openings.json'), '{"openings":[{"opensAt":"#x","at":1,"targets":[]},7]}');
  expect((await gameScreenStates(artifactDir, projectDir, [target])).get(target)).toEqual({ check: 'compared', faults: 0 });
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

// A stage counts the run's latest input replay, so one that broke off must not look like a run that only watched.
it('tells an input replay that did not finish from a playtest without input', async () => {
  const play = (script: GamePlaytestStep[]) => playtestGame({ profile: profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]),
    projectDir, artifactDir, request: { durationMs: 200, script }, resolveTool: () => process.execPath,
    captureWeb: async () => ({ status: 'failed', message: 'Game capture timed out' }) });
  expect(await play([{ key: 'Space', press: true }])).toMatchObject({ status: 'failed', playtest: { completed: false, inputReplayed: false } });
  expect((await play([{ capture: 'title' }])).playtest).not.toHaveProperty('inputReplayed');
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
  const argv = godotMovieArgs(['godot', '--path', '.'], '/artifacts/movie/frame.avi', 2000);
  expect(argv).toEqual(expect.arrayContaining(['--write-movie', '/artifacts/movie/frame.avi', '--fixed-fps', '30', '--quit-after', '60']));
  expect(argv).not.toContain('--headless');
  expect(() => godotMovieArgs(['godot', '--headless'], '/frame.png', 100)).toThrow(/headless/i);
});

// 堕天, 2026-12-29: a game drawn for 1920x1080 was asked for at that size and always came back at 1280x720.
it('opens a Godot game at the size the request names and says so', async () => {
  const size = (argv: string[]) => argv[argv.indexOf('--resolution') + 1];
  // In a window of another shape a portrait game was recorded without its sides.
  expect(godotMovieArgs(['godot'], '/frame.avi', 100)).not.toContain('--resolution');
  expect(size(godotMovieArgs(['godot'], '/frame.avi', 100, { width: 1920, height: 1080 }))).toBe('1920x1080');
  const script = path.join(root, 'fixture.cts');
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  await writeFile(script, `const fs=require('node:fs'); fs.writeFileSync(process.argv[process.argv.indexOf('--write-movie')+1], Buffer.from('${movie(1)}','base64'));
const settings=fs.readFileSync('project.godot','utf8'); if(!settings.includes('window_width_override=1920')) console.log('SCRIPT ERROR: wrong size');`);
  const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir,
    request: { durationMs: 100, viewport: { width: 1920, height: 1080 } }, resolveTool: () => process.execPath });
  expect(size(result.steps[0]!.argv)).toBe('1920x1080');
  expect(result.playtest.viewport).toEqual({ width: 1920, height: 1080 });
  expect(result.playtest.pageErrors).toEqual([]);
  expect(await readFile(path.join(projectDir, 'project.godot'), 'utf8')).toBe('config_version=5\n');
});

it('samples Godot frames and treats SCRIPT ERROR on stdout as failure even after exit 0', async () => {
  const script = path.join(projectDir, 'fixture.cts');
  await writeFile(script, `const fs=require('node:fs'); fs.writeFileSync(process.argv[process.argv.indexOf('--write-movie')+1], Buffer.from('${movie(1)}','base64'));process.stdout.write('x'.repeat(1024 * 1024 + 1024) + '\\n');console.log('\\x1b[31mSCRIPT ERROR: fixture\\x1b[0m');`);
  const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(result).toMatchObject({ status: 'failed', playtest: { frames: [{ width: 1 }], fps: null, pageErrors: [expect.stringContaining('SCRIPT ERROR')] } });
  // The movie folder is gone; Godot's own folders stay for the next run.
  expect((await readdir(artifactDir)).every(file => file.includes('.') || file === GODOT_HOME_DIRNAME || file === GODOT_SAVES_DIRNAME)).toBe(true);
});

it('names the script and line of a Godot error', () => {
  const errors = createGodotErrorCollector();
  errors.append('SCRIPT ERROR: Parse Error: Expected end of file.\n          at: GDScript::reload (res://checks/player.gd:20)\nERROR: Failed to load script "res://a.gd".\n   at: load (modules/gdscript/gdscript.cpp:3041)\n   at: _ready (res://late.gd:3)\n');
  expect(errors.finish()).toEqual(['SCRIPT ERROR: Parse Error: Expected end of file. (res://checks/player.gd:20)', 'ERROR: Failed to load script "res://a.gd".']);
});

it('returns Godot SCRIPT ERROR diagnostics even when it exits before producing any frames', async () => {
  const script = path.join(projectDir, 'no-frames.cts');
  await writeFile(script, "console.error('SCRIPT ERROR: no scene');");
  const result = await playtestGame({ profile: profile(['node', script], 'godot'),
    projectDir, artifactDir, request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(await readFile(path.join(artifactDir, result.steps[0]!.logRef + '.log'), 'utf8')).toContain('SCRIPT ERROR: no scene');
  expect(result).toMatchObject({ status: 'failed', playtest: { frames: [], completed: false, pageErrors: ['SCRIPT ERROR: no scene'] } });
});

// 2027-01-02: on a busy computer Godot did not start, and the agent was sent to the autoloads of a healthy game.
it('says that the game was not judged when Godot itself did not start', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  const script = path.join(root, 'no-start.cts');
  const told = async (body: string) => {
    await writeFile(script, body);
    const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir, request: { fast: true, durationMs: 1000 }, resolveTool: () => process.execPath });
    expect(result.status).toBe('failed');
    return result.steps[0]!.message;
  };
  // What Godot's console program prints when Windows refuses to start the engine.
  const refused = await told("console.log('CreateProcess failed, error 1455'); process.exitCode = 255;");
  expect(refused).toMatch(/^Godot itself did not start \(exit code 255: CreateProcess failed, error 1455\)\. The game was not judged/);
  expect(refused).not.toMatch(/autoload/);
  expect(await told('process.exitCode = 1;')).toMatch(/did not start \(exit code 1, and it printed nothing\)/);
  // Here it did start, so the fault may well lie in the game.
  const started = /round never started\. Check the log and the project autoloads/;
  expect(await told("console.log('Godot Engine v4.7.1.stable.official - https://godotengine.org');")).toMatch(started);
  // A game can switch that line off. The file of the round tells as much.
  expect(await told(`const fs = require('node:fs'), folder = fs.readdirSync('addons').find(name => fs.existsSync('addons/' + name + '/input.json'));
    fs.writeFileSync('addons/' + folder + '/input.round.json', JSON.stringify({ frame: 0, done: false, shots: [], states: [] }));`)).toMatch(started);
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
    const schedule = fs.readdirSync('addons').map(name => 'addons/' + name + '/input.json').find(file => fs.existsSync(file));
    assert(schedule);
    assert(JSON.parse(fs.readFileSync(schedule)).events.length > 1);
    fs.writeFileSync(process.argv[process.argv.indexOf('--write-movie')+1], Buffer.from('${movie(30)}','base64'));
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
  expect((await readdir(artifactDir)).every(file => file.includes('.') || file === GODOT_HOME_DIRNAME || file === GODOT_SAVES_DIRNAME)).toBe(true);
});

// C20 (2026-11-21): Godot wrote its user folder in the profile, outside Codex's sandbox, so
// every Godot playtest asked the user for approval.
it.runIf(process.platform === 'win32' || process.platform === 'linux')("records Godot with its own folders in the game's verification data", async () => {
  const script = path.join(projectDir, 'env.cts');
  await writeFile(script, `const fs=require('node:fs'); fs.writeFileSync(process.argv[process.argv.indexOf('--write-movie')+1], Buffer.from('${movie(1)}','base64'));
    console.log('ENV=' + JSON.stringify(Object.fromEntries(['APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'XDG_CACHE_HOME'].map(name => [name, process.env[name] ?? null]))));`);
  const result = await playtestGame({ profile: profile(['node', script], 'godot'), projectDir, artifactDir,
    request: { durationMs: 100 }, resolveTool: () => process.execPath });
  expect(result.status).toBe('passed');
  const line = (await readFile(path.join(artifactDir, result.steps[0]!.logRef + '.log'), 'utf8')).split(/\r?\n/).find(entry => entry.startsWith('ENV='))!;
  const home = path.join(artifactDir, GODOT_HOME_DIRNAME), env = JSON.parse(line.slice(4));
  expect(env).toMatchObject(process.platform === 'win32' ? { LOCALAPPDATA: path.join(home, 'Local') } : { XDG_CACHE_HOME: path.join(home, 'cache') });
  // The game's own saves are this run's alone, still inside the folder the sandbox may write.
  const saves = process.platform === 'win32' ? env.APPDATA : env.XDG_DATA_HOME;
  expect(path.relative(artifactDir, saves)).toMatch(/^[0-9a-f-]{36}[\\/]user$/);
});

// 堕天, 2026-12-29: Enter on the title opened the game the replay before had saved, so the agent
// wrote test-only save paths into the game.
it.runIf(process.env.PIXO_TEST_GODOT)('starts every Godot replay as a new player, and continues the one before on request', { timeout: 120_000 }, async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Saves"\nrun/main_scene="res://main.tscn"\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'main.gd'), `extends Node2D
func _ready() -> void:
\tvar past := FileAccess.get_file_as_string("user://runs.txt") if FileAccess.file_exists("user://runs.txt") else ""
\tprint("PAST=[%s]" % past)
\tvar file := FileAccess.open("user://runs.txt", FileAccess.WRITE)
\tfile.store_string(past + "x")
`);
  const engine = profile(['godot', '--path', '.'], 'godot');
  engine.commands.run!.timeoutMs = 60_000;
  const past = async (request: object) => {
    const result = await playtestGame({ profile: engine, projectDir, artifactDir, request: { durationMs: 200, ...request }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
    expect(result).toMatchObject({ status: 'passed' });
    return /PAST=\[(x*)\]/.exec(await readFile(path.join(artifactDir, result.steps[0]!.logRef + '.log'), 'utf8'))?.[1];
  };
  expect(await past({})).toBe('');
  expect(await past({ keepSaves: true })).toBe('x');
  expect(await past({ keepSaves: true, script: [{ key: 'Enter', press: true }] })).toBe('xx');
  expect(await past({})).toBe('');
  expect((await readdir(artifactDir)).filter(name => name.startsWith(GODOT_SAVES_DIRNAME))).toEqual([GODOT_SAVES_DIRNAME]);
});

// 堕天, 2026-12-29: a replay ended after 30 s, so the agent built a second save system into the game to show one ten-minute trip.
it.runIf(process.env.PIXO_TEST_GODOT)('plays a whole round of a Godot game in seconds, and keeps what was seen when it ends early', { timeout: 180_000 }, async () => {
  await mkdir(path.join(projectDir, 'checks'), { recursive: true });
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/name="Round"\nrun/main_scene="res://main.tscn"\n[display]\nwindow/size/viewport_width=1280\nwindow/size/viewport_height=720\n');
  await writeFile(path.join(projectDir, 'main.tscn'), '[gd_scene load_steps=2 format=3]\n[ext_resource type="Script" path="res://main.gd" id="1"]\n[node name="Main" type="Node2D"]\nscript = ExtResource("1")\n');
  await writeFile(path.join(projectDir, 'main.gd'), `extends Node2D
var x := 0.0
var clicks := 0
var spins := 0
var waves := 0
var physics := 0
func _ready() -> void:
    var timer := Timer.new()
    timer.wait_time = 60.0
    timer.autostart = true
    timer.timeout.connect(func(): waves += 1)
    add_child(timer)
func _physics_process(_delta: float) -> void:
    physics += 1
func _process(delta: float) -> void:
    if Input.is_key_pressed(KEY_D):
        x += 100.0 * delta
    if Input.is_key_pressed(KEY_Q):
        get_tree().quit()
func _input(event: InputEvent) -> void:
    if event is InputEventMouseButton and event.pressed:
        if event.button_index == MOUSE_BUTTON_RIGHT:
            spins += 1
        else:
            clicks += 1
func openpixo_state() -> Dictionary:
    return {"x": x, "clicks": clicks, "spins": spins, "waves": waves, "physics": physics, "enemies": [[1, 2]]}
`);
  const player = (body: string) => writeFile(path.join(projectDir, 'checks', 'player.gd'), `extends RefCounted\nfunc play(state: Dictionary, ms: int) -> Variant:\n${body.replace(/^/gm, '    ')}\n`);
  const engine = profile(['godot', '--path', '.'], 'godot');
  engine.commands.run!.timeoutMs = 60_000;
  const play = async (request: object = {}) => {
    const result = await playtestGame({ profile: engine, projectDir, artifactDir, request: { fast: true, durationMs: 300_000, player: 'checks/player.gd', ...request }, resolveTool: () => process.env.PIXO_TEST_GODOT! });
    return { ...result, last: result.playtest.states?.at(-1), message: result.steps[0]?.message ?? '' };
  };

  await player('if state.enemies.size() != 1:\n    return "blind"\nif ms < 10000:\n    return {"hold": ["D"]}\nif state.clicks < 5:\n    return {"click": [640, 360]}\nif state.spins < 2:\n    return {"click": [640, 360], "button": "right"}\nreturn {}');
  const round = await play({ script: [{ capture: 'start' }, { wait: 500 }, { click: [20, 20] }], assertions: [{ step: 'start', path: 'clicks', op: 'eq', value: 0 }] });
  expect(round.message).toBe('');
  expect(round).toMatchObject({ status: 'passed', playtest: { completed: true, inputReplayed: true, fast: true, player: 'checks/player.gd', durationMs: 300_000, fps: null } });
  expect(round.last).toMatchObject({ atMs: 300_000, state: { clicks: 5, spins: 2, waves: 4 } });
  expect(round.last!.state.x).toBeGreaterThan(900);
  expect(round.last!.state.x).toBeLessThan(1000);
  // Physics keeps its own steps: sixty a second of game time.
  expect(round.last!.state.physics).toBeGreaterThan(17_500);
  expect(round.playtest.frames[0]).toMatchObject({ label: 'start', width: 1280, height: 720 });
  expect(round.playtest.frames.at(-1)!.atMs).toBeGreaterThan(299_000);
  expect(round.steps[0]!.durationMs).toBeLessThan(60_000);

  // The player films the moment it picks; asking again under the same name does nothing.
  await player('var wish := {"hold": ["D"]}\nif state.x > 1000.0:\n    wish["burst"] = "far"\n    wish["seconds"] = 2\nif state.x > 2000.0:\n    wish["burst"] = "farther"\n    wish["around"] = [640, 360]\nreturn wish');
  const watched = await play({ durationMs: 60_000, script: [{ burst: 'start' }, { click: [20, 20] }] });
  expect(watched.message).toBe('');
  expect(watched.playtest.bursts).toMatchObject([{ name: 'start', atMs: expect.any(Number), pictures: 12 }, { name: 'far', durationMs: 2000, pictures: 12 }, { name: 'farther', pictures: 12 }]);
  expect(watched.playtest.bursts![1]!.atMs).toBeGreaterThan(10_000);
  expect(watched.playtest.bursts![1]!.atMs).toBeLessThan(12_000);
  expect(watched.playtest.frames.some(frame => frame.label?.includes('#'))).toBe(false);
  expect((await registerGameVerifyResult(artifactDir, watched, 'agent')).playtest).toEqual(watched.playtest);
  await player('return {"burst": "far", "zoom": 50}');
  expect((await play()).message).toMatch(/checks\/player\.gd stopped at 0:00: zoom of a burst goes from 1/);

  await player('return {"done": true} if ms > 60000 else {"hold": ["D"]}');
  expect(await play()).toMatchObject({ status: 'passed', playtest: { completed: true, durationMs: 60_100 } });

  await player('return {"hold": ["Q"]} if ms >= 20000 else {}');
  const closed = await play();
  expect(closed.message).toMatch(/closed itself at 0:20\. The pictures and states up to there/);
  expect(closed.playtest.frames.length).toBeGreaterThan(0);

  await player('return {"click": [9999, 10]}');
  expect((await play()).message).toMatch(/checks\/player\.gd stopped at 0:00: it pointed at \[9999, 10\], outside the 1280x720 window/);
  await player('return {"hold": ["Jump"]}');
  expect((await play()).message).toMatch(/asked for the key Jump/);

  // The script's last pictures come before the player's first deed, each under its own name, and a key the script left down is let go.
  await player('return {"click": [640, 360]} if state.clicks < 3 else {}');
  const handed = await play({ durationMs: 20_000, script: [{ key: 'D', down: true }, { wait: 500 }, { capture: 'first' }, { capture: 'second' }],
    assertions: [{ step: 'second', path: 'clicks', op: 'eq', value: 0 }] });
  expect(handed.message).toBe('');
  expect(handed.playtest.frames.flatMap(frame => frame.label ?? [])).toEqual(['first', 'second']);
  expect(handed.last!.state).toMatchObject({ clicks: 3 });
  expect(handed.last!.state.x).toBeLessThan(80);

  // 堕天, 2026-12-29: every return to the town took three quarters of a second, and no replay said so.
  expect(handed.playtest.freezes).toEqual([]);
  await player('if ms == 5000 or ms == 12000:\n    Engine.get_main_loop().process_frame.connect(func(): OS.delay_msec(ms / 16), CONNECT_ONE_SHOT)\nreturn {}');
  const slow = await play({ durationMs: 20_000 });
  expect(slow.playtest.freezes?.map(({ atMs }) => Math.round(atMs / 1000))).toEqual([5, 12]);
  expect(slow.playtest.freezes![1]!.ms).toBeGreaterThanOrEqual(740);
  expect(slow.status).toBe('passed');
  expect((await registerGameVerifyResult(artifactDir, slow, 'agent')).playtest!.freezes).toEqual(slow.playtest.freezes);

  // A round nobody plays: what happens to a player who does nothing.
  const idle = await play({ player: undefined });
  expect(idle).toMatchObject({ status: 'passed', last: { state: { x: 0, clicks: 0, waves: 4 } } });
  expect(idle.playtest.inputReplayed).toBeUndefined();
});

it('takes a player in the language of the engine', async () => {
  const request = (player: string) => ({ fast: true, player });
  await expect(playtestGame({ profile: profile(['godot'], 'godot'), projectDir, artifactDir, request: request('checks/player.js'), resolveTool: () => process.execPath })).rejects.toThrow(/\.gd file for a Godot game/);
  await expect(playtestGame({ profile: profile(['node', '-e', '']), projectDir, artifactDir, request: request('checks/player.gd'),
    resolveTool: () => process.execPath, captureWeb: async () => captured() })).rejects.toThrow(/\.js or \.ts file for a web game/);
});

it('says that a web game has no saves to keep', async () => {
  await expect(playtestGame({ profile: profile(['node', '-e', '']), projectDir, artifactDir, request: { durationMs: 100, keepSaves: true },
    resolveTool: () => process.execPath, captureWeb: async () => captured() })).rejects.toThrow(/fresh browser/);
});

it('says how a Godot game goes on as the same player, before anything starts', async () => {
  const resolveTool = vi.fn(() => process.execPath);
  await expect(playtestGame({ profile: profile(['godot', '--path', '.'], 'godot'), projectDir, artifactDir, request: { durationMs: 1000, script: [{ wait: 100 }, { reload: true }] }, resolveTool })).rejects.toThrow(/^A Godot game is not opened again within one replay: .*--keep-saves/);
  expect(resolveTool).not.toHaveBeenCalled();
  expect(await readdir(artifactDir)).toEqual([]);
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
const fastRun = async (captureWeb: () => Promise<GameWebCaptureResult>, request: object = {}, cwd = '.') => {
  await mkdir(path.join(projectDir, cwd, 'checks'), { recursive: true });
  await writeFile(path.join(projectDir, cwd, 'checks/player.js'), 'export default () => ({})');
  const game = profile(['node', '-e', "console.log('http://localhost:5199/');setInterval(()=>{},1000)"]);
  game.commands.run!.cwd = cwd;
  return playtestGame({ profile: game, projectDir, artifactDir,
    request: { fast: true, durationMs: 480_000, player: 'checks/player.js', ...request }, resolveTool: () => process.execPath, captureWeb });
};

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

it('keeps the moments in which the game stood still, also without the fast clock', async () => {
  const freezes = [{ atMs: 192_000, ms: 780 }];
  const result = await fastRun(async () => fastCapture({ freezes }));
  // Something to look at, not a broken game.
  expect(result).toMatchObject({ status: 'passed', playtest: { freezes } });
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, freezes: [{ atMs: 1 }] } })).rejects.toThrow(/Invalid playtest report/);
  expect((await fastRun(async () => fastCapture())).playtest).not.toHaveProperty('freezes');
});

it('keeps what a player found again after the game was closed, also without the fast clock', async () => {
  const reloads = [{ atMs: 60_000, tookMs: 900, still: 1, fields: [{ name: 'coins', opened: 0, before: 5, after: 5 }, { name: 'wave', before: 3 }] }];
  const result = await fastRun(async () => fastCapture({ reloads }), { script: [{ reload: true }] });
  expect(result).toMatchObject({ status: 'passed', playtest: { reloads } });
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  await expect(registerGameVerifyResult(artifactDir, { ...result, playtest: { ...result.playtest, reloads: [{ atMs: 1 }] as never } })).rejects.toThrow(/Invalid playtest report/);
  // A report of 1.1.4 has none.
  expect((await fastRun(async () => fastCapture())).playtest).not.toHaveProperty('reloads');

  const problem = 'The game did not come back after the reload at 0.1 s. It had not finished loading after 25 s.', capture = captured();
  if (capture.status === 'passed') Object.assign(capture.playtest!, { completed: false, fps: null, problem });
  const lost = await fastRun(async () => capture, { fast: false, player: undefined, durationMs: 1000, script: [{ reload: true }] });
  expect(lost).toMatchObject({ status: 'failed', steps: [{ message: expect.stringContaining(problem) }], playtest: { completed: false, frames: [{ label: 'jump' }] } });
});

it('says how far a fast round came when the real time ran out, and keeps what it saw', async () => {
  const result = await fastRun(async () => fastCapture({ completed: false, durationMs: 190_000, played: false }));
  expect(result.status).toBe('failed');
  expect(result.steps[0]!.message).toMatch(/reached 3:10 of 8:00 game time/);
  expect(result.playtest.states).toHaveLength(2);
  expect(result.playtest).not.toHaveProperty('inputReplayed');
});

it('says what stopped a fast round, and keeps its pictures and states', async () => {
  const problem = 'The player checks/player.js stopped at 190.0 s: boss is undefined.';
  const result = await fastRun(async () => fastCapture({ completed: false, durationMs: 190_000, problem }));
  expect(result).toMatchObject({ status: 'failed', steps: [{ status: 'failed', message: expect.stringContaining(problem) }],
    playtest: { completed: false, durationMs: 190_000, frames: [{ label: 'final' }], states: [{ state: { hp: 60 } }, { state: { hp: 55 } }] } });
  expect(result.steps[0]!.message).toMatch(/pictures and states up to there/);
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
});

// 2026-12-23: the last replays of a game asked for eleven pictures and got seven. The ending, the new game and
// the final frame were missing without a word, so the agent replayed the whole round three more times.
it('names the pictures a report had no room for', async () => {
  const script = [{ capture: 'title' }, { capture: 'end' }, { capture: 'fresh' }];
  const result = await fastRun(async () => fastCapture(), { script });
  expect(result).toMatchObject({ status: 'passed', steps: [{ status: 'passed', message: expect.stringMatching(/no room.*title, end, fresh/i) }] });
  const all = await fastRun(async () => fastCapture({ frames: ['title', 'end', 'fresh', 'final'].map(label => ({ imageBase64: png, width: 1, height: 1, atMs: 5, label })) }), { script });
  expect(all.steps[0]).not.toHaveProperty('message');
});

// 堕天, 2026-12-29: eight faults of a fight that every still and every counted win had passed.
it('puts the pictures of a burst on a sheet of their own and keeps it through registration', async () => {
  const still = (label: string, atMs: number) => ({ imageBase64: png, width: 1, height: 1, atMs, label });
  const film = (name: string) => Array.from({ length: 12 }, (_, index) => still(`${name}#${index + 1}`, 1000 + index * 100));
  const result = await fastRun(async () => fastCapture({ frames: [...film('swing'), ...film('crowd'), still('final', 480_000)], bursts: [{ burst: 'crowd', zoom: 3 }] }), { script: [{ burst: 'swing' }] });
  expect(result).toMatchObject({ status: 'passed', playtest: { frames: [{ label: 'final' }], bursts: [
    { name: 'swing', atMs: 1000, durationMs: 1100, pictures: 12, image: { width: 1560 } }, { name: 'crowd', pictures: 12 }] } });
  expect(result.steps[0]).not.toHaveProperty('message');
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).playtest).toEqual(result.playtest);
  const lost = await fastRun(async () => fastCapture(), { script: [{ burst: 'swing' }] });
  expect(lost.steps[0]!.message).toMatch(/no room.*swing/i);
});

// The dev server of a game in a subfolder serves that folder, while --player names a file in the project.
it('hands the page its player from a game in a subfolder', async () => {
  for (const player of ['web/checks/player.js', 'checks/player.js']) {
    const captureWeb = vi.fn(async (_input: unknown) => fastCapture());
    const result = await fastRun(captureWeb as never, { player }, 'web');
    expect(captureWeb.mock.calls[0]![0]).toMatchObject({ playtest: { player: 'checks/player.js' } });
    expect(result).toMatchObject({ status: 'passed', playtest: { player } });
  }
});

it('names a player file that is not there before it starts the game', async () => {
  const captureWeb = vi.fn(async () => fastCapture());
  await expect(fastRun(captureWeb, { player: 'checks/plaier.js' })).rejects.toThrow(/checks\/plaier\.js/);
  expect(captureWeb).not.toHaveBeenCalled();
  expect(await readdir(artifactDir)).toEqual([]);
});

it('refuses fast claims without the fast clock, invented states and a fast run of another engine', async () => {
  const result = await fastRun(async () => fastCapture());
  const { fast: _fast, ...slow } = result.playtest;
  expect(() => normalizeGamePlaytestReport(slow, result.screenshots)).toThrow();
  for (const states of [[{ atMs: 5, state: {} }, { atMs: 4, state: {} }], [{ atMs: 4_000_000, state: {} }], [{ atMs: 1 }], Array.from({ length: 41 }, () => ({ atMs: 1, state: {} }))]) {
    expect(() => normalizeGamePlaytestReport({ ...result.playtest, states: states as never }, result.screenshots)).toThrow();
  }
  expect(() => normalizeGamePlaytestReport({ ...result.playtest, player: '../outside.js' }, result.screenshots)).toThrow();
});
