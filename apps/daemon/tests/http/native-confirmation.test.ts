import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { USER_APPROVAL_INVALID, USER_CONFIRMATION_REFUSALS } from '@openpixo/contracts';
import { confirmationOutcome, windowsConfirmationScript } from '../../src/http/confirm-native-action.js';
import { requireUserApproval, type UserApprovalHttp } from '../../src/http/user-approval.js';

/**
 * A browser or CLI request without the desktop signature waits for a native
 * Yes/No box. The box must come to the front where Windows allows it, and a
 * refusal must say which way it failed so the page can tell the user.
 */
describe('the native confirmation box', () => {
  it('asks Windows for a topmost box in the foreground, with No as the default', () => {
    const script = windowsConfirmationScript('Allow?');
    // MB_TOPMOST (0x40000) | MB_SETFOREGROUND (0x10000), passed through MessageBoxOptions.
    expect(script).toMatch(/\[Enum\]::ToObject\(\[Windows\.Forms\.MessageBoxOptions\], 0x50000\)/u);
    expect(script).toContain("'YesNo', 'Warning', 'Button2'");
    // Only base64 data enters the script.
    expect(script).toContain(Buffer.from('Allow?', 'utf8').toString('base64'));
    expect(script).not.toContain('Allow?');
  });

  it('tells a No apart from a timeout and from a box that could not open', () => {
    expect(confirmationOutcome(null)).toBe('approved');
    expect(confirmationOutcome(Object.assign(new Error('exit 1'), { code: 1 }))).toBe('denied');
    expect(confirmationOutcome(Object.assign(new Error('killed'), { killed: true, signal: 'SIGTERM' }))).toBe('timeout');
    expect(confirmationOutcome(Object.assign(new Error('spawn'), { code: 'ENOENT' }))).toBe('unavailable');
    expect(confirmationOutcome(Object.assign(new Error('crash'), { code: 3 }))).toBe('unavailable');
  });
});

describe('an unsigned request the user did not confirm', () => {
  const request = { get: () => undefined, method: 'POST', body: {} } as unknown as Request;
  const scope = { action: 'project-create', projectId: null } as const;
  const refusal = async (answer: Awaited<ReturnType<NonNullable<UserApprovalHttp['confirmUserAction']>>>) => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const http: UserApprovalHttp = { isLocalSameOrigin: () => true, resolvedPortRef: { current: 1 }, anyAgentRunActive: () => false,
      confirmUserAction: async () => answer };
    expect(await requireUserApproval(request, res, http, scope)).toBeNull();
    expect(res.status).toHaveBeenCalledWith(403);
    return vi.mocked(res.json).mock.calls[0]![0] as { error: { code: string; message: string; details?: { reason?: string } } };
  };

  it.each([
    [false, 'denied', /chose No/u],
    ['denied', 'denied', /chose No/u],
    ['timeout', 'timeout', /not answered within 60 seconds/u],
    ['busy', 'busy', /Another OpenPixo system dialog/u],
    ['unavailable', 'unavailable', /could not open a system dialog/u],
  ] as const)('answered %s, it says why (%s)', async (answer, reason, message) => {
    const body = await refusal(answer);
    expect(body.error.code).toBe(USER_APPROVAL_INVALID);
    expect(body.error.details?.reason).toBe(reason);
    expect(USER_CONFIRMATION_REFUSALS).toContain(body.error.details?.reason);
    expect(body.error.message).toMatch(message);
  });

  it('still passes a Yes', async () => {
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() } as unknown as Response;
    const http: UserApprovalHttp = { isLocalSameOrigin: () => true, resolvedPortRef: { current: 1 }, anyAgentRunActive: () => false,
      confirmUserAction: async () => 'approved' };
    expect((await requireUserApproval(request, res, http, scope))?.signed).toBe(false);
  });
});
