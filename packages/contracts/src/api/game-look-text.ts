import type { GameLookNotes, GameLookPixels } from './game-look.js';
import { GAME_LOOK_PLATE_OTHERS, PlatePicture, checkedGameLookPlate, checkedGameLookSqueeze, gameLookPlateHelp, isPlateLine, parseGameLookPlate, plateFault, plateSqueeze, type GameLookPlate, type GameLookPlateFault, type GameLookSqueeze } from './game-look-plate.js';

/**
 * Finds words that a player cannot read cleanly in the pictures of a fast playtest.
 *
 * In the test rounds of 2026-12-30 a judge found such words in 13 of 23 finished games, and no agent had seen them:
 * card text cut off by the lower edge of the screen, two numbers printed over each other, the frame of a card through
 * a line of text, a wish that ran out of its scroll.
 *
 * The page or the game's process says which words stand where (`game-look-text-page.ts`, the daemon's
 * `playtest-godot-look.ts`). The picture decides. A false alarm sends an agent to repair what was fine, so whatever is
 * in doubt is left out: words that move or fade, that a frame cuts off on purpose, or that something solid covers. It
 * only reports and never fails a check.
 */

/** What the page goes by. Words of a weaker colour than `alpha` are on their way in or out. */
export const GAME_LOOK_TEXT_PAGE = { texts: 80, inks: 400, alpha: 0.85, wide: 2400, letters: 300, rows: 30 } as const;
export const GAME_LOOK_TEXT_LIMITS = {
  /** Words that stand where they stood are looked at in so many pictures, and a round has so many pictures looked at: one costs about 10 ms. */
  looks: 3, pictures: 24,
  words: 80, told: 24, texts: 5,
} as const;

/** The pixels of one text at the size of the window, one bit each, a row after the other. */
export interface GameLookInk {
  id: number; wide: number; high: number;
  /** The colour of its letters as a player sees them. */
  colour: [number, number, number];
  letters: string;
  /** All it paints, with the rims and shadows of its letters. */
  own: string;
}
/** A text on the screen, for how long it has stood there, whether the view it is in never moves, and whether nothing solid lies on top of it. */
export type GameLookWords = { words: string; stood: number; fixed: boolean; open: boolean; plate?: GameLookPlate } & (
  /** Phaser: its ink, and where that begins. */
  | { ink: number; at: [number, number] }
  /** Godot: left, top, right and bottom of each row of letters, their colour, and how thick the rim around them is. */
  | { rows: [number, number, number, number][]; colour: [number, number, number]; rim: number });

export interface GameLookText {
  /**
   * `edge`: the side of the screen cuts it off. `over`: `other` is printed on top of it. `line`: a line of the picture
   * runs through it. `lost`: a part of it lies on something of its own colour. `plate`: it lies on the painted frame of
   * its plate (`game-look-plate.ts`). `squeezed`: the frame of that plate is drawn smaller than its corners.
   */
  kind: 'edge' | 'over' | 'line' | 'lost' | 'plate' | 'squeezed';
  words: string; other?: string; side?: 'left' | 'right' | 'upper' | 'lower';
  /** `x` for a line that stands upright. */
  axis?: 'x' | 'y';
  /** Where it was seen first, in window pixels, and when. */
  at: [number, number]; atMs: number;
  /** In how many pictures, of those that showed the words. */
  seen: number; of: number;
  /** How many other texts the same line runs through, or the same side of the screen cuts off. For a plate, those that `plate` does not name. */
  more?: number;
  plate?: GameLookPlateFault;
  squeeze?: GameLookSqueeze;
}

const whole = (value: unknown, least: number, most: number): value is number => Number.isInteger(value) && (value as number) >= least && (value as number) <= most;
const wholes = (value: unknown, many: number, least: number, most: number): value is number[] => Array.isArray(value) && value.length === many && value.every(part => whole(part, least, most));
const said = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= GAME_LOOK_TEXT_LIMITS.words && !/[\u0000-\u001f\u007f]/.test(value);

/** What a page says about its words, read field by field. */
export function parseGameLookWords(value: unknown): GameLookWords[] {
  return (Array.isArray(value) ? value.slice(0, GAME_LOOK_TEXT_PAGE.texts) : []).flatMap((item: { [key in 'words' | 'stood' | 'fixed' | 'open' | 'ink' | 'at' | 'rows' | 'colour' | 'rim' | 'plate']?: unknown } | null): GameLookWords[] => {
    if (!item || !said(item.words) || !whole(item.stood, 0, 9999)) return [];
    const plate = parseGameLookPlate(item.plate), text = { words: item.words, stood: item.stood, fixed: item.fixed === true, open: item.open === true, ...(plate ? { plate } : {}) };
    if (whole(item.ink, 1, 1e6) && wholes(item.at, 2, -20_000, 20_000)) return [{ ...text, ink: item.ink, at: [item.at[0]!, item.at[1]!] }];
    const rows = (Array.isArray(item.rows) ? item.rows.slice(0, GAME_LOOK_TEXT_PAGE.rows) : []).flatMap((row: unknown): [number, number, number, number][] => wholes(row, 4, -20_000, 20_000) && row[2]! > row[0]! && row[3]! > row[1]! ? [[row[0]!, row[1]!, row[2]!, row[3]!]] : []);
    return rows.length && wholes(item.colour, 3, 0, 255) && whole(item.rim, 0, 40) ? [{ ...text, rows, colour: [item.colour[0]!, item.colour[1]!, item.colour[2]!], rim: item.rim }] : [];
  });
}
export function parseGameLookInks(value: unknown): GameLookInk[] {
  return (Array.isArray(value) ? value.slice(0, GAME_LOOK_TEXT_PAGE.inks) : []).flatMap((item: unknown): GameLookInk[] => {
    if (!Array.isArray(item) || item.length !== 6) return [];
    const [id, wide, high, colour, letters, own] = item as unknown[], chars = Math.ceil(Math.ceil((wide as number) * (high as number) / 8) / 3) * 4;
    const bits = (text: unknown): text is string => typeof text === 'string' && text.length === chars && /^[A-Za-z0-9+/]*={0,2}$/.test(text);
    return whole(id, 1, 1e6) && whole(wide, 1, GAME_LOOK_TEXT_PAGE.wide) && whole(high, 1, GAME_LOOK_TEXT_PAGE.wide) && wholes(colour, 3, 0, 255) && bits(letters) && bits(own)
      ? [{ id, wide, high, colour: [colour[0]!, colour[1]!, colour[2]!], letters, own }] : [];
  });
}
/** One finding of a report on disk, or null when it is none. */
export function checkedGameLookText(one: GameLookText): GameLookText | null {
  const { kind, words, other, side, axis, at, atMs, seen, of, more, plate, squeeze } = one;
  if (!said(words) || !wholes(at, 2, -20_000, 20_000) || !whole(atMs, 0, 1e7) || !whole(of, 1, 1000) || !whole(seen, 1, of) || (more !== undefined && !whole(more, 1, 1000))) return null;
  const found = { words, at: [at[0]!, at[1]!] as [number, number], atMs, seen, of, ...(more ? { more } : {}) };
  if (kind === 'lost') return { kind, ...found };
  if (kind === 'plate') { const its = checkedGameLookPlate(plate); return its && { kind, ...found, plate: its }; }
  if (kind === 'squeezed') { const its = checkedGameLookSqueeze(squeeze); return its && { kind, ...found, squeeze: its }; }
  if (kind === 'edge') return side === 'left' || side === 'right' || side === 'upper' || side === 'lower' ? { kind, side, ...found } : null;
  if (kind === 'line') return axis === 'x' || axis === 'y' ? { kind, axis, ...found } : null;
  return kind === 'over' && said(other) ? { kind, other, ...found } : null;
}

const quoted = (words: string): string => `"${words.length > GAME_LOOK_TEXT_LIMITS.told ? `${words.slice(0, GAME_LOOK_TEXT_LIMITS.told - 1).trimEnd()}…` : words}"`;
/** One plain sentence: which words, what a player sees, where and when. */
export function gameLookTextLine({ kind, words, other, side, axis, at, atMs, seen, of, more, plate, squeeze }: GameLookText): string {
  const place = `at x ${at[0]}, y ${at[1]}`, when = `(${(atMs / 1000).toFixed(1)} s, in ${seen} of ${of} looks)`, too = more ? ` The same happens to ${more} more text${more > 1 ? 's' : ''}.` : '';
  if (kind === 'plate') return `${quoted(words)} lies on the frame of its plate${plate!.name ? ` (${plate!.name})` : ''} ${place} ${when}: ${gameLookPlateHelp(plate!, more ?? 0, quoted)}`;
  if (kind === 'squeezed') { const { name, axis, painted, drawn } = squeeze!; return `The frame of the plate under ${quoted(words)}${name ? ` (${name})` : ''} is painted for a plate ${painted} px ${axis === 'y' ? 'high' : 'wide'} and squeezed to ${drawn} ${place} ${when}: its corners run into each other, so its ends get pointed and its rim fat. Show the whole picture smaller instead (PaintedFrame.around and plate() do it).`; }
  if (kind === 'edge') return `${quoted(words)} is cut by the ${side} edge of the screen ${when}.${too}`;
  if (kind === 'over') return `${quoted(other!)} is printed over ${quoted(words)} ${place} ${when}. A player cannot read both.`;
  if (kind === 'line') return `A line of the picture runs into the letters of ${quoted(words)} ${axis === 'x' ? 'from top to bottom' : 'from side to side'}, ${place} ${when}. Move the words off the frame, or make room for them.${too}`;
  return `${quoted(words)} runs onto something of nearly its own colour ${place}, so a part of it cannot be read ${when}. Does it run out of its panel?`;
}

type Box = readonly [left: number, top: number, right: number, bottom: number];
/** One text as it lies in the window. A cell is 2 for a letter, 1 for its rim or shadow. */
interface Lying {
  words: string; x: number; y: number; wide: number; high: number; cells: Uint8Array; colour: readonly number[]; stood: number; fixed: boolean; open: boolean;
  /** Where its letters begin and end. */
  box: Box;
  /** Godot only: where its rows of letters stand, in the window or outside of it, and how thick the rim around them is. */
  rows?: readonly Box[]; rim?: number;
  plate?: GameLookPlate;
}
type Found = Pick<GameLookText, 'kind' | 'side' | 'axis' | 'plate' | 'squeeze'> & { text: Lying; other?: Lying; at: readonly [number, number] };

/** Milliseconds after which a text is not on its way any more. */
const STOOD = 150;
const middle = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** A picture, read in window pixels. */
class Page {
  readonly wide: number; readonly high: number;
  constructor(readonly pixels: GameLookPixels, private readonly scale: number) { this.wide = Math.round(pixels.width / scale); this.high = Math.round(pixels.height / scale); }
  at(x: number, y: number): number { const { width, height, channels } = this.pixels; return (Math.min(height - 1, Math.floor((y + 0.5) * this.scale)) * width + Math.min(width - 1, Math.floor((x + 0.5) * this.scale))) * channels; }
  colour(x: number, y: number): readonly number[] { const i = this.at(x, y), { data } = this.pixels; return [data[i]!, data[i + 1]!, data[i + 2]!]; }
  /** How far a pixel is from a colour, in the part that differs most. */
  off(x: number, y: number, colour: readonly number[]): number { const i = this.at(x, y), { data } = this.pixels; return Math.max(Math.abs(data[i]! - colour[0]!), Math.abs(data[i + 1]! - colour[1]!), Math.abs(data[i + 2]! - colour[2]!)); }
}

const cellsOf = (ink: GameLookInk): Uint8Array => {
  const cells = new Uint8Array(ink.wide * ink.high), letters = atob(ink.letters), own = atob(ink.own);
  for (let i = 0; i < cells.length; i++) { const bit = 128 >> (i & 7); cells[i] = letters.charCodeAt(i >> 3) & bit ? 2 : own.charCodeAt(i >> 3) & bit ? 1 : 0; }
  return cells;
};
/** Where the letters of the cells begin and end, seen from their corner, or null when there are none. */
const lettersIn = (cells: Uint8Array, wide: number): Box | null => {
  let left = Infinity, top = Infinity, right = -1, bottom = -1;
  for (let i = 0; i < cells.length; i++) if (cells[i] === 2) { const u = i % wide, v = (i - u) / wide; if (u < left) left = u; if (u > right) right = u; if (v < top) top = v; bottom = v; }
  return right < 0 ? null : [left, top, right + 1, bottom + 1];
};
const lying = (words: GameLookWords, [x, y]: readonly [number, number], wide: number, high: number, cells: Uint8Array, colour: readonly number[], label?: Pick<Lying, 'rows' | 'rim'>): Lying | null => {
  const box = lettersIn(cells, wide); if (!box) return null;
  return { words: words.words, stood: words.stood, fixed: words.fixed, open: words.open, x, y, wide, high, cells, colour, box: [x + box[0], y + box[1], x + box[2], y + box[3]], ...(words.plate ? { plate: words.plate } : {}), ...label };
};
/** A label of Godot paints on no canvas of its own: what has its colour where its letters stand is taken for their ink. */
const lyingLabel = (words: Extract<GameLookWords, { rows: unknown }>, page: Page): Lying | null => {
  const { rows, colour, rim } = words, grow = Math.min(12, rim + 1), x = Math.max(0, Math.min(...rows.map(row => row[0])) - grow), y = Math.max(0, Math.min(...rows.map(row => row[1])) - grow);
  const wide = Math.min(page.wide, Math.max(...rows.map(row => row[2])) + grow) - x, high = Math.min(page.high, Math.max(...rows.map(row => row[3])) + grow) - y; if (wide < 4 || high < 4) return null;
  const cells = new Uint8Array(wide * high);
  for (const [left, top, right, bottom] of rows) for (let v = Math.max(y, top); v < Math.min(y + high, bottom); v++) for (let u = Math.max(x, left); u < Math.min(x + wide, right); u++) if (page.off(u, v, colour) <= 60) cells[(v - y) * wide + u - x] = 2;
  for (let i = 0; i < cells.length; i++) if (cells[i] === 2) { const u = i % wide, v = (i - u) / wide; for (let b = Math.max(0, v - grow); b <= Math.min(high - 1, v + grow); b++) for (let a = Math.max(0, u - grow); a <= Math.min(wide - 1, u + grow); a++) if (!cells[b * wide + a]) cells[b * wide + a] = 1; }
  return lying(words, [x, y], wide, high, cells, colour, { rows, rim });
};
const cell = (text: Lying, x: number, y: number): number => x < text.x || y < text.y || x >= text.x + text.wide || y >= text.y + text.high ? 0 : text.cells[(y - text.y) * text.wide + x - text.x]!;
/** The rows of letters of a text. Marks smaller than seven pixels are none. */
const linesOf = (text: Lying): { top: number; bottom: number; left: number; right: number }[] => {
  const rows: { top: number; bottom: number; left: number; right: number }[] = []; let gap = 0;
  for (let v = 0; v < text.high; v++) {
    let left = -1, right = -1; for (let u = 0; u < text.wide; u++) if (text.cells[v * text.wide + u] === 2) { if (left < 0) left = u; right = u; }
    if (left < 0) { gap++; continue; }
    const last = rows.at(-1), y = text.y + v;
    // The dot of an i and the strokes of 三 belong to their line.
    if (last && gap <= Math.max(2, (last.bottom - last.top) * 0.12)) { last.bottom = y + 1; last.left = Math.min(last.left, text.x + left); last.right = Math.max(last.right, text.x + right + 1); }
    else rows.push({ top: y, bottom: y + 1, left: text.x + left, right: text.x + right + 1 });
    gap = 0;
  }
  return rows.filter(row => row.bottom - row.top >= 7);
};
/** How much of a piece of the window has the colour of a text, without the place `not`. */
const thick = (text: Lying, page: Page, [left, top, right, bottom]: Box, not?: Box): number => {
  let all = 0, ink = 0;
  for (let y = Math.max(0, Math.round(top)); y < Math.min(page.high, bottom); y++) for (let x = Math.max(0, Math.round(left)); x < Math.min(page.wide, right); x++) {
    if (not && x >= not[0] && x < not[2] && y >= not[1] && y < not[3]) continue;
    all++; if (page.off(x, y, text.colour) <= 60) ink++;
  }
  return all < 12 ? 0 : ink / all;
};
/** The part of its letters that the picture shows in their colour, without those that lie under `above`. None when most of what is around them has that colour too. */
const shownPart = (text: Lying, page: Page, above: readonly Lying[], within: Box = text.box): number => {
  let ink = 0, same = 0, ground = 0, alike = 0;
  for (let y = Math.max(0, text.box[1] - 2, within[1]); y < Math.min(page.high, text.box[3] + 2, within[3]); y++) for (let x = Math.max(0, text.box[0] - 2, within[0]); x < Math.min(page.wide, text.box[2] + 2, within[2]); x++) {
    const here = cell(text, x, y); if (here === 1 || above.some(other => cell(other, x, y) > 0)) continue;
    const near = page.off(x, y, text.colour) <= 70; if (here) { ink++; if (near) same++; } else { ground++; if (near) alike++; }
  }
  return ink < 8 || alike > ground * 0.6 ? 0 : same / ink;
};
const meet = (a: Box, b: Box): boolean => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/**
 * Whether a player sees these words at all. Under a page that has opened on top, or in a scene that has gone dark, they
 * are still drawn. Of 4747 texts in 412 pictures only 34 showed between four and six tenths of their ink.
 */
const isShown = (text: Lying, page: Page, above: readonly Lying[]): boolean => {
  if (!text.rows) return shownPart(text, page, above.filter(other => meet(other.box, text.box))) >= 0.55;
  // Words of the upper page often have the colour of those it covers, so for a label the scene has to say it is free.
  if (!text.open) return false;
  const part = thick(text, page, text.box); return part >= 0.08 && part <= 0.85;
};

/** Only in a view that never moves: a sign of the world goes out of the window as the player walks on. */
function edgeOf(text: Lying, page: Page): Found | null {
  if (text.stood < STOOD || !text.fixed) return null;
  const { rows } = text, size = middle(rows ? rows.map(row => row[3] - row[1]) : linesOf(text).map(line => line.bottom - line.top)); if (!size) return null;
  const box: Box = rows ? [Math.min(...rows.map(row => row[0])), Math.min(...rows.map(row => row[1])), Math.max(...rows.map(row => row[2])), Math.max(...rows.map(row => row[3]))] : text.box, [left, top, right, bottom] = box;
  // How far the letters of a label reach is known less exactly than the ink of a canvas.
  const [side, by] = ([['left', -left], ['right', right - page.wide], ['upper', -top], ['lower', bottom - page.high]] as const).reduce((most, one) => one[1] > most[1] ? one : most); if (by < Math.max(2, size * (rows ? 0.2 : 0.1))) return null;
  let outside = 0, all = 0;
  if (rows) for (const row of rows) { const area = (row[2] - row[0]) * (row[3] - row[1]); all += area; outside += area - Math.max(0, Math.min(row[2], page.wide) - Math.max(row[0], 0)) * Math.max(0, Math.min(row[3], page.high) - Math.max(row[1], 0)); }
  else for (let i = 0; i < text.cells.length; i++) if (text.cells[i] === 2) { const u = i % text.wide, x = text.x + u, y = text.y + (i - u) / text.wide; all++; if (x < 0 || y < 0 || x >= page.wide || y >= page.high) outside++; }
  // Words that are nearly all outside wait there to come in.
  return outside < 8 || outside > all * 0.85 ? null : { kind: 'edge', side, text, at: [Math.max(0, Math.min(page.wide, (left + right) / 2)), Math.max(0, Math.min(page.high, (top + bottom) / 2))] };
}

function overOf(below: Lying, above: Lying, page: Page): Found | null {
  const plain = (words: string) => words.replace(/\s/g, '');
  // The same words again are a shadow or a rim. And one that flies past another that stands is gone at once.
  if (plain(below.words) === plain(above.words) || below.stood < STOOD !== above.stood < STOOD) return null;
  if (below.rows && above.rows) {
    let found: Found | null = null, most = 0;
    for (const a of below.rows) for (const b of above.rows) {
      const rim = above.rim ?? 0, left = Math.max(a[0], b[0] - rim), top = Math.max(a[1], b[1] - rim), right = Math.min(a[2], b[2] + rim), bottom = Math.min(a[3], b[3] + rim), size = Math.min(a[3] - a[1], b[3] - b[1]), area = (right - left) * (bottom - top);
      if (bottom - top < size * OVER || right - left < size * 0.4 || area <= most) continue;
      // The lower words have to be seen right beside the upper ones: a plate may lie between them.
      const near = size * 0.5, beside: Box = [Math.max(a[0], left - near), Math.max(a[1], top - near), Math.min(a[2], right + near), Math.min(a[3], bottom + near)];
      if (thick(below, page, beside, b) < 0.08 || thick(above, page, [left, top, right, bottom]) < 0.08) continue;
      most = area; found = { kind: 'over', text: below, other: above, at: [(left + right) / 2, (top + bottom) / 2] };
    }
    return found;
  }
  const left = Math.max(below.box[0], above.box[0], 0), top = Math.max(below.box[1], above.box[1], 0), right = Math.min(below.box[2], above.box[2], page.wide), bottom = Math.min(below.box[3], above.box[3], page.high);
  if (right - left < 3 || bottom - top < 3) return null;
  let hidden = 0, first = bottom, last = top; for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (cell(below, x, y) === 2 && cell(above, x, y)) { hidden++; first = Math.min(first, y); last = y + 1; }
  const size = Math.min(...[below, above].map(text => middle(linesOf(text).map(line => line.bottom - line.top))));
  const near = Math.max(4, Math.min(bottom - top, 12));
  return hidden < 6 || last - first < size * OVER || shownPart(below, page, [above], [left - near, top - near, right + near, bottom + near]) < 0.5 ? null : { kind: 'over', text: below, other: above, at: [(left + right) / 2, (top + bottom) / 2] };
}

/** How much of their height two texts have to share. True ones shared 0.40 and more, two that only touched 0.26. */
const OVER = 0.33;

/** How much a row of pixels stands out from what lies on both sides of it, in the colour that differs most, and in how much of the row. */
interface Run { many: number; share: number; strong: number; part: number }
const runOf = (values: readonly (readonly number[] | null)[]): Run => {
  const known = values.filter(value => value !== null) as (readonly number[])[]; if (!known.length) return { many: 0, share: 0, strong: 0, part: 0 };
  const means = [0, 1, 2].map(c => known.reduce((sum, value) => sum + value[c]!, 0) / known.length), part = means.reduce((best, value, c) => Math.abs(value) > Math.abs(means[best]!) ? c : best, 0), strong = means[part]!;
  return { many: known.length, share: known.filter(value => value[part]! * Math.sign(strong) >= Math.max(12, Math.abs(strong) * 0.4)).length / known.length, strong, part };
};
const alike = (a: Run, b: Run): boolean => a.part === b.part && Math.sign(a.strong) === Math.sign(b.strong) && Math.min(Math.abs(a.strong), Math.abs(b.strong)) >= 0.5 * Math.max(Math.abs(a.strong), Math.abs(b.strong));
/**
 * How strong a line has to be. The frames and rules in the games of that round stood out by 43 to 195, the joints of
 * painted planks and bricks behind words by 18 to 39. A joint of 70 was hidden by the words but for a few pixels.
 */
const LINE = { y: 40, x: 60 } as const;

/** Whether a long thin line of the picture runs through the letters, or stands right at one end of them. `frame` was told already. */
function lineOf(text: Lying, page: Page, busy: Uint8Array, frame?: GameLookPlateFault): Found | null {
  const lines = linesOf(text); if (text.stood < STOOD || !text.open || !lines.length) return null;
  const { data } = page.pixels, free = (x: number, y: number) => x >= 0 && y >= 0 && x < page.wide && y < page.high && !busy[y * page.wide + x];
  /** By how much a pixel differs from what lies on both sides of it. What the letters hide is passed over. */
  const ridge = (x: number, y: number, dx: number, dy: number): number[] | null => {
    if (!free(x, y)) return null;
    const beside = (way: number) => { for (let k = 3; k <= 7; k++) if (free(x + dx * k * way, y + dy * k * way)) return page.at(x + dx * k * way, y + dy * k * way); return -1; }, a = beside(-1), b = beside(1), i = page.at(x, y); if (a < 0 || b < 0) return null;
    return [0, 1, 2].map(c => { const p = data[i + c]! - data[a + c]!, q = data[i + c]! - data[b + c]!; return p > 0 && q > 0 ? Math.min(p, q) : p < 0 && q < 0 ? Math.max(p, q) : 0; });
  };
  const along = (axis: 'x' | 'y', at: number, from: number, to: number, step = 1): Run => {
    const values: (number[] | null)[] = []; for (let i = from; i < to; i += step) values.push(axis === 'y' ? ridge(i, at, 0, 1) : ridge(at, i, 1, 0)); return runOf(values);
  };
  let found: Found | null = null, strongest = 0;
  const tell = (axis: 'x' | 'y', strong: number, at: [number, number]) => { if (Math.abs(strong) > strongest && !(frame && isPlateLine(frame, axis))) { strongest = Math.abs(strong); found = { kind: 'line', axis, text, at }; } };
  for (const line of lines) {
    const high = line.bottom - line.top, wide = line.right - line.left, far = Math.max(5, Math.round(high * 0.5));
    for (let y = Math.ceil(line.top + high * 0.1); y <= line.bottom - 1 - high * 0.05; y++) {
      // A line shows in every fourth pixel too. Nearly all rows are done with after that.
      const some = along('y', y, line.left, line.right, 4), weak = some.share < 0.4 || Math.abs(some.strong) < LINE.y * 0.5; if (weak && !text.rows) continue;
      const ends = [along('y', y, line.left - far - 1, line.left - 1), along('y', y, line.right + 1, line.right + far + 1)].filter(end => end.many >= far * 0.7 && end.share >= 0.75), at: [number, number] = [(line.left + line.right) / 2, y];
      // In a label a line of the colour of the letters is taken for ink. But letters alone never fill a whole row.
      if (text.rows && ends.length === 2 && alike(ends[0]!, ends[1]!) && Math.abs(ends[0]!.strong) >= LINE.y) {
        let ink = 0; for (let x = line.left; x < line.right; x++) if (cell(text, x, y) === 2) ink++;
        if (ink >= wide * 0.85) { tell('y', ends[0]!.strong, at); continue; }
      }
      if (weak) continue;
      const inside = along('y', y, line.left, line.right); if (inside.many < Math.max(10, wide * 0.1) || inside.share < 0.7 || Math.abs(inside.strong) < LINE.y) continue;
      const thirds = [0, 1, 2].map(i => along('y', y, line.left + Math.round(wide * i / 3), line.left + Math.round(wide * (i + 1) / 3))).filter(third => third.many); if (thirds.length < 2 || thirds.some(third => !alike(third, inside) || third.share < 0.55)) continue;
      // One in the middle that ends with the words strikes them out on purpose, such as an old price. And in a label the
      // weak pixels of a thin stroke may look like a line, so there it has to go on beyond the words.
      const part = (y - line.top) / high; if ((text.rows || part > 0.35 && part < 0.65) && !ends.some(end => alike(end, inside))) continue;
      tell('y', inside.strong, at);
    }
  }
  const top = lines[0]!.top, bottom = lines.at(-1)!.bottom, size = Math.max(...lines.map(line => line.bottom - line.top)), far = Math.max(4, Math.round(size * 0.25));
  for (let x = text.box[0] - 2; x < text.box[2] + 2; x++) {
    const goes = (end: Run) => end.many >= far * 0.75 && end.share >= 0.75 && Math.abs(end.strong) >= LINE.x;
    const above = along('x', x, top - far - 1, top - 1); if (!goes(above)) continue;
    const under = along('x', x, bottom + 1, bottom + far + 1); if (!goes(under) || !alike(above, under)) continue;
    const inked = (line: typeof lines[number], u: number) => { for (let y = line.top; y < line.bottom; y++) if (cell(text, u, y) === 2) return true; return false; };
    // A line that stands in a wide gap between two words parts them on purpose.
    const touches = lines.some(line => {
      if (x < line.left || x >= line.right) return x < line.left ? line.left - x <= 2 : x - line.right < 2;
      let left = x, right = x; while (left > line.left && !inked(line, left)) left--; while (right < line.right && !inked(line, right)) right++; return right - left <= size * 0.35;
    });
    if (touches) tell('x', Math.min(Math.abs(above.strong), Math.abs(under.strong)), [x, (top + bottom) / 2]);
  }
  return found;
}

/**
 * Whether a part of the words has run out onto something of their own colour, such as dark letters past the end of a
 * light scroll in front of a dark wood. With a rim they stay readable, and then their colour does not fill the place.
 */
function lostOf(text: Lying, page: Page): Found | null {
  if (text.stood < STOOD || !text.open) return null;
  let lost = 0, clear = 0, all = 0, x = 0, y = 0;
  for (const [left, top, right, bottom] of text.rows ?? linesOf(text).map(line => [line.left, line.top, line.right, line.bottom] as const)) {
    const high = (bottom - top) / 2, many = Math.max(1, Math.round((right - left) / (bottom - top))), wide = (right - left) / many;
    for (let i = 0; i < many; i++) for (const from of [top, top + high]) {
      if (from < 0 || from + high > page.high || left + i * wide < 0 || left + (i + 1) * wide > page.wide) continue;
      const part = thick(text, page, [left + i * wide, from, left + (i + 1) * wide, from + high]); all++;
      if (part >= 0.75) { lost++; x += left + (i + 0.5) * wide; y += from + high / 2; } else if (part >= 0.08 && part <= 0.6) clear++;
    }
  }
  // One bold letter may fill its place too.
  return lost >= Math.max(3, all * 0.15) && clear >= Math.max(3, all * 0.25) ? { kind: 'lost', text, at: [x / lost, y / lost] } : null;
}

/** Whether the letters lie on the painted frame of their plate. */
function plateOf(text: Lying, page: Page, busy: Uint8Array, pictures: (copy: number) => PlatePicture | null): Found | null {
  const picture = text.plate && text.stood >= STOOD && text.open ? pictures(text.plate.copy) : null; if (!picture) return null;
  const size = middle(text.rows ? text.rows.map(row => row[3] - row[1]) : linesOf(text).map(line => line.bottom - line.top)), plate = plateFault(text, size, text.plate!, picture, page, busy);
  return plate && { kind: 'plate', plate, text, at: [(text.box[0] + text.box[2]) / 2, (text.box[1] + text.box[3]) / 2] };
}

/** All that is wrong with the words of one picture, and which words a player sees in it. */
function textFaults(all: readonly Lying[], page: Page, pictures: (copy: number) => PlatePicture | null): { found: Found[]; shown: Lying[] } {
  const found: Found[] = [], shown = all.filter((text, i) => isShown(text, page, all.slice(i + 1))), busy = new Uint8Array(page.wide * page.high);
  for (const text of all) for (let v = Math.max(0, -text.y); v < Math.min(text.high, page.high - text.y); v++) for (let u = Math.max(0, -text.x); u < Math.min(text.wide, page.wide - text.x); u++) if (text.cells[v * text.wide + u]) busy[(text.y + v) * page.wide + text.x + u] = 1;
  shown.forEach((text, i) => {
    const cut = edgeOf(text, page), framed = cut ? null : plateOf(text, page, busy, pictures), one = cut ?? framed ?? lostOf(text, page) ?? lineOf(text, page, busy); if (one) found.push(one);
    // Beside the frame, a line of another kind may run through them.
    const line = framed && lineOf(text, page, busy, framed.plate); if (line) found.push(line);
    const squeeze = text.plate && text.stood >= STOOD && text.open && pictures(text.plate.copy)?.room ? plateSqueeze(text.plate) : null; if (squeeze) found.push({ kind: 'squeezed', squeeze, text, at: [(text.box[0] + text.box[2]) / 2, (text.box[1] + text.box[3]) / 2] });
    for (const other of shown.slice(i + 1)) { const over = overOf(text, other, page); if (over) found.push(over); }
  });
  return { found, shown };
}

/** The same words with another number are the same text. */
const sameWords = (words: string): string => words.replace(/\d+/g, '#');
const placeOf = (text: GameLookWords): string => { const [x, y] = 'ink' in text ? text.at : text.rows[0]!; return `${sameWords(text.words)}|${Math.round(x / 24)}|${Math.round(y / 24)}`; };

const far = ({ off }: GameLookPlateFault): number => off.reduce((sum, { by }) => sum + by, 0);

/** Goes through the pictures one at a time, as `GameLookJudge` does, and says each fault once. */
export class GameLookTextJudge {
  private readonly at = new Map<number, GameLookWords[]>();
  private readonly inks: ReadonlyMap<number, GameLookInk>;
  private readonly cells = new Map<number, Uint8Array>();
  private readonly shown = new Map<string, number>();
  private readonly found = new Map<string, GameLookText & { copy?: number }>();
  private readonly plates = new Map<number, PlatePicture | null>();
  /** `copies` are the pictures of the plates, by number. */
  constructor(notes: Pick<GameLookNotes, 'inks'> & { notes: readonly { atMs: number; texts?: GameLookWords[] }[] }, private readonly copies: ReadonlyMap<number, GameLookPixels> = new Map()) {
    this.inks = new Map((notes.inks ?? []).map(ink => [ink.id, ink]));
    const looked = new Map<string, number>(), due = notes.notes.filter(({ texts }) => {
      const places = new Set((texts ?? []).map(placeOf)), fresh = [...places].some(place => (looked.get(place) ?? 0) < GAME_LOOK_TEXT_LIMITS.looks);
      if (fresh) for (const place of places) looked.set(place, (looked.get(place) ?? 0) + 1);
      return fresh;
    });
    // Of too many, some from the whole round.
    const part = Math.min(1, GAME_LOOK_TEXT_LIMITS.pictures / due.length);
    due.forEach(({ atMs, texts }, i) => { if (Math.floor((i + 1) * part) > Math.floor(i * part)) this.at.set(atMs, texts!); });
  }
  /** Whether a picture of that moment is worth opening. */
  asks(atMs: number): boolean { return this.at.has(atMs); }
  add(atMs: number, pixels: GameLookPixels, viewportWidth: number): void {
    const page = new Page(pixels, pixels.width / viewportWidth), all = (this.at.get(atMs) ?? []).flatMap(words => (('ink' in words ? this.printed(words) : lyingLabel(words, page)) ?? [])), { found, shown } = textFaults(all, page, copy => this.plate(copy));
    for (const words of new Set(shown.map(text => sameWords(text.words)))) this.shown.set(words, (this.shown.get(words) ?? 0) + 1);
    const here = new Set<string>();
    for (const { kind, text, other, side, axis, at, plate, squeeze } of found) {
      // A squeezed frame is a fault of the picture, whichever words lie on it.
      const key = [kind, squeeze ? text.plate!.copy : sameWords(text.words), sameWords(other?.words ?? ''), side, axis].join('|'), known = this.found.get(key); if (here.has(key)) continue; here.add(key);
      const seen = (known?.seen ?? 0) + 1;
      // The time on a plate is wider at 1:10 than at 1:09. The widest one says how much is missing.
      if (known && !(plate && far(plate) > far(known.plate!))) known.seen = seen;
      else this.found.set(key, { kind, words: text.words, ...(other ? { other: other.words } : {}), ...(side ? { side } : {}), ...(axis ? { axis } : {}), ...(plate ? { plate } : {}), ...(squeeze ? { squeeze } : {}), ...(plate || squeeze ? { copy: text.plate!.copy } : {}), at: [Math.round(at[0]), Math.round(at[1])], atMs, seen, of: 1 });
    }
    this.at.delete(atMs);
  }
  /** Measured once, when words lie on it. */
  private plate(copy: number): PlatePicture | null {
    if (!this.plates.has(copy)) { const pixels = this.copies.get(copy); this.plates.set(copy, pixels ? new PlatePicture(pixels) : null); }
    return this.plates.get(copy)!;
  }
  /** A game that was loaded anew sends its pictures again. */
  private same(a: number, b: number): boolean {
    const one = this.copies.get(a)!, other = this.copies.get(b)!; return a === b || one.width === other.width && one.height === other.height && one.data.every((part, i) => part === other.data[i]);
  }
  private printed(words: Extract<GameLookWords, { ink: number }>): Lying | null {
    const ink = this.inks.get(words.ink); if (!ink) return null;
    const cells = this.cells.get(ink.id) ?? cellsOf(ink); this.cells.set(ink.id, cells); return lying(words, words.at, ink.wide, ink.high, cells, ink.colour);
  }
  report(): GameLookText[] {
    const told: (GameLookText & { copy?: number })[] = [];
    // What stands wrong stands so in most of its looks. Two numbers may lie on each other only for one turn.
    const all = [...this.found.values()].map(found => ({ ...found, of: Math.max(found.seen, this.shown.get(sameWords(found.words)) ?? 0) })).filter(found => found.kind === 'over' || found.seen * 2 >= found.of).sort((a, b) => b.seen - a.seen || a.atMs - b.atMs);
    const framed = new Map(all.flatMap(({ words, plate }) => plate ? [[sameWords(words), plate] as const] : []));
    for (const one of all) {
      // That a frame runs through these words has been said already, with what helps.
      const frame = framed.get(sameWords(one.words)); if (frame && (one.kind === 'lost' || one.kind === 'line' && isPlateLine(frame, one.axis))) continue;
      // One frame that is drawn wrong runs through every row of a list.
      const alike = told.find(other => other.kind === one.kind && (one.kind === 'edge' ? other.side === one.side : one.kind === 'plate' || one.kind === 'squeezed' ? this.same(other.copy!, one.copy!) : one.kind === 'line' && other.axis === one.axis && Math.abs(other.at[one.axis === 'x' ? 0 : 1] - one.at[one.axis === 'x' ? 0 : 1]) <= 4));
      if (!alike) { told.push(one); continue; }
      if (one.kind === 'squeezed') continue;
      const others = alike.plate?.others ?? [];
      if (alike.plate && others.length < GAME_LOOK_PLATE_OTHERS) alike.plate = { ...alike.plate, others: [...others, { words: one.words, off: one.plate!.off, font: one.plate!.font, ...(one.plate!.fit && !one.plate!.small ? { fit: one.plate!.fit } : {}) }] }; else alike.more = (alike.more ?? 0) + 1;
    }
    return told.slice(0, GAME_LOOK_TEXT_LIMITS.texts).map(({ copy: _copy, ...one }) => one);
  }
}
