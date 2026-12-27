// Follow-up passes: making a new game outside the desktop app asks once.
//
// Without a desktop signature the daemon opens a system dialog for every
// protected request. A new game is followed by several: its design files,
// the setup saved with them, a Workshop pack, moving characters and the first
// chat message. The create request declares them, the one dialog lists them,
// and after a Yes the daemon returns one pass for each. A pass covers one
// action on the new game only, works once, expires, and is refused while any
// agent run is active. Nothing that spends credits on art, purchases or the
// account can be declared; only the first message starts the agent.

import { GAME_SETUP_LIMITS } from './game-setup.js';
import { hostActionScope } from './user-approval.js';

/** The request header that carries a pass. */
export const FOLLOW_UP_PASS_HEADER = 'x-pixo-follow-up-pass';

/** How long the passes of a new game stay valid after it was made. */
export const FOLLOW_UP_PASS_TTL_MS = 180_000;

/** The error code for a pass that is unknown, spent, expired or for another request. */
export const FOLLOW_UP_PASS_INVALID = 'FOLLOW_UP_PASS_INVALID';

/** The most moving characters one new game may declare. */
export const NEW_GAME_FOLLOW_UP_CHARACTERS = 8;

/** What may follow the creation of a game without a new dialog. Anything left out asks as usual. */
export interface NewGameFollowUps {
  /** How many reference images are uploaded into the game, one request each. */
  references?: number;
  /** How many design documents are uploaded into the game, one request each. */
  documents?: number;
  /** The setup saved again once those files are in. */
  setup?: boolean;
  /** A Workshop pack installed into the game. Installing never buys; a paid pack must be owned already. */
  pack?: { name: string };
  /** Finished moving characters installed into the game, by id. */
  characters?: string[];
  /** The first chat message, which starts the agent. The OpenPixo agent spends credits. */
  firstMessage?: boolean;
}

/** The only actions a pass can cover. */
export const FOLLOW_UP_PASS_ACTIONS = ['project-write', 'game-setup', 'store-install', 'motion-install', 'agent-start'] as const;

export type FollowUpPassAction = (typeof FOLLOW_UP_PASS_ACTIONS)[number];

/** One pass: one action, and the pack or character it names. */
export interface FollowUpPass {
  action: FollowUpPassAction;
  /** The pack name (lower case) or the character id; absent for the other actions. */
  item?: string;
  token: string;
}

/** Returned with a new game made after a system dialog, as `followUpPasses`. */
export interface NewGameFollowUpPasses {
  projectId: string;
  /** ISO 8601. */
  expiresAt: string;
  passes: FollowUpPass[];
}

/** What a pass must match: one action on one game, and its pack or character. */
export interface FollowUpPassTarget {
  action: FollowUpPassAction;
  projectId: string;
  item?: string;
}

/** Names the system dialog shows as they are, so nothing is passed that it did not name. */
const PACK_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_./@-]{0,127}$/u;
const CHARACTER_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/u;

export type NewGameFollowUpsParse = { ok: true; followUps: NewGameFollowUps } | { ok: false; message: string };

export function parseNewGameFollowUps(value: unknown): NewGameFollowUpsParse {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: 'followUps must be an object' };
  const input = value as Record<string, unknown>;
  const known = new Set(['references', 'documents', 'setup', 'pack', 'characters', 'firstMessage']);
  const unknown = Object.keys(input).find(key => !known.has(key));
  if (unknown) return { ok: false, message: `followUps.${unknown} is not something a new game can declare` };
  const followUps: NewGameFollowUps = {};
  for (const field of ['references', 'documents'] as const) {
    const count = input[field];
    if (count === undefined) continue;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > GAME_SETUP_LIMITS[field]) {
      return { ok: false, message: `followUps.${field} must be a whole number from 0 to ${GAME_SETUP_LIMITS[field]}` };
    }
    if (count > 0) followUps[field] = count;
  }
  for (const flag of ['setup', 'firstMessage'] as const) {
    if (input[flag] === undefined) continue;
    if (typeof input[flag] !== 'boolean') return { ok: false, message: `followUps.${flag} must be true or false` };
    if (input[flag]) followUps[flag] = true;
  }
  if (input.pack !== undefined) {
    const pack = input.pack as Record<string, unknown> | null;
    const name = pack && typeof pack === 'object' ? pack.name : undefined;
    if (typeof name !== 'string' || !PACK_NAME.test(name)) return { ok: false, message: 'followUps.pack.name must be a store item name' };
    followUps.pack = { name };
  }
  if (input.characters !== undefined) {
    const ids = input.characters;
    if (!Array.isArray(ids) || ids.length > NEW_GAME_FOLLOW_UP_CHARACTERS || !ids.every(id => typeof id === 'string' && CHARACTER_ID.test(id))) {
      return { ok: false, message: `followUps.characters must list up to ${NEW_GAME_FOLLOW_UP_CHARACTERS} character ids` };
    }
    const unique = [...new Set(ids as string[])];
    if (unique.length) followUps.characters = unique;
  }
  return { ok: true, followUps };
}

/** The passes a declaration asks for, without their tokens. */
export function followUpPassTargets(projectId: string, followUps: NewGameFollowUps): FollowUpPassTarget[] {
  return [
    ...Array.from({ length: (followUps.references ?? 0) + (followUps.documents ?? 0) }, () => ({ action: 'project-write' as const, projectId })),
    ...(followUps.setup ? [{ action: 'game-setup' as const, projectId }] : []),
    ...(followUps.pack ? [{ action: 'store-install' as const, projectId, item: followUps.pack.name.toLowerCase() }] : []),
    ...(followUps.characters ?? []).map(id => ({ action: 'motion-install' as const, projectId, item: id })),
    ...(followUps.firstMessage ? [{ action: 'agent-start' as const, projectId }] : []),
  ];
}

/**
 * The pass a request could spend, or null when no pass can ever cover it: a file
 * upload into a game, saving its setup, installing a pack or a moving character
 * into it, or starting a run in it. Every other protected request asks as usual.
 */
export function followUpPassTarget(method: string, path: string, body?: unknown): FollowUpPassTarget | null {
  const verb = method.toUpperCase();
  const scope = hostActionScope(verb, path, body);
  if (!scope?.projectId) return null;
  const { projectId } = scope;
  const fields = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  switch (scope.action) {
    case 'project-write':
      return verb === 'POST' && /^\/api\/projects\/[^/]+\/files\/?$/iu.test(path) ? { action: 'project-write', projectId } : null;
    case 'game-setup':
      return verb === 'PUT' ? { action: 'game-setup', projectId } : null;
    case 'store-install':
      return verb === 'POST' && typeof fields.name === 'string'
        ? { action: 'store-install', projectId, item: fields.name.trim().toLowerCase() } : null;
    case 'motion-install': {
      const id = /^\/api\/motion\/characters\/([^/]+)\/install\/?$/iu.exec(path)?.[1];
      if (verb !== 'POST' || !id) return null;
      try { return { action: 'motion-install', projectId, item: decodeURIComponent(id) }; } catch { return null; }
    }
    case 'agent-start':
      return verb === 'POST' && /^\/api\/runs\/?$/iu.test(path) ? { action: 'agent-start', projectId } : null;
    default:
      return null;
  }
}

export function sameFollowUpPassTarget(a: FollowUpPassTarget, b: FollowUpPassTarget): boolean {
  return a.action === b.action && a.projectId === b.projectId && (a.item ?? '') === (b.item ?? '');
}
