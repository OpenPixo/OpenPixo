import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { USER_APPROVAL_INVALID, USER_APPROVAL_TTL_MS, USER_CONFIRMATION_REFUSALS } from '@openpixo/contracts';
import { WINDOWS_BOX_TIMEOUT_SECONDS, confirmationOutcome, windowsConfirmationScript } from '../../src/http/confirm-native-action.js';
import { requireUserApproval, type UserApprovalHttp } from '../../src/http/user-approval.js';

/**
 * A browser or CLI request without the desktop signature waits for a native
 * Yes/No box. The box must come to the front where Windows allows it, and a
 * refusal must say which way it failed so the page can tell the user.
 */
describe('the native confirmation box', () => {
  it('has Windows show it above other windows, closing itself before the daemon stops waiting', () => {
    const script = windowsConfirmationScript('Allow?');
    // A background process cannot raise a box of its own; Windows shows one sent to the user's session.
    expect(script).toContain('WTSSendMessageW([IntPtr]::Zero, [Diagnostics.Process]::GetCurrentProcess().SessionId');
    // MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND | MB_TOPMOST, closing after its own timeout.
    expect(script).toContain(`0x50134, ${WINDOWS_BOX_TIMEOUT_SECONDS}, [ref]$response, $true`);
    expect(WINDOWS_BOX_TIMEOUT_SECONDS * 1000).toBeLessThan(USER_APPROVAL_TTL_MS);
    expect(script).toContain('if ($answer -eq 32000) { exit 2 }');
    // Without that API, a box of its own that asks for the top and the foreground, No by default.
    expect(script).toContain("'YesNo', 'Warning', 'Button2', [Enum]::ToObject([Windows.Forms.MessageBoxOptions], 0x50000)");
    // Only base64 data enters the script.
    expect(script).toContain(Buffer.from('Allow?', 'utf8').toString('base64'));
    expect(script).not.toContain('Allow?');
  });

  it('tells a No apart from a timeout and from a box that could not open', () => {
    expect(confirmationOutcome(null)).toBe('approved');
    expect(confirmationOutcome(Object.assign(new Error('exit 1'), { code: 1 }))).toBe('denied');
    expect(confirmationOutcome(Object.assign(new Error('exit 2'), { code: 2 }))).toBe('timeout');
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
    ['timeout', 'timeout', /not answered in time/u],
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
