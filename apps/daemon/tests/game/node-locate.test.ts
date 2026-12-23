import { copyFile, link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { detectEngineProfile } from '../../src/game/engine-detect.js';
import { installGameDependencies, prepareGameDependencyInstall } from '../../src/game/install-deps.js';
import { GameRunManager } from '../../src/game/run.js';
import { gameToolResolver, verifyGame } from '../../src/game/verify.js';

/*
 * 2026-12-23, a source build on Windows: the daemon's PATH held a Node.js without npm, and
 * `C:\Program Files\nodejs`, with a complete Node.js, was not on it. Run said the package
 * manager was missing and sent a user who has Node.js to the Node.js download.
 */
const windows = process.platform === 'win32';
const nodeFile = windows ? 'node.exe' : 'node';
const npmFile = windows ? 'npm.cmd' : 'npm';

let root: string, game: string, data: string, bareNode: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-node-'));
  game = path.join(root, 'my game'); data = path.join(root, 'data'); bareNode = path.join(root, 'bare-node');
  await Promise.all([game, data, bareNode, path.join(root, 'home')].map(dir => mkdir(dir)));
  await placeNode(bareNode);
  // Nothing of this computer's own Node.js may answer: only the folders made here.
  vi.stubEnv('PIXO_AGENT_HOME', path.join(root, 'home'));
  vi.stubEnv('ProgramFiles', path.join(root, 'Program Files'));
  searchPath(bareNode);
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

function searchPath(...dirs: string[]): void {
  const system = process.env.SystemRoot;
  vi.stubEnv('PATH', [...dirs, ...(windows && system ? [path.join(system, 'System32'), path.join(system, 'System32', 'WindowsPowerShell', 'v1.0')] : [])].join(path.delimiter));
}

/** A real Node.js executable, without copying it where a link will do. */
async function placeNode(dir: string): Promise<void> {
  const target = path.join(dir, nodeFile);
  await link(process.execPath, target).catch(() => copyFile(process.execPath, target));
}

/**
 * A complete Node.js folder whose npm records which Node.js and npm a package's own install
 * script reaches: such a script runs through the shell and calls both by name.
 */
async function nodeWithNpm(dir: string): Promise<void> {
  const cli = path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
  await mkdir(path.dirname(cli), { recursive: true });
  await placeNode(dir);
  await writeFile(cli, `const fs = require('node:fs'); const { execSync } = require('node:child_process');
if (process.argv[2] === '--version') { console.log(__dirname); process.exit(0); }
const say = command => execSync(command, { encoding: 'utf8' }).trim();
fs.writeFileSync('seen.json', JSON.stringify({ own: process.execPath, node: say('node -p process.execPath'), npm: say('npm --version') }));
if (process.argv[2] === 'install') fs.mkdirSync('node_modules', { recursive: true });
if (process.argv[3] === 'dev') require('node:http').createServer((_req, res) => res.end('game')).listen(Number(process.env.PORT), '127.0.0.1',
  () => console.log('Local: http://127.0.0.1:' + process.env.PORT + '/'));`);
  await writeFile(path.join(dir, npmFile), windows
    ? '@echo off\r\n"%~dp0node.exe" "%~dp0node_modules\\npm\\bin\\npm-cli.js" %*\r\n'
    : `#!/bin/sh\nexec "${path.join(dir, nodeFile)}" "${cli}" "$@"\n`, { mode: 0o755 });
}

/** Which Node.js folder npm itself, a script's \`node\` and a script's \`npm\` came from. */
async function foldersSeen(): Promise<{ own: string; node: string; npm: string }> {
  const seen = JSON.parse(await readFile(path.join(game, 'seen.json'), 'utf8')) as Record<'own' | 'node' | 'npm', string>;
  return { own: path.dirname(path.normalize(seen.own)), node: path.dirname(path.normalize(seen.node)), npm: path.resolve(seen.npm, '..', '..', '..') };
}
/** The plan's Node.js folder and command; Windows spells a found file as PATHEXT does (node.EXE). */
async function plan(): Promise<{ status: string; packageManager?: string | undefined; node?: string; manager?: string }> {
  const { status, packageManager, node, executable } = await prepareGameDependencyInstall(game, gameToolResolver());
  return { status, packageManager, ...(node ? { node: path.dirname(node) } : {}), ...(executable ? { manager: path.dirname(executable) } : {}) };
}
const profile = (commands: EngineProfile['commands']): EngineProfile => ({ detectorVersion: 1, engine: 'phaser', confidence: 'certain', evidence: [],
  languages: [], assetRoots: [], importMetadata: 'none', tools: [], detectedAt: 0, commands });
const script = (name: string) => ({ argv: ['npm', 'run', name], cwd: '.', timeoutMs: 15_000 });

describe.runIf(windows)('a complete Node.js in the Windows installer\'s folder, off PATH', () => {
  let installed: string;
  beforeEach(async () => { installed = path.join(root, 'Program Files', 'nodejs'); await nodeWithNpm(installed); });

  it('installs, runs and checks the game with it when the Node.js on PATH has no npm', async () => {
    const all = { own: installed, node: installed, npm: installed };
    const result = await installGameDependencies(game, data, gameToolResolver());
    expect(result, result.logTail).toMatchObject({ status: 'installed', packageManager: 'npm' });
    // One Node.js for npm, for the packages' scripts and for the game: never npm from one and node from another.
    expect(await foldersSeen()).toEqual(all);
    await rm(path.join(game, 'seen.json'));

    const runs = new GameRunManager(data);
    try {
      await runs.start('game', async () => ({ profile: profile({ run: script('dev') }), projectDir: game, resolveTool: gameToolResolver() }));
      await vi.waitFor(() => expect(runs.status('game').status, JSON.stringify(runs.status('game'))).toBe('running'), { timeout: 10_000 });
      expect(await foldersSeen()).toEqual(all);
    } finally { await runs.dispose(); }
    await rm(path.join(game, 'seen.json'));

    expect(await verifyGame({ profile: profile({ check: script('check') }), projectDir: game, artifactDir: path.join(data, 'artifacts'),
      request: { steps: ['check'] }, resolveTool: gameToolResolver() })).toMatchObject({ status: 'passed' });
    expect(await foldersSeen()).toEqual(all);
  });

  it('is found when no Node.js is on PATH at all', async () => {
    searchPath();
    expect(await plan()).toEqual({ status: 'ready', packageManager: 'npm', node: installed, manager: installed });
  });

  it('is reported as found in the game\'s engine details', async () => {
    await writeFile(path.join(game, 'package.json'), JSON.stringify({ dependencies: { phaser: '3.90.0' }, scripts: { dev: 'vite' } }));
    await writeFile(path.join(game, 'index.html'), '');
    expect(detectEngineProfile(game).tools).toEqual([{ id: 'npm', resolved: true, source: 'path' }]);
  });

  it('leaves a game alone whose own package manager is on PATH', async () => {
    const pnpm = path.join(root, 'pnpm'); await mkdir(pnpm);
    await writeFile(path.join(pnpm, 'pnpm.cmd'), '@echo off\r\n');
    searchPath(bareNode, pnpm);
    await writeFile(path.join(game, 'package.json'), JSON.stringify({ packageManager: 'pnpm@10.33.2' }));
    expect(await plan()).toEqual({ status: 'ready', packageManager: 'pnpm', node: bareNode, manager: pnpm });
  });

  it.each([['node.exe'], ['node_modules']])('is not used when an uninstall left it without %s', async missing => {
    await rm(path.join(installed, missing), { recursive: true });
    expect(gameToolResolver()('npm')).toBeNull();
    expect(await prepareGameDependencyInstall(game, gameToolResolver())).toMatchObject({ status: 'failed', reasonCode: 'NPM_MISSING' });
    searchPath();
    expect(await prepareGameDependencyInstall(game, gameToolResolver())).toMatchObject({ status: 'failed', reasonCode: 'NODE_MISSING' });
  });
});

it('finds npm beside the Node.js that a link on PATH points to', async context => {
  const real = path.join(root, 'node-24', 'bin'), links = path.join(root, 'links');
  await nodeWithNpm(real); await mkdir(links);
  // Windows lets only some accounts make links.
  try { await symlink(path.join(real, nodeFile), path.join(links, nodeFile), 'file'); } catch { context.skip(); }
  searchPath(links);
  expect(gameToolResolver()('npm')).toBe(path.join(real, npmFile));
});

it('keeps using the npm on PATH', async () => {
  const onPath = path.join(root, 'on-path');
  await nodeWithNpm(onPath);
  if (windows) await nodeWithNpm(path.join(root, 'Program Files', 'nodejs'));
  searchPath(onPath, bareNode);
  expect(await plan()).toEqual({ status: 'ready', packageManager: 'npm', node: onPath, manager: onPath });
});
