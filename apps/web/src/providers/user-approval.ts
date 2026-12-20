import { USER_APPROVAL_HEADER, type UserApprovalAction, type UserApprovalSignRequest } from '@openpixo/contracts';
import { isOpenPixoHostAvailable, signHostUserApproval } from '@openpixo/host';
import { canResend, confirmAsUser, markConfirming } from './user-confirmation';

/**
 * The header that tells the daemon a money or account action is the user's own
 * click. In the desktop app the main process signs it for this action and project,
 * and the daemon then takes it for the user's even while an agent works in another
 * game. A browser request goes unsigned and requires a separate system dialog
 * while no agent runs.
 */
export async function userApprovalHeaders(action: UserApprovalAction, projectId: string | null): Promise<Record<string, string>> {
  if (!canSignUserApprovals()) return {};
  const signed = await signHostUserApproval(action, projectId);
  return signed.ok ? { [USER_APPROVAL_HEADER]: signed.token } : {};
}

/** Whether there is a desktop host to ask; without one a caller can send at once, unsigned. */
export function canSignUserApprovals(): boolean {
  return isOpenPixoHostAvailable();
}

/**
 * Send one of the user's own actions. In the desktop app it carries the
 * signature for this action and project. In a browser the daemon asks in a system
 * dialog instead, and the page says so while it waits and offers a retry when the
 * user did not confirm (`confirmAsUser`).
 */
export async function fetchAsUser(approval: UserApprovalSignRequest, input: string, init: RequestInit = {}): Promise<Response> {
  if (canSignUserApprovals()) {
    const headers = new Headers(init.headers);
    for (const [name, value] of Object.entries(await userApprovalHeaders(approval.action, approval.projectId))) headers.set(name, value);
    return fetch(input, { ...init, headers });
  }
  return confirmAsUser(() => fetch(input, markConfirming(init)), { signal: init.signal, retryable: canResend(init.body), action: approval.action });
}
