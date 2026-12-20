import { createHash, randomBytes } from 'node:crypto';
import {
  FOLLOW_UP_PASS_TTL_MS,
  followUpPassTargets,
  sameFollowUpPassTarget,
  type FollowUpPassTarget,
  type NewGameFollowUpPasses,
  type NewGameFollowUps,
} from '@openpixo/contracts';

/**
 * The passes of new games made after a system dialog, by token digest. Each
 * covers one action on one game, works once and expires. One daemon process,
 * one set: a restart forgets them, and the follow-ups ask again.
 */
const held = new Map<string, FollowUpPassTarget & { exp: number }>();

const digest = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

function prune(now: number): void {
  for (const [key, pass] of held) if (pass.exp <= now) held.delete(key);
}

export function forgetFollowUpPassesForTests(): void {
  held.clear();
}

/** One pass for each declared follow-up of the game the user just confirmed. */
export function mintNewGameFollowUpPasses(projectId: string, followUps: NewGameFollowUps, now = Date.now()): NewGameFollowUpPasses {
  prune(now);
  const exp = now + FOLLOW_UP_PASS_TTL_MS;
  const passes = followUpPassTargets(projectId, followUps).map(target => {
    const token = randomBytes(32).toString('base64url');
    held.set(digest(token), { ...target, exp });
    return { action: target.action, ...(target.item ? { item: target.item } : {}), token };
  });
  return { projectId, expiresAt: new Date(exp).toISOString(), passes };
}

export type FollowUpPassUse = { ok: true } | { ok: false; reason: string };

/**
 * Spends the pass when it was made for exactly this request's action, game and
 * item. A pass for something else stays unspent. Starting the game's first run
 * ends the rest of its passes.
 */
export function spendFollowUpPass(token: string, target: FollowUpPassTarget | null, now = Date.now()): FollowUpPassUse {
  prune(now);
  const key = digest(token);
  const pass = held.get(key);
  if (!pass) return { ok: false, reason: 'it is unknown, already used or expired' };
  if (!target || !sameFollowUpPassTarget(pass, target)) return { ok: false, reason: 'it was made for another request' };
  held.delete(key);
  if (target.action === 'agent-start') {
    for (const [other, rest] of held) if (rest.projectId === target.projectId) held.delete(other);
  }
  return { ok: true };
}
