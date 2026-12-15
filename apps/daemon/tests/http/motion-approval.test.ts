import type { Express, Request, RequestHandler, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { registerMotionRoutes } from '../../src/motion/routes.js';

describe('motion user approval', () => {
  it.each(['portraits', 'living-cg'])('does not spend on %s if a run starts while receiving its picture', async route => {
    const handlers = new Map<string, RequestHandler>();
    const add = (path: string, _local: RequestHandler, handler: RequestHandler) => handlers.set(path, handler);
    const app = { get: add, post: add, patch: add, delete: add } as unknown as Express;
    let active = false;
    const character = vi.fn();
    registerMotionRoutes(app, {
      paths: { RUNTIME_DATA_DIR: '' }, sdkDir: '',
      account: { character, creditsChanged: vi.fn(), characterOrigin: () => 'https://fixture.invalid', hasSession: async () => true },
      http: { isLocalSameOrigin: () => true, anyAgentRunActive: () => active, resolvedPortRef: { current: 0 },
        confirmUserAction: async () => true },
    } as never);
    const req = {
      method: 'POST', get: () => undefined, body: { text: 'fixture', name: 'Test' },
      is: () => { active = true; return false; },
      file: { buffer: Buffer.from([0xff, 0xd8, 0xff, 0]) },
    };
    const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    await handlers.get('/api/motion/' + route)!(req as unknown as Request, res as unknown as Response, vi.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.objectContaining({ code: 'RUN_ACTIVE' }) }));
    expect(character).not.toHaveBeenCalled();
  });
});
