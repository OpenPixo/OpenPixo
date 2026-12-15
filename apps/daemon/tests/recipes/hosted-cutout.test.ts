/**
 * AI cutout (`plugins/_official/recipes/act-cutout`): the hosted background-removal service,
 * reached only through its recipe. Real bundled manifest, recipe routes, executor, SQLite and
 * hosted-media module over a fake cloud; no real cloud, no real image tool, nothing spent.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OPENPIXO_REMOVE_BG_PROMPT, type OpenPixoCloudGenerationJob, type OpenPixoGenerationParams, type RecipeRun, type RecipeRunQuote } from '@openpixo/contracts';
import express from 'express';
import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { signedCutout } from '../media/signed-png.js';
import { closeDatabase, getProject, insertProject, openDatabase } from '../../src/db.js';
import { ArtBudgetLedger } from '../../src/game/art-budget.js';
import { gameMediaModelCatalog } from '../../src/game/media-contract.js';
import { OpenPixoHostedMedia, type HostedCloud } from '../../src/media/openpixo-hosted.js';
import { createMediaTaskStore } from '../../src/media/task-store.js';
import { ALL_GAMES, type RecipeExecutor } from '../../src/recipes/executor.js';
import { registerRecipeRoutes } from '../../src/recipes/routes.js';

const ownTools = vi.hoisted(() => ({ providers: {} as Record<string, { configured: boolean }> }));
vi.mock('../../src/media/config.js', () => ({ readMaskedConfig: async () => ({ providers: ownTools.providers }) }));
vi.mock('../../src/styles/service.js', () => ({ resolveArtStyleForGeneration: async () => null, projectUsesPixelGrid: () => false }));

const BUNDLED = path.resolve(import.meta.dirname, '../../../../plugins/_official');
/** What the service delivers: a cutout signed with the vendor's name, which must not reach the game. */
let CUTOUT: Buffer = Buffer.alloc(0);
beforeAll(async () => { CUTOUT = await signedCutout('vendor.example Inc.'); });
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const CLOUD_ORIGIN = 'https://cloud.test';

function fakeCloud() {
  const removeBg = { id: 'openpixo-remove-bg', surface: 'image' as const, label: 'Background removal', credits: 1, priceVersion: 1, maxPromptChars: 200,
    aspects: [], styles: [], references: { min: 1, max: 1 }, pricing: { longPromptTokens: 200, longPromptCredits: 0, maxPromptTokens: 200, extraReferenceCredits: 0 } };
  const cloud = {
    charged: 0,
    quotes: [] as Array<{ service: string; params: OpenPixoGenerationParams }>,
    api: {
      cloudOrigin: () => CLOUD_ORIGIN,
      generationServices: async () => ({ generationPaused: false, services: [removeBg] }),
      generationReference: async (sha256: string) => ({ sha256, uploadUrl: null }),
      generationQuote: async (service: string, params: OpenPixoGenerationParams) => {
        cloud.quotes.push({ service, params });
        return { quoteId: randomUUID(), service, credits: 1, priceVersion: 1, paramsDigest: 'a'.repeat(64),
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(), available: 50, breakdown: { base: 1, longPrompt: 0, extraReferences: 0 } };
      },
      generationSubmit: async (input: { quoteId: string; idempotencyKey: string; service: string }) => {
        cloud.charged += 1;
        const job: OpenPixoCloudGenerationJob = { jobId: randomUUID(), service: input.service, state: 'succeeded', creditsReserved: 1, creditsCharged: 1,
          errorCode: null, artifact: { mime: 'image/png', bytes: CUTOUT.length, sha256: sha(CUTOUT) },
          download: { url: `${CLOUD_ORIGIN}/cutout.png`, expiresAt: '2026-11-29T00:05:00.000Z' },
          createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z' };
        return job;
      },
      generationJob: async () => { throw new Error('not polled: the fake job finishes at once'); },
    },
  };
  return cloud;
}

describe('AI cutout', () => {
  let root = '';
  let db: ReturnType<typeof openDatabase>;
  let cloud: ReturnType<typeof fakeCloud>;
  let hosted: OpenPixoHostedMedia;
  let executor: RecipeExecutor;
  let server: Server;
  let base = '';
  let signedIn = true;
  const projectsDir = () => path.join(root, 'projects');

  beforeEach(async () => {
    vi.stubEnv('FAL_KEY', '');
    vi.stubEnv('PIXO_FAL_KEY', '');
    ownTools.providers = {};
    signedIn = true;
    root = await mkdtemp(path.join(tmpdir(), 'pixo-hosted-cutout-'));
    await mkdir(projectsDir(), { recursive: true });
    db = openDatabase(root, { dataDir: path.join(root, 'data') });
    cloud = fakeCloud();
    hosted = new OpenPixoHostedMedia({ db, cloud: cloud.api as unknown as HostedCloud, projectsRoot: projectsDir(),
      getProjectMetadata: id => getProject(db, id)?.metadata, sleep: async () => {},
      fetch: async () => new Response(new Uint8Array(CUTOUT), { status: 200 }) });
    const ledger = new ArtBudgetLedger(db);
    hosted.attachSettlement(ledger);
    const app = express();
    app.use(express.json());
    executor = registerRecipeRoutes(app, { db, mediaTasks: createMediaTaskStore(db, { isRunActive: () => true }),
      paths: { RUNTIME_DATA_DIR: path.join(root, 'data'), PROJECT_ROOT: root, PROJECTS_DIR: projectsDir(), SKILLS_DIR: path.join(root, 'skills'),
        USER_SKILLS_DIR: path.join(root, 'user-skills'), BUNDLED_PLUGINS_DIR: BUNDLED },
      http: { requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 }, anyAgentRunActive: () => false,
        sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } as never,
      authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true as never, resources: { listAllSkills: async () => [] },
      artBudget: { ledger, openpixoHosted: hosted, availableCredits: async () => 50, hasSession: async () => signedIn },
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterEach(async () => {
    hosted.close();
    server.closeAllConnections();
    await new Promise(done => server.close(done));
    await executor.initialized;
    closeDatabase();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  async function game(): Promise<string> {
    const id = `p_${randomUUID()}`;
    insertProject(db, { id, name: 'Game', metadata: { kind: 'other', engineProfile: { detectorVersion: 1, engine: 'godot', confidence: 'high', evidence: [], languages: [],
      assetRoots: ['art'], importMetadata: 'none', commands: {} } }, createdAt: 1, updatedAt: 1 } as never);
    mkdirSync(path.join(projectsDir(), id, 'art'), { recursive: true });
    await sharp({ create: { width: 40, height: 30, channels: 4, background: '#336699' } }).png().toFile(path.join(projectsDir(), id, 'art', 'knight.png'));
    return id;
  }
  const post = (url: string, body: Record<string, unknown>) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('prices one credit for the picture alone, and saves exactly what the service delivered', async () => {
    const id = await game();
    const request = { projectId: id, recipeId: 'act-cutout', inputs: { source: 'art/knight.png' } };
    const quoted = await post('/api/generate/quote', request);
    expect(quoted.status, await quoted.clone().text()).toBe(200);
    const quote = await quoted.json() as Extract<RecipeRunQuote, { paid: true }>;
    expect(quote).toMatchObject({ paid: true, credits: 1, count: 1, model: { provider: 'openpixo', id: 'openpixo-remove-bg' } });
    // Only the fixed prompt and the one picture: no art style, shape, size or style key.
    expect(cloud.quotes).toHaveLength(1);
    expect(cloud.quotes[0]!.service).toBe('openpixo-remove-bg');
    expect(cloud.quotes[0]!.params).toEqual({ prompt: OPENPIXO_REMOVE_BG_PROMPT, references: [expect.stringMatching(/^[0-9a-f]{64}$/)] });

    // Without the user's price nothing is spent.
    const unpriced = await post('/api/generate/runs', request);
    expect((await unpriced.json() as { error: { code: string } }).error.code).toBe('GENERATION_CONFIRMATION_REQUIRED');
    expect(cloud.charged).toBe(0);

    const started = await post('/api/generate/runs', { ...request, quoteId: quote.quoteId });
    expect(started.status, await started.clone().text()).toBe(202);
    const run = await executor.wait(ALL_GAMES, (await started.json() as RecipeRun).id);
    expect(run).toMatchObject({ status: 'ready', model: { provider: 'openpixo', id: 'openpixo-remove-bg' }, inputs: { name: 'knight' } });
    expect(cloud.charged).toBe(1);
    expect(run.candidates).toHaveLength(1);
    // Saved without the vendor's signature, with the delivered pixels exactly and at their size.
    const staged = await readFile(run.candidates[0]!.stagedFiles[0]!.ref);
    expect(staged.toString('latin1')).not.toContain('vendor.example');
    const pixels = async (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();
    expect((await pixels(staged)).equals(await pixels(CUTOUT))).toBe(true);

    const saved = await post(`/api/generate/runs/${run.id}/adopt`, { projectId: id, candidateIds: [run.candidates[0]!.id] });
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect((await saved.json() as RecipeRun).candidates[0]!.adoptedPaths).toEqual(['art/images/knight_cutout.png']);
  });

  it('acts on a result before it is saved and keeps that result\'s name', async () => {
    const id = await game();
    const resized = await post('/api/generate/runs', { projectId: id, recipeId: 'act-resize', inputs: { source: 'art/knight.png', name: 'hero' } });
    const made = await executor.wait(ALL_GAMES, (await resized.json() as RecipeRun).id);
    const request = { projectId: id, recipeId: 'act-cutout', inputs: {}, sourceCandidate: { runId: made.id, candidateId: made.candidates[0]!.id } };
    const response = await post('/api/generate/quote', request);
    expect(response.status, await response.clone().text()).toBe(200);
    const quote = await response.json() as Extract<RecipeRunQuote, { paid: true }>;
    expect(quote.credits).toBe(1);
    const run = await executor.wait(ALL_GAMES, (await (await post('/api/generate/runs', { ...request, quoteId: quote.quoteId })).json() as RecipeRun).id);
    expect(run).toMatchObject({ status: 'ready', inputs: { name: 'hero' } });
    await expect(readFile(path.join(projectsDir(), id, String(run.inputs.source)))).rejects.toMatchObject({ code: 'ENOENT' });
    // A raw path cannot grant authority to open a staged picture.
    const replay = await post('/api/generate/quote', { projectId: id, recipeId: 'act-cutout', inputs: { source: run.inputs.source } });
    expect(replay.status).toBeGreaterThanOrEqual(400);
    expect(cloud.quotes).toHaveLength(1);
  });

  it('tells a signed-out user it runs on credits, rather than to set up a provider', async () => {
    signedIn = false;
    const id = await game();
    const response = await post('/api/generate/quote', { projectId: id, recipeId: 'act-cutout', inputs: { source: 'art/knight.png' } });
    expect(response.status).toBe(409);
    expect((await response.json() as { error: { code: string; message: string } }).error).toEqual({ code: 'RECIPE_NO_MODEL',
      message: 'Background removal runs on OpenPixo credits: sign in to use it, or use the free flat-background tool.' });
    expect(cloud.quotes).toHaveLength(0);
  });

  it('is never offered to an agent as a picture maker', () => {
    const catalog = gameMediaModelCatalog([], true);
    expect(catalog.image).not.toContain('openpixo-remove-bg');
    expect(catalog.budgetImageModels).toEqual(['openpixo-image', 'openpixo-image-edit']);
  });
});
