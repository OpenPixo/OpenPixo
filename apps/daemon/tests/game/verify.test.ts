import { PRODUCT_CLI_NAME } from '@openpixo/contracts';
import { watch } from 'node:fs';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express, { type Response } from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EngineProfile, GameVerifyResult } from '@openpixo/contracts';
import { gameToolResolver, verifyGame, VERIFY_LOG_LIMIT } from '../../src/game/verify.js';
import { GODOT_HOME_DIRNAME } from '../../src/game/godot-home.js';
import { godotNeedsImport } from '../../src/game/godot-import.js';
import { onlyLatestPicture, firstScreenReview, firstScreenReviewStatus, gameScreenStates, stageReplayPassed, firstScreenReviewed, gameVerifyArtifact, gameVerifyArtifactDir, registerGameVerifyResult, withLatestPicture } from '../../src/game/verify-store.js';
import { pruneGameVerifyArtifacts, saveGameFrame } from '../../src/game/frame-store.js';
import { playtestGame } from '../../src/game/playtest.js';
import { writeFontCache } from '../../src/game/font-cache.js';
import { registerGameVerifyRoutes, type RegisterGameVerifyRoutesDeps } from '../../src/routes/game-verify.js';
import { registerGamePlaytestRoutes } from '../../src/game/playtest-routes.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { gameAgentReport } from '../../src/game/agent-report.js';
import { withPlayerNotes } from '../../src/game/cli-report.js';
import { firstScreenLine, runGameCli } from '../../src/game/verify-cli.js';
import { requireLocalDaemonRequest } from '../../src/http/local-daemon-request.js';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { godotMovieBytes } from './fixtures/godot-movie.js';

vi.mock('../../src/game/font-cache.js', () => ({ writeFontCache: vi.fn(async () => undefined) }));

let root: string, projectDir: string, artifactDir: string;
// A PNG a real decoder accepts: frames are re-encoded, not stored byte for byte.
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC';
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-verify-'));
  projectDir = path.join(root, 'game'); artifactDir = path.join(root, 'data', 'artifacts');
  const bin = path.join(root, 'bin');
  await Promise.all([mkdir(projectDir), mkdir(artifactDir, { recursive: true }), mkdir(bin)]);
  const script = path.join(bin, 'fake.cts');
  await writeFile(script, `
    const fs = require('node:fs'); const cp = require('node:child_process'); const path = require('node:path');
    const mode = process.argv[2];
    if (mode === 'fail') { console.error('broken'); process.exitCode = 1; }
    else if (mode === 'timeout') {
      const child = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
      fs.writeFileSync(process.env.PIXO_VERIFY_TEST_PID, String(child.pid)); setInterval(() => {}, 1000);
    } else if (mode === 'server') { console.log('  Local: http://localhost:5199/'); setInterval(() => {}, 1000); }
    else if (mode === 'godot') {
      const movie = process.argv.indexOf('--write-movie');
      if (movie < 0) process.exit(3);
      const file = process.argv[movie + 1];
      fs.writeFileSync(file, Buffer.from('${godotMovieBytes([Buffer.from('not the last picture'), Buffer.from(png, 'base64')]).toString('base64')}', 'base64'));
      // Captured from a game stopped while its music played (龙骨城, 2026-12-28).
      console.error('ERROR: 4 resources still in use at exit (run with --verbose for details).');
    } else if (mode === 'envdump') {
      const names = ['APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME'];
      console.log('ENV=' + JSON.stringify(Object.fromEntries(names.map(name => [name, process.env[name] ?? null]))));
    } else if (mode === 'godotnet') {
      // Captured from Godot 4.7.1 .NET on a machine without the .NET SDK (owner run, 2026-11-16).
      console.log('Godot Engine v4.7.1.stable.mono.official.a13da4feb - https://godotengine.org');
      console.error("ERROR: .NET Sdk not found. The required version is '9.0.7'.");
      console.error('   at: void GodotTools.GodotSharpEditor._EnablePlugin() (/root/godot/modules/mono/editor/GodotTools/GodotTools/GodotSharpEditor.cs:484)');
      if (process.env.PIXO_VERIFY_TEST_GAME_ERROR) console.error('SCRIPT ERROR: Parse Error: Identifier "speed" not declared in the current scope.');
    } else if (mode === 'godotscripts') {
      // Captured from Godot 4.7.1 (r3d camp-day, 2026-12-30): the import says nothing, and opening the script says it all.
      if (!process.argv.includes('--script')) process.exit(0);
      if (process.env.PIXO_VERIFY_TEST_GAME_ERROR) {
        console.error('SCRIPT ERROR: Parse Error: The variable type is being inferred from a Variant value, so it will be typed as Variant. (Warning treated as error.)');
        console.error('   at: GDScript::reload (res://game/game.gd:583)');
        console.error('PIXO_UNREADABLE_SCRIPT res://game/game.gd');
      } else console.error('ERROR: 1 resources still in use at exit (run with --verbose for details).');
    } else if (mode === 'godotfont') {
      // Captured from Godot 4.7.1 inside the Codex sandbox (龙骨城, 2026-12-28): the theme names a font that is imported a moment later.
      console.error('ERROR: Failed to read the root certificate store.');
      if (!fs.existsSync('imported')) console.error('ERROR: No loader found for resource: res://ui/fonts/Heavy.otf (expected type: FontFile)');
      if (!process.env.PIXO_VERIFY_TEST_GAME_ERROR) fs.writeFileSync('imported', '');
    } else if (mode === 'godotexport') {
      // Captured from Godot 4.7.1 (堕天, 2026-12-29): no export templates, and only the release one. The editor speaks the user's language.
      const templates = path.join(process.env.PIXO_VERIFY_TEST_TEMPLATES, '4.7.1.stable.mono');
      const has = kind => fs.existsSync(path.join(templates, 'windows_' + kind + '_x86_64.exe'));
      const debug = process.argv.includes('--export-debug');
      console.log('Godot Engine v4.7.1.stable.mono.official.a13da4feb - https://godotengine.org');
      console.log('noise '.repeat(${Math.ceil(VERIFY_LOG_LIMIT / 6)}));
      const lines = process.env.PIXO_VERIFY_TEST_GAME_ERROR ? [process.env.PIXO_VERIFY_TEST_GAME_ERROR] : [];
      if (!has('debug') && !has('release')) for (const kind of ['debug', 'release']) lines.push('在预期路径处未找到导出模板：', templates.replaceAll(path.sep, '/') + '/windows_' + kind + '_x86_64.exe');
      if (lines.length) console.error(['ERROR: Cannot export project with preset "Windows Desktop" due to configuration errors:', ...lines, '', '   at: _fs_changed (editor/editor_node.cpp:1401)'].join('\\n'));
      else if (debug && !has('debug')) console.error("ERROR: Failed to open ''.\\n   at: copy (core/io/dir_access.cpp:426)\\nERROR: 准备模板: 复制导出模板失败。");
      else { console.log('exported with ' + (debug ? 'debug' : 'release')); process.exit(0); }
      console.error('ERROR: Project export for preset "Windows Desktop" failed.\\n   at: _fs_changed (editor/editor_node.cpp:1417)');
      process.exitCode = 1;
    } else { process.stdout.write('x'.repeat(${VERIFY_LOG_LIMIT + 1024})); }
  `);
  for (const mode of ['ok', 'fail', 'timeout', 'server', 'godot', 'godotnet', 'godotscripts', 'godotfont', 'godotexport', 'envdump']) {
    const file = path.join(bin, `${mode}${process.platform === 'win32' ? '.cmd' : ''}`);
    await writeFile(file, process.platform === 'win32'
      ? `@echo off\r\n"${process.execPath}" "${script}" ${mode} %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" ${mode} "$@"\n`, { mode: 0o755 });
  }
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH ?? ''}`);
  vi.stubEnv('PIXO_VERIFY_TEST_PID', path.join(root, 'child.pid'));
});
afterEach(async () => { process.exitCode = undefined; vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); toolTokenRegistry.clear(); await rm(root, { recursive: true, force: true }); });

function profile(commands: EngineProfile['commands'], engine: EngineProfile['engine'] = 'web-generic'): EngineProfile {
  return { detectorVersion: 1, engine, confidence: 'certain', evidence: [], languages: [], assetRoots: [], importMetadata: 'none', commands, tools: [], detectedAt: 0 };
}
const command = (tool: string, timeoutMs = 5000) => ({ argv: [tool], cwd: '.', timeoutMs });
const run = (p: EngineProfile, request = {}) => verifyGame({ profile: p, projectDir, artifactDir, request, resolveTool: gameToolResolver() });

it('executes check then build by default, bounds logs, and skips absent requested commands', async () => {
  const result = await run(profile({ check: command('ok'), build: command('ok') }));
  expect(result.status).toBe('passed');
  expect(result.steps.map(step => [step.name, step.exitCode])).toEqual([['check', 0], ['build', 0]]);
  expect((await readFile(path.join(artifactDir, `${result.steps[0]!.logRef}.log`))).length).toBe(VERIFY_LOG_LIMIT);
  const skipped = await run(profile({ build: command('ok') }), { steps: ['check', 'build'] });
  expect(skipped.status).toBe('passed'); expect(skipped.steps[0]?.status).toBe('skipped');
  expect((await run(profile({}), { steps: ['check'] })).status).toBe('unavailable');
  expect(await readdir(projectDir)).toEqual([]);
});

it('counts a passed Godot check as the import a run needs, until a file changes', async () => {
  const check = () => run(profile({ check: command('ok') }, 'godot'), { steps: ['check'] });
  await mkdir(path.join(projectDir, '.godot'));
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  expect(await godotNeedsImport(projectDir)).toBe(true);
  await run(profile({ check: command('fail') }, 'godot'), { steps: ['check'] });
  expect(await godotNeedsImport(projectDir)).toBe(true);
  await check();
  // What the import writes, and a folder that Godot is told to leave out.
  await writeFile(path.join(projectDir, 'hero.png.import'), '');
  await mkdir(path.join(projectDir, 'notes'));
  await writeFile(path.join(projectDir, 'notes', '.gdignore'), '');
  await writeFile(path.join(projectDir, 'notes', 'idea.png'), '');
  expect(await godotNeedsImport(projectDir)).toBe(false);
  await mkdir(path.join(projectDir, 'art'));
  await writeFile(path.join(projectDir, 'art', 'hero.png'), '');
  expect(await godotNeedsImport(projectDir)).toBe(true);
  // An uncut sheet was left out of the game. Without those settings the game shows it again.
  await writeFile(path.join(projectDir, 'art', 'hero.png.import'), '[remap]\n\nimporter="skip"\n');
  await check();
  expect(await godotNeedsImport(projectDir)).toBe(false);
  await rm(path.join(projectDir, 'art', 'hero.png.import'));
  expect(await godotNeedsImport(projectDir)).toBe(true);
});

it("does not fail a GDScript project on the .NET build's missing-SDK message", async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[application]\nconfig/features=PackedStringArray("4.7", "Forward Plus")\n');
  const passed = await run(profile({ check: command('godotnet') }, 'godot'), { steps: ['check'] });
  expect(passed).toMatchObject({ status: 'passed', steps: [{ name: 'check', exitCode: 0, status: 'passed' }] });
  // A real error in the same log still fails the check.
  vi.stubEnv('PIXO_VERIFY_TEST_GAME_ERROR', '1');
  const broken = await run(profile({ check: command('godotnet') }, 'godot'), { steps: ['check'] });
  expect(broken).toMatchObject({ status: 'failed', steps: [{ status: 'failed', message: expect.stringContaining('Identifier "speed" not declared') }] });
  vi.stubEnv('PIXO_VERIFY_TEST_GAME_ERROR', '');
  // A C# project needs the SDK, so there the message is the game's error.
  await writeFile(path.join(projectDir, 'Game.csproj'), '<Project Sdk="Godot.NET.Sdk/4.7.1" />');
  const csharp = await run(profile({ check: command('godotnet') }, 'godot'), { steps: ['check'] });
  expect(csharp).toMatchObject({ status: 'failed', steps: [{ status: 'failed' }] });
});

it('opens every script of a Godot game, because its import passes with one that cannot be read', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  const check = { ...command('godotscripts'), argv: ['godotscripts', '--headless', '--path', '.', '--import', '--quit'] };
  // What Godot says on its way out is no fault of the game.
  expect(await run(profile({ check }, 'godot'), { steps: ['check'] })).toMatchObject({ status: 'passed' });
  vi.stubEnv('PIXO_VERIFY_TEST_GAME_ERROR', '1');
  const broken = await run(profile({ check }, 'godot'), { steps: ['check'] });
  expect(broken).toMatchObject({ status: 'failed', steps: [{ status: 'failed', exitCode: 0 }] });
  expect(broken.steps[0]!.message).toMatch(/cannot read res:\/\/game\/game\.gd[\s\S]*\(res:\/\/game\/game\.gd:583\)/u);
});

/** A Godot game with a Windows export, and the templates its user installed. */
async function exportingGodot(...installed: string[]) {
  const templates = path.join(root, 'profile', 'Godot', 'export_templates');
  await mkdir(path.join(templates, '4.7.1.stable.mono'), { recursive: true });
  for (const name of installed) await writeFile(path.join(templates, '4.7.1.stable.mono', name), 'template');
  vi.stubEnv('PIXO_VERIFY_TEST_TEMPLATES', templates);
  vi.stubEnv('APPDATA', path.join(root, 'profile'));
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  await writeFile(path.join(projectDir, 'export_presets.cfg'), '[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nexport_path="build/game.exe"\n');
  const build = { ...command('godotexport'), argv: ['godotexport', '--headless', '--path', '.', '--export-debug', 'Windows Desktop'] };
  return (steps?: ('check' | 'build')[]) => run(profile({ check: command('ok'), build }, 'godot'), steps ? { steps } : {});
}

// A fresh Godot has no export templates. The check called every such game broken, and its message left out Godot's reason (堕天, 2026-12-29).
it.runIf(process.platform === 'win32')('does not fail a Godot game because its user has no export templates', async () => {
  const verify = await exportingGodot();
  const result = await verify();
  expect(result.status).toBe('passed');
  expect(result.steps[1]).toMatchObject({ name: 'build', status: 'skipped', reasonCode: 'EXPORT_TEMPLATES_MISSING', message: expect.stringContaining('4.7.1.stable.mono') });
  // Kept for the panel and for the agent.
  expect((await registerGameVerifyResult(artifactDir, result)).steps[1]).toMatchObject({ status: 'skipped', reasonCode: 'EXPORT_TEMPLATES_MISSING' });
  // Asked for the export alone, nothing was checked.
  expect((await verify(['build'])).status).toBe('unavailable');

  // Anything else wrong with the export is still a failure, and says what.
  vi.stubEnv('PIXO_VERIFY_TEST_GAME_ERROR', 'Invalid file version: abc');
  const broken = await verify();
  expect(broken.status).toBe('failed');
  expect(broken.steps[1]).toMatchObject({ status: 'failed', message: expect.stringContaining('Invalid file version: abc') });
  expect(broken.steps[1]!.reasonCode).toBeUndefined();
});

it.runIf(process.platform === 'win32')('exports a Godot game with the only template its user has', async () => {
  const release = await (await exportingGodot('windows_release_x86_64.exe'))();
  expect(release.status).toBe('passed');
  expect(release.steps[1]).toMatchObject({ status: 'passed', argv: expect.arrayContaining(['--export-release', 'Windows Desktop']) });
  const both = await (await exportingGodot('windows_debug_x86_64.exe'))();
  expect(both.steps[1]).toMatchObject({ status: 'passed', argv: expect.arrayContaining(['--export-debug']) });
});

it('imports once more when Godot read the theme before its font, and ignores a closed certificate store', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  const check = () => run(profile({ check: command('godotfont') }, 'godot'), { steps: ['check'] });
  expect(await check()).toMatchObject({ status: 'passed', steps: [{ exitCode: 0, status: 'passed' }] });
  // A font that is still missing after the second import is the game's error.
  await rm(path.join(projectDir, 'imported'));
  vi.stubEnv('PIXO_VERIFY_TEST_GAME_ERROR', '1');
  const missing = await check();
  expect(missing).toMatchObject({ status: 'failed', steps: [{ status: 'failed', message: expect.stringContaining('No loader found for resource: res://ui/fonts/Heavy.otf') }] });
  expect(missing.steps[0]!.message).not.toContain('certificate');
});

it('stops at exit 1 and preflights all missing tools without executing anything', async () => {
  const failed = await run(profile({ check: command('fail'), build: command('ok') }));
  expect(failed).toMatchObject({ status: 'failed', steps: [{ name: 'check', exitCode: 1, timedOut: false }] });
  const missing = await run(profile({ check: command('ok'), build: command('not-an-installed-game-tool') }));
  expect(missing).toMatchObject({ status: 'unavailable', steps: [], missingTools: ['not-an-installed-game-tool'] });
});

it('times out and kills the command and its descendant process', async () => {
  // Real process tree cleanup is the boundary; drive its deadline only once the child exists.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let watcher: ReturnType<typeof watch>;
  const childReady = new Promise<void>((resolve, reject) => {
    watcher = watch(root, async (_event, name) => {
      if (String(name) !== 'child.pid') return;
      try { if (Number(await readFile(path.join(root, 'child.pid'), 'utf8')) > 0) resolve(); } catch { /* await the completed write */ }
    });
    watcher.on('error', reject);
  });
  const pending = run(profile({ check: command('timeout', 1000), build: command('ok') }));
  try {
    await childReady;
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    const result = await pending;
    expect(result).toMatchObject({ status: 'failed', steps: [{ name: 'check', timedOut: true }] });
    const pid = Number(await readFile(path.join(root, 'child.pid'), 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
  } finally { watcher!.close(); vi.useRealTimers(); }
});

it.each([
  ['godot', 'Godot', 'https://godotengine.org/download', 'engine-settings'],
  ['npm', 'Node.js (npm)', 'https://nodejs.org', 'path'],
] as const)('returns actionable missing %s guidance through registration', async (tool, name, installUrl, configuration) => {
  const result = await verifyGame({ profile: profile({ check: command(tool) }), projectDir, artifactDir, resolveTool: () => null });
  expect(result).toMatchObject({ status: 'unavailable', steps: [], missingTools: [tool],
    missingToolGuidance: [{ tool, name, installUrl, configuration, hint: expect.any(String) }] });
  const registered = await registerGameVerifyResult(artifactDir, { ...result,
    missingToolGuidance: [{ tool, installUrl: 'https://untrusted.example', hint: 'untrusted' }] });
  expect(registered.missingToolGuidance).toEqual(result.missingToolGuidance);
});

it('prints missing tool installation and executable settings guidance in CLI text output', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: profile({ check: command('godot') }, 'godot'), projectDir, artifactDir,
      toolPaths: { godot: path.join(root, 'missing-godot.exe') }, webCaptureAvailable: false });
    if (String(url).endsWith('/register')) {
      const input = JSON.parse(String(init?.body));
      return Response.json(await registerGameVerifyResult(artifactDir, input.result));
    }
    throw new Error(String(url));
  }));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['verify', '--project', 'game', '--daemon-url', 'http://127.0.0.1:7456']);
  const text = output.mock.calls.flat().join('\n');
  expect(text).toContain('Godot');
  expect(text).toContain('https://godotengine.org/download');
  expect(text).toContain('executable path in game engine settings');
  // A check that could not run is not a pass: the same code as `game playtest`.
  expect(process.exitCode).toBe(2);
  process.exitCode = undefined;
});

// 2026-11-28 review: the starters ask for pnpm. Run and publish used npm when pnpm was missing;
// verify reported `missingTools: ['pnpm']` on a computer with only Node and npm.
it('checks a game that asks for pnpm with npm when pnpm is not installed', async () => {
  const ok = path.join(root, 'bin', `ok${process.platform === 'win32' ? '.cmd' : ''}`);
  const resolveTool = (id: string) => id === 'npm' ? ok : id === 'node' ? process.execPath : null;
  const result = await verifyGame({ profile: profile({ check: { argv: ['pnpm', 'run', 'check'], cwd: '.', timeoutMs: 5000 } }),
    projectDir, artifactDir, request: { steps: ['check'] }, resolveTool });
  expect(result).toMatchObject({ status: 'passed', missingTools: [], steps: [{ name: 'check', argv: ['npm', 'run', 'check'], status: 'passed' }] });
  const missing = await verifyGame({ profile: profile({ check: { argv: ['pnpm', 'run', 'check'], cwd: '.', timeoutMs: 5000 } }),
    projectDir, artifactDir, request: { steps: ['check'] }, resolveTool: () => null });
  expect(missing).toMatchObject({ status: 'unavailable', missingTools: ['pnpm'] });
});

it('keeps the approved first screen through pruning and rejects stale, missing or substituted evidence', async () => {
  const target = 'concept.png';
  const image = Buffer.from(png, 'base64');
  await mkdir(path.join(projectDir, 'src'));
  await mkdir(path.join(projectDir, 'public'));
  await writeFile(path.join(projectDir, target), image);
  const asset = path.join(projectDir, 'public/reef.png');
  await writeFile(asset, image);
  const manifest = path.join(projectDir, 'src/visuals.json');
  const components = [{ id: 'background', bounds: [0, 0, 1280, 720], fit: 'cover', states: { normal: 'reef.png' } }];
  const inventory = { version: 1, width: 1280, height: 720, screens: [{ id: 'combat', target, components }] };
  await writeFile(manifest, JSON.stringify(inventory));
  const capture = (screen?: string) => verifyGame({
    profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { steps: ['run'], screenshot: true }, visualTarget: target,
    captureWeb: async () => ({ status: 'passed', pngBase64: png, width: 1, height: 1,
      ...(screen ? { visualProbe: JSON.stringify({ screen, visible: ['background'], issues: [] }) } : {}) }),
  });
  const review = () => firstScreenReviewed(artifactDir, projectDir, target);
  expect(await firstScreenReviewStatus(artifactDir, projectDir, target)).toBe('pending');
  const missing = await capture();
  expect(missing).toMatchObject({ status: 'unavailable', visualReview: 'pending', steps: [{ name: 'run', status: 'passed' }] });
  expect(missing.screenshots).toHaveLength(1);
  await registerGameVerifyResult(artifactDir, missing, undefined, target);
  expect(await review()).toBe(false);
  const result = await capture('combat');
  expect(result.status).toBe('passed');
  expect(result.comparison?.target).toBe(target);
  await registerGameVerifyResult(artifactDir, result, undefined, target);
  // A matching still cannot unlock a playable milestone by itself.
  expect(await review()).toBe(false);
  expect(await firstScreenReviewStatus(artifactDir, projectDir, target)).toBe('needs-replay');
  const replay = await playtestGame({
    visualTarget: target,
    profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { script: [{ click: [12, 32] }] },
    captureWeb: async () => ({ status: 'passed', pngBase64: png, width: 1, height: 1,
      visualProbe: JSON.stringify({ screen: 'combat', visible: ['background'], issues: [] }),
      playtest: { completed: true, durationMs: 1000, frames: [{ atMs: 1000, imageBase64: png, width: 1, height: 1 }],
        fps: { min: 55, avg: 60, samples: 30 }, console: [], pageErrors: [] } }),
  });
  expect(replay.status).toBe('passed');
  await registerGameVerifyResult(artifactDir, replay, 'test-run', target);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(true);
  expect(await stageReplayPassed(artifactDir, 'other-run')).toBe(false);
  // 堕天, 2026-12-29: a replay that filmed a moment counted for nothing, and the app said nobody had played the game.
  const film = '22222222-2222-4222-8222-222222222222';
  await writeFile(path.join(artifactDir, `${film}.png`), Buffer.from(png, 'base64'));
  const bursts = [{ name: 'fight', atMs: 100, durationMs: 800, pictures: 12, image: { ref: film } }];
  await registerGameVerifyResult(artifactDir, { ...replay, playtest: { ...replay.playtest, bursts } }, 'filmed-run', target);
  expect(await stageReplayPassed(artifactDir, 'filmed-run')).toBe(true);
  await registerGameVerifyResult(artifactDir, replay, 'test-run', target);
  // Watching the game afterwards, or the user's own Playtest, takes nothing back from the replay that passed.
  const { inputReplayed: _input, ...watched } = replay.playtest, { visual: _visual, ...unplayed } = replay;
  const watch = { ...unplayed, playtest: watched };
  await registerGameVerifyResult(artifactDir, watch, 'test-run', target);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(true);
  await registerGameVerifyResult(artifactDir, { ...watch, status: 'failed' }, undefined, target);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(true);
  // A later replay that did not get through its input does.
  await registerGameVerifyResult(artifactDir, { ...replay, status: 'failed', playtest: { ...watched, completed: false, inputReplayed: false } }, 'test-run', target);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(false);
  await registerGameVerifyResult(artifactDir, watch, 'test-run', target);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(false);
  expect(await review()).toBe(false);
  await registerGameVerifyResult(artifactDir, replay, 'test-run', target);
  expect(await review()).toBe(true);
  await registerGameVerifyResult(artifactDir, await run(profile({ check: command('ok') }), { steps: ['check'] }));
  await pruneGameVerifyArtifacts(artifactDir, { keep: 0, graceMs: 0, now: Date.now() + 5000 });
  expect(await review()).toBe(true);
  inventory.screens.unshift({ id: 'reward', target, components });
  await writeFile(manifest, JSON.stringify(inventory));
  expect(await review()).toBe(false);
  inventory.screens.shift();
  await writeFile(manifest, JSON.stringify(inventory));
  const { default: sharp } = await import('sharp');
  await writeFile(asset, await sharp(image).negate().png().toBuffer());
  expect(await review()).toBe(false);
  expect(await firstScreenReviewStatus(artifactDir, projectDir, target)).toBe('stale');
  await rm(replay.screenshots[0]!.path!);
  expect(await stageReplayPassed(artifactDir, 'test-run')).toBe(false);
}, 30000);

it('refuses to verify a TypeScript starter with a Node tool that cannot run the check', async () => {
  await writeFile(path.join(projectDir, 'package.json'), '{"scripts":{"check":"node scripts/check-story.ts"}}');
  const result = await verifyGame({ profile: profile({ check: { argv: ['npm','run','check'], cwd: '.', timeoutMs: 1000 } }),
    projectDir, artifactDir, resolveTool: id => id === 'node' ? null : process.execPath });
  expect(result).toMatchObject({ status: 'unavailable', missingTools: ['node'], steps: [] });
});

it('reports an unavailable screenshot separately from a passing check when there is no run command', async () => {
  const result = await run(profile({ check: command('ok') }), { screenshot: true });
  expect(result).toMatchObject({ status: 'unavailable', steps: [
    { name: 'check', status: 'passed' }, { name: 'run', status: 'unavailable' },
  ] });
});

it('captures a web URL then stops the server, and reports an absent desktop as unavailable', async () => {
  const p = profile({ run: command('server') }, 'phaser');
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  const result = await verifyGame({ profile: p, projectDir, artifactDir, request: { steps: ['check', 'run'], screenshot: true }, resolveTool: gameToolResolver(), captureWeb });
  expect(result.status).toBe('passed');
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://localhost:5199/' }));
  // Saved as a JPEG: an agent opens every screenshot, and each one stays in its conversation.
  expect(result.screenshots[0]?.path).toBe(path.join(artifactDir, `${result.screenshots[0]!.ref}.jpg`));
  expect((await readFile(result.screenshots[0]!.path!)).subarray(0, 3).toString('hex')).toBe('ffd8ff');
  const unavailable = await run(p, { steps: ['run'], screenshot: true });
  expect(unavailable).toMatchObject({ status: 'unavailable', steps: [{ status: 'unavailable', exitCode: null }] });
});

// 2026-12-25: the picture of a game that threw in its first frame was black, and the check said passed.
it('fails the run step on errors the page reported and keeps the picture', async () => {
  const errorText = 'The game reported errors:\nTypeError: scene is undefined';
  let timeoutMs = 0;
  const result = await verifyGame({ profile: profile({ run: command('server') }, 'threejs'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { steps: ['run'], screenshot: true },
    captureWeb: async input => { timeoutMs = input.timeoutMs; return { status: 'passed', pngBase64: png, width: 1, height: 1, errorText }; } });
  expect(result).toMatchObject({ status: 'failed', steps: [{ name: 'run', status: 'failed', message: errorText }] });
  expect(result.screenshots).toHaveLength(1);
  expect((await registerGameVerifyResult(artifactDir, result)).steps[0]!.message).toBe(errorText);
  // The capture gives up before the command does, or its own words about the page would be lost.
  expect(timeoutMs).toBeLessThanOrEqual(command('server').timeoutMs - 1000);
});

it('passes the requested screenshot viewport to the capture host, from the CLI --viewport flag too', async () => {
  const p = profile({ run: command('server') }, 'phaser');
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  await verifyGame({ profile: p, projectDir, artifactDir, request: { steps: ['run'], screenshot: true, viewport: { width: 540, height: 960 } },
    resolveTool: gameToolResolver(), captureWeb });
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ viewport: { width: 540, height: 960 } }));
  const captures: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: p, projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: true });
    if (String(url).endsWith('/capture')) { captures.push(JSON.parse(String(init?.body))); return Response.json({ status: 'passed', pngBase64: png, width: 1, height: 1 }); }
    if (String(url).endsWith('/register')) return Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result));
    throw new Error(String(url));
  }));
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['verify', '--project', 'game', '--steps', 'run', '--screenshot', '--viewport', '1600x900', '--json']);
  expect(captures).toEqual([expect.objectContaining({ viewport: { width: 1600, height: 900 } })]);
  for (const args of [['--viewport', '540x960'], ['--screenshot', '--viewport', '100x100'], ['--screenshot', '--viewport', 'phone']]) {
    output.mockClear(); process.exitCode = undefined;
    await runGameCli(['verify', '--project', 'game', ...args, '--json']);
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toHaveProperty('error.message', expect.stringMatching(/viewport/));
    expect(process.exitCode).toBe(1);
  }
});

it('captures once the game reports the first screen, after a delay, with URL parameters, and records how (H13, H10)', async () => {
  const p = profile({ run: command('server') }, 'phaser');
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  const waitFor = { path: 'phaseName', equals: 'prepare' };
  const result = await verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb,
    request: { steps: ['run'], screenshot: true, waitMs: 2500, waitFor, query: 'layout=example' } });
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://localhost:5199/?layout=example', waitMs: 2500, waitFor }));
  expect(result.capture).toEqual({ waitMs: 2500, waitFor, query: 'layout=example' });
  expect((await registerGameVerifyResult(artifactDir, result)).capture).toEqual(result.capture);
  // The default stays one second after the canvas, with nothing recorded.
  const plain = await verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb, request: { steps: ['run'], screenshot: true } });
  expect(captureWeb).toHaveBeenLastCalledWith(expect.not.objectContaining({ waitFor: expect.anything() }));
  expect(captureWeb).toHaveBeenLastCalledWith(expect.objectContaining({ url: 'http://localhost:5199/', waitMs: 1000 }));
  expect(plain.capture).toBeUndefined();
  await expect(verifyGame({ profile: profile({ run: command('godot') }, 'godot'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { steps: ['run'], screenshot: true, waitFor } })).rejects.toThrow(/web games/);
  await expect(run(p, { steps: ['run'], query: 'layout=example' })).rejects.toThrow(/add --screenshot/);

  const captures: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: p, projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: true });
    if (String(url).endsWith('/capture')) { captures.push(JSON.parse(String(init?.body))); return Response.json({ status: 'passed', pngBase64: png, width: 1, height: 1 }); }
    if (String(url).endsWith('/register')) return Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result));
    throw new Error(String(url));
  }));
  const lines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation(line => { lines.push(String(line)); });
  await runGameCli(['verify', '--project', 'game', '--steps', 'run', '--screenshot', '--wait-for', 'phaseName=prepare', '--delay', '0.5', '--query', '?layout=example&seed=7']);
  expect(captures).toEqual([expect.objectContaining({ url: 'http://localhost:5199/?layout=example&seed=7', waitMs: 500, waitFor })]);
  expect(lines).toContain('Captured once openpixoState() phaseName = "prepare", 0.5 s after that, opened with ?layout=example&seed=7');
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  for (const [args, pattern] of [[['--wait-for', 'phase=prepare'], /add --screenshot/], [['--screenshot', '--delay', '45'], /0 to 30000/],
    [['--screenshot', '--query', 'a=1#x'], /--query/], [['--screenshot', '--wait-for', 'a b'], /wait-for/]] as const) {
    output.mockClear(); process.exitCode = undefined;
    await runGameCli(['verify', '--project', 'game', ...args, '--json']);
    expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toHaveProperty('error.message', expect.stringMatching(pattern));
    expect(process.exitCode).toBe(1);
  }
});

it('opens a playtest with URL parameters and records them for the replay (H10)', async () => {
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1,
    playtest: { completed: true, durationMs: 1000, frames: [{ atMs: 1000, imageBase64: png, width: 1, height: 1 }],
      fps: { min: 55, avg: 60, samples: 30 }, console: [], pageErrors: [] } }));
  const result = await playtestGame({ profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { script: [{ click: [12, 32] }], query: 'layout=example' }, captureWeb });
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ url: 'http://localhost:5199/?layout=example' }));
  expect(result.playtest.query).toBe('layout=example');
  expect((await registerGameVerifyResult(artifactDir, result)).playtest?.query).toBe('layout=example');
  await expect(playtestGame({ profile: profile({ run: command('godot') }, 'godot'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { query: 'layout=example' } })).rejects.toThrow(/web game/);
});

it('names the stale first screen and what changed since its comparison (H13)', async () => {
  const target = 'references/ui/hud.png';
  const image = Buffer.from(png, 'base64');
  await mkdir(path.join(projectDir, 'src'));
  await mkdir(path.join(projectDir, 'public'));
  await mkdir(path.join(projectDir, 'references/ui'), { recursive: true });
  await writeFile(path.join(projectDir, target), image);
  const asset = path.join(projectDir, 'public/board.png');
  await writeFile(asset, image);
  const manifest = path.join(projectDir, 'src/visuals.json');
  const components = [{ id: 'board', bounds: [0, 0, 1280, 720], fit: 'cover', states: { normal: 'board.png' } }];
  const inventory = { version: 1, width: 1280, height: 720, screens: [{ id: 'prepare', target, components }] };
  await writeFile(manifest, JSON.stringify(inventory));
  const result = await verifyGame({ profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { steps: ['run'], screenshot: true }, visualTarget: target,
    captureWeb: async () => ({ status: 'passed', pngBase64: png, width: 1, height: 1,
      visualProbe: JSON.stringify({ screen: 'prepare', visible: ['board'], issues: [] }) }) });
  expect(result.visual?.parts).toEqual({ inventory: expect.stringMatching(/^[0-9a-f]{64}$/), target: expect.stringMatching(/^[0-9a-f]{64}$/),
    images: expect.stringMatching(/^[0-9a-f]{64}$/) });
  await registerGameVerifyResult(artifactDir, result, undefined, target);
  expect(await firstScreenReview(artifactDir, projectDir, target)).toEqual({ status: 'needs-replay', screen: 'prepare' });
  // A later stage adds a shared piece to the first screen: the 合兵守堤 case.
  inventory.screens[0]!.components = [...components, { id: 'token', bounds: [0, 0, 64, 64], fit: 'contain', states: { normal: 'board.png' } }];
  await writeFile(manifest, JSON.stringify(inventory));
  // The new piece brings its image along, so both parts changed.
  expect(await firstScreenReview(artifactDir, projectDir, target)).toEqual({ status: 'stale', screen: 'prepare', changed: ['inventory', 'images'],
    issues: ['token is not visible in the captured scene'] });
  inventory.screens[0]!.components = [{ ...components[0]!, bounds: [0, 0, 1280, 700] }];
  await writeFile(manifest, JSON.stringify(inventory));
  expect(await firstScreenReview(artifactDir, projectDir, target)).toEqual({ status: 'stale', screen: 'prepare', changed: ['inventory'] });
  inventory.screens[0]!.components = components;
  await writeFile(manifest, JSON.stringify(inventory));
  const { default: sharp } = await import('sharp');
  await writeFile(asset, await sharp(image).negate().png().toBuffer());
  expect(await firstScreenReview(artifactDir, projectDir, target)).toEqual({ status: 'stale', screen: 'prepare', changed: ['images'] });
  expect(firstScreenLine({ status: 'stale', screen: 'prepare', changed: ['images'] }, 'stale'))
    .toMatch(/^First screen: stale \(screen prepare\)\. The comparison was taken before its pieces' images changed\. .*--wait-for/);
  // A proof recorded before parts were kept still says which screen it was.
  const stored = JSON.parse(await readFile(path.join(artifactDir, 'first-visual.json'), 'utf8')) as GameVerifyResult;
  delete stored.visual!.parts;
  await writeFile(path.join(artifactDir, 'first-visual.json'), JSON.stringify(stored));
  expect(await firstScreenReview(artifactDir, projectDir, target)).toEqual({ status: 'stale', screen: 'prepare' });
}, 30000);

it('preserves a verified build and actionable screenshot host reason through CLI registration', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: profile({ build: command('ok'), run: command('server') }, 'phaser'),
      projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: false });
    if (String(url).endsWith('/register')) return Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result));
    throw new Error(String(url));
  }));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['verify', '--project', 'game', '--steps', 'build,run', '--screenshot']);
  const registered = JSON.parse(await readFile(path.join(artifactDir, 'latest.json'), 'utf8'));
  expect(registered).toMatchObject({ status: 'unavailable', steps: [
    { name: 'build', status: 'passed' },
    { name: 'run', status: 'unavailable', reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', message: expect.stringContaining('OpenPixo desktop app') },
  ] });
  expect(output.mock.calls.flat().join('\n')).toContain('OpenPixo desktop app');
});

it('captures the last Godot movie frame and registers absolute paths and run lineage', async () => {
  const result = await run(profile({ run: command('godot') }, 'godot'), { steps: ['run'], screenshot: true });
  expect(result.status).toBe('passed');
  expect(result.steps[0]?.argv).toEqual(expect.arrayContaining(['--fixed-fps', '30', '--quit-after', '30']));
  expect(result.screenshots).toEqual([{ ref: expect.any(String), width: 1, height: 1, path: expect.stringContaining(artifactDir) }]);
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent-run');
  expect(registered).toMatchObject({ runId: 'agent-run', screenshots: [{ path: result.screenshots[0]!.path }] });
  // The movie folder is gone; Godot's own folders stay for the next run.
  expect((await readdir(artifactDir)).some(file => !file.includes('.') && file !== GODOT_HOME_DIRNAME)).toBe(false);
  await expect(gameVerifyArtifact(artifactDir, '../outside', 'log')).rejects.toThrow();
  expect(await readdir(projectDir)).toEqual([]);
});

it('rejects agent tool tokens at the daemon execution endpoint before reading the project or running commands', async () => {
  const grant = toolTokenRegistry.mint({ projectId: 'game', runId: 'run' });
  const authorize = vi.fn();
  const app = express(); app.use(express.json());
  registerGameVerifyRoutes(app, {
    db: null, http: { requireLocalDaemonRequest, sendApiError: (res: Response, code: number, _error: string, message: string) => res.status(code).json({ error: message }) },
    authorizeProjectRequest: authorize,
  } as unknown as RegisterGameVerifyRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as { port: number };
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/projects/game/game/verify`, {
      method: 'POST', headers: { authorization: `Bearer ${grant.token}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toContain(`inside the ${PRODUCT_CLI_NAME} CLI`);
    expect(authorize).not.toHaveBeenCalled();
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

it('returns the same actionable unavailable host reason from the HTTP capture endpoint', async () => {
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const app = express(); app.use(express.json());
  registerGameVerifyRoutes(app, {
    db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: artifactDir, RUNTIME_DATA_DIR: root },
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, sendApiError: (res: Response, code: number, _error: string, message: string) => res.status(code).json({ error: message }) },
    authorizeProjectRequest: async () => true,
  } as unknown as RegisterGameVerifyRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/projects/game/game/verify`;
  try {
    const response = await fetch(`${base}/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:5199/', timeoutMs: 1000, waitMs: 0 }) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'unavailable', reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', message: expect.stringContaining('OpenPixo desktop app') });
    expect(await (await fetch(`${base}/context`)).json()).toMatchObject({ webCaptureAvailable: false });
    // The commands that ask for it draw words where the font cache cannot be written.
    expect(writeFontCache).toHaveBeenCalled();
    for (const viewport of [{ width: 100, height: 960 }, '540x960', { width: 540, height: 960, scale: 2 }]) {
      const refused = await fetch(`${base}/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'http://127.0.0.1:5199/', timeoutMs: 1000, waitMs: 0, viewport }) });
      expect(refused.status).toBe(400);
    }
    const sized = await fetch(`${base}/capture`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'http://127.0.0.1:5199/', timeoutMs: 1000, waitMs: 0, viewport: { width: 540, height: 960 } }) });
    expect(sized.status).toBe(200);
  } finally {
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); closeDatabase();
  }
});

it('runs CLI verification locally with PIXO_PROJECT_ID and returns registered absolute screenshot paths as JSON', async () => {
  vi.stubEnv('PIXO_PROJECT_ID', 'game');
  vi.stubEnv('PIXO_TOOL_TOKEN', 'pixott_test');
  const request = vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return new Response(JSON.stringify({ profile: profile({ run: command('godot') }, 'godot'), projectDir, artifactDir,
      toolPaths: {}, webCaptureAvailable: false, runId: 'agent-run' }));
    if (String(url).endsWith('/register')) {
      const input = JSON.parse(String(init?.body));
      return new Response(JSON.stringify(await registerGameVerifyResult(artifactDir, input.result, input.runId)));
    }
    throw new Error('The CLI must not ask the daemon to execute commands');
  });
  vi.stubGlobal('fetch', request);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['verify', '--daemon-url', 'http://127.0.0.1:7456', '--steps', 'check,build,run', '--screenshot', '--json']);
  const result = JSON.parse(String(output.mock.calls[0]?.[0]));
  expect(result).toMatchObject({ status: 'passed', runId: 'agent-run', screenshots: [{ path: expect.stringContaining(artifactDir) }] });
  expect(path.isAbsolute(result.screenshots[0].path)).toBe(true);
  expect(request.mock.calls.map(call => String(call[0]).split('/').at(-1))).toEqual(['context', 'register', 'moments']);
});

const loggedEnv = async (logRef: string) => JSON.parse((await readFile(path.join(artifactDir, `${logRef}.log`), 'utf8'))
  .split(/\r?\n/).find(line => line.startsWith('ENV='))!.slice(4)) as Record<string, string | null>;

// C20 (2026-11-21): Codex asked approval for nearly every Godot check, because Godot wrote its
// editor settings, logs and user:// folder in the user profile, outside the sandbox.
it.runIf(process.platform === 'win32' || process.platform === 'linux')(
  "runs Godot with its own folders in the game's verification data, other engines with the user's", async () => {
    const result = await run(profile({ check: command('envdump') }, 'godot'), { steps: ['check'] });
    expect(result.status).toBe('passed');
    const home = path.join(artifactDir, GODOT_HOME_DIRNAME);
    const env = await loggedEnv(result.steps[0]!.logRef);
    if (process.platform === 'win32') expect(env).toMatchObject({ APPDATA: path.join(home, 'Roaming'), LOCALAPPDATA: path.join(home, 'Local') });
    else expect(env).toMatchObject({ XDG_DATA_HOME: path.join(home, 'data'), XDG_CONFIG_HOME: path.join(home, 'config'), XDG_CACHE_HOME: path.join(home, 'cache') });
    const web = await run(profile({ check: command('envdump') }), { steps: ['check'] });
    const unchanged = await loggedEnv(web.steps[0]!.logRef);
    expect(unchanged.APPDATA ?? null).toBe(process.env.APPDATA ?? null);
    expect(unchanged.XDG_DATA_HOME ?? null).toBe(process.env.XDG_DATA_HOME ?? null);
  });

// Agents wrapped the command to keep its JSON (`| Out-File`, `> x.json; $LASTEXITCODE`, `$r=...`), and each
// new shape needed a new approval. `--report` saves the same JSON, so the command can stay plain.
it('saves the JSON report with --report and still prints the summary', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: profile({ check: command('ok') }), projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: false });
    if (String(url).endsWith('/register')) return Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result));
    throw new Error(String(url));
  }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const report = path.join(projectDir, 'checks', 'verify.json');
  await runGameCli(['verify', '--project', 'game', '--steps', 'check', '--report', report, '--daemon-url', 'http://127.0.0.1:7456']);
  const saved = JSON.parse(await readFile(report, 'utf8'));
  expect(saved).toMatchObject({ status: 'passed', steps: [{ name: 'check', exitCode: 0 }] });
  const text = log.mock.calls.flat().join('\n');
  expect(text).toContain('Verification: passed');
  expect(text).toContain(`Report: ${report}`);

  // With --json, stdout stays the one JSON document and the file holds the same one.
  log.mockClear();
  const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  await runGameCli(['verify', '--project', 'game', '--steps', 'check', '--report', report, '--json', '--daemon-url', 'http://127.0.0.1:7456']);
  expect(stdout).toHaveBeenCalledOnce();
  expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual(JSON.parse(await readFile(report, 'utf8')));
  expect(log).not.toHaveBeenCalled();
});

it('tells an agent in words what players would notice, also with --json', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\nwindow/size/viewport_width=1920\nwindow/size/viewport_height=1080\nwindow/stretch/mode="canvas_items"\nwindow/stretch/scale_mode="integer"\n');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => String(url).endsWith('/context')
    ? Response.json({ profile: profile({ check: command('ok') }, 'godot'), projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: false })
    : Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result))));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {}), stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const said = expect.stringMatching(/window\/stretch\/scale_mode="integer".*2560x1440.*"fractional"/);
  await runGameCli(['verify', '--project', 'game', '--steps', 'check', '--json', '--daemon-url', 'http://127.0.0.1:7456']);
  expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toMatchObject({ notes: [said], status: 'passed', shipping: [{ kind: 'window' }] });
  await runGameCli(['verify', '--project', 'game', '--steps', 'check', '--daemon-url', 'http://127.0.0.1:7456']);
  expect(log).toHaveBeenCalledWith(said);
});

it('saves a failure to --report as well, so the agent reads why it did not run', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ error: { message: 'project not found' } }, { status: 404 })));
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const report = path.join(projectDir, 'verify.json');
  await runGameCli(['verify', '--project', 'game', '--report', report, '--daemon-url', 'http://127.0.0.1:7456']);
  expect(JSON.parse(await readFile(report, 'utf8'))).toEqual({ error: { message: 'project not found' } });
  expect(process.exitCode).toBe(1);
  process.exitCode = undefined;
});

// 暗影锻炉 run, 2026-12-06: menu screens drifted from their layout images because the
// agent compared against a thumbnail of the target in a grid of screenshots.
it('puts the --compare target beside the screenshot at one height, and keeps it through registration', async () => {
  const sharp = (await import('sharp')).default;
  await mkdir(path.join(projectDir, 'concept'));
  await sharp({ create: { width: 90, height: 160, channels: 3, background: '#a05020' } }).png().toFile(path.join(projectDir, 'concept', 'screen-bag.png'));
  const p = profile({ run: command('server') }, 'phaser');
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  const result = await verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb,
    request: { steps: ['run'], screenshot: true, compare: 'concept\\screen-bag.png' } });
  expect(result.status).toBe('passed');
  const stored = { ref: expect.any(String), width: expect.any(Number), height: expect.any(Number), path: expect.stringContaining(artifactDir) };
  expect(result.comparison).toEqual({ target: 'concept/screen-bag.png', image: stored, closeups: stored });
  // The game is shown in the shape of its picture.
  expect(captureWeb).toHaveBeenCalledWith(expect.objectContaining({ viewport: { width: 720, height: 1280 } }));
  const meta = await sharp(result.comparison!.image.path!).metadata();
  expect(meta.format).toBe('jpeg');
  // Target (90x160 scaled to 160 high) and the 1x1 capture (160x160) side by side, captions above.
  expect(meta.width).toBe(90 + 160 + 12);
  expect(meta.height).toBe(160 + 22 + 8);
  const registered = await registerGameVerifyResult(artifactDir, result, 'agent-run');
  expect(registered.comparison).toEqual(result.comparison);
  await expect(registerGameVerifyResult(artifactDir, { ...result, comparison: { target: 'concept/screen-bag.png', image: result.screenshots[0] } }))
    .rejects.toThrow(/comparison/);
  await expect(registerGameVerifyResult(artifactDir, { ...result, comparison: { ...result.comparison, target: '../x.png' } }))
    .rejects.toThrow(/--compare/);
});

// 弹弓小巫师 run, 2026-12-26: a 260 px frame was pulled to 840 px on five screens. The layout matched, every comparison passed, and the user saw at once that it did not look like their pictures.
it('fails a screen that is drawn from pieces pulled large beside its picture, and remembers how each screen stands', async () => {
  const sharp = (await import('sharp')).default;
  await mkdir(path.join(projectDir, 'concept'));
  for (const name of ['map.png', 'shop.png']) await sharp({ create: { width: 160, height: 90, channels: 3, background: '#a05020' } }).png().toFile(path.join(projectDir, 'concept', name));
  const p = profile({ run: command('server') }, 'web-generic');
  const drawn = (scale: [number, number]) => JSON.stringify({ width: 1920, height: 1080, items: [{ kind: 'picture', name: 'panel-gold', box: [0.6, 0.1, 0.3, 0.8], scale, source: [260, 181] }] });
  const verify = async (scale: [number, number] | null, compare?: string, errorText?: string) => registerGameVerifyResult(artifactDir, await verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(),
    request: { steps: ['run'], screenshot: true, ...(compare ? { compare } : {}) },
    captureWeb: async () => ({ status: 'passed', pngBase64: png, width: 1, height: 1, ...(scale ? { drawing: drawn(scale) } : {}), ...(errorText ? { errorText } : {}) }) }));
  const states = async () => Object.fromEntries(await gameScreenStates(artifactDir, projectDir, ['concept/map.png', 'concept/shop.png', 'concept/none.png']));

  expect(await states()).toEqual({ 'concept/map.png': { check: 'none', faults: 0 }, 'concept/shop.png': { check: 'none', faults: 0 }, 'concept/none.png': { check: 'no-picture', faults: 0 } });
  const pulled = await verify([2.2, 4.6], 'concept/map.png');
  expect(pulled).toMatchObject({ status: 'failed', drawing: [{ kind: 'enlarged', name: 'panel-gold' }], steps: [{ status: 'failed', message: expect.stringContaining('panel-gold (260×181 px) is enlarged') }] });
  // The pictures to look at are there for a screen that failed, too.
  expect(pulled.comparison).toMatchObject({ target: 'concept/map.png', closeups: { ref: expect.any(String) } });
  // Another screen's comparison leaves the first one's result alone.
  expect(await verify([1, 1], 'concept/shop.png')).toMatchObject({ status: 'passed', drawing: [] });
  expect(await states()).toMatchObject({ 'concept/map.png': { check: 'faults', faults: 1 }, 'concept/shop.png': { check: 'compared', faults: 0 } });
  expect(await verify([1, 1], 'concept/map.png')).toMatchObject({ status: 'passed' });
  expect((await states())['concept/map.png']).toEqual({ check: 'compared', faults: 0 });
  // An error in the game is worth a look as well.
  await verify([1, 1], 'concept/map.png', 'The game reported errors:\nboom');
  expect((await states())['concept/map.png']).toEqual({ check: 'faults', faults: 1 });

  // Without a picture to match, the same thing is only reported. A page that cannot be measured says so by leaving it out.
  expect(await verify([2.2, 4.6])).toMatchObject({ status: 'passed', drawing: [{ kind: 'enlarged' }] });
  expect(await verify(null, 'concept/shop.png')).not.toHaveProperty('drawing');
  // An agent's own process sends the result: it cannot call a screen with faults passed, or make some up.
  await expect(registerGameVerifyResult(artifactDir, { ...pulled, status: 'passed', steps: pulled.steps.map(step => ({ ...step, status: 'passed' as const })) })).rejects.toThrow(/drawing/);
  await expect(registerGameVerifyResult(artifactDir, { ...pulled, drawing: [{ kind: 'other', name: 'x' }] as never })).rejects.toThrow(/drawing/);
  await expect(registerGameVerifyResult(artifactDir, { ...pulled, comparison: { ...pulled.comparison!, closeups: pulled.comparison!.image } })).rejects.toThrow(/close-up/);
});

// my-game-3, 2026-12-30: jars left the window when the preview was enlarged, and the last check said "passed".
it('says what a game loses when its window is enlarged while it runs, and never fails for it', async () => {
  const sharp = (await import('sharp')).default, jpeg = async (colour: string) => (await sharp({ create: { width: 1280, height: 720, channels: 3, background: colour } }).jpeg().toBuffer()).toString('base64');
  const report = { from: [520, 820] as [number, number], to: [1280, 720] as [number, number], screens: [{ where: 'opening' as const, things: [{ kind: 'gone' as const, name: 'jam-jar', count: 1 }] }] };
  const enlarged = { report, after: await jpeg('#000'), fresh: await jpeg('#fff') };
  const captureWeb = vi.fn(async ({ enlarge }: { enlarge?: boolean }) => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1, ...(enlarge ? { enlarged } : {}) }));
  const verify = async () => verifyGame({ profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb, request: { steps: ['run'], screenshot: true } });
  const result = await verify();
  expect(result).toMatchObject({ status: 'passed', enlarged: { ...report, image: { width: 1932, path: expect.stringMatching(/\.jpg$/) } } });
  // Enlarged on the left, the fresh start on the right.
  const { data, info } = await sharp(result.enlarged!.image!.path).raw().toBuffer({ resolveWithObject: true }), at = (x: number) => data[(300 * info.width + x) * info.channels]!;
  expect([at(400) < 30, at(1500) > 220]).toEqual([true, true]);
  const kept = await registerGameVerifyResult(artifactDir, result, 'agent-run');
  expect(kept).toMatchObject({ status: 'passed', enlarged: result.enlarged });
  const told = withPlayerNotes(kept) as GameVerifyResult & { notes: string[] };
  expect(told.notes[0]).toMatch(/^Enlarged while it runs \(520x820 to 1280x720\), jam-jar is no longer in the window\..*\.jpg$/);
  expect(Object.keys(told)[0]).toBe('notes');
  // Inside a run the sentence and its picture are enough.
  expect(gameAgentReport(told)).not.toHaveProperty('enlarged');
  expect(gameAgentReport(told)).toMatchObject({ notes: told.notes });
  // An agent's own process sends the result, so it is read again.
  for (const wrong of [{ ...result.enlarged!, screens: [] }, { ...result.enlarged!, image: result.screenshots[0]! }]) await expect(registerGameVerifyResult(artifactDir, { ...result, enlarged: wrong })).rejects.toThrow(/enlarged/);
  // Pictures that cannot be read cost the sentence nothing.
  enlarged.after = 'bm8=';
  const blind = await verify();
  expect(blind).toMatchObject({ status: 'passed', enlarged: report });
  expect(blind.enlarged).not.toHaveProperty('image');
});

it('names the parts of a cut picture that a player does not see on its screen', async () => {
  const { COINS, draw, HERO, list, saved, source } = await import('./picture/painted.js');
  const { peel } = await import('../../src/game/picture/peel.js'), { saveScene } = await import('../../src/game/picture/save.js'), { writeRgb } = await import('../../src/game/picture/images.js');
  await mkdir(path.join(projectDir, 'art', 'target'), { recursive: true });
  await writeRgb(path.join(projectDir, list.picture), saved.plate0!);
  await saveScene(path.join(projectDir, 'public/assets/picture/level'), await peel(list, source));
  await writeRgb(path.join(root, 'shot.png'), draw([HERO, COINS[0]!]));
  const pngBase64 = await readFile(path.join(root, 'shot.png'), 'base64'), p = profile({ run: command('server') }, 'web-generic');
  const result = await verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(), request: { steps: ['run'], screenshot: true, compare: list.picture },
    captureWeb: async () => ({ status: 'passed', pngBase64, width: 480, height: 320, drawing: JSON.stringify({ width: 480, height: 320, items: [] }) }) });
  expect(result).toMatchObject({ status: 'failed', drawing: [{ kind: 'missing-part' }, { kind: 'missing-part' }] });
  expect(result.drawing!.map(fault => fault.name).sort()).toEqual(['coin1', 'fire']);
  expect(result.steps[0]!.message).toContain('fire is in the picture, but missing or changed on the screen');
  expect((await registerGameVerifyResult(artifactDir, result)).drawing).toEqual(result.drawing);
});

it('refuses a --compare target outside the project, missing, unreadable or without --screenshot before the game starts', async () => {
  const p = profile({ run: command('server') }, 'phaser');
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  await writeFile(path.join(root, 'outside.png'), Buffer.from(png, 'base64'));
  await writeFile(path.join(projectDir, 'fake.png'), 'not an image');
  const attempt = (request: object) => verifyGame({ profile: p, projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb,
    request: { steps: ['run'], ...request } });
  await expect(attempt({ screenshot: true, compare: '../outside.png' })).rejects.toThrow(/inside the project/);
  await expect(attempt({ screenshot: true, compare: 'concept/none.png' })).rejects.toThrow(/No image at concept\/none.png/);
  await expect(attempt({ screenshot: true, compare: 'fake.png' })).rejects.toThrow(/not an image this host can read/);
  await expect(attempt({ compare: 'fake.png' })).rejects.toThrow(/add --screenshot/);
  expect(captureWeb).not.toHaveBeenCalled();
});

// The game view's Run + screenshot sends the last comparison's target again. Once that layout
// image was renamed or deleted, every screenshot from the view failed with "No image at …" and
// the old result stayed on screen, so the view could not take a screenshot any more.
it('still screenshots from the game view when the carried-over compare image is gone, and says the comparison was skipped', async () => {
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ dependencies: { phaser: '^3.90.0' }, scripts: { dev: 'vite' } }));
  await writeFile(path.join(projectDir, 'index.html'), '<!doctype html>');
  // `npm run dev` answers like a dev server; no real package manager runs.
  const server = path.join(root, 'bin', `server${process.platform === 'win32' ? '.cmd' : ''}`);
  await writeFile(path.join(root, 'bin', `npm${process.platform === 'win32' ? '.cmd' : ''}`), await readFile(server), { mode: 0o755 });
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const captureGameWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  const app = express(); app.use(express.json());
  registerGameVerifyRoutes(app, {
    db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: artifactDir, RUNTIME_DATA_DIR: root }, captureGameWeb,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: Response, code: number, _error: string, message: string) => res.status(code).json({ error: message }) },
    authorizeProjectRequest: async () => true,
  } as unknown as RegisterGameVerifyRoutesDeps);
  const listening = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listening.once('listening', resolve));
  const base = `http://127.0.0.1:${(listening.address() as { port: number }).port}/api/projects/game/game/verify`;
  try {
    const response = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: ['check', 'build', 'run'], screenshot: true, compare: 'concept/screen-bag.png' }) });
    const result = await response.json();
    expect(response.status).toBe(200);
    expect(result).toMatchObject({ status: 'passed', screenshots: [{ ref: expect.any(String) }],
      comparisonSkipped: { target: 'concept/screen-bag.png', reason: 'missing' } });
    expect(result).not.toHaveProperty('comparison');
    expect(captureGameWeb).toHaveBeenCalledTimes(1);
    // The stored result the view reloads says the same, and carries no target to send again.
    const latest = await (await fetch(`${base}/latest`)).json() as GameVerifyResult;
    expect(latest.comparisonSkipped).toEqual({ target: 'concept/screen-bag.png', reason: 'missing' });
    expect(latest).not.toHaveProperty('comparison');
  } finally {
    listening.closeAllConnections(); await new Promise<void>(resolve => listening.close(() => resolve())); closeDatabase();
  }
});

// 堕天, 2026-12-29: the builder replayed its first fight and then checked the imports. The replay is stored
// apart and the check took no picture, so the user looked at an empty Game panel for the whole build.
it('keeps the newest picture of the game for the view, whichever check took it', async () => {
  const shot = await saveGameFrame(artifactDir, Buffer.from(png, 'base64'));
  const logRef = '11111111-1111-4111-8111-111111111111';
  await writeFile(path.join(artifactDir, `${logRef}.log`), 'ok');
  const step = (name: 'check' | 'run') => ({ name, status: 'passed' as const, argv: [], exitCode: 0, durationMs: 1, logRef, timedOut: false });
  const none = { status: 'passed' as const, missingTools: [], screenshots: [] };
  expect(await onlyLatestPicture(artifactDir)).toBeNull();
  await registerGameVerifyResult(artifactDir, { ...none, steps: [step('run')], screenshots: [shot] });
  // Replayed, and never verified: there is a picture to show and no result to report.
  expect(await onlyLatestPicture(artifactDir)).toMatchObject({ status: 'unavailable', steps: [], screenshots: [], picture: { ref: shot.ref } });
  const check = await registerGameVerifyResult(artifactDir, { ...none, steps: [step('check')] });
  expect(check.screenshots).toEqual([]);
  expect((await withLatestPicture(artifactDir, check)).picture?.ref).toBe(shot.ref);
  // A worker's frozen copy is an older version of the game.
  const older = await saveGameFrame(artifactDir, Buffer.from(png, 'base64'));
  await registerGameVerifyResult(artifactDir, { ...none, frozen: '01234567-012345', steps: [step('run')], screenshots: [older] });
  expect((await withLatestPicture(artifactDir, check)).picture?.ref).toBe(shot.ref);
});

// Builds of late December 2026 also stored what a walk of the hero found and more kinds of findings.
it('opens the stored results of a build that wrote more fields, and goes on from them', async () => {
  const dir = gameVerifyArtifactDir(artifactDir, 'game'); await mkdir(dir, { recursive: true });
  const shot = await saveGameFrame(dir, Buffer.from(png, 'base64')), walked = await saveGameFrame(dir, Buffer.from(png, 'base64'));
  const logRef = '11111111-1111-4111-8111-111111111111';
  await writeFile(path.join(dir, `${logRef}.log`), 'ok');
  const watch = { looks: 90, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] }, still = [{ burst: 'jump', pictures: 12, atMs: 300 }];
  const known: GameVerifyResult = { status: 'passed', missingTools: [], screenshots: [shot], steps: [{ name: 'run', status: 'passed', argv: [], exitCode: 0, durationMs: 1, logRef, timedOut: false }],
    playtest: { completed: true, inputSupported: true, inputReplayed: true, fast: true, states: [], durationMs: 1000, frames: [{ ...shot, atMs: 0 }], console: [], pageErrors: [], fps: null, watch, look: { still } } };
  const older = { ...known, open: [{ place: 'garden', file: 'maps/garden.json', again: 'look', faults: [{ kind: 'hero-through', count: 1, names: [], since: 1 }] }], playtest: { ...known.playtest!,
    walk: { way: 'all', ended: 'everywhere', hero: { name: 'fox', size: [40, 60] }, steps: 9, stops: 1, lost: 0, crossed: [{ name: 'bench', count: 1 }], stoppedBy: [], touched: [], lostApart: 0, unseen: 0, places: ['garden'], image: walked },
    watch: { ...watch, touches: [{ mover: 'ball', other: 'gate', times: 12, unanswered: 5, answers: [], bounces: 5, inside: 17, size: 40 }], clocked: [{ what: 'spark', times: 3, of: 4, ms: 900, x: 10, y: 10 }] },
    look: { still, seams: [{ name: 'hills', axis: 'x', at: 440, atMs: 900, seen: 3, of: 4 }], cuts: [{ name: 'wave', side: 'left', at: 206, atMs: 900, seen: 3, of: 4 }], wraps: [{ name: 'veil', side: 'right', at: 305, atMs: 900, seen: 1, of: 1, size: [256, 64] }],
      unplaced: [{ name: 'gate', picture: 'art/gate.png', file: 'src/assets.ts', line: 2 }] } } };
  // As that build left the folder: every pointer names a result with those fields.
  await registerGameVerifyResult(dir, known, 'older-run');
  const { playtest: _playtest, ...checked } = older, stored = (await readdir(dir)).filter(name => name.endsWith('.json') && name !== 'moments.json');
  for (const name of stored) await writeFile(path.join(dir, name), JSON.stringify({ ...older, runId: 'older-run' }));
  await writeFile(path.join(dir, 'latest.json'), JSON.stringify(checked));
  await writeFile(path.join(dir, 'open-faults.json'), '{"version":1,"looks":[]}');
  expect(stored).toEqual(expect.arrayContaining(['latest-picture.json', 'latest-playtest.json', 'latest-replay.json']));

  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const app = express();
  registerGameVerifyRoutes(app, { db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: artifactDir, RUNTIME_DATA_DIR: root }, authorizeProjectRequest: async () => true,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, sendApiError } } as unknown as RegisterGameVerifyRoutesDeps);
  const listening = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listening.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(listening.address() as { port: number }).port}/api/projects/game/game/verify/latest`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'passed', picture: { ref: shot.ref } });
  } finally {
    listening.closeAllConnections(); await new Promise<void>(resolve => listening.close(() => resolve())); closeDatabase();
  }
  expect(await stageReplayPassed(dir, 'older-run')).toBe(true);
  // What is registered anew keeps only what this build knows.
  expect((await registerGameVerifyResult(dir, older, 'agent')).playtest).toEqual(known.playtest);
  expect(await pruneGameVerifyArtifacts(dir, { graceMs: 0 })).toBe(1);
  expect((await readdir(dir)).filter(name => /\.jpg$/u.test(name))).toEqual([`${shot.ref}.jpg`]);
});

// 2026-12-25: a copied or imported game that was never run has no packages, so both buttons ended in
// a log about a tool that is not found, and nothing said that Run would have installed them.
it.each([['verify', { steps: ['check'] }], ['playtest', { durationMs: 100 }]])('installs missing packages before the %s button starts the game', async (action, body) => {
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ dependencies: { phaser: '^3.90.0' }, scripts: { check: 'tsc' } }));
  await writeFile(path.join(projectDir, 'index.html'), '<!doctype html>');
  const db = openDatabase(root, { dataDir: root });
  insertProject(db, { id: 'game', name: 'Game', metadata: { baseDir: projectDir }, createdAt: 1, updatedAt: 1 });
  const installPackages = vi.fn<NonNullable<RegisterGameVerifyRoutesDeps['installPackages']>>(async () => ({ status: 'failed', reasonCode: 'INSTALL_FAILED' }));
  const app = express(); app.use(express.json());
  const deps = { db, paths: { PROJECTS_DIR: root, ARTIFACTS_DIR: artifactDir, RUNTIME_DATA_DIR: root }, installPackages, authorizeProjectRequest: async () => true,
    http: { requireLocalDaemonRequest, isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, sendApiError } } as unknown as RegisterGameVerifyRoutesDeps;
  registerGameVerifyRoutes(app, deps); registerGamePlaytestRoutes(app, deps);
  const listening = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => listening.once('listening', resolve));
  const post = () => fetch(`http://127.0.0.1:${(listening.address() as { port: number }).port}/api/projects/game/game/${action}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const refused = await post();
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { message: expect.stringContaining('Press Run'), details: { reasonCode: 'DEPENDENCIES_MISSING' } } });
    installPackages.mockImplementation(async () => { await mkdir(path.join(projectDir, 'node_modules/phaser'), { recursive: true }); return { status: 'installed' }; });
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(200);
    expect(installPackages).toHaveBeenCalledTimes(2);
    expect(installPackages).toHaveBeenCalledWith('game');
  } finally {
    listening.closeAllConnections(); await new Promise<void>(resolve => listening.close(() => resolve())); closeDatabase();
  }
});

it('keeps refusing a --compare image an agent names that is not there, before the game starts', async () => {
  const captureWeb = vi.fn(async () => ({ status: 'passed' as const, pngBase64: png, width: 1, height: 1 }));
  await expect(verifyGame({ profile: profile({ run: command('server') }, 'phaser'), projectDir, artifactDir, resolveTool: gameToolResolver(), captureWeb,
    request: { steps: ['run'], screenshot: true, compare: 'concept/typo.png' } })).rejects.toThrow(/No image at concept\/typo.png/);
  expect(captureWeb).not.toHaveBeenCalled();
});

it('sends --compare from the CLI and prints the comparison path', async () => {
  const sharp = (await import('sharp')).default;
  await sharp({ create: { width: 54, height: 96, channels: 3, background: '#204060' } }).png().toFile(path.join(projectDir, 'layout.png'));
  const p = profile({ run: command('server') }, 'phaser');
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (String(url).endsWith('/context')) return Response.json({ profile: p, projectDir, artifactDir, toolPaths: {}, webCaptureAvailable: true });
    if (String(url).endsWith('/capture')) return Response.json({ status: 'passed', pngBase64: png, width: 1, height: 1 });
    if (String(url).endsWith('/register')) return Response.json(await registerGameVerifyResult(artifactDir, JSON.parse(String(init?.body)).result));
    throw new Error(String(url));
  }));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await runGameCli(['verify', '--project', 'game', '--steps', 'run', '--screenshot', '--viewport', '540x960', '--compare', 'layout.png']);
  expect(log.mock.calls.flat().join('\n')).toMatch(/Comparison with layout\.png: .+\.jpg/);
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  process.exitCode = undefined;
  await runGameCli(['verify', '--project', 'game', '--compare', 'layout.png', '--json']);
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toHaveProperty('error.message', expect.stringMatching(/add --screenshot/));
  expect(process.exitCode).toBe(1);
});

/*
 * 2026-12-17 毒茶 run (D7): asked for a Windows desktop build, the agent wrote
 * `scripts/build-windows.ts` with Electron candidates that climb out of the game into
 * the OpenPixo checkout and copied that electron.exe into the release. The game never
 * declared electron, so the build worked only on that PC. These lines are from it.
 */
const D7_BUILD_SCRIPT = [
  "import path from 'node:path';",
  "import { fileURLToPath } from 'node:url';",
  "const __dirname = path.dirname(fileURLToPath(import.meta.url));",
  "const PROJECT_ROOT = path.resolve(__dirname, '..');",
  "function findElectronDist(): string {",
  "  const candidates: string[] = [path.join(PROJECT_ROOT, 'node_modules', 'electron', 'dist')];",
  "  const pnpmRoots = [",
  "    path.resolve(PROJECT_ROOT, '..', '..', '..', '..', 'OpenPixo', '.claude', 'worktrees', 'ducha-run', 'node_modules', '.pnpm'),",
  "    path.resolve(PROJECT_ROOT, '..', '..', '..', '..', 'OpenPixo', 'node_modules', '.pnpm'),",
  "  ];",
  "  return candidates[0] ?? pnpmRoots[0]!;",
  "}",
].join('\n');

it('fails the check when a game script reaches outside the project folder, naming each place', async () => {
  await mkdir(path.join(projectDir, 'scripts'));
  await writeFile(path.join(projectDir, 'scripts', 'build-windows.ts'), D7_BUILD_SCRIPT);
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
    scripts: { 'build:win': 'node scripts/build-windows.ts', pack: 'node ../../OpenPixo/apps/daemon/dist/cli.js game verify' },
    devDependencies: { electron: 'file:../../OpenPixo/node_modules/electron' },
  }, null, 2));
  await writeFile(path.join(projectDir, 'vite.config.ts'), "export default { build: { outDir: 'C:\\\\Users\\\\someone\\\\OpenPixo\\\\release' } };\n");
  const result = await run(profile({ check: command('envdump'), build: command('ok') }));
  expect(result.status).toBe('failed');
  expect(result.steps.map(step => [step.name, step.status])).toEqual([['check', 'failed']]);
  const message = result.steps[0]!.message ?? '';
  expect(message).toMatch(/outside the project folder/);
  expect(message).toContain('scripts/build-windows.ts:8: ../../../../OpenPixo/.claude/worktrees/ducha-run/node_modules/.pnpm');
  expect(message).toContain('scripts/build-windows.ts:9: ../../../../OpenPixo/node_modules/.pnpm');
  // PROJECT_ROOT itself (`path.resolve(__dirname, '..')` from scripts/) stays inside.
  expect(message).not.toContain('build-windows.ts:4');
  expect(message).toMatch(/package\.json:\d+: \.\.\/\.\.\/OpenPixo\/apps\/daemon\/dist\/cli\.js/);
  expect(message).toMatch(/package\.json:\d+: \.\.\/\.\.\/OpenPixo\/node_modules\/electron/);
  expect(message).toMatch(/vite\.config\.ts:1: C:\\Users\\someone\\OpenPixo\\release/);
  expect(message).toMatch(/exact version/);
  expect((await readFile(path.join(artifactDir, `${result.steps[0]!.logRef}.log`), 'utf8'))).toContain('build-windows.ts:8');
});

// 2026-12-31: the check was red over a note of where a picture came from, and the AI cut the note short to turn it green.
it('passes a game whose data only may name a file elsewhere, and says what to look at', async () => {
  await writeFile(path.join(projectDir, 'portraits.json'), JSON.stringify([{ file: 'art/hero.png', source: 'C:\\Users\\someone\\hero-3.png' }], null, 2));
  const result = await run(profile({ check: command('envdump'), build: command('ok') }));
  expect(result.steps[0]).toMatchObject({ name: 'check', status: 'passed' });
  expect(result.steps[0]!.message).toContain('portraits.json:4: C:\\Users\\someone\\hero-3.png');
  expect(result.steps[0]!.message).toMatch(/leave it as it is/);
});

it('looks for outside paths on build when check is not requested, and not on a run alone', async () => {
  await mkdir(path.join(projectDir, 'scripts'));
  await writeFile(path.join(projectDir, 'scripts', 'build-windows.ts'), D7_BUILD_SCRIPT);
  const build = await run(profile({ check: command('ok'), build: command('ok') }), { steps: ['build'] });
  expect(build.status).toBe('failed');
  expect(build.steps[0]).toMatchObject({ name: 'build', status: 'failed' });
  expect(build.steps[0]!.message).toContain('scripts/build-windows.ts:8');
  const noCommand = await run(profile({}), { steps: ['check'] });
  expect(noCommand.status).toBe('failed');
  expect(noCommand.steps[0]!.message).toContain('scripts/build-windows.ts:8');
});

it('passes a project whose paths stay inside it', async () => {
  await mkdir(path.join(projectDir, 'scripts'));
  await mkdir(path.join(projectDir, 'src', 'scenes'), { recursive: true });
  await writeFile(path.join(projectDir, 'scripts', 'build-windows.ts'), [
    "import path from 'node:path';",
    "const root = path.resolve(import.meta.dirname, '..');",
    "const electron = path.join(root, 'node_modules', 'electron', 'dist');",
    "// Older notes copied from C:\\Users\\someone\\Downloads stay comments.",
    "const out = path.join(root, 'release', '..', 'release');",
  ].join('\n'));
  await writeFile(path.join(projectDir, 'src', 'scenes', 'Title.ts'), [
    "import { COLORS } from '../../game/colors';",
    "this.load.image('bg', '/assets/title/bg.png');",
    "const docs = 'https://phaser.io/home/docs';",
    "const save = 'user://save.json';",
  ].join('\n'));
  await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
    scripts: { 'build:win': 'node scripts/build-windows.ts' }, devDependencies: { electron: '41.3.0' },
  }));
  const result = await run(profile({ check: command('ok') }));
  expect(result.status).toBe('passed');
  expect(result.steps[0]!.message).toBeUndefined();
});

it('lets a project inside a git repository use the rest of that repository, never an absolute path', async () => {
  await mkdir(path.join(root, '.git'));
  await writeFile(path.join(root, 'tsconfig.base.json'), '{}');
  await writeFile(path.join(projectDir, 'tsconfig.json'), JSON.stringify({ extends: '../tsconfig.base.json' }));
  expect((await run(profile({ check: command('ok') }))).status).toBe('passed');
  await writeFile(path.join(projectDir, 'build.ps1'), "Copy-Item 'D:/tools/electron/electron.exe' release\n");
  const result = await run(profile({ check: command('ok') }));
  expect(result.status).toBe('failed');
  expect(result.steps[0]!.message).toContain('build.ps1:1: D:/tools/electron/electron.exe');
});

// 堕天, 2026-12-29: it passed every check, filled half of its owner's screen and was three times too large.
it('tells beside a passed check what players would notice, and keeps it with the result', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n[display]\nwindow/size/viewport_width=1920\nwindow/size/viewport_height=1080\nwindow/stretch/mode="canvas_items"\nwindow/stretch/scale_mode="integer"\n');
  const result = await run(profile({ check: command('ok') }, 'godot'));
  expect(result).toMatchObject({ status: 'passed', shipping: [{ kind: 'window', setting: 'integer' }] });
  expect((await registerGameVerifyResult(artifactDir, result, 'agent')).shipping).toEqual(result.shipping);
  await expect(registerGameVerifyResult(artifactDir, { ...result, shipping: [{ kind: 'other' }] as never })).rejects.toThrow(/shipping/);
});

// night-shop, 2026-12-30: its shop was laid out without a mistake, and the game never opened the file.
it('says beside a passed check that no code loads a map', async () => {
  await writeFile(path.join(projectDir, 'project.godot'), 'config_version=5\n');
  await mkdir(path.join(projectDir, 'maps'));
  await writeFile(path.join(projectDir, 'maps', 'shop.json'), JSON.stringify({ map: 1, name: 'Shop' }));
  const result = await run(profile({ check: command('ok'), build: command('ok') }, 'godot'));
  expect(result.status).toBe('passed');
  expect(result.steps.map(({ message }) => message ?? null)).toEqual([expect.stringContaining('maps/shop.json is not named anywhere'), null]);
  await writeFile(path.join(projectDir, 'main.gd'), 'var map = PixoMap.new("res://maps/shop.json")\n');
  expect((await run(profile({ check: command('ok') }, 'godot'))).steps[0]!.message).toBeUndefined();
});
