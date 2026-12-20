import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { findOutsideProjectReferences } from '../../src/game/project-boundary.js';

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../game-templates');
let root: string, projectDir: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'op-boundary-'));
  projectDir = path.join(root, 'game');
  await mkdir(projectDir);
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('finds nothing in the shipped starters', async () => {
  const starters = (await readdir(TEMPLATES, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  expect(starters.length).toBeGreaterThan(3);
  for (const starter of starters) {
    expect(await findOutsideProjectReferences(path.join(TEMPLATES, starter, 'files')), starter).toEqual([]);
  }
});

it('leaves build output, dependencies, dot folders and user-set Godot export paths alone', async () => {
  for (const dir of ['node_modules/electron', 'dist', 'dist-desktop/assets', 'release', '.pixo-skills/x']) {
    await mkdir(path.join(projectDir, dir), { recursive: true });
    await writeFile(path.join(projectDir, dir, 'index.js'), "require('../../../../OpenPixo/node_modules/electron');\n");
  }
  await writeFile(path.join(projectDir, 'export_presets.cfg'), 'export_path="C:/Users/someone/Desktop/game.exe"\n');
  await writeFile(path.join(projectDir, 'pnpm-lock.yaml'), "  electron: link:../../OpenPixo/node_modules/electron\n");
  expect(await findOutsideProjectReferences(projectDir)).toEqual([]);
});

it('reads a Steam build script relative to its own folder', async () => {
  await mkdir(path.join(projectDir, 'steam'));
  await writeFile(path.join(projectDir, 'steam', 'app_build.vdf'), '"AppBuild"\n{\n\t"ContentRoot" "..\\\\build\\\\windows"\n\t"BuildOutput" "..\\\\build\\\\steampipe_out"\n}\n');
  expect(await findOutsideProjectReferences(projectDir)).toEqual([]);
  await writeFile(path.join(projectDir, 'app_build.vdf'), '"AppBuild"\n{\n\t"ContentRoot" "..\\\\build\\\\windows"\n}\n');
  expect(await findOutsideProjectReferences(projectDir)).toEqual([{ file: 'app_build.vdf', line: 3, reference: '../build/windows' }]);
});

it('does not take a list of dot entries for a path', async () => {
  await writeFile(path.join(projectDir, 'scan.ts'), "const skip = ['.', '..'];\nconst up = path.resolve(here, '..');\n");
  expect(await findOutsideProjectReferences(projectDir)).toEqual([]);
});
