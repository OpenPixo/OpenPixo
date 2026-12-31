import { GAME_ASSERTION_LIMITS, gameStateValue } from './game-assertions.js';
import type { GameWebPlaytestCapture } from './game-project.js';

/**
 * When `game verify --screenshot` takes its picture, and the URL parameters a web game
 * opens with. The capture used to wait a fixed second after the canvas appeared, so a game
 * that opens on a 2 s intro before its first screen could never prove that screen again
 * (合兵守堤 run, 2026-12-21), and an agent that wanted `?layout=example` for a replay
 * added a tuning switch to the game instead.
 */
export const GAME_CAPTURE_WAIT_DEFAULT_MS = 1000;
/** The longest delay. The whole capture, condition included, still ends at the visual timeout. */
export const GAME_CAPTURE_WAIT_MAX_MS = 30_000;
/** How often a capture host reads the game state while it waits for a condition. */
export const GAME_CAPTURE_POLL_MS = 100;
/** Time a host keeps for the screenshot after it stops waiting for a condition. */
export const GAME_CAPTURE_SETTLE_RESERVE_MS = 3000;

type Scalar = string | number | boolean | null;

/** Wait until a field of `window.openpixoState()` holds a value, or any truthy one. */
export interface GameCaptureCondition {
  /** Dot-separated own fields, as in gameplay checks, for example `phaseName` or `wave.index`. */
  path: string;
  /** Compared as text with a scalar field, so `1` matches `"1"`. Absent: any truthy value. */
  equals?: Scalar;
}

/** How a screenshot was taken; recorded so the game view's Run + screenshot takes it the same way. */
export interface GameCaptureSettings {
  /** Delay after the canvas appears, and after `waitFor` holds. Absent: one second. */
  waitMs?: number;
  waitFor?: GameCaptureCondition;
  /** URL parameters the game opened with, without `?`. */
  query?: string;
}

const PATH = /^[\w$-]{1,64}(?:\.[\w$-]{1,64}){0,15}$/u;

function scalar(value: unknown): value is Scalar {
  return value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= GAME_ASSERTION_LIMITS.text);
}

/** Wire validation shared by the HTTP route, the CLI and both capture hosts. */
export function parseGameCaptureCondition(value: unknown): GameCaptureCondition {
  const fail = (): never => { throw new Error('Invalid wait-for condition. Name a field of openpixoState(), for example phaseName=prepare'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => key !== 'path' && key !== 'equals')) return fail();
  if (typeof input.path !== 'string' || input.path.length > GAME_ASSERTION_LIMITS.path || !PATH.test(input.path)
    || input.path.split('.').some(key => ['__proto__', 'constructor', 'prototype'].includes(key))) return fail();
  if (Object.hasOwn(input, 'equals') && !scalar(input.equals)) return fail();
  return { path: input.path, ...(Object.hasOwn(input, 'equals') ? { equals: input.equals as Scalar } : {}) };
}

/** `--wait-for phaseName=prepare`, `--wait-for ready`, `--wait-for wave=2`; a JSON scalar after `=` keeps its type. */
export function parseGameCaptureConditionText(text: string): GameCaptureCondition {
  const at = text.indexOf('=');
  if (at < 0) return parseGameCaptureCondition({ path: text.trim() });
  const raw = text.slice(at + 1).trim();
  let equals: unknown = raw;
  try { const parsed: unknown = JSON.parse(raw); if (scalar(parsed)) equals = parsed; } catch { /* plain text */ }
  return parseGameCaptureCondition({ path: text.slice(0, at).trim(), equals });
}

export function gameCaptureConditionText(condition: GameCaptureCondition): string {
  return condition.path + (Object.hasOwn(condition, 'equals') ? ' = ' + JSON.stringify(condition.equals) : '');
}

/** The value at the condition's path in a state probe's JSON text; undefined when there is none. */
export function gameCaptureObserved(stateJson: unknown, condition: GameCaptureCondition): unknown {
  if (typeof stateJson !== 'string' || stateJson.length > GAME_ASSERTION_LIMITS.snapshotBytes) return undefined;
  let state: unknown;
  try { state = JSON.parse(stateJson); } catch { return undefined; }
  if (!state || typeof state !== 'object' || Array.isArray(state)) return undefined;
  return gameStateValue(state as Record<string, unknown>, condition.path);
}

export function gameCaptureConditionMet(stateJson: unknown, condition: GameCaptureCondition): boolean {
  const value = gameCaptureObserved(stateJson, condition);
  if (!Object.hasOwn(condition, 'equals')) return Boolean(value);
  return value === condition.equals || (scalar(value) && value !== null && condition.equals !== null && String(value) === String(condition.equals));
}

/** Why a capture stopped waiting, with the last value the game reported. */
export function gameCaptureWaitFailure(condition: GameCaptureCondition, lastStateJson: unknown, waitedMs: number): string {
  const seconds = Math.round(waitedMs / 100) / 10;
  if (typeof lastStateJson !== 'string') {
    return `Waited ${seconds} s for openpixoState() ${gameCaptureConditionText(condition)}, but the game exposes no window.openpixoState() returning a plain object.`;
  }
  const observed = gameCaptureObserved(lastStateJson, condition);
  return `Waited ${seconds} s for openpixoState() ${gameCaptureConditionText(condition)}; the game last reported `
    + (observed === undefined ? 'no such field.' : JSON.stringify(observed)?.slice(0, 200) + '.');
}

/** Both capture hosts run this fixed expression; the condition is checked outside the game's page. */
export const GAME_STATE_PROBE = `(() => {
  if (typeof window.openpixoState !== 'function') return null;
  try {
    const state = window.openpixoState();
    if (!state || typeof state !== 'object' || typeof state.then === 'function') return null;
    const text = JSON.stringify(state);
    return typeof text === 'string' && text.length <= ${GAME_ASSERTION_LIMITS.snapshotBytes} ? text : null;
  } catch { return null; }
})()`;

/**
 * Mouse lock for a page nobody sees. A hidden window cannot hold the real pointer, so the request
 * was refused, Three.js logged that as an error, and a first-person game that works by hand failed
 * its playtest. Both capture hosts install this before the game's own scripts. It grants the
 * request as a browser does; the script's mouse steps supply the movement.
 */
export const GAME_POINTER_LOCK = `(() => {
  let held = null;
  const hold = element => new Promise(resolve => queueMicrotask(() => {
    if (held !== element) { held = element; document.dispatchEvent(new Event('pointerlockchange', { bubbles: true })); }
    resolve();
  }));
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get() { return this === document ? held : null; } });
  Element.prototype.requestPointerLock = function () { return hold(this); };
  Document.prototype.exitPointerLock = function () { void hold(null); };
  // A browser keeps Escape to itself while the mouse is locked: it only ends the lock.
  addEventListener('keydown', event => {
    if (!held || event.key !== 'Escape') return;
    event.stopImmediatePropagation(); event.preventDefault(); void hold(null);
  }, true);
})();`;

/**
 * The browser's own line about a file it could not get, with the name of the file, which the line
 * leaves out. Null for any other line. Only a warning when the game can be right: another site's
 * file is missing without internet too, and a browser asks for an icon that no page has to have.
 */
export function gameLoadFailure(text: string, url: string): { level: 'error' | 'warning'; text: string } | null {
  if (!text.startsWith('Failed to load resource')) return null;
  const { origin, path = '' } = /^(?<origin>https?:\/\/[^/?#]+)(?<path>\/[^?#]*)?/iu.exec(url)?.groups ?? {};
  const own = !origin || /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/iu.test(origin);
  return { level: own && path !== '/favicon.ico' ? 'error' : 'warning', text: origin ? `${text} ${own ? '' : origin}${path}` : text };
}

const PAGE_ERRORS = 3, PAGE_ERROR_LENGTH = 500;

/**
 * What the page itself got wrong while a screenshot was taken, by a playtest's rules: uncaught
 * exceptions, then console errors. A game that throws after it made its canvas still gives a
 * picture, black or frozen, so the picture alone proves nothing. Empty when there is nothing.
 */
export function gamePageErrorText(page: Pick<GameWebPlaytestCapture, 'console' | 'pageErrors'>): string {
  const errors = [...new Set([...page.pageErrors, ...page.console.filter(({ level }) => level === 'error').map(({ text }) => text)])];
  if (!errors.length) return '';
  const more = errors.length > PAGE_ERRORS ? [`and ${errors.length - PAGE_ERRORS} more`] : [];
  return ['The game reported errors:', ...errors.slice(0, PAGE_ERRORS).map(text => text.slice(0, PAGE_ERROR_LENGTH)), ...more].join('\n');
}

/**
 * Read the game state every `GAME_CAPTURE_POLL_MS` until the condition holds. Stops at
 * `until` with a message naming the condition and the last value the game reported.
 */
export async function waitForGameCaptureCondition(read: () => Promise<unknown>, condition: GameCaptureCondition, until: number,
  now: () => number = Date.now): Promise<void> {
  const started = now();
  for (;;) {
    let last: unknown = null;
    try { last = await read(); } catch { /* The page may be between scenes; read again. */ }
    if (gameCaptureConditionMet(last, condition)) return;
    if (now() + GAME_CAPTURE_POLL_MS > until) throw new Error(gameCaptureWaitFailure(condition, last, now() - started));
    await new Promise(resolve => setTimeout(resolve, GAME_CAPTURE_POLL_MS));
  }
}

/** When a host must stop waiting for a condition so the delay and the screenshot still fit. */
export function gameCaptureConditionDeadline(end: number, waitMs: number): number {
  return end - waitMs - GAME_CAPTURE_SETTLE_RESERVE_MS;
}

export function parseGameCaptureWait(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > GAME_CAPTURE_WAIT_MAX_MS) {
    throw new Error(`Capture delay must be a whole number of milliseconds from 0 to ${GAME_CAPTURE_WAIT_MAX_MS}`);
  }
  return value as number;
}

/** `--delay 2.5` in seconds, to the wire's milliseconds. */
export function parseGameCaptureDelayText(text: string): number {
  const seconds = Number(text);
  if (!/^\d+(?:\.\d+)?$/u.test(text.trim()) || !Number.isFinite(seconds)) {
    throw new Error(`--delay takes seconds from 0 to ${GAME_CAPTURE_WAIT_MAX_MS / 1000}, for example --delay 2.5`);
  }
  return parseGameCaptureWait(Math.round(seconds * 1000));
}

export const GAME_URL_QUERY_MAX_LENGTH = 1000;

/** `layout=example&seed=7`, with or without `?`, normalized; the game reads it from `location.search`. */
export function parseGameUrlQuery(value: unknown): string {
  const fail = (why: string): never => { throw new Error(`Invalid --query: ${why}. Pass URL parameters such as layout=example&seed=7`); };
  if (typeof value !== 'string') return fail('not text');
  const text = value.trim().replace(/^\?/u, '');
  if (!text || text.length > GAME_URL_QUERY_MAX_LENGTH) return fail('empty or longer than ' + GAME_URL_QUERY_MAX_LENGTH + ' characters');
  if (text.includes('#') || /[\u0000-\u001f\u007f]/u.test(text)) return fail('it holds # or a control character');
  const params = new URLSearchParams(text);
  if ([...params.keys()].some(key => !key)) return fail('a parameter has no name');
  const normalized = params.toString();
  if (!normalized || normalized.length > GAME_URL_QUERY_MAX_LENGTH * 3) return fail('nothing to pass');
  return normalized;
}

/** The game's local URL with the parameters added after any it already has. */
export function gameUrlWithQuery(url: string, query: string | undefined): string {
  if (!query) return url;
  const target = new URL(url);
  for (const [key, value] of new URLSearchParams(query)) target.searchParams.append(key, value);
  return target.href;
}

/**
 * Where the user plays on from one of the game's moments (`GameScreenView.opensAt`). Each start has an address of its own, on
 * this computer like the first: a moment such as the result saves what the user never earned, and that must stay out of their
 * own saved game. The moment is then also the one the agent saw, which starts every play test as a new player.
 */
export function gameStartUrl(url: string, query: string, start: number): string {
  const target = new URL(gameUrlWithQuery(url, query));
  target.hostname = `start-${start}.localhost`;
  return target.href;
}

/** Whether these parameters open the game anywhere but at its start. A seed alone only fixes the dice. */
export function opensLater(query: string | undefined): query is string {
  return query !== undefined && [...new URLSearchParams(query).keys()].some(key => key !== 'seed');
}

/** Validate recorded or requested settings; empty settings come back undefined. */
export function parseGameCaptureSettings(value: unknown): GameCaptureSettings | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !['waitMs', 'waitFor', 'query'].includes(key))) throw new Error('Invalid capture settings');
  const input = value as Record<string, unknown>;
  const settings: GameCaptureSettings = {
    ...(input.waitMs !== undefined ? { waitMs: parseGameCaptureWait(input.waitMs) } : {}),
    ...(input.waitFor !== undefined ? { waitFor: parseGameCaptureCondition(input.waitFor) } : {}),
    ...(input.query !== undefined ? { query: parseGameUrlQuery(input.query) } : {}),
  };
  return Object.keys(settings).length ? settings : undefined;
}
