import type http from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startServer } from '../src/server.js';

type FetchInput = Parameters<typeof fetch>[0];
type FetchInit = Parameters<typeof fetch>[1];

const realFetch = globalThis.fetch;

describe('reasoningExecution egress policy', () => {
  let baseUrl: string;
  let server: http.Server | null = null;

  beforeAll(async () => {
    const started = await startServer({ port: 0, returnServer: true }) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  afterAll(() => new Promise<void>((resolve) => {
    if (!server) return resolve();
    server.close(() => resolve());
  }));

  function stubUnexpectedUpstreamFetch() {
    const fetchMock = vi.fn((input: FetchInput, init?: FetchInit) => {
      const url = String(input);
      if (url.startsWith(baseUrl)) return realFetch(input, init);
      throw new Error(`unexpected upstream fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  async function postJson(path: string, body: unknown): Promise<Response> {
    return realFetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  async function expectReasoningDenied(
    path: string,
    body: Record<string, unknown>,
    expected: { routeKind: string; provider: string; code?: string; status?: number },
  ) {
    const fetchMock = stubUnexpectedUpstreamFetch();
    const res = await postJson(path, body);
    expect(res.status).toBe(expected.status ?? 403);
    const payload = await res.json() as {
      error: {
        code: string;
        data: Record<string, unknown>;
      };
    };
    expect(payload.error.code).toBe(expected.code ?? 'reasoning_execution_disabled');
    expect(payload.error.data).toMatchObject({
      routeKind: expected.routeKind,
      provider: expected.provider,
    });
    if (typeof body.apiKey === 'string') {
      expect(JSON.stringify(payload)).not.toContain(body.apiKey);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  }

  const disabledPolicy = { mode: 'disabled' };

  it.each([
    { label: 'missing mode object', reasoningExecution: {} },
    { label: 'invalid mode object', reasoningExecution: { mode: 'off' } },
    { label: 'null value', reasoningExecution: null },
    { label: 'array value', reasoningExecution: [] },
  ])('rejects malformed reasoningExecution before upstream fetch: $label', async ({ reasoningExecution }) => {
    await expectReasoningDenied(
      '/api/test/connection',
      {
        mode: 'provider',
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-openai',
        model: 'gpt-test',
        reasoningExecution,
      },
      {
        status: 400,
        routeKind: 'connection_test',
        provider: 'openai',
        code: 'reasoning_execution_invalid_policy',
      },
    );
  });

  it.each([
    { provider: 'anthropic', baseUrl: 'https://api.anthropic.com', apiKey: 'sk-ant', model: 'claude-test' },
    { provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-openai', model: 'gpt-test' },
    { provider: 'azure', baseUrl: 'https://resource.openai.azure.com', apiKey: 'azure-key', model: 'deployment-one' },
    { provider: 'google', baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'google-key', model: 'gemini-test' },
    { provider: 'ollama', baseUrl: 'https://ollama.example.com', apiKey: 'ollama-key', model: 'llama3' },
  ])('blocks disabled $provider connection tests before upstream fetch', async ({ provider, ...body }) => {
    await expectReasoningDenied(
      '/api/test/connection',
      { mode: 'provider', protocol: provider, ...body, reasoningExecution: disabledPolicy },
      { routeKind: 'connection_test', provider },
    );
  });

  it('blocks disabled provider model discovery before upstream fetch', async () => {
    await expectReasoningDenied(
      '/api/provider/models',
      {
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-openai',
        reasoningExecution: disabledPolicy,
      },
      { routeKind: 'provider_models', provider: 'openai' },
    );
  });

  it('allows provider egress only when base URL and model are allowlisted', async () => {
    const fetchMock = vi.fn((input: FetchInput, init?: FetchInit) => {
      const url = String(input);
      if (url.startsWith(baseUrl)) return realFetch(input, init);
      if (url === 'http://localhost:1234/v1/models') {
        return Promise.resolve(Response.json({ data: [{ id: 'gpt-test' }] }));
      }
      return Promise.resolve(Response.json({ choices: [{ message: { content: 'ok' } }] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await postJson('/api/test/connection', {
      mode: 'provider',
      protocol: 'openai',
      baseUrl: 'http://localhost:1234/v1/',
      apiKey: 'sk-openai',
      model: 'gpt-test',
      reasoningExecution: {
        mode: 'allowlist',
        allowedBaseUrls: ['http://localhost:1234/v1'],
        allowedModels: ['gpt-test'],
      },
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:1234/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('canonicalizes Google model ids before checking the allowlist', async () => {
    const fetchMock = vi.fn((input: FetchInput, init?: FetchInit) => {
      const url = String(input);
      if (url.startsWith(baseUrl)) return realFetch(input, init);
      return Promise.resolve(Response.json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await postJson('/api/test/connection', {
      mode: 'provider',
      protocol: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com',
      apiKey: 'google-key',
      model: 'models/gemini-test',
      reasoningExecution: {
        mode: 'allowlist',
        allowedBaseUrls: ['https://generativelanguage.googleapis.com'],
        allowedModels: ['gemini-test'],
      },
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it.each([
    { label: 'base URL', baseUrl: 'https://api.openai.com/v1', model: 'gpt-test' },
    { label: 'model', baseUrl: 'http://localhost:1234/v1', model: 'gpt-other' },
  ])('denies allowlist egress when the $label is not allowlisted', async ({ baseUrl: providerUrl, model }) => {
    await expectReasoningDenied(
      '/api/test/connection',
      {
        mode: 'provider',
        protocol: 'openai',
        baseUrl: providerUrl,
        apiKey: 'sk-openai',
        model,
        reasoningExecution: {
          mode: 'allowlist',
          allowedBaseUrls: ['http://localhost:1234/v1'],
          allowedModels: ['gpt-test'],
        },
      },
      {
        routeKind: 'connection_test',
        provider: 'openai',
        code: 'reasoning_execution_not_allowlisted',
      },
    );
  });

  it('honors explicit allowlist denial flags for discovery, tests, and finalize', async () => {
    const policy = {
      mode: 'allowlist',
      allowedBaseUrls: ['http://localhost:1234/v1'],
      allowedModels: ['gpt-test'],
      denyProviderDiscovery: true,
      denyConnectionTests: true,
      denyFinalize: true,
    };

    await expectReasoningDenied(
      '/api/provider/models',
      {
        protocol: 'openai',
        baseUrl: 'http://localhost:1234/v1',
        apiKey: 'sk-openai',
        reasoningExecution: policy,
      },
      {
        routeKind: 'provider_models',
        provider: 'openai',
        code: 'reasoning_execution_not_allowlisted',
      },
    );
    await expectReasoningDenied(
      '/api/test/connection',
      {
        mode: 'provider',
        protocol: 'openai',
        baseUrl: 'http://localhost:1234/v1',
        apiKey: 'sk-openai',
        model: 'gpt-test',
        reasoningExecution: policy,
      },
      {
        routeKind: 'connection_test',
        provider: 'openai',
        code: 'reasoning_execution_not_allowlisted',
      },
    );
  });
});
