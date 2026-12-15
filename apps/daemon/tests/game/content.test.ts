import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createGameContent, GAME_CONTENT_PATH, previewGameContent, type GameContentResponse,
} from '@openpixo/contracts';
import { applyGameContent, readGameContent } from '../../src/game/content.js';
import { runGameContentCli, runGameContentDispatch } from '../../src/game/content-cli.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { checkpointStore } from '../../src/projects/checkpoint-store.js';
import { ProjectCheckpoints } from '../../src/projects/checkpoints.js';
import { registerGameContentRoutes, type RegisterGameContentRoutesDeps } from '../../src/routes/game-content.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

const { getProject } = vi.hoisted(() => ({ getProject: vi.fn() }));
vi.mock('../../src/db.js', () => ({ getProject }));

let temp: string;
let root: string;
// Simulate the underlying snapshot, leaving the real per-project lock in place.
const checkpointIo = ProjectCheckpoints.prototype as unknown as { snapshotUnderLock: ProjectCheckpoints['snapshot'] };
const store = () => checkpointStore(path.join(temp, 'data'), 'game');
const generated = () => previewGameContent({ document: createGameContent(), action: 'generate', kind: 'enemies', count: 10, seed: 12 });
const save = (document = generated().document, fileHash: string | null = null) =>
  applyGameContent(root, { action: 'replace', document, fileHash }, store());

beforeEach(async () => {
  temp = await mkdtemp(path.join(tmpdir(), 'pixo-content-'));
  root = path.join(temp, 'game');
  await mkdir(root);
  getProject.mockReturnValue({ id: 'game', metadata: {} });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(temp, { recursive: true, force: true });
});

it('keeps previews, validation failures and stale saves off disk and serializes competing edits', async () => {
  const document = createGameContent();
  const preview = await applyGameContent(root, { action: 'generate', document, kind: 'cards' }, store());
  expect(preview.document.tables.find(t => t.kind === 'cards')!.rows.length).toBeGreaterThan(0);
  const invalid = generated().document;
  invalid.tables.find(t => t.kind === 'enemies')!.rows[0]!.enemyHp = -42;
  expect((await save(invalid)).issues.length).toBeGreaterThan(0);
  expect((await readGameContent(root)).fileHash).toBeNull();
  expect(await readdir(root)).toEqual([]);
  const snapshot = vi.spyOn(checkpointIo, 'snapshotUnderLock').mockResolvedValue(null);
  const first = await save();
  const writes = await Promise.allSettled([save(document, first.fileHash), save(preview.document, first.fileHash)]);
  expect(writes.filter(w => w.status === 'fulfilled')).toHaveLength(1);
  expect(writes.find(w => w.status === 'rejected')).toMatchObject({ reason: { code: 'CONTENT_FILE_CHANGED' } });
  expect(snapshot).toHaveBeenCalledTimes(2);
  expect(await readdir(path.join(root, 'src'))).toEqual(['openpixo-content.json']);
});

it('detects an external save while checkpointing and aborts if the checkpoint failed', async () => {
  const file = path.join(root, GAME_CONTENT_PATH);
  const snapshot = vi.spyOn(checkpointIo, 'snapshotUnderLock').mockRejectedValueOnce(new Error('fault'));
  await expect(save()).rejects.toMatchObject({ code: 'CONTENT_CHECKPOINT_FAILED' });
  expect(await readdir(root)).toEqual([]);
  snapshot.mockImplementationOnce(async () => {
    await mkdir(path.dirname(file));
    await writeFile(file, 'external');
    return null;
  });
  await expect(save()).rejects.toMatchObject({ code: 'CONTENT_FILE_CHANGED' });
  await expect(readGameContent(root)).rejects.toMatchObject({ code: 'CONTENT_INVALID_DOCUMENT' });
  expect(await readFile(file, 'utf8')).toBe('external');
});

it('refuses a linked source directory for reads and writes', async () => {
  const outside = path.join(temp, 'outside');
  await mkdir(outside);
  await symlink(outside, path.join(root, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
  await expect(readGameContent(root)).rejects.toMatchObject({ code: 'CONTENT_UNSAFE_PATH' });
  await expect(save()).rejects.toMatchObject({ code: 'CONTENT_UNSAFE_PATH' });
  expect(await readdir(outside)).toEqual([]);
});

it('serves web and CLI through one project-bound route, including plan mode, generation, restore and simulation', async () => {
  const app = express();
  app.use(express.json());
  const local = vi.fn(() => true);
  registerGameContentRoutes(app, {
    db: {}, paths: { PROJECTS_DIR: temp, RUNTIME_DATA_DIR: path.join(temp, 'data') },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { sendApiError, requireLocalDaemonRequest: (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
      isLocalSameOrigin: local, resolvedPortRef: { current: 0 } },
  } as unknown as RegisterGameContentRoutesDeps);
  const server = app.listen(0, '127.0.0.1');
  const tokens: string[] = [];
  const previous = process.exitCode;
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    const base = `http://127.0.0.1:${address.port}`;
    const url = base + '/api/projects/game/game/content';
    const body = { action: 'replace', document: createGameContent(), fileHash: null };
    const post = (payload: unknown, token?: string) => fetch(url, { method: 'POST', headers: {
      'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }, body: JSON.stringify(payload) });
    expect((await fetch(url)).headers.get('cache-control')).toBe('no-store');
    expect((await post({ action: 'replace', document: body.document })).status).toBe(400);
    local.mockReturnValue(false);
    expect((await post(body)).status).toBe(403);
    local.mockReturnValue(true);
    const grant = (projectId: string, allowedOperations?: string[]) => {
      const { token } = toolTokenRegistry.mint({ runId: 'run', projectId, ...(allowedOperations ? { allowedOperations } : {}) });
      tokens.push(token);
      return token;
    };
    expect((await post(body, grant('other'))).status).toBe(403);
    const readOnly = grant('game', ['game:content:read']);
    expect((await post(body, readOnly)).status).toBe(403);
    expect((await post({ ...body, action: 'validate' }, readOnly)).status).toBe(200);
    getProject.mockReturnValueOnce({ id: 'game', metadata: { gamePlan: { status: 'planning' } } });
    expect((await post(body, grant('game'))).status).toBe(409);
    vi.stubEnv('PIXO_TOOL_TOKEN', grant('game'));
    vi.stubEnv('PIXO_PROJECT_ID', 'game');
    process.exitCode = 0;
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const cli = async (...args: string[]) => {
      output.mockClear();
      await runGameContentCli([...args, '--json', '--daemon-url', base]);
      return JSON.parse(String(output.mock.calls[0]![0])) as GameContentResponse;
    };
    const preview = await cli('generate', 'enemies', '--count', '50');
    expect(preview.issues).toEqual([]);
    expect(await readdir(root)).toEqual([]);
    const input = path.join(temp, 'preview.json');
    await writeFile(input, JSON.stringify(preview));
    const saved = await cli('replace', '--prompt-file', input);
    expect(saved.fileHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await post(body)).status).toBe(409);
    expect((await cli('list')).document).toEqual(preview.document);
    const sim = await cli('simulate', 'enemies', '--trials', '10', '--seed', '17');
    expect(sim.simulation).toMatchObject({ trials: 10, seed: 17 });
    const added = await cli('generate', 'enemies', '--count', '5', '--apply');
    expect(added.document.tables.find(t => t.kind === 'enemies')?.rows).toHaveLength(55);
    expect(process.exitCode).toBe(0);
    if (added.checkpointId) {
      await new ProjectCheckpoints(root, undefined, store()).restore(added.checkpointId);
      expect((await readGameContent(root)).fileHash).toBe(saved.fileHash);
    }
    const fallback = vi.fn(async () => {});
    await runGameContentDispatch(['verify'], fallback);
    expect(fallback).toHaveBeenCalledWith(['verify']);
  } finally {
    process.exitCode = previous;
    for (const token of tokens) toolTokenRegistry.revokeToken(token, 'manual');
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
