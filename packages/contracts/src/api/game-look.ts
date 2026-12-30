import { PRODUCT_CLI_NAME } from '../product.js';
import { GAME_LOOK_TEXT_LIMITS, checkedGameLookText, gameLookTextLine, parseGameLookInks, parseGameLookWords, type GameLookInk, type GameLookText, type GameLookWords } from './game-look-text.js';

/**
 * Looks at the pictures of a fast playtest for lines that a player sees at once and that no builder means.
 *
 * In the test round of 2026-12-30 a forest behind a runner repeated, and its two ends did not meet: a hard line stood
 * somewhere on the screen nearly all the time. The wave that chased the hero was a painting whose left side had simply
 * been cut off. The agent looked at pictures of both and called them "super clean".
 *
 * The page or the game's process says where such a line could be (`game-look-page.ts`, the daemon's
 * `playtest-godot-look.ts`). Whether one is there is decided on the picture, because something may stand in front of it,
 * and most ends do meet. It only reports and never fails a check.
 */

/** Where a line could be, in window pixels. */
export interface GameLookLine {
  /** `repeat`: a painting begins again there. `cut`: a cut-out picture ends there, along one straight side. */
  kind: 'repeat' | 'cut';
  name: string;
  /** `x` for a line that stands upright. */
  axis: 'x' | 'y';
  at: number;
  /** How long one round of the painting is, or how wide the picture. */
  tile: number;
  /** The pieces of the line that nothing hides. */
  open: [number, number][];
  /** For a cut: which copy shows the whole picture, which of its own sides it is, and where that picture lies: left, right, top, bottom, as painted. */
  copy?: number; side?: 'left' | 'right'; place?: [number, number, number, number];
}
/** What the page said while one picture was taken. */
export interface GameLookNote { atMs: number; lines: GameLookLine[]; texts?: GameLookWords[] }
/** `copies` are small PNG files of the pictures that may have been cut off, by number. `inks` are the words, as painted. */
export interface GameLookNotes { notes: GameLookNote[]; copies: [number, string][]; inks?: GameLookInk[] }

/** Plain pixels, three or four bytes each. */
export interface GameLookPixels { width: number; height: number; channels: 3 | 4; data: Uint8Array | Uint8ClampedArray }

export interface GameLookSeam {
  name: string; axis: 'x' | 'y';
  /** Where it was plainest, in window pixels, and when. */
  at: number; atMs: number;
  /** In how many pictures a line was there, of those in which nothing hid the place. */
  seen: number; of: number;
}
export interface GameLookCut { name: string; side: 'left' | 'right'; at: number; atMs: number; seen: number; of: number }
/** A picture the game loads and never uses. `file` and `line` say where it is loaded. */
export interface GameLookUnplaced { name: string; picture: string; file: string; line: number }
/** A burst that films nothing: every one of its pictures shows the same. */
export interface GameLookStill { burst: string; pictures: number; atMs: number }
export interface GameLookReport { seams: GameLookSeam[]; cuts: GameLookCut[]; unplaced: GameLookUnplaced[]; still: GameLookStill[]; texts?: GameLookText[] }

/** What the page goes by. The mask is that of the watcher. */
export const GAME_LOOK_PAGE = { mask: 32, step: 8, copy: 256, lines: 24, border: 24, tile: 0.2 } as const;
export const GAME_LOOK_LIMITS = {
  /** Pictures taken only for this, when a line could be there that has hardly been looked at. They are not kept. */
  pictures: 6,
  /** Game time between two questions whether there is something to look at. */
  everyMs: 1000,
  notes: 100, copies: 48, name: 80, each: 5, chars: 4 * 1024 * 1024,
} as const;

/** Named as the pictures of a film are, so a capture host keeps them apart from the frames of the report. */
export const gameLookLabel = (index: number): string => `pixo-look#${index}`;
export const isGameLookPicture = (label: unknown): label is string => typeof label === 'string' && /^pixo-look#\d{1,2}$/u.test(label);

const real = (value: unknown, max = 1e6): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= GAME_LOOK_LIMITS.name && !/[\u0000-\u001f\u007f]/.test(value);

/** One answer of the page, read field by field. What is not a line is left out. */
export function parseGameLookNote(value: unknown, atMs: number): { note: GameLookNote; copies: [number, string][]; inks: GameLookInk[] } {
  const input = (value && typeof value === 'object' ? value : {}) as { lines?: unknown; copies?: unknown; texts?: unknown; inks?: unknown };
  const lines = (Array.isArray(input.lines) ? input.lines.slice(0, GAME_LOOK_PAGE.lines) : []).flatMap((item: Partial<GameLookLine> | null): GameLookLine[] => {
    if (!item || !named(item.name) || (item.axis !== 'x' && item.axis !== 'y') || !real(item.at) || !real(item.tile) || item.tile <= 0 || !Array.isArray(item.open)) return [];
    const open = item.open.slice(0, 200).filter((span): span is [number, number] => Array.isArray(span) && span.length === 2 && span.every(end => real(end)) && span[1] > span[0]);
    const line = { name: item.name, axis: item.axis, at: item.at, tile: item.tile, open };
    if (item.kind === 'repeat') return [{ kind: 'repeat', ...line }];
    const { copy, side, place } = item;
    return item.kind === 'cut' && real(copy) && (side === 'left' || side === 'right') && Array.isArray(place) && place.length === 4 && place.every(end => real(end)) ? [{ kind: 'cut', ...line, copy, side, place: [...place] }] : [];
  });
  const copies = (Array.isArray(input.copies) ? input.copies : []).filter((item: unknown): item is [number, string] => Array.isArray(item) && item.length === 2 && real(item[0]) && typeof item[1] === 'string' && item[1].length < 400_000 && /^[A-Za-z0-9+/=]+$/.test(item[1]));
  const texts = parseGameLookWords(input.texts);
  return { note: { atMs, lines, ...(texts.length ? { texts } : {}) }, copies: copies.map(([id, png]) => [id, png]), inks: parseGameLookInks(input.inks) };
}

/** Keeps what the page says beside each picture, and asks for one when a line is due that was hardly looked at. */
export class GameLooker {
  readonly notes: GameLookNote[] = [];
  readonly copies: [number, string][] = [];
  readonly inks: GameLookInk[] = [];
  private asked = 0;
  private looked = new Map<string, number>();
  private last = new Map<string, number>();
  /** Every page counts its copies from one. */
  private shift = 0;

  /** `pictured`: a picture was taken of this moment. */
  add(value: unknown, atMs: number, pictured: boolean): GameLookNote {
    const { note, copies, inks } = parseGameLookNote(value, atMs);
    for (const words of note.texts ?? []) { if ('ink' in words) words.ink += this.shift; if (words.plate) words.plate.copy += this.shift; }
    for (const ink of inks) this.inks.push({ ...ink, id: ink.id + this.shift });
    for (const line of note.lines) if (line.copy !== undefined) line.copy += this.shift;
    for (const [id, png] of copies) if (this.copies.length < GAME_LOOK_LIMITS.copies) this.copies.push([id + this.shift, png]);
    if (pictured && (note.lines.length || note.texts) && this.notes.length < GAME_LOOK_LIMITS.notes) {
      this.notes.push(note);
      for (const key of new Set(note.lines.map(keyOf))) { this.looked.set(key, (this.looked.get(key) ?? 0) + 1); this.last.set(key, atMs); }
    }
    return note;
  }
  /** The game was loaded again. */
  again(): void { this.shift += 1000; }
  /** The name of the picture to take now, or null. */
  wants(note: GameLookNote): string | null {
    if (this.asked >= GAME_LOOK_LIMITS.pictures) return null;
    const due = note.lines.some(line => length(line.open) >= 100 && (this.looked.get(keyOf(line)) ?? 0) < 3 && note.atMs - (this.last.get(keyOf(line)) ?? -1e9) >= 2 * GAME_LOOK_LIMITS.everyMs);
    return due ? gameLookLabel(++this.asked) : null;
  }
  seen(): GameLookNotes | null { return this.notes.length ? { notes: this.notes, copies: this.copies, ...(this.inks.length ? { inks: this.inks } : {}) } : null; }
}

const whole = (value: unknown, max = 1e7): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
const inProject = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u001f\u007f]|^[/\\]|^\w:|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(value);
/** What a report on disk says about the looks, read field by field. Null when it is not one. */
export function checkedGameLookReport(value: unknown): GameLookReport | null {
  const input = value as Partial<GameLookReport> | null; if (!input || typeof input !== 'object') return null;
  const list = <T>(items: unknown, read: (item: T) => T | null, most: number = GAME_LOOK_LIMITS.each): T[] | null => {
    if (!Array.isArray(items) || items.length > most) return null;
    const read1 = items.map(item => item && typeof item === 'object' ? read(item as T) : null); return read1.includes(null) ? null : read1 as T[];
  };
  const looks = (one: { name: string; at: number; atMs: number; seen: number; of: number }) => named(one.name) && real(one.at, 20_000) && whole(one.atMs) && whole(one.seen, 1000) && whole(one.of, 1000) && one.seen <= one.of;
  const seams = list<GameLookSeam>(input.seams, one => looks(one) && (one.axis === 'x' || one.axis === 'y') ? { name: one.name, axis: one.axis, at: one.at, atMs: one.atMs, seen: one.seen, of: one.of } : null);
  const cuts = list<GameLookCut>(input.cuts, one => looks(one) && (one.side === 'left' || one.side === 'right') ? { name: one.name, side: one.side, at: one.at, atMs: one.atMs, seen: one.seen, of: one.of } : null);
  const unplaced = list<GameLookUnplaced>(input.unplaced, one => named(one.name) && inProject(one.picture) && inProject(one.file) && whole(one.line) ? { name: one.name, picture: one.picture, file: one.file, line: one.line } : null);
  const still = list<GameLookStill>(input.still, one => typeof one.burst === 'string' && /^[\w-]{1,64}$/.test(one.burst) && whole(one.pictures, 100) && whole(one.atMs) ? { burst: one.burst, pictures: one.pictures, atMs: one.atMs } : null);
  // Reports from before 2026-12-30 say nothing about words.
  const texts = input.texts === undefined ? [] : list<GameLookText>(input.texts, checkedGameLookText, GAME_LOOK_TEXT_LIMITS.texts);
  return seams && cuts && unplaced && still && texts ? { seams, cuts, unplaced, still, ...(texts.length ? { texts } : {}) } : null;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** One plain sentence for each finding: which picture, where on the screen, and what a player sees there. */
export function gameLookLines(look: GameLookReport): string[] {
  return [
    ...(look.texts ?? []).map(gameLookTextLine),
    ...look.seams.map(({ name, axis, at, atMs, seen, of }) => `${name} repeats and its ends do not meet: a hard line ${axis === 'x' ? 'from top to bottom' : 'from side to side'} at ${axis} ${at} (${seconds(atMs)}), in ${seen} of ${of} looks.${axis === 'x' ? ` In a side-view place \`${PRODUCT_CLI_NAME} game map\` joins paintings into a loop without a cut ("back").` : ''}`),
    ...look.cuts.map(({ name, side, at, atMs, seen, of }) => `${name} ends in a straight cut inside the screen: its ${side} side, at x ${at} (${seconds(atMs)}), in ${seen} of ${of} looks. A player sees where the painting stops.`),
    ...(look.unplaced.length ? [`Loaded and never shown, because nothing else in the game names ${look.unplaced.length > 1 ? 'them' : 'it'}: ${look.unplaced.map(({ picture, file, line }) => `${picture} (${file}:${line})`).join(', ')}. What does a player see in ${look.unplaced.length > 1 ? 'their' : 'its'} place?`] : []),
    ...look.still.map(({ burst, pictures, atMs }) => `Nothing changes in the ${pictures} pictures of the burst ${burst} (${seconds(atMs)}). Was the game paused, or in a menu? They show no such moment.`),
  ];
}
const keyOf = (line: GameLookLine): string => [line.kind, line.name, line.axis].join('|');
const length = (open: readonly [number, number][]): number => open.reduce((sum, [from, to]) => sum + to - from, 0);

const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
/** How much two pixels differ in the colour that differs most. */
const apart = (pixels: GameLookPixels, a: number, b: number): number => Math.max(Math.abs(pixels.data[a]! - pixels.data[b]!), Math.abs(pixels.data[a + 1]! - pixels.data[b + 1]!), Math.abs(pixels.data[a + 2]! - pixels.data[b + 2]!));
/** The rows of the picture along the open pieces of a line, and how to find a pixel `across` and `along` it. */
const alongLine = (pixels: GameLookPixels, line: Pick<GameLookLine, 'axis' | 'open'>, scale: number) => {
  const [across, along] = line.axis === 'x' ? [pixels.width, pixels.height] : [pixels.height, pixels.width], rows: number[] = [];
  for (const [from, to] of line.open) for (let row = Math.max(0, Math.round(from * scale)); row < Math.min(along, Math.round(to * scale)); row++) rows.push(row);
  return { across, along, rows, index: line.axis === 'x' ? (x: number, y: number) => (y * pixels.width + x) * pixels.channels : (x: number, y: number) => (x * pixels.width + y) * pixels.channels };
};

/**
 * Whether the picture shows a hard line where a painting begins again. It has to stand out from every column near it,
 * over a good part of its length, not by one bright spot. Null when too much hides the place.
 *
 * Measured on r2-escape-run of 2026-12-30: 35 of 38 pictures at the real seam. Of 170 other columns of the same
 * paintings none reached the share that is told, so a trunk or a branch that happens to stand upright is no finding.
 */
export function gameLookSeam(pixels: GameLookPixels, line: GameLookLine, scale = 1): { at: number; seen: boolean } | null {
  const { across, along, rows, index } = alongLine(pixels, line, scale), at = line.at * scale;
  if (rows.length < along * 0.12 || at < 12 || at > across - 12) return null;
  const from = Math.max(2, Math.round(at) - 60), to = Math.min(across - 3, Math.round(at) + 60), columns = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const near = columns.filter(x => Math.abs(x - at) <= 2.5), far = columns.filter(x => Math.abs(x - at) >= 6); if (far.length < 40) return null;
  const sums = new Map(columns.map(x => [x, { sum: 0, rows: 0 }]));
  for (const row of rows) {
    // One very bright thing in a few rows does not make a line, so a step counts up to 30.
    const steps = columns.map(x => Math.min(30, apart(pixels, index(x + 1, row), index(x - 2, row)))), usual = middle(steps.filter((_, i) => Math.abs(columns[i]! - at) >= 6)), clear = Math.max(6, usual * 2.5);
    steps.forEach((step, i) => { const column = sums.get(columns[i]!)!; column.sum += step; if (step >= clear) column.rows++; });
  }
  const step = (x: number) => sums.get(x)!.sum / rows.length, share = (x: number) => sums.get(x)!.rows / rows.length;
  const line0 = near.reduce((best, x) => step(x) > step(best) ? x : best), peak = step(line0);
  const seen = peak >= 7 && peak >= 1.45 * middle(far.map(step)) && far.filter(x => step(x) < peak).length >= far.length * 0.93 && share(line0) >= 0.3 && share(line0) >= 1.8 * middle(far.map(share));
  return { at: line0 / scale, seen };
}

/**
 * Whether a cut-out picture was cut off at that side: its painted part ends in one straight line there, the painting
 * goes on right up to it, and the other side is as ragged as a painted thing is. A panel is straight on both sides, and
 * a pole or a frame has one colour along its side. Returns where the side lies, as a share of the picture's width.
 */
export function gameLookCutSide(copy: GameLookPixels, side: 'left' | 'right'): number | null {
  if (copy.channels !== 4 || copy.width < 24 || copy.height < 24) return null;
  const alpha = (x: number, y: number) => copy.data[(y * copy.width + x) * 4 + 3]!;
  const ends = (which: 'left' | 'right') => {
    const found: { y: number; x: number }[] = [];
    for (let y = 0; y < copy.height; y++) for (let i = 0; i < copy.width; i++) { const x = which === 'left' ? i : copy.width - 1 - i; if (alpha(x, y) >= 128) { found.push({ x, y }); break; } }
    const outer = which === 'left' ? Math.min(...found.map(end => end.x)) : Math.max(...found.map(end => end.x));
    // The outermost column may be a few stray pixels, so the straightest of the first ones counts.
    const best = [0, 1, 2, 3].map(by => outer + (which === 'left' ? by : -by)).map(x => ({ x, rows: found.filter(end => Math.abs(end.x - x) <= 1) })).sort((a, b) => b.rows.length - a.rows.length)[0]!;
    return { x: best.x, rows: best.rows, share: best.rows.length / Math.max(1, found.length), painted: found.length };
  };
  const cut = ends(side), other = ends(side === 'left' ? 'right' : 'left'), into = side === 'left' ? 1 : -1;
  if (cut.painted < copy.height * 0.4 || cut.share < 0.75 || other.share > 0.3) return null;
  // At a cut the painting is as light and as busy as further in. A drawn edge has its own dark outline there, such as
  // the door an orc carries for a shield, half a ball or a fence post, all in the games of that round.
  const light = (x: number, y: number) => { const i = (y * copy.width + x) * 4; return (copy.data[i]! + copy.data[i + 1]! + copy.data[i + 2]!) / 3; };
  const column = (by: number) => { const lights = cut.rows.filter(({ y }) => alpha(cut.x + into * by, y) >= 128).map(({ y }) => light(cut.x + into * by, y)), usual = mean(lights); return { usual, busy: Math.sqrt(mean(lights.map(value => (value - usual) ** 2))) }; };
  const edge = column(1), inside = column(8); if (edge.busy < 10 || edge.busy < inside.busy * 0.6 || Math.abs(edge.usual - inside.usual) > inside.busy * 0.5) return null;
  return (cut.x + (side === 'left' ? 0 : 1)) / copy.width;
}

/** Whether the picture shows that straight end: along the open pieces, what lies left and right of one column differs. */
export function gameLookCut(pixels: GameLookPixels, line: GameLookLine, end: number, scale = 1): { at: number; seen: boolean } | null {
  if (!line.place || !line.side) return null;
  const at = (line.place[0] + (line.place[1] - line.place[0]) * end) * scale, { across, along, rows, index } = alongLine(pixels, line, scale);
  if (rows.length < along * 0.12 || at < 12 || at > across - 12) return null;
  const share = (x: number) => rows.filter(row => apart(pixels, index(x + 2, row), index(x - 3, row)) >= 12).length / rows.length;
  // The picture may be moved by a shake of the camera after the page has said where it is.
  const from = Math.max(3, Math.round(at) - 6), best = Array.from({ length: Math.min(across - 3, from + 13) - from }, (_, i) => from + i).reduce((a, b) => share(b) > share(a) ? b : a);
  const outside = line.side === 'left' !== line.place[0] > line.place[1] ? -1 : 1, calm = middle([12, 16, 20, 24].map(by => best + outside * by).filter(x => x >= 3 && x < across - 2).map(share));
  return { at: best / scale, seen: share(best) >= 0.45 && share(best) >= calm + 0.25 };
}

/** Goes through the pictures one at a time, so a host never holds them all, and says at the end what most of them show. */
export class GameLookJudge {
  private readonly at: Map<number, GameLookLine[]>;
  private readonly found = new Map<string, { line: GameLookLine; seen: number; of: number; at: number; atMs: number }>();
  private readonly ends = new Map<string, number | null>();
  constructor(notes: GameLookNotes, private readonly copies: ReadonlyMap<number, GameLookPixels>) { this.at = new Map(notes.notes.filter(note => note.lines.length).map(note => [note.atMs, note.lines])); }
  /** Whether a picture of that moment is worth opening. */
  asks(atMs: number): boolean { return this.at.has(atMs); }
  add(atMs: number, pixels: GameLookPixels, viewportWidth: number): void {
    const scale = pixels.width / viewportWidth, here = new Map<string, { line: GameLookLine; at: number; seen: boolean }>();
    for (const line of this.at.get(atMs) ?? []) {
      const end = line.kind === 'cut' ? this.end(line) : 0; if (end === null) continue;
      const look = line.kind === 'cut' ? gameLookCut(pixels, line, end, scale) : gameLookSeam(pixels, line, scale), key = `${keyOf(line)}|${line.side ?? ''}`;
      if (look && (!here.has(key) || look.seen && !here.get(key)!.seen)) here.set(key, { line, ...look });
    }
    // Of several places of one painting on the screen one is enough.
    for (const [key, { line, at, seen }] of here) {
      const known = this.found.get(key) ?? { line, seen: 0, of: 0, at: 0, atMs: 0 }; known.of++;
      if (seen) { known.seen++; if (known.seen === 1 || central(at, viewportWidth) < central(known.at, viewportWidth)) Object.assign(known, { at, atMs }); }
      this.found.set(key, known);
    }
    this.at.delete(atMs);
  }
  private end(line: GameLookLine): number | null {
    const key = `${line.copy}|${line.side}`; if (!this.ends.has(key)) { const copy = this.copies.get(line.copy!); this.ends.set(key, copy ? gameLookCutSide(copy, line.side!) : null); }
    return this.ends.get(key)!;
  }
  report(): Pick<GameLookReport, 'seams' | 'cuts'> {
    // A line that is there most of the time. One that shows up once may be a branch that passed behind. The side of a
    // cut picture is known from the picture itself, so two looks at it are enough.
    const told = [...this.found.values()].filter(one => one.seen >= (one.line.kind === 'cut' ? 2 : 3) && one.seen >= one.of * 0.6).sort((a, b) => b.seen - a.seen), upTo = <T>(list: T[]) => list.slice(0, GAME_LOOK_LIMITS.each);
    const put = ({ line, at, atMs, seen, of }: typeof told[number]) => ({ name: line.name, at: Math.round(at), atMs, seen, of });
    return { seams: upTo(told.filter(one => one.line.kind === 'repeat').map(one => ({ ...put(one), axis: one.line.axis }))), cuts: upTo(told.filter(one => one.line.kind === 'cut').map(one => ({ ...put(one), side: one.line.side! }))) };
  }
}
/** The place told is the one nearest the middle of the window, where it is found again most easily. */
const central = (at: number, width: number): number => Math.abs(at - width / 2);
