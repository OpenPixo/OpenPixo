import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, realpath, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { GameEngineId, GameTemplateSummary } from '@openpixo/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { copyGameTemplate, copyGameTemplateInto, defaultGameParentDir, listGameTemplates, resolveGameTemplateCover } from '../../src/game/templates.js';
import { discoverGameTuning, setGameTuningValue } from '../../src/game/tuning.js';

const templatesRoot = fileURLToPath(new URL('../../../../game-templates/', import.meta.url));

it.runIf(process.platform === 'win32')('keeps the Windows default game location stable under a nested launcher profile', async () => {
  const documents = path.join(userInfo().homedir, 'Documents');
  const profile = path.join(documents, 'workspace', 'temporary-home');
  vi.stubEnv('USERPROFILE', profile);
  vi.stubEnv('PIXO_SANDBOX_MODE', undefined);
  // Force the fallback without relying on this machine's redirected known folders.
  vi.stubEnv('PATH', '');
  try {
    expect(await defaultGameParentDir()).toBe(path.join(documents, 'OpenPixo Games'));
    vi.stubEnv('PIXO_SANDBOX_MODE', '1');
    expect(await defaultGameParentDir()).toBe(path.join(profile, 'Documents', 'OpenPixo Games'));
  } finally { vi.unstubAllEnvs(); }
});

it.each([
  ['platformer', 'side-2d'], ['survival-craft', 'isometric-2d'],
] as const)('plays the copied %s rules using just the selected SDK sources', async (genre, perspective) => {
  const target = await copyGameTemplate(templatesRoot, {
    parentDir: await parent(), name: 'new-kit', templateId: 'phaser3-vite',
    setup: { genre, perspective, modules: genre === 'survival-craft' ? ['quests'] : [] },
  });
  const { modules } = JSON.parse(await readFile(path.join(target, 'src/openpixo-view.json'), 'utf8'));
  expect(modules).toContain(genre);
  // PowerShell 5.1 emits a BOM on UTF-8 edits.
  const config = path.join(target, 'src/openpixo-view.json');
  await writeFile(config, '\uFEFF' + await readFile(config, 'utf8'));
  const { stdout } = await promisify(execFile)(process.execPath, ['checks/view.ts'], { cwd: target });
  expect(stdout).toContain('Phaser view checks passed');
});

it.each(['action-rpg', 'roguelike'])('ships the resolved %s dependencies and requested helpers exactly once', async genre => {
  const dir = await copyGameTemplate(templatesRoot, {
    parentDir: await parent(), name: 'kit', templateId: 'phaser3-vite',
    setup: { perspective: 'isometric-2d', genre, modules: ['quests', 'crafting'] },
  });
  const { modules } = JSON.parse(await readFile(path.join(dir, 'src/openpixo-view.json'), 'utf8')) as { modules: string[] };
  expect(modules).toContain('action-rpg');
  expect(modules).toEqual(expect.arrayContaining(['map', 'controller', 'inventory', 'loot', 'abilities', 'enemy-ai', 'persistence', 'quests', 'crafting']));
  expect(modules.includes('runs')).toBe(genre === 'roguelike');
  expect(modules.includes('dungeon')).toBe(genre === 'roguelike');
  expect(await readdir(path.join(dir, 'src/openpixo')).then(files => files.sort())).toEqual(modules.map(id => id + '.ts').sort());
});

it('rejects unsupported helper requests before copying a scaffold into an empty project', async () => {
  const dir = await parent();
  const template = (await listGameTemplates(templatesRoot)).find(item => item.id === 'phaser3-story')!;
  await expect(copyGameTemplateInto(templatesRoot, template, dir, { modules: ['loot'] })).rejects.toThrow(/phaser3-vite/);
  expect(await readdir(dir)).toEqual([]);
});

it.each([
  ['phaser3-vite', 'isometric-2d'],
  ['threejs-vite', 'isometric-3d'],
] as const)('configures the %s camera and copies only requested gameplay helpers', async (templateId, perspective) => {
  const dir = await copyGameTemplate(templatesRoot, {
    parentDir: await parent(), name: 'configured', templateId,
    setup: { perspective, notes: 'private design notes', architecture: { world: 'rooms', combat: 'active', progression: 'loot' } },
  });
  const config = JSON.parse(await readFile(path.join(dir, 'src/openpixo-view.json'), 'utf8'));
  expect(config).toEqual({ perspective, modules: ['map', 'combat', 'equipment'] });
  const helpers = path.join(dir, 'src/openpixo');
  expect((await readdir(helpers)).sort()).toEqual(['combat.ts', 'equipment.ts', 'map.ts']);
  for (const name of ['map', 'combat', 'equipment']) {
    expect(await readFile(path.join(helpers, name + '.ts'), 'utf8'))
      .toBe(await readFile(path.join(templatesRoot, '../game-sdk/openpixo-gameplay', name + '.ts'), 'utf8'));
  }
});

it.each([
  ['phaser3-vite', 'deckbuilder', 'ui-2d', 'deckbuilder'],
  ['phaser3-vite', 'tower defense', 'top-down-2d', 'tower-defense'],
  ['phaser3-vite', 'farming and life sim', 'isometric-2d', 'farming'],
  ['phaser3-vite', 'turn-based RPG', 'ui-2d', 'rpg'],
  ['phaser3-vite', 'turn-based tactics', 'isometric-2d', 'tactics'],
  ['phaser3-vite', 'management simulator', 'ui-2d', 'management'],
  ['threejs-vite', 'horror', 'first-person-3d', 'exploration'],
  ['threejs-vite', 'exploration', 'third-person-3d', 'exploration'],
  ['threejs-vite', 'racing', 'third-person-3d', 'racing'],
] as const)('configures %s for %s with only its matching kit', async (templateId, genre, perspective, module) => {
  const target = await copyGameTemplate(templatesRoot, {
    parentDir: await parent(), name: 'kit', templateId, setup: { genre, perspective, pitch: 'private text' },
  });
  expect(JSON.parse(await readFile(path.join(target, 'src/openpixo-view.json'), 'utf8')))
    .toEqual({ perspective, modules: [module] });
  expect(await readdir(path.join(target, 'src/openpixo'))).toEqual([module + '.ts']);
  expect(await readFile(path.join(target, 'src/openpixo', module + '.ts'), 'utf8'))
    .toBe(await readFile(path.join(templatesRoot, '../game-sdk/openpixo-gameplay', module + '.ts'), 'utf8'));
});

it('scaffolds into an empty project using the same selection as the template preview', async () => {
  const target = await parent();
  const template = (await listGameTemplates(templatesRoot)).find(item => item.id === 'phaser3-vite')!;
  await copyGameTemplateInto(templatesRoot, template, target, {
    genre: 'tower-defense', perspective: 'top-down-2d',
    architecture: { world: 'board', combat: 'auto', progression: 'run-upgrades' },
  });
  const modules = ['map', 'combat', 'progression', 'tower-defense'];
  expect(JSON.parse(await readFile(path.join(target, 'src/openpixo-view.json'), 'utf8')))
    .toEqual({ perspective: 'top-down-2d', modules });
  expect((await readdir(path.join(target, 'src/openpixo'))).sort()).toEqual(modules.map(id => id + '.ts').sort());
});

it('leaves no target behind when the SDK cannot supply a requested module', async () => {
  const parentDir = await parent();
  await expect(copyGameTemplate(templatesRoot, {
    parentDir, name: 'unavailable', templateId: 'phaser3-vite',
    setup: { architecture: { world: 'rooms' } },
  }, undefined, undefined, path.join(parentDir, 'missing-sdk'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await readdir(parentDir)).toEqual([]);
});

it('allows a noncombat project to request only progression without inventing a camera', async () => {
  const dir = await copyGameTemplate(templatesRoot, {
    parentDir: await parent(), name: 'progression', templateId: 'phaser3-vite',
    setup: { architecture: { combat: 'none', progression: 'run-upgrades' } },
  });
  expect(JSON.parse(await readFile(path.join(dir, 'src/openpixo-view.json'), 'utf8')))
    .toEqual({ perspective: null, modules: ['progression'] });
  expect(await readdir(path.join(dir, 'src/openpixo'))).toEqual(['progression.ts']);
});
const scratch: string[] = [];
async function parent() {
  const dir = await mkdtemp(path.join(tmpdir(), 'openpixo-template-'));
  scratch.push(dir);
  return dir;
}
afterEach(async () => {
  for (const dir of scratch.splice(0)) await rm(dir, { recursive: true, force: true });
});

it('lists the shipped templates with English and Chinese metadata', async () => {
  const templates = await listGameTemplates(templatesRoot);
  expect(templates.map(({ id, engine }) => ({ id, engine }))).toEqual([
    { id: 'godot4-2d', engine: 'godot' },
    { id: 'godot4-3d', engine: 'godot' },
    { id: 'godot4-story', engine: 'godot' },
    { id: 'phaser3-sample-platformer', engine: 'phaser' },
    { id: 'phaser3-story', engine: 'phaser' },
    { id: 'phaser3-survivors', engine: 'phaser' },
    { id: 'phaser3-vite', engine: 'phaser' },
    { id: 'threejs-vite', engine: 'threejs' },
  ]);
  for (const template of templates) {
    for (const field of ['name', 'description', 'nameZhCN', 'descriptionZhCN'] as const) {
      expect(template[field]?.trim(), `${template.id}.${field}`).toBeTruthy();
    }
    expect(template.coverUrl, `${template.id}.coverUrl`).toBe(`/api/game-templates/${template.id}/cover`);
    expect(template.perspectives?.length, `${template.id}.perspectives`).toBeGreaterThan(0);
  }
  expect(templates.find(template => template.id === 'phaser3-sample-platformer')).toMatchObject({
    name: 'Sample: pixel platformer', nameZhCN: '示例：像素平台跳跃',
    description: 'A complete pixel platformer with coins, platforms, a goal flag, and original art and sound. No generation key needed.',
    descriptionZhCN: '完整的像素平台跳跃小游戏，包含金币、平台、终点旗帜及原创图像和音效，无需配置生成密钥。',
  });
});

it('lists the genres a kit is for, and refuses a manifest with malformed genres', async () => {
  const root = await parent();
  const write = async (id: string, genres: unknown) => {
    await mkdir(path.join(root, id, 'files'), { recursive: true });
    await writeFile(path.join(root, id, 'template.json'), JSON.stringify({ id, name: id, engine: 'godot', description: id, genres }));
  };
  await write('kit', ['visual-novel', 'life-sim']);
  expect((await listGameTemplates(root)).map(({ id, genres }) => ({ id, genres }))).toEqual([{ id: 'kit', genres: ['visual-novel', 'life-sim'] }]);
  for (const genres of [[], ['Visual Novel'], 'visual-novel', [3]]) {
    await write('kit', genres);
    await expect(listGameTemplates(root), JSON.stringify(genres)).rejects.toThrow('Invalid game template: kit');
  }
});

it('validates perspective and architecture declarations, allowing older manifests to omit them', async () => {
  const root = await parent();
  await mkdir(path.join(root, 'kit', 'files'), { recursive: true });
  const write = (extra: object) => writeFile(path.join(root, 'kit', 'template.json'), JSON.stringify({
    id: 'kit', name: 'A kit', engine: 'godot', description: 'A starter', ...extra,
  }));
  await write({});
  expect((await listGameTemplates(root))[0]).not.toHaveProperty('perspectives');
  const profile = { perspectives: ['isometric-3d'], architecture: { world: 'rooms', combat: 'active', progression: 'loot' } };
  await write(profile);
  expect((await listGameTemplates(root))[0]).toMatchObject(profile);
  for (const extra of [
    { perspectives: [] }, { perspectives: 'side-2d' }, { perspectives: ['unknown'] },
    { perspectives: ['side-2d', 'side-2d'] }, { architecture: { world: 'bogus' } },
    { architecture: { unknown: true } }, { architecture: null },
  ]) {
    await write(extra);
    await expect(listGameTemplates(root), JSON.stringify(extra)).rejects.toThrow('Invalid game template: kit');
  }
});

it('refuses conflicts before creating even the parent directory', async () => {
  const root = await parent();
  await mkdir(path.join(root, 'kit', 'files'), { recursive: true });
  await writeFile(path.join(root, 'kit', 'template.json'), JSON.stringify({
    id: 'kit', name: 'Arena', engine: 'phaser', description: 'A starter', perspectives: ['top-down-2d'],
    architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' },
  }));
  const dir = await parent();
  const input = { parentDir: path.join(dir, 'games'), name: 'wrong', templateId: 'kit', createParent: true };
  for (const setup of [
    { perspective: 'isometric-2d' }, { architecture: { world: 'rooms' } },
    { architecture: { combat: 'active' } }, { architecture: { progression: 'loot' } },
  ] as const) {
    await expect(copyGameTemplate(root, { ...input, setup })).rejects.toMatchObject({ reasonCode: 'INVALID_REQUEST' });
  }
  expect(await readdir(dir)).toEqual([]);
});

it('lists coverUrl only for a template that ships a cover beside files/', async () => {
  const root = await parent();
  for (const id of ['with-png', 'with-webp', 'plain']) {
    await mkdir(path.join(root, id, 'files'), { recursive: true });
    await writeFile(path.join(root, id, 'template.json'), JSON.stringify({ id, name: id, engine: 'phaser', description: id }));
  }
  await writeFile(path.join(root, 'with-png', 'cover.png'), 'png');
  await writeFile(path.join(root, 'with-webp', 'cover.webp'), 'webp');
  await writeFile(path.join(root, 'plain', 'files', 'cover.webp'), 'not a catalog cover');
  expect((await listGameTemplates(root)).map(({ id, coverUrl }) => ({ id, coverUrl }))).toEqual([
    { id: 'plain', coverUrl: undefined },
    { id: 'with-png', coverUrl: '/api/game-templates/with-png/cover' },
    { id: 'with-webp', coverUrl: '/api/game-templates/with-webp/cover' },
  ]);
  expect(await resolveGameTemplateCover(root, 'with-webp')).toEqual({ file: path.join(root, 'with-webp', 'cover.webp'), contentType: 'image/webp' });
  expect(await resolveGameTemplateCover(root, '..')).toBeNull();
  expect(await resolveGameTemplateCover(root, 'plain')).toBeNull();
});

it('copies only project files into a new child directory', async () => {
  const dir = await parent();
  const target = await copyGameTemplate(templatesRoot, { parentDir: dir, name: 'my-game', templateId: 'phaser3-vite' });
  expect(target).toBe(path.join(await realpath(dir), 'my-game'));
  expect(JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8')).dependencies.phaser).toBe('3.90.0');
  expect(await readdir(target)).not.toContain('template.json');
  expect(await readFile(path.join(target, 'src/main.ts'), 'utf8')).toContain('createCursorKeys');
});

it('lets a copied horde survival kit be tuned and checked before installing Phaser', async () => {
  const project = await copyGameTemplate(templatesRoot, { parentDir: await parent(), name: 'orchard', templateId: 'phaser3-survivors' });
  const { parameters, warnings } = await discoverGameTuning(project);
  expect(warnings).toEqual([]);
  const speed = parameters.find(parameter => parameter.key === 'moveSpeed');
  expect(speed).toMatchObject({ source: 'web-json', filePath: 'src/tuning.json' });
  await setGameTuningValue(project, { id: speed!.id, fileHash: speed!.fileHash, value: 260 }, { beforeWrite: async () => {} });
  expect(JSON.parse(await readFile(path.join(project, 'src/tuning.json'), 'utf8')).moveSpeed.value).toBe(260);

  const manifest = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8'));
  expect(manifest.scripts.check).toContain('node src/rules-check.ts');
  const { stdout } = await promisify(execFile)(process.execPath, ['src/rules-check.ts'], { cwd: project, windowsHide: true });
  expect(stdout).toContain('SURVIVORS CHECK passed');
});

it('refuses an existing directory without overwriting it', async () => {
  const dir = await parent();
  await mkdir(path.join(dir, 'existing'));
  await writeFile(path.join(dir, 'existing', 'keep.txt'), 'original');
  await expect(copyGameTemplate(templatesRoot, { parentDir: dir, name: 'existing', templateId: 'godot4-2d' })).rejects.toThrow('Target already exists');
  expect(await readdir(path.join(dir, 'existing'))).toEqual(['keep.txt']);
  expect(await readFile(path.join(dir, 'existing', 'keep.txt'), 'utf8')).toBe('original');
});

it('keeps the notes and ignore list a folder already has, and copies the rest of the starter around them', async () => {
  const dir = await parent();
  const own = { 'AGENTS.md': 'my notes', 'readme.md': 'my game', '.gitignore': 'secret/', '弹弓小巫师.html': '<h1>My design</h1>' };
  for (const [name, text] of Object.entries(own)) await writeFile(path.join(dir, name), text);
  const template = (await listGameTemplates(templatesRoot)).find(item => item.id === 'phaser3-vite')!;
  const { entries: files } = await copyGameTemplateInto(templatesRoot, template, dir);
  expect(files.sort()).toEqual(['VISUALS.md', 'checks', 'index.html', 'package.json', 'src', 'tsconfig.json']);
  for (const [name, text] of Object.entries(own)) expect(await readFile(path.join(dir, name), 'utf8')).toBe(text);
  expect((await readdir(dir)).sort()).toEqual([...Object.keys(own), ...files].sort());
});

/** A starter of a catalogue made up for one test. */
async function madeUp(root: string, id: string, engine: GameEngineId, files: Record<string, string>): Promise<GameTemplateSummary> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, id, 'files', file)), { recursive: true });
    await writeFile(path.join(root, id, 'files', file), text);
  }
  return { id, name: id, engine, description: id };
}

it('takes what Godot wrote beside a starter\'s own pictures and scripts away with them, and tells every file it changed', async () => {
  const root = await parent(), dir = await parent();
  const old = await madeUp(root, 'old', 'godot', { 'project.godot': 'godot', 'README.md': 'both', 'art/icon.png': 'icon', 'art/font.ttf': 'font', 'main.gd': 'code' });
  const next = await madeUp(root, 'next', 'godot', { 'project.godot': 'godot 2', 'README.md': 'both', 'boss.gd': 'code' });
  await copyGameTemplateInto(root, old, dir);
  for (const [file, text] of [['art/icon.png.import', '[remap]\n'], ['art/font.ttf.import', '[remap]\n'], ['main.gd.uid', 'uid://a1\n']] as const) await writeFile(path.join(dir, file), text);
  const changed = new Set<string>();
  const { entries, swapped } = await copyGameTemplateInto(root, next, dir, undefined, undefined, { replaces: old, changed });
  expect(entries.sort()).toEqual(['README.md', 'boss.gd', 'project.godot']);
  expect(swapped.sort()).toEqual(['art/font.ttf', 'art/icon.png', 'boss.gd', 'main.gd', 'project.godot']);
  expect((await readdir(dir)).sort()).toEqual(['README.md', 'boss.gd', 'project.godot']);
  // The same file is in both starters, so it never changed.
  expect([...changed].sort()).toEqual(['art/font.ttf', 'art/font.ttf.import', 'art/icon.png', 'art/icon.png.import', 'boss.gd', 'main.gd', 'main.gd.uid', 'project.godot']);
});

it('changes nothing when the same starter is copied again, the draft of its first screen included', async () => {
  const dir = await parent(), changed = new Set<string>(), visualTarget = 'concept/style-1.png';
  const template = (await listGameTemplates(templatesRoot)).find(item => item.id === 'phaser3-vite')!;
  await copyGameTemplateInto(templatesRoot, template, dir, undefined, undefined, { visualTarget, changed });
  expect(changed).toContain('src/visuals.json');
  expect(await readFile(path.join(dir, 'src/visuals.json'), 'utf8')).toContain(visualTarget);
  changed.clear();
  const again = await copyGameTemplateInto(templatesRoot, template, dir, undefined, undefined, { replaces: template, visualTarget, changed });
  expect(again.entries).toContain('package.json');
  expect(again.swapped).toEqual([]);
  expect([...changed]).toEqual([]);
});

it('tells what it changed before it failed', async () => {
  const root = await parent(), dir = await parent();
  const old = await madeUp(root, 'old', 'threejs', { 'main.ts': 'old' });
  const next = await madeUp(root, 'next', 'phaser', { 'a.ts': 'new', 'notes.md/b.ts': 'new' });
  await copyGameTemplateInto(root, old, dir);
  // A file where the starter needs a folder.
  await writeFile(path.join(dir, 'notes.md'), 'mine');
  const changed = new Set<string>();
  await expect(copyGameTemplateInto(root, next, dir, undefined, undefined, { replaces: old, changed })).rejects.toThrow();
  expect((await readdir(dir)).sort()).toEqual(['a.ts', 'notes.md']);
  expect([...changed].sort()).toEqual(['a.ts', 'main.ts']);
});

it('writes nothing when the folder holds another file of the starter', async () => {
  const dir = await parent();
  await writeFile(path.join(dir, 'VISUALS.md'), 'my look');
  const template = (await listGameTemplates(templatesRoot)).find(item => item.id === 'phaser3-vite')!;
  await expect(copyGameTemplateInto(templatesRoot, template, dir)).rejects.toMatchObject({ reasonCode: 'TARGET_EXISTS', message: expect.stringContaining('VISUALS.md') });
  expect(await readdir(dir)).toEqual(['VISUALS.md']);
});

it('rejects traversal, separators and invalid Windows names before writing', async () => {
  const dir = await parent();
  for (const name of ['', '.', '..', '../escape', 'a/b', 'a\\b', 'a..b', 'C:escape', 'NUL', 'game.']) {
    await expect(copyGameTemplate(templatesRoot, { parentDir: dir, name, templateId: 'phaser3-vite' })).rejects.toThrow('name must');
  }
  await expect(copyGameTemplate(templatesRoot, { parentDir: dir, name: 'game', templateId: '../other' })).rejects.toThrow('Unknown game template');
  expect(await readdir(dir)).toEqual([]);
});

it('runs import policy before creating any files', async () => {
  const dir = await parent();
  await expect(copyGameTemplate(templatesRoot, { parentDir: dir, name: 'game', templateId: 'godot4-3d' },
    async () => { throw new Error('cannot import the data directory'); },
  )).rejects.toThrow('cannot import the data directory');
  expect(await readdir(dir)).toEqual([]);
});

/*
 * 2026-11-11 Sol roguelike run: once the agent added a vite.config, every build and
 * playtest inside Codex's Windows sandbox failed with `Cannot read directory
 * "../../../../../..": Access is denied`, because the default loader bundles the
 * config with esbuild, which walks every parent folder. Reproduced with
 * `codex sandbox -c sandbox_mode="workspace-write" -- node node_modules/vite/bin/vite.js build`;
 * `--configLoader native` built in the same sandbox.
 */
it('starts every Vite starter with the native config loader', async () => {
  for (const { id, engine } of await listGameTemplates(templatesRoot)) {
    if (engine !== 'phaser' && engine !== 'threejs') continue;
    const manifest = JSON.parse(await readFile(path.join(templatesRoot, id, 'files', 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    for (const name of ['dev', 'build', 'preview']) {
      expect(manifest.scripts[name], `${id} ${name}`).toMatch(/\bvite\b[^&]*--configLoader native/);
    }
  }
});

/*
 * B7, 2026-11-19: a game from phaser3-vite held a 191 MB `.pnpm-store/` after a sandboxed
 * install, and a `logs/` folder, and its .gitignore named only node_modules/ and dist/,
 * so both would have been committed and shared with the game. Every starter ignores the
 * caches a package manager or a run can leave, and OpenPixo's own version history.
 * The Windows version for a friend put 394 files under "Changes" (r2 of the test games, 2026-12-30).
 */
it('ignores package stores, logs and OpenPixo bookkeeping in every starter', async () => {
  const templates = await listGameTemplates(templatesRoot);
  expect(templates.length).toBeGreaterThan(0);
  for (const { id } of templates) {
    const ignored = (await readFile(path.join(templatesRoot, id, 'files', '.gitignore'), 'utf8')).split(/\r?\n/u).map(line => line.trim());
    for (const entry of ['.pnpm-store/', 'logs/', '.file-versions/', ...(ignored.includes('dist/') ? ['dist-desktop/', 'release/'] : [])]) expect(ignored, `${id} ${entry}`).toContain(entry);
  }
});

/*
 * Screen rule in the shared game prompt: a browser game renders at 1280x720 or more and
 * the engine scales it to the window, so art and text stay sharp. The plain Phaser starter
 * shipped at 800x600 (found 2026-11-18), so every game begun from it started below that.
 */
it('starts the plain Phaser starter at 1280x720 or more, scaled to the window', async () => {
  const source = await readFile(path.join(templatesRoot, 'phaser3-vite', 'files', 'src', 'main.ts'), 'utf8');
  expect(Number(/\bwidth:\s*(\d+)/.exec(source)?.[1]), 'width').toBeGreaterThanOrEqual(1280);
  expect(Number(/\bheight:\s*(\d+)/.exec(source)?.[1]), 'height').toBeGreaterThanOrEqual(720);
  expect(source).toMatch(/Phaser\.Scale\.(?:FIT|RESIZE)/);
  // Spawn and movement bounds follow the game size instead of the old 800x600 numbers.
  expect(source).not.toMatch(/\b(?:784|584)\b/);
});

// An implicit GET /favicon.ico returns a 404 on the local renderer. The capture
// host correctly treats a failed resource as a broken game even if inputs worked.
it.each(['phaser3-vite', 'threejs-vite', 'phaser3-survivors', 'phaser3-story'])(
  '%s has a self-contained icon for its first playtest', async id => {
    const html = await readFile(path.join(templatesRoot, id, 'files', 'index.html'), 'utf8');
    expect(html).toMatch(/<link\s+rel="icon"\s+href="data:/);
  },
);
