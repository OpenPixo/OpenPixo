/**
 * The palm hold's fist overlay. The near arm is one picture (upper arm, forearm and fist), and the weapon is held in
 * its fist. A design draws the handle in front of the wrist and forearm (a bandage, a cuff, a sleeve) and only the
 * fist over it, so the arm is drawn under the weapon and its own fist is cut out once more and drawn over it.
 *
 * - `findFist` finds the hand in the arm picture: grown from the middle of the map's near hand, through the arm's own
 *   colours, and stopped where the colour changes most (the hand's own edge against the cuff or bandage) or at the
 *   drawing's lines; with an outlined drawing the hand's outline is kept with it, so the fist is drawn whole over the
 *   handle. The wrist's cuff, bandage or sleeve stay out.
 * - The fist is carried in the build description as its outline (drawing pixels). Every build of the same body
 *   (armour, other weapons) finds its fist in its own arm picture with that outline as the hint (`fistIn`), so a
 *   gauntlet is cut on its own edge.
 * - `fistLayer` cuts it: the arm's own pixels inside the outline, faded out over `FIST_FEATHER` px where the fist meets
 *   the rest of the arm, so no seam shows where the handle passes under it.
 */
import { components, dilate, emptyMask, outerContours, percentile, polygonArea, simplifyClosed, type Mask, type RgbaImage, type Vec } from './image.js';
import type { Point } from './types.js';

/** The fist overlay part's name. */
export const FIST_PART = 'fistN';
/** Drawing pixels over which the fist overlay fades out where it meets the rest of the arm. */
export const FIST_FEATHER = 3;
/** Outline simplification, drawing pixels. */
const OUTLINE_EPS = 1;

/** A drawing's line: dark and nearly grey (an outline), not a dark shade of a colour. */
const isLine = (r: number, g: number, b: number): boolean => {
  const hi = Math.max(r, g, b);
  return hi < 0.25 && hi - Math.min(r, g, b) < 0.08;
};
/** A colour as one of 16 x 16 x 16 bins (square-root steps, so dark shades keep detail). */
const binOf = (v: number): number => Math.min(15, Math.max(0, Math.floor(Math.sqrt(Math.max(0, v)) * 16)));

// ---------------------------------------------------------------------------------------------- distances

const FAR = 1e20;

function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
  }
}

/** Euclidean distance from every pixel to the nearest pixel where `to` is set (very large where none is). */
export function distanceTo(w: number, h: number, to: Uint8Array): Float64Array {
  const g = new Float64Array(w * h);
  for (let i = 0; i < g.length; i++) g[i] = to[i] ? 0 : FAR;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x]!;
    edt1d(f, h, d, v, z);
    for (let y = 0; y < h; y++) g[y * w + x] = d[y]!;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = g[y * w + x]!;
    edt1d(f, w, d, v, z);
    for (let x = 0; x < w; x++) g[y * w + x] = Math.sqrt(d[x]!);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------- a min-heap

class Heap {
  private keys: number[] = [];
  private vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, val: number): void {
    const k = this.keys;
    const v = this.vals;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p]! <= key) break;
      k[i] = k[p]!;
      v[i] = v[p]!;
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): number {
    const k = this.keys;
    const v = this.vals;
    const top = v[0]!;
    const lk = k.pop()!;
    const lv = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1]! < k[c]!) c++;
        if (k[c]! >= lk) break;
        k[i] = k[c]!;
        v[i] = v[c]!;
        i = c;
      }
      k[i] = lk;
      v[i] = lv;
    }
    return top;
  }
}

// ---------------------------------------------------------------------------------------------- finding the fist

export interface FistInput {
  /** The near arm's picture, keyed. */
  img: RgbaImage;
  /** The near arm's piece in it. */
  arm: Mask;
  /** The mannequin map's near hand, roughly where the fist is (it may be a little off the drawing). */
  hand: Mask;
  /** The palm and the elbow, drawing pixels. */
  palm: Vec;
  elbow: Vec;
}

/** Fill the holes of a mask inside a box (background not reachable from the box's edge). */
function fillHoles(m: Uint8Array, w: number, h: number): void {
  const out = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (i: number): void => {
    if (!m[i] && !out[i]) {
      out[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < (h - 1) * w) seed(i + w);
  }
  for (let i = 0; i < m.length; i++) if (!out[i]) m[i] = 1;
}

/**
 * The hand in the near arm's picture (full-picture mask): the fist with its own outline, without the wrist's cuff,
 * bandage or sleeve.
 *
 * Pixels surely of the hand (deep inside the map's hand) and surely not (far from it, far up the arm toward the elbow,
 * or of colours the hand does not have but the arm round it does) are grown into the rest of the arm in the order of
 * how little the colour changes there (a watershed on the colour gradient), so the two meet on the strongest colour
 * edge between them. A drawing's lines are walls: a stretch walled in with no sure pixel goes to the hand when it lies
 * mostly on the map's hand. Then the hand's own lines are added (as thick as the drawing's lines are).
 */
export function findFist(o: FistInput): Mask {
  const { img, arm, hand } = o;
  const W = img.width;
  const H = img.height;
  let n = 0;
  let hx0 = Infinity;
  let hy0 = Infinity;
  let hx1 = -Infinity;
  let hy1 = -Infinity;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!hand.data[y * W + x]) continue;
      n++;
      hx0 = Math.min(hx0, x);
      hx1 = Math.max(hx1, x);
      hy0 = Math.min(hy0, y);
      hy1 = Math.max(hy1, y);
    }
  }
  if (!n) throw new Error('the map shows no near hand');
  const R = Math.sqrt(n / Math.PI);
  const m = Math.ceil(3 * R);
  const x0 = Math.max(0, hx0 - m);
  const y0 = Math.max(0, hy0 - m);
  const w = Math.min(W, hx1 + m + 1) - x0;
  const h = Math.min(H, hy1 + m + 1) - y0;
  const N = w * h;
  const at = (i: number): number => (y0 + Math.floor(i / w)) * W + x0 + (i % w);

  const A = new Uint8Array(N);
  const Y = new Uint8Array(N);
  const notY = new Uint8Array(N);
  const line = new Uint8Array(N);
  const bins = new Int32Array(N);
  const solid = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const g = at(i);
    A[i] = arm.data[g]!;
    Y[i] = hand.data[g]!;
    notY[i] = Y[i] ? 0 : 1;
    const r = img.data[g * 4]!;
    const gg = img.data[g * 4 + 1]!;
    const b = img.data[g * 4 + 2]!;
    line[i] = A[i] && isLine(r, gg, b) ? 1 : 0;
    bins[i] = (binOf(r) << 8) | (binOf(gg) << 4) | binOf(b);
    solid[i] = img.data[g * 4 + 3]! > 0.5 ? 1 : 0;
  }
  const dout = distanceTo(w, h, Y);
  const din = distanceTo(w, h, notY);
  const u: Vec = [o.elbow[0] - o.palm[0], o.elbow[1] - o.palm[1]];
  const ul = Math.hypot(u[0], u[1]) || 1;
  const proj = (i: number): number => ((x0 + (i % w) - o.palm[0]) * u[0] + (y0 + Math.floor(i / w) - o.palm[1]) * u[1]) / ul;

  // the hand's colours (deep in the map's hand) against the arm's round it; a colour much rarer on the hand is not hand
  const hs = new Float64Array(4096);
  const rs = new Float64Array(4096);
  let hn = 0;
  let rn = 0;
  for (let i = 0; i < N; i++) {
    if (!A[i] || line[i] || !solid[i]) continue;
    if (din[i]! > 0.3 * R) {
      hs[bins[i]!]!++;
      hn++;
    } else if (dout[i]! > 0.6 * R && dout[i]! < 2.5 * R) {
      rs[bins[i]!]!++;
      rn++;
    }
  }
  const smooth = (hst: Float64Array, total: number): Float64Array => {
    const out = new Float64Array(4096);
    for (let b = 0; b < 4096; b++) {
      const r = b >> 8;
      const g = (b >> 4) & 15;
      const bl = b & 15;
      let s = 0;
      for (let dr = -1; dr <= 1; dr++)
        for (let dg = -1; dg <= 1; dg++)
          for (let db = -1; db <= 1; db++) {
            const R2 = r + dr;
            const G2 = g + dg;
            const B2 = bl + db;
            if (R2 < 0 || G2 < 0 || B2 < 0 || R2 > 15 || G2 > 15 || B2 > 15) continue;
            s += hst[(R2 << 8) | (G2 << 4) | B2]!;
          }
      out[b] = s / 27 / Math.max(1, total);
    }
    return out;
  };
  const hsm = smooth(hs, hn);
  const rsm = smooth(rs, rn);
  const otherColour = (i: number): boolean => rsm[bins[i]!]! > 0 && hsm[bins[i]!]! < 0.15 * rsm[bins[i]!]!;

  // seeds: 1 hand, 2 not hand
  const L = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!A[i] || line[i]) continue;
    const other = otherColour(i);
    if (other || dout[i]! > 1.5 * R || proj(i) > 1.5 * R) L[i] = 2;
    else if (din[i]! > 0.3 * R) L[i] = 1;
  }

  // the colour gradient (square-root colours, blurred a little, Sobel)
  const sq = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) sq[i * 3 + c] = Math.sqrt(Math.max(0, img.data[at(i) * 4 + c]!));
  const kern = [0, 1, 2, 3, 4].map((d) => Math.exp(-(d * d) / 2));
  const ksum = kern[0]! + 2 * (kern[1]! + kern[2]! + kern[3]! + kern[4]!);
  const blur = (src: Float32Array, horizontal: boolean): Float32Array => {
    const out = new Float32Array(N * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let d = -4; d <= 4; d++) {
            let xx = horizontal ? x + d : x;
            let yy = horizontal ? y : y + d;
            xx = xx < 0 ? -xx - 1 : xx >= w ? 2 * w - xx - 1 : xx;
            yy = yy < 0 ? -yy - 1 : yy >= h ? 2 * h - yy - 1 : yy;
            s += kern[Math.abs(d)]! * src[(yy * w + xx) * 3 + c]!;
          }
          out[(y * w + x) * 3 + c] = s / ksum;
        }
      }
    }
    return out;
  };
  const bl = blur(blur(sq, true), false);
  const grad = new Float32Array(N);
  const px = (x: number, y: number, c: number): number => {
    const xx = Math.min(w - 1, Math.max(0, x));
    const yy = Math.min(h - 1, Math.max(0, y));
    return bl[(yy * w + xx) * 3 + c]!;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let c = 0; c < 3; c++) {
        const gx = px(x + 1, y - 1, c) + 2 * px(x + 1, y, c) + px(x + 1, y + 1, c) - px(x - 1, y - 1, c) - 2 * px(x - 1, y, c) - px(x - 1, y + 1, c);
        const gy = px(x - 1, y + 1, c) + 2 * px(x, y + 1, c) + px(x + 1, y + 1, c) - px(x - 1, y - 1, c) - 2 * px(x, y - 1, c) - px(x + 1, y - 1, c);
        s += gx * gx + gy * gy;
      }
      grad[y * w + x] = Math.sqrt(s);
    }
  }

  // the watershed, inside the arm, lines as walls
  const open = (i: number): boolean => A[i] === 1 && line[i] === 0 && L[i] === 0;
  const heap = new Heap();
  const pushNeighbours = (i: number, label: number): void => {
    const x = i % w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < N - w ? i + w : -1];
    for (const j of nb) if (j >= 0 && open(j)) heap.push(grad[j]!, j * 4 + label);
  };
  for (let i = 0; i < N; i++) if (L[i]) pushNeighbours(i, L[i]!);
  while (heap.size) {
    const e = heap.pop();
    const i = e >> 2;
    if (L[i]) continue;
    L[i] = e & 3;
    pushNeighbours(i, L[i]!);
  }
  // stretches walled in with no sure pixel: hand when they lie mostly on the map's hand
  const left = { width: w, height: h, data: new Uint8Array(N) };
  for (let i = 0; i < N; i++) left.data[i] = A[i] && !line[i] && !L[i] ? 1 : 0;
  const cc = components(left);
  if (cc.count > 1) {
    const near = new Float64Array(cc.count);
    for (let i = 0; i < N; i++) if (cc.labels[i] && dout[i]! <= 0.1 * R) near[cc.labels[i]!]!++;
    for (let i = 0; i < N; i++) {
      const l = cc.labels[i]!;
      if (l) L[i] = near[l]! >= 0.5 * cc.area[l]! ? 1 : 2;
    }
  }

  const fist = new Uint8Array(N);
  for (let i = 0; i < N; i++) fist[i] = L[i] === 1 ? 1 : 0;
  fillHoles(fist, w, h);
  // the hand's own outline, as thick as the drawing's lines
  const notLine = new Uint8Array(N);
  let lines = 0;
  for (let i = 0; i < N; i++) {
    notLine[i] = line[i] ? 0 : 1;
    lines += line[i]!;
  }
  if (lines) {
    const dl = distanceTo(w, h, notLine);
    const inner: number[] = [];
    for (let i = 0; i < N; i++) if (line[i]) inner.push(dl[i]!);
    const lw = Math.max(1, Math.min(0.15 * R, 2 * percentile(inner, 95) + 1));
    const dh = distanceTo(w, h, fist);
    for (let i = 0; i < N; i++) if (line[i] && dh[i]! <= lw) fist[i] = 1;
  }
  // one piece: the one holding most of the sure hand
  const pc = components({ width: w, height: h, data: fist });
  let best = 0;
  if (pc.count > 2) {
    const score = new Float64Array(pc.count);
    for (let i = 0; i < N; i++) if (pc.labels[i] && din[i]! > 0.3 * R) score[pc.labels[i]!]!++;
    for (let l = 1; l < pc.count; l++) if (!best || score[l]! > score[best]! || (score[l] === score[best] && pc.area[l]! > pc.area[best]!)) best = l;
    for (let i = 0; i < N; i++) fist[i] = pc.labels[i] === best ? 1 : 0;
    fillHoles(fist, w, h);
  }
  const out = emptyMask(W, H);
  for (let i = 0; i < N; i++) if (fist[i] && A[i]) out.data[at(i)] = 1;
  return out;
}

// ---------------------------------------------------------------------------------------------- outline in, outline out

/** The outline of a fist mask, drawing pixels (its largest piece, simplified within a pixel). */
export function fistOutline(m: Mask): Point[] {
  let best: Vec[] = [];
  let area = -1;
  for (const c of outerContours(m)) {
    const a = polygonArea(c);
    if (a > area) {
      area = a;
      best = c;
    }
  }
  return simplifyClosed(best, OUTLINE_EPS).map((p) => [p[0], p[1]] as Point);
}

/** The pixels an outline encloses, its own border included (within the simplification). */
export function fillOutline(outline: readonly Point[], width: number, height: number): Mask {
  const m = emptyMask(width, height);
  const n = outline.length;
  if (n < 3) return m;
  const xs: number[] = [];
  for (let y = 0; y < height; y++) {
    xs.length = 0;
    const yc = y + 1e-3;
    for (let i = 0; i < n; i++) {
      const a = outline[i]!;
      const b = outline[(i + 1) % n]!;
      if (a[1] <= yc === b[1] <= yc) continue;
      xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const lo = Math.max(0, Math.ceil(xs[k]!));
      const hi = Math.min(width - 1, Math.floor(xs[k + 1]!));
      for (let x = lo; x <= hi; x++) m.data[y * width + x] = 1;
    }
  }
  // the outline runs through the border pixels' middles: take them in whole
  return dilate(m, 3);
}

/**
 * The fist in one build's own arm picture. The outline in the build description is the fist of the character's own
 * arm; a build with other pictures (an armour set paints a gauntlet over the arm) finds its fist again with that
 * outline as the hint of where the hand is, so the cut falls on the gauntlet's own edge, not through its cuff.
 * Without the palm and elbow joints the outline is used as it is.
 */
export function fistIn(img: RgbaImage, piece: Mask, outline: readonly Point[], palm?: Vec, elbow?: Vec): Mask {
  const hint = fillOutline(outline, img.width, img.height);
  for (let i = 0; i < hint.data.length; i++) hint.data[i]! &= piece.data[i]!;
  if (!palm || !elbow) return hint;
  return findFist({ img, arm: piece, hand: hint, palm, elbow });
}

/**
 * The fist overlay cut from the arm: which pixels it holds (the fist, and the arm's soft edge round it, never the rest
 * of the arm) and how much of each (1 inside, fading to 0 over `FIST_FEATHER` px toward the rest of the arm).
 * @param piece the arm's piece in its picture
 * @param fist the fist in it (`fistIn`)
 */
export function fistLayer(piece: Mask, fist: Mask, feather = FIST_FEATHER): { region: Mask; weight: Float32Array } {
  const W = piece.width;
  const H = piece.height;
  const F = emptyMask(W, H);
  for (let i = 0; i < F.data.length; i++) F.data[i] = fist.data[i]! & piece.data[i]!;
  const rest = new Uint8Array(W * H);
  for (let i = 0; i < rest.length; i++) rest[i] = piece.data[i] && !F.data[i] ? 1 : 0;
  // the soft edge round the piece, as the arm's own cut keeps it
  const near = dilate(F, 7);
  const edge = dilate(piece, 7);
  const region = emptyMask(W, H);
  for (let i = 0; i < region.data.length; i++) region.data[i] = near.data[i] && edge.data[i] && !rest[i] ? 1 : 0;
  const d = distanceTo(W, H, rest);
  const weight = new Float32Array(W * H);
  for (let i = 0; i < weight.length; i++) {
    if (!region.data[i]) continue;
    const t = Math.min(1, Math.max(0, (d[i]! - 0.5) / feather));
    weight[i] = t * t * (3 - 2 * t);
  }
  return { region, weight };
}
