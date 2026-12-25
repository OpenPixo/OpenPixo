import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RecipeExecutor, RECIPE_RETENTION_MS } from '../src/recipes/executor.js';
import { createMediaTaskStore } from '../src/media/task-store.js';
import { migrateMediaTasks } from '../src/media/tasks.js';
import { generateMedia } from '../src/media/index.js';
import { IMAGE_MODELS, type MediaModel } from '../src/media/models.js';
import { runAssetOp } from '../src/assets/ops/index.js';
import { runFfmpeg } from '../src/assets/ops/audio.js';
import { listAssetProvenance } from '../src/assets/provenance-store.js';
import { recipeDetail } from './fixtures/recipes.js';
import type { ArtStyle, RecipeRun } from '@openpixo/contracts';
import { discoverRecipes } from '../src/recipes/catalog.js';
import { cutImageSheet } from '../src/media/image-sheet.js';

let root: string, project: string, data: string, db: Database.Database;
const model: MediaModel = { id: 'recipe-test-stub', provider: 'stub', caps: ['t2i', 'i2i'], label: 'Test stub', hint: '' };
beforeEach(async () => {
  vi.stubEnv('PIXO_MEDIA_ALLOW_STUBS', '1');
  root = await mkdtemp(path.join(tmpdir(), 'recipe-executor-')); project = path.join(root, 'game'); data = path.join(root, 'data');
  await mkdir(project); await mkdir(data);
  db = new Database(':memory:'); db.exec("CREATE TABLE projects (id TEXT PRIMARY KEY); INSERT INTO projects VALUES ('p')"); migrateMediaTasks(db);
  IMAGE_MODELS.push(model);
});
afterEach(async () => {
  IMAGE_MODELS.splice(IMAGE_MODELS.indexOf(model), 1); db.close(); vi.unstubAllEnvs();
  if (!path.resolve(root).startsWith(path.join(tmpdir(), 'recipe-executor-'))) throw new Error('Unsafe cleanup target');
  await rm(root, { recursive: true, force: true });
});
it('stages stub candidates, postprocesses survivors, keeps failing checks, and adopts with suffixes and provenance across restart', async () => {
  const postprocess = vi.fn(runAssetOp);
  let calls = 0;
  // The media stub's raster fixture is not decodable by libvips; its SVG branch exercises the real stub dispatcher and image ops.
  const generate: typeof generateMedia = async args => {
    if (++calls === 1) throw new Error('One candidate failed');
    expect(args.resolvedImageRefs?.[0]?.dataUrl).toBe('data:image/png;base64,' + (await readFile(path.join(project, 'reference.png'))).toString('base64'));
    return generateMedia({ ...args, output: 'primary.svg' });
  };
  const deps = { runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), postprocess, generate };
  const executor = new RecipeExecutor(deps);
  await sharp({ create: { width: 8, height: 8, channels: 4, background: 'red' } }).png().toFile(path.join(project, 'reference.png'));
  const started = await executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: { reference: 'reference.png' } }, model);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready'); expect(ready.candidates.some(candidate => candidate.error === 'One candidate failed')).toBe(true);
  const candidate = ready.candidates.find(candidate => !candidate.error)!;
  const canonicalData = await realpath(data);
  expect(candidate.stagedFiles.every(file => file.ref.startsWith(canonicalData + path.sep))).toBe(true);
  expect(candidate.checks).toContainEqual(expect.objectContaining({ check: 'dimensions', ok: false }));
  expect(postprocess.mock.calls.map(call => call[1].op)).toEqual(['resize', 'slice', 'pixelate']);
  expect(postprocess.mock.calls[0]?.[0].projectRoot).toContain(path.join('recipe-runs', started.id, candidate.id));
  expect(await readdir(project)).toEqual(['reference.png']);
  const staged = await executor.stagedFile('p', started.id, candidate.id, 0);
  expect(staged).toEqual({ file: await realpath(candidate.stagedFiles[0]!.ref), mime: candidate.stagedFiles[0]!.mime });
  await expect(executor.stagedFile('p', started.id, candidate.id, 99)).rejects.toMatchObject({ code: 'ENOENT' });
  await expect(executor.stagedFile('other', started.id, candidate.id, 0)).rejects.toThrow('Recipe run not found');
  const destination = path.join(project, 'assets/sprites/hero'); await mkdir(destination, { recursive: true });
  await writeFile(path.join(destination, 'hero.svg'), 'keep me');
  const restored = new RecipeExecutor(deps);
  const adopted = await restored.adopt('p', started.id, [candidate.id], { projectId: 'p', root: project });
  const paths = adopted.candidates[candidate.index]!.adoptedPaths!;
  expect(paths[0]).toBe('assets/sprites/hero/hero_1.svg');
  expect(await readFile(path.join(destination, 'hero.svg'), 'utf8')).toBe('keep me');
  expect(await readFile(path.join(project, paths[0]!))).toEqual(await readFile(candidate.stagedFiles[0]!.ref));
  const descriptor = JSON.parse(await readFile(path.join(project, paths.find(file => file.endsWith('.json'))!), 'utf8')) as { source: string; frames: Array<{ path: string }> };
  expect(paths).toContain(descriptor.source);
  expect(descriptor.frames).toHaveLength(4);
  for (const frame of descriptor.frames) expect(paths).toContain(frame.path);
  expect(listAssetProvenance(db, 'p', { relPath: paths[0]! })[0]).toMatchObject({ origin: 'generated', recipeRunId: started.id, provider: 'stub', model: model.id, promptText: 'pixel sprite', referenceHashes: [expect.stringMatching(/^[a-f0-9]{64}$/)] });
  await restored.adopt('p', started.id, [candidate.id], { projectId: 'p', root: project });
  expect(listAssetProvenance(db, 'p', { relPath: paths[0]! })).toHaveLength(1);
  const adoptedBytes = await readFile(path.join(project, paths[0]!));
  await mkdir(path.join(restored.root, '00000000-0000-4000-8000-000000000000'));
  await restored.cleanup(Date.now() + RECIPE_RETENTION_MS + 1000);
  await expect(restored.get('p', started.id)).rejects.toThrow('not found');
  expect(await readdir(restored.root)).toEqual([]);
  expect(await readFile(path.join(project, paths[0]!))).toEqual(adoptedBytes);
});
it('tells its observer once when a run settles, and never lets the observer break the run', async () => {
  const generate: typeof generateMedia = async args => generateMedia({ ...args, output: 'primary.svg' });
  const onRunSettled = vi.fn((_run: RecipeRun) => { throw new Error('observer failure'); });
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate, onRunSettled });
  const started = await executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  const settled = await executor.wait('p', started.id);
  expect(['ready', 'failed']).toContain(settled.status);
  expect(onRunSettled).toHaveBeenCalledTimes(1);
  expect(onRunSettled.mock.calls[0]?.[0]).toMatchObject({ id: started.id, status: settled.status, recipeId: 'test-sprite' });
});
it('stops what one chat turn started and nothing else', async () => {
  const signals: AbortSignal[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const generate: typeof generateMedia = async args => { signals.push(args.signal!); await gate; return generateMedia({ ...args, output: 'primary.svg' }); };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const start = (chatRunId?: string) => executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model,
    undefined, null, undefined, chatRunId ? 'agent' : 'user', undefined, undefined, chatRunId);
  const stopped = await start('run-1'), other = await start('run-2'), own = await start();
  await vi.waitFor(() => expect(signals).toHaveLength(3));
  await executor.cancelForChatRun('run-1');
  expect(signals.filter(signal => signal.aborted)).toHaveLength(1);
  release();
  expect((await executor.wait('p', stopped.id)).status).toBe('cancelled');
  for (const run of [other, own]) expect((await executor.wait('p', run.id)).status).toBe('ready');
  // The turn is the daemon's own bookkeeping, not part of the run a client reads.
  expect(JSON.stringify(await executor.get('p', stopped.id))).not.toContain('run-1');
});
it('starts nothing for a turn that was stopped while its recipe was prepared', async () => {
  const generate = vi.fn(generateMedia);
  const ended = new Set<string>();
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate, turnStopped: runId => ended.has(runId) });
  const start = (chatRunId?: string) => executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model,
    undefined, null, undefined, chatRunId ? 'agent' : 'user', undefined, () => { ended.add('run-1'); }, chatRunId);
  await expect(start('run-1')).rejects.toMatchObject({ status: 409, code: 'MEDIA_CANCELLED' });
  expect(await executor.list('p')).toEqual([]);
  expect(generate).not.toHaveBeenCalled();
  await executor.wait('p', (await start()).id);
  expect(generate).toHaveBeenCalledTimes(1);
});
it('stops the runs of a deleted game, whoever started them', async () => {
  db.exec("INSERT INTO projects VALUES ('other')");
  const signals: AbortSignal[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const generate: typeof generateMedia = async args => { signals.push(args.signal!); await gate; return generateMedia({ ...args, output: 'primary.svg' }); };
  const mediaTasks = createMediaTaskStore(db);
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks, generate });
  const start = (game: string, chatRunId?: string) => executor.start(recipeDetail(), game, project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model,
    undefined, null, undefined, chatRunId ? 'agent' : 'user', undefined, undefined, chatRunId);
  const agents = await start('p', 'run-1'), users = await start('p'), elsewhere = await start('other');
  await vi.waitFor(() => expect(signals).toHaveLength(3));
  db.prepare("DELETE FROM projects WHERE id = 'p'").run();
  mediaTasks.stopProjectTasks('p');
  expect(signals.filter(signal => signal.aborted)).toHaveLength(2);
  release();
  for (const run of [agents, users]) expect((await executor.wait('p', run.id)).status).toBe('cancelled');
  expect((await executor.wait('other', elsewhere.id)).status).toBe('ready');
});
it('cancels during generation and rejects late candidates and production stub output', async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const generating = new Promise<void>(resolve => { entered = resolve; });
  let signal: AbortSignal | undefined;
  const generate: typeof generateMedia = async args => { signal = args.signal; entered(); await gate; return generateMedia(args); };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const started = await executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  await generating;
  expect((await executor.cancel('p', started.id)).status).toBe('cancelled');
  expect(signal?.aborted).toBe(true);
  release();
  const cancelled = await executor.wait('p', started.id);
  expect(cancelled.status).toBe('cancelled'); expect(cancelled.candidates[0]?.stagedFiles).toEqual([]);
  await expect(executor.adopt('p', started.id, [cancelled.candidates[0]!.id], { projectId: 'p', root: project })).rejects.toThrow('not ready');
  vi.stubEnv('NODE_ENV', 'production');
  await expect(executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {} }, model)).rejects.toThrow('only allowed in tests');
});

it('sends the selected style and recipe negative prompt to the stubbed image provider deterministically', async () => {
  const style: ArtStyle = { id: 'ink-test', title: 'Ink test', description: 'Ink game art', dimension: ['2d'], medium: ['ink'],
    prompt: 'Bold carved ink shapes', negativePrompt: 'photography', palette: ['#101010', '#eeeeee'],
    constraints: { outline: 'heavy black contour', recommendedResolution: '1024x1024' }, previews: [], examples: [], license: 'Apache-2.0' };
  const generate = vi.fn<typeof generateMedia>(async args => generateMedia({ ...args, output: 'primary.svg' }));
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.negative = 'letters';
  detail.manifest.pixo!.recipe!.postprocess = [];
  detail.manifest.pixo!.recipe!.checks = [];
  const started = await executor.start(detail, 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model, undefined, style);
  expect(started.styleId).toBe('ink-test');
  expect((await executor.wait('p', started.id)).status).toBe('ready');
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0]![0]).toMatchObject({ resolution: '1024x1024',
    prompt: 'pixel sprite\n\nBold carved ink shapes\n\nPalette: #101010, #eeeeee.\nOutline: heavy black contour.\nRecommended output resolution: 1024x1024.\n\nAvoid: letters, photography' });
});

it('applies a pixel style to actual output pixels and preserves the declared pixel grid and palette', async () => {
  const style: ArtStyle = { id: 'pixel-test', title: 'Pixel', description: '', dimension: ['2d'], medium: ['pixel'],
    prompt: 'Pixel art', negativePrompt: '', palette: ['#000000', '#ffffff'], constraints: { pixelSize: 2 }, previews: [], examples: [], license: 'Apache-2.0' };
  const pixels = Buffer.from(Array.from({ length: 6 * 4 }, (_, i) => [i * 11, 255 - i * 9, i * 7, 255]).flat());
  const generate: typeof generateMedia = async args => {
    const meta = await generateMedia(args);
    await writeFile(path.join(args.projectsRoot, args.projectId, meta.name), await sharp(pixels, { raw: { width: 6, height: 4, channels: 4 } }).png().toBuffer());
    return meta;
  };
  const postprocess = vi.fn(runAssetOp);
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate, postprocess });
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.postprocess = [{ op: 'resize', params: { width: 12, height: 8 } }];
  detail.manifest.pixo!.recipe!.checks = [];
  const started = await executor.start(detail, 'p', project, { recipeId: detail.id, inputs: {}, count: 1 }, model, undefined, style);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  expect(postprocess.mock.calls[0]![1].params).toMatchObject({ filter: 'nearest' });
  expect(postprocess.mock.calls.map(call => call[1].op)).toEqual(['resize', 'pixelate', 'palette']);
  const final = ready.candidates[0]!.stagedFiles.filter(file => file.ref.endsWith('.png')).at(-1)!;
  const { data: rgba, info } = await sharp(await readFile(final.ref)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([12, 8]);
  const colors = new Set<string>();
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const offset = (y * info.width + x) * 4;
    const color = [...rgba.subarray(offset, offset + 3)].join(',');
    colors.add(color);
    const anchor = ((y - y % 2) * info.width + x - x % 2) * 4;
    expect(rgba.subarray(offset, offset + 4)).toEqual(rgba.subarray(anchor, anchor + 4));
  }
  expect([...colors].every(color => ['0,0,0', '255,255,255'].includes(color))).toBe(true);
});

it.each(['godot', 'phaser', 'aseprite'] as const)('adopts %s animation metadata with final texture paths after restart and filename collisions', async format => {
  if (format === 'godot') await writeFile(path.join(project, 'project.godot'), 'config_version=5\n');
  if (format === 'phaser') await writeFile(path.join(project, 'package.json'), '{"dependencies":{"phaser":"^3.90.0"}}');
  const deps = { runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db),
    generate: ((args) => generateMedia({ ...args, output: 'primary.svg' })) as typeof generateMedia };
  const executor = new RecipeExecutor(deps);
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.postprocess = [{ op: 'resize', params: { width: 4, height: 4 } }, { op: 'slice', params: { grid: '2x2' } },
    { op: 'export-spritesheet', params: { name: 'walk', columns: 2, animations: ['down', 'up'], fps: 7.5 } }];
  detail.manifest.pixo!.recipe!.checks = [];
  const started = await executor.start(detail, 'p', project, { recipeId: detail.id, inputs: {}, count: 1 }, model);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  const candidate = ready.candidates[0]!;
  expect(new Set(candidate.stagedFiles.map(file => file.ref)).size).toBe(candidate.stagedFiles.length);
  const dir = path.join(project, 'assets/sprites/hero');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'hero_walk.png'), 'existing texture');
  const restored = new RecipeExecutor(deps);
  const adopted = await restored.adopt('p', started.id, [candidate.id], { projectId: 'p', root: project });
  const paths = adopted.candidates[0]!.adoptedPaths!;
  const atlas = paths.find(file => file.endsWith('hero_walk_1.png'))!;
  expect(atlas).toBeTruthy();
  expect(await readFile(path.join(dir, 'hero_walk.png'), 'utf8')).toBe('existing texture');
  if (format === 'godot') {
    const tres = await readFile(path.join(project, paths.find(file => file.endsWith('.tres'))!), 'utf8');
    expect(tres).toContain(`path="res://${atlas}"`);
    expect(tres).toContain('"speed": 7.5');
    expect(tres).not.toContain('res://derived/');
  } else {
    const descriptor = paths.find(file => file.endsWith(`.${format}.json`))!;
    const parsed = JSON.parse(await readFile(path.join(project, descriptor), 'utf8'));
    expect(parsed.meta.image).toBe(path.posix.basename(atlas));
    if (format === 'phaser') {
      const config = JSON.parse(await readFile(path.join(project, paths.find(file => file.endsWith('.animations.json'))!), 'utf8'));
      expect(config.texture).toMatchObject({ image: path.posix.basename(atlas), atlas: path.posix.basename(descriptor) });
      expect(config.anims[0]).toMatchObject({ frameRate: 7.5, repeat: -1 });
    }
  }
});

// The 8-direction walk recipe painted a magenta background and keyed it with a
// hard tolerance; on a real Codex run every outline kept a purple edge and
// enclosed gaps stayed magenta. Image generation can be asked for transparency,
// with a careful keyed fallback when a model cannot return alpha.
it('asks the image provider for a transparent background when the recipe declares one', async () => {
  const generate = vi.fn<typeof generateMedia>(async args => generateMedia({ ...args, output: 'primary.svg' }));
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.generation = { count: { default: 1, max: 1 }, background: 'transparent' };
  detail.manifest.pixo!.recipe!.postprocess = [];
  detail.manifest.pixo!.recipe!.checks = [];
  const started = await executor.start(detail, 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  expect((await executor.wait('p', started.id)).status).toBe('ready');
  expect(generate.mock.calls[0]![0]).toMatchObject({ background: 'transparent' });

  const plain = recipeDetail();
  plain.manifest.pixo!.recipe!.postprocess = [];
  plain.manifest.pixo!.recipe!.checks = [];
  const second = await executor.start(plain, 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  await executor.wait('p', second.id);
  expect(generate.mock.calls[1]![0]).not.toHaveProperty('background');
});

it('animates a walk sheet: one looping clip, intermediate frames kept out, one animation per direction', async () => {
  const walk = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(recipe => recipe.id === 'sprite-walk-8dir')!;
  await sharp({ create: { width: 1344, height: 768, channels: 3, background: { r: 0, g: 255, b: 0 } } }).png().toFile(path.join(project, 'sheet.png'));
  // A 22-frame clip of the 4x2 grid: one coloured block per cell, bobbing, the last frame the first again.
  const colors = [[255, 0, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0], [255, 128, 0], [128, 0, 255], [0, 128, 255], [255, 0, 128]] as const;
  const frames = path.join(root, 'clip-frames'); await mkdir(frames);
  for (let frame = 0; frame < 22; frame++) {
    const step = frame === 21 ? 0 : frame % 6;
    const blocks = await Promise.all(colors.map(async ([r, g, b], cell) => ({
      input: await sharp({ create: { width: 120, height: 200, channels: 3, background: { r, g, b } } }).png().toBuffer(),
      left: (cell % 4) * 336 + 108, top: Math.floor(cell / 4) * 384 + 90 + step * 4 })));
    await sharp({ create: { width: 1344, height: 768, channels: 3, background: { r: 0, g: 255, b: 0 } } }).composite(blocks).png().toFile(path.join(frames, `${String(frame).padStart(2, '0')}.png`));
  }
  const calls: Array<Parameters<typeof generateMedia>[0]> = [];
  const generate: typeof generateMedia = async args => {
    calls.push(args);
    const target = path.join(args.projectsRoot, args.projectId, args.output!);
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-framerate', '24', '-i', path.join(frames, '%02d.png'), '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv444p', target]);
    return { name: args.output!, mime: 'video/mp4', providerId: 'media-gateway', providerError: null, warnings: [] } as unknown as Awaited<ReturnType<typeof generateMedia>>;
  };
  const video: MediaModel = { id: 'h3-max-turbo-gateway', provider: 'media-gateway', caps: ['i2v', 'i2v-loop'], label: 'H3 Max Turbo', hint: '' };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const started = await executor.start(walk, 'p', project, { recipeId: walk.id, inputs: { source: 'sheet.png' } }, video);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  // The clip is the recipe's: under a second, 768p, and the sheet is also its last frame.
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ surface: 'video', length: 0.92, resolution: '768p', loop: true, images: ['references/0.png'] });
  const candidate = ready.candidates[0]!;
  // Staged: the clip and the engine sheet; never the 21 frames, the keyed frames or the 168 cells.
  expect(candidate.stagedFiles.map(file => path.basename(file.ref))).toEqual(['primary.mp4', 'walk.png', 'walk.aseprite.json', 'walk.sheet.json']);
  expect(candidate.checks).toContainEqual(expect.objectContaining({ check: 'has-alpha', ok: true }));
  const layout = JSON.parse(await readFile(candidate.stagedFiles[3]!.ref, 'utf8'));
  expect(layout).toEqual({ image: 'walk.png', cell: { width: 336, height: 384 }, columns: 21, rows: 8, fps: 24, loop: true,
    animations: ['down', 'down-right', 'right', 'up-right', 'up', 'up-left', 'left', 'down-left'] });
  const { data: pixels, info } = await sharp(await readFile(candidate.stagedFiles[1]!.ref)).raw().toBuffer({ resolveWithObject: true });
  for (let row = 0; row < 8; row++) {
    const offset = ((row * 384 + 200) * info.width + 10 * 336 + 168) * info.channels;
    const [r, g, b] = colors[row]!;
    expect(Math.abs(pixels[offset]! - r) + Math.abs(pixels[offset + 1]! - g) + Math.abs(pixels[offset + 2]! - b), `row ${row}`).toBeLessThan(40);
    expect(pixels[offset + 3], `row ${row}`).toBe(255);
    expect(pixels[((row * 384 + 4) * info.width + 4) * info.channels + 3], `row ${row} corner`).toBe(0);
  }
  // Asking for 7 frames keeps every third, at the same loop length.
  const seven = await executor.start(walk, 'p', project, { recipeId: walk.id, inputs: { source: 'sheet.png', frames: '7' } }, video);
  const sevenReady = await executor.wait('p', seven.id);
  expect(JSON.parse(await readFile(sevenReady.candidates[0]!.stagedFiles[3]!.ref, 'utf8'))).toMatchObject({ columns: 7, rows: 8, fps: 8 });
});

it('makes every bundled image recipe that promises alpha request transparency instead of keying a painted magenta', () => {
  // A remove-bg step only keys a derived copy; the staged primary, which the 生成 page shows and adoption
  // names after the recipe, would keep the painted backdrop. Only the media layer keys the primary itself.
  // Video actions (walk, idle) key their green-screen clip frame by frame and are covered by their own test.
  const recipes = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official'));
  const transparent = recipes.filter(entry => entry.manifest.pixo!.recipe!.surface === 'image'
    && entry.manifest.pixo!.recipe!.checks?.some(check => check.check === 'has-alpha'));
  expect(transparent.map(entry => entry.id)).toEqual(expect.arrayContaining(['character-turnaround', 'item-icon-set', 'parallax-layers', 'ui-nine-slice']));
  for (const entry of transparent) {
    const recipe = entry.manifest.pixo!.recipe!;
    expect(recipe.generation?.background, entry.id).toBe('transparent');
    expect(`${recipe.prompt}
${recipe.negative ?? ''}`, entry.id).not.toMatch(/magenta|#FF00FF/i);
    expect(recipe.postprocess?.map(step => step.op) ?? [], entry.id).not.toContain('remove-bg');
  }
});

it.each([
  { items: 'coin, bell, leaf, key', pixelGrid: false, expectedCells: [0, 2, 3] },
  { items: '金币，铃铛、树叶', pixelGrid: true, expectedCells: [0, 2] },
])('checks requested icon cells like direct sheets and saves only usable slices ($items)', async ({ items, pixelGrid, expectedCells }) => {
  const detail = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(r => r.id === 'item-icon-set')!;
  // A good icon, an empty cell, an edge contact, and a fourth drawing (unrequested in the second case).
  const block = { create: { width: 240, height: 240, channels: 4 as const, background: 'green' } };
  const sheet = await sharp({ create: { width: 960, height: 960, channels: 4, background: '#00000000' } })
    .composite([{ input: block, left: 120, top: 120 }, { input: block, left: 0, top: 600 }, { input: block, left: 600, top: 600 }])
    .png().toBuffer();
  const names = items.split(/[,，、]/).map(item => item.trim());
  const direct = await cutImageSheet(sheet, { columns: 2, rows: 2, names, transparent: true, frames: false, pixelArt: pixelGrid, pieceSize: null });
  const generate: typeof generateMedia = async args => {
    const meta = await generateMedia(args);
    await writeFile(path.join(args.projectsRoot, args.projectId, meta.name), sheet);
    return meta;
  };
  const deps = { runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate };
  const executor = new RecipeExecutor(deps);
  const request = { recipeId: detail.id, inputs: { items, setName: 'loot', grid: '2x2', iconSize: '64' }, count: 1 };
  const start = await executor.start(detail, 'p', project, request, model, null, { artStyle: null, pixelGrid });
  const run = await executor.wait('p', start.id);
  const candidate = run.candidates[0]!;
  expect(run.status, candidate.error).toBe('ready');
  expect(candidate.checks.filter(c => !c.ok)).toMatchObject([
    { check: 'icon-cell', cell: 2, item: names[1], issue: 'empty' },
    { check: 'icon-cell', cell: 3, item: names[2], issue: 'edge' },
  ]);
  expect(candidate.checks.filter(c => c.check === 'icon-cell')).toMatchObject(direct.pieces.map(piece => ({
    cell: piece.cell, item: piece.name, ok: !piece.empty && !piece.touchesEdge,
  })));
  const saved = await new RecipeExecutor(deps).adopt('p', run.id, [candidate.id], { projectId: 'p', root: project });
  const paths = saved.candidates[0]!.adoptedPaths!;
  expect(await readFile(path.join(project, paths[0]!))).toEqual(sheet);
  expect(paths.slice(1).map(file => path.basename(file))).toEqual(expectedCells.map(i => `loot_frame-000${i}.png`));
  for (const file of paths.slice(1)) {
    const icon = sharp(await readFile(path.join(project, file)));
    expect(await icon.metadata()).toMatchObject({ width: 64, height: 64 });
    expect((await icon.stats()).channels.at(-1)!.max).toBe(255);
  }
});

it.each([true, false])('checks all 16 final 32px icons with palette processing (drawn: %s)', async drawn => {
  const detail = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(r => r.id === 'item-icon-set')!;
  const names = Array.from({ length: 16 }, (_, i) => `item ${i + 1}`);
  const block = { create: { width: 120, height: 120, channels: 4 as const, background: 'red' } };
  const sheet = await sharp({ create: { width: 960, height: 960, channels: 4, background: '#00000000' } })
    .composite(drawn ? names.map((_, i) => ({ input: block, left: (i % 4) * 240 + 60, top: Math.floor(i / 4) * 240 + 60 })) : [])
    .png().toBuffer();
  const generate: typeof generateMedia = async args => {
    const meta = await generateMedia(args);
    await writeFile(path.join(args.projectsRoot, args.projectId, meta.name), sheet);
    return meta;
  };
  const style: ArtStyle = { id: 'pixel-test', title: 'Pixel', description: '', dimension: ['2d'], medium: ['pixel'],
    prompt: 'Pixel art', negativePrompt: '', palette: ['#000000', '#ffffff'], constraints: { pixelSize: 2 }, previews: [], license: 'Apache-2.0' };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const inputs = { items: names.join('\n'), setName: 'loot', grid: '4x4', iconSize: '32' };
  const start = await executor.start(detail, 'p', project, { recipeId: detail.id, inputs, count: 1 }, model, null, style);
  const run = await executor.wait('p', start.id);
  const candidate = run.candidates[0]!;
  expect(run.status, candidate.error).toBe('ready');
  expect(candidate.checks.filter(c => c.check === 'icon-cell')).toMatchObject(names.map((item, i) => ({
    item, cell: i + 1, ok: drawn, ...(!drawn && { issue: 'empty' }),
  })));
  expect(candidate.checks.filter(c => c.check === 'dimensions' && c.ok)).toHaveLength(drawn ? 16 : 0);
  expect(candidate.stagedFiles[0]?.role).toBe('primary');
  for (const ext of ['.png', '.gpl', '.hex']) {
    expect(candidate.stagedFiles.filter(f => f.role === 'derived' && f.ref.endsWith(ext))).toHaveLength(drawn ? 16 : 0);
  }
});

it('refuses an empty or overfull icon list before submitting a render', async () => {
  const detail = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(r => r.id === 'item-icon-set')!;
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db) });
  for (const items of [' , ， ', 'a, b, c, d, e']) {
    await expect(executor.plan(detail, project, { recipeId: detail.id, inputs: { items, grid: '2x2', setName: 'loot' } }, model))
      .rejects.toThrow(/1.*4.*items/i);
  }
});

it('adopts the bundled VFX recipe as one continuous non-looping engine animation', async () => {
  await writeFile(path.join(project, 'project.godot'), 'config_version=5\n');
  const detail = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(recipe => recipe.id === 'vfx-sequence')!;
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db),
    generate: args => generateMedia({ ...args, output: 'primary.svg' }) });
  const started = await executor.start(detail, 'p', project, { recipeId: detail.id, count: 1,
    inputs: { effect: 'test spark', palette: 'red and yellow', name: 'spark', grid: '3x3' } }, model);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  expect(ready.candidates[0]!.checks).toContainEqual(expect.objectContaining({ check: 'grid-divisible', ok: true }));
  const adopted = await executor.adopt('p', started.id, [ready.candidates[0]!.id], { projectId: 'p', root: project });
  const paths = adopted.candidates[0]!.adoptedPaths!;
  const tres = await readFile(path.join(project, paths.find(file => file.endsWith('.tres'))!), 'utf8');
  expect(tres).toContain('"loop": false');
  expect(tres).toContain('"name": &"effect"');
  expect(tres.match(/\[sub_resource type="AtlasTexture"/g)).toHaveLength(9);
  expect(paths).toHaveLength(4);
});

it('adopts only the final converted track for bundled audio postprocess recipes', async () => {
  const bgm = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(recipe => recipe.id === 'bgm-loop')!;
  const generate: typeof generateMedia = async args => {
    const target = path.join(args.projectsRoot, args.projectId, args.output!);
    await runFfmpeg(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'pcm_s16le', target]);
    return { name: args.output!, mime: 'audio/wav', providerId: 'media-gateway', providerError: null, warnings: [] } as unknown as Awaited<ReturnType<typeof generateMedia>>;
  };
  const audioModel: MediaModel = { id: 'suno-v5', provider: 'media-gateway', caps: ['music'], label: 'Suno', hint: '' };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const started = await executor.start(bgm, 'p', project, { recipeId: bgm.id, count: 1, inputs: { mood: 'sunny village', name: 'village_theme', format: 'ogg', lengthSec: '30' } }, audioModel);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  const candidate = ready.candidates[0]!;
  expect(candidate.stagedFiles).toHaveLength(1);
  expect(candidate.stagedFiles[0]).toMatchObject({ role: 'primary', mime: 'audio/ogg' });
  const adopted = await executor.adopt('p', started.id, [candidate.id], { projectId: 'p', root: project });
  expect(adopted.candidates[0]!.adoptedPaths).toEqual(['assets/audio/music/village_theme.ogg']);
});

it('starts the pixel grid at each frame origin when a pixel unit does not divide the frame size', async () => {
  const style: ArtStyle = { id: 'pixel-three', title: 'Pixel', description: '', dimension: ['2d'], medium: ['pixel'], prompt: 'Pixel', negativePrompt: '',
    constraints: { pixelSize: 3 }, previews: [], license: 'Apache-2.0' };
  const pixels = Buffer.from(Array.from({ length: 50 }, (_, i) => [i % 10 * 20, Math.floor(i / 10) * 30, 0, 255]).flat());
  const generate: typeof generateMedia = async args => {
    const meta = await generateMedia(args);
    await writeFile(path.join(args.projectsRoot, args.projectId, meta.name), await sharp(pixels, { raw: { width: 10, height: 5, channels: 4 } }).png().toBuffer());
    return meta;
  };
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.postprocess = [{ op: 'resize', params: { width: 10, height: 5 } }, { op: 'slice', params: { grid: '2x1' } }];
  detail.manifest.pixo!.recipe!.checks = [];
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  const started = await executor.start(detail, 'p', project, { recipeId: detail.id, count: 1, inputs: {} }, model, undefined, style);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  const frames = ready.candidates[0]!.stagedFiles.filter(file => file.ref.endsWith('.png')).slice(-2);
  expect(frames).toHaveLength(2);
  for (const frame of frames) {
    const { data: rgba, info } = await sharp(await readFile(frame.ref)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([5, 5]);
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) {
      const offset = (y * 5 + x) * 4, anchor = ((y - y % 3) * 5 + x - x % 3) * 4;
      expect(rgba.subarray(offset, offset + 4)).toEqual(rgba.subarray(anchor, anchor + 4));
    }
  }
});

it('checks the processed texture dimensions instead of the seamless-check preview dimensions', async () => {
  const detail = recipeDetail();
  detail.manifest.pixo!.recipe!.postprocess = [{ op: 'resize', params: { width: 8, height: 8 } }, { op: 'seamless-check', params: {} }];
  detail.manifest.pixo!.recipe!.checks = [{ check: 'dimensions', params: { width: 8, height: 8 } }];
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db),
    generate: args => generateMedia({ ...args, output: 'primary.svg' }) });
  const started = await executor.start(detail, 'p', project, { recipeId: detail.id, count: 1, inputs: { style: 'hand-painted' } }, model);
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  expect(ready.candidates[0]!.checks).toContainEqual({ check: 'dimensions', ok: true, detail: '8x8' });
});

it('preserves media reason codes on candidates, tasks and failed recipe runs', async () => {
  const mediaTasks = createMediaTaskStore(db);
  const generate: typeof generateMedia = async () => { throw Object.assign(new Error('Sign in to Codex'), { code: 'CODEX_CLI_AUTH_REQUIRED', reason: 'login_required' }); };
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks, generate });
  const started = await executor.start(recipeDetail(), 'p', project, { recipeId: 'test-sprite', inputs: {}, count: 1 }, model);
  const failed = await executor.wait('p', started.id);
  expect(failed).toMatchObject({ status: 'failed', error: 'Sign in to Codex', errorCode: 'CODEX_CLI_AUTH_REQUIRED', errorReason: 'login_required' });
  expect(failed.candidates[0]).toMatchObject({ error: 'Sign in to Codex', errorCode: 'CODEX_CLI_AUTH_REQUIRED', errorReason: 'login_required' });
  expect(mediaTasks.getLiveMediaTask(failed.candidates[0]!.mediaTaskId!)?.error).toEqual({ message: 'Sign in to Codex', code: 'CODEX_CLI_AUTH_REQUIRED' });
});
it('runs a 3D recipe on its reference image and adopts the GLB into the project', async () => {
  const glb = Buffer.concat([Buffer.from('glTF', 'latin1'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(60, 1)]);
  const detail = recipeDetail();
  Object.assign(detail.manifest.pixo!.recipe!, { surface: 'model3d', postprocess: [], checks: [], models: { requires: ['image-to-3d'], recommended: [], fallback: [] },
    generation: { count: { default: 1, max: 2 } }, output: { dir: 'models/chest', name: 'chest' } });
  const calls: Array<{ surface: string; output?: string | undefined; images?: string[] | undefined }> = [];
  const generate = (async (args: Parameters<typeof generateMedia>[0]) => {
    calls.push({ surface: args.surface, output: args.output, images: args.images });
    const dir = path.join(args.projectsRoot, args.projectId);
    await writeFile(path.join(dir, args.output!), glb);
    return { name: args.output!, mime: 'model/gltf-binary', kind: 'model3d', providerId: 'media-gateway', providerError: null, usedStubFallback: false, intentionalStub: false };
  }) as unknown as typeof generateMedia;
  const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db), generate });
  await writeFile(path.join(project, 'chest.png'), Buffer.alloc(8));
  const started = await executor.start(detail, 'p', project, { recipeId: 'test-sprite', inputs: { reference: 'chest.png' } },
    { id: 'tripo-v2.5-gateway', provider: 'media-gateway', caps: ['image-to-3d'], label: 'Tripo', hint: '' });
  const ready = await executor.wait('p', started.id);
  expect(ready.status, JSON.stringify(ready)).toBe('ready');
  expect(calls).toEqual([{ surface: 'model3d', output: 'primary.glb', images: ['references/0.png'] }]);
  const adopted = await executor.adopt('p', started.id, [ready.candidates[0]!.id], { projectId: 'p', root: project });
  expect(adopted.candidates[0]!.adoptedPaths).toEqual(['models/chest/chest.glb']);
  expect(await readFile(path.join(project, 'models/chest/chest.glb'))).toEqual(glb);
});

it('keys the painted backdrop out of a character turnaround, so the staged primary itself has alpha', async () => {
  // A real provider without native alpha: a mocked OpenAI-compatible endpoint, no network, no spend.
  // Models paint "magenta" a shade off; the result shown and adopted is the staged primary, not a derived copy.
  vi.stubEnv('FAL_KEY', ''); vi.stubEnv('PIXO_FAL_KEY', '');
  const configDir = path.join(root, 'media-config'); await mkdir(configDir);
  await writeFile(path.join(configDir, 'media-config.json'), JSON.stringify({ providers: { 'custom-image': { baseUrl: 'https://images.example.test/v1', model: 'acme-image' } } }));
  vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', configDir);
  const knight = await sharp({ create: { width: 40, height: 120, channels: 3, background: { r: 150, g: 160, b: 170 } } }).png().toBuffer();
  const render = await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 246, g: 14, b: 236 } } })
    .composite([40, 140, 240].map(left => ({ input: knight, left, top: 30 }))).png().toBuffer();
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    requests.push(String(input));
    return new Response(JSON.stringify({ data: [{ b64_json: render.toString('base64') }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
  try {
    await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 150, g: 160, b: 170 } } }).png().toFile(path.join(project, 'knight.png'));
    await mkdir(path.join(project, '.openpixo/characters'), { recursive: true });
    await writeFile(path.join(project, '.openpixo/characters/knight.json'), JSON.stringify({ slug: 'knight', name: 'Knight', description: 'a knight in steel armour', references: ['knight.png'] }));
    const detail = discoverRecipes(path.resolve(import.meta.dirname, '../../../plugins/_official')).find(recipe => recipe.id === 'character-turnaround')!;
    const executor = new RecipeExecutor({ runtimeDataDir: data, projectRoot: root, db, mediaTasks: createMediaTaskStore(db) });
    const custom = IMAGE_MODELS.find(entry => entry.id === 'custom-image')!;
    const started = await executor.start(detail, 'p', project, { recipeId: detail.id, count: 1, inputs: { character: 'knight' } }, custom);
    const ready = await executor.wait('p', started.id);
    expect(ready.status, JSON.stringify(ready)).toBe('ready');
    // The character's reference image went with the request (the i2i edit path).
    expect(requests).toEqual([expect.stringMatching(/\/images\/edits$/)]);
    const candidate = ready.candidates[0]!;
    const primary = candidate.stagedFiles[0]!;
    expect(primary.role).toBe('primary');
    const { data: rgba, info } = await sharp(await readFile(primary.ref)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => [...rgba.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
    expect(pixel(2, 2)[3]).toBe(0);
    expect(pixel(110, 90)[3]).toBe(0);
    expect(pixel(60, 90)).toEqual([150, 160, 170, 255]);
    expect(candidate.checks).toContainEqual(expect.objectContaining({ check: 'has-alpha', ok: true }));
  } finally { vi.unstubAllGlobals(); }
});
