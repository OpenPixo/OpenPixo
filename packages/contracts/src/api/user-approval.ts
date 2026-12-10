// A user approval: proof that a money or account action came from the user's own
// click in the desktop app. The desktop main process signs one action for one
// project (or for none) with the secret it shares only with the daemon; the web UI
// asks for the signature through the host bridge and sends it with the request.
// An agent can reach the daemon from its shell, but never holds the secret.
//
// A request without a signature (the user's own `pixo` in a terminal, the web UI
// in a browser) is the user only while no agent run is active in any project.

/** The request header that carries the signature. */
export const USER_APPROVAL_HEADER = 'x-pixo-user-approval';

/** How long a signature stays valid; it is also spent on first use. */
export const USER_APPROVAL_TTL_MS = 60_000;

/** The fields of a signature, in order: nonce, expiry (ISO 8601), HMAC. */
export const USER_APPROVAL_TOKEN_SEPARATOR = '~';

/** The error code for a signature that is not valid for the request it came with. */
export const USER_APPROVAL_INVALID = 'USER_APPROVAL_INVALID';

/** Every action a signature can be made for; a signature for one never passes for another. */
export const USER_APPROVAL_ACTIONS = [
  'game-plan-approve',
  'art-budget-change',
  'art-approve',
  'media-quote',
  'media-generate',
  'recipe-quote',
  'recipe-run',
  'character-brief',
  'character-order',
  'character-manage',
  'motion-portrait',
  'motion-living-cg',
  'motion-order',
  'motion-manage',
  'account-plan-change',
  'account-redeem',
  'store-purchase',
] as const;

export type UserApprovalAction = (typeof USER_APPROVAL_ACTIONS)[number];

export function isUserApprovalAction(value: unknown): value is UserApprovalAction {
  return typeof value === 'string' && (USER_APPROVAL_ACTIONS as readonly string[]).includes(value);
}

/** A project id a signature may name: the same shape every project route accepts. */
export function isUserApprovalProjectId(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/u.test(value));
}

/** What the web UI asks the host to sign: one action, for one project or for none. */
export interface UserApprovalSignRequest {
  action: UserApprovalAction;
  projectId: string | null;
}

export type UserApprovalSignResult = { ok: true; token: string } | { ok: false; reason: string };

/**
 * The exact text both the desktop main process and the daemon sign. The leading
 * tag keeps it apart from every other text signed with the same secret.
 */
export function userApprovalSigningText(action: UserApprovalAction, projectId: string | null, nonce: string, exp: string): string {
  return ['openpixo-user-approval-v1', action, projectId ?? '', nonce, exp].join('\n');
}
