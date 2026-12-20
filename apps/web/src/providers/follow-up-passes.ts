import {
  followUpPassTarget,
  sameFollowUpPassTarget,
  type FollowUpPassTarget,
  type NewGameFollowUpPasses,
} from '@openpixo/contracts';

/**
 * Passes the daemon returned with a new game made after a system dialog. The
 * browser transport (`withUserConfirmations`) sends each with the one request it
 * was made for, so the follow-ups of a new game do not ask again. Kept in page
 * memory only; each works once and expires.
 */
let held: Array<FollowUpPassTarget & { token: string; exp: number }> = [];

export function holdFollowUpPasses(grant: NewGameFollowUpPasses | null | undefined): void {
  const exp = grant ? Date.parse(grant.expiresAt) : NaN;
  if (!grant || !Number.isFinite(exp)) return;
  held = [...held, ...grant.passes.map(pass => ({ ...pass, projectId: grant.projectId, exp }))];
}

/** Whether any pass is held, so the transport reads request bodies only then. */
export function holdsFollowUpPasses(): boolean {
  const now = Date.now();
  held = held.filter(pass => pass.exp > now);
  return held.length > 0;
}

/** The pass for this request, taken out of the page, or null when none fits. */
export function takeFollowUpPass(method: string, path: string, body?: unknown): string | null {
  const now = Date.now();
  held = held.filter(pass => pass.exp > now);
  const target = followUpPassTarget(method, path, body);
  const pass = target ? held.find(item => sameFollowUpPassTarget(item, target)) : undefined;
  if (!target || !pass) return null;
  // Starting the game's first run ends the rest of its passes, here as in the daemon.
  held = held.filter(item => item !== pass && !(target.action === 'agent-start' && item.projectId === target.projectId));
  return pass.token;
}

export function forgetFollowUpPassesForTests(): void {
  held = [];
}
