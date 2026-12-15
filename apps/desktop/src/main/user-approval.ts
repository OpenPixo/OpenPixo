import { createHmac, randomBytes } from "node:crypto";
import {
  isUserApprovalAction,
  isUserApprovalProjectId,
  USER_APPROVAL_TOKEN_SEPARATOR,
  USER_APPROVAL_TTL_MS,
  userApprovalSigningText,
  type UserApprovalAction,
  type UserApprovalSignResult,
} from "@openpixo/contracts";

/**
 * The daemon's `signUserApproval`, here in the main process, which holds the
 * desktop auth secret. Both sign `userApprovalSigningText` from the contracts,
 * so they cannot drift; a test pins one shared vector on each side.
 */
export function signUserApprovalToken(
  secret: Buffer,
  action: UserApprovalAction,
  projectId: string | null,
  options: { nonce: string; exp: string },
): string {
  const approvalKey = createHmac("sha256", secret).update("openpixo-approval-key-v2").digest();
  const signature = createHmac("sha256", approvalKey)
    .update(userApprovalSigningText(action, projectId, options.nonce, options.exp))
    .digest("base64url");
  return [options.nonce, options.exp, signature].join(USER_APPROVAL_TOKEN_SEPARATOR);
}

export type MintUserApprovalDeps = {
  desktopAuthSecret: Buffer | null | undefined;
  /** The handshake the folder pickers use: a restarted daemon has forgotten the secret. */
  registerDesktopAuth?: () => Promise<boolean>;
  now?: () => number;
  nonce?: () => string;
};

/**
 * Signs one of the user's own actions for the renderer's main frame. The
 * renderer names only an action from the fixed list and a project id; the
 * signature is good for that pair, for a minute, once.
 */
export async function mintUserApproval(deps: MintUserApprovalDeps, input: unknown): Promise<UserApprovalSignResult> {
  if (!deps.desktopAuthSecret) return { ok: false, reason: "desktop auth secret not registered" };
  const value = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  if (Object.keys(value).some(key => key !== "action" && key !== "projectId")) return { ok: false, reason: "unknown approval field" };
  const { action, projectId } = value;
  if (!isUserApprovalAction(action)) return { ok: false, reason: "unknown approval action" };
  if (!isUserApprovalProjectId(projectId)) return { ok: false, reason: "invalid project id" };
  if (deps.registerDesktopAuth != null && !(await deps.registerDesktopAuth())) {
    return { ok: false, reason: "desktop auth handshake with the daemon failed; please retry" };
  }
  const nonce = deps.nonce?.() ?? randomBytes(16).toString("base64url");
  const exp = new Date((deps.now?.() ?? Date.now()) + USER_APPROVAL_TTL_MS).toISOString();
  return { ok: true, token: signUserApprovalToken(deps.desktopAuthSecret, action, projectId, { nonce, exp }) };
}
