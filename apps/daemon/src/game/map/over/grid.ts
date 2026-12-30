import { gameMapPlace, type GameMapPin, type GameOverPoint } from '@openpixo/contracts';
import { median, sample, smoothed, type Painting } from './painting.js';

/** From a place in the grid to the painting. */
export type Place = (x: number, z: number) => GameOverPoint;
export interface Cells { wide: number; deep: number }

/** The grid as the named points say it, before anybody looks at the painting. `diamond`: seen by an isometric camera. */
export function gridFromPoints(pins: readonly GameMapPin[], diamond: boolean): Place {
  const first = pins[0]!, last = pins.at(-1)!;
  if (pins.length === 2) {
    const [dx, dz] = [last.cell[0] - first.cell[0], last.cell[1] - first.cell[1]], [px, py] = [last.at[0] - first.at[0], last.at[1] - first.at[1]];
    const [a, b] = diamond ? [px / (dx - dz), py / (dx + dz)] : [px / dx, py / dz];
    if (![a, b].every(Number.isFinite) || !a || !b) throw new Error(diamond ? 'Two points only tell the grid when they are not right above or beside each other. Name a third corner' : 'Two points only tell the grid when they are opposite corners. Name a third corner');
    return (x, z) => { const [u, v] = [x - first.cell[0], z - first.cell[1]]; return diamond ? [first.at[0] + (u - v) * a, first.at[1] + (u + v) * b] : [first.at[0] + u * a, first.at[1] + v * b]; };
  }
  // Four corners of a board that is seen at an angle are no parallelogram. An isometric camera shows one always.
  const [xs, ys] = [flatFit(pins, 0), flatFit(pins, 1)], even: Place = (x, z) => [xs[0]! * x + xs[1]! * z + xs[2]!, ys[0]! * x + ys[1]! * z + ys[2]!];
  const side = Math.min(Math.hypot(xs[0]!, ys[0]!), Math.hypot(xs[1]!, ys[1]!)), off = Math.max(...pins.map(({ cell, at }) => { const [x, y] = even(...cell); return Math.hypot(x - at[0], y - at[1]); }));
  // Points read off by eye are a little beside each other. Only more than that is a far end drawn smaller.
  if (diamond || pins.length < 4 || off < side * 0.3) return even;
  const rows: number[][] = [], values: number[] = [];
  for (const { cell: [x, z], at: [px, py] } of pins) { rows.push([x, z, 1, 0, 0, 0, -x * px, -z * px], [0, 0, 0, x, z, 1, -x * py, -z * py]); values.push(px, py); }
  const h = leastSquares(rows, values);
  return (x, z) => { const w = h[6]! * x + h[7]! * z + 1; return [(h[0]! * x + h[1]! * z + h[2]!) / w, (h[3]! * x + h[4]! * z + h[5]!) / w]; };
}
const flatFit = (pins: readonly GameMapPin[], n: 0 | 1): number[] => leastSquares(pins.map(({ cell }) => [cell[0], cell[1], 1]), pins.map(({ at }) => at[n]));

export function leastSquares(rows: readonly number[][], values: readonly number[]): number[] {
  const n = rows[0]!.length, m = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => rows.reduce((sum, row) => sum + row[i]! * row[j]!, 0)), rows.reduce((sum, row, r) => sum + row[i]! * values[r]!, 0)]);
  for (let i = 0; i < n; i++) {
    const best = m.slice(i).reduce((top, row, r) => Math.abs(row[i]!) > Math.abs(m[top]![i]!) ? r + i : top, i);
    [m[i], m[best]] = [m[best]!, m[i]!];
    if (Math.abs(m[i]![i]!) < 1e-9) throw new Error('These points do not tell a grid. Name corners that lie far apart, not on one line');
    for (let r = 0; r < n; r++) if (r !== i) { const by = m[r]![i]! / m[i]![i]!; for (let c = i; c <= n; c++) m[r]![c]! -= by * m[i]![c]!; }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/** How much of a thin line runs through each spot of the floor as it lies in the grid, 0 to 1, for lines of constant x and of constant z. */
export interface Lines { k: number; /** So many pixels are looked at past each side, where the outermost lines have their other half. */ pad: number; x: Float32Array; z: Float32Array; width: number; height: number }
const PAST = 0.3;
const padOf = (k: number) => Math.round(k * PAST);
type Look = { dark: boolean; thick: number };
/** Joints are darker or lighter than the tiles, and thin or broad. */
const LOOKS: Look[] = [0.035, 0.08].flatMap(thick => [{ dark: true, thick }, { dark: false, thick }]);
type Lift = (x: number, z: number) => number | null;
const detail = (place: Place, cells: Cells) => Math.round(Math.min(48, Math.max(20, stepOf(place, cells) * 0.75), 2600 / Math.max(cells.wide, cells.deep)));

/** The painting as if one looked straight down on the grid, `k` pixels for a cell. NaN is what nobody should look at. */
function flattened({ gray, width, height }: Painting, place: Place, { wide, deep }: Cells, k: number, lift: Lift): Float32Array {
  const pad = padOf(k), across = wide * k + 2 * pad, down = deep * k + 2 * pad, out = new Float32Array(across * down).fill(NaN), held = (n: number, most: number) => Math.min(most - 1, Math.max(0, Math.floor((n - pad) / k)));
  for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
    const up = lift(held(i, wide), held(j, deep));
    if (up === null) continue;
    const [px, py] = place((i - pad + 0.5) / k, (j - pad + 0.5) / k);
    // A joint in the shade is as much darker than its tiles as one in the light, not by as many steps.
    out[j * across + i] = 70 * Math.log(1 + sample(gray, width, height, px, py - up) / 20);
  }
  return out;
}

function linesOf(flat: Float32Array, { wide, deep }: Cells, k: number, { dark, thick }: Look, strict = false): Lines {
  const pad = padOf(k), width = wide * k + 2 * pad, height = deep * k + 2 * pad, h = Math.max(1, Math.round(thick * k)), along = Math.max(2, Math.round(k * 0.15));
  const one = (down: boolean): Float32Array => {
    // A joint is darker, or lighter, than what lies on both sides of it.
    const calm = h > 1 ? smoothed(flat, width, height, h >> 1, down) : flat, raw = new Float32Array(flat.length).fill(NaN), step = down ? width : 1;
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const n = down ? j : i;
      if (n < h || n >= (down ? height : width) - h) continue;
      const at = j * width + i, v = (calm[at - h * step]! + calm[at + h * step]!) / 2 - calm[at]!;
      raw[at] = dark ? v : -v;
    }
    const line = smoothed(raw, width, height, along, !down), known: number[] = [];
    for (let i = 0; i < line.length; i += 3) if (line[i] === line[i]) known.push(Math.abs(line[i]!));
    const usual = Math.max(median(known) * 1.48, 0.6), across = Math.ceil(width / k), noise = new Float32Array(across * Math.ceil(height / k));
    // Ripples and foliage are full of short lines. Only what stands out from them counts there.
    for (let n = 0; n < noise.length; n++) {
      if (!strict) { noise[n] = usual; continue; }
      const near: number[] = [], left = n % across * k, top = Math.floor(n / across) * k;
      for (let j = top; j < Math.min(height, top + k); j += 2) for (let i = left; i < Math.min(width, left + k); i += 2) { const v = line[j * width + i]!; if (v === v) near.push(Math.abs(v)); }
      noise[n] = Math.max(usual, near.length > 20 ? median(near) * 1.48 : 0);
    }
    return line.map((v, i) => { const loud = noise[Math.floor(Math.floor(i / width) / k) * across + Math.floor(i % width / k)]!; return v === v ? Math.min(1, Math.max(0, (v - 2 * loud) / (4 * loud))) : NaN; });
  };
  return { k, pad, width, height, x: one(false), z: one(true) };
}

/** How one family of lines has to be moved so that its lines fall on whole numbers: `(1 + a) * A + b * B + c`, measured from the middle. */
interface Shift { a: number; b: number; c: number; score: number }

/** A comb is laid over the lines in every way the named points allow, and the one that finds most of them stays. */
function comb(lines: Lines, ofX: boolean, { wide, deep }: Cells, span: number, fine: number): Shift {
  const { k, pad: past } = lines, halfA = (ofX ? wide : deep) / 2, halfB = (ofX ? deep : wide) / 2, nA = halfA * 2 * k + 2 * past, nB = halfB * 2 * k + 2 * past, plane = ofX ? lines.x : lines.z, stepA = ofX ? 1 : lines.width, stepB = ofX ? lines.width : 1;
  const middle = halfA % 1, pad = Math.ceil(span * k) + 4, long = nA + pad * 2, sum = new Float64Array(long), count = new Float64Array(long);
  let best: Shift = { a: 0, b: 0, c: 0, score: -1 };
  const range = (most: number, step: number) => { const n = Math.round(most / step); return Array.from({ length: 2 * n + 1 }, (_, i) => (i - n) * step); };
  const teeth = Array.from({ length: Math.ceil(halfA * 2) + 5 }, (_, i) => i - Math.ceil(halfA) - 2 + middle);
  const tilts = range(span / halfB, fine / halfB), sizes = range(span / halfA, fine / halfA), shifts = range(Math.min(span, 0.5), fine);
  for (const b of tilts) {
    sum.fill(0); count.fill(0);
    let all = 0, there = 0;
    for (let j = 0; j < nB; j++) {
      const move = Math.round(b * ((j - past + 0.5) / k - halfB) * k) + pad;
      for (let i = 0; i < nA; i++) { const v = plane[j * stepB + i * stepA]!; if (v === v) { sum[i + move]! += v; count[i + move]!++; all += v; there++; } }
    }
    if (!there) return best;
    const mean = all / there;
    for (const a of sizes) for (const c of shifts) {
      let on = 0, n = 0, hit = 0;
      for (const tooth of teeth) {
        const at = Math.round(((tooth - c) / (1 + a) + halfA) * k + past - 0.5) + pad;
        if (at < pad + 1 || at >= long - pad - 1) continue;
        const looked = count[at]! + (count[at - 1]! + count[at + 1]!) / 2;
        if (looked < k / 2) continue;
        on += sum[at]! + (sum[at - 1]! + sum[at + 1]!) / 2; n += looked; hit++;
      }
      if (!hit) continue;
      // Of two that find as much, the one nearer to the named points is meant.
      const score = (on / n - mean) * Math.sqrt(Math.min(1, hit / 3)) * (1 - 0.25 * (Math.abs(a) * halfA + Math.abs(b) * halfB + Math.abs(c)));
      if (score > best.score) best = { a, b, c, score };
    }
  }
  return best;
}

/** How far beside each line of the grid a second one runs that is as strong, in cells, or 0. */
function twin(lines: Lines, ofX: boolean): number {
  const { k, pad, width, height } = lines, plane = ofX ? lines.x : lines.z, long = ofX ? width : height, wide = ofX ? height : width, reach = Math.round(k * 0.26), sum = new Float64Array(2 * reach + 1), count = new Float64Array(2 * reach + 1);
  for (let line = pad; line < long; line += k) for (let r = -reach; r <= reach; r++) {
    const at = line + r;
    if (at < 0 || at >= long) continue;
    for (let n = 0; n < wide; n++) { const v = plane[ofX ? n * width + at : at * width + n]!; if (v === v) { sum[r + reach]! += v; count[r + reach]!++; } }
  }
  const mean = sum.map((v, i) => count[i] ? v / count[i]! : 0), peaks = [...mean.keys()].filter(i => mean[i]! >= (mean[i - 1] ?? 0) && mean[i]! > (mean[i + 1] ?? 0)).sort((a, b) => mean[b]! - mean[a]!), first = peaks[0], second = peaks.find(i => first !== undefined && Math.abs(i - first) >= k * 0.06);
  return first !== undefined && second !== undefined && mean[second]! > mean[first]! * 0.6 && mean[Math.round((first + second) / 2)]! < mean[second]! * 0.5 ? Math.abs(first - second) / k : 0;
}

/** The same grid with both families of its lines moved. */
function moved(place: Place, x: Shift, z: Shift, { wide, deep }: Cells): Place {
  const [mx, mz] = [wide / 2, deep / 2], [m00, m01, m10, m11] = [1 + x.a, x.b, z.b, 1 + z.a], det = m00 * m11 - m01 * m10;
  return (cx, cz) => { const [p, q] = [cx - mx - x.c, cz - mz - z.c]; return place(mx + (m11 * p - m01 * q) / det, mz + (m00 * q - m10 * p) / det); };
}

export interface LaidGrid extends Seen { nodes: GameOverPoint[][] }
/** How well a grid fits the painted lines. */
export interface Seen {
  /** The painted lines around the finished grid. */
  lines: Lines;
  /** Share of the edges between tiles that are painted, and what a grid that lies half a tile off would find by chance. */
  seen: number;
  chance: number;
}

const REACH = 0.3, LEAST = 0.12;

/**
 * Lays a grid on the painted tiles. The points only have to be right to half a tile: the painting's own joints say the
 * rest, first for the whole grid and then for each corner, because no painter draws all tiles alike.
 * `lift` is how far up a cell lies in the painting, in pixels, or null where nothing should be read.
 */
export function layGrid(painting: Painting, start: Place, cells: Cells, lift: Lift = () => 0): LaidGrid {
  const { wide } = cells, k = detail(start, cells), flat = flattened(painting, start, cells, k, lift);
  let place = start, look = LOOKS[0]!, best = -1;
  let shift: [Shift, Shift] | undefined;
  for (const one of LOOKS) {
    const lines = linesOf(flat, cells, k, one), x = comb(lines, true, cells, 0.6, 0.05), z = comb(lines, false, cells, 0.6, 0.05), score = Math.max(0, x.score) + Math.max(0, z.score) + Math.min(x.score, z.score);
    if (score > best) { best = score; look = one; shift = [x, z]; }
  }
  if (shift) place = moved(place, ...shift, cells);
  const closer = (span: number, fine: number) => {
    const lines = linesOf(flattened(painting, place, cells, k, lift), cells, k, look);
    place = moved(place, comb(lines, true, cells, span, fine), comb(lines, false, cells, span, fine), cells);
  };
  closer(0.25, 0.025);
  // A broad gap between two tiles has an outline on both sides. The grid belongs in its middle and not on one of them.
  const near = linesOf(flattened(painting, place, cells, k, lift), cells, k, look), twins = [twin(near, true), twin(near, false)];
  if (twins.every(Boolean)) { look = { dark: !look.dark, thick: Math.max(0.035, (twins[0]! + twins[1]!) / 4) }; closer(0.25, 0.025); }
  closer(0.12, 0.015);
  let nodes = corners(place, cells);
  for (let turn = 0; turn < 2; turn++) {
    const now = between(nodes), lines = linesOf(flattened(painting, now, cells, k, lift), cells, k, look);
    const x = bent(lines, true, cells), z = bent(lines, false, cells);
    nodes = nodes.map((row, j) => row.map((_, i) => now(i + x[j * (wide + 1) + i]!, j + z[j * (wide + 1) + i]!)));
  }
  nodes = settled(nodes, place, linesOf(flattened(painting, between(nodes), cells, k, lift), cells, k, look), cells);
  const bend = seenAt(painting, nodes, cells, lift), plain = seenAt(painting, corners(place, cells), cells, lift);
  // Where straight lines find as much, the painter drew straight ones.
  return plain.seen >= bend.seen - 0.03 ? { nodes: corners(place, cells), ...plain } : { nodes, ...bend };
}

/** Behind a counter and on a shelf there are lines too, and none of them is a joint. There the grid goes on as the painted tiles around it say. */
function settled(nodes: GameOverPoint[][], place: Place, lines: Lines, cells: Cells): GameOverPoint[][] {
  const { wide, deep } = cells, across = wide + 1, tiles = edgesSeen(lines, cells).map(edges => { const known = edges.filter(v => v === v); return known.length ? known.reduce((sum, v) => sum + v, 0) / known.length : 0; });
  const weight = Float64Array.from({ length: across * (deep + 1) }, (_, n) => {
    const x = n % across, z = Math.floor(n / across), beside = [[x - 1, z - 1], [x, z - 1], [x - 1, z], [x, z]].flatMap(([i, j]) => i! < 0 || j! < 0 || i! >= wide || j! >= deep ? [] : [tiles[j! * wide + i!]!]);
    const good = beside.filter(v => v >= 0.7).length / beside.length;
    return good >= 0.5 ? 3 * good : 0;
  });
  if (weight.filter(Boolean).length < 4) return nodes;
  const [byX, byY] = ([0, 1] as const).map(n => calmed(Float64Array.from(weight, (_, i) => nodes[Math.floor(i / across)]![i % across]![n] - place(i % across, Math.floor(i / across))[n]), weight, across, deep + 1)) as [Float64Array, Float64Array];
  return nodes.map((row, z) => row.map((_, x): GameOverPoint => { const [px, py] = place(x, z), i = z * across + x; return [px + byX[i]!, py + byY[i]!]; }));
}
/** How much of a grid is painted where it lies, and half a tile beside it. */
export function seenAt(painting: Painting, nodes: GameOverPoint[][], cells: Cells, lift: Lift = () => 0): Seen {
  const place = between(nodes), k = detail(place, cells), on = flattened(painting, place, cells, k, lift), off = flattened(painting, aside(place), cells, k, lift);
  return LOOKS.map((look): Seen => { const lines = linesOf(on, cells, k, look, true); return { lines, seen: share(edgesSeen(lines, cells)), chance: share(edgesSeen(linesOf(off, cells, k, look, true), cells)) }; })
    .reduce((most, one) => one.seen - one.chance > most.seen - most.chance ? one : most);
}
const aside = (place: Place): Place => (x, z) => place(x + 0.5, z + 0.5);
export const between = (nodes: GameOverPoint[][]): Place => (x, z) => gameMapPlace({ nodes }, [x, z]);
export const corners = (place: Place, { wide, deep }: Cells): GameOverPoint[][] => Array.from({ length: deep + 1 }, (_, z) => Array.from({ length: wide + 1 }, (_, x) => place(x, z)));
/** How long the side of a cell is in the middle of the grid, in pixels. */
export function stepOf(place: Place, { wide, deep }: Cells): number {
  const [x, z] = [wide / 2, deep / 2], o = place(x - 0.5, z - 0.5), a = place(x + 0.5, z - 0.5), b = place(x - 0.5, z + 0.5);
  return (Math.hypot(a[0] - o[0], a[1] - o[1]) + Math.hypot(b[0] - o[0], b[1] - o[1])) / 2;
}

/** How far each corner lies from its painted line, in cells. Corners without one go along with their neighbours. */
function bent(lines: Lines, ofX: boolean, { wide, deep }: Cells): Float64Array {
  const { k, pad, width, height } = lines, plane = ofX ? lines.x : lines.z, across = wide + 1, count = across * (deep + 1), far = new Float64Array(count), weight = new Float64Array(count), reach = Math.round(REACH * k);
  for (let j = 0; j <= deep; j++) for (let i = 0; i <= wide; i++) {
    const [line, beside] = ofX ? [i, j] : [j, i], from = Math.max(0, Math.round((beside - 0.6) * k) + pad), to = Math.min(ofX ? height : width, Math.round((beside + 0.6) * k) + pad), long = ofX ? width : height, found = new Float64Array(2 * reach + 1);
    for (let r = -reach; r <= reach; r++) {
      const at = line * k + pad + r;
      if (at < 0 || at >= long) continue;
      let sum = 0;
      for (let n = from; n < to; n++) { const v = plane[ofX ? n * width + at : at * width + n]!; if (v === v) sum += v; }
      found[r + reach] = sum / (1.2 * k);
    }
    let top = 0;
    const calm = found.map((v, r) => (v * 2 + (found[r - 1] ?? 0) + (found[r + 1] ?? 0)) / 4);
    calm.forEach((v, r) => { if (v > calm[top]!) top = r; });
    far[j * across + i] = (top - reach + 0.5) / k; weight[j * across + i] = Math.max(0, calm[top]! - LEAST);
  }
  let out = calmed(far, weight, across, deep + 1);
  // The edge of a wall beside a joint is no joint: what stands out from its neighbours does not count.
  const kept = weight.map((w, n) => Math.abs(far[n]! - out[n]!) > 0.12 ? 0 : w);
  out = calmed(far, kept, across, deep + 1);
  return out;
}

/** Each value follows what was found there, and its neighbours the more, the less was found. */
function calmed(found: Float64Array, weight: Float64Array, across: number, down: number): Float64Array {
  let now = new Float64Array(found.length);
  const pull = 0.15;
  for (let turn = 0; turn < 300; turn++) {
    const next = new Float64Array(found.length);
    for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
      const n = j * across + i;
      let sum = 0, count = 0;
      if (i) { sum += now[n - 1]!; count++; } if (i < across - 1) { sum += now[n + 1]!; count++; } if (j) { sum += now[n - across]!; count++; } if (j < down - 1) { sum += now[n + across]!; count++; }
      next[n] = (weight[n]! * found[n]! + pull * sum) / (weight[n]! + pull * count);
    }
    now = next;
  }
  return now;
}

/** For each cell how much of its four edges is painted: along -z, +z, -x, +x. NaN where nobody looked. */
export function edgesSeen(lines: Lines, { wide, deep }: Cells): Array<[number, number, number, number]> {
  const { k, pad, width, height } = lines, near = Math.max(1, Math.round(k * 0.07));
  const along = (ofX: boolean, line: number, beside: number): number => {
    let hit = 0, count = 0;
    for (let n = Math.round((beside + 0.12) * k) + pad; n < (beside + 0.88) * k + pad; n++) {
      let top = NaN;
      for (let r = -near; r < near; r++) {
        const at = line * k + pad + r;
        if (at < 0 || at >= (ofX ? width : height)) continue;
        const v = ofX ? lines.x[n * width + at]! : lines.z[at * width + n]!;
        if (v === v) top = top === top ? Math.max(top, v) : v;
      }
      if (top === top) { count++; if (top > 0.3) hit++; }
    }
    return count > k * 0.3 ? hit / count : NaN;
  };
  return Array.from({ length: wide * deep }, (_, n) => { const x = n % wide, z = Math.floor(n / wide); return [along(false, z, x), along(false, z + 1, x), along(true, x, z), along(true, x + 1, z)]; });
}
export function share(edges: Array<[number, number, number, number]>): number {
  const all = edges.flat().filter(v => v === v);
  return all.length ? all.filter(v => v > 0.5).length / all.length : 0;
}

/** The height of a cell in the painting: a grid of squares on the floor tells how steeply the camera looks down on it. */
export function heightOf(nodes: GameOverPoint[][]): number {
  const wide = nodes[0]!.length - 1, deep = nodes.length - 1, pins = nodes.flatMap((row, z) => row.map((at, x): GameMapPin => ({ cell: [x, z], at })));
  const [ax, ay] = [flatFit(pins, 0), flatFit(pins, 1)], across = ax[0]! ** 2 + ax[1]! ** 2, down = ay[0]! ** 2 + ay[1]! ** 2;
  return wide && deep ? Math.sqrt(Math.max(0, across - down)) : 0;
}
