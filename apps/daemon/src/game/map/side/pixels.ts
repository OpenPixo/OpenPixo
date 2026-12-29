/** RGBA with the colour already multiplied by its alpha, 0 to 255. So it can be mixed and moved without dark or coloured rims. */
export interface Strip { width: number; height: number; data: Float32Array | Uint8ClampedArray }

export const strip = (width: number, height: number): Strip => ({ width, height, data: new Float32Array(width * height * 4) });
export const clamp = (value: number, least = 0, most = 1): number => value < least ? least : value > most ? most : value;

/** The columns from `left` up to `right`. */
export function columns({ width, height, data }: Strip, left: number, right: number): Strip {
  const out = strip(right - left, height);
  for (let y = 0; y < height; y++) out.data.set(data.subarray((y * width + left) * 4, (y * width + right) * 4), y * out.width * 4);
  return out;
}

/** Half as wide and high, for a quick look. */
export function halved({ width, height, data }: Strip): Strip {
  const out = strip(width >> 1, height >> 1);
  for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) for (let c = 0; c < 4; c++) {
    const i = ((y * 2) * width + x * 2) * 4 + c;
    out.data[(y * out.width + x) * 4 + c] = (data[i]! + data[i + 4]! + data[i + width * 4]! + data[i + width * 4 + 4]!) / 4;
  }
  return out;
}

/** Smooths each row or column of a plane. The border goes on as it is, or round to the other side. */
export function smooth(values: Float32Array, width: number, height: number, sigma: number, along: 'x' | 'y', wrap = false): Float32Array {
  if (sigma <= 0) return values;
  const reach = Math.ceil(sigma * 3), kernel = Array.from({ length: reach + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma))), sum = kernel.reduce((all, one, i) => all + (i ? one * 2 : one), 0);
  const out = new Float32Array(values.length), long = along === 'x' ? width : height, lines = along === 'x' ? height : width, step = along === 'x' ? 1 : width, next = along === 'x' ? width : 1;
  const place = (i: number) => wrap ? ((i % long) + long) % long : i < 0 ? 0 : i >= long ? long - 1 : i;
  for (let line = 0; line < lines; line++) for (let i = 0; i < long; i++) {
    const at = line * next;
    let all = values[at + i * step]! * kernel[0]!;
    for (let k = 1; k <= reach; k++) all += (values[at + place(i - k) * step]! + values[at + place(i + k) * step]!) * kernel[k]!;
    out[at + i * step] = all / sum;
  }
  return out;
}

/**
 * What a cut costs at each pixel: how much two strips differ there, a little smoothed so that a single pixel decides
 * nothing. Much in one place costs far more than a little in many. Added up as they are, the short way through an iron
 * ring in a wall was cheaper than the long one round it, and half a ring was left in the stone.
 */
function difference(a: Strip, from: number, b: Strip, to: number, shared: number, sigma: number): Float32Array {
  const { height } = a, out = new Float32Array(shared * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < shared; x++) {
    const i = (y * a.width + from + x) * 4, j = (y * b.width + to + x) * 4;
    out[y * shared + x] = Math.abs(a.data[i]! - b.data[j]!) + Math.abs(a.data[i + 1]! - b.data[j + 1]!) + Math.abs(a.data[i + 2]! - b.data[j + 2]!) + Math.abs(a.data[i + 3]! - b.data[j + 3]!);
  }
  return smooth(smooth(out, shared, height, sigma, 'x'), shared, height, sigma, 'y').map(value => (value / 100) ** 4);
}

/** The way from top to bottom along which two strips differ least, and what it costs. */
function leastWay(cost: Float32Array, width: number, height: number): { way: Int32Array; cost: number } {
  const all = new Float64Array(cost), way = new Int32Array(height);
  for (let y = 1; y < height; y++) for (let x = 0; x < width; x++) {
    const up = (y - 1) * width + x;
    all[y * width + x]! += Math.min(all[up]!, x ? all[up - 1]! : Infinity, x < width - 1 ? all[up + 1]! : Infinity);
  }
  for (let y = height - 1; y >= 0; y--) {
    const from = y === height - 1 ? 0 : Math.max(0, way[y + 1]! - 1), to = y === height - 1 ? width - 1 : Math.min(width - 1, way[y + 1]! + 1);
    let best = from;
    for (let x = from; x <= to; x++) if (all[y * width + x]! < all[y * width + best]!) best = x;
    way[y] = best;
  }
  return { way, cost: all[(height - 1) * width + way[height - 1]!]! };
}

/** At the border of what two strips share a cut would show as a straight line. */
function inside(cost: Float32Array, shared: number): Float32Array {
  const edge = Math.min(Math.max(2, Math.floor(shared / 6)), (shared - 1) >> 1);
  for (let row = 0; row < cost.length; row += shared) for (let x = 0; x < edge; x++) { cost[row + x]! += 1e5; cost[row + shared - 1 - x]! += 1e5; }
  return cost;
}

/** What it costs to go over from the end of one strip into another, on a way that the cut may really take. */
export const seamCost = (a: Strip, from: number, b: Strip, to: number, shared: number): number => leastWay(inside(difference(a, from, b, to, shared, 1), shared), shared, a.height).cost;

const KERNEL = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];
interface Plane { width: number; height: number; depth: number; data: Float32Array }
const mirror = (i: number, n: number) => n === 1 ? 0 : i < 0 ? -i : i >= n ? 2 * n - 2 - i : i;

function smaller({ width, height, depth, data }: Plane): Plane {
  const w = (width + 1) >> 1, h = (height + 1) >> 1, half = new Float32Array(w * height * depth), out = new Float32Array(w * h * depth);
  for (let y = 0; y < height; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 5; k++) {
    const from = (y * width + mirror(clamp(x * 2 + k - 2, 1 - width, 2 * width - 2), width)) * depth;
    for (let c = 0; c < depth; c++) half[(y * w + x) * depth + c]! += data[from + c]! * KERNEL[k]!;
  }
  for (let y = 0; y < h; y++) for (let k = 0; k < 5; k++) {
    const row = mirror(clamp(y * 2 + k - 2, 1 - height, 2 * height - 2), height) * w * depth;
    for (let i = 0; i < w * depth; i++) out[y * w * depth + i]! += half[row + i]! * KERNEL[k]!;
  }
  return { width: w, height: h, depth, data: out };
}

function larger({ width, height, depth, data }: Plane, w: number, h: number): Plane {
  const wide = new Float32Array(w * height * depth), out = new Float32Array(w * h * depth);
  const spread = (i: number, n: number): Array<[number, number]> => i % 2 ? [[(i - 1) >> 1, 0.5], [Math.min(n - 1, (i + 1) >> 1), 0.5]] : [[Math.max(0, (i >> 1) - 1), 0.125], [i >> 1, 0.75], [Math.min(n - 1, (i >> 1) + 1), 0.125]];
  for (let x = 0; x < w; x++) for (const [from, share] of spread(x, width)) for (let y = 0; y < height; y++) for (let c = 0; c < depth; c++) wide[(y * w + x) * depth + c]! += data[(y * width + from) * depth + c]! * share;
  for (let y = 0; y < h; y++) for (const [from, share] of spread(y, height)) for (let i = 0; i < w * depth; i++) out[y * w * depth + i]! += wide[from * w * depth + i]! * share;
  return { width: w, height: h, depth, data: out };
}

/** Goes over from one strip into the other along the way: broad tones over a wide stretch, fine lines at once. */
function mixed(a: Strip, b: Strip, way: Int32Array, levels: number): Strip {
  const { width, height } = a, share: Plane = { width, height, depth: 1, data: new Float32Array(width * height) };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) share.data[y * width + x] = x >= way[y]! ? 1 : 0;
  const plane = ({ data }: Strip): Plane => ({ width, height, depth: 4, data: Float32Array.from(data) });
  const tower = (first: Plane) => { const all = [first]; for (let i = 0; i < levels; i++) all.push(smaller(all[i]!)); return all; };
  const as = tower(plane(a)), bs = tower(plane(b)), shares = tower(share);
  const blend = (one: Float32Array, two: Float32Array, by: Float32Array) => one.map((value, i) => value + (two[i]! - value) * by[i >> 2]!);
  let out: Plane = { ...as[levels]!, data: blend(as[levels]!.data, bs[levels]!.data, shares[levels]!.data) };
  for (let i = levels - 1; i >= 0; i--) {
    const { width: w, height: h } = as[i]!, fine = (all: Plane[]) => { const base = larger(all[i + 1]!, w, h).data; return all[i]!.data.map((value, n) => value - base[n]!); };
    const detail = blend(fine(as), fine(bs), shares[i]!.data), base = larger(out, w, h);
    out = { ...base, data: base.data.map((value, n) => value + detail[n]!) };
  }
  return { width, height, data: out.data.map((value, i) => { const alpha = clamp(out.data[i | 3]!, 0, 255); return i % 4 === 3 ? alpha : clamp(value, 0, alpha); }) };
}

/** The part where `a` ends and `b` begins. Both have `shared` columns of it. */
export function meet(a: Strip, b: Strip, levels = 3): Strip {
  const shared = a.width;
  return mixed(a, b, leastWay(inside(difference(a, 0, b, 0, shared, shared > 40 ? 3 : 1), shared), shared, a.height).way, levels);
}

/** `b` goes on from `a`. The last `shared` columns of the one lie over the first of the other. */
export function join(a: Strip, b: Strip, shared: number, levels = 3): Strip {
  const out = strip(a.width + b.width - shared, a.height), middle = meet(columns(a, a.width - shared, a.width), columns(b, 0, shared), levels);
  put(out, columns(a, 0, a.width - shared), 0);
  put(out, middle, a.width - shared);
  put(out, columns(b, shared, b.width), a.width);
  return out;
}

export function put(out: Strip, part: Strip, left: number): void {
  for (let y = 0; y < part.height; y++) out.data.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), (y * out.width + left) * 4);
}

/** The same numbers each time for the same words. */
export function chance(words: string): () => number {
  let state = 2166136261;
  for (const letter of words) state = Math.imul(state ^ letter.codePointAt(0)!, 16777619);
  return () => { state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export interface Quilt {
  /** What spans are taken from. */
  from: readonly Strip[];
  /** How it begins and ends. */
  first: Strip;
  last: Strip;
  shared: number;
  /** The shortest and the longest span. */
  span: [number, number];
  next: () => number;
}
const TRIES = 80, REMEMBERED = 5;

/**
 * A strip of any length from a few painted ones: spans of them, each beginning where it differs least from the end
 * of the last. One that was just seen has to fit much better to come again.
 */
export function quilt(length: number, { from, first, last, shared, span, next }: Quilt): Strip {
  const { height } = first, whole = first.width + last.width - shared;
  if (length <= whole) {
    // No room for anything in between: the beginning runs into the end.
    const over = Math.max(1, Math.min(shared, length >> 1)), left = Math.min(first.width, Math.ceil((length + over) / 2)), right = length - left + over;
    return join(columns(first, 0, left), columns(last, last.width - right, last.width), over, over > 24 ? 3 : 1);
  }
  const out: Strip = { width: length, height, data: new Uint8ClampedArray(length * height * 4) }, small = from.map(halved), end = halved(last), used: Array<{ source: number; at: number; long: number }> = [];
  put(out, first, 0);
  let filled = first.width;
  /** Where the end begins to take over. */
  const until = length - last.width;
  while (filled < until + shared) {
    const tail = halved(columns(out, filled - shared, filled));
    let best: { cost: number; source: number; at: number; long: number } | null = null;
    for (let i = 0; i < TRIES; i++) {
      const source = Math.floor(next() * from.length), wide = from[source]!.width, long = Math.min(wide, Math.floor(span[0] + next() * (span[1] - span[0]))) & ~1, at = Math.floor(next() * (wide - long + 1)) & ~1;
      let cost = seamCost(tail, 0, small[source]!, at >> 1, shared >> 1);
      // The last one also has to run into the end.
      const closes = until - (filled - shared);
      if (closes >= 0 && closes + shared <= long) cost += seamCost(small[source]!, (at + closes) >> 1, end, 0, shared >> 1);
      used.forEach((old, age) => { if (old.source === source) cost *= 1 + 2 * Math.max(0, Math.min(at + long, old.at + old.long) - Math.max(at, old.at)) / long * (age + 1) / used.length; });
      if (!best || cost < best.cost) best = { cost, source, at, long };
    }
    const { source, at } = best!, long = Math.min(best!.long, length - (filled - shared)), piece = columns(from[source]!, at, at + long);
    used.push(best!);
    if (used.length > REMEMBERED) used.shift();
    put(out, meet(columns(out, filled - shared, filled), columns(piece, 0, shared)), filled - shared);
    put(out, columns(piece, shared, long), filled);
    filled += long - shared;
  }
  put(out, meet(columns(out, until, until + shared), columns(last, 0, shared)), until);
  put(out, columns(last, shared, last.width), until + shared);
  return out;
}
