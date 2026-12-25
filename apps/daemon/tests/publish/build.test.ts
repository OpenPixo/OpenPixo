import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EngineProfile, GameInstallDepsResult } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runProjectBuild, type ProjectBuildInput } from '../../src/publish/build.js';

let root: string, projectDir: string, argsFile: string;

/** Package managers that only write down what they were asked to run. */
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-build-'));
  projectDir = path.join(root, 'game');
  argsFile = path.join(root, 'args.json');
  await mkdir(path.join(projectDir, 'node_modules'), { recursive: true });
  const script = path.join(root, 'tool.cts');
  await writeFile(script, `require('node:fs').writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));`);
  for (const name of ['npm', 'pnpm']) {
    await writeFile(tool(name), process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  }
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const tool = (name: string) => path.join(root, process.platform === 'win32' ? `${name}.cmd` : name);
const manifest = (build: string, extra: object = {}) => writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: { build }, ...extra }));
async function build(manager: 'npm' | 'pnpm', options: Partial<ProjectBuildInput> = {}): Promise<string[]> {
  const profile = { engine: 'phaser', commands: { build: { argv: [manager, 'run', 'build'], cwd: '.', timeoutMs: 5000 } } } as unknown as EngineProfile;
  if (manager === 'pnpm') await writeFile(path.join(projectDir, 'pnpm-lock.yaml'), '');
  await runProjectBuild({ profile, projectDir, resolveTool: name => name === 'node' ? process.execPath : name === 'npm' || name === 'pnpm' ? tool(name) : null, ...options });
  return JSON.parse(await readFile(argsFile, 'utf8')) as string[];
}

// 2026-12-25: the ZIP "for hosting" asked for /assets/… and stayed blank on itch.io, which serves a game from a subfolder.
it('builds a ZIP with paths that also work in a subfolder', async () => {
  await manifest('tsc --noEmit && vite build --configLoader native');
  expect(await build('npm', { relativePaths: true })).toEqual(['run', 'build', '--', '--base', './']);
  expect(await build('npm')).toEqual(['run', 'build']);
  expect(await build('pnpm', { relativePaths: true })).toEqual(['run', 'build', '--base', './']);
  for (const own of ['vite build --base ./', 'vite build --base=/play/', 'vite build && node scripts/pack.js', 'webpack']) {
    await manifest(own);
    expect(await build('npm', { relativePaths: true }), own).toEqual(['run', 'build']);
  }
});

it('installs missing packages the way Run does before it builds', async () => {
  await manifest('vite build', { devDependencies: { vite: '7.0.0' } });
  const installPackages = vi.fn(async (): Promise<GameInstallDepsResult> => ({ status: 'installed' }));
  expect(await build('npm', { installPackages })).toEqual(['run', 'build']);
  expect(installPackages).toHaveBeenCalledOnce();
  await mkdir(path.join(projectDir, 'node_modules', 'vite'));
  await build('npm', { installPackages });
  expect(installPackages).toHaveBeenCalledOnce();
});

it('says to press Run when the packages cannot be installed, with what the install printed', async () => {
  await manifest('vite build', { devDependencies: { vite: '7.0.0' } });
  const failed = async (): Promise<GameInstallDepsResult> => ({ status: 'failed', reasonCode: 'INSTALL_FAILED', logTail: '\x1b[31mnpm error network\x1b[39m\n' });
  const problem = { packagesMissing: true, message: "The game's packages are not installed. Press Run once, or run npm install in the game folder, then publish again.\nnpm error network" };
  await expect(build('npm', { installPackages: failed })).rejects.toMatchObject(problem);
  await expect(build('npm')).rejects.toMatchObject({ packagesMissing: true });
  await expect(build('npm', { installPackages: failed, stillHolds: () => false })).rejects.toMatchObject({ packagesMissing: false, message: expect.stringContaining('approval changed') });
  await expect(build('npm', { resolveTool: () => null })).rejects.toMatchObject({ packagesMissing: true, message: expect.stringContaining('Node.js') });
});
