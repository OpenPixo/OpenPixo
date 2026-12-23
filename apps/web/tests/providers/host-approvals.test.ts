import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_APPROVAL_HEADER } from '@openpixo/contracts';
import { withHostApprovals } from '../../src/providers/host-approvals';

const sign = vi.hoisted(() => vi.fn(async (_action: string, _id: string | null) => ({ 'x-pixo-user-approval': 'proof' })));
vi.mock('../../src/providers/user-approval', () => ({
  userApprovalHeaders: sign,
  canSignUserApprovals: () => true,
}));

describe('desktop request approval transport', () => {
  beforeEach(() => { sign.mockClear(); });

  it.each([
    ['/api/projects/Reef/terminals', 'POST', 'terminal-open', 'Reef'],
    ['/api/projects/Reef/files/name', 'DELETE', 'project-delete-file', 'Reef'],
    ['/api/projects/Reef/game/run', 'POST', 'game-run', 'Reef'],
    ['/api/projects/Reef/game/run', 'DELETE', 'game-stop', 'Reef'],
    ['/api/media/config', 'PUT', 'media-config-change', null],
    ['/api/mcp/servers', 'PUT', 'mcp-config-change', null],
    ['/api/runs', 'POST', 'agent-start', 'Reef'],
    ['/api/runs/run-1/approvals/prompt-1', 'POST', 'agent-permission', null],
    ['/api/store/install', 'POST', 'store-install', 'Reef'],
    ['/api/motion/characters/unit/install', 'POST', 'motion-install', 'Reef'],
    ['/api/artifacts/save', 'POST', 'artifact-save', null],
    ['/api/upload', 'POST', 'artifact-save', null],
    ['/api/openpixo/credits/checkout', 'POST', 'account-checkout', null],
  ])('binds %s to the action and project', async (url, method, action, projectId) => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    const wrapped = withHostApprovals(send, new URL('openpixo://app/'));
    const body = JSON.stringify({ projectId: 'Reef' });
    await wrapped(url, { method, headers: { 'content-type': 'application/json' }, body });
    expect(sign).toHaveBeenCalledWith(action, projectId);
    const [, init] = send.mock.calls[0]!;
    expect(init).toMatchObject({ method, body, redirect: 'error' });
    expect(new Headers(init?.headers).get(USER_APPROVAL_HEADER)).toBe('proof');
    expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  });

  it('ignores other opaque origins and ordinary project reads', async () => {
    const send = vi.fn<typeof fetch>(async () => new Response());
    const wrapped = withHostApprovals(send, new URL('openpixo://app/'));
    await wrapped('openpixo://preview/api/app-config', { method: 'PUT' });
    await wrapped('other://app/api/app-config', { method: 'PUT' });
    await wrapped('https://example.com/api/app-config', { method: 'PUT' });
    await wrapped('/api/projects/Reef/files');
    expect(sign).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(4);
  });
});
