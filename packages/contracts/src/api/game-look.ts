import { PRODUCT_CLI_NAME } from '../product.js';
import { GAME_LOOK_TEXT_LIMITS, checkedGameLookText, gameLookTextLine, parseGameLookInks, parseGameLookWords, type GameLookInk, type GameLookText, type GameLookWords } from './game-look-text.js';

/**
 * Looks at the pictures of a fast playtest for lines that a player sees at once and that no builder means.
 *
 * In the test round of 2026-12-30 a forest behind a runner repeated, and its two ends did not meet: a hard line stood
 * somewhere on the screen nearly all the time. The wave that chased the hero was a painting whose left side had simply
 * been cut off. The agent looked at pictures of both and called them "super clean". In the next round it was the same
 * wave again with a thin dark line beside it, and a pond whose second copy began straight across the title.
 *
 * The page or the game's process says where such a line could be (`game-look-page.ts`, the daemon's
 * `playtest-godot-look.ts`). Whether one is there is decided on the picture, because something may stand in front of it,
 * and most ends do meet. It only reports and never fails a check.
 */

/** Where a line could be, in window pixels. */
export interface GameLookLine {
  /** `repeat`: a painting begins again there. `cut`: a cut-out picture ends there, along one straight side. `wrap`: a picture fades out there and lets its other side show through. */
  kind: 'repeat' | 'cut' | 'wrap';
  name: string;
  /** `x` for a line that stands upright. */
  axis: 'x' | 'y';
  at: number;
  /** How long one round of the painting is, or how wide the picture. */
  tile: number;
  /** The pieces of the line that nothing hides. */
  open: [number, number][];
  /** The painting that ends where this one begins, when it is another one. */
  beside?: string;
  /** For a cut and a wrap: which copy shows the whole picture, which of its own sides it is, and where that picture lies: left, right, top, bottom, as painted. */
  copy?: number; side?: GameLookSide; place?: [number, number, number, number];
  /** For a wrap: how large the picture is, in its own pixels. */
  size?: [number, number];
}
export type GameLookSide = 'left' | 'right' | 'top' | 'bottom';
/** What the page said while one picture was taken. */
export interface GameLookNote { atMs: number; lines: GameLookLine[]; texts?: GameLookWords[] }
/** `copies` are small PNG files of the pictures that may have been cut off, by number. `inks` are the words, as painted. */
export interface GameLookNotes { notes: GameLookNote[]; copies: [number, string][]; inks?: GameLookInk[] }

/** Plain pixels, three or four bytes each. */
export interface GameLookPixels { width: number; height: number; channels: 3 | 4; data: Uint8Array | Uint8ClampedArray }

export interface GameLookSeam {
  name: string; axis: 'x' | 'y'; beside?: string;
  /** Where it was plainest, in window pixels, and when. */
  at: number; atMs: number;
  /** In how many pictures a line was there, of those in which nothing hid the place. */
  seen: number; of: number;
}
/** `x` is the middle of a lower side, whose `at` is a height. `others` end on the same line. */
export interface GameLookCut { name: string; side: 'left' | 'right' | 'bottom'; x?: number; others?: string[]; at: number; atMs: number; seen: number; of: number }
/** A picture whose other side shows as a thin line where it fades out, because it repeats. `size` is why. */
export interface GameLookWrap { name: string; side: GameLookSide; at: number; atMs: number; seen: number; of: number; size: [number, number] }
/** A picture the game loads and never uses. `file` and `line` say where it is loaded. */
export interface GameLookUnplaced { name: string; picture: string; file: string; line: number }
/** A burst that films nothing: every one of its pictures shows the same. */
export interface GameLookStill { burst: string; pictures: number; atMs: number }
export interface GameLookReport { seams: GameLookSeam[]; cuts: GameLookCut[]; wraps?: GameLookWrap[]; unplaced: GameLookUnplaced[]; still: GameLookStill[]; texts?: GameLookText[] }

/** What the page goes by. The mask is that of the watcher. */
export const GAME_LOOK_PAGE = { mask: 32, step: 8, copy: 256, lines: 24, border: 24, end: 12, tile: 0.2 } as const;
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

const isSide = (value: unknown): value is GameLookSide => value === 'left' || value === 'right' || value === 'top' || value === 'bottom';
const sized = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(end => Number.isInteger(end) && end >= 1 && end <= 16_384);

/** One answer of the page, read field by field. What is not a line is left out. */
export function parseGameLookNote(value: unknown, atMs: number): { note: GameLookNote; copies: [number, string][]; inks: GameLookInk[] } {
  const input = (value && typeof value === 'object' ? value : {}) as { lines?: unknown; copies?: unknown; texts?: unknown; inks?: unknown };
  const lines = (Array.isArray(input.lines) ? input.lines.slice(0, GAME_LOOK_PAGE.lines) : []).flatMap((item: Partial<GameLookLine> | null): GameLookLine[] => {
    if (!item || !named(item.name) || (item.axis !== 'x' && item.axis !== 'y') || !real(item.at) || !real(item.tile) || item.tile <= 0 || !Array.isArray(item.open)) return [];
    const open = item.open.slice(0, 200).filter((span): span is [number, number] => Array.isArray(span) && span.length === 2 && span.every(end => real(end)) && span[1] > span[0]);
    const line = { name: item.name, axis: item.axis, at: item.at, tile: item.tile, open };
    if (item.kind === 'repeat') return [{ kind: 'repeat', ...line, ...(named(item.beside) ? { beside: item.beside } : {}) }];
    const { copy, side, place, size } = item; if (!real(copy) || !Array.isArray(place) || place.length !== 4 || !place.every(end => real(end))) return [];
    if (item.kind === 'cut') return side === 'left' || side === 'right' || side === 'bottom' ? [{ kind: 'cut', ...line, copy, side, place: [...place] }] : [];
    return item.kind === 'wrap' && isSide(side) && sized(size) ? [{ kind: 'wrap', ...line, copy, side, place: [...place], size: [...size] }] : [];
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
  const seams = list<GameLookSeam>(input.seams, one => looks(one) && (one.axis === 'x' || one.axis === 'y') && (one.beside === undefined || named(one.beside)) ? { name: one.name, axis: one.axis, ...(one.beside ? { beside: one.beside } : {}), at: one.at, atMs: one.atMs, seen: one.seen, of: one.of } : null);
  const cuts = list<GameLookCut>(input.cuts, one => looks(one) && (one.side === 'left' || one.side === 'right' || one.side === 'bottom' && real(one.x)) && (one.others === undefined || Array.isArray(one.others) && one.others.length <= GAME_LOOK_LIMITS.each && one.others.every(named)) ? { name: one.name, side: one.side, ...(one.side === 'bottom' ? { x: one.x } : {}), ...(one.others?.length ? { others: [...one.others] } : {}), at: one.at, atMs: one.atMs, seen: one.seen, of: one.of } : null);
  // Older reports know no thin lines.
  const wraps = input.wraps === undefined ? [] : list<GameLookWrap>(input.wraps, one => looks(one) && isSide(one.side) && sized(one.size) ? { name: one.name, side: one.side, at: one.at, atMs: one.atMs, seen: one.seen, of: one.of, size: [one.size[0], one.size[1]] } : null);
  const unplaced = list<GameLookUnplaced>(input.unplaced, one => named(one.name) && inProject(one.picture) && inProject(one.file) && whole(one.line) ? { name: one.name, picture: one.picture, file: one.file, line: one.line } : null);
  const still = list<GameLookStill>(input.still, one => typeof one.burst === 'string' && /^[\w-]{1,64}$/.test(one.burst) && whole(one.pictures, 100) && whole(one.atMs) ? { burst: one.burst, pictures: one.pictures, atMs: one.atMs } : null);
  // Reports from before 2026-12-30 say nothing about words.
  const texts = input.texts === undefined ? [] : list<GameLookText>(input.texts, checkedGameLookText, GAME_LOOK_TEXT_LIMITS.texts);
  return seams && cuts && wraps && unplaced && still && texts ? { seams, cuts, ...(wraps.length ? { wraps } : {}), unplaced, still, ...(texts.length ? { texts } : {}) } : null;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
/** One plain sentence for each finding: which picture, where on the screen, and what a player sees there. */
export function gameLookLines(look: GameLookReport): string[] {
  return [
    ...(look.texts ?? []).map(gameLookTextLine),
    ...look.seams.map(({ name, axis, beside, at, atMs, seen, of }) => `${name} ${beside ? `begins where ${beside} ends, and the two do not meet` : 'repeats and its ends do not meet'}: a hard line ${axis === 'x' ? 'from top to bottom' : 'from side to side'} at ${axis} ${at} (${seconds(atMs)}), in ${seen} of ${of} looks. ${axis === 'x' ? `In a side-view place \`${PRODUCT_CLI_NAME} game map\` joins paintings into a loop without a cut ("back").` : 'What helps: paint it on until it fills the window, or let the upper one fade out at that side.'}`),
    ...look.cuts.map(({ name, side, x, others, at, atMs, seen, of }) => side === 'bottom' ? `${name} ends in a straight cut that a player sees: its lower side, at x ${x}, y ${at} (${seconds(atMs)}), in ${seen} of ${of} looks. It is painted only down to there, and what lies behind it goes on below the line. What helps: draw it behind the thing that should hide the cut, let the line lie on an edge of that thing, or paint it on.${others ? ` The same goes for ${others.join(', ')}.` : ''}` : `${name} ends in a straight cut inside the screen: its ${side} side, at x ${at} (${seconds(atMs)}), in ${seen} of ${of} looks. A player sees where the painting stops. What helps: paint it on until it leaves the window, let that side fade out, or hide it behind something.`),
    ...(look.wraps ?? []).map(({ name, side, at, atMs, seen, of, size: [wide, high] }) => { const upright = side === 'left' || side === 'right'; return `${name} shows a thin line at its ${side} side, at ${upright ? 'x' : 'y'} ${at} (${seconds(atMs)}), in ${seen} of ${of} looks. It fades out there, but a picture of ${wide}x${high} repeats in the browser because both numbers are powers of two, so its other side shows through. One pixel more, ${upright ? `${wide + 1}x${high}` : `${wide}x${high + 1}`}, and the line is gone.`; }),
    ...(look.unplaced.length ? [`Loaded and never shown, because nothing else in the game names ${look.unplaced.length > 1 ? 'them' : 'it'}: ${look.unplaced.map(({ picture, file, line }) => `${picture} (${file}:${line})`).join(', ')}. What does a player see in ${look.unplaced.length > 1 ? 'their' : 'its'} place?`] : []),
    ...look.still.map(({ burst, pictures, atMs }) => `Nothing changes in the ${pictures} pictures of the burst ${burst} (${seconds(atMs)}). Was the game paused, or in a menu? They show no such moment.`),
  ];
}
const keyOf = (line: GameLookLine): string => [line.kind, line.name, line.axis].join('|');
const length = (open: readonly [number, number][]): number => open.reduce((sum, [from, to]) => sum + to - from, 0);

const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
/** The value that this share of all values stays under. */
const most = (values: readonly number[], share: number): number => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) * share)] ?? 0;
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
 *
 * Glittering water is full of lines itself. There the end counts when everything changes at once along it, by far more
 * than anywhere near.
 */
export function gameLookSeam(pixels: GameLookPixels, line: GameLookLine, scale = 1): { at: number; seen: boolean } | null {
  const { across, along, rows, index } = alongLine(pixels, line, scale), at = line.at * scale;
  if (rows.length < along * 0.12 || at < 12 || at > across - 12) return null;
  const from = Math.max(2, Math.round(at) - 60), to = Math.min(across - 3, Math.round(at) + 60), columns = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const near = columns.filter(x => Math.abs(x - at) <= 2.5), far = columns.filter(x => Math.abs(x - at) >= 6); if (far.length < 40) return null;
  const sums = new Map(columns.map(x => [x, { sum: 0, rows: 0, whole: 0, steep: 0 }]));
  for (const row of rows) {
    // One very bright thing in a few rows does not make a line, so a step counts up to 30.
    const jumps = columns.map(x => apart(pixels, index(x + 1, row), index(x - 2, row))), steps = jumps.map(jump => Math.min(30, jump)), usual = middle(steps.filter((_, i) => Math.abs(columns[i]! - at) >= 6)), clear = Math.max(6, usual * 2.5);
    steps.forEach((step, i) => { const column = sums.get(columns[i]!)!; column.sum += step; column.whole += jumps[i]!; if (step >= clear) column.rows++; if (step >= 30) column.steep++; });
  }
  const step = (x: number) => sums.get(x)!.sum / rows.length, share = (x: number) => sums.get(x)!.rows / rows.length;
  const line0 = near.reduce((best, x) => step(x) > step(best) ? x : best), peak = step(line0);
  const seen = peak >= 7 && peak >= 1.45 * middle(far.map(step)) && far.filter(x => step(x) < peak).length >= far.length * 0.93 && share(line0) >= 0.3 && share(line0) >= 1.8 * middle(far.map(share));
  if (seen) return { at: line0 / scale, seen };
  const jump = (x: number) => sums.get(x)!.whole / rows.length, end = near.reduce((best, x) => jump(x) > jump(best) ? x : best);
  return jump(end) >= 60 && sums.get(end)!.steep >= rows.length * 0.75 && jump(end) >= 1.3 * most(far.map(jump), 0.95) ? { at: end / scale, seen: true } : { at: line0 / scale, seen };
}

/**
 * Whether a cut-out picture was cut off at that side: its painted part ends in one straight line there, the painting
 * goes on right up to it, and the other side is as ragged as a painted thing is. A panel is straight on both sides, and
 * a pole or a frame has one colour along its side. Returns where the side lies, as a share of the picture's width, or of
 * its height for the lower one.
 */
export function gameLookCutSide(copy: GameLookPixels, side: 'left' | 'right' | 'bottom'): number | null {
  if (side === 'bottom') return copy.channels === 4 ? gameLookCutSide(turned(copy), 'right') : null;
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
export function gameLookCut(pixels: GameLookPixels, line: GameLookLine, end: number, scale = 1): { at: number; seen: boolean; plain: boolean } | null {
  if (!line.place || !line.side) return null;
  const at = (line.place[0] + (line.place[1] - line.place[0]) * end) * scale, { across, along, rows, index } = alongLine(pixels, line, scale);
  if (rows.length < along * 0.12 || at < 12 || at > across - 12) return null;
  const share = (x: number) => rows.filter(row => apart(pixels, index(x + 2, row), index(x - 3, row)) >= 12).length / rows.length;
  // The picture may be moved by a shake of the camera after the page has said where it is.
  const from = Math.max(3, Math.round(at) - 6), best = Array.from({ length: Math.min(across - 3, from + 13) - from }, (_, i) => from + i).reduce((a, b) => share(b) > share(a) ? b : a);
  // Close to the end of the window only a few columns are left to compare with.
  const outside = line.side === 'left' !== line.place[0] > line.place[1] ? -1 : 1, room = Math.min(24, outside > 0 ? across - 3 - best : best - 3), calm = middle([0.5, 0.67, 0.83, 1].map(share => best + outside * Math.max(6, Math.round(room * share))).map(share));
  return { at: best / scale, seen: share(best) >= 0.45 && share(best) >= calm + 0.25, plain: share(best) >= 0.85 && calm <= 0.3 };
}

/** The picture with its rows as columns, so that its lower side is the right one. */
function turned(copy: GameLookPixels): GameLookPixels {
  const { width, height, channels } = copy, data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) data[(x * height + y) * channels + c] = copy.data[(y * width + x) * channels + c]!;
  return { width: height, height: width, channels, data };
}

/**
 * Whether a figure that is painted only down to a straight line shows that line. Most things rightly end below: they
 * stand on a floor, hang on a wall or go down behind a box. So the picture has to show three things more than for an
 * upright side: the figure itself right above the line, because a box the game draws itself may hide it and nothing
 * tells of that; a clear change along nearly all of it; and no line that goes on beside the figure at that height, as the
 * edge of a floor or a table does. Other figures of a row are cut at the same height, so where they are says nothing.
 * A small portrait on a plain box is as usual as a stamp on a letter, so a small one counts only across something painted.
 */
export function gameLookFoot(pixels: GameLookPixels, copy: GameLookPixels, line: GameLookLine, end: number, scale = 1, others: readonly GameLookLine[] = []): { at: number; seen: boolean; plain: boolean } | null {
  if (!line.place) return null;
  const [left, right, top, bottom] = line.place, { across, along, rows: columns, index } = alongLine(pixels, line, scale), wide = Math.abs(right - left), at = Math.round((top + (bottom - top) * end) * scale);
  if (columns.length < Math.max(20, wide * scale * 0.25) || at < 24 || at > across - 8) return null;
  const jump = (y: number, x: number) => apart(pixels, index(y + 2, x), index(y - 3, x)), share = (y: number, of = columns) => of.filter(x => jump(y, x) >= 12).length / of.length;
  const best = [0, 1, -1, 2, -2, 3, -3].map(by => at + by).filter(y => y < across - 2).reduce((a, b) => share(b) > share(a) ? b : a), much = share(best);
  const itself = Math.max(...[4, 6, 8].map(by => {
    let same = 0, all = 0; const v = Math.floor(((best - by + 0.5) / scale - top) / (bottom - top) * copy.height); if (v < 0 || v >= copy.height) return 0;
    for (const x of columns) { const u = Math.floor(((x + 0.5) / scale - left) / (right - left) * copy.width), i = (v * copy.width + u) * 4; if (u < 0 || u >= copy.width || copy.data[i + 3]! < 200) continue; all++; const here = index(best - by, x); if ([0, 1, 2].every(c => Math.abs(copy.data[i + c]! - pixels.data[here + c]!) <= 40)) same++; }
    return all < columns.length * 0.5 ? 0 : same / all;
  }));
  const reach = Math.max(12, Math.min(40, wide / 4)), goesOn = [[Math.min(left, right) - reach, Math.min(left, right) - 4], [Math.max(left, right) + 4, Math.max(left, right) + reach]].some(([from, to]) => {
    const beside: number[] = []; for (let x = Math.max(0, Math.round(from! * scale)); x < Math.min(along, to! * scale); x++) if (!others.some(({ place }) => place && x >= Math.min(place[0], place[1]) * scale && x < Math.max(place[0], place[1]) * scale)) beside.push(x);
    if (beside.length < 8) return false;
    const step = (y: number) => mean(beside.map(x => jump(y, x))), near = [-2, -1, 0, 1, 2].map(by => best + by).filter(y => y < across - 2), usual: number[] = []; for (let by = -20; by <= 20; by++) if (Math.abs(by) >= 6 && best + by >= 3 && best + by < across - 2) usual.push(step(best + by));
    return Math.max(...near.map(y => share(y, beside))) >= 0.6 && Math.max(...near.map(step)) >= 2.5 * Math.max(4, middle(usual));
  });
  const stamp = () => { const below = columns.map(x => index(Math.min(across - 1, best + 4), x)), usual = [0, 1, 2].map(c => middle(below.map(i => pixels.data[i + c]!))); return Math.abs(bottom - top) * scale < across * 0.15 && below.filter(i => usual.every((value, c) => Math.abs(pixels.data[i + c]! - value) <= 12)).length >= below.length * 0.9; };
  return { at: best / scale, seen: much >= 0.85 && itself >= 0.85 && !goesOn && !stamp(), plain: much >= 0.9 && itself >= 0.9 };
}

/**
 * Where along that side a picture has faded out while its other side is painted, as shares of the side. A picture that
 * repeats shows a thin line of the other side there. Null when there is no such place to speak of.
 */
export function gameLookWrapSide(copy: GameLookPixels, side: GameLookSide): [number, number][] | null {
  if (copy.channels !== 4 || copy.width < 8 || copy.height < 8) return null;
  const { width, height, data } = copy, upright = side === 'left' || side === 'right', long = upright ? height : width, last = (upright ? width : height) - 1, near = side === 'left' || side === 'top' ? 0 : last;
  const alpha = (across: number, along: number) => data[(upright ? along * width + across : across * width + along) * 4 + 3]!, found: [number, number][] = [];
  for (let along = 0; along < long; along++) if (alpha(near, along) <= 40 && alpha(last - near, along) >= 128) { const before = found.at(-1); if (before && before[1] === along / long) before[1] = (along + 1) / long; else found.push([along / long, (along + 1) / long]); }
  return length(found) >= 0.25 ? found : null;
}

/** Whether the picture shows that thin line: darker or lighter than what lies on both sides of it, and nothing like it near. */
export function gameLookWrap(pixels: GameLookPixels, line: GameLookLine, spans: readonly [number, number][], scale = 1): { at: number; seen: boolean } | null {
  if (!line.place || !line.size) return null;
  const [left, right, top, bottom] = line.place, upright = line.axis === 'x', [first, last, from, to] = upright ? [left, right, top, bottom] : [top, bottom, left, right];
  const { across, along, rows: all, index } = alongLine(pixels, line, scale), rows = all.filter(row => { const share = ((row + 0.5) / scale - from) / (to - from); return spans.some(([a, b]) => share >= a && share < b); });
  const [end, other] = line.side === 'left' || line.side === 'top' ? [first, last] : [last, first], into = other > end ? 1 : -1, at = Math.round(end * scale - (into > 0 ? 0 : 1));
  // It is half a pixel of the picture wide, and as wide as that is drawn.
  const wide = Math.max(1, Math.ceil(Math.abs(last - first) / line.size[upright ? 0 : 1] * scale / 2)), reach = wide + 2, away = reach * 2 + 22; if (rows.length < along * 0.12 || at < away || at > across - away) return null;
  const thin = (x: number): number => {
    let darker = 0, lighter = 0;
    for (const row of rows) {
      const here = index(x, row), a = index(x - reach, row), b = index(x + reach, row); let dark = 0, light = 0;
      for (let c = 0; c < 3; c++) { const value = pixels.data[here + c]!, one = pixels.data[a + c]!, two = pixels.data[b + c]!; dark = Math.max(dark, Math.min(one, two) - value); light = Math.max(light, value - Math.max(one, two)); }
      if (dark >= 8) darker++; if (light >= 8) lighter++;
    }
    return Math.max(darker, lighter) / rows.length;
  };
  const best = Array.from({ length: wide + 4 }, (_, i) => at + into * (i - 2)).reduce((a, b) => thin(b) > thin(a) ? b : a), calm = middle([4, 8, 12, 16].flatMap(by => [best - reach * 2 - by, best + reach * 2 + by]).map(thin));
  return { at: best / scale, seen: thin(best) >= 0.6 && calm <= 0.3 };
}

/** What was seen of one place over all pictures, and where it showed best. */
interface Found { line: GameLookLine; seen: number; of: number; at: number; atMs: number; plain: boolean }
/** Goes through the pictures one at a time, so a host never holds them all, and says at the end what most of them show. */
export class GameLookJudge {
  private readonly at: Map<number, GameLookLine[]>;
  private readonly found = new Map<string, Found>();
  private readonly ends = new Map<string, number | null>();
  private readonly spans = new Map<string, [number, number][] | null>();
  constructor(notes: GameLookNotes, private readonly copies: ReadonlyMap<number, GameLookPixels>) { this.at = new Map(notes.notes.filter(note => note.lines.length).map(note => [note.atMs, note.lines])); }
  /** Whether a picture of that moment is worth opening. */
  asks(atMs: number): boolean { return this.at.has(atMs); }
  add(atMs: number, pixels: GameLookPixels, viewportWidth: number): void {
    const scale = pixels.width / viewportWidth, here = new Map<string, { line: GameLookLine; at: number; seen: boolean; plain?: boolean }>();
    for (const line of this.at.get(atMs) ?? []) {
      const look = this.look(pixels, line, scale, atMs), key = `${keyOf(line)}|${line.side ?? line.beside ?? ''}`;
      if (look && (!here.has(key) || look.seen && !here.get(key)!.seen)) here.set(key, { line, ...look });
    }
    // Of several places of one painting on the screen one is enough.
    for (const [key, { line, at, seen, plain = false }] of here) {
      const known = this.found.get(key) ?? { line, seen: 0, of: 0, at: 0, atMs: 0, plain: false }; known.of++;
      if (seen) { known.seen++; known.plain ||= plain; if (known.seen === 1 || central(at, viewportWidth) < central(known.at, viewportWidth)) Object.assign(known, { line, at, atMs }); }
      this.found.set(key, known);
    }
    this.at.delete(atMs);
  }
  private look(pixels: GameLookPixels, line: GameLookLine, scale: number, atMs: number): { at: number; seen: boolean; plain?: boolean } | null {
    if (line.kind === 'repeat') return gameLookSeam(pixels, line, scale);
    // The shape of a side is worked out once for each picture.
    const key = `${line.copy}|${line.side}`, once = <T>(known: Map<string, T | null>, work: (copy: GameLookPixels) => T | null): T | null => { if (!known.has(key)) { const copy = this.copies.get(line.copy!); known.set(key, copy ? work(copy) : null); } return known.get(key)!; };
    if (line.kind === 'wrap') { const spans = once(this.spans, copy => gameLookWrapSide(copy, line.side!)); return spans && gameLookWrap(pixels, line, spans, scale); }
    const end = once(this.ends, copy => gameLookCutSide(copy, line.side as GameLookCut['side'])); if (end === null) return null;
    return line.side === 'bottom' ? gameLookFoot(pixels, this.copies.get(line.copy!)!, line, end, scale, this.at.get(atMs)!.filter(other => other !== line && other.side === 'bottom')) : gameLookCut(pixels, line, end, scale);
  }
  report(): Pick<GameLookReport, 'seams' | 'cuts' | 'wraps'> {
    // A line that is there most of the time. One that shows up once may be a branch that passed behind. The side of a
    // cut picture is known from the picture itself, so two looks at it are enough, or one that leaves no doubt: a wave
    // that catches the hero is near for a second. A thin line has a cause that is known, and shows only at some places.
    const enough = ({ line: { kind }, seen, of, plain }: Found) => kind === 'wrap' ? seen >= 1 && seen * 3 >= of : seen >= (kind === 'repeat' ? 3 : plain ? 1 : 2) && seen >= of * 0.6;
    // Each neighbour is a join of its own: a painting may meet itself and not the next one. Those that fail are one thing to repair.
    const joins = new Map<string, Found>(), others = [...this.found.values()].filter(one => one.line.kind !== 'repeat');
    for (const one of this.found.values()) if (one.line.kind === 'repeat' && one.seen >= one.of * 0.6) { const known = joins.get(keyOf(one.line)); joins.set(keyOf(one.line), known ? { ...(known.seen >= one.seen ? known : one), seen: known.seen + one.seen, of: known.of + one.of } : one); }
    const told = [...joins.values(), ...others].filter(enough).sort((a, b) => b.seen - a.seen), upTo = <T>(list: T[]) => list.slice(0, GAME_LOOK_LIMITS.each);
    const put = ({ line, at, atMs, seen, of }: typeof told[number]) => ({ name: line.name, at: Math.round(at), atMs, seen, of });
    const of = (kind: GameLookLine['kind']) => told.filter(one => one.line.kind === kind), wraps = of('wrap').map(one => ({ ...put(one), side: one.line.side!, size: one.line.size! }));
    const cuts: GameLookCut[] = [];
    for (const one of of('cut')) {
      const cut: GameLookCut = { ...put(one), side: one.line.side as GameLookCut['side'] }; if (cut.side !== 'bottom') { cuts.push(cut); continue; }
      // Portraits in a row are cut on one line, and that is one thing to repair.
      const row = cuts.find(other => other.side === 'bottom' && other.atMs === cut.atMs && Math.abs(other.at - cut.at) <= 3); if (!row) cuts.push({ ...cut, x: Math.round((one.line.place![0] + one.line.place![1]) / 2) }); else if ((row.others ??= []).length < GAME_LOOK_LIMITS.each) row.others.push(cut.name);
    }
    return { seams: upTo(of('repeat').map(one => ({ ...put(one), axis: one.line.axis, ...(one.line.beside ? { beside: one.line.beside } : {}) }))), cuts: upTo(cuts), ...(wraps.length ? { wraps: upTo(wraps) } : {}) };
  }
}
/** The place told is the one nearest the middle of the window, where it is found again most easily. */
const central = (at: number, width: number): number => Math.abs(at - width / 2);
