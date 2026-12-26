import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { GamePicturePlayerResponse } from '@openpixo/contracts';
import { registerGamePictureRoutes, type RegisterGamePictureRoutesDeps } from '../../../src/routes/game-picture.js';
import { toolTokenRegistry } from '../../../src/tool-tokens.js';

const app = express(), server = app.listen(0, '127.0.0.1');
let url: string;
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects/game/game/picture/player`;
  registerGamePictureRoutes(app, { sdkDir: path.resolve(import.meta.dirname, '../../../../../game-sdk'), db: { prepare: () => ({ get: () => ({ id: 'game', name: 'Game' }) }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGamePictureRoutesDeps);
});
afterAll(() => new Promise(done => server.close(done)));

it('hands over the player that ships with the app, with its guide', async () => {
  const { files } = await (await fetch(url)).json() as GamePicturePlayerResponse;
  expect(files.map(file => file.name)).toEqual(expect.arrayContaining(['index.ts', 'picture.ts', 'README.md']));
  // Every file it imports comes with it.
  const names = new Set(files.map(file => file.name));
  for (const { name, text } of files) for (const [, wanted] of text.matchAll(/from '\.\/([a-z]+)\.js'/gu)) expect(names, `${name} imports ${wanted}`).toContain(`${wanted}.ts`);
});

it('answers an agent only for its own game', async () => {
  const ask = (projectId: string) => fetch(url, { headers: { authorization: `Bearer ${toolTokenRegistry.mint({ projectId, runId: `run-${projectId}` }).token}` } });
  expect((await ask('game')).status).toBe(200);
  expect((await ask('other')).status).toBe(403);
});
