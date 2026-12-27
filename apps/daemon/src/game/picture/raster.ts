/**
 * Pixel grids for the cutter: plain arrays and loops, no knowledge of games.
 * Colours are 0–255 in floats, masks 0 or 1, ids whole numbers with 0 for nothing.
 */
export interface Size { w: number; h: number }
export interface Box extends Size { x: number; y: number }
export interface Mask extends Size { data: Uint8Array }
export interface Ids extends Size { data: Int32Array }
export interface Gray extends Size { data: Float32Array }
/** Three values a pixel. */
export interface Rgb extends Size { data: Float32Array }
/** Four bytes a pixel. */
export interface Sprite extends Size { data: Uint8Array }

export const clamp = (value: number, low: number, high: number): number => value < low ? low : value > high ? high : value;
/** A soft step from 0 to 1. */
export const fade = (value: number): number => { const x = clamp(value, 0, 1); return x * x * (3 - 2 * x); };
export const pixels = (radius: number): number => Math.max(1, Math.round(radius));

export function maskOf({ w, h }: Size, test: (i: number) => unknown): Mask {
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) if (test(i)) data[i] = 1;
  return { w, h, data };
}
export function grayOf({ w, h }: Size, value: (i: number) => number): Gray {
  const data = new Float32Array(w * h);
  for (let i = 0; i < data.length; i++) data[i] = value(i);
  return { w, h, data };
}
export const not = (mask: Mask): Mask => maskOf(mask, i => !mask.data[i]);
export function count(mask: Mask): number { let n = 0; for (const v of mask.data) n += v; return n; }
export const any = (mask: Mask): boolean => mask.data.includes(1);
/** Adds the second mask to the first. */
export function add(to: Mask, from: Mask): void { for (let i = 0; i < to.data.length; i++) if (from.data[i]) to.data[i] = 1; }

/** The largest channel difference, pixel by pixel. */
export function delta(a: Rgb, b: Rgb): Gray {
  return grayOf(a, i => Math.max(Math.abs(a.data[i * 3]! - b.data[i * 3]!), Math.abs(a.data[i * 3 + 1]! - b.data[i * 3 + 1]!), Math.abs(a.data[i * 3 + 2]! - b.data[i * 3 + 2]!)));
}
export const brightest = (a: Rgb, i: number): number => Math.max(a.data[i * 3]!, a.data[i * 3 + 1]!, a.data[i * 3 + 2]!);
export const average = (a: Rgb): Gray => grayOf(a, i => (a.data[i * 3]! + a.data[i * 3 + 1]! + a.data[i * 3 + 2]!) / 3);
export function mix(a: Rgb, b: Rgb, part: (i: number) => number): Rgb {
  const data = new Float32Array(a.data.length);
  for (let i = 0; i < a.w * a.h; i++) {
    const t = part(i);
    for (let c = i * 3; c < i * 3 + 3; c++) data[c] = a.data[c]! + (b.data[c]! - a.data[c]!) * t;
  }
  return { w: a.w, h: a.h, data };
}

/** Values of the picked pixels at a part of their order, 0.5 for the middle one. */
export function quantile(values: ArrayLike<number>, part: number): number {
  if (!values.length) return 0;
  const sorted = Float32Array.from(values).sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))]!;
}
export function pick(gray: Gray, where: Mask): Float32Array {
  const out = new Float32Array(count(where));
  for (let i = 0, n = 0; i < where.data.length; i++) if (where.data[i]) out[n++] = gray.data[i]!;
  return out;
}

export function boxOf(mask: Mask, pad = 0): Box {
  const { w, h, data } = mask;
  let left = w, top = h, right = -1, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x]) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y;
  }
  if (right < 0) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
  return { x, y, w: Math.min(w, right + pad + 1) - x, h: Math.min(h, bottom + pad + 1) - y };
}
/** A copy of one window. Works for every grid, whatever it keeps per pixel. */
export function crop<G extends Size & { data: Uint8Array | Int32Array | Float32Array }>(grid: G, box: Box): G {
  const per = grid.data.length / (grid.w * grid.h), Kind = grid.data.constructor as new (n: number) => Uint8Array;
  const data = new Kind(box.w * box.h * per);
  for (let y = 0; y < box.h; y++) {
    const from = ((box.y + y) * grid.w + box.x) * per;
    data.set(grid.data.subarray(from, from + box.w * per) as Uint8Array, y * box.w * per);
  }
  return { ...grid, w: box.w, h: box.h, data };
}
export const inside = (box: Box, x: number, y: number): boolean => x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h;

/** Everything within a rectangle of this reach around the mask. */
export function expand(mask: Mask, across: number, down = across): Mask {
  const { w, h } = mask;
  const pass = (from: Uint8Array, length: number, step: number, lines: number, stride: number, reach: number) => {
    const out = new Uint8Array(from.length);
    for (let line = 0; line < lines; line++) {
      let last = -Infinity;
      for (let i = 0, at = line * stride; i < length + reach; i++, at += step) {
        if (i < length && from[at]) last = i;
        const to = i - reach;
        if (to >= 0 && last >= to - reach) out[line * stride + to * step] = 1;
      }
    }
    return out;
  };
  let data = mask.data;
  if (down > 0) data = pass(data, h, w, w, 1, down);
  if (across > 0) data = pass(data, w, 1, h, w, across);
  return { w, h, data: data === mask.data ? data.slice() : data };
}
/** What is left after taking a rim away: the mask without everything near its outside. */
export const shrink = (mask: Mask, reach: number): Mask => not(expand(not(mask), reach));

/** Connected areas, side by side or above one another. `sizes[0]` stays 0. */
export function components(mask: Mask): Ids & { sizes: number[] } {
  const { w, h } = mask, data = new Int32Array(w * h), sizes = [0], stack = new Int32Array(w * h);
  for (let start = 0; start < data.length; start++) {
    if (!mask.data[start] || data[start]) continue;
    const id = sizes.length;
    let top = 0, size = 0;
    stack[top++] = start; data[start] = id;
    while (top) {
      const i = stack[--top]!, x = i % w;
      size++;
      if (x > 0 && mask.data[i - 1] && !data[i - 1]) { data[i - 1] = id; stack[top++] = i - 1; }
      if (x < w - 1 && mask.data[i + 1] && !data[i + 1]) { data[i + 1] = id; stack[top++] = i + 1; }
      if (i >= w && mask.data[i - w] && !data[i - w]) { data[i - w] = id; stack[top++] = i - w; }
      if (i < data.length - w && mask.data[i + w] && !data[i + w]) { data[i + w] = id; stack[top++] = i + w; }
    }
    sizes.push(size);
  }
  return { w, h, data, sizes };
}
/** The areas with enough pixels in `support`, numbered from 1 without gaps. */
export function retained(mask: Mask, support: Mask, least: number, ratio = 0): Ids & { n: number } {
  const areas = components(mask), held = new Array<number>(areas.sizes.length).fill(0);
  for (let i = 0; i < areas.data.length; i++) if (support.data[i] && areas.data[i]) held[areas.data[i]!]!++;
  const limit = Math.max(least, Math.max(0, ...held) * ratio);
  let n = 0;
  const numbers = held.map((size, id) => id && size >= limit ? ++n : 0);
  return { w: mask.w, h: mask.h, n, data: areas.data.map(id => numbers[id]!) };
}
/** Areas of the outside that the mask closes in, 0 elsewhere. */
export function enclosed(mask: Mask): Ids & { sizes: number[] } {
  const holes = components(not(mask)), { w, h, data, sizes } = holes, open = new Set<number>([0]);
  for (let x = 0; x < w; x++) { open.add(data[x]!); open.add(data[(h - 1) * w + x]!); }
  for (let y = 0; y < h; y++) { open.add(data[y * w]!); open.add(data[y * w + w - 1]!); }
  return { w, h, sizes, data: data.map(id => open.has(id) ? 0 : id) };
}
/** Lets the ids grow into the domain, one pixel a step. */
export function spread(seeds: Ids, domain: Mask, steps: number): Ids {
  const { w, h } = seeds, data = seeds.data.slice();
  let edge: number[] = [];
  for (let i = 0; i < data.length; i++) if (data[i]) edge.push(i);
  for (let step = 0; step < steps && edge.length; step++) {
    const next: number[] = [];
    for (const i of edge) {
      const x = i % w, id = data[i]!;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < data.length && !data[j] && domain.data[j]) { data[j] = id; next.push(j); }
      }
    }
    edge = next;
  }
  return { w, h, data };
}

/** How strongly each pixel differs from any neighbour, in the channel where it shows most. */
export function edges(a: Rgb): Gray {
  const { w, h } = a, out = new Float32Array(w * h);
  const step = (i: number, j: number) => {
    const d = Math.max(Math.abs(a.data[i * 3]! - a.data[j * 3]!), Math.abs(a.data[i * 3 + 1]! - a.data[j * 3 + 1]!), Math.abs(a.data[i * 3 + 2]! - a.data[j * 3 + 2]!));
    if (d > out[i]!) out[i] = d; if (d > out[j]!) out[j] = d;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x < w - 1) step(i, i + 1);
    if (y < h - 1) step(i, i + w);
  }
  return { w, h, data: out };
}

/** A Gaussian blur from three box passes each way. Edges repeat. */
export function blur<G extends Gray | Rgb>(grid: G, sigma: number): G {
  const { w, h } = grid, per = grid.data.length / (w * h);
  const spreadOf = sigma * sigma / 3, l = Math.floor((Math.sqrt(12 * spreadOf + 1) - 1) / 2);
  const reach = l + (2 * l + 1) * (l * (l + 1) - 3 * spreadOf) / (6 * (spreadOf - (l + 1) ** 2));
  const whole = Math.floor(reach), part = reach - whole, scale = 1 / (2 * reach + 1);
  let data = grid.data.slice();
  const line = new Float32Array(Math.max(w, h) + 2 * whole + 3);
  const pass = (length: number, step: number, starts: number, stride: number) => {
    for (let s = 0; s < starts; s++) {
      const first = stride === per ? s : Math.floor(s / per) * stride + s % per;
      // The line with its ends repeated, so the running sum needs no edge cases.
      const pad = whole + 1;
      for (let i = -pad; i < length + pad; i++) line[i + pad] = data[first + clamp(i, 0, length - 1) * step]!;
      let sum = 0;
      for (let i = pad - whole; i <= pad + whole; i++) sum += line[i]!;
      for (let i = 0; i < length; i++) {
        const at = i + pad;
        data[first + i * step] = (sum + part * (line[at - whole - 1]! + line[at + whole + 1]!)) * scale;
        sum += line[at + whole + 1]! - line[at - whole]!;
      }
    }
  };
  for (let n = 0; n < 3; n++) pass(w, per, h * per, w * per);
  for (let n = 0; n < 3; n++) pass(h, w * per, w * per, per);
  return { ...grid, data };
}
/** How full the surroundings of each pixel are, 0 to 1. */
export const density = (mask: Mask, sigma: number): Gray => blur(grayOf(mask, i => mask.data[i]!), sigma);

const KERNELS = {
  box: { reach: 0.5, weight: (x: number) => x > -0.5 && x <= 0.5 ? 1 : 0 },
  linear: { reach: 1, weight: (x: number) => Math.max(0, 1 - Math.abs(x)) },
  lanczos: { reach: 3, weight: (x: number) => {
    if (x === 0) return 1;
    if (Math.abs(x) >= 3) return 0;
    const p = Math.PI * x;
    return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p);
  } },
} as const;
/** Another size, every pixel weighed over what it covers. */
export function resample<G extends Gray | Rgb>(grid: G, to: Size, kernel: keyof typeof KERNELS): G {
  if (grid.w === to.w && grid.h === to.h) return grid;
  const per = grid.data.length / (grid.w * grid.h), { reach, weight } = KERNELS[kernel];
  const along = (from: Float32Array, length: number, target: number, step: number, line: (n: number) => [number, number], lines: number, size: number) => {
    const out = new Float32Array(size), ratio = length / target, wide = Math.max(1, ratio);
    for (let t = 0; t < target; t++) {
      const middle = (t + 0.5) * ratio, first = Math.max(0, Math.floor(middle - reach * wide)), last = Math.min(length, Math.ceil(middle + reach * wide));
      const weights: number[] = [];
      let total = 0;
      for (let i = first; i < last; i++) { const v = weight((i + 0.5 - middle) / wide); weights.push(v); total += v; }
      for (let n = 0; n < lines; n++) {
        const [read, write] = line(n);
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += from[read + (first + i) * step]! * weights[i]!;
        // Only this one overshoots. The others also carry differences, which may be below zero.
        out[write + t * step] = kernel === 'lanczos' ? clamp(sum / total, 0, 255) : sum / total;
      }
    }
    return out;
  };
  const rows = along(grid.data, grid.w, to.w, per, n => { const y = Math.floor(n / per), c = n % per; return [y * grid.w * per + c, y * to.w * per + c]; }, grid.h * per, to.w * grid.h * per);
  const data = along(rows, grid.h, to.h, to.w * per, n => [n, n], to.w * per, to.w * to.h * per);
  return { ...grid, w: to.w, h: to.h, data };
}
/** Another size without mixing, for masks and ids. */
export function nearest<G extends Mask | Ids>(grid: G, to: Size): G {
  const Kind = grid.data.constructor as new (n: number) => Uint8Array, data = new Kind(to.w * to.h);
  for (let y = 0; y < to.h; y++) {
    const from = Math.min(grid.h - 1, Math.floor((y + 0.5) * grid.h / to.h)) * grid.w;
    for (let x = 0; x < to.w; x++) data[y * to.w + x] = grid.data[from + Math.min(grid.w - 1, Math.floor((x + 0.5) * grid.w / to.w))]!;
  }
  return { ...grid, w: to.w, h: to.h, data };
}
/** The box of every id in one pass, by id. Ids that do not occur have no box. */
export function boxesOf(ids: Ids): Map<number, Box> {
  const found = new Map<number, [number, number, number, number]>();
  for (let y = 0, i = 0; y < ids.h; y++) for (let x = 0; x < ids.w; x++, i++) {
    const id = ids.data[i]!;
    if (!id) continue;
    const at = found.get(id);
    if (!at) found.set(id, [x, y, x, y]);
    else { if (x < at[0]) at[0] = x; if (x > at[2]) at[2] = x; at[3] = y; }
  }
  return new Map([...found].map(([id, [l, t, r, b]]) => [id, { x: l, y: t, w: r - l + 1, h: b - t + 1 }]));
}
export function grown(box: Box, pad: number, limit: Size): Box {
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
  return { x, y, w: Math.min(limit.w, box.x + box.w + pad) - x, h: Math.min(limit.h, box.y + box.h + pad) - y };
}
/** The middle colour of the picked pixels. */
export function middleColour(a: Rgb, where: Mask): [number, number, number] {
  const seen: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < where.data.length; i++) if (where.data[i]) for (let c = 0; c < 3; c++) seen[c]!.push(a.data[i * 3 + c]!);
  return seen.map(values => quantile(values, 0.5)) as [number, number, number];
}
export const farFrom = (a: Rgb, i: number, [r, g, b]: readonly [number, number, number]): number =>
  Math.max(Math.abs(a.data[i * 3]! - r), Math.abs(a.data[i * 3 + 1]! - g), Math.abs(a.data[i * 3 + 2]! - b));

/**
 * Values known in some places, carried on softly into the others: from near by where something is known
 * there, from further away where not.
 */
export function carry(values: Rgb, known: Mask, u: number): Rgb {
  // Soft values need no full size.
  const { w, h } = values, small = { w: Math.ceil(w / 4), h: Math.ceil(h / 4) }, k = small.h / h, n = small.w * small.h;
  const weight = resample(grayOf(known, i => known.data[i]!), small, 'box'), sum = resample({ w, h, data: values.data.map((v, i) => known.data[Math.floor(i / 3)] ? v : 0) }, small, 'box');
  const data = new Float32Array(n * 3), open = new Float32Array(n).fill(1), radii = [5, 10, 20, 40, 80, 160, 320];
  for (const radius of radii) {
    const held = blur(weight, radius * u * k), soft = blur(sum, radius * u * k), last = radius === radii[radii.length - 1];
    for (let i = 0; i < n; i++) {
      if (held.data[i]! < 1e-4) continue;
      const part = open[i]! * (last ? 1 : fade((held.data[i]! - 0.04) / 0.3));
      for (let c = 0; c < 3; c++) data[i * 3 + c]! += part * soft.data[i * 3 + c]! / held.data[i]!;
      open[i]! -= part;
    }
  }
  return resample({ ...small, data }, values, 'linear');
}
