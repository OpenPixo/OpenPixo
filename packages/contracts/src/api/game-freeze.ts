/**
 * Moments in which a played game stands still for so long that a player takes it for hung.
 *
 * 堕天, 2026-12-29: every return to the town built the whole town again and took three quarters of a
 * second. The fast clock counts game time, so replays of ten-minute trips passed without a word.
 * Now each frame's real time is measured as well. It depends on the PC and never fails a replay.
 */
export interface GamePlaytestFreeze { atMs: number; ms: number }

/** From about here on a still picture reads as a fault, not as a dropped frame. */
export const GAME_FREEZE_MS = 200;
/** A game may take a moment while it starts. On the fast clock its files are loaded by then. */
export const GAME_FREEZE_START_MS = { fast: 1000, real: 3000 } as const;
const REPORTED = 12;

/** The longest ones after the start, in the order they came. */
export function gamePlaytestFreezes(seen: readonly GamePlaytestFreeze[], startMs: number): GamePlaytestFreeze[] {
  return seen.filter(({ atMs, ms }) => atMs >= startMs && ms >= GAME_FREEZE_MS).sort((a, b) => b.ms - a.ms).slice(0, REPORTED)
    .sort((a, b) => a.atMs - b.atMs).map(({ atMs, ms }) => ({ atMs: Math.round(atMs), ms: Math.round(ms) }));
}

export const gameFreezeSeconds = (ms: number): string => (ms / 1000).toFixed(1);
export const gameFreezeClock = (atMs: number): string => Math.floor(atMs / 60_000) + ':' + String(Math.floor(atMs / 1000) % 60).padStart(2, '0');

/** For the agent that reads the report. Empty when nothing stood still. */
export function gameFreezeText(freezes: readonly GamePlaytestFreeze[]): string {
  if (!freezes.length) return '';
  return `The game stood still ${freezes.length === 1 ? 'once' : `${freezes.length} times`}, measured on this PC: ${freezes.map(({ atMs, ms }) => `${gameFreezeSeconds(ms)} s at ${gameFreezeClock(atMs)}`).join(', ')}. `
    + 'A player takes that for a hung game. Find what is built or loaded at that moment. Keep what the player comes back to, prepare the rest ahead or over several frames, or cover it with a transition that moves.';
}

/** Freezes as stored or sent, rebuilt field by field; null when they are not. */
export function checkedGameFreezes(value: unknown): GamePlaytestFreeze[] | null {
  if (!Array.isArray(value) || value.length > REPORTED) return null;
  const freezes: GamePlaytestFreeze[] = [];
  for (const item of value as (Partial<GamePlaytestFreeze> | null)[]) {
    if (typeof item?.atMs !== 'number' || typeof item.ms !== 'number' || !(item.atMs >= 0 && item.atMs < 1e8) || !(item.ms >= 0 && item.ms < 1e6)) return null;
    freezes.push({ atMs: item.atMs, ms: item.ms });
  }
  return freezes;
}

/**
 * For a replay in real time, installed before the game's own scripts. The browser names every task
 * that held up the page. Gaps between frames would also count the pictures a capture host takes.
 */
export const GAME_FREEZE_PROBE = `(() => { const seen = []; Object.defineProperty(window, '__openpixoFreezes', { value: seen });
  try { new PerformanceObserver(list => { for (const { startTime, duration } of list.getEntries())
    if (duration >= ${GAME_FREEZE_MS} && seen.length < 200) seen.push([performance.timeOrigin + startTime, duration]); }).observe({ type: 'longtask', buffered: true }); } catch { /* This browser cannot tell. */ } })();`;
export const GAME_FREEZE_READ = 'window.__openpixoFreezes ?? null';

/** The answer to `GAME_FREEZE_READ`, on the clock of a replay that began at `startedAt`; undefined when the page could not tell. `openedAt`: when this page was open, if the game was closed and opened again. */
export function gameFreezesSince(answer: unknown, startedAt: number, openedAt = startedAt): GamePlaytestFreeze[] | undefined {
  if (!Array.isArray(answer)) return undefined;
  const seen = answer.flatMap(item => Array.isArray(item) && item.length === 2 && item.every(Number.isFinite) ? [{ atMs: Number(item[0]) - startedAt, ms: Number(item[1]) }] : []);
  return gamePlaytestFreezes(seen, openedAt - startedAt + GAME_FREEZE_START_MS.real);
}
