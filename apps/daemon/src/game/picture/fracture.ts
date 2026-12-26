import type { GamePicturePart } from '@openpixo/contracts';
import { any, blur, clamp, components, count, density, expand, grayOf, maskOf, pick, pixels, quantile, shrink, spread, type Gray, type Ids, type Mask, type Size, type Sprite } from './raster.js';

/**
 * Where a thing gives way. Cracks run along the lines painted on it, such as the joints of a wall;
 * between them stone breaks unevenly and wood tears along its grain. The same every time.
 */
export type Material = NonNullable<GamePicturePart['breaks']>;
export interface Fracture {
  /** The piece of every solid pixel, from 1. */
  owner: Ids;
  /** How clearly a line is painted here, 0 to 1. */
  lines: Gray;
  /** Uneven from place to place, 0 to 1. Along the grain in wood. */
  rough: Gray;
}

const hash = (x: number, y: number, salt: number): number => {
  let t = Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495) ^ Math.imul(salt, 0x6c8e9cf5);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d); t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 2 ** 32;
};
/** Smooth hills and valleys of this size, 0 to 1. */
export function hills(size: Size, wide: number, salt: number): Gray {
  const out = new Float32Array(size.w * size.h), ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size.h; y++) for (let x = 0; x < size.w; x++) {
    const u = x / wide, v = y / wide, i = Math.floor(u), j = Math.floor(v), s = ease(u - i), t = ease(v - j);
    out[y * size.w + x] = (hash(i, j, salt) * (1 - s) + hash(i + 1, j, salt) * s) * (1 - t) + (hash(i, j + 1, salt) * (1 - s) + hash(i + 1, j + 1, salt) * s) * t;
  }
  return { ...size, data: out };
}
/** The same values spread evenly from 0 to 1 over the thing. */
function even(gray: Gray, solid: Mask): Gray {
  const order = pick(gray, solid).sort(), steps = Array.from({ length: 65 }, (_, k) => order[Math.min(order.length - 1, Math.floor(k / 64 * order.length))]!);
  return grayOf(gray, i => { if (!solid.data[i]) return 0; let k = 0; while (k < 64 && steps[k + 1]! < gray.data[i]!) k++; return k / 64; });
}

/** Light and dark lines alike: whatever is thin and stands out from its surroundings. */
function paintedLines(light: Gray, solid: Mask, u: number): Gray {
  const near = blur(light, 0.8 * u), around = blur(light, 5 * u), stands = grayOf(light, i => solid.data[i] ? Math.abs(near.data[i]! - around.data[i]!) : 0);
  const clear = Math.max(9, quantile(pick(stands, solid), 0.93));
  return grayOf(stands, i => clamp(stands.data[i]! / clear, 0, 1));
}

/** The way the grain runs, from the lines and rims around each pixel. Longer where it is plain. */
function grain(light: Gray, solid: Mask, u: number): { x: Float32Array; y: Float32Array } {
  const { w, h } = light, soft = blur(light, u), xx = new Float32Array(w * h), xy = new Float32Array(w * h), yy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, dx = soft.data[i + 1]! - soft.data[i - 1]!, dy = soft.data[i + w]! - soft.data[i - w]!;
    xx[i] = dx * dx; xy[i] = dx * dy; yy[i] = dy * dy;
  }
  const wide = 12 * u, [a, b, c] = [xx, xy, yy].map(data => blur({ w, h, data }, wide).data) as [Float32Array, Float32Array, Float32Array], gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!solid.data[i]) continue;
    const apart = Math.hypot(a[i]! - c[i]!, 2 * b[i]!), clearly = apart / (a[i]! + c[i]! + 1), angle = Math.atan2(2 * b[i]!, a[i]! - c[i]!) / 2 + Math.PI / 2;
    let x = Math.cos(angle), y = Math.sin(angle);
    if (x * 0.93 + y * 0.37 < 0) { x = -x; y = -y; }
    const long = clamp((clearly - 0.12) / 0.4, 0, 1);
    gx[i] = x * long; gy[i] = y * long;
  }
  return { x: gx, y: gy };
}
/** Noise drawn out along the grain: one value a fibre. */
function fibres(solid: Mask, along: { x: Float32Array; y: Float32Array }, u: number): Gray {
  const { w, h } = solid, dots = hills(solid, Math.max(2, 4 * u), 5), reach = Math.round(26 * u);
  return even(grayOf(solid, i => {
    if (!solid.data[i]) return 0;
    let sum = dots.data[i]!, n = 1;
    for (const way of [1, -1]) {
      let x = i % w, y = Math.floor(i / w);
      for (let step = 0; step < reach; step++) {
        const at = Math.round(y) * w + Math.round(x), dx = along.x[at]!, dy = along.y[at]!, length = Math.hypot(dx, dy);
        if (length < 0.05) break;
        x += way * dx / length; y += way * dy / length;
        const next = Math.round(y) * w + Math.round(x);
        if (x < 0 || y < 0 || x > w - 1 || y > h - 1 || !solid.data[next]) break;
        sum += dots.data[next]!; n++;
      }
    }
    return sum / n;
  }), solid);
}

/** Pixels in the order of their distance, for fronts that spread from several places at once. */
class Fronts {
  private readonly at: number[] = [];
  private readonly far: number[] = [];
  get size(): number { return this.at.length; }
  push(at: number, far: number): void {
    let i = this.at.length;
    while (i) { const up = (i - 1) >> 1; if (this.far[up]! <= far) break; this.at[i] = this.at[up]!; this.far[i] = this.far[up]!; i = up; }
    this.at[i] = at; this.far[i] = far;
  }
  pop(): [at: number, far: number] {
    const first: [number, number] = [this.at[0]!, this.far[0]!], at = this.at.pop()!, far = this.far.pop()!, n = this.at.length;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= n) break;
      if (down + 1 < n && this.far[down + 1]! < this.far[down]!) down++;
      if (this.far[down]! >= far) break;
      this.at[i] = this.at[down]!; this.far[i] = this.far[down]!; i = down;
    }
    if (n) { this.at[i] = at; this.far[i] = far; }
    return first;
  }
}
/** Every pixel goes to the seed that reaches it with the least effort. */
function reach(solid: Mask, seeds: number[], effort: (from: number, dx: number, dy: number) => number): Ids {
  const { w, h } = solid, data = new Int32Array(w * h), far = new Float32Array(w * h).fill(Infinity), fronts = new Fronts();
  seeds.forEach((at, k) => { far[at] = 0; data[at] = k + 1; fronts.push(at, 0); });
  while (fronts.size) {
    const [i, d] = fronts.pop();
    if (d > far[i]!) continue;
    const x = i % w, y = Math.floor(i / w);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dy) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h) continue;
      const j = i + dy * w + dx;
      if (!solid.data[j]) continue;
      const next = Math.fround(d + effort(j, dx, dy));
      if (next < far[j]!) { far[j] = next; data[j] = data[i]!; fronts.push(j, next); }
    }
  }
  return { w, h, data };
}

/** Thin tails, crumbs and slivers go to the piece beside them, so that every piece is one compact chunk. */
function compact(owner: Ids, solid: Mask, n: number, thin: number): Ids {
  const kept: Ids = { ...owner, data: new Int32Array(owner.data.length) };
  const chunks = Array.from({ length: n }, (_, k) => {
    const own = maskOf(owner, i => owner.data[i] === k + 1), body = expand(shrink(own, thin), thin), areas = components(any(body) ? body : own), size = Math.max(0, ...areas.sizes);
    return { areas, size, most: areas.sizes.indexOf(size) };
  });
  // Where everything is small, the largest stay.
  const least = Math.max(1, Math.min(0.15 * count(solid) / n, Math.max(...chunks.map(chunk => chunk.size))));
  let id = 0;
  for (const { areas, size, most } of chunks) {
    if (size < least) continue;
    id++;
    for (let i = 0; i < areas.data.length; i++) if (areas.data[i] === most) kept.data[i] = id;
  }
  const grown = spread(kept, solid, owner.w + owner.h);
  // Specks that touch no piece go to the nearest one across the gap.
  if (grown.data.some((id, i) => solid.data[i] && !id)) {
    const over = spread(grown, maskOf(owner, () => true), owner.w + owner.h);
    for (let i = 0; i < grown.data.length; i++) grown.data[i] = solid.data[i] ? over.data[i]! : 0;
  }
  return grown;
}
/** The course of a crack without its smallest corners. */
function rounded(owner: Ids, solid: Mask, n: number, by: number): Ids {
  const most = new Float32Array(owner.data.length), data = new Int32Array(owner.data.length);
  for (let k = 1; k <= n; k++) {
    const share = density(maskOf(owner, i => owner.data[i] === k), by);
    for (let i = 0; i < data.length; i++) if (solid.data[i] && share.data[i]! > most[i]!) { most[i] = share.data[i]!; data[i] = k; }
  }
  return { ...owner, data };
}

export function fracture(image: Sprite, solid: Mask, material: Material, wanted: number, u: number): Fracture {
  const { w, h } = image, wood = material === 'wood', light = grayOf(image, i => (image.data[i * 4]! + image.data[i * 4 + 1]! + image.data[i * 4 + 2]!) / 3 * (solid.data[i] ? 1 : 0));
  // What lies outside the thing must not count as a line at its rim.
  const inside = expand(maskOf(image, i => !solid.data[i]), pixels(3 * u)), found = paintedLines(light, solid, u), lines = grayOf(found, i => inside.data[i] ? 0 : found.data[i]!);
  const along = wood ? grain(light, solid, u) : null, rough = along ? fibres(solid, along, u) : even(hills(image, 7 * u, 11), solid), bumps = hills(image, 4 * u, 23);
  const effort = (j: number, dx: number, dy: number): number => {
    const length = Math.hypot(dx, dy), stop = 1 + (wood ? 5 : 40) * lines.data[j]! ** 2;
    if (!along) return length * (stop + 4 * rough.data[j]! + 2 * bumps.data[j]!);
    // Much easier along the fibres than across them, so that wood breaks into long pieces.
    const gx = along.x[j]!, gy = along.y[j]!, across = Math.abs(dx * gy - dy * gx);
    return length * stop + 1.1 * across;
  };
  const at: number[] = [];
  solid.data.forEach((v, i) => { if (v) at.push(i); });
  let seeds: number[] = [];
  for (let tries = 0; seeds.length < wanted && tries < 40 * wanted; tries++) {
    const i = at[Math.floor(hash(tries, wanted, 3) * at.length)]!, gap = 0.55 * Math.sqrt(at.length / wanted) * (1 - tries / (40 * wanted));
    if (seeds.every(s => Math.hypot(s % w - i % w, Math.floor(s / w) - Math.floor(i / w)) >= gap)) seeds.push(i);
  }
  let owner = reach(solid, seeds, effort);
  for (let round = 0; round < 2; round++) {
    const sums = seeds.map(() => ({ x: 0, y: 0, n: 0 }));
    for (const i of at) { const sum = sums[owner.data[i]! - 1]; if (sum) { sum.x += i % w; sum.y += Math.floor(i / w); sum.n++; } }
    // The middle of a piece, on its own surface and beside a line rather than on it.
    const best = seeds.map(() => Infinity), next = seeds.slice();
    for (const i of at) {
      const k = owner.data[i]! - 1, sum = sums[k];
      if (!sum?.n) continue;
      const off = Math.hypot(i % w - sum.x / sum.n, Math.floor(i / w) - sum.y / sum.n) + 14 * u * lines.data[i]!;
      if (off < best[k]!) { best[k] = off; next[k] = i; }
    }
    seeds = next;
    owner = reach(solid, seeds, effort);
  }
  owner = rounded(compact(owner, solid, wanted, pixels((along ? 5 : 3.5) * u)), solid, wanted, 1.3 * u);
  if (along) owner = rounded(splinter(owner, solid, along, rough, 10 * u), solid, wanted, 0.8 * u);
  return { owner: compact(owner, solid, wanted, 1), lines, rough };
}
/** Every fibre tears at a place of its own, a little before or after the break. */
function splinter(owner: Ids, solid: Mask, along: { x: Float32Array; y: Float32Array }, rough: Gray, long: number): Ids {
  const { w, h } = owner;
  return { w, h, data: owner.data.map((id, i) => {
    if (!id) return 0;
    const far = (rough.data[i]! * 2 - 1) * long, steps = Math.abs(Math.round(far));
    let x = i % w, y = Math.floor(i / w), last = i;
    for (let step = 0; step < steps; step++) {
      x += Math.sign(far) * along.x[last]!; y += Math.sign(far) * along.y[last]!;
      const next = Math.round(y) * w + Math.round(x);
      if (x < 0 || y < 0 || x > w - 1 || y > h - 1 || !solid.data[next]) break;
      last = next;
    }
    return owner.data[last]!;
  }) };
}
