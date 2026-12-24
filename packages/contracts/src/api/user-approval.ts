// A user approval: proof that a protected action came from the user's own
// click in the desktop app. The desktop main process signs one action for one
// project (or for none) with the secret it shares only with the daemon; the web UI
// asks for the signature through the host bridge and sends it with the request.
// An agent can reach the daemon from its shell, but never holds the secret.
//
// An unsigned browser or pixo request needs a native confirmation while every
// project is idle. Being on loopback never authenticates a human.

/** The request header that carries the signature. */
export const USER_APPROVAL_HEADER = 'x-pixo-user-approval';

/** How long a signature stays valid; it is also spent on first use. */
export const USER_APPROVAL_TTL_MS = 60_000;

/** The fields of a signature, in order: nonce, expiry (ISO 8601), HMAC. */
export const USER_APPROVAL_TOKEN_SEPARATOR = '~';

/**
 * The error code for a signature that is not valid for the request it came with,
 * and for an unsigned request the user did not confirm in the system dialog.
 */
export const USER_APPROVAL_INVALID = 'USER_APPROVAL_INVALID';

/**
 * Why an unsigned request was not confirmed, in `error.details.reason` of a
 * `USER_APPROVAL_INVALID` refusal: the user chose No, nobody answered in time,
 * another confirmation was still open, or no system dialog could be shown.
 */
export const USER_CONFIRMATION_REFUSALS = ['denied', 'timeout', 'busy', 'unavailable'] as const;

export type UserConfirmationRefusal = (typeof USER_CONFIRMATION_REFUSALS)[number];

export function isUserConfirmationRefusal(value: unknown): value is UserConfirmationRefusal {
  return typeof value === 'string' && (USER_CONFIRMATION_REFUSALS as readonly string[]).includes(value);
}

/** Every action a signature can be made for; a signature for one never passes for another. */
export const USER_APPROVAL_ACTIONS = [
  'game-plan-approve',
  'game-plan-change',
  'art-budget-change',
  'art-approve',
  'media-quote',
  'media-generate',
  'recipe-quote',
  'recipe-run',
  'style-reference',
  'character-brief',
  'character-order',
  'character-manage',
  'motion-portrait',
  'motion-living-cg',
  'motion-order',
  'motion-manage',
  'account-plan-change',
  'account-upgrade-payment',
  'account-redeem',
  'store-purchase',
  'project-import',
  'project-restore',
  'game-setup',
  'game-content',
  'game-adopt',
  'game-media',
  'motion-install',
  'artifact-save',
  'terminal-open',
  'terminal-attach',
  'settings-change',
  'media-config-change',
  'mcp-config-change',
  'project-location-change',
  'project-create',
  'project-duplicate',
  'project-change',
  'project-write',
  'project-extensions-change',
  'extension-install',
  'game-dependencies',
  'game-run',
  'game-verify',
  'game-export',
  'game-publish',
  'game-settings',
  'published-game-change',
  'account-checkout',
  'account-portal',
  'account-change',
  'store-install',
  'agent-start',
  'agent-steer',
  'agent-permission',
  'system-open',
  'terminal-list',
  'game-stop',
  'project-delete',
  'project-delete-file',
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

/**
 * Operations reached by the desktop transport, the browser and pixo.
 * Keep the route policy pure so desktop and daemon agree on exactly which
 * project and action the desktop must sign. The daemon remains authoritative.
 * "tool" is limited to routes with their own scoped token validation.
 */
const HOST_ACTIONS = [
  ['artifact-save', /^\/api\/(?:upload|artifacts\/save)\/?$/iu],
  ['motion-install', /^\/api\/motion\/characters\/[^/]+\/install\/?$/iu, 'tool'],
  ['project-import', /^\/api\/(?:import\/folder|projects\/[^/]+\/working-dir)\/?$/iu],
  ['project-restore', /^\/api\/projects\/[^/]+\/checkpoints(?:\/|$)/iu, 'tool'],
  ['project-restore', /^\/api\/projects\/[^/]+\/conversations\/[^/]+\/rewind(?:\/|$)/iu],
  ['game-setup', /^\/api\/projects\/[^/]+\/game-setup\/?$/iu],
  ['game-content', /^\/api\/projects\/[^/]+\/(?:game\/(?:tuning|scaffold|content)|asset-ops|characters|heroes)(?:\/|$)/iu, 'tool'],
  ['game-adopt', /^\/api\/(?:projects\/[^/]+\/recipe-runs|generate\/runs)\/[^/]+\/adopt\/?$/iu, 'tool'],
  ['game-media', /^\/api\/projects\/[^/]+\/media\/hyperframes\/scaffold\/?$/iu, 'tool'],
  ['terminal-attach', /^\/api\/projects\/[^/]+\/terminals\/[^/]+\/attach\/?$/iu],
  ['terminal-open', /^\/api\/projects\/[^/]+\/terminals\/?$/iu],
  ['settings-change', /^\/api\/app-config\/?$/iu],
  ['media-config-change', /^\/api\/media\/config\/?$/iu],
  ['mcp-config-change', /^\/api\/mcp\/(?:servers|install|oauth)(?:\/|$)/iu],
  ['project-location-change', /^\/api\/project-locations(?:\/|$)/iu],
  ['project-create', /^\/api\/projects(?:\/game-from-template)?\/?$/iu],
  ['project-duplicate', /^\/api\/projects\/[^/]+\/duplicate\/?$/iu],
  ['project-change', /^\/api\/projects\/[^/]+\/?$/iu],
  ['project-write', /^\/api\/projects\/[^/]+\/(?:files|raw|folders|upload|scenario)(?:\/|$)/iu],
  ['project-extensions-change', /^\/api\/projects\/[^/]+\/(?:extensions|plugins|plugin-candidates)(?:\/|$)/iu],
  ['extension-install', /^\/api\/(?:plugins|skills|marketplaces)(?:\/|$)/iu],
  ['game-dependencies', /^\/api\/projects\/[^/]+\/game\/install-deps\/?$/iu],
  ['game-run', /^\/api\/projects\/[^/]+\/game\/run\/?$/iu],
  ['game-verify', /^\/api\/projects\/[^/]+\/game\/(?:verify|playtest)(?:\/|$)/iu, 'tool'],
  ['game-export', /^\/api\/projects\/[^/]+\/game\/export\/?$/iu, 'tool'],
  ['game-publish', /^\/api\/projects\/[^/]+\/publish\/?$/iu, 'tool'],
  ['game-settings', /^\/api\/projects\/[^/]+\/(?:rooms|online)(?:\/|$)/iu, 'tool'],
  ['published-game-change', /^\/api\/published-games(?:\/|$)/iu],
  ['account-checkout', /^\/api\/openpixo\/credits\/checkout\/?$/iu],
  ['account-portal', /^\/api\/openpixo\/credits\/portal\/?$/iu],
  ['account-change', /^\/api\/openpixo\/account(?:\/|$)/iu],
  ['store-install', /^\/api\/store\/install\/?$/iu, 'tool'],
  ['agent-start', /^\/api\/(?:runs|chat)\/?$/iu],
  ['agent-steer', /^\/api\/runs\/[^/]+\/steer\/?$/iu],
  ['agent-permission', /^\/api\/runs\/[^/]+\/approvals\/[^/]+\/?$/iu],
  ['system-open', /^\/api\/(?:system\/open-external|projects\/[^/]+\/open-in)\/?$/iu],
] as const;

export interface UserActionScope extends UserApprovalSignRequest {
  /** Only skip the user check for scoped tokens that the handler validates itself. */
  tool: boolean;
}

export function hostActionScope(method: string, path: string, body?: unknown): UserActionScope | null {
  const verb = method.toUpperCase();
  if (verb === 'OPTIONS') return null;
  const read = verb === 'GET' || verb === 'HEAD';
  const match = HOST_ACTIONS.find(([, pattern]) => pattern.test(path));
  if (!match || (read && match[0] !== 'terminal-open')) return null;
  const [kind, , tool] = match;
  let projectId: string | null = null;
  const encoded = /^\/api\/projects\/([^/]+)/iu.exec(path)?.[1];
  if (encoded && kind !== 'project-create') {
    try { projectId = decodeURIComponent(encoded); } catch { projectId = encoded; }
  } else if ((kind === 'agent-start' || kind === 'store-install' || kind === 'motion-install' || kind === 'game-adopt') && body && typeof body === 'object' && 'projectId' in body && typeof body.projectId === 'string') {
    projectId = body.projectId;
  }
  const action = kind === 'terminal-open' && read ? 'terminal-list'
    : kind === 'game-run' && verb === 'DELETE' ? 'game-stop'
    : kind === 'project-change' && verb === 'DELETE' ? 'project-delete'
    : kind === 'project-write' && verb === 'DELETE' ? 'project-delete-file'
    : kind;
  return { action, projectId, tool: tool === 'tool' };
}
