/**
 * The free tools on a 生成 result (`plugins/_official/recipes/act-*`): local action recipes
 * that run their steps on a picture with no model. Real bundled manifests, real recipe routes,
 * executor, image ops and SQLite; no media provider is configured, so nothing could be generated
 * or spent even by mistake.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PluginManifestSchema, type GenerateReferenceResponse, type RecipeRun, type RecipeRunQuote, type RecipeSummary } from '@openpixo/contracts';
import express from 'express';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { createMediaTaskStore } from '../../src/media/task-store.js';
import { discoverRecipes, gameRecipePromptEntries, recipeSummaries } from '../../src/recipes/catalog.js';
import { ALL_GAMES, type RecipeExecutor } from '../../src/recipes/executor.js';
import { registerRecipeRoutes } from '../../src/recipes/routes.js';

const ownTools = vi.hoisted(() => ({ providers: {} as Record<string, { configured: boolean }> }));
vi.mock('../../src/media/config.js', () => ({ readMaskedConfig: async () => ({ providers: ownTools.providers }) }));
vi.mock('../../src/styles/service.js', () => ({ resolveArtStyleForGeneration: async () => null, projectUsesPixelGrid: () => false }));

const BUNDLED = path.resolve(import.meta.dirname, '../../../../plugins/_official');
const TOOLS = ['act-pixel-art', 'act-reduce-colors', 'act-remove-bg', 'act-resize', 'act-trim'];

/** A red square with a white dot in it, on a flat white background. */
async function picture(file: string, width = 64, height = 64): Promise<void> {
  const square = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#d01010' } })
    .composite([{ input: await sharp({ create: { width: 6, height: 6, channels: 4, background: '#ffffff' } }).png().toBuffer(), left: 13, top: 13 }]).png().toBuffer();
  await sharp({ create: { width, height, channels: 4, background: '#ffffff' } })
    .composite([{ input: square, left: Math.floor((width - 32) / 2), top: Math.floor((height - 32) / 2) }]).png().toFile(file);
}
async function pixels(file: string) {
  // Let Node open long staged paths on Windows before decoding with libvips.
  const { data, info } = await sharp(await readFile(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4));
  const colors = new Set<string>(), alphas = new Set<number>();
  for (let i = 0; i < data.length; i += 4) { alphas.add(data[i + 3]!); if (data[i + 3]) colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`); }
  return { width: info.width, height: info.height, at, colors, alphas };
}

describe('the free tools in the catalogue', () => {
  const recipes = discoverRecipes(BUNDLED);
  const summaries = recipeSummaries(recipes);

  it('lists every tool as a free local image action with its one choice', () => {
    for (const id of TOOLS) {
      const summary = summaries.find(entry => entry.id === id) as RecipeSummary;
      expect(summary, id).toMatchObject({ surface: 'image', category: 'tool', local: true, acts: { on: ['image'] }, requires: [] });
      expect(summary.choice?.options.length, id).toBeGreaterThan(1);
      expect(summary.choice?.options, id).toContain(summary.choice?.default);
      for (const option of summary.choice!.options) {
        expect(summary.choice?.optionLabels_i18n?.en?.[option], `${id} ${option}`).toBeTruthy();
        expect(summary.choice?.optionLabels_i18n?.['zh-CN']?.[option], `${id} ${option}`).toMatch(/\p{Script=Han}/u);
      }
    }
    // Recipes that draw something are not local, even when they act on a result.
    expect(summaries.find(entry => entry.id === 'sprite-walk-8dir')?.local).toBeUndefined();
  });

  it('keeps the tools after the presets in the agent\'s short recipe list', () => {
    const listed = gameRecipePromptEntries(BUNDLED, 'phaser').map(entry => entry.id);
    // The paid cutout is an action on a result too, so it waits behind the presets as well.
    expect(listed.some(id => /\/act-/.test(id))).toBe(false);
    expect(listed).toEqual(expect.arrayContaining([
      'openpixo/sprite-walk-8dir',
      'openpixo/sprite-walk-sheet-8dir',
      'openpixo/item-icon-set',
      'openpixo/tileset-seamless',
      'openpixo/ui-nine-slice',
      'openpixo/ui-sfx-pack',
      'openpixo/vfx-sequence',
    ]));
  });

  // Codex alone draws the sheet of poses, and nothing here can then animate it (review 2026-12-25, PR3).
  it('leaves out both steps of an animation where nothing can loop a clip', () => {
    const listed = gameRecipePromptEntries(BUNDLED, 'phaser', undefined, undefined, false).map(entry => entry.id);
    expect(listed.filter(id => /\/sprite-(?:walk|idle|attack)/.test(id))).toEqual([]);
    expect(listed).toEqual(expect.arrayContaining(['openpixo/item-icon-set', 'openpixo/tileset-seamless']));
  });

  it('refuses a local tool that would do nothing, or one on another kind of file', () => {
    const tool = (recipe: Record<string, unknown>) => PluginManifestSchema.safeParse({ name: 'x/tool', version: '0.1.0', pixo: { kind: 'recipe', recipe: {
      surface: 'image', category: 'tool', acts: { on: ['image'] }, inputs: [{ name: 'source', type: 'image-ref', required: true }],
      output: { dir: 'images', name: 'x' }, postprocess: [{ op: 'trim' }], ...recipe } } }).success;
    expect(tool({})).toBe(true);
    expect(tool({ postprocess: [] })).toBe(false);
    expect(tool({ surface: 'audio', acts: { on: ['audio'] } })).toBe(false);
    expect(tool({ generation: { count: { default: 2, max: 4 } } })).toBe(false);
  });
});

describe('running a free tool', () => {
  let root = '';
  let db: ReturnType<typeof openDatabase>;
  let executor: RecipeExecutor;
  let server: Server;
  let base = '';
  const projectsDir = () => path.join(root, 'projects');

  beforeEach(async () => {
    vi.stubEnv('FAL_KEY', '');
    vi.stubEnv('PIXO_FAL_KEY', '');
    ownTools.providers = {};
    root = await mkdtemp(path.join(tmpdir(), 'pixo-local-tools-'));
    await mkdir(projectsDir(), { recursive: true });
    db = openDatabase(root, { dataDir: path.join(root, 'data') });
    const app = express();
    app.use(express.json());
    executor = registerRecipeRoutes(app, { db, mediaTasks: createMediaTaskStore(db, { isRunActive: () => true }),
      paths: { RUNTIME_DATA_DIR: path.join(root, 'data'), PROJECT_ROOT: root, PROJECTS_DIR: projectsDir(), SKILLS_DIR: path.join(root, 'skills'),
        USER_SKILLS_DIR: path.join(root, 'user-skills'), BUNDLED_PLUGINS_DIR: BUNDLED },
      http: { requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, anyAgentRunActive: () => false,
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } as never,
      authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true as never, resources: { listAllSkills: async () => [] },
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await executor.initialized;
    closeDatabase();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function game(): string {
    const id = `p_${randomUUID()}`;
    insertProject(db, { id, name: 'Game', metadata: { kind: 'other', engineProfile: { detectorVersion: 1, engine: 'phaser', confidence: 'high', evidence: [], languages: [],
      assetRoots: ['public/assets'], importMetadata: 'none', commands: {} } }, createdAt: 1, updatedAt: 1 } as never);
    mkdirSync(path.join(projectsDir(), id, 'art'), { recursive: true });
    return id;
  }
  const post = (url: string, body: Record<string, unknown>) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  async function ready(response: Response): Promise<RecipeRun> {
    expect(response.status, await response.clone().text()).toBe(202);
    return executor.wait(ALL_GAMES, (await response.json() as RecipeRun).id);
  }
  const staged = (run: RecipeRun, index = 0) => run.candidates[0]!.stagedFiles[index]!.ref;

  it('needs no price and no model, and makes one result named after its picture', async () => {
    const id = game();
    await picture(path.join(projectsDir(), id, 'art', 'hero.png'));
    const quote = await post(`/api/projects/${id}/recipe-runs/quote`, { recipeId: 'act-remove-bg', inputs: { source: 'art/hero.png' } });
    expect(quote.status, await quote.clone().text()).toBe(200);
    expect(await quote.json() as RecipeRunQuote).toEqual({ paid: false, model: { provider: 'local', id: 'local' }, count: 1 });
    const run = await ready(await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-remove-bg', inputs: { source: 'art/hero.png' } }));
    expect(run).toMatchObject({ status: 'ready', model: { provider: 'local', id: 'local' }, inputs: { name: 'hero', tolerance: '32' } });
    expect(run.candidates).toHaveLength(1);
    expect(run.candidates[0]!.stagedFiles[0]).toMatchObject({ role: 'primary', mime: 'image/png' });
    // Nothing was generated, so no media task was opened for the game.
    expect(db.prepare('SELECT COUNT(*) AS n FROM media_tasks').get()).toEqual({ n: 0 });
    const out = await pixels(staged(run));
    expect(out.at(0, 0)[3]).toBe(0); // the white background is gone
    expect(out.at(32, 32)).toEqual([255, 255, 255, 255]); // the white dot inside the subject stays
    expect(out.at(20, 20)).toEqual([208, 16, 16, 255]);
    const many = await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-remove-bg', count: 2, inputs: { source: 'art/hero.png' } });
    expect(many.status).toBe(400);

    const saved = await post(`/api/projects/${id}/recipe-runs/${run.id}/adopt`, { candidateIds: [run.candidates[0]!.id] });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await saved.json() as RecipeRun).candidates[0]!.adoptedPaths).toEqual(['public/assets/images/hero_cutout.png']);
  });

  it('chains on a result before it is saved, keeping that result\'s name', async () => {
    const id = game();
    await picture(path.join(projectsDir(), id, 'art', 'hero.png'), 96, 80);
    const cutout = await ready(await post('/api/generate/runs', { projectId: id, recipeId: 'act-remove-bg', inputs: { source: 'art/hero.png' } }));
    const trimmed = await ready(await post('/api/generate/runs', { projectId: id, recipeId: 'act-trim', inputs: { padding: '2' },
      sourceCandidate: { runId: cutout.id, candidateId: cutout.candidates[0]!.id } }));
    expect(trimmed).toMatchObject({ status: 'ready', inputs: { name: 'hero', padding: '2' } });
    const out = await pixels(staged(trimmed));
    expect([out.width, out.height]).toEqual([36, 36]); // the 32 px square and 2 px on each side
    expect(out.at(0, 0)[3]).toBe(0);
    expect(out.at(2, 2)).toEqual([208, 16, 16, 255]);

    const pixel = await ready(await post('/api/generate/runs', { projectId: id, recipeId: 'act-pixel-art', inputs: { size: '32' },
      sourceCandidate: { runId: cutout.id, candidateId: cutout.candidates[0]!.id } }));
    const small = await pixels(staged(pixel));
    expect([small.width, small.height]).toEqual([32, 27]);
    expect([...small.alphas].sort((a, b) => a - b)).toEqual([0, 255]);
    expect(small.colors.size).toBeLessThanOrEqual(24);
  });

  it('keeps a small bright colour when turning a picture into pixel art', async () => {
    // A transparent picture whose figure has many shades of brown in wide stripes, each more common
    // than any one shade of the small red patch on it, like a knight's red scarf.
    const id = game();
    const rgba = Buffer.alloc(128 * 128 * 4);
    for (let y = 16; y < 112; y++) for (let x = 16; x < 112; x++) {
      const stripe = (x - 16) >> 1;
      rgba.set([90 + stripe, 70 + Math.round(stripe * 0.8), 60 + Math.round(stripe * 0.6), 255], (y * 128 + x) * 4);
    }
    for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) {
      const shade = (y - 24) >> 1;
      rgba.set([200 + shade * 5, 20 + shade * 2, 24 + shade, 255], (y * 128 + x) * 4);
    }
    await sharp(rgba, { raw: { width: 128, height: 128, channels: 4 } }).png().toFile(path.join(projectsDir(), id, 'art', 'knight.png'));
    const run = await ready(await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-pixel-art', inputs: { source: 'art/knight.png', size: '64' } }));
    const out = await pixels(staged(run));
    expect([out.width, out.height]).toEqual([64, 64]);
    expect(out.colors.size).toBeLessThanOrEqual(24);
    expect(out.at(0, 0)[3]).toBe(0);
    const [r, g, b] = out.at(16, 16);
    expect(r! - Math.max(g!, b!), `the red patch came out as ${[r, g, b]}`).toBeGreaterThan(120);
  });

  it('reduces colours with a palette file, and enlarges without blurring', async () => {
    const id = game();
    const file = path.join(projectsDir(), id, 'art', 'sky.png');
    // A smooth gradient: hundreds of colours to start with.
    const gradient = Buffer.alloc(64 * 16 * 3);
    for (let x = 0; x < 64; x++) for (let y = 0; y < 16; y++) gradient.set([x * 4, 100, 255 - x * 4], (y * 64 + x) * 3);
    await sharp(gradient, { raw: { width: 64, height: 16, channels: 3 } }).png().toFile(file);
    const reduced = await ready(await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-reduce-colors', inputs: { source: 'art/sky.png', colors: '4' } }));
    expect((await pixels(staged(reduced))).colors.size).toBeLessThanOrEqual(4);
    const files = reduced.candidates[0]!.stagedFiles.map(entry => path.extname(entry.ref));
    expect(files).toEqual(['.png', '.gpl', '.hex']);
    expect((await readFile(staged(reduced, 2), 'utf8')).trim().split('\n')).toHaveLength(4);

    const enlarged = await ready(await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-resize', inputs: { source: 'art/sky.png', scale: '3' } }));
    const big = await pixels(staged(enlarged));
    expect([big.width, big.height]).toEqual([192, 48]);
    expect(big.at(0, 0)).toEqual(big.at(2, 2)); // one source pixel became a 3x3 block
    expect(big.colors.size).toBe((await pixels(file)).colors.size);
  });

  it('works with no game, on an uploaded picture', async () => {
    const file = path.join(root, 'upload.png');
    await picture(file);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(await readFile(file))], { type: 'image/png' }), 'upload.png');
    const uploaded = await (await fetch(`${base}/api/generate/references`, { method: 'POST', body: form })).json() as GenerateReferenceResponse;
    const run = await ready(await post('/api/generate/runs', { projectId: null, recipeId: 'act-resize', inputs: { source: uploaded.ref, name: 'chest' } }));
    expect(run).toMatchObject({ status: 'ready', projectId: null, inputs: { name: 'chest', scale: '2' } });
    expect((await pixels(staged(run))).width).toBe(128);
  });

  it('refuses a model, and a tool with no picture', async () => {
    const id = game();
    await picture(path.join(projectsDir(), id, 'art', 'hero.png'));
    const withModel = await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-trim', model: 'gpt-image-2', inputs: { source: 'art/hero.png' } });
    expect(withModel.status).toBe(400);
    const noPicture = await post(`/api/projects/${id}/recipe-runs`, { recipeId: 'act-trim', inputs: {} });
    expect(noPicture.status).toBe(400);
  });
});
