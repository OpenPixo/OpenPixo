import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import type { SoundLibraryAddResponse, SoundLibrarySearchResponse } from '@openpixo/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, updateProject } from '../../src/db.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { registerSoundLibraryRoutes, type RegisterSoundLibraryRoutesDeps } from '../../src/sound-library/routes.js';
import { SoundLibraryService } from '../../src/sound-library/service.js';
import { cloudCatalog, mp3Bytes } from './fixture.js';

let root: string;
let db: ReturnType<typeof openDatabase>;
let server: Server;
let base: string;
let signedIn: boolean;
let allowOrigin: boolean;
let authorize: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'openpixo-sound-routes-'));
  db = openDatabase(root, { dataDir: root });
  db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('game', 'Game', 1, 1);
  updateProject(db, 'game', { metadata: { kind: 'other', engineProfile: { engine: 'godot', assetRoots: ['.'] } as never } });
  signedIn = true;
  allowOrigin = true;
  authorize = vi.fn(async () => true);
  const soundLibrary = new SoundLibraryService({
    dir: path.join(root, 'sound-library'),
    account: { hasSession: async () => signedIn, audioLibrary: async () => cloudCatalog() },
    fetch: async () => new Response(mp3Bytes()),
  });
  const app = express();
  app.use(express.json());
  const deps: RegisterSoundLibraryRoutesDeps = {
    db, soundLibrary,
    paths: { PROJECTS_DIR: path.join(root, 'projects') } as RegisterSoundLibraryRoutesDeps['paths'],
    http: { requireLocalDaemonRequest: (_req, _res, next) => next(), isLocalSameOrigin: () => allowOrigin, resolvedPortRef: { current: 0 },
      sendApiError: (res, status, code, message) => res.status(status).json({ error: { code, message } }) } as RegisterSoundLibraryRoutesDeps['http'],
    authorizeProjectRequest: authorize as unknown as RegisterSoundLibraryRoutesDeps['authorizeProjectRequest'],
    authorizeProjectToolRequest: async (_res, projectId) => ({ projectId }),
  };
  registerSoundLibraryRoutes(app, deps);
  server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterEach(async () => {
  server?.closeAllConnections();
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  closeDatabase();
  await rm(root, { recursive: true, force: true });
});

const add = (body: unknown, token?: string) => fetch(`${base}/api/sound-library/add`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const written = () => existsSync(path.join(root, 'projects', 'game', 'audio'));

it('searches with the filters in the query', async () => {
  const response = await fetch(`${base}/api/sound-library?kind=sfx&feel=soft&maxSeconds=1&limit=10`);
  expect(response.status).toBe(200);
  const body = await response.json() as SoundLibrarySearchResponse;
  expect(body.items.map(item => item.id)).toEqual(['ui-soft-tap']);
  expect(response.headers.get('cache-control')).toBe('no-store');
});

it.each([['kind=voice'], ['minSeconds=soon'], ['limit=0'], ['limit=500'], ['loop=maybe'], ['offset=-1']])('refuses a bad filter (%s)', async (query) => {
  expect((await fetch(`${base}/api/sound-library?${query}`)).status).toBe(400);
});

it('says which filters exist when one does not', async () => {
  const response = await fetch(`${base}/api/sound-library?kind=music&style=fantasy`);
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining('Choose from: horror, menu') } });
});

it('adds to the game in its engine\'s folder once the user may write files there', async () => {
  const response = await add({ projectId: 'game', ids: ['ambience-rain-on-roof'] });
  expect(response.status).toBe(200);
  const body = await response.json() as SoundLibraryAddResponse;
  expect(body.added.map(file => file.path)).toEqual(['audio/sfx/ambience-rain-on-roof.mp3']);
  expect(body.termsNote).toMatch(/not published usage terms/u);
  expect(authorize).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'game', { mode: 'write', capability: 'writeFiles' });
  const record = JSON.parse(await readFile(path.join(root, 'projects', 'game', 'audio', 'sfx', 'sound-library.json'), 'utf8'));
  expect(record.files[0].id).toBe('ambience-rain-on-roof');
});

it('adds for an agent whose run belongs to the game', async () => {
  const { token } = toolTokenRegistry.mint({ runId: 'run-own', projectId: 'game' });
  expect((await add({ projectId: 'game', ids: ['ambience-rain-on-roof'] }, token)).status).toBe(200);
  expect(written()).toBe(true);
  // The token decides, not the user's own authority over the folder.
  expect(authorize).not.toHaveBeenCalled();
});

it('refuses an agent of another game and one whose run is over', async () => {
  const foreign = toolTokenRegistry.mint({ runId: 'run-other', projectId: 'other-game' }).token;
  const expired = toolTokenRegistry.mint({ runId: 'run-over', projectId: 'game', ttlMs: 1, nowMs: Date.now() - 60_000 }).token;
  for (const token of [foreign, expired]) {
    const response = await add({ projectId: 'game', ids: ['ambience-rain-on-roof'] }, token);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } });
  }
  expect(written()).toBe(false);
});

it('waits for the plan before an agent adds files, while the user still may', async () => {
  updateProject(db, 'game', { metadata: { kind: 'other', gamePlan: { status: 'planning' }, engineProfile: { engine: 'godot', assetRoots: ['.'] } } as never });
  const { token } = toolTokenRegistry.mint({ runId: 'run-planning', projectId: 'game' });
  const response = await add({ projectId: 'game', ids: ['ambience-rain-on-roof'] }, token);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: { code: 'GAME_PLAN_NOT_APPROVED' } });
  expect(written()).toBe(false);
  expect((await add({ projectId: 'game', ids: ['ambience-rain-on-roof'] })).status).toBe(200);
});

it('answers a signed-out add with a notice, not an error', async () => {
  signedIn = false;
  const response = await add({ projectId: 'game', ids: ['ui-soft-tap'] });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ signedIn: false, notice: 'signed-out', added: [] });
});

it('checks the request before touching the game', async () => {
  expect((await add({ projectId: 'game', ids: [] })).status).toBe(400);
  expect((await add({ projectId: 'game', ids: Array.from({ length: 21 }, (_, index) => `ui-${index}`) })).status).toBe(400);
  expect((await add({ projectId: 'game', ids: ['Not An Id'] })).status).toBe(400);
  expect((await add({ projectId: 'game', ids: ['ui-soft-tap'], folder: 7 })).status).toBe(400);
  expect((await add({ projectId: 'nope', ids: ['ui-soft-tap'] })).status).toBe(404);
  expect((await add({ projectId: 'game', ids: ['ui-unknown'] })).status).toBe(404);
  allowOrigin = false;
  expect((await add({ projectId: 'game', ids: ['ui-soft-tap'] })).status).toBe(403);
  allowOrigin = true;
  authorize.mockImplementationOnce(async (_req, res) => { res.status(403).json({ error: { code: 'FORBIDDEN', message: 'no' } }); return false; });
  expect((await add({ projectId: 'game', ids: ['ui-soft-tap'] })).status).toBe(403);
});
