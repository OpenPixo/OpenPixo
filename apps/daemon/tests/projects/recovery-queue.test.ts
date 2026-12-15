import type { Express, Request, RequestHandler, Response } from 'express';
import { expect, it, vi } from 'vitest';
import { requireUserApproval } from '../../src/http/user-approval.js';
import { createProjectMutations } from '../../src/projects/mutations.js';
import { registerGameTuningRoutes } from '../../src/routes/game-tuning.js';
import { registerConversationRewindRoutes } from '../../src/routes/project/conversation-rewind.js';
import { registerProjectCheckpointRoutes } from '../../src/routes/project-checkpoints.js';

it.each([
  ['/api/projects/:id/game/tuning', 'PATCH', 'game-content'],
  ['/api/projects/:id/checkpoints/enable', 'POST', 'project-restore'],
  ['/api/projects/:id/checkpoints/:checkpointId/restore', 'POST', 'project-restore'],
  ['/api/projects/:id/conversations/:cid/rewind', 'POST', 'project-restore'],
] as const)('queues %s behind pending folder changes and rechecks authority', async (path, method, action) => {
  const routes = new Map<string, RequestHandler>();
  const register = (key: string, _: RequestHandler, handler: RequestHandler) => routes.set(key, handler);
  const app = { get: vi.fn(), patch: register, post: register } as unknown as Express;
  const publicFileMutations = createProjectMutations();
  const authorizeProjectRequest = vi.fn(async () => false);
  let active = false;
  const http = {
    anyAgentRunActive: () => active, confirmUserAction: async () => true,
    isLocalSameOrigin: () => true, resolvedPortRef: { current: 1 },
  };
  const ctx = { http, publicFileMutations, authorizeProjectRequest };
  registerGameTuningRoutes(app, ctx as unknown as Parameters<typeof registerGameTuningRoutes>[1]);
  registerProjectCheckpointRoutes(app, ctx as unknown as Parameters<typeof registerProjectCheckpointRoutes>[1]);
  registerConversationRewindRoutes(app, ctx as unknown as Parameters<typeof registerConversationRewindRoutes>[1]);
  const req = { params: { id: 'game' }, method, get: () => undefined } as unknown as Request;
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
  await requireUserApproval(req, res, http, { projectId: 'game', action });
  const pending = publicFileMutations.run('game', async () => { active = true; });
  await routes.get(path)!(req, res, vi.fn());
  await pending;
  expect(authorizeProjectRequest).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(409);
});
