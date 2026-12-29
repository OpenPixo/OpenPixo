import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { EngineProfile } from '@openpixo/contracts';
import { freezeGame, frozenGameDir, gameFrozenDir, removeRunFrozenGames } from '../../src/game/frozen-copy.js';
import { registerGameVerifyResult, stageReplayPassed } from '../../src/game/verify-store.js';

/**
 * A worker that plays the game while the main agent goes on editing it needs a version that
 * holds still. The packages are the risky part: they are shared with the real game.
 */
let root: string, projectDir: string, frozenDir: string;
const profile = (engine: string) => ({ engine, commands: {}, languages: [], assetRoots: [], evidence: [], confidence: 'verified', importMetadata: 'none' }) as unknown as EngineProfile;
const put = async (file: string, text: string) => { const full = path.join(projectDir, file); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, text); };
const freeze = (runId = 'run-1', engine = 'phaser') => freezeGame({ profile: profile(engine), projectDir, frozenDir, runId });

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'pixo-frozen-')));
  projectDir = path.join(root, 'game'); frozenDir = gameFrozenDir(path.join(root, 'artifacts'), 'p1');
  await put('src/main.ts', 'export const speed = 1;');
  await put('.env', 'VITE_LEVEL=1');
  // The way pnpm lays packages out: a store, and a link to it for each package the game names.
  await put('node_modules/.pnpm/phaser@3/node_modules/phaser/index.js', 'phaser');
  await put('node_modules/.bin/vite.CMD', 'shim');
  await put('node_modules/.vite/deps/phaser.js', 'cache of the running game');
  await symlink(path.join(projectDir, 'node_modules/.pnpm/phaser@3/node_modules/phaser'), path.join(projectDir, 'node_modules/phaser'), 'junction');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('keeps the version it was made from while the game changes', async () => {
  const { id, dir, files } = await freeze();
  await put('src/main.ts', 'export const speed = ;');
  expect(await readFile(path.join(dir, 'src/main.ts'), 'utf8')).toBe('export const speed = 1;');
  expect(await readFile(path.join(dir, '.env'), 'utf8')).toBe('VITE_LEVEL=1');
  expect(files).toBe(2);
  expect(await frozenGameDir(frozenDir, id)).toBe(dir);
});

it('has the packages at its own path, without the cache of the running game', async () => {
  const { dir } = await freeze();
  const module = path.join(dir, 'node_modules/phaser/index.js');
  expect(await readFile(module, 'utf8')).toBe('phaser');
  // A web server refuses files whose real path is outside the game it serves.
  expect((await realpath(module)).startsWith(dir + path.sep)).toBe(true);
  expect(existsSync(path.join(dir, 'node_modules/.bin/vite.CMD'))).toBe(true);
  expect(existsSync(path.join(dir, 'node_modules/.vite'))).toBe(false);
});

// Windows starts no program whose path is longer than 259 characters: the check then says the bundler is missing.
it.skipIf(process.platform !== 'win32')('starts the programs the game itself can start, in a data folder as deep as an installed one', async () => {
  const data = path.join(root, '-'.repeat(Math.max(1, 99 - root.length)));
  projectDir = path.join(data, 'projects', '00000000-0000-4000-8000-000000000000');
  frozenDir = gameFrozenDir(path.join(data, 'artifacts'), 'p1');
  const program = 'node_modules/.pnpm/@esbuild+win32-x64@0.25.12/node_modules/@esbuild/win32-x64/esbuild.exe';
  await put(program, '');
  await copyFile(path.join(process.env.SystemRoot!, 'System32', 'whoami.exe'), path.join(projectDir, program));
  const { dir } = await freeze();
  expect(spawnSync(path.join(projectDir, program)).error).toBeUndefined();
  expect(spawnSync(path.join(dir, program)).error).toBeUndefined();
});

it('leaves out version control, staged skills, build output and signing keys', async () => {
  for (const file of ['.git/HEAD', '.pixo-skills/a/SKILL.md', 'dist/index.html', 'release.keystore', '.npmrc', 'src/dist/keep.ts']) await put(file, 'x');
  const { dir } = await freeze();
  for (const file of ['.git', '.pixo-skills', 'dist', 'release.keystore', '.npmrc']) expect(existsSync(path.join(dir, file)), file).toBe(false);
  expect(existsSync(path.join(dir, 'src/dist/keep.ts'))).toBe(true);
});

it('deletes only the copy when the run ends, never the packages of the game', async () => {
  const outside = path.join(root, 'shared-package');
  await mkdir(outside); await writeFile(path.join(outside, 'index.js'), 'shared');
  await symlink(outside, path.join(projectDir, 'node_modules/shared'), 'junction');
  const mine = await freeze('run-1'), other = await freeze('run-2');
  expect(await readFile(path.join(mine.dir, 'node_modules/shared/index.js'), 'utf8')).toBe('shared');
  await removeRunFrozenGames(frozenDir, 'run-1');
  expect(existsSync(mine.dir)).toBe(false);
  expect(existsSync(other.dir)).toBe(true);
  for (const file of ['node_modules/phaser/index.js', 'node_modules/.pnpm/phaser@3/node_modules/phaser/index.js', 'node_modules/.vite/deps/phaser.js', 'src/main.ts']) {
    expect((await stat(path.join(projectDir, file))).isFile(), file).toBe(true);
  }
  expect(await readFile(path.join(outside, 'index.js'), 'utf8')).toBe('shared');
});

it('keeps the last two copies of a run and clears what a crashed run left', async () => {
  const crashed = await freeze('run-0');
  const old = new Date(Date.now() - 48 * 3600_000);
  await utimes(crashed.dir, old, old);
  const made = [];
  for (let i = 0; i < 3; i++) {
    const copy = await freeze();
    await utimes(copy.dir, new Date(Date.now() - (3 - i) * 60_000), new Date(Date.now() - (3 - i) * 60_000));
    made.push(copy);
  }
  expect(made.map(copy => existsSync(copy.dir))).toEqual([false, true, true]);
  expect(existsSync(crashed.dir)).toBe(false);
  await expect(frozenGameDir(frozenDir, made[0]!.id)).rejects.toThrow('game freeze');
});

it('refuses links in the game, other engines and made-up names', async () => {
  await expect(freeze('run-1', 'unity')).rejects.toThrow('web games and Godot');
  await expect(frozenGameDir(frozenDir, '../../game')).rejects.toThrow('No such frozen copy');
  await symlink(root, path.join(projectDir, 'assets'), 'junction');
  await expect(freeze()).rejects.toThrow('without links: assets');
});

// The checker plays an older version. Its pass must not finish a stage whose code has changed since,
// and its pictures must not replace what the game view shows for the game as it is.
it('counts nothing played on a copy as proof for the game itself', async () => {
  const { id } = await freeze();
  const dir = path.join(root, 'verify');
  const frame = '11111111-1111-4111-8111-111111111111';
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${frame}.png`), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWMwTpsJAAICATMDms/iAAAAAElFTkSuQmCC', 'base64'));
  await writeFile(path.join(dir, `${frame}.log`), '');
  const step = { name: 'run', argv: ['vite'], status: 'passed', durationMs: 5, exitCode: 0, timedOut: false, logRef: frame };
  const played = { status: 'passed', steps: [step], screenshots: [{ ref: frame }], missingTools: [],
    playtest: { completed: true, inputSupported: true, inputReplayed: true, durationMs: 1000, frames: [{ ref: frame, atMs: 900 }], console: [], pageErrors: [], fps: null } };
  const onCopy = await registerGameVerifyResult(dir, { ...played, frozen: id }, 'run-1', 'art/target.png');
  expect(onCopy).toMatchObject({ status: 'passed', frozen: id });
  expect(onCopy.visualReview).toBeUndefined();
  expect(await stageReplayPassed(dir, 'run-1')).toBe(false);
  expect(existsSync(path.join(dir, 'latest-playtest.json'))).toBe(false);
  expect(existsSync(path.join(dir, 'latest-replay.json'))).toBe(false);
  // The same result on the game itself is kept as before.
  await registerGameVerifyResult(dir, played, 'run-1');
  expect(await stageReplayPassed(dir, 'run-1')).toBe(true);
  await expect(registerGameVerifyResult(dir, { ...played, frozen: '../game' }, 'run-1')).rejects.toThrow('Invalid frozen copy');
});
