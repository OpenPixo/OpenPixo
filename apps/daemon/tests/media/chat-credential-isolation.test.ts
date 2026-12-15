import { EventEmitter } from 'node:events';
import express, { type RequestHandler } from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { registerChatRoutes } from '../../src/routes/chat.js';

const seed = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../src/media/config.js', () => ({ seedProviderIfMissing: seed }));
vi.mock('../../src/connectionTest.js', () => ({
  validateUserProviderBaseUrl: async () => ({}),
  proxyDispatcherRequestInit: async () => ({ requestInit: {}, close: async () => {} }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  seed.mockClear();
});

it.each(['senseaudio', 'aihubmix'])('a %s chat request never saves its key to the media configuration', async provider => {
  const app = express();
  const register = vi.spyOn(app, 'post');
  const upstream = vi.fn(async () => new Response('unavailable', { status: 503 }));
  vi.stubGlobal('fetch', upstream);
  registerChatRoutes(app, {
    paths: {}, agents: {}, chat: {}, appConfig: {}, validation: {}, lifecycle: {}, authorizeProjectRequest: async () => true,
    http: { createSseResponse: () => ({ send: vi.fn(), end: vi.fn() }) },
  } as unknown as Parameters<typeof registerChatRoutes>[1]);
  const handler = register.mock.calls.find(([path]) => path === '/api/proxy/' + provider + '/stream')?.[1] as RequestHandler;
  const request = Object.assign(new EventEmitter(), { body: { apiKey: 'test-key', projectId: 'project-a', model: 'test-model', messages: [] } });
  await handler(request as unknown as express.Request, new EventEmitter() as express.Response, vi.fn());
  expect(upstream).toHaveBeenCalledOnce();
  expect(seed).not.toHaveBeenCalled();
});
