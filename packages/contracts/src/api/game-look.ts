import { GAME_LOOK_TEXT_LIMITS, checkedGameLookText, gameLookTextLine, parseGameLookInks, parseGameLookWords, type GameLookInk, type GameLookText, type GameLookWords } from './game-look-text.js';

/**
 * What a player sees at first sight in the pictures of a fast playtest: words that cannot be read cleanly
 * (`game-look-text.ts`), and a filmed moment in which nothing changes.
 *
 * The page or the game's process says which words stand where (`game-look-page.ts`, the daemon's
 * `playtest-godot-look.ts`). The picture decides. It only reports and never fails a check.
 */

/** What the page said while one picture was taken. */
export interface GameLookNote { atMs: number; texts: GameLookWords[] }
/** `copies` are small PNG files of the plates under words, by number. `inks` are the words, as painted. */
export interface GameLookNotes { notes: GameLookNote[]; copies: [number, string][]; inks?: GameLookInk[] }

/** Plain pixels, three or four bytes each. */
export interface GameLookPixels { width: number; height: number; channels: 3 | 4; data: Uint8Array | Uint8ClampedArray }

/** A burst that films nothing: every one of its pictures shows the same. */
export interface GameLookStill { burst: string; pictures: number; atMs: number }
export interface GameLookReport { still: GameLookStill[]; texts?: GameLookText[] }

/** `copy`: the longer side of a small copy, in pixels. */
export const GAME_LOOK_LIMITS = { copy: 256, notes: 100, copies: 48, name: 80, each: 5, chars: 4 * 1024 * 1024 } as const;

const real = (value: unknown, max = 1e6): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;

/** One answer of the page, read field by field. What is not a text is left out. */
export function parseGameLookNote(value: unknown, atMs: number): { note: GameLookNote; copies: [number, string][]; inks: GameLookInk[] } {
  const input = (value && typeof value === 'object' ? value : {}) as { copies?: unknown; texts?: unknown; inks?: unknown };
  const copies = (Array.isArray(input.copies) ? input.copies : []).filter((item: unknown): item is [number, string] => Array.isArray(item) && item.length === 2 && real(item[0]) && typeof item[1] === 'string' && item[1].length < 400_000 && /^[A-Za-z0-9+/=]+$/.test(item[1]));
  return { note: { atMs, texts: parseGameLookWords(input.texts) }, copies: copies.map(([id, png]) => [id, png]), inks: parseGameLookInks(input.inks) };
}

/** Keeps what the page says beside each picture. */
export class GameLooker {
  readonly notes: GameLookNote[] = [];
  readonly copies: [number, string][] = [];
  readonly inks: GameLookInk[] = [];
  /** Every page counts its copies from one. */
  private shift = 0;

  add(value: unknown, atMs: number): void {
    const { note, copies, inks } = parseGameLookNote(value, atMs);
    for (const words of note.texts) { if ('ink' in words) words.ink += this.shift; if (words.plate) words.plate.copy += this.shift; }
    for (const ink of inks) this.inks.push({ ...ink, id: ink.id + this.shift });
    for (const [id, png] of copies) if (this.copies.length < GAME_LOOK_LIMITS.copies) this.copies.push([id + this.shift, png]);
    if (note.texts.length && this.notes.length < GAME_LOOK_LIMITS.notes) this.notes.push(note);
  }
  /** The game was loaded again. */
  again(): void { this.shift += 1000; }
  seen(): GameLookNotes | null { return this.notes.length ? { notes: this.notes, copies: this.copies, ...(this.inks.length ? { inks: this.inks } : {}) } : null; }
}

const whole = (value: unknown, max = 1e7): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
/** What a report on disk says about the looks, read field by field. Null when it is not one. */
export function checkedGameLookReport(value: unknown): GameLookReport | null {
  const input = value as Partial<GameLookReport> | null; if (!input || typeof input !== 'object') return null;
  const list = <T>(items: unknown, read: (item: T) => T | null, most: number = GAME_LOOK_LIMITS.each): T[] | null => {
    if (!Array.isArray(items) || items.length > most) return null;
    const read1 = items.map(item => item && typeof item === 'object' ? read(item as T) : null); return read1.includes(null) ? null : read1 as T[];
  };
  const still = list<GameLookStill>(input.still, one => typeof one.burst === 'string' && /^[\w-]{1,64}$/.test(one.burst) && whole(one.pictures, 100) && whole(one.atMs) ? { burst: one.burst, pictures: one.pictures, atMs: one.atMs } : null);
  // Reports from before 2026-12-30 say nothing about words.
  const texts = input.texts === undefined ? [] : list<GameLookText>(input.texts, checkedGameLookText, GAME_LOOK_TEXT_LIMITS.texts);
  return still && texts ? { still, ...(texts.length ? { texts } : {}) } : null;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** One plain sentence for each finding: where on the screen, and what a player sees there. */
export function gameLookLines(look: GameLookReport): string[] {
  return [
    ...(look.texts ?? []).map(gameLookTextLine),
    ...look.still.map(({ burst, pictures, atMs }) => `Nothing changes in the ${pictures} pictures of the burst ${burst} (${seconds(atMs)}). Was the game paused, or in a menu? They show no such moment.`),
  ];
}
