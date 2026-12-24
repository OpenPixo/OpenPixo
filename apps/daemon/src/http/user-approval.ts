import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  FOLLOW_UP_PASS_HEADER,
  FOLLOW_UP_PASS_INVALID,
  followUpPassTarget,
  USER_APPROVAL_HEADER,
  USER_APPROVAL_INVALID,
  USER_APPROVAL_TOKEN_SEPARATOR,
  USER_APPROVAL_TTL_MS,
  isUserConfirmationRefusal,
  userApprovalSigningText,
  type ApiErrorCode,
  type UserApprovalAction,
  type UserConfirmationRefusal,
} from '@openpixo/contracts';
import { getDesktopAuthSecret } from '../desktop-auth.js';
import { sendApiError } from './api-errors.js';
import { isAgentToken } from './tool-request-auth.js';
import { confirmNativeAction, type UserConfirmation, type UserConfirmationOutcome } from './confirm-native-action.js';
import { spendFollowUpPass } from './follow-up-passes.js';

/** What the guard needs from the HTTP layer; `HttpDeps` carries all of it. */
export interface UserApprovalHttp {
  isLocalSameOrigin: (...args: any[]) => boolean;
  resolvedPortRef: { current: number };
  /**
   * True while an agent run is active in any project. An agent's shell can reach
   * the daemon without a token then, and can name any project, so an unsigned
   * request is not taken for the user while it is true.
   */
  anyAgentRunActive?: () => boolean;
  /** Trusted in-process confirmation broker. Never read this from an HTTP request. */
  confirmUserAction?: UserConfirmation;
}

export interface UserApprovalScope {
  action: UserApprovalAction;
  /** The project the action is for; null for the account, the store, or art made for no game. */
  projectId: string | null;
  /** What in the project it is about, by id, for the question to the user. No part of a signature. */
  target?: string;
  /** The refusal an agent's token gets. */
  refusal?: string;
}

/** A request the guard took for the user's own. */
export interface UserApproval {
  /** Signed by the desktop app for this action and project. */
  signed: boolean;
  /**
   * Whether it would still pass now. A signature holds; an unsigned request stops
   * holding once an agent run starts, so a route that awaits re-checks before it writes.
   */
  stillHolds(): boolean;
}

export type UserApprovalCheck =
  | ({ ok: true } & UserApproval)
  | { ok: false; status: number; code: string; message: string; details?: { reason: UserConfirmationRefusal } };

export const UNSIGNED_WHILE_RUNNING_MESSAGE =
  'An agent is working right now, and requests from outside the OpenPixo desktop app wait until every agent run has ended, '
  + 'because an agent could send them too. The button in the desktop app works at any time.';

/** What the user reads when an unsigned request was not confirmed; `details.reason` names the case. */
const CONFIRMATION_REFUSED: Record<UserConfirmationRefusal, string> = {
  denied: 'You chose No in the OpenPixo system dialog, so this was not done.',
  timeout: 'The OpenPixo system dialog was not answered in time; it closes after about a minute. '
    + 'Try again and answer it, or use the desktop app.',
  busy: 'Another OpenPixo system dialog is still waiting for an answer. Answer it, then try again.',
  unavailable: 'OpenPixo could not open a system dialog on this computer. Use the desktop app.',
};

/** Anything but a clear Yes is a refusal; an answer the guard does not know fails closed. */
function confirmationAnswer(answer: unknown): UserConfirmationOutcome {
  if (answer === true || answer === 'approved') return 'approved';
  if (answer === false) return 'denied';
  return isUserConfirmationRefusal(answer) ? answer : 'unavailable';
}

/** Spent signatures by nonce, kept until they expire. One daemon process, one set. */
const spentNonces = new Map<string, number>();

export function forgetSpentUserApprovalsForTests(): void {
  spentNonces.clear();
}

function pruneSpent(now: number): void {
  for (const [nonce, exp] of spentNonces) if (exp <= now) spentNonces.delete(nonce);
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** The daemon's own signer, for tests and for symmetry with the desktop main process. */
export function signUserApproval(
  secret: Buffer,
  action: UserApprovalAction,
  projectId: string | null,
  options: { nonce: string; exp: string },
): string {
  const approvalKey = createHmac('sha256', secret).update('openpixo-approval-key-v2').digest();
  const signature = createHmac('sha256', approvalKey)
    .update(userApprovalSigningText(action, projectId, options.nonce, options.exp))
    .digest('base64url');
  return [options.nonce, options.exp, signature].join(USER_APPROVAL_TOKEN_SEPARATOR);
}

export type UserApprovalVerification = { ok: true; nonce: string; exp: number } | { ok: false; reason: string };

/**
 * A signature is valid for exactly the action and project it names, before it
 * expires, once. Pure: the caller spends the nonce.
 */
export function verifyUserApproval(
  secret: Buffer,
  action: UserApprovalAction,
  projectId: string | null,
  token: string,
  now: number,
  spent: ReadonlyMap<string, number>,
): UserApprovalVerification {
  const parts = token.split(USER_APPROVAL_TOKEN_SEPARATOR);
  if (parts.length !== 3 || parts.some(part => part.length === 0)) return { ok: false, reason: 'the signature is malformed' };
  const [nonce, expIso] = parts as [string, string, string];
  const exp = Date.parse(expIso);
  if (!Number.isFinite(exp)) return { ok: false, reason: 'the signature has no valid expiry' };
  if (exp <= now) return { ok: false, reason: 'the signature has expired' };
  if (exp - now > USER_APPROVAL_TTL_MS) return { ok: false, reason: 'the signature lasts longer than allowed' };
  const expected = signUserApproval(secret, action, projectId, { nonce, exp: expIso });
  if (!sameText(expected, token)) return { ok: false, reason: 'the signature is not for this action and project' };
  if (spent.has(nonce)) return { ok: false, reason: 'the signature was already used' };
  return { ok: true, nonce, exp };
}

/**
 * Decides whether a request is the user's own, for one action on one project:
 *
 * 1. An agent's `pixott_` token is never the user, valid or not, signed or not.
 * 2. The request must come from this machine's own page or CLI.
 * 3. With the desktop app's signature, it is the user, whatever runs in other projects;
 *    the signature must name this action and project, be unexpired and unused.
 * 4. Without one, require an independent confirmation while every project is idle.
 *    A follow-up pass from the confirmation of a new game counts as one, once, for
 *    the one action on that game it was made for (`follow-up-passes.ts`).
 *
 * A route keeps its own reasons to wait for a run in the same project.
 */
async function checkUserApproval(req: Request, http: UserApprovalHttp, scope: UserApprovalScope, now = Date.now()): Promise<UserApprovalCheck> {
  if (isAgentToken(req)) return { ok: false, status: 403, code: 'FORBIDDEN', message: scope.refusal ?? 'Only the user can do this.' };
  if (!http.isLocalSameOrigin(req, http.resolvedPortRef.current)) return { ok: false, status: 403, code: 'FORBIDDEN', message: 'local origin required' };
  const anyRunActive = (): boolean => typeof http.anyAgentRunActive === 'function' ? http.anyAgentRunActive() : true;
  const header = req.get(USER_APPROVAL_HEADER);
  if (typeof header === 'string' && header.length > 0) {
    const secret = getDesktopAuthSecret();
    if (!secret) {
      return { ok: false, status: 503, code: 'DESKTOP_AUTH_PENDING', message: 'The desktop app is still connecting to OpenPixo. Try again in a moment.' };
    }
    pruneSpent(now);
    const verified = verifyUserApproval(secret, scope.action, scope.projectId, header, now, spentNonces);
    if (!verified.ok) return { ok: false, status: 403, code: USER_APPROVAL_INVALID, message: `This approval was refused: ${verified.reason}.` };
    spentNonces.set(verified.nonce, verified.exp);
    return { ok: true, signed: true, stillHolds: () => secret === getDesktopAuthSecret() };
  }
  if (anyRunActive()) return { ok: false, status: 409, code: 'RUN_ACTIVE', message: UNSIGNED_WHILE_RUNNING_MESSAGE };
  const pass = req.get(FOLLOW_UP_PASS_HEADER);
  if (typeof pass === 'string' && pass.length > 0) {
    const target = followUpPassTarget(req.method, req.path, req.body);
    const used = target && target.action === scope.action && target.projectId === scope.projectId
      ? spendFollowUpPass(pass, target, now)
      : { ok: false as const, reason: 'no pass covers this request' };
    if (!used.ok) return { ok: false, status: 403, code: FOLLOW_UP_PASS_INVALID, message: `This follow-up pass was refused: ${used.reason}.` };
    return { ok: true, signed: false, stillHolds: () => !anyRunActive() };
  }
  const confirm = http.confirmUserAction ?? confirmNativeAction;
  let outcome: UserConfirmationOutcome = 'unavailable';
  try { outcome = confirmationAnswer(await confirm(scope, req.method, req.body)); } catch { /* Refuse when the broker is unavailable. */ }
  if (outcome === 'approved' && (req.aborted || req.socket?.destroyed || Date.now() - now >= USER_APPROVAL_TTL_MS)) outcome = 'timeout';
  if (outcome !== 'approved') {
    return { ok: false, status: 403, code: USER_APPROVAL_INVALID, message: CONFIRMATION_REFUSED[outcome], details: { reason: outcome } };
  }
  if (anyRunActive()) return { ok: false, status: 409, code: 'RUN_ACTIVE', message: UNSIGNED_WHILE_RUNNING_MESSAGE };
  return { ok: true, signed: false, stillHolds: () => !anyRunActive() };
}

/** `checkUserApproval`, sending the refusal itself. Returns null when it refused. */
export async function requireUserApproval(req: Request, res: Response, http: UserApprovalHttp, scope: UserApprovalScope): Promise<UserApproval | null> {
  const check = await checkUserApproval(req, http, scope);
  if (!check.ok) {
    sendApiError(res, check.status, check.code as ApiErrorCode, check.message, check.details ? { details: check.details } : {});
    return null;
  }
  requestApprovals.set(req, check);
  return { signed: check.signed, stillHolds: check.stillHolds };
}

/** The refusal for an unsigned request that a run started under while the route awaited. */
export function sendRunStarted(res: Response): void {
  sendApiError(res, 409, 'RUN_ACTIVE' as ApiErrorCode, UNSIGNED_WHILE_RUNNING_MESSAGE);
}

const requestApprovals = new WeakMap<Request, UserApproval>();

/** Recheck before committing work prepared asynchronously by a gated route. */
export function recheckUserApproval(req: Request, res: Response): boolean {
  const approval = requestApprovals.get(req);
  if (!approval || approval.stillHolds()) return true;
  sendRunStarted(res);
  return false;
}

export function userApprovalForRequest(req: Request): UserApproval | undefined {
  return requestApprovals.get(req);
}
