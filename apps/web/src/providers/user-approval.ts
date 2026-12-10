import { USER_APPROVAL_HEADER, type UserApprovalAction } from '@openpixo/contracts';
import { isOpenPixoHostAvailable, signHostUserApproval } from '@openpixo/host';

/**
 * The header that tells the daemon a money or account action is the user's own
 * click. In the desktop app the main process signs it for this action and project,
 * and the daemon then takes it for the user's even while an agent works in another
 * game. In a browser, or with a host that cannot sign, there is none: the request
 * goes unsigned, and the daemon takes it for the user's only while no agent runs.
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
