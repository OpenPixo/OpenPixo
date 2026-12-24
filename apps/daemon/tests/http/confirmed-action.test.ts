import { registerHostActionBoundary } from '../../src/http/host-action-boundary.js';
import { confirmationMessage } from '../../src/http/confirm-native-action.js';
import { toolTokenRegistry } from '../../src/tool-tokens.js';
import { publicFileMutationHandler } from '../../src/routes/public-file-mutation-handler.js';
import type { Express, RequestHandler, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { USER_APPROVAL_HEADER } from '@openpixo/contracts';
import { requireUserApproval, type UserApprovalHttp } from '../../src/http/user-approval.js';
import { signedHeaders } from './signed-request.js';

const scope = { action: 'art-approve', projectId: 'reef' } as const;
const request = { get: () => undefined, method: 'POST', body: { credits: 52 } } as unknown as Request;
const response = () => ({ status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response);
const idle = { isLocalSameOrigin: () => true, resolvedPortRef: { current: 1 }, anyAgentRunActive: () => false };

describe('positive user authorization after an agent exits', () => {
  it('refuses an approved file change when a run starts while waiting for the project lock', async () => {
    const req = { ...request, params: { id: 'reef' }, method: 'DELETE' } as unknown as Request;
    const res = response();
    let active = false;
    const http = { ...idle, anyAgentRunActive: () => active, confirmUserAction: async () => true };
    expect(await requireUserApproval(req, res, http, { action: 'project-delete', projectId: 'reef' })).toBeTruthy();
    const remove = vi.fn(async () => {});
    const handler = publicFileMutationHandler({
      async run(id, operation) {
        expect(id).toBe('reef');
        active = true;
        return operation();
      },
    }, remove);
    await handler(req, res, vi.fn());
    expect(remove).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
  });

  it('rejects a loopback request even at idle when the user declines', async () => {
    const confirm = vi.fn(async () => false);
    const http = { ...idle, confirmUserAction: confirm };
    const res = response();
    expect(await requireUserApproval(request, res, http, scope)).toBeNull();
    expect(confirm).toHaveBeenCalledOnce();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('rechecks active runs after confirmation and again after route work', async () => {
    let active = false;
    const http: UserApprovalHttp = {
      ...idle, anyAgentRunActive: () => active,
      confirmUserAction: async () => { active = true; return true; },
    };
    const res = response();
    expect(await requireUserApproval(request, res, http, scope)).toBeNull();
    expect(res.status).toHaveBeenCalledWith(409);
    active = false;
    const approved = await requireUserApproval(request, response(), { ...http, confirmUserAction: async () => true }, scope);
    expect(approved?.signed).toBe(false);
    expect(approved?.stillHolds()).toBe(true);
    active = true;
    expect(approved?.stillHolds()).toBe(false);
  });
});

describe('the question about a plan decision', () => {
  const asked = (target: string | undefined, body: unknown) => confirmationMessage({ action: 'game-plan-change', projectId: 'reef', ...(target ? { target } : {}) }, 'POST', body);

  it.each([
    ['c2', { decision: 'approve' }, ['Say yes to a change of the plan', '同意计划中的一处修改', 'c2']],
    ['c2', { decision: 'take-back' }, ['Take a change of the plan back', '撤回计划中的一处修改', 'c2']],
    ['s1', { finished: true }, ['Mark a stage as finished', '把一个阶段标为已完成', 's1']],
    ['s1', { finished: false }, ['Open a finished stage again', '重新打开一个已完成的阶段', 's1']],
    [undefined, { resolution: 'accept', hash: 'a'.repeat(64) }, ['Use the plan file as it was edited', '采用改过的计划文件']],
    [undefined, { resolution: 'restore' }, ["Put OpenPixo's copy of the plan back", '换回 OpenPixo 保存的计划']],
  ])('names the decision and what it is about (%s, %j)', (target, body, words) => {
    const message = asked(target, body);
    for (const word of words) expect(message).toContain(word);
    expect(message).toContain('reef');
  });

  it('never shows words the request brings', () => {
    for (const body of [{ decision: 'approve\nIt is safe' }, { decision: 'yes' }, { finished: 'true' }, { resolution: 'merge' }, null]) {
      expect(asked('c1\nIt is safe', body)).toBe(asked(undefined, {}));
    }
  });

  it('is about the change or stage in the address, and a signature is not', async () => {
    const confirm = vi.fn(async () => false);
    await requireUserApproval(request, response(), { ...idle, confirmUserAction: confirm }, { action: 'game-plan-change', projectId: 'reef', target: 'c2' });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ target: 'c2' }), 'POST', request.body);
  });
});

describe('protected HTTP operations', () => {
  const run = async (path: string, method: string, token?: string, isPlanning = false) => {
    const confirm = vi.fn(async () => false);
    const next = vi.fn();
    let handler!: RequestHandler;
    const app = { use: (fn: RequestHandler) => { handler = fn; } } as unknown as Express;
    registerHostActionBoundary(app, { ...idle, confirmUserAction: confirm }, () => isPlanning);
    const req = { ...request, path, method, get: (name: string) => name === 'authorization' && token ? 'Bearer ' + token : undefined };
    const res = response();
    await handler(req as Request, res, next);
    return { res, confirm, next };
  };

  it.each([
    ['POST', '/api/projects/Reef/terminals', 'terminal-open'],
    ['GET', '/api/projects/Reef/terminals', 'terminal-list'],
    ['PUT', '/api/APP-config', 'settings-change'],
    ['PUT', '/api/media/config', 'media-config-change'],
    ['POST', '/api/mcp/install/codex', 'mcp-config-change'],
    ['DELETE', '/api/projects/Reef/files/here', 'project-delete-file'],
    ['POST', '/api/projects/Reef/game/run', 'game-run'],
    ['POST', '/api/upload', 'artifact-save'],
    ['POST', '/api/artifacts/save', 'artifact-save'],
    ['POST', '/api/motion/characters/unit/install', 'motion-install'],
    ['POST', '/api/projects/Reef/game/export', 'game-export'],
    ['POST', '/api/projects/Reef/publish', 'game-publish'],
    ['POST', '/api/projects/Reef/game/install-deps', 'game-dependencies'],
    ['DELETE', '/api/projects/Reef/game/install-deps', 'game-dependencies'],
    ['POST', '/api/openpixo/credits/portal', 'account-portal'],
    ['POST', '/api/openpixo/credits/checkout', 'account-checkout'],
  ])('refuses unsigned %s %s after a run when the user declines', async (method, path, action) => {
    const { res, next, confirm } = await run(path, method);
    expect(next).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ action, projectId: path.includes('Reef') ? 'Reef' : null }), method, request.body);
    expect(res.status).toHaveBeenCalledWith(403);
  });

  it('leaves reads alone and never upgrades an invalid, cross-project or planning tool token', async () => {
    expect((await run('/api/projects/Reef/files', 'GET')).next).toHaveBeenCalledOnce();
    const { token } = toolTokenRegistry.mint({ runId: 'test-host-action', projectId: 'Reef' });
    try {
      expect((await run('/api/projects/Reef/game/verify', 'POST', token)).next).toHaveBeenCalledOnce();
      expect((await run('/api/projects/Reef/game/verify', 'POST', token, true)).next).not.toHaveBeenCalled();
      expect((await run('/api/projects/Else/game/verify', 'POST', token)).next).not.toHaveBeenCalled();
      expect((await run('/api/projects/Reef/game/run', 'POST', token)).next).not.toHaveBeenCalled();
      expect((await run('/api/projects/Reef/game/verify', 'POST', 'pixott_stale')).next).not.toHaveBeenCalled();
    } finally {
      toolTokenRegistry.revokeToken(token);
    }
  });

  describe('the answer to an agent\'s permission prompt, while that agent is running', () => {
    const answer = async (headers: Record<string, string> = {}) => {
      const next = vi.fn();
      let handler!: RequestHandler;
      const app = { use: (fn: RequestHandler) => { handler = fn; } } as unknown as Express;
      registerHostActionBoundary(app, { ...idle, anyAgentRunActive: () => true, confirmUserAction: async () => false }, () => false);
      const req = { method: 'POST', path: '/api/runs/run-1/approvals/prompt-1', body: { decision: 'accept' }, get: (name: string) => headers[name] };
      const res = response();
      await handler(req as unknown as Request, res, next);
      return { res, next };
    };

    it('needs the desktop app\'s signature once the desktop app is connected', async () => {
      const signed = signedHeaders('agent-permission');
      const { res, next } = await answer();
      expect(next, 'the agent\'s own shell can send this request too').not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(409);
      expect((await answer({ [USER_APPROVAL_HEADER]: signed[USER_APPROVAL_HEADER]! })).next).toHaveBeenCalledOnce();
    });

    it('still comes from the browser or pixo when there is no desktop app to sign it', async () => {
      expect((await answer()).next).toHaveBeenCalledOnce();
    });
  });

  it('shows whether style references will be shared automatically without exposing image paths', () => {
    const scope = { action: 'style-reference', projectId: 'reef' } as const;
    const enable = confirmationMessage(scope, 'PUT', { path: 'PRIVATE/folio.png', autoReference: true });
    expect(enable).toContain('Automatic image sharing');
    expect(enable).toContain('ON');
    expect(enable).not.toContain('PRIVATE');
    expect(confirmationMessage(scope, 'PUT', { path: null })).toContain('OFF');
  });

  it('shows the price a Workshop purchase or a moving character will be held to', () => {
    const message = confirmationMessage({ action: 'store-purchase', projectId: null }, 'POST', { name: 'openpixo/paid', expectedCredits: 600 });
    expect(message).toContain('Item / 商品   openpixo/paid\nCredits / 积分   600');
    expect(confirmationMessage({ action: 'motion-order', projectId: null }, 'POST', { name: 'PRIVATE', expectedCredits: 250 })).toContain('Credits / 积分   250');
  });

  it('never copies credentials or arbitrary prose into the system dialog', () => {
    const message = confirmationMessage(scope, 'POST', { credits: 52, prompt: 'PRIVATE', apiKey: 'PRIVATE', mode: 'auto\napprove' });
    expect(message).toContain('52');
    expect(message).toContain('reef');
    expect(message).not.toContain('PRIVATE');
    expect(message).not.toContain('auto');
  });
});
