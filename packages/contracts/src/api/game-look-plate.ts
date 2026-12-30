import type { GameLookPixels } from './game-look.js';
import { measurePaintedPlate, type PlateSides } from './painted-plate.js';

/**
 * Finds words that lie on the painted frame of their plate, and works out what helps.
 *
 * In r2-camp-day of 2026-12-30 the last number of a strip lay on its end cap, the word of a key hint over its golden rim,
 * and the time touched its plaque. Agents guess how thick a painted frame is, and nothing told them. The game says which
 * plate a text lies on and how its picture is drawn there (`game-look-text-page.ts`, the daemon's
 * `playtest-godot-look.ts`). The picture of the plate says where its frame is (`painted-plate.ts`), and the picture of
 * the moment whether a player sees it. Only letters that lie on paint of the frame count: the free middle is a box, and
 * beside a curl or in a round end there is room outside of it too. Curls in its corners belong to the frame: the last line of
 * two cards lay on them, and nothing said so (r3d-camp-day).
 */

type Four = [number, number, number, number];
/** The painted plate a text lies on, and how its picture is drawn there. */
export interface GameLookPlate {
  /** The file of its picture. Empty when that was made while the game runs. */
  name: string;
  /** Which copy shows its picture. */
  copy: number;
  /** Where the picture begins, where its first corner ends, where its last corner begins, and where it ends, in window pixels. One that is turned round begins at its right end. */
  x: Four; y: Four;
  /** Where those corners end in the picture, as a share of it: left, right, top, bottom. Without corners 0, 1, 0, 1. */
  slice: Four;
  /** Window pixels for one of the game, and whether the plate is just as wide and as high as what is in it. */
  unit: number; grows: [boolean, boolean];
  /** The letter size in the code of the game, and window pixels for one of its pixels. */
  font: [number, number];
  /** The point of the text that stays where it is when its letters get smaller: 0 for its left or upper side, 1 for the other. */
  pin: [number, number];
  /** Whether its lines are broken at a width. */
  wraps: boolean;
}

/** Where words leave the free middle, and by how many pixels of the game. `wide` and `high`: on both sides, so moving them does not help. */
export interface GameLookOff { side: 'wide' | 'high' | 'left' | 'right' | 'upper' | 'lower'; by: number }
export interface GameLookPlateFault {
  name?: string;
  off: GameLookOff[];
  /** The letter size in the code, and one at which the words fit the plate as large as it is. */
  font: number; fit?: number;
  /** That size is hard to read. `frame`: because the frame is thick for so low a plate, and fewer words do not help. */
  small?: 'words' | 'frame';
  /** They fit only when they also stand in the middle. */
  centred?: true;
  /** The plate is as large as what is in it, so smaller letters alone would make it smaller too. */
  grows?: true;
  /** Their lines are broken at a width. */
  wraps?: true;
  /** Other words that lie on the frame of a plate with the same picture. */
  others?: GameLookPlateOther[];
}
/** `fit` only when that size can still be read. */
export interface GameLookPlateOther { words: string; off: GameLookOff[]; font: number; fit?: number }

/** So many others are named. The rest is counted. */
export const GAME_LOOK_PLATE_OTHERS = 4;

const named = (value: unknown): value is string => typeof value === 'string' && value.length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
const reals = (value: unknown, many: number, least: number, most: number): value is number[] => Array.isArray(value) && value.length === many && value.every(part => typeof part === 'number' && part >= least && part <= most);
/** What a page says about a plate, read field by field. */
export function parseGameLookPlate(value: unknown): GameLookPlate | null {
  const { name, copy, x, y, slice, unit, grows, font, pin, wraps } = (value && typeof value === 'object' ? value : {}) as { [key in keyof GameLookPlate]?: unknown };
  if (!named(name) || !Number.isInteger(copy) || !reals([copy], 1, 1, 1e6) || !reals(x, 4, -20_000, 20_000) || !reals(y, 4, -20_000, 20_000) || !reals(slice, 4, 0, 1) || !reals([unit], 1, 0.01, 100) || !reals(font, 2, 0.01, 2000) || !reals(pin, 2, 0, 1) || !Array.isArray(grows)) return null;
  return { name, copy: copy as number, x: [...x] as Four, y: [...y] as Four, slice: [...slice] as Four, unit: unit as number, grows: [grows[0] === true, grows[1] === true], font: [font[0]!, font[1]!], pin: [pin[0]!, pin[1]!], wraps: wraps === true };
}

const SIDES: readonly unknown[] = ['wide', 'high', 'left', 'right', 'upper', 'lower'] satisfies GameLookOff['side'][];
const count = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 20_000;
const checkedOff = (value: unknown): GameLookOff[] | null => {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null;
  const read = value.map((one: Partial<GameLookOff> | null) => one && SIDES.includes(one.side) && count(one.by) ? { side: one.side!, by: one.by } : null);
  return read.includes(null) ? null : read as GameLookOff[];
};
/** A finding of a report on disk, or null when it is none. */
export function checkedGameLookPlate(value: unknown): GameLookPlateFault | null {
  const { name, off, font, fit, small, centred, grows, wraps, others } = (value && typeof value === 'object' ? value : {}) as { [key in keyof GameLookPlateFault]?: unknown }, read = checkedOff(off);
  if (!read || (name !== undefined && (!named(name) || !name)) || !reals([font], 1, 0.01, 2000) || (fit !== undefined && !count(fit)) || (small !== undefined && small !== 'words' && small !== 'frame') || (others !== undefined && (!Array.isArray(others) || !others.length || others.length > GAME_LOOK_PLATE_OTHERS))) return null;
  const more = (others as { [key in keyof GameLookPlateOther]?: unknown }[] | undefined ?? []).map((one): GameLookPlateOther | null => { const its = checkedOff(one?.off); return its && named(one.words) && one.words && reals([one.font], 1, 0.01, 2000) && (one.fit === undefined || count(one.fit)) ? { words: one.words, off: its, font: one.font as number, ...(one.fit ? { fit: one.fit } : {}) } : null; }); if (more.includes(null)) return null;
  return { ...(name ? { name } : {}), off: read, font: font as number, ...(fit ? { fit: fit as number } : {}), ...(small ? { small: small as 'words' | 'frame' } : {}), ...(centred === true ? { centred } : {}), ...(grows === true ? { grows } : {}), ...(wraps === true ? { wraps } : {}), ...(more.length ? { others: more as GameLookPlateOther[] } : {}) };
}

/** A plate drawn from nine pieces that is smaller than its corners, in pixels of the game along one axis. */
export interface GameLookSqueeze { name?: string; axis: 'x' | 'y'; /** The plate the corners were painted for, and the one they are drawn on. */ painted: number; drawn: number }
/** Whether the corners of a plate run into each other. Then a round end gets pointed. The strip of r2-camp-day was 45 px high with corners for 85. */
export function plateSqueeze({ name, x, y, slice, unit }: GameLookPlate): GameLookSqueeze | null {
  for (const [axis, ends, first, last] of [['y', y, slice[2], slice[3]], ['x', x, slice[0], slice[1]]] as const) {
    const drawn = Math.abs(ends[3] - ends[0]), corners = Math.abs(ends[1] - ends[0]) + Math.abs(ends[3] - ends[2]), painted = corners / (first + 1 - last || 1);
    if (corners > drawn * 1.02 + 0.5 && painted > drawn) return { ...(name ? { name } : {}), axis, painted: Math.round(painted / unit), drawn: Math.round(drawn / unit) };
  }
  return null;
}
export function checkedGameLookSqueeze(value: unknown): GameLookSqueeze | null {
  const { name, axis, painted, drawn } = (value && typeof value === 'object' ? value : {}) as { [key in keyof GameLookSqueeze]?: unknown };
  return (axis === 'x' || axis === 'y') && count(painted) && count(drawn) && (name === undefined || named(name) && name) ? { ...(name ? { name } : {}), axis, painted, drawn } : null;
}

const both = (parts: readonly string[]): string => parts.join(' and ');
const amount = (off: readonly GameLookOff[]): string => both(off.map(({ side, by }) => `${by} px too ${{ wide: 'wide', high: 'tall', left: 'far left', right: 'far right', upper: 'far up', lower: 'low' }[side]}`));
const MOVE = { left: 'to the right', right: 'to the left', upper: 'down', lower: 'up', wide: '', high: '' } as const;
/**
 * What is wrong and what helps, after "…lies on the frame of its plate at x 5, y 7". A plate keeps the size it has in the
 * design, so this never asks for a larger one: what lies on it gets smaller.
 */
export function gameLookPlateHelp({ off, font, fit, small, centred, grows, wraps, others = [] }: GameLookPlateFault, more: number, quoted: (words: string) => string): string {
  const moves = grows ? [] : off.filter(({ side }) => MOVE[side]), help: string[] = [];
  if (small) help.push(`${fit ? `Only at ${fit} px instead of ${font} it fits, and that` : 'What would fit'} is hard to read: ${small === 'words' ? 'use fewer words' : 'draw the whole picture of the plate smaller, so that its frame gets thinner'}.`);
  else if (fit) help.push(`At ${fit} px instead of ${font}${centred ? ' and in the middle of the plate' : ''} it fits.`);
  else if (wraps && off.some(({ side }) => side === 'wide')) help.push(`Break its lines ${off.find(({ side }) => side === 'wide')!.by} px earlier, with smaller letters or fewer words when they get too many.`);
  if (grows) help.push('The plate shrinks with what is on it, so let it keep the size it has now and make all that is on it as much smaller (PaintedFrame.around does both).');
  if (moves.length) help.push(`Move it ${both(moves.map(({ side, by }) => `${by} px ${MOVE[side]}`))}.`);
  if (others.length) help.push(`The same happens on plates of the same picture to ${others.map(({ words, off, font, fit }) => `${quoted(words)} (${amount(off)}${fit ? `, ${fit} px instead of ${font} fits` : ''})`).join(', ')}${more ? ` and ${more} more text${more > 1 ? 's' : ''}` : ''}.`);
  return `${amount(off)}. ${help.join(' ')}`;
}

/** Whether a line at one `x`, or at one `y`, is the side of the frame these words lie on. */
export const isPlateLine = ({ off }: GameLookPlateFault, axis: 'x' | 'y' | undefined): boolean => off.some(({ side }) => (side === 'wide' || side === 'left' || side === 'right') === (axis === 'x'));

/** The picture of a plate: where its middle is free, and which colours are found there. */
export class PlatePicture {
  readonly room: PlateSides | null;
  /** What is painted in the corners of the room, across and down. */
  readonly curls: { readonly x: number; readonly y: number };
  private readonly colours = new Uint32Array(4096);
  private all = 0;
  /** The colour of the free middle. */
  private middle = [0, 0, 0];
  constructor(readonly pixels: GameLookPixels) {
    const { width, height, data } = pixels, plate = pixels.channels === 4 ? measurePaintedPlate({ width, height, data }) : null; this.room = plate?.room ?? null; this.curls = plate?.curls ?? { x: 0, y: 0 }; if (!this.room) return;
    const { left, top, right, bottom } = this.room, { x: across, y: down } = this.curls;
    for (let y = top; y < height - bottom; y++) for (let x = left; x < width - right; x++) { if ((x < left + across || x >= width - right - across) && (y < top + down || y >= height - bottom - down)) continue; this.all++; const i = (y * width + x) * 4; this.colours[(data[i]! >> 4) << 8 | (data[i + 1]! >> 4) << 4 | data[i + 2]! >> 4]!++; for (let c = 0; c < 3; c++) this.middle[c]! += data[i + c]!; }
    this.middle = this.middle.map(sum => sum / Math.max(1, this.all));
  }
  /** The colour at a place, both ways as a share of the picture. Null where nothing is painted. */
  at(u: number, v: number): Uint8Array | Uint8ClampedArray | null {
    if (u < 0 || v < 0) return null;
    const { width, height, data } = this.pixels, i = (Math.min(height - 1, Math.floor(v * height)) * width + Math.min(width - 1, Math.floor(u * width))) * 4; return data[i + 3]! < 128 ? null : data.subarray(i, i + 3);
  }
  /** Whether such a colour is found in the free middle too, as the gap between two planks is. */
  usual(colour: ArrayLike<number>): boolean {
    let sum = 0; const [r, g, b] = [colour[0]! >> 4, colour[1]! >> 4, colour[2]! >> 4], near = (part: number) => [part - 1, part, part + 1].filter(at => at >= 0 && at < 16);
    for (const i of near(r)) for (const j of near(g)) for (const k of near(b)) sum += this.colours[i << 8 | j << 4 | k]!;
    return sum >= this.all * 0.006;
  }
  /** Whether a player sees this paint of the frame: it stands out from the middle as it does in the picture. A plate may be painted darker while the game runs. */
  shows(paint: ArrayLike<number>, seen: readonly number[]): boolean {
    const most = Math.max(...seen.map((part, c) => Math.abs(part - paint[c]!))); if (most <= 25) return true;
    const c = [0, 1, 2].reduce((best, c) => Math.abs(paint[c]! - this.middle[c]!) > Math.abs(paint[best]! - this.middle[best]!) ? c : best, 0), part = (seen[c]! - this.middle[c]!) / (paint[c]! - this.middle[c]! || 1);
    return most <= 80 && part >= 0.5 && part <= 1.6;
  }
}

/** Where a share of the picture is drawn, and which share is drawn at a place. -1 for a place outside of it. */
const drawnAt = ([a, b, c, d]: Four, first: number, last: number, share: number): number => share <= first ? a + (b - a) * share / (first || 1) : share >= last ? c + (d - c) * (share - last) / (1 - last || 1) : b + (c - b) * (share - first) / (last - first);
const shareAt = ([a, b, c, d]: Four, first: number, last: number, at: number): number => {
  const way = d < a ? -1 : 1; if ((at - a) * way < 0 || (d - at) * way <= 0) return -1;
  return (at - b) * way < 0 ? first * (at - a) / (b - a) : (at - c) * way > 0 ? last + (1 - last) * (at - c) / (d - c) : first + (last - first) * (at - b) / (c - b || 1);
};

/**
 * How much of the letters has to lie on the frame before a player sees it, as a share of a square as high as they are.
 * In 27 games of 2026-12-30 what one sees at once had 0.039 and more, and letters that only came near a frame 0.034 and less.
 */
const SEEN = 0.035;
/** Of the frame around those letters, how much has to be there to see. */
const SHOWN = 0.6;

/** A text as it lies in the window. A cell is 2 for a letter. */
interface Lettered { x: number; y: number; wide: number; high: number; cells: Uint8Array; box: readonly [number, number, number, number]; rim?: number }
interface Seen { wide: number; high: number; colour(x: number, y: number): readonly number[] }

/** Whether letters lie on the frame of their plate, and what helps. `size` is how high they are, `busy` says where the picture shows any words. */
export function plateFault(text: Lettered, size: number, plate: GameLookPlate, picture: PlatePicture, page: Seen, busy: Uint8Array): GameLookPlateFault | null {
  const { room } = picture, { width, height } = picture.pixels, { x: px, y: py, unit, grows, font, pin, wraps } = plate, [u0, u1, v0, v1] = plate.slice, [left, top, right, bottom] = text.box;
  // A painting that fills the window is no plate.
  if (!room || size < 6 || Math.abs(px[3] - px[0]) >= page.wide * 0.85 && Math.abs(py[3] - py[0]) >= page.high * 0.85) return null;
  const [l, r] = [drawnAt(px, u0, u1, room.left / width), drawnAt(px, u0, u1, 1 - room.right / width)].sort((a, b) => a - b) as [number, number], [t, b] = [drawnAt(py, v0, v1, room.top / height), drawnAt(py, v0, v1, 1 - room.bottom / height)].sort((a, b) => a - b) as [number, number];
  // Where the curls in the corners end.
  const [cl, cr] = [drawnAt(px, u0, u1, (room.left + picture.curls.x) / width), drawnAt(px, u0, u1, 1 - (room.right + picture.curls.x) / width)].sort((a, b) => a - b) as [number, number], [ct, cb] = [drawnAt(py, v0, v1, (room.top + picture.curls.y) / height), drawnAt(py, v0, v1, 1 - (room.bottom + picture.curls.y) / height)].sort((a, b) => a - b) as [number, number];
  if (left >= l && right <= r && top >= t && bottom <= b && (left >= cl && right <= cr || top >= ct && bottom <= cb)) return null;

  // Words that reach far beyond a picture were not put on it: a peg of the board lay under the middle of a sentence.
  const within = (from: number, to: number, [a, , , d]: Four) => Math.max(0, Math.min(to, Math.max(a, d)) - Math.max(from, Math.min(a, d))) / Math.max(1, to - from);
  if (within(left, right, px) * within(top, bottom, py) < 0.6) return null;
  // The one sign on a key cap is meant to fill it.
  if (Math.max(right - left, bottom - top) < size * 2 && Math.max(Math.abs(px[3] - px[0]), Math.abs(py[3] - py[0])) < size * 3) return null;

  const at = (x: number, y: number) => picture.at(shareAt(px, u0, u1, x + 0.5), shareAt(py, v0, v1, y + 0.5)), hits: [number, number][] = [];
  /** The innermost pixel of the letters on the frame at each side, in each of their rows or columns. */
  const reach = [new Map<number, number>(), new Map<number, number>(), new Map<number, number>(), new Map<number, number>()] as const;
  /** How many pixels of the letters lie on the frame. The lines of a curl are thin and a letter fills the gaps between them too, so one just beside a line counts half. */
  let touch = 0, curled = false;
  for (let v = 0; v < text.high; v++) for (let u = 0; u < text.wide; u++) {
    const x = text.x + u, y = text.y + v; if (text.cells[v * text.wide + u] !== 2) continue;
    const curl = x + 0.5 >= l && x + 0.5 <= r && y + 0.5 >= t && y + 0.5 <= b; if (curl && (x + 0.5 >= cl && x + 0.5 <= cr || y + 0.5 >= ct && y + 0.5 <= cb)) continue;
    const paint = at(x, y); if (paint && picture.usual(paint)) { if (curl && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => { const beside = at(x + a!, y + b!); return beside && !picture.usual(beside); })) touch += 0.5; continue; }
    hits.push([x, y]); touch++; if (curl) { curled = true; continue; }
    // In a corner the shorter way out counts.
    const across = Math.max(l - x - 0.5, x + 0.5 - r, 0), down = Math.max(t - y - 0.5, y + 0.5 - b, 0);
    const flat = across > 0 && (!down || across <= down), side = flat ? x < l ? 0 : 2 : y < t ? 1 : 3, [line, place] = flat ? [y, x] : [x, y], before = reach[side].get(line);
    if (before === undefined || (side < 2 ? place > before : place < before)) reach[side].set(line, place);
  }
  if (touch < size * size * SEEN) return null;
  // How far in the frame reaches there: left, top, right, bottom. It may go on where no letter is, between two of them.
  const edge = reach.map((lines, side) => {
    const flat = side % 2 === 0, way = side < 2 ? 1 : -1, end = [l, t, r, b][side]!; let most = [left, top, right, bottom][side]!;
    for (const [line, place] of lines) {
      let on = place; for (let next = on + way; (end - next - 0.5) * way > 0; next += way) { const paint = flat ? at(next, line) : at(line, next); if (paint && picture.usual(paint)) break; on = next; }
      most = way > 0 ? Math.max(most, on + 1) : Math.min(most, on);
    }
    return most;
  }) as Four;
  // A line on a curl has to go between those on both sides, as far as they reach where the line stands.
  const inner: [number, number] = [l, r];
  if (curled) {
    for (let y = Math.floor(Math.max(top, t)); y < Math.min(bottom, b); y++) if (y + 0.5 < ct || y + 0.5 > cb) for (const [i, from, way] of [[0, l, 1], [1, r, -1]] as const) for (let x = Math.floor(i ? cr : cl); (x + 0.5 - from) * way > 0; x -= way) { const paint = at(x, y); if (paint && !picture.usual(paint)) { inner[i] = i ? Math.min(inner[1], x) : Math.max(inner[0], x + 1); break; } }
    if (left < inner[0]) edge[0] = Math.max(edge[0], inner[0]); if (right > inner[1]) edge[2] = Math.min(edge[2], inner[1]);
  }
  // The picture decides whether the frame is there to see: something may lie on it.
  const around = new Set<number>(), far = (text.rim ?? 2) + 4; for (const [x, y] of hits) for (let v = Math.max(0, y - far); v <= Math.min(page.high - 1, y + far); v++) for (let u = Math.max(0, x - far); u <= Math.min(page.wide - 1, x + far); u++) if (!busy[v * page.wide + u]) around.add(v * page.wide + u);
  let alike = 0, known = 0;
  for (const place of around) { const x = place % page.wide, y = (place - x) / page.wide, paints = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => at(x + a!, y + b!)); if (!paints[0] || picture.usual(paints[0])) continue; known++; const seen = page.colour(x, y); if (paints.some(paint => paint && picture.shows(paint, seen))) alike++; }
  if (known < 4 || alike < known * SHOWN) return null;

  // Clear of the frame means a little beside it.
  const air = Math.max(1.5, size * 0.1), free = [inner[0], t, inner[1], b] as const, box = [left, top, right, bottom] as const, over = box.map((end, i) => Math.abs(edge[i]! - end));
  const inGame = (value: number) => Math.max(1, Math.ceil(value / unit - 0.05)), off: GameLookOff[] = [], /** How much smaller it has to get, across and down. */ parts = [1, 1]; let pinned = 1, /** Something has to get smaller. */ smaller = false, growing = false;
  for (const [i, large, low, high] of [[0, 'wide', 'left', 'right'], [1, 'high', 'upper', 'lower']] as const) {
    const a = over[i]!, z = over[i + 2]!, one = a > z ? low : high, ends = i ? py : px;
    if (grows[i]) {
      // Such a plate has the same margin on both sides, so what lies on it gets smaller around its middle. Words that nearly touch the frame count too.
      const mid = (ends[0] + ends[3]) / 2, missing = [i, i + 2].map(k => {
        const way = k < 2 ? 1 : -1, gap = (box[k]! - free[k]!) * way, lacks = over[k] ? over[k]! + air : gap >= -1.5 && gap < air ? air - gap : 0, half = (mid - box[k]!) * way;
        return { lacks, part: lacks && half > 0 ? (half - lacks) / half : 1 };
      }) as [{ lacks: number; part: number }, { lacks: number; part: number }], [from, to] = missing;
      if (from.lacks && to.lacks) off.push({ side: large, by: inGame(from.lacks + to.lacks) }); else if (a || z) off.push({ side: one, by: inGame(a + z + air) }); else continue;
      growing = smaller = true; parts[i] = Math.min(from.part, to.part); pinned = Math.min(pinned, parts[i]!); continue;
    }
    if (!a && !z) continue;
    const long = box[i + 2]! - box[i]!, from = a ? edge[i]! : Math.min(free[i]!, box[i]!), to = z ? edge[i + 2]! : Math.max(free[i + 2]!, box[i + 2]!), have = to - from - air * 2;
    if (long <= to - from) { off.push({ side: one, by: inGame(a + z + Math.min(air, (to - from - long) / 2)) }); continue; }
    off.push({ side: large, by: inGame(long - have) });
    const hold = box[i]! + long * pin[i]!; smaller = true; parts[i] = have / long; pinned = Math.min(pinned, pin[i]! > 0 ? (hold - from - air) / (long * pin[i]!) : hold >= from + air ? 1 : 0, pin[i]! < 1 ? (to - air - hold) / (long * (1 - pin[i]!)) : hold <= to - air ? 1 : 0);
  }
  if (!off.length) return null;
  // Lines that are broken at a width are as wide again with smaller letters. And 14 px on a screen of 1280 x 720 is as small as one can read.
  const broken = wraps && off.some(({ side }) => side === 'wide'), least = 14 * Math.min(page.wide, page.high) / 720 / font[1] - 0.5, fits = Math.min(...parts), centred = pinned < fits * 0.85, fit = smaller && !broken ? Math.floor(font[0] * (centred ? fits : Math.min(pinned, fits))) : 0;
  return {
    ...(plate.name ? { name: plate.name } : {}), off, font: font[0], ...(fit > 0 ? { fit } : {}), ...(smaller && !broken && fit < least ? { small: font[0] * parts[1]! < least ? 'frame' as const : 'words' as const } : {}),
    ...(fit > 0 && centred ? { centred: true as const } : {}), ...(growing ? { grows: true as const } : {}), ...(broken ? { wraps: true as const } : {}),
  };
}
