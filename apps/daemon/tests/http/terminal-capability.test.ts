import type express from 'express';
import type { RequestHandler } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { TERMINAL_SESSION_HEADER } from '@openpixo/contracts';
import { registerHostActionBoundary } from '../../src/http/host-action-boundary.js';
import { registerTerminalRoutes } from '../../src/routes/terminal.js';

describe('terminal capabilities', () => {
  it('requires consent and a separate private capability to read or drive one terminal', async () => {
    // Use the production middleware and route handlers, with a memory-only transport.
    const routes = new Map<string, RequestHandler>();
    let boundary!: RequestHandler;
    const add = (method: string) => (path: string, handler: RequestHandler) => routes.set(method + ' ' + path, handler);
    const app = { use: (callback: RequestHandler) => { boundary = callback; },
      get: add('GET'), post: add('POST'), delete: add('DELETE') } as unknown as express.Express;
    let active = false;
    let approved = false;
    const httpDeps = {
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }),
      resolvedPortRef: { current: 0 }, isLocalSameOrigin: () => true, anyAgentRunActive: () => active, confirmUserAction: async () => approved,
    };
    registerHostActionBoundary(app, httpDeps, () => false);
    const session = { id: 'one', projectId: 'project-a' };
    const terminals = {
      list: () => [session], statusBody: (value: unknown) => value, create: vi.fn(async () => session), get: () => session,
      stream: vi.fn(), write: vi.fn(() => true), resize: vi.fn(), kill: vi.fn(),
    };
    registerTerminalRoutes(app, { db: {}, http: httpDeps, paths: { PROJECTS_DIR: '' },
      projectStore: { getProject: () => ({ id: 'project-a', metadata: null }) },
      projectFiles: { resolveProjectDir: () => '' }, terminals, authorizeProjectRequest: async () => true,
    } as never);
    const base = '/api/projects/project-a/terminals';
    const fetch = async (path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      const headers = new Headers(init.headers);
      const req = { path, method, get: (name: string) => headers.get(name) ?? undefined, params: { id: 'project-a', tid: 'one' },
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined } as unknown as express.Request;
      let status = 200;
      let body: unknown;
      const responseHeaders = new Headers();
      const res = { status: (value: number) => { status = value; return res; },
        set: (key: string, value: string) => { responseHeaders.set(key, value); return res; },
        json: (value: unknown) => { body = value; return res; } } as unknown as express.Response;
      const next = vi.fn();
      await boundary(req, res, next);
      if (next.mock.calls.length > 0) {
        const route = path.replace('project-a', ':id').replace('/one/', '/:tid/');
        await routes.get(method + ' ' + route)!(req, res, next);
      }
      return new Response(JSON.stringify(body), { status, headers: responseHeaders });
    };
    const write = (key = '') => fetch(base + '/one/stdin', {
      method: 'POST', headers: { 'Content-Type': 'application/json', [TERMINAL_SESSION_HEADER]: key }, body: JSON.stringify({ data: 'fixture' }),
    });
    expect((await fetch(base, { method: 'POST' })).status).toBe(403);
    expect(terminals.create).not.toHaveBeenCalled();
    approved = true;
    const created = await fetch(base, { method: 'POST' });
    expect(created.status).toBe(200);
    const secret = created.headers.get(TERMINAL_SESSION_HEADER)!;
    expect(secret).toBeTruthy();
    expect(await created.text()).not.toContain(secret);
    expect((await fetch(base)).headers.has(TERMINAL_SESSION_HEADER)).toBe(false);
    expect((await fetch(base + '/one/stream')).status).toBe(403);
    expect((await write()).status).toBe(403);
    expect((await write('wrong')).status).toBe(403);
    expect((await write(secret)).status).toBe(200);
    const reattached = await fetch(base + '/one/attach', { method: 'POST' });
    const renewed = reattached.headers.get(TERMINAL_SESSION_HEADER)!;
    expect(renewed).not.toBe(secret);
    expect((await write(secret)).status).toBe(403);
    expect((await write(renewed)).status).toBe(200);
    active = true;
    expect((await write(renewed)).status).toBe(403);
    expect(terminals.write).toHaveBeenCalledTimes(2);
    expect(terminals.stream).not.toHaveBeenCalled();
  });
});
