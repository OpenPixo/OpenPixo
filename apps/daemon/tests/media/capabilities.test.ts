import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Express, Request, RequestHandler, Response } from 'express';
import type { ArtBudgetApproval, ArtSpendingMode, GetMediaCapabilitiesResponse, ProjectArtBudget, Recipe } from '@openpixo/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as xaiTokens from '../../src/integrations/xai-tokens.js';
import { readMaskedConfig, type MaskedConfigResponse } from '../../src/media/config.js';
import { AUDIO_MODELS_BY_KIND, hostedAudioKind, IMAGE_MODELS, MEDIA_PROVIDERS, MODEL3D_MODELS, VIDEO_MODELS, type MediaModel } from '../../src/media/models.js';
import { configuredRecipeProviders, hostedRecipeModelIds, modelsForRecipe, RecipeNoModelError, selectRecipeModel } from '../../src/recipes/models.js';
import { registerMediaRoutes } from '../../src/routes/media.js';

const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryRoot() {
  const root = await mkdtemp(path.join(tmpdir(), 'pixo-media-capabilities-'));
  roots.push(root);
  return root;
}

function noop() {}

function functionProxy(overrides: Record<string, unknown> = {}) {
  return new Proxy(overrides, {
    get(target, property) {
      return property in target ? target[property as string] : noop;
    },
  });
}

function model(id: string, provider: string, caps: string[]): MediaModel {
  return { id, provider, caps, label: id, hint: '' };
}

const imageModels = [
  model('gateway-image', 'media-gateway', ['t2i', 'i2i']),
  model('gateway-image-2', 'media-gateway', ['t2i']),
  model('openai-image', 'openai', ['t2i']),
  model('custom-image', 'custom-image', ['t2i', 'i2i']),
  model('planned-image', 'replicate', ['t2i']),
  model('stub-image', 'stub', ['t2i']),
];
const videoModels = [
  model('gateway-video', 'media-gateway', ['t2v', 'i2v']),
  model('hyperframes-video', 'hyperframes', ['t2v']),
];
const audioModels = {
  music: [model('gateway-music', 'media-gateway', ['music'])],
  speech: [model('elevenlabs-speech', 'elevenlabs', ['tts'])],
  sfx: [],
};

function provider(
  overrides: Partial<MaskedConfigResponse['providers'][string]> = {},
): MaskedConfigResponse['providers'][string] {
  return { configured: true, source: 'stored', apiKeyTail: 'tail-secret', baseUrl: '', ...overrides };
}

function config(providers: MaskedConfigResponse['providers'] = {}): MaskedConfigResponse {
  return { providers, aliases: { effective: {}, env: {}, stored: {} } };
}

interface CapabilitiesExtras {
  /** Replaces the test catalogue, e.g. with the real one. */
  catalogue?: Record<string, unknown>;
  media?: Record<string, unknown>;
  auth?: Record<string, unknown>;
  projectStore?: Record<string, unknown>;
  appConfig?: Record<string, unknown>;
  request?: Partial<Request>;
}

async function capabilitiesResponse(
  readConfig: typeof readMaskedConfig = vi.fn(async () => config()),
  audio: typeof audioModels = audioModels,
  extras: CapabilitiesExtras = {},
) {
  const root = await temporaryRoot();
  const dataRoot = await temporaryRoot();
  const handlers = new Map<string, RequestHandler>();
  const app = new Proxy({}, {
    get: (_target, method) => (route: string, ...routeHandlers: RequestHandler[]) => {
      if (method === 'get') handlers.set(route, routeHandlers.at(-1)!);
    },
  }) as Express;
  const deps = {
    db: {},
    design: functionProxy(),
    http: {
      sendApiError: noop,
      requireLocalDaemonRequest: noop,
      isLocalSameOrigin: () => true,
      resolvedPortRef: { current: 0 }, anyAgentRunActive: () => false,
    },
    paths: { PROJECT_ROOT: root, PROJECTS_DIR: root, RUNTIME_DATA_DIR: dataRoot },
    ids: { randomUUID: () => 'unused' },
    auth: functionProxy(extras.auth),
    media: functionProxy({
      MEDIA_PROVIDERS,
      IMAGE_MODELS: imageModels,
      VIDEO_MODELS: videoModels,
      MODEL3D_MODELS: [model('gateway-3d', 'media-gateway', ['image-to-3d'])],
      AUDIO_MODELS_BY_KIND: audio,
      ...extras.catalogue,
      readMaskedConfig: readConfig,
      ...extras.media,
    }),
    appConfig: extras.appConfig ?? functionProxy(),
    nativeDialogs: functionProxy(),
    projectStore: functionProxy(extras.projectStore),
    projectFiles: functionProxy(),
    conversations: functionProxy(),
    research: functionProxy(),
    authorizeProjectRequest: async () => true,
    authorizeProjectToolRequest: async () => true,
  } as unknown as Parameters<typeof registerMediaRoutes>[1];
  registerMediaRoutes(app, deps);
  const handler = handlers.get('/api/media/capabilities');
  if (!handler) throw new Error('media capabilities route was not registered');
  let statusCode = 200;
  let body: unknown;
  const headers = new Map<string, unknown>();
  const response = {
    status(code: number) { statusCode = code; return this; },
    setHeader(name: string, value: unknown) { headers.set(name.toLowerCase(), value); return this; },
    json(value: unknown) { body = value; return this; },
  };
  await handler({ query: {}, get: () => undefined, ...extras.request } as unknown as Request, response as unknown as Response, noop);
  return { root, dataRoot, statusCode, headers, body: body as GetMediaCapabilitiesResponse };
}

describe('hosted audio and 3D recipes', () => {
  function mediaRecipe(surface: 'audio' | 'model3d', capability: string, recommendation: string): Recipe {
    return {
      surface, category: 'test', engines: ['any'], inputs: [], prompt: 'An effect', output: { dir: 'assets', name: 'effect' },
      models: { requires: [capability], recommended: [recommendation], fallback: [] },
    };
  }

  it('does not make a credit-only user look configured for audio', async () => {
    const readConfig = vi.fn(async () => config({ openpixo: provider() }));
    const response = await capabilitiesResponse(readConfig, AUDIO_MODELS_BY_KIND as typeof audioModels);
    expect(response.body.capabilities.sfx).toEqual({ configured: false, providers: [] });
    expect(response.body.capabilities.tts).toEqual({ configured: false, providers: [] });
    expect(response.body.capabilities.music).toEqual({ configured: false, providers: [] });
  });

  it.each([
    ['sfx', 'openpixo-sfx'],
    ['tts', 'openpixo-voice'],
    ['music', 'openpixo-music'],
  ])('only selects a hosted %s model on the eligible hosted path', (capability, id) => {
    const available = configuredRecipeProviders(config({ openpixo: provider() }), false);
    expect(available.has('openpixo')).toBe(false);
    const recipe = mediaRecipe('audio', capability, id);
    const models = modelsForRecipe(recipe);
    expect(() => selectRecipeModel(recipe, models, available, id)).toThrow(RecipeNoModelError);
    expect(() => selectRecipeModel(recipe, models, new Set(['openpixo']))).toThrow(RecipeNoModelError);
    const hosted = hostedRecipeModelIds(recipe, false);
    expect(selectRecipeModel(recipe, models, available, undefined, hosted).id).toBe(id);
    const ownProvider = capability === 'music' ? 'suno' : 'elevenlabs';
    const own = new Set([ownProvider]);
    expect(selectRecipeModel(recipe, models, own, undefined, hosted).provider).toBe(ownProvider);
    expect(selectRecipeModel(recipe, models, own, id, hosted).id).toBe(id);
  });

  it('requires a reference and hosted eligibility for 3D, even with an explicit model', () => {
    const recipe = mediaRecipe('model3d', 'image-to-3d', 'openpixo-model3d');
    const models = modelsForRecipe(recipe);
    const available = configuredRecipeProviders(config({ openpixo: provider() }), false);
    expect(() => selectRecipeModel(recipe, models, new Set(['openpixo']), 'openpixo-model3d')).toThrow(RecipeNoModelError);
    expect(() => selectRecipeModel(recipe, models, available, undefined, hostedRecipeModelIds(recipe, false))).toThrow(RecipeNoModelError);
    const hosted = hostedRecipeModelIds(recipe, true);
    expect(selectRecipeModel(recipe, models, available, undefined, hosted).id).toBe('openpixo-model3d');
    expect(selectRecipeModel(recipe, models, available, 'openpixo-model3d-high', hosted).id).toBe('openpixo-model3d-high');
    expect(selectRecipeModel(recipe, models, new Set(['media-gateway']), undefined, hosted).provider).toBe('media-gateway');
  });

  it('gives each hosted audio model the kind and neutral naming the catalogue promises', () => {
    expect(hostedAudioKind('openpixo-sfx')).toBe('sfx');
    expect(hostedAudioKind('openpixo-voice')).toBe('speech');
    expect(hostedAudioKind('openpixo-music')).toBe('music');
    expect(hostedAudioKind('openpixo-image')).toBeNull();
    expect(hostedAudioKind('elevenlabs-sfx')).toBeNull();
    const hosted = Object.values(AUDIO_MODELS_BY_KIND).flat().filter((entry) => entry.provider === 'openpixo');
    expect(hosted.map((entry) => entry.id).sort()).toEqual(['openpixo-music', 'openpixo-sfx', 'openpixo-voice']);
    for (const entry of hosted) {
      expect(entry.default).toBeUndefined();
      expect(`${entry.label} ${entry.hint}`).not.toMatch(/\bfal\b|elevenlabs|minimax/iu);
    }
  });
});

describe('GET /api/media/capabilities', () => {
  it('reports every catalogue capability as unconfigured when no providers are configured', async () => {
    const readConfig = vi.fn(async () => config());
    const response = await capabilitiesResponse(readConfig);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ capabilities: {
      t2i: { configured: false, providers: [] },
      i2i: { configured: false, providers: [] },
      t2v: { configured: false, providers: [] },
      i2v: { configured: false, providers: [] },
      'image-to-3d': { configured: false, providers: [] },
      music: { configured: false, providers: [] },
      tts: { configured: false, providers: [] },
    } });
    expect(readConfig).toHaveBeenCalledOnce();
    // The Generate panel waits on this read: it must never launch an agent CLI to answer.
    expect(readConfig).toHaveBeenCalledWith(response.root, {
      refreshCredentials: false,
      cachedAgentDetection: true,
      dataDir: response.dataRoot,
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('only covers capabilities supplied by configured providers and deduplicates provider IDs', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => config({
      'media-gateway': provider(),
      openai: provider(),
      elevenlabs: provider({ configured: false, source: 'unset' }),
    })));

    expect(response.body).toEqual({ capabilities: {
      t2i: { configured: true, providers: ['media-gateway', 'openai'] },
      i2i: { configured: true, providers: ['media-gateway'] },
      t2v: { configured: true, providers: ['media-gateway'] },
      i2v: { configured: true, providers: ['media-gateway'] },
      'image-to-3d': { configured: true, providers: ['media-gateway'] },
      music: { configured: true, providers: ['media-gateway'] },
      tts: { configured: false, providers: [] },
    } });
  });

  it('accepts a custom image base URL without requiring an API key', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => config({
      'custom-image': provider({ configured: false, source: 'unset', baseUrl: 'http://127.0.0.1:4321/v1' }),
    })));

    expect(response.body.capabilities.t2i).toEqual({ configured: true, providers: ['custom-image'] });
    expect(response.body.capabilities.i2i).toEqual({ configured: true, providers: ['custom-image'] });
    expect(response.body.capabilities.music).toEqual({ configured: false, providers: [] });
  });

  it('does not count planned providers, local HyperFrames rendering, or the test stub', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => config({
      replicate: provider(),
      hyperframes: provider(),
      stub: provider(),
    })));

    expect(Object.values(response.body.capabilities)).toEqual(
      Array.from({ length: 7 }, () => ({ configured: false, providers: [] })),
    );
  });

  it('returns only boolean status and provider IDs, without masked configuration details', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => config({
      'media-gateway': provider({
        apiKeyTail: 'private-key-tail',
        source: 'private-source',
        baseUrl: 'https://user:private-password@provider.invalid/v1?api_key=private-query',
        model: 'private-model',
      }),
    })));

    expect(response.statusCode).toBe(200);
    expect(JSON.stringify(response.body)).not.toContain('private-');
    for (const capability of Object.values(response.body.capabilities)) {
      expect(Object.keys(capability).sort()).toEqual(['configured', 'providers']);
      expect(typeof capability.configured).toBe('boolean');
      expect(capability.providers.every((id) => typeof id === 'string')).toBe(true);
    }
  });

  it('does not return credential details if reading configuration fails', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => {
      throw new Error('credential=private-secret https://user:password@provider.invalid');
    }));

    expect(response.statusCode).toBe(500);
    expect(response.body).toEqual({ error: 'Unable to read media capabilities' });
  });
});

// C11: a signed-in credits user was told animation was impossible, because only own
// tools counted. Hosted kinds are listed beside them, never as `configured`.
describe('GET /api/media/capabilities for a signed-in credits user', () => {
  const realCatalogue = { IMAGE_MODELS, VIDEO_MODELS, MODEL3D_MODELS };

  function budget(limitCredits: number, usedCredits = 0): ProjectArtBudget {
    return { limitCredits, spentCredits: usedCredits, reservedCredits: 0, usedCredits, remainingCredits: Math.max(0, limitCredits - usedCredits) };
  }

  function ledger(budgets: Record<string, ProjectArtBudget | null>, mode: ArtSpendingMode = 'ask', approval: ArtBudgetApproval | null = null) {
    return {
      read: vi.fn((projectId: string) => budgets[projectId] ?? null),
      readMode: vi.fn((_projectId: string) => mode),
      readApproval: vi.fn((_projectId: string) => approval),
    };
  }

  const projects = { getProject: (_db: unknown, id: string) => (['game-1', 'game-2'].includes(id) ? { id, metadata: {} } : undefined) };

  function signedIn(extras: CapabilitiesExtras = {}, artBudget = ledger({})) {
    return capabilitiesResponse(vi.fn(async () => config()), AUDIO_MODELS_BY_KIND as typeof audioModels, {
      catalogue: realCatalogue,
      projectStore: projects,
      ...extras,
      media: { hasCloudSession: async () => true, artBudget, ...extras.media },
    });
  }

  it('leaves a signed-out answer exactly as it was', async () => {
    const response = await capabilitiesResponse(vi.fn(async () => config()), AUDIO_MODELS_BY_KIND as typeof audioModels, {
      catalogue: realCatalogue,
      media: { hasCloudSession: async () => false, artBudget: ledger({ 'game-1': budget(100) }) },
      request: { query: { projectId: 'game-1' } },
      projectStore: projects,
    });
    expect(response.body.hosted).toBeUndefined();
    expect(response.body.capabilities['i2v-loop']).toEqual({ configured: false, providers: [] });
    for (const status of Object.values(response.body.capabilities)) expect(status.hosted).toBeUndefined();
  });

  it('lists the hosted looping clip for i2v-loop, through recipes only, without calling it configured', async () => {
    const response = await signedIn();
    expect(response.statusCode).toBe(200);
    expect(response.body.capabilities['i2v-loop']).toEqual({
      configured: false,
      providers: [],
      hosted: { paidWith: 'credits', services: ['openpixo-walk-video'], recipesOnly: true },
    });
    expect(response.body.hosted).toEqual({ paidWith: 'credits', artBudget: null });
  });

  it('lists hosted image, audio and every 3D quality on credits', async () => {
    const { capabilities } = (await signedIn()).body;
    expect(capabilities.t2i?.hosted).toEqual({ paidWith: 'credits', services: ['openpixo-image'] });
    expect(capabilities.i2i?.hosted).toEqual({ paidWith: 'credits', services: ['openpixo-image-edit'] });
    expect(capabilities.sfx?.hosted?.services).toEqual(['openpixo-sfx']);
    expect(capabilities.tts?.hosted?.services).toEqual(['openpixo-voice']);
    expect(capabilities.music?.hosted?.services).toEqual(['openpixo-music']);
    expect(capabilities['remove-bg']?.hosted).toEqual({ paidWith: 'credits', services: ['openpixo-remove-bg'], recipesOnly: true });
    expect([...capabilities['image-to-3d']?.hosted?.services ?? []].sort()).toEqual(['openpixo-model3d', 'openpixo-model3d-draft', 'openpixo-model3d-high']);
    for (const [capability, status] of Object.entries(capabilities)) {
      expect(status.configured).toBe(false);
      expect(status.providers).not.toContain('openpixo');
      if (capability !== 'i2v-loop' && capability !== 'remove-bg') expect(status.hosted?.recipesOnly).toBeUndefined();
    }
  });

  it('says when the user picked credits for images, so a page shows their price', async () => {
    const appConfig = (agentImageModel?: string) => functionProxy({ readAppConfig: async () => ({ agentImageModel }) });
    expect((await signedIn({ appConfig: appConfig('openpixo-image') })).body.hosted).toEqual({ paidWith: 'credits', artBudget: null, imagesFirst: true });
    expect((await signedIn({ appConfig: appConfig('codex-image') })).body.hosted).toEqual({ paidWith: 'credits', artBudget: null });
  });

  it('never names the upstream media vendor', async () => {
    const text = JSON.stringify((await signedIn()).body);
    expect(text).not.toMatch(/\bfal\b|fal-ai|fal\.ai|elevenlabs|minimax|tripo|hunyuan|seedance|kling/iu);
  });

  it('reports the token project\'s budget and spending mode to an agent', async () => {
    const approval: ArtBudgetApproval = { approvedCredits: 30, usedCredits: 10, remainingCredits: 20, runId: null, approvedAt: 1 };
    const art = ledger({ 'game-1': budget(200, 50), 'game-2': budget(999) }, 'ask', approval);
    const response = await signedIn({
      auth: { optionalToolGrantFromRequest: () => ({ projectId: 'game-1', runId: 'run-1' }) },
      // A token's own project wins over one the caller names.
      request: { query: { projectId: 'game-2' } },
    }, art);
    expect(response.body.hosted).toEqual({
      paidWith: 'credits',
      artBudget: { state: 'set', limitCredits: 200, remainingCredits: 150, mode: 'ask', approvedCredits: 20 },
    });
    expect(art.read).toHaveBeenCalledWith('game-1');
    expect(art.read).not.toHaveBeenCalledWith('game-2');
  });

  it('does not offer an approval another run already claimed', async () => {
    const approval: ArtBudgetApproval = { approvedCredits: 30, usedCredits: 0, remainingCredits: 30, runId: 'run-other', approvedAt: 1 };
    const response = await signedIn({
      auth: { optionalToolGrantFromRequest: () => ({ projectId: 'game-1', runId: 'run-1' }) },
    }, ledger({ 'game-1': budget(100) }, 'auto', approval));
    expect(response.body.hosted?.artBudget).toEqual({ state: 'set', limitCredits: 100, remainingCredits: 100, mode: 'auto' });
  });

  it('says when the budget is not set yet, or set to no credits', async () => {
    const unset = await signedIn({ request: { query: { projectId: 'game-1' } } }, ledger({}));
    expect(unset.body.hosted?.artBudget).toEqual({ state: 'unset', mode: 'ask' });
    const off = await signedIn({ request: { query: { projectId: 'game-1' } } }, ledger({ 'game-1': budget(0) }));
    expect(off.body.hosted?.artBudget).toEqual({ state: 'off', limitCredits: 0, remainingCredits: 0, mode: 'ask' });
  });

  it('names no budget for a project that does not exist', async () => {
    const response = await signedIn({ request: { query: { projectId: 'missing' } } }, ledger({ missing: budget(100) }));
    expect(response.body.hosted).toEqual({ paidWith: 'credits', artBudget: null });
  });

  it('treats a failed session check as signed out', async () => {
    const response = await signedIn({ media: { hasCloudSession: async () => { throw new Error('offline'); } } });
    expect(response.statusCode).toBe(200);
    expect(response.body.hosted).toBeUndefined();
    expect(response.body.capabilities['i2v-loop']).toEqual({ configured: false, providers: [] });
  });
});

describe('media configuration status without credential refresh', () => {
  it.each([
    { label: 'fresh access token', expired: false, refreshToken: '', configured: true },
    { label: 'expired renewable token', expired: true, refreshToken: 'refresh-secret', configured: true },
    { label: 'expired token without renewal', expired: true, refreshToken: '', configured: false },
  ])('reports $label without provider calls or token writes', async ({ expired, refreshToken, configured }) => {
    const root = await temporaryRoot();
    vi.stubEnv('PIXO_DATA_DIR', root);
    vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', root);
    vi.stubEnv('PIXO_SANDBOX_MODE', '1');
    vi.stubEnv('PIXO_GROK_API_KEY', '');
    vi.stubEnv('XAI_API_KEY', '');
    const fetchSpy = vi.fn(() => { throw new Error('unexpected provider call'); });
    vi.stubGlobal('fetch', fetchSpy);
    await xaiTokens.setXAIToken(root, {
      accessToken: 'access-secret',
      refreshToken,
      expiresAt: Date.now() + (expired ? -1_000 : 3_600_000),
      tokenType: 'Bearer',
      savedAt: Date.now(),
    });
    const tokenPath = path.join(root, 'xai-tokens.json');
    const before = await readFile(tokenPath, 'utf8');

    const result = await readMaskedConfig(root, { refreshCredentials: false });

    expect(result.providers.grok).toEqual({
      configured,
      source: configured ? 'oauth-xai-stored' : 'unset',
      apiKeyTail: '',
      baseUrl: '',
    });
    expect(JSON.stringify(result)).not.toContain('access-secret');
    expect(JSON.stringify(result)).not.toContain('refresh-secret');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await readFile(tokenPath, 'utf8')).toBe(before);
  });

  it('reads native xAI tokens from the explicit data root when the media config directory is overridden', async () => {
    const projectRoot = await temporaryRoot();
    const dataRoot = await temporaryRoot();
    const mediaConfigRoot = await temporaryRoot();
    vi.stubEnv('PIXO_DATA_DIR', dataRoot);
    vi.stubEnv('PIXO_MEDIA_CONFIG_DIR', mediaConfigRoot);
    vi.stubEnv('PIXO_SANDBOX_MODE', '1');
    vi.stubEnv('PIXO_GROK_API_KEY', '');
    vi.stubEnv('XAI_API_KEY', '');
    const fetchSpy = vi.fn(() => { throw new Error('unexpected provider call'); });
    vi.stubGlobal('fetch', fetchSpy);
    await xaiTokens.setXAIToken(dataRoot, {
      accessToken: 'explicit-root-access-secret',
      refreshToken: 'explicit-root-refresh-secret',
      expiresAt: Date.now() - 1_000,
      tokenType: 'Bearer',
      savedAt: Date.now(),
    });
    const getTokenSpy = vi.spyOn(xaiTokens, 'getXAIToken');

    const result = await readMaskedConfig(projectRoot, {
      refreshCredentials: false,
      dataDir: dataRoot,
    });

    expect(result.providers.grok).toEqual({
      configured: true,
      source: 'oauth-xai-stored',
      apiKeyTail: '',
      baseUrl: '',
    });
    expect(getTokenSpy).toHaveBeenCalledWith(dataRoot);
    expect(getTokenSpy).not.toHaveBeenCalledWith(mediaConfigRoot);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain('explicit-root-');
  });
});
