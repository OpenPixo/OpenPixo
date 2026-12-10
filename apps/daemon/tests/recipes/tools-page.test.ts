/**
 * The Tools page (工具, specs/current/tools-page.md): which bundled recipes are tools, their later
 * steps, and starting a character tool from a picture instead of a saved character. Real bundled
 * manifests; no media provider, so nothing is generated or spent.
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GENERATE_REFERENCE_DIR, PluginManifestSchema, type RecipeSummary } from '@openpixo/contracts';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase } from '../../src/db.js';
import { createMediaTaskStore } from '../../src/media/task-store.js';
import { discoverRecipes, recipeSummaries } from '../../src/recipes/catalog.js';
import { prepareRecipe, type RecipeExecutor } from '../../src/recipes/executor.js';
import { assertNoGameRequest } from '../../src/recipes/generate-area.js';
import { registerRecipeRoutes } from '../../src/recipes/routes.js';
import { pictureCharacter, renderRecipeTemplate, validateRecipeInputs } from '../../src/recipes/template.js';

vi.mock('../../src/media/config.js', () => ({ readMaskedConfig: async () => ({ providers: {} }) }));
vi.mock('../../src/styles/service.js', () => ({ resolveArtStyleForGeneration: async () => null, projectUsesPixelGrid: () => false }));

const BUNDLED = path.resolve(import.meta.dirname, '../../../../plugins/_official');
const CHARACTER_TOOLS = ['sprite-walk-sheet-8dir', 'sprite-idle-sheet-8dir', 'sprite-walk-sheet-side', 'sprite-idle-sheet-side', 'sprite-attack-sheet-side', 'character-turnaround'];
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000100e221bc330000000049454e44ae426082', 'hex');

describe('tools in the catalogue', () => {
  const recipes = discoverRecipes(BUNDLED);
  const summaries = recipeSummaries(recipes);
  const byId = (id: string) => summaries.find(entry => entry.id === id) as RecipeSummary;

  it('lists each tool in its section, with the steps that act on it in order', () => {
    expect(byId('sprite-walk-sheet-8dir').tool).toMatchObject({ group: 'animation', title: '8-direction walk', steps: ['sprite-walk-8dir'] });
    expect(byId('sprite-idle-sheet-8dir').tool?.steps).toEqual(['sprite-idle-8dir']);
    expect(byId('sprite-attack-sheet-side').tool?.steps).toEqual(['sprite-attack-side']);
    expect(byId('character-turnaround').tool).toMatchObject({ group: 'animation', steps: [] });
    expect(byId('act-cutout').tool).toMatchObject({ group: 'picture', steps: [] });
    expect(byId('model-from-image').tool).toMatchObject({ group: '3d', steps: [] });
    // A step is reached from its tool; it is never a card of its own.
    expect(byId('sprite-walk-8dir').tool).toBeUndefined();
  });

  it('filters to tools only when asked, and leaves 生成\'s prompt presets out', () => {
    const tools = recipeSummaries(recipes, { tools: true }).map(entry => entry.id);
    expect(tools).toEqual(expect.arrayContaining([...CHARACTER_TOOLS, 'act-trim', 'act-cutout', 'model-from-image']));
    expect(tools).not.toContain('item-icon-set');
    expect(tools).not.toContain('sprite-walk-8dir');
    expect(summaries.length).toBeGreaterThan(tools.length);
  });

  it('lets every character tool start with no game: a picture or a character, never both', () => {
    for (const id of CHARACTER_TOOLS) {
      const summary = byId(id);
      expect(summary.needsGame, id).toBeUndefined();
      const recipe = recipes.find(entry => entry.id === id)!.manifest.pixo!.recipe!;
      expect(recipe.oneOf, id).toEqual([['character', 'picture']]);
      expect(recipe.inputs.find(field => field.name === 'picture'), id).toMatchObject({ type: 'image-ref' });
      expect(recipe.inputs.find(field => field.name === 'character')?.required, id).toBeUndefined();
    }
  });
});

describe('oneOf in a recipe manifest', () => {
  const manifest = (recipe: Record<string, unknown>) => PluginManifestSchema.safeParse({ name: 'x/tool', version: '0.1.0', pixo: { kind: 'recipe', recipe: {
    surface: 'image', category: 'character', prompt: 'p', models: { requires: ['t2i'] }, output: { dir: 'a', name: 'b' },
    inputs: [{ name: 'character', type: 'character-ref' }, { name: 'picture', type: 'image-ref' }], ...recipe } } });

  it('takes a group of optional inputs that exist', () => {
    expect(manifest({ oneOf: [['character', 'picture']] }).success).toBe(true);
    expect(manifest({ oneOf: [['character', 'missing']] }).success).toBe(false);
    expect(manifest({ oneOf: [['character']] }).success).toBe(false);
    expect(manifest({ oneOf: [['character', 'picture']], inputs: [{ name: 'character', type: 'character-ref', required: true }, { name: 'picture', type: 'image-ref' }] }).success).toBe(false);
  });

  it('refuses a code recipe as a tool', () => {
    expect(PluginManifestSchema.safeParse({ name: 'x/code', version: '0.1.0', pixo: { kind: 'recipe', useCase: { query: 'q' },
      recipe: { surface: 'code', category: 'feature', tool: { group: 'picture' } } } }).success).toBe(false);
  });

  it('needs exactly one of the group when a run is asked for', () => {
    const recipe = discoverRecipes(BUNDLED).find(entry => entry.id === 'sprite-walk-sheet-8dir')!.manifest.pixo!.recipe!;
    expect(() => validateRecipeInputs(recipe, {})).toThrow(/one of character, picture/);
    expect(() => validateRecipeInputs(recipe, { character: 'hero', picture: 'art/hero.png' })).toThrow(/only one of/);
    expect(validateRecipeInputs(recipe, { picture: 'art/hero.png' })).toMatchObject({ picture: 'art/hero.png' });
  });
});

describe('a picture in place of a saved character', () => {
  let root = '';
  beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pixo-tools-page-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); });

  it('names the files after the picture, and a hash-named upload with a short name', () => {
    expect(pictureCharacter('art/Hero Knight.png').slug).toBe('hero-knight');
    expect(pictureCharacter(`generate/references/${'ab12'.repeat(16)}.png`).slug).toBe('character-ab12ab12');
  });

  it('gives pictures named in Chinese their own folder, the same one each time', () => {
    const hero = pictureCharacter('art/勇者.png').slug, mage = pictureCharacter('art/法师.png').slug;
    expect(hero).toMatch(/^character-[a-f0-9]{8}$/u);
    expect(mage).toMatch(/^character-[a-f0-9]{8}$/u);
    expect(hero).not.toBe(mage);
    expect(pictureCharacter('uploads/勇者.png').slug).toBe(hero);
    // a name that keeps only some ASCII still tells two pictures apart
    const hero2 = pictureCharacter('art/勇者2.png').slug, mage2 = pictureCharacter('art/法师2.png').slug;
    expect(hero2).toMatch(/^2-[a-f0-9]{8}$/u);
    expect(hero2).not.toBe(mage2);
    // accents fold to ASCII without a hash
    expect(pictureCharacter('art/Héros.png').slug).toBe('heros');
    for (const slug of [hero, mage, hero2, mage2]) expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
  });

  it('uses the picture as the design reference and fills the character templates', async () => {
    const detail = discoverRecipes(BUNDLED).find(entry => entry.id === 'sprite-walk-sheet-8dir')!;
    await mkdir(path.join(root, 'art'), { recursive: true });
    await writeFile(path.join(root, 'art', 'knight.png'), PNG);
    const prepared = await prepareRecipe(detail, root, { recipeId: detail.id, inputs: { picture: 'art/knight.png', style: 'clean cartoon' } });
    expect(prepared.references).toEqual(['art/knight.png']);
    expect(prepared.standIn).toMatchObject({ slug: 'knight' });
    const recipe = detail.manifest.pixo!.recipe!;
    expect(renderRecipeTemplate(recipe.prompt!, prepared.variables)).toContain('the character shown in the reference image');
    expect(renderRecipeTemplate(recipe.output!.name, prepared.variables)).toBe('knight_walk_sheet');
  });

  it('is allowed with no game only as an uploaded picture', () => {
    const detail = discoverRecipes(BUNDLED).find(entry => entry.id === 'sprite-walk-sheet-8dir')!;
    expect(() => assertNoGameRequest(detail, { recipeId: detail.id, inputs: { picture: `${GENERATE_REFERENCE_DIR}/${'a'.repeat(64)}.png` } })).not.toThrow();
    expect(() => assertNoGameRequest(detail, { recipeId: detail.id, inputs: { picture: 'art/knight.png' } })).toThrow(/uploaded/);
    expect(() => assertNoGameRequest(detail, { recipeId: detail.id, inputs: { character: 'hero' } })).toThrow(/pick a game/);
  });
});

describe('GET /api/recipes?tools=true', () => {
  let root = '';
  let server: Server;
  let executor: RecipeExecutor;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'pixo-tools-route-'));
    const db = openDatabase(root, { dataDir: path.join(root, 'data') });
    const app = express();
    app.use(express.json());
    executor = registerRecipeRoutes(app, { db, mediaTasks: createMediaTaskStore(db, { isRunActive: () => true }),
      paths: { RUNTIME_DATA_DIR: path.join(root, 'data'), PROJECT_ROOT: root, PROJECTS_DIR: path.join(root, 'projects'), SKILLS_DIR: path.join(root, 'skills'),
        USER_SKILLS_DIR: path.join(root, 'user-skills'), BUNDLED_PLUGINS_DIR: BUNDLED },
      http: { requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, anyAgentRunActive: () => false,
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } as never,
      authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true as never, resources: { listAllSkills: async () => [] },
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await executor.initialized;
    closeDatabase();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('answers the same tools the catalogue lists, each with its steps', async () => {
    const port = (server.address() as { port: number }).port;
    const listed = await (await fetch(`http://127.0.0.1:${port}/api/recipes?tools=true`)).json() as RecipeSummary[];
    expect(listed.every(entry => entry.tool)).toBe(true);
    expect(listed.find(entry => entry.id === 'sprite-walk-sheet-8dir')?.tool?.steps).toEqual(['sprite-walk-8dir']);
    const all = await (await fetch(`http://127.0.0.1:${port}/api/recipes`)).json() as RecipeSummary[];
    expect(all.length).toBeGreaterThan(listed.length);
  });
});
