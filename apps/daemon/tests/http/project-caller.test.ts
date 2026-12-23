import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, insertProject, openDatabase } from '../../src/db.js';
import { sendApiError } from '../../src/http/api-errors.js';
import { namedTokenRefusal, projectCallerRoute, type ProjectCallerAccess, type ProjectCallerDeps } from '../../src/http/project-caller.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';

describe('the shared check for a route that works on one game', () => {
  let root: string;
  let localOrigin: boolean;
  let ctx: ProjectCallerDeps;
  const ran = vi.fn();
  const toolStorage = vi.fn(async (_res: unknown, projectId: string) => ({ projectId }));
  const userStorage = vi.fn(async () => true);

  beforeEach(async () => {
    vi.clearAllMocks();
    localOrigin = true;
    root = await mkdtemp(path.join(os.tmpdir(), 'pixo-project-caller-'));
    const db = openDatabase(root, { dataDir: root });
    const now = Date.now();
    for (const id of ['built', 'other']) insertProject(db, { id, name: id, createdAt: now, updatedAt: now, metadata: { kind: 'other' } });
    insertProject(db, { id: 'planning', name: 'planning', createdAt: now, updatedAt: now,
      metadata: { kind: 'other', gamePlan: { status: 'planning' } } });
    ctx = {
      db,
      http: { sendApiError, isLocalSameOrigin: () => localOrigin, resolvedPortRef: { current: 0 } } as unknown as ProjectCallerDeps['http'],
      authorizeProjectRequest: userStorage as unknown as ProjectCallerDeps['authorizeProjectRequest'],
      authorizeProjectToolRequest: toolStorage as unknown as ProjectCallerDeps['authorizeProjectToolRequest'],
    };
  });
  afterEach(async () => {
    closeDatabase();
    await rm(root, { recursive: true, force: true });
  });

  /** Calls a route made with `access`; `token` is an agent's, and without one the caller is the user. */
  async function call(access: Omit<ProjectCallerAccess, 'operation' | 'endpoint'>, projectId: string, token?: string, method = 'POST') {
    const app = express();
    app.all('/api/projects/:id/thing', projectCallerRoute(ctx, { operation: 'media:generate', endpoint: '/api/tools/media/generate', ...access },
      (_req, res, caller) => { ran(caller.project.id, caller.grant?.runId ?? null); res.json({ ok: true }); }));
    const server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    try {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/api/projects/${projectId}/thing`,
        { method, headers: { Connection: 'close', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      return { status: response.status, body: await response.json() as { error?: { code: string; message: string } } };
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => { server.close(() => resolve()); });
    }
  }
  const tokenFor = (projectId: string, options: Partial<Parameters<typeof toolTokenRegistry.mint>[0]> = {}) =>
    toolTokenRegistry.mint({ runId: 'run-1', projectId, ...options }).token;
  const expired = (projectId: string) => tokenFor(projectId, { ttlMs: 1, nowMs: Date.now() - 60_000 });

  it('lets an agent write to its own game and says which run it is', async () => {
    expect((await call({ write: true }, 'built', tokenFor('built'))).status).toBe(200);
    expect(ran).toHaveBeenCalledWith('built', 'run-1');
    expect(toolStorage).toHaveBeenCalledWith(expect.anything(), 'built', { mode: 'write', capability: 'writeFiles' });
    expect(userStorage).not.toHaveBeenCalled();
  });

  it('refuses a token of another game, an expired one, a made-up one and one without the operation', async () => {
    for (const token of [tokenFor('other'), expired('built'), 'pixott_made-up', tokenFor('built', { allowedOperations: ['asset:read'] })]) {
      const answer = await call({ write: true }, 'built', token);
      expect(answer.status).toBe(403);
      expect(answer.body.error).toEqual({ code: 'FORBIDDEN', message: 'A tool token for this project is required' });
    }
    expect(ran).not.toHaveBeenCalled();
    expect(userStorage).not.toHaveBeenCalled();
  });

  it('holds an agent\'s write until the plan is approved, unless the route says otherwise', async () => {
    const answer = await call({ write: true }, 'planning', tokenFor('planning'));
    expect(answer.status).toBe(409);
    expect(answer.body.error?.code).toBe('GAME_PLAN_NOT_APPROVED');
    expect(ran).not.toHaveBeenCalled();
    expect((await call({ write: true, whilePlanning: true }, 'planning', tokenFor('planning'))).status).toBe(200);
  });

  it('lets an agent read, and the user write, while the game is planned', async () => {
    expect((await call({ write: false }, 'planning', tokenFor('planning'), 'GET')).status).toBe(200);
    expect((await call({ write: true }, 'planning')).status).toBe(200);
    expect(ran).toHaveBeenLastCalledWith('planning', null);
    expect(userStorage).toHaveBeenCalledOnce();
  });

  it('refuses the user\'s write from a page that is not ours', async () => {
    localOrigin = false;
    const answer = await call({ write: true, refusals: { origin: 'Local origin required' } }, 'built');
    expect(answer.status).toBe(403);
    expect(answer.body.error?.message).toBe('Local origin required');
    expect(ran).not.toHaveBeenCalled();
  });

  it('keeps the words and codes a route already answers with', async () => {
    const refusals = { token: 'Another game', invalidToken: namedTokenRefusal, planning: { status: 403, code: 'CHARACTER_USER_ONLY', message: 'Later' } };
    expect((await call({ write: true, refusals }, 'built', expired('built'))).body.error?.code).toMatch(/^TOOL_TOKEN_/u);
    expect((await call({ write: true, refusals }, 'built', tokenFor('other'))).body.error).toEqual({ code: 'FORBIDDEN', message: 'Another game' });
    const planning = await call({ write: true, refusals }, 'planning', tokenFor('planning'));
    expect(planning).toEqual({ status: 403, body: { error: { code: 'CHARACTER_USER_ONLY', message: 'Later' } } });
  });

  it('never takes the user\'s word where only a token will do', async () => {
    expect((await call({ write: true, tokenOnly: true }, 'built')).status).toBe(403);
    expect(ran).not.toHaveBeenCalled();
  });
});
