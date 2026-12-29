import { gameSideFloor, gameSideLight, gameSideScale, type GameSideLedge, type GameSideMap, type GameSidePoint } from '@openpixo/contracts';
import { hexRgb } from '../../../assets/ops/iso/layout.js';
import { chance, clamp, columns, quilt, smooth, type Strip } from './pixels.js';
import type { Sheet, SheetPiece } from './sheet.js';

/** A finished picture and where it lies in the world. The pixels are plain RGBA and may be finer than the world. */
export interface Part { left: number; top: number; width: number; height: number; pixels: { width: number; height: number; data: Uint8ClampedArray } }

/** The largest texture that every phone takes. */
const PART = 2048;
/** Neighbours share this much, so that no slit shows between them while the camera moves. */
const LAP = 2;
/** How much of a painted end stays an end, and how much more of it is shared with what follows. */
const CAP = 130, SHARED = 150;
/** Lower ground goes on this far behind a wall that stands on it, and the wall melts into it over this stretch. */
const BEHIND = 170, MELT = 130;
/** The wall reaches this deep into the lower ground, so that the carpet down there ends at it and only earth melts into earth. */
const ROOT = 62;
/** Below this many rows from its end a block fades into the dark of the deep. */
const FADE = 70;
/** The painted outline of a cliff side stays, however deep it goes. */
const SIDE = 14;

/** A stretch of ground between two gaps or walls, in pixels of the painting. */
interface Run { x0: number; line: Float32Array; strip: Strip; walk: number; left: boolean; right: boolean; footLeft: number | null; footRight: number | null }

export interface LaidGround { ground: Part[]; front: Part[]; mist: Part[]; ledges: Record<string, Part> }

/**
 * The whole ground of a place from one painted sheet. Each stretch is quilted from spans of the painted blocks, and
 * its columns are moved up and down onto the line of the file. So blades stay upright on a slope, and what one sees is
 * what is solid.
 */
export function layGround(map: GameSideMap, sheet: Sheet, name = map.name): LaidGround {
  const fine = 1 / gameSideScale(map), width = Math.round(map.size[0] * fine), height = Math.round(map.size[1] * fine), next = chance(`${map.look ?? ''} ${name}`);
  const scaled = ([x, y]: GameSidePoint): GameSidePoint => [Math.round(x * fine), y * fine];
  const runs = stretches(map.ground.map(line => line.map(scaled)), width).map(one => lay(one, sheet, next)).sort((a, b) => mean(b.line) - mean(a.line));
  const still = (map.ledges ?? []).filter(ledge => !ledge.moves).map(ledge => ({ ...ledgeStrip(ledge, sheet, fine, next), at: scaled(ledge.at) }));
  // The upper edge of the ground, for shade and mist.
  const top = new Float32Array(width).fill(NaN);
  for (const { x0, line } of runs) line.forEach((y, i) => { const x = x0 + i; if (x >= 0 && x < width && !(top[x]! < y)) top[x] = y; });
  const props = (map.things ?? []).filter(thing => !thing.hangs).flatMap(thing => { const floor = gameSideFloor(map, thing.at); return floor === null ? [] : [{ x: thing.at[0] * fine, y: floor * fine, wide: thing.size[0] * fine * 0.45 }]; });

  const ground: Part[] = [], front: Part[] = [];
  for (let from = 0; from < width; from += PART - LAP) {
    const wide = Math.min(PART, width - from), canvas = new Float32Array(wide * height * 4), band = new Float32Array(wide * height);
    const over = (x: number, y: number, pixel: Float32Array) => {
      if (pixel[3]! <= 0 || x < 0 || y < 0 || x >= wide || y >= height) return;
      const i = (y * wide + x) * 4, rest = 1 - pixel[3]! / 255;
      for (let c = 0; c < 4; c++) canvas[i + c] = pixel[c]! + canvas[i + c]! * rest;
    };
    /** Rows just at the feet, which are drawn once more over whoever walks there. */
    const feet = (x: number, floor: number) => { for (let y = Math.max(0, Math.floor(floor - 10)); y <= Math.min(height - 1, floor + 7); y++) band[y * wide + x] = Math.max(band[y * wide + x]!, clamp((floor + 6 - y) / 4) * clamp((y - floor + 9) / 5)); };
    const pixel = new Float32Array(4);
    for (const run of runs) for (let x = Math.max(from, run.x0); x < Math.min(from + wide, run.x0 + run.line.length); x++) {
      for (let y = Math.max(0, Math.floor(run.line[x - run.x0]! - run.walk)); y < height; y++) { sample(run, x - run.x0, y, sheet.deep, pixel); over(x - from, y, pixel); }
    }
    for (let x = 0; x < wide; x++) if (!Number.isNaN(top[from + x]!)) feet(x, top[from + x]!);
    for (const { strip: { width: w, height: h, data }, walk, inset, at: [left, floor] } of still) {
      const x0 = left - inset - from, y0 = floor - walk;
      if (x0 >= wide || x0 + w <= 0) continue;
      for (let y = Math.max(0, Math.ceil(y0)); y < Math.min(height, y0 + h - 1); y++) for (let x = Math.max(0, -x0); x < Math.min(w, wide - x0); x++) { between(data, w, h, x, y - y0, pixel); over(x0 + x, y, pixel); }
      for (let x = Math.max(0, x0 + inset); x < Math.min(wide, x0 + w - inset); x++) feet(x, floor);
    }
    shade(canvas, wide, height, from, map, fine, top, props);
    const part = (data: Float32Array): Part[] => split(data, wide, height).map(({ left, top: up, width: w, height: h, pixels }) => ({ left: (from + left) / fine, top: up / fine, width: w / fine, height: h / fine, pixels }));
    ground.push(...part(canvas));
    front.push(...part(canvas.map((value, i) => value * band[i >> 2]!)));
    if (from + wide >= width) break;
  }
  const ledges = Object.fromEntries((map.ledges ?? []).filter(ledge => ledge.moves).map(ledge => {
    const { strip, walk, inset } = ledgeStrip(ledge, sheet, fine, next);
    return [ledge.id, { left: -inset / fine, top: -walk / fine, width: strip.width / fine, height: strip.height / fine, pixels: plain(Float32Array.from(strip.data), strip.width, strip.height) }];
  }));
  return { ground, front, ledges, mist: map.mist ? mistOf(map, name, fine, top, height) : [] };
}

const mean = (line: Float32Array) => line.reduce((sum, y) => sum + y, 0) / line.length;

interface Stretch { points: GameSidePoint[]; left: boolean; right: boolean; footLeft: number | null; footRight: number | null }

/** Cuts each line at its walls. The upper ground has the wall, and the lower one goes on a little behind it. */
function stretches(ground: GameSidePoint[][], width: number): Stretch[] {
  const found: Stretch[] = [];
  for (const line of ground) {
    const spans: GameSidePoint[][] = [[line[0]!]];
    for (let i = 1; i < line.length; i++) if (line[i]![0] === line[i - 1]![0]) spans.push([line[i]!]); else spans.at(-1)!.push(line[i]!);
    // Rounding to the pixels of the painting can leave a span without a width.
    const wide = spans.filter(span => span.at(-1)![0] > span[0]![0]);
    wide.forEach((span, i) => {
      const before = wide[i - 1], after = wide[i + 1], [x0, y0] = span[0]!, [x1, y1] = span.at(-1)!, points = [...span];
      const wallLeft = before && before.at(-1)![1] > y0, wallRight = after && after[0]![1] > y1;
      // It ends inside the wall of its neighbour, never past the far side of it.
      if (before && !wallLeft) points.unshift([x0 - Math.min(BEHIND, x0 - before[0]![0] - 10), y0]);
      if (after && !wallRight) points.push([x1 + Math.min(BEHIND, after.at(-1)![0] - x1 - 10), y1]);
      found.push({ points, left: before ? Boolean(wallLeft) : x0 > 0, right: after ? Boolean(wallRight) : x1 < width, footLeft: wallLeft ? before.at(-1)![1] : null, footRight: wallRight ? after[0]![1] : null });
    });
  }
  return found;
}

function lay({ points, left, right, footLeft, footRight }: Stretch, { blocks }: Sheet, next: () => number): Run {
  const x0 = points[0]![0], length = Math.max(1, points.at(-1)![0] - x0), exact = new Float32Array(length);
  for (let i = 0, p = 1; i < length; i++) {
    while (p < points.length - 1 && points[p]![0] <= x0 + i) p++;
    const [a, b] = points[p - 1]!, [c, d] = points[p]!;
    exact[i] = b + (d - b) * clamp((x0 + i - a) / Math.max(1, c - a));
  }
  // Ground that bends sharply looks folded.
  const line = smooth(exact, length, 1, Math.min(14, length / 8), 'x');
  // Corners are a little round.
  const round = (i: number) => 5 * clamp(1 - i / 26) ** 2.2;
  for (let i = 0; i < length; i++) line[i]! += (left ? round(i) : 0) + (right ? round(length - 1 - i) : 0);
  const pick = () => blocks[Math.floor(next() * blocks.length)]!, end = CAP + SHARED;
  const capLeft = (block: SheetPiece) => columns(block, block.solid[0], block.solid[0] + end), capRight = (block: SheetPiece) => columns(block, block.solid[1] - end, block.solid[1]);
  // At the edge of the place every map of this look goes through the same column, so one leads into the next.
  const cut = blocks[0]!, at = Math.floor(cut.width / 2);
  const strip = quilt(length, {
    from: blocks.map(block => columns(block, block.solid[0] + CAP, block.solid[1] - CAP)), shared: SHARED, span: [380, 700], next,
    first: left ? capLeft(pick()) : columns(cut, at, at + end), last: right ? capRight(pick()) : columns(cut, at - end, at),
  });
  return { x0, line, strip, walk: cut.walk, left, right, footLeft, footRight };
}

function between(data: Strip['data'], width: number, height: number, x: number, y: number, out: Float32Array): void {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  out.fill(0);
  for (const [dx, sx] of [[0, 1 - fx], [1, fx]] as const) for (const [dy, sy] of [[0, 1 - fy], [1, fy]] as const) {
    const px = x0 + dx, py = y0 + dy, share = sx * sy;
    if (!share || px < 0 || py < 0 || px >= width || py >= height) continue;
    const i = (py * width + px) * 4;
    for (let c = 0; c < 4; c++) out[c]! += data[i + c]! * share;
  }
}

const ease = (value: number) => value * value * (3 - 2 * value);
/** How far a cliff side steps back at this height, so that it is no ruled line. */
const stepBack = (y: number, seed: number) => 3.5 * Math.sin(y / 37 + seed) + 2.5 * Math.sin(y / 17 + 2 * seed) + 1.5 * Math.sin(y / 8 + 3 * seed) + 7.5;

/** One pixel of a stretch: from its strip where that reaches, and the dark of the deep below. */
function sample({ line, strip: { width, height, data }, walk, left, right, footLeft, footRight }: Run, i: number, y: number, deep: Sheet['deep'], out: Float32Array): void {
  const row = y - line[i]! + walk, last = width - 1 - i;
  const u = i - (left ? stepBack(y, 1) * clamp(1 - i / 120) : 0) + (right ? stepBack(y, 4) * clamp(1 - last / 120) : 0);
  between(data, width, height, u, Math.min(row, height - 1), out);
  const dark = clamp((row - (height - FADE)) / (FADE - 1)) * Math.min(left ? clamp((i - SIDE) / 20) : 1, right ? clamp((last - SIDE) / 20) : 1);
  if (dark > 0) for (let c = 0; c < 3; c++) out[c]! += (deep[c]! * out[3]! / 255 - out[c]!) * dark;
  // In front of lower ground the wall melts into the same earth.
  for (const [foot, far] of [[footLeft, i], [footRight, last]] as const) if (foot !== null && y > foot + ROOT) {
    const stays = 1 - clamp((y - foot - ROOT) / 60) * (1 - ease(clamp((far - 10) / MELT)));
    for (let c = 0; c < 4; c++) out[c]! *= stays;
  }
}

/** A ledge of any width from the painted ones: the nearest that is wider is shortened in its middle, and a long one goes on. */
function ledgeStrip({ width }: GameSideLedge, { ledges }: Sheet, fine: number, next: () => number): { strip: Strip; walk: number; inset: number } {
  const wanted = Math.round(width * fine), by = [...ledges].sort((a, b) => long(a) - long(b)), piece = by.find(one => long(one) >= wanted) ?? by.at(-1)!, inset = Math.min(20, piece.solid[0], piece.width - piece.solid[1]);
  const from = piece.solid[0] - inset, to = piece.solid[1] + inset, half = (to - from) >> 1, shared = 60;
  return { walk: piece.walk, inset, strip: quilt(Math.max(24, wanted + inset * 2), { from: [columns(piece, from + half - Math.min(half - 40, 150), from + half + Math.min(half - 40, 150))], first: columns(piece, from, from + half), last: columns(piece, to - half, to), shared, span: [140, 220], next }) };
}
const long = ({ solid }: SheetPiece) => solid[1] - solid[0];

/** Goes on with the last known height where there is no ground. */
function filled(top: Float32Array): Float32Array {
  const out = Float32Array.from(top);
  for (let x = 1; x < out.length; x++) if (Number.isNaN(out[x]!)) out[x] = out[x - 1]!;
  for (let x = out.length - 2; x >= 0; x--) if (Number.isNaN(out[x]!)) out[x] = out[x + 1]!;
  return out;
}

/** Light from the file, shadows under what stands there, and calm towards the bottom, so that the way itself reads first. */
function shade(canvas: Float32Array, wide: number, height: number, from: number, map: GameSideMap, fine: number, top: Float32Array, props: ReadonlyArray<{ x: number; y: number; wide: number }>): void {
  const step = 8, across = Math.ceil(wide / step) + 2, down = Math.ceil(height / step) + 2, lights = new Float32Array(across * down * 3);
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) lights.set(gameSideLight(map, (from + i * step) / fine, j * step / fine), (j * across + i) * 3);
  // How deep something lies is told from the ground around it. A wall would draw a line down through the earth otherwise.
  const above = smooth(filled(top), top.length, 1, 45, 'x'), near = props.filter(({ x, wide: w }) => x + w * 3 > from && x - w * 3 < from + wide);
  for (let y = 0; y < height; y++) for (let x = 0; x < wide; x++) {
    const p = (y * wide + x) * 4;
    if (!canvas[p + 3]) continue;
    let by = 1 - 0.45 * clamp((y - above[from + x]! - 70) / 230);
    for (const prop of near) if (y > prop.y - 14 && y < prop.y + 34) by *= 1 - 0.45 * Math.exp(-(((from + x - prop.x) / prop.wide) ** 2)) * clamp(1 - (y - prop.y) / 34);
    const i = Math.floor(x / step), j = Math.floor(y / step), fx = x / step - i, fy = y / step - j, q = (j * across + i) * 3;
    for (let c = 0; c < 3; c++) {
      const light = (lights[q + c]! * (1 - fx) + lights[q + 3 + c]! * fx) * (1 - fy) + (lights[q + across * 3 + c]! * (1 - fx) + lights[q + across * 3 + 3 + c]! * fx) * fy;
      canvas[p + c] = Math.min(canvas[p + 3]!, canvas[p + c]! * light * by);
    }
  }
}

/** Mist stands in the gaps and a little at the foot of everything. It is soft, so few pixels are enough. */
function mistOf(map: GameSideMap, name: string, fine: number, top: Float32Array, height: number): Part[] {
  const step = 4, wide = Math.ceil(top.length / step), high = Math.ceil(height / step), [red, green, blue] = hexRgb(map.mist!), level = new Float32Array(wide), gap = new Float32Array(wide);
  for (let i = 0; i < wide; i++) { const y = top[Math.min(top.length - 1, i * step)]!; level[i] = y; gap[i] = Number.isNaN(y) ? 1 : 0; }
  // Over a gap it lies between the heights of both sides.
  for (let i = 0; i < wide; i++) if (gap[i]) {
    let a = i, b = i;
    while (a > 0 && gap[a]) a--;
    while (b < wide - 1 && gap[b]) b++;
    const from = gap[a] ? level[b]! : level[a]!, to = gap[b] ? from : level[b]!;
    for (let k = a + 1; k < b || (k === b && gap[b]); k++) level[k] = (Number.isNaN(from) ? to : from) + ((Number.isNaN(to) ? from : to) - (Number.isNaN(from) ? to : from)) * (k - a) / Math.max(1, b - a);
    if (gap[a]) level[a] = level[a + 1]!;
    i = b;
  }
  const soft = smooth(gap, wide, 1, 38 / step, 'x'), line = smooth(level.map(y => Number.isNaN(y) ? height * 0.75 : y), wide, 1, 60 / step, 'x'), next = chance(name), noise = smooth(smooth(Float32Array.from({ length: wide * high }, () => next() - 0.5), wide, high, 11, 'x'), wide, high, 11, 'y');
  const most = noise.reduce((value, one) => Math.max(value, Math.abs(one)), 1e-6), parts: Part[] = [];
  for (let from = 0; from < wide; from += PART) {
    const w = Math.min(PART, wide - from), data = new Uint8ClampedArray(w * high * 4);
    for (let y = 0; y < high; y++) for (let x = 0; x < w; x++) {
      const i = from + x, rise = clamp((y * step - line[i]! + 130) / Math.max(120, Math.min(290, height - line[i]! + 130))) ** 1.3;
      data.set([red, green, blue, 255 * rise * (0.8 + 0.25 * noise[y * wide + i]! / most) * (0.1 + 0.75 * soft[i]!)], (y * w + x) * 4);
    }
    parts.push({ left: from * step / fine, top: 0, width: w * step / fine, height: high * step / fine, pixels: { width: w, height: high, data } });
  }
  return parts;
}

/** Plain RGBA, as files have it. */
function plain(data: Float32Array, width: number, height: number): Part['pixels'] {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < out.length; i += 4) { const alpha = data[i + 3]!; if (alpha > 0) for (let c = 0; c < 4; c++) out[i + c] = c === 3 ? alpha : data[i + c]! * 255 / alpha; }
  return { width, height, data: out };
}

/** Only the rows that show anything, in pieces no higher than a texture may be. */
function split(data: Float32Array, width: number, height: number): Array<{ left: number; top: number; width: number; height: number; pixels: Part['pixels'] }> {
  let first = height, last = -1, left = width, right = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3]! > 1) { first = Math.min(first, y); last = y; left = Math.min(left, x); right = Math.max(right, x); }
  const parts = [], wide = right - left + 1;
  for (let y = first; y <= last; y += PART - LAP) {
    const high = Math.min(PART, last + 1 - y), piece = new Float32Array(wide * high * 4);
    for (let row = 0; row < high; row++) piece.set(data.subarray(((y + row) * width + left) * 4, ((y + row) * width + left + wide) * 4), row * wide * 4);
    parts.push({ left, top: y, width: wide, height: high, pixels: plain(piece, wide, high) });
    if (y + high > last) break;
  }
  return parts;
}
