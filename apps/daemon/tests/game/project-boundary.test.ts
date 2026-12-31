import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

// 2026-12-31: a developer opened a finished game of their own. Its catalogue says where each picture came from, nothing loads
// that, and the check was red from the first minute. The AI turned it green by cutting those records short.
describe('a path in a data file', () => {
  const save = async (file: string, content: string | object) => {
    await mkdir(path.dirname(path.join(projectDir, file)), { recursive: true });
    await writeFile(path.join(projectDir, file), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  };
  const cache = 'C:\\Users\\someone\\pictures\\hero-3.png';
  const found = async (unsure = false) => (await findOutsideProjectReferences(projectDir)).filter(each => Boolean(each.unsure) === unsure).map(({ file, reference }) => `${file} ${reference}`);

  it('is no fault when no code of the game reads that entry, in a Godot game and in a web game', async () => {
    await save('content/portraits.json', { hero: { file: 'art/hero.png', source_cache_path: cache, 'made-from': cache, '来源(图)': cache } });
    await save('scripts/portraits.gd', 'var picture = load("res://" + entry["file"])\n');
    await save('tests/test_portraits.gd', 'check(not entry.has("source_cache_path"))\n');
    await save('public/assets/credits.json', [{ name: 'hero', madeFrom: [cache, '/home/someone/refs/a.png', '../../../refs/b.png'] }]);
    await save('src/main.ts', "this.load.image('hero', 'assets/hero.png');\n");
    expect(await found()).toEqual([]);
  });

  // Nobody names "tree" beside a list that is walked through as a whole, and such a game works on one computer only.
  it('is told without a fault when nobody can tell whether the game walks through the whole list', async () => {
    await save('public/assets.json', { hero: 'assets/hero.png', tree: 'C:/Users/someone/tree.png' });
    await save('src/main.ts', "for (const [key, file] of Object.entries(assets)) this.load.image(key, file);\nthis.add.image(0, 0, 'hero');\n");
    await save('catalogue.json', { oak: '/home/someone/oak.png' });
    await save('main.gd', 'for id in catalogue: load(catalogue[id])\n');
    expect(await found()).toEqual([]);
    expect(await found(true)).toEqual(['catalogue.json /home/someone/oak.png', 'public/assets.json C:/Users/someone/tree.png']);
  });

  it('never hides a fault behind a long list of records', async () => {
    await save('a-sources.json', Array.from({ length: 50 }, (_, i) => ({ madeFrom: `C:/pictures/${i}.png` })));
    await save('src/pack.ts', "spawn('C:/Tools/pack.exe');\n");
    expect(await found()).toEqual(['src/pack.ts C:/Tools/pack.exe']);
    expect((await found(true)).length).toBeGreaterThan(0);
  });

  it('is a fault when the code reads that entry', async () => {
    await save('content/music.json', { title: { song: cache } });
    await save('scripts/music.gd', 'var stream = load(music["title"]["song"])\n');
    await save('public/levels.json', { levels: [{ backgrounds: ['/home/someone/refs/a.png'] }] });
    await save('src/levels.ts', 'for (const file of level.backgrounds) load(file);\n');
    expect(await found()).toEqual([`content/music.json ${cache}`, 'public/levels.json /home/someone/refs/a.png']);
  });

  it('is a fault where a tool reads the file, and where nobody can tell what it is', async () => {
    await save('package.json', { scripts: { pack: 'C:/Tools/pack.exe' } });
    await save('tsconfig.app.json', { extends: 'C:/shared/tsconfig.json' });
    await save('app.config.json', { icon: '/home/someone/icon.ico' });
    await save('data/broken.json', `{ "source": "${cache.replaceAll('\\', '\\\\')}",\n`);
    expect(await found()).toEqual(['app.config.json /home/someone/icon.ico', 'package.json C:/Tools/pack.exe', 'tsconfig.app.json C:/shared/tsconfig.json', `data/broken.json ${cache}`]);
  });
});

it('does not take a list of dot entries for a path', async () => {
  await writeFile(path.join(projectDir, 'scan.ts'), "const skip = ['.', '..'];\nconst up = path.resolve(here, '..');\n");
  expect(await findOutsideProjectReferences(projectDir)).toEqual([]);
});
