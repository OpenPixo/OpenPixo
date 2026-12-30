import { blur, clamp, components, edges, expand, maskOf, nearest, quantile, resample, spread, type Box, type Gray, type Ids, type Mask, type Rgb, type Size } from './raster.js';

/**
 * An edit may quietly stretch or move the whole scene, about one in eight does. Everything here finds
 * out by how much and puts it right, so that later steps can lay the pictures over each other.
 */

const turns = new Map<number, Float64Array>();
/** Cosine and sine of every step around a circle of n. */
function turnsOf(n: number): Float64Array {
  let table = turns.get(n);
  if (!table) turns.set(n, table = Float64Array.from({ length: 2 * n }, (_, i) => i % 2 ? Math.sin(Math.PI * (i - 1) / n) : Math.cos(Math.PI * i / n)));
  return table;
}
/** In-place FFT of a square whose side is a power of two. */
function fft2(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const table = turnsOf(n), sign = inverse ? 1 : -1;
  const line = (start: number, step: number) => {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) for (const a of [re, im]) { const t = a[start + i * step]!; a[start + i * step] = a[start + j * step]!; a[start + j * step] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, stride = n / size;
      for (let k = 0; k < half; k++) {
        const c = table[2 * k * stride]!, s = sign * table[2 * k * stride + 1]!;
        for (let i = k; i < n; i += size) {
          const a = start + i * step, b = a + half * step, x = re[b]! * c - im[b]! * s, y = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - x; im[b] = im[a]! - y; re[a] = re[a]! + x; im[a] = im[a]! + y;
        }
      }
    }
  };
  for (let y = 0; y < n; y++) line(y * n, 1);
  for (let x = 0; x < n; x++) line(x, n);
}
/** How well `b` fits on `a` at every offset, wrapped at n. */
function correlate(a: Gray, b: Gray, n: number): Float64Array {
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) re[y * n + x] = a.data[y * a.w + x]!;
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) im[y * n + x] = b.data[y * b.w + x]!;
  fft2(re, im, n, false);
  // Both real pictures went in at once. Take them apart and multiply one by the other's conjugate.
  const outRe = new Float64Array(n * n), outIm = new Float64Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, j = (n - y) % n * n + (n - x) % n;
    const ar = (re[i]! + re[j]!) / 2, ai = (im[i]! - im[j]!) / 2, br = (im[i]! + im[j]!) / 2, bi = (re[j]! - re[i]!) / 2;
    outRe[i] = ar * br + ai * bi; outIm[i] = ai * br - ar * bi;
  }
  fft2(outRe, outIm, n, true);
  return outRe;
}
const powerOfTwo = (least: number) => 2 ** Math.ceil(Math.log2(least));
const bestAt = (values: Float64Array) => { let best = 0; for (let i = 1; i < values.length; i++) if (values[i]! > values[best]!) best = i; return best; };

/** Two real pictures transformed at once, and taken apart again. */
function transformed(a: Gray, b: Gray, n: number): (i: number) => [ar: number, ai: number, br: number, bi: number] {
  const re = new Float64Array(n * n), im = new Float64Array(n * n);
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) re[y * n + x] = a.data[y * a.w + x]!;
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) im[y * n + x] = b.data[y * b.w + x]!;
  fft2(re, im, n, false);
  return i => {
    const x = i % n, j = (n - (i - x) / n) % n * n + (n - x) % n;
    return [(re[i]! + re[j]!) / 2, (im[i]! - im[j]!) / 2, (im[i]! + im[j]!) / 2, (re[j]! - re[i]!) / 2];
  };
}
/** How far from `own`, seen only through `band`, a picture is at every offset, but for a constant. The picture is transformed once for all. */
export function matcher(all: Gray): (own: Gray, band: Gray) => { n: number; far: Float64Array } {
  const n = powerOfTwo(Math.max(all.w, all.h)), scene = transformed(all, { ...all, data: all.data.map(v => v * v) }, n);
  return (own, band) => {
    const thing = transformed({ ...own, data: own.data.map((v, i) => v * band.data[i]!) }, band, n), re = new Float64Array(n * n), im = new Float64Array(n * n);
    for (let i = 0; i < re.length; i++) {
      const [ar, ai, pr, pi] = scene(i), [or, oi, br, bi] = thing(i);
      re[i] = pr * br + pi * bi - 2 * (ar * or + ai * oi);
      im[i] = pi * br - pr * bi - 2 * (ai * or - ar * oi);
    }
    fft2(re, im, n, true);
    return { n, far: re };
  };
}

/** How far `b` must move to lie on `a`, both of one size. */
export function shift(a: Gray, b: Gray): { dx: number; dy: number } {
  const scale = Math.min(1, 500 / Math.max(a.w, a.h)), small = { w: Math.round(a.w * scale), h: Math.round(a.h * scale) }, n = powerOfTwo(Math.max(small.w, small.h) * 1.5);
  const at = bestAt(correlate(resample(a, small, 'linear'), resample(b, small, 'linear'), n)), wrap = (v: number) => (v > n / 2 ? v - n : v) / scale;
  const near = { dx: Math.round(wrap(at % n)), dy: Math.round(wrap(Math.floor(at / n))) }, reach = Math.ceil(1.5 / scale) - (scale === 1 ? 2 : 0);
  if (reach <= 0) return near;
  let best = near, most = -1;
  for (let dy = near.dy - reach; dy <= near.dy + reach; dy++) for (let dx = near.dx - reach; dx <= near.dx + reach; dx++) {
    let sum = 0;
    for (let y = Math.max(0, dy); y < Math.min(a.h, a.h + dy); y += 2) for (let x = Math.max(0, dx); x < Math.min(a.w, a.w + dx); x += 2) sum += a.data[y * a.w + x]! * b.data[(y - dy) * a.w + x - dx]!;
    if (sum > most) { most = sum; best = { dx, dy }; }
  }
  return best;
}

/** A scale and an offset for each axis, the offset as a part of the short side. */
export interface Drift { far: number; x: [scale: number, offset: number]; y: [scale: number, offset: number] }
const CELL = 72, SHORT = 640;

/** Finds a square patch of `a` in `b`, near a place and at most `reach` away. Null when nothing there looks like it. */
function find(a: Gray, b: Gray, cell: number, x: number, y: number, near: { dx: number; dy: number }, reach: number, wave: boolean): { dx: number; dy: number; like: number } | null {
  const patch = new Float32Array(cell * cell), n = patch.length;
  let mean = 0, power = 0;
  for (let j = 0; j < cell; j++) for (let i = 0; i < cell; i++) mean += patch[j * cell + i] = a.data[(y + j) * a.w + x + i]!;
  mean /= n;
  for (let i = 0; i < n; i++) { patch[i] = patch[i]! - mean; power += patch[i]! ** 2; }
  if (power / n < 81) return null;
  const x0 = Math.max(0, x + near.dx - reach), y0 = Math.max(0, y + near.dy - reach), w = Math.min(b.w, x + near.dx + cell + reach) - x0, h = Math.min(b.h, y + near.dy + cell + reach) - y0;
  if (w < cell || h < cell) return null;
  const around: Gray = { w, h, data: new Float32Array(w * h) };
  // Sums over any rectangle, for the brightness and contrast under the patch.
  const sum = new Float64Array((w + 1) * (h + 1)), squares = new Float64Array((w + 1) * (h + 1));
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const v = b.data[(y0 + j) * b.w + x0 + i]!, at = (j + 1) * (w + 1) + i + 1;
    around.data[j * w + i] = v;
    sum[at] = v + sum[at - 1]! + sum[at - w - 1]! - sum[at - w - 2]!;
    squares[at] = v * v + squares[at - 1]! + squares[at - w - 1]! - squares[at - w - 2]!;
  }
  const total = (table: Float64Array, i: number, j: number) => table[(j + cell) * (w + 1) + i + cell]! - table[j * (w + 1) + i + cell]! - table[(j + cell) * (w + 1) + i]! + table[j * (w + 1) + i]!;
  const side = powerOfTwo(Math.max(w, h)), all = wave ? correlate(around, { w: cell, h: cell, data: patch }, side) : null;
  const both = (i: number, j: number) => {
    if (all) return all[j * side + i]! / (side * side);
    let value = 0;
    for (let v = 0; v < cell; v++) for (let u = 0; u < cell; u++) value += around.data[(j + v) * w + i + u]! * patch[v * cell + u]!;
    return value;
  };
  let like = 0, bi = 0, bj = 0;
  for (let j = 0; j + cell <= h; j++) for (let i = 0; i + cell <= w; i++) {
    const own = total(squares, i, j) - total(sum, i, j) ** 2 / n, score = both(i, j) / Math.sqrt(Math.max(own, 1) * power);
    if (score > like) { like = score; bi = i; bj = j; }
  }
  return { dx: x0 + bi - x, dy: y0 + bj - y, like };
}

/** How far an edit moved the scene, from patches that stayed the same. Null when too few did. */
export function drift(before: Rgb, after: Rgb): Drift | null {
  const k = SHORT / Math.min(before.w, before.h), size = { w: Math.round(before.w * k), h: Math.round(before.h * k) }, half = { w: size.w >> 1, h: size.h >> 1 };
  const light = (from: Rgb): Gray => {
    const small = resample(from, size, 'lanczos');
    return { ...size, data: Float32Array.from({ length: size.w * size.h }, (_, i) => 0.299 * small.data[i * 3]! + 0.587 * small.data[i * 3 + 1]! + 0.114 * small.data[i * 3 + 2]!) };
  };
  const a = light(before), b = light(after), roughA = resample(a, half, 'box'), roughB = resample(b, half, 'box'), found: Array<{ x: number; y: number; dx: number; dy: number }> = [];
  for (let y = 0; y + CELL <= size.h; y += CELL / 2) for (let x = 0; x + CELL <= size.w; x += CELL / 2) {
    // Far and roughly at half the size, then the exact place.
    const rough = find(roughA, roughB, CELL / 2, Math.min(x >> 1, half.w - CELL / 2), Math.min(y >> 1, half.h - CELL / 2), { dx: 0, dy: 0 }, Math.round(SHORT * 0.045), true);
    const exact = rough && rough.like > 0.7 ? find(a, b, CELL, x, y, { dx: 2 * rough.dx, dy: 2 * rough.dy }, 2, false) : null;
    if (exact && exact.like > 0.86) found.push({ x: x + CELL / 2, y: y + CELL / 2, dx: exact.dx, dy: exact.dy });
  }
  if (found.length < 8) return null;
  // The line most patches agree on. Those on something that was removed disagree.
  const agreed = (at: number[], moved: number[]): [number, number] => {
    let good: number[] = [];
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j += 1 + Math.floor(at.length / 60)) {
      if (Math.abs(at[i]! - at[j]!) < 60) continue;
      const m = (moved[i]! - moved[j]!) / (at[i]! - at[j]!), c = moved[i]! - m * at[i]!, with_ = at.flatMap((v, n) => Math.abs(moved[n]! - m * v - c) < 2.2 ? [n] : []);
      if (with_.length > good.length) good = with_;
    }
    if (good.length <= 3) return [0, 0];
    const mx = good.reduce((s, n) => s + at[n]!, 0) / good.length, my = good.reduce((s, n) => s + moved[n]!, 0) / good.length;
    const m = good.reduce((s, n) => s + (at[n]! - mx) * (moved[n]! - my), 0) / Math.max(1e-6, good.reduce((s, n) => s + (at[n]! - mx) ** 2, 0));
    return [m, (my - m * mx) / SHORT];
  };
  const x = agreed(found.map(f => f.x), found.map(f => f.dx)), y = agreed(found.map(f => f.y), found.map(f => f.dy));
  const corner = ([m, c]: [number, number], length: number) => Math.max(Math.abs(c), Math.abs(m * length / SHORT + c));
  return { far: Math.max(corner(x, size.w), corner(y, size.h)), x, y };
}
/** A pixel of the one picture lies at `scale * pixel + offset` in the other. */
export interface Place { x: [scale: number, offset: number]; y: [scale: number, offset: number] }
/** A window of the one picture, read from the other. Outside of that it goes on mirrored. */
export function sampled({ w, h, data }: Rgb, { x: [mx, cx], y: [my, cy] }: Place, box: Box): Rgb {
  const out = new Float32Array(box.w * box.h * 3), mirror = (v: number, n: number) => { const p = Math.abs(v) % (2 * n - 2); return p < n ? p : 2 * n - 2 - p; };
  // Catmull-Rom, as sharp as the original.
  const weights = (t: number) => [((2 - t) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((4 - 3 * t) * t + 1) * t / 2, (t - 1) * t * t / 2];
  const cols = Array.from({ length: box.w }, (_, i) => { const at = (box.x + i + 0.5) * mx + cx - 0.5, f = Math.floor(at); return { w: weights(at - f), i: [-1, 0, 1, 2].map(o => mirror(f + o, w)) }; });
  for (let y = 0; y < box.h; y++) {
    const at = (box.y + y + 0.5) * my + cy - 0.5, f = Math.floor(at), wy = weights(at - f), rows = [-1, 0, 1, 2].map(o => mirror(f + o, h) * w);
    for (let x = 0; x < box.w; x++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) sum += data[(rows[j]! + cols[x]!.i[i]!) * 3 + c]! * wy[j]! * cols[x]!.w[i]!;
      out[(y * box.w + x) * 3 + c] = clamp(sum, 0, 255);
    }
  }
  return { w: box.w, h: box.h, data: out };
}
/** Takes that much drift out again. */
export function straighten(moved: Rgb, { x: [mx, cx], y: [my, cy] }: Drift): Rgb {
  const { w, h } = moved, short = Math.min(w, h);
  return sampled(moved, { x: [1 + mx, cx * short], y: [1 + my, cy * short] }, { x: 0, y: 0, w, h });
}

/**
 * Where a scene lies in a wider picture of it. The wider one often comes back in another size and shape than
 * asked for. `guess` is about how many of its pixels one pixel of the scene takes. Null when it is not in there.
 */
export function locate(scene: Rgb, wide: Rgb, guess: number): Place | null {
  const k = 64 / Math.min(scene.w, scene.h), size = { w: pixelsOf(scene.w * k), h: pixelsOf(scene.h * k) }, box = { x: 0, y: 0, w: scene.w, h: scene.h }, short = Math.min(scene.w, scene.h);
  const lines = (from: Rgb, to: Size) => { const found = edges(resample(from, to, 'box')), mean = found.data.reduce((sum, v) => sum + v, 0) / found.data.length; return { ...found, data: found.data.map(v => v - mean) }; };
  const power = (from: Gray) => from.data.reduce((sum, v) => sum + v * v, 0) / from.data.length, own = lines(scene, size);
  let best: Place | null = null, most = 0;
  // Roughly first, in every likely size.
  for (let scale = guess * 0.7; scale < guess * 1.43; scale *= 1.025) {
    const to = { w: pixelsOf(wide.w / scale * k), h: pixelsOf(wide.h / scale * k) };
    if (to.w < 0.9 * size.w || to.h < 0.9 * size.h) continue;
    const all = lines(wide, to), n = powerOfTwo(Math.max(size.w + to.w, size.h + to.h)), fit = correlate(own, all, n), at = bestAt(fit), wrap = (v: number) => v > n / 2 ? v - n : v;
    const like = fit[at]! / (n * n) / (size.w * size.h) / Math.sqrt(Math.max(1e-6, power(own) * power(all)));
    if (like > most) { most = like; best = { x: [size.w / scene.w * wide.w / to.w, -wrap(at % n) * wide.w / to.w], y: [size.h / scene.h * wide.h / to.h, -wrap(Math.floor(at / n)) * wide.h / to.h] }; }
  }
  // Then exactly, each way by itself.
  let found = false;
  for (let round = 0; best && round < 4; round++) {
    const off = drift(scene, sampled(wide, best, box));
    if (!off) break;
    found = true;
    const { x: [sx, ox], y: [sy, oy] } = best;
    best = { x: [sx * (1 + off.x[0]), ox + sx * off.x[1] * short], y: [sy * (1 + off.y[0]), oy + sy * off.y[1] * short] };
    if (off.far < 0.0004) break;
  }
  return found ? best : null;
}

type Edges = [top: number, bottom: number, left: number, right: number];
const moveEdges = <G extends Mask | Ids>(from: G, e: Edges): G => {
  const { w, h } = from, Kind = from.data.constructor as new (n: number) => Uint8Array, data = new Kind(w * h);
  const at = (i: number, n: number, a: number, b: number) => clamp(Math.floor((a + (1 + b - a) * (i + 0.5) / n) * n), 0, n - 1);
  for (let y = 0; y < h; y++) { const row = at(y, h, e[0], e[1]) * w; for (let x = 0; x < w; x++) data[y * w + x] = from.data[row + at(x, w, e[2], e[3])]!; }
  return { ...from, data };
};
/** Stretches a map so that its things cover what really vanished between two plates. */
function fitTo(labels: Ids, gone: Mask): { labels: Ids; off: number } {
  let best: Edges = [0, 0, 0, 0];
  const small = (mask: Mask, n: number): Mask => {
    const k = n / Math.min(mask.w, mask.h), size: Size = { w: pixelsOf(mask.w * k), h: pixelsOf(mask.h * k) };
    const soft = resample({ w: mask.w, h: mask.h, data: Float32Array.from(mask.data, v => v * 255) }, size, 'box');
    return maskOf(size, i => soft.data[i]! > 100);
  };
  const score = (map: Mask, away: Mask, e: Edges) => {
    const moved = moveEdges(map, e);
    let both = 0, either = 0;
    for (let i = 0; i < moved.data.length; i++) { both += moved.data[i]! & away.data[i]!; either += moved.data[i]! | away.data[i]!; }
    return both / Math.max(1, either);
  };
  const shape = maskOf(labels, i => labels.data[i]);
  for (const [n, count, step] of [[110, 8, 0.0125], [240, 4, 0.0035], [480, 3, 0.0012]] as const) {
    const map = small(shape, n), away = small(gone, n), worth = (e: Edges) => score(map, away, e) - 0.02 * e.reduce((sum, v) => sum + Math.abs(v), 0);
    for (const [i, j] of [[0, 1], [2, 3], [0, 1], [2, 3]] as const) {
      const from = best;
      let most = worth(best);
      for (let a = -count; a <= count; a++) for (let b = -count; b <= count; b++) {
        const next = [...from] as Edges;
        next[i] += a * step; next[j] += b * step;
        const value = worth(next);
        if (value > most) { most = value; best = next; }
      }
    }
    if (n === 110 && score(map, away, best) < score(map, away, [0, 0, 0, 0]) * 1.06 + 0.01) return { labels, off: 0 };
  }
  const off = Math.max(...best.map(Math.abs));
  return { labels: off > 0.002 ? moveEdges(labels, best) : labels, off };
}
const pixelsOf = (value: number) => Math.max(1, Math.round(value));

/**
 * The map of one layer, lined up with what that layer's plate no longer shows. A soft glow vanishes
 * too, but the map outlines the solid thing: both readings are tried, and the one wins whose outline
 * lies on real edges.
 */
export function seat(labels: Ids, change: Gray): { labels: Ids; off: number } {
  const full = nearest(labels, change), under: number[] = [];
  for (let i = 0; i < full.data.length; i += 3) if (full.data[i]) under.push(change.data[i]!);
  const middle = quantile(under, 0.5), small = resample(change, labels, 'box');
  const sharp = edges({ w: small.w, h: small.h, data: Float32Array.from({ length: small.data.length * 3 }, (_, i) => small.data[Math.floor(i / 3)]!) });
  const onEdges = (ids: Ids) => {
    const outside = expand(maskOf(ids, i => !ids.data[i]), 2);
    let sum = 0, n = 0;
    for (let i = 0; i < ids.data.length; i++) if (ids.data[i] && outside.data[i]) { sum += Math.min(60, sharp.data[i]!); n++; }
    return n ? sum / n : 0;
  };
  const tries = [{ labels, off: 0 }, ...[24, Math.max(24, middle / 2)].map(level => fitTo(labels, maskOf(change, i => change.data[i]! > level)))];
  const fits = tries.map(one => onEdges(one.labels)), k = fits.indexOf(Math.max(...fits));
  if (!k || !tries[k]!.off || fits[k]! <= 1.05 * fits[0]!) return tries[0]!;
  // Thin tips weigh little in the fit. What vanished right beside the outline belongs to it.
  const hard = maskOf(small, i => small.data[i]! > Math.max(40, middle / 2));
  return { labels: spread(tries[k]!.labels, hard, Math.round(22 * Math.min(labels.w, labels.h) / 1000)), off: tries[k]!.off };
}
