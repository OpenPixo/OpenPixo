/**
 * Image primitives for the rig builder: PNG in and out, the green key, masks, connected components,
 * square-kernel morphology, outer contours, Douglas–Peucker, PCA and area resize.
 *
 * Ported from the bone-rig prototype (OpenCV + numpy). Where the result feeds a threshold or a tie-break
 * the maths follows OpenCV's conventions (float32 key, outside-the-image ignored by morphology, component
 * labels in OpenCV's scan order), so the same pictures give the same joints and pieces.
 */
import sharp from 'sharp';

/** An 8-bit RGB picture as read from a PNG; any alpha is laid over the key green (see `decodePicture`). */
export interface Picture {
  width: number;
  height: number;
  /** r, g, b per pixel, row-major. */
  data: Uint8Array;
}

/** Float RGBA in 0..1 with straight alpha, row-major. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Float32Array;
}

/** One byte per pixel, 0 or 1, row-major. */
export interface Mask {
  width: number;
  height: number;
  data: Uint8Array;
}

export type Vec = [number, number];

// ---------------------------------------------------------------------------------------------- PNG

/** The flat green the rig keys out (`keyGreen`, `overGreen`). */
export const KEY_GREEN = '#00ff00';

/**
 * Read a PNG as 8-bit RGB. A picture with transparency is laid over the key green first, so its clear pixels key out
 * like the painted green background does; dropping the alpha instead would keep whatever colour a clear pixel stores
 * (usually black) and the part mask would fill the frame. An opaque picture reads exactly as the prototype read it.
 */
export async function decodePicture(png: Buffer | Uint8Array): Promise<Picture> {
  const { data, info } = await sharp(png).flatten({ background: KEY_GREEN }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  if (info.channels === 3) return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, n * 3) };
  // grey pictures: repeat the one channel, as OpenCV's colour read does
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = data[i * info.channels]!;
    out[i * 3] = v;
    out[i * 3 + 1] = v;
    out[i * 3 + 2] = v;
  }
  return { width: info.width, height: info.height, data: out };
}

/** Float RGBA to 8 bits the way numpy's `astype(uint8)` does it: clip, scale, truncate. */
export function rgbaToBytes(img: RgbaImage): Uint8Array {
  const out = new Uint8Array(img.data.length);
  for (let i = 0; i < img.data.length; i++) {
    const v = img.data[i]!;
    out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.floor(Math.fround(v * 255));
  }
  return out;
}

export async function encodeRgbaPng(img: RgbaImage): Promise<Buffer> {
  return sharp(Buffer.from(rgbaToBytes(img).buffer), { raw: { width: img.width, height: img.height, channels: 4 } }).png().toBuffer();
}

export async function encodePicturePng(pic: Picture): Promise<Buffer> {
  return sharp(Buffer.from(pic.data.buffer, pic.data.byteOffset, pic.data.length), {
    raw: { width: pic.width, height: pic.height, channels: 3 },
  })
    .png()
    .toBuffer();
}

// ---------------------------------------------------------------------------------------------- key

const f32 = Math.fround;
const K_LIMIT = f32(0.42);
const K_SOFT = f32(0.3);
const K_MIN_A = f32(1e-3);
const K_SPILL = f32(0.04);
const K_OPAQUE = f32(0.999);

/**
 * Key out the flat green background (`build_char.key`): alpha from how much green exceeds red and blue,
 * colour un-mixed from the green, and green spill on soft edges capped near the other channels.
 * Computed in float32 step by step like the prototype, so masks thresholded on alpha come out the same.
 */
export function keyGreen(pic: Picture): RgbaImage {
  const n = pic.width * pic.height;
  const out = new Float32Array(n * 4);
  const src = pic.data;
  for (let i = 0; i < n; i++) {
    const r = f32(src[i * 3]! / 255);
    const g = f32(src[i * 3 + 1]! / 255);
    const b = f32(src[i * 3 + 2]! / 255);
    const excess = f32(g - Math.max(r, b));
    let alpha = f32(f32(K_LIMIT - excess) / K_SOFT);
    alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const a = Math.max(alpha, K_MIN_A);
    const oneMinus = f32(1 - a);
    const fr = clip01(f32(r / a));
    let fg = clip01(f32(f32(g - oneMinus) / a));
    const fb = clip01(f32(b / a));
    if (alpha < K_OPAQUE) fg = Math.min(fg, f32(Math.max(fr, fb) + K_SPILL));
    out[i * 4] = fr;
    out[i * 4 + 1] = fg;
    out[i * 4 + 2] = fb;
    out[i * 4 + 3] = alpha;
  }
  return { width: pic.width, height: pic.height, data: out };
}

function clip01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Lay a keyed image back over flat green as an 8-bit picture (how the prototype saved a trimmed part). */
export function overGreen(img: RgbaImage): Picture {
  const n = img.width * img.height;
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = img.data[i * 4 + 3]!;
    for (let ch = 0; ch < 3; ch++) {
      const bg = ch === 1 ? 1 : 0;
      const v = f32(f32(img.data[i * 4 + ch]! * a) + f32(bg * f32(1 - a)));
      out[i * 3 + ch] = v <= 0 ? 0 : v >= 1 ? 255 : Math.floor(f32(v * 255));
    }
  }
  return { width: img.width, height: img.height, data: out };
}

// ---------------------------------------------------------------------------------------------- masks

export function emptyMask(width: number, height: number): Mask {
  return { width, height, data: new Uint8Array(width * height) };
}

export function alphaMask(img: RgbaImage, above: number): Mask {
  const m = emptyMask(img.width, img.height);
  const t = f32(above);
  for (let i = 0; i < m.data.length; i++) m.data[i] = img.data[i * 4 + 3]! > t ? 1 : 0;
  return m;
}

export function maskAnd(a: Mask, b: Mask): Mask {
  const m = emptyMask(a.width, a.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = a.data[i]! & b.data[i]!;
  return m;
}

export function maskOr(a: Mask, b: Mask): Mask {
  const m = emptyMask(a.width, a.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = a.data[i]! | b.data[i]!;
  return m;
}

export function maskCount(m: Mask): number {
  let s = 0;
  for (let i = 0; i < m.data.length; i++) s += m.data[i]!;
  return s;
}

/** A sub-rectangle of a mask; the rectangle must lie inside it. */
export function cropMask(m: Mask, x0: number, y0: number, w: number, h: number): Mask {
  const out = emptyMask(w, h);
  for (let y = 0; y < h; y++) out.data.set(m.data.subarray((y0 + y) * m.width + x0, (y0 + y) * m.width + x0 + w), y * w);
  return out;
}

/** Pixel coordinates of a mask as x, y pairs in row-major order (numpy's `nonzero` order). */
export function maskPoints(m: Mask): Float64Array {
  const out = new Float64Array(maskCount(m) * 2);
  let k = 0;
  for (let y = 0; y < m.height; y++) {
    const row = y * m.width;
    for (let x = 0; x < m.width; x++) {
      if (m.data[row + x]) {
        out[k++] = x;
        out[k++] = y;
      }
    }
  }
  return out;
}

export function meanPoint(pts: Float64Array): Vec | null {
  const n = pts.length / 2;
  if (!n) return null;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < n; i++) {
    sx += pts[2 * i]!;
    sy += pts[2 * i + 1]!;
  }
  return [sx / n, sy / n];
}

// ---------------------------------------------------------------------------------------------- morphology

/**
 * Square k×k dilation or erosion (k odd, centred). Pixels outside the image take no part, which is
 * OpenCV's default border for both, so a mask touching the edge is not eaten from the edge.
 */
function morph(m: Mask, k: number, grow: boolean): Mask {
  const r = k >> 1;
  const { width: w, height: h } = m;
  const tmp = new Uint8Array(w * h);
  const out = emptyMask(w, h);
  const line = new Int32Array(Math.max(w, h) + 1);
  // rows
  for (let y = 0; y < h; y++) {
    const row = y * w;
    line[0] = 0;
    for (let x = 0; x < w; x++) line[x + 1] = line[x]! + m.data[row + x]!;
    for (let x = 0; x < w; x++) {
      const lo = Math.max(0, x - r);
      const hi = Math.min(w - 1, x + r);
      const s = line[hi + 1]! - line[lo]!;
      tmp[row + x] = grow ? (s > 0 ? 1 : 0) : s === hi - lo + 1 ? 1 : 0;
    }
  }
  // columns
  for (let x = 0; x < w; x++) {
    line[0] = 0;
    for (let y = 0; y < h; y++) line[y + 1] = line[y]! + tmp[y * w + x]!;
    for (let y = 0; y < h; y++) {
      const lo = Math.max(0, y - r);
      const hi = Math.min(h - 1, y + r);
      const s = line[hi + 1]! - line[lo]!;
      out.data[y * w + x] = grow ? (s > 0 ? 1 : 0) : s === hi - lo + 1 ? 1 : 0;
    }
  }
  return out;
}

export function dilate(m: Mask, k: number): Mask {
  return morph(m, k, true);
}

export function erode(m: Mask, k: number): Mask {
  return morph(m, k, false);
}

export function closeMask(m: Mask, k: number): Mask {
  return erode(dilate(m, k), k);
}

export function openMask(m: Mask, k: number): Mask {
  return dilate(erode(m, k), k);
}

// ---------------------------------------------------------------------------------------------- components

export interface Components {
  /** Label per pixel, 0 = background, 1..count-1 = components. */
  labels: Int32Array;
  /** Number of labels including the background, like OpenCV's `n`. */
  count: number;
  /** Per label: pixel count and centroid (index 0 is the background, left empty). */
  area: number[];
  centroid: Vec[];
}

/**
 * 8-connected components. Labels follow OpenCV: in order of each component's first appearance when the
 * image is scanned in 2×2 blocks (its block-based labelling), so "first of equals" picks the same piece.
 */
export function components(m: Mask): Components {
  const { width: w, height: h } = m;
  const prov = new Int32Array(w * h);
  const parent: number[] = [0];
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]!]!;
      a = parent[a]!;
    }
    return a;
  };
  const unite = (a: number, b: number): number => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return ra;
    if (ra < rb) {
      parent[rb] = ra;
      return ra;
    }
    parent[ra] = rb;
    return rb;
  };
  const join = (l: number, v: number): number => (v ? (l ? unite(l, v) : find(v)) : l);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!m.data[i]) continue;
      let l = 0;
      if (x > 0) l = join(l, prov[i - 1]!);
      if (y > 0) {
        if (x > 0) l = join(l, prov[i - w - 1]!);
        l = join(l, prov[i - w]!);
        if (x < w - 1) l = join(l, prov[i - w + 1]!);
      }
      if (!l) {
        l = parent.length;
        parent.push(l);
      }
      prov[i] = l;
    }
  }
  const rootOf = new Int32Array(parent.length);
  for (let l = 1; l < parent.length; l++) rootOf[l] = find(l);
  // order roots by first appearance in 2×2 block scan order
  const firstKey = new Float64Array(parent.length).fill(Infinity);
  const bw = (w + 1) >> 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = prov[y * w + x]!;
      if (!v) continue;
      const root = rootOf[v]!;
      const key = ((y >> 1) * bw + (x >> 1)) * 4 + (y & 1) * 2 + (x & 1);
      if (key < firstKey[root]!) firstKey[root] = key;
    }
  }
  const roots: number[] = [];
  for (let l = 1; l < parent.length; l++) if (rootOf[l] === l) roots.push(l);
  roots.sort((a, b) => firstKey[a]! - firstKey[b]!);
  const final = new Int32Array(parent.length);
  roots.forEach((r, k) => (final[r] = k + 1));
  const count = roots.length + 1;
  const labels = new Int32Array(w * h);
  const area = new Array<number>(count).fill(0);
  const sx = new Array<number>(count).fill(0);
  const sy = new Array<number>(count).fill(0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = prov[y * w + x]!;
      if (!v) continue;
      const l = final[rootOf[v]!]!;
      labels[y * w + x] = l;
      area[l]! += 1;
      sx[l]! += x;
      sy[l]! += y;
    }
  }
  const centroid: Vec[] = area.map((a, l) => (a ? [sx[l]! / a, sy[l]! / a] : [0, 0]));
  return { labels, count, area, centroid };
}

export function labelMask(c: Components, label: number, width: number, height: number): Mask {
  const m = emptyMask(width, height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = c.labels[i] === label ? 1 : 0;
  return m;
}

// ---------------------------------------------------------------------------------------------- contours

const DIRS: Vec[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

function dirIndex(dx: number, dy: number): number {
  for (let k = 0; k < 8; k++) if (DIRS[k]![0] === dx && DIRS[k]![1] === dy) return k;
  throw new Error('not a neighbour');
}

/**
 * Outer borders of the top-level components (OpenCV `RETR_EXTERNAL`, `CHAIN_APPROX_NONE`): Suzuki's border
 * following from each component's first pixel. A component sitting inside another's hole is skipped.
 */
export function outerContours(m: Mask): Vec[][] {
  const { width: w, height: h } = m;
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && m.data[y * w + x] === 1;
  // background reachable from the border (4-connected, the dual of 8-connected foreground)
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];
  const seed = (x: number, y: number): void => {
    const i = y * w + x;
    if (!m.data[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x, 0);
    seed(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    seed(0, y);
    seed(w - 1, y);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0) seed(x - 1, y);
    if (x < w - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < h - 1) seed(x, y + 1);
  }
  const comp = components(m);
  const done = new Uint8Array(comp.count);
  const result: Vec[][] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const l = comp.labels[y * w + x]!;
      if (!l || done[l]) continue;
      done[l] = 1;
      // the first raster pixel of a component has background to its west; it is external if that
      // background is the outside (or the image edge)
      const external = x === 0 || outside[y * w + x - 1] === 1;
      if (external) result.push(traceBorder(at, x, y));
    }
  }
  return result;
}

function traceBorder(at: (x: number, y: number) => boolean, x0: number, y0: number): Vec[] {
  let p1: Vec | null = null;
  for (const k of [4, 5, 6, 7, 0, 1, 2, 3]) {
    const d = DIRS[k]!;
    if (at(x0 + d[0], y0 + d[1])) {
      p1 = [x0 + d[0], y0 + d[1]];
      break;
    }
  }
  if (!p1) return [[x0, y0]];
  const out: Vec[] = [];
  let prev: Vec = p1;
  let cur: Vec = [x0, y0];
  for (let guard = 0; guard < 1e8; guard++) {
    out.push(cur);
    const dp = dirIndex(prev[0] - cur[0], prev[1] - cur[1]);
    let next: Vec = prev;
    for (let s = 1; s <= 8; s++) {
      const d = DIRS[(dp - s + 16) % 8]!;
      if (at(cur[0] + d[0], cur[1] + d[1])) {
        next = [cur[0] + d[0], cur[1] + d[1]];
        break;
      }
    }
    if (next[0] === x0 && next[1] === y0 && cur[0] === p1[0] && cur[1] === p1[1]) break;
    prev = cur;
    cur = next;
  }
  return out;
}

export function polygonArea(poly: Vec[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/**
 * Douglas–Peucker on a closed curve, step for step as OpenCV's `approxPolyDP` (closed): start from a pair of
 * far-apart points found in three rounds, split recursively, then drop near-straight middle points.
 * Following it exactly keeps the outline points, and so the mesh, the same as the prototype's.
 */
export function simplifyClosed(curve: Vec[], eps: number): Vec[] {
  const count = curve.length;
  if (!count) return [];
  const eps2 = eps * eps;
  const dst: Vec[] = [];
  // 1. two roughly farthest points
  let pos = 0;
  let rightStart = 0;
  let startPt: Vec = curve[0]!;
  let leEps = false;
  for (let it = 0; it < 3; it++) {
    let maxDist = 0;
    pos = (pos + rightStart) % count;
    startPt = curve[pos]!;
    pos = (pos + 1) % count;
    for (let j = 1; j < count; j++) {
      const pt = curve[pos]!;
      pos = (pos + 1) % count;
      const dist = (pt[0] - startPt[0]) ** 2 + (pt[1] - startPt[1]) ** 2;
      if (dist > maxDist) {
        maxDist = dist;
        rightStart = j;
      }
    }
    leEps = maxDist <= eps2;
  }
  // 2. two slices round the curve
  const stack: [number, number][] = [];
  if (!leEps) {
    const s = pos % count;
    const e = (rightStart + s) % count;
    stack.push([e, s], [s, e]);
  } else dst.push(startPt);
  // 3. split until every slice is straight within eps
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const endPt = curve[e]!;
    const sp = curve[s]!;
    let p = (s + 1) % count;
    let le = true;
    let split = s;
    if (p !== e) {
      const dx = endPt[0] - sp[0];
      const dy = endPt[1] - sp[1];
      const len2 = dx * dx + dy * dy;
      // squared distance to the segment (not the line), times its squared length
      let maxD = 0;
      while (p !== e) {
        const pt = curve[p]!;
        p = (p + 1) % count;
        const proj = (pt[0] - sp[0]) * dx + (pt[1] - sp[1]) * dy;
        let d: number;
        if (proj < 0) d = ((pt[0] - sp[0]) ** 2 + (pt[1] - sp[1]) ** 2) * len2;
        else if (proj > len2) d = ((pt[0] - endPt[0]) ** 2 + (pt[1] - endPt[1]) ** 2) * len2;
        else d = ((pt[1] - sp[1]) * dx - (pt[0] - sp[0]) * dy) ** 2;
        if (d > maxD) {
          maxD = d;
          split = (p + count - 1) % count;
        }
      }
      le = !(maxD > eps2 * len2);
    }
    if (le) dst.push(sp);
    else stack.push([split, e], [s, split]);
  }
  // 4. drop middle points lying almost on the line through their neighbours (OpenCV's final pass, in place)
  const n = dst.length;
  let newCount = n;
  let rp = n - 1;
  const read = (): Vec => {
    const v = dst[rp]!;
    rp = (rp + 1) % n;
    return v;
  };
  let start = read();
  let wpos = rp;
  let pt = read();
  for (let i = 0; i < n && newCount > 2; i++) {
    const end = read();
    const dx = end[0] - start[0];
    const dy = end[1] - start[1];
    const dist = Math.abs((pt[0] - start[0]) * dy - (pt[1] - start[1]) * dx);
    const inner = (pt[0] - start[0]) * (end[0] - pt[0]) + (pt[1] - start[1]) * (end[1] - pt[1]);
    if (dist * dist <= 0.5 * eps2 * (dx * dx + dy * dy) && (dx !== 0 || dy !== 0) && inner >= 0) {
      newCount--;
      dst[wpos] = start = end;
      wpos = (wpos + 1) % n;
      pt = read();
      i++;
      continue;
    }
    dst[wpos] = start = pt;
    wpos = (wpos + 1) % n;
    pt = end;
  }
  return dst.slice(0, newCount);
}

// ---------------------------------------------------------------------------------------------- measures

/** First principal axis of a point set (x, y pairs). The sign is arbitrary, as in OpenCV. */
export function principalAxis(pts: Float64Array): { mean: Vec; axis: Vec } {
  const n = pts.length / 2;
  const mean = meanPoint(pts) ?? [0, 0];
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = pts[2 * i]! - mean[0];
    const dy = pts[2 * i + 1]! - mean[1];
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  // largest eigenvalue of [[sxx, sxy], [sxy, syy]]
  const tr = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  let axis: Vec = Math.abs(sxy) > 1e-12 ? [l1 - syy, sxy] : sxx >= syy ? [1, 0] : [0, 1];
  const len = Math.hypot(axis[0], axis[1]) || 1;
  axis = [axis[0] / len, axis[1] / len];
  return { mean, axis };
}

/**
 * Largest distance from a foreground pixel to the background with OpenCV's 5×5 chamfer
 * (`DIST_L2`, mask 5: 1, 1.4, 2.1969). The outside of the image counts as far, not as background.
 */
export function maxChamferDistance(m: Mask): number {
  const { width: w, height: h } = m;
  const INF = 1e9;
  const d = new Float64Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = m.data[i] ? INF : 0;
  const A = 1;
  const B = 1.4;
  const C = 2.1969;
  const fwd: [number, number, number][] = [
    [-1, 0, A],
    [-1, -1, B],
    [0, -1, A],
    [1, -1, B],
    [-2, -1, C],
    [-1, -2, C],
    [1, -2, C],
    [2, -1, C],
  ];
  const pass = (forward: boolean): void => {
    const sign = forward ? 1 : -1;
    for (let yy = 0; yy < h; yy++) {
      const y = forward ? yy : h - 1 - yy;
      for (let xx = 0; xx < w; xx++) {
        const x = forward ? xx : w - 1 - xx;
        const i = y * w + x;
        let v = d[i]!;
        if (v === 0) continue;
        for (const [ox, oy, c] of fwd) {
          const nx = x + ox * sign;
          const ny = y + oy * sign;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const t = d[ny * w + nx]! + c;
          if (t < v) v = t;
        }
        d[i] = v;
      }
    }
  };
  pass(true);
  pass(false);
  let best = 0;
  for (let i = 0; i < d.length; i++) if (d[i]! < INF && d[i]! > best) best = d[i]!;
  return best;
}

// ---------------------------------------------------------------------------------------------- resize

/** Per output index: source indices and weights for an area (box) resample, OpenCV's `INTER_AREA` table. */
function areaTable(src: number, dst: number): { idx: number[]; wt: number[] }[] {
  const scale = src / dst;
  const out: { idx: number[]; wt: number[] }[] = [];
  for (let dx = 0; dx < dst; dx++) {
    const fs1 = dx * scale;
    const fs2 = fs1 + scale;
    const s2 = Math.min(Math.floor(fs2), src - 1);
    const s1 = Math.min(Math.ceil(fs1), s2);
    const cell = Math.min(scale, src - fs1);
    const idx: number[] = [];
    const wt: number[] = [];
    if (s1 - fs1 > 1e-3) {
      idx.push(s1 - 1);
      wt.push((s1 - fs1) / cell);
    }
    for (let s = s1; s < s2; s++) {
      idx.push(s);
      wt.push(1 / cell);
    }
    if (fs2 - s2 > 1e-3) {
      idx.push(s2);
      wt.push(Math.min(Math.min(fs2 - s2, 1), cell) / cell);
    }
    out.push({ idx, wt });
  }
  return out;
}

/** Downscale RGBA by area averaging (all four channels as given; premultiply first if needed). */
export function resizeArea(img: RgbaImage, dw: number, dh: number): RgbaImage {
  const tx = areaTable(img.width, dw);
  const ty = areaTable(img.height, dh);
  // columns first into a dw × height buffer, then rows
  const mid = new Float64Array(dw * img.height * 4);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < dw; x++) {
      const { idx, wt } = tx[x]!;
      for (let ch = 0; ch < 4; ch++) {
        let s = 0;
        for (let k = 0; k < idx.length; k++) s += img.data[(y * img.width + idx[k]!) * 4 + ch]! * wt[k]!;
        mid[(y * dw + x) * 4 + ch] = s;
      }
    }
  }
  const out = new Float32Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const { idx, wt } = ty[y]!;
    for (let x = 0; x < dw; x++) {
      for (let ch = 0; ch < 4; ch++) {
        let s = 0;
        for (let k = 0; k < idx.length; k++) s += mid[(idx[k]! * dw + x) * 4 + ch]! * wt[k]!;
        out[(y * dw + x) * 4 + ch] = s;
      }
    }
  }
  return { width: dw, height: dh, data: out };
}

// ---------------------------------------------------------------------------------------------- numbers

/** Python's `round` to an integer: halves go to the even neighbour. */
export function roundHalfEven(x: number): number {
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return Math.round(x);
}

/** Python's `round(x, digits)` closely enough for stored unit vectors. */
export function roundTo(x: number, digits: number): number {
  const k = 10 ** digits;
  return roundHalfEven(x * k) / k;
}

/** numpy's default (linear) percentile. */
export function percentile(values: number[], q: number): number {
  if (!values.length) return NaN;
  const s = values.slice().sort((a, b) => a - b);
  const pos = ((s.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

// ---------------------------------------------------------------------------------------------- colour and resampling

/**
 * OpenCV's 8-bit RGB to HSV (`COLOR_BGR2HSV` on a uint8 picture), fixed point as OpenCV does it:
 * H in 0..179 (degrees / 2), S and V in 0..255. Input r, g, b in 0..255.
 */
const HSV_SHIFT = 12;
const SDIV = new Int32Array(256);
const HDIV = new Int32Array(256);
for (let i = 1; i < 256; i++) {
  SDIV[i] = roundHalfEven((255 << HSV_SHIFT) / i);
  HDIV[i] = roundHalfEven((180 << HSV_SHIFT) / (6 * i));
}
export function hsvU8(r: number, g: number, b: number, out: [number, number, number]): [number, number, number] {
  const v = Math.max(r, g, b);
  const vmin = Math.min(r, g, b);
  const diff = v - vmin;
  const vr = v === r ? -1 : 0;
  const vg = v === g ? -1 : 0;
  const s = (diff * SDIV[v]! + (1 << (HSV_SHIFT - 1))) >> HSV_SHIFT;
  let h = (vr & (g - b)) + (~vr & ((vg & (b - r + 2 * diff)) + (~vg & (r - g + 4 * diff))));
  h = (h * HDIV[diff]! + (1 << (HSV_SHIFT - 1))) >> HSV_SHIFT;
  if (h < 0) h += 180;
  out[0] = h;
  out[1] = s;
  out[2] = v;
  return out;
}

/** Float 0..1 to 8 bits the way `(np.clip(x, 0, 1) * 255).astype(np.uint8)` does on float32. */
export function toByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.floor(Math.fround(Math.fround(v) * 255));
}

/** A float image with any number of channels, row-major, channels interleaved. */
export interface Planes {
  width: number;
  height: number;
  channels: number;
  data: Float32Array;
}

function cubicWeights(x: number, out: Float64Array): void {
  const A = -0.75;
  out[0] = ((A * (x + 1) - 5 * A) * (x + 1) + 8 * A) * (x + 1) - 4 * A;
  out[1] = ((A + 2) * x - (A + 3)) * x * x + 1;
  out[2] = ((A + 2) * (1 - x) - (A + 3)) * (1 - x) * (1 - x) + 1;
  out[3] = 1 - out[0] - out[1] - out[2];
}

/** Per output index: four source indices (edge replicated) and weights, OpenCV's `INTER_CUBIC` mapping. */
function cubicTable(src: number, dst: number): { idx: Int32Array; wt: Float64Array } {
  const scale = src / dst;
  const idx = new Int32Array(dst * 4);
  const wt = new Float64Array(dst * 4);
  const w = new Float64Array(4);
  for (let d = 0; d < dst; d++) {
    let f = (d + 0.5) * scale - 0.5;
    const s = Math.floor(f);
    f -= s;
    cubicWeights(f, w);
    for (let k = 0; k < 4; k++) {
      idx[d * 4 + k] = Math.min(src - 1, Math.max(0, s - 1 + k));
      wt[d * 4 + k] = w[k]!;
    }
  }
  return { idx, wt };
}

/** Per output index: two source indices and weights, OpenCV's `INTER_LINEAR` mapping (float images). */
function linearTable(src: number, dst: number): { idx: Int32Array; wt: Float64Array } {
  const scale = src / dst;
  const idx = new Int32Array(dst * 2);
  const wt = new Float64Array(dst * 2);
  for (let d = 0; d < dst; d++) {
    let f = (d + 0.5) * scale - 0.5;
    let s = Math.floor(f);
    f -= s;
    if (s < 0) {
      f = 0;
      s = 0;
    }
    if (s >= src - 1) {
      f = 0;
      s = src - 1;
    }
    idx[d * 2] = s;
    idx[d * 2 + 1] = Math.min(src - 1, s + 1);
    wt[d * 2] = 1 - f;
    wt[d * 2 + 1] = f;
  }
  return { idx, wt };
}

function separable(img: Planes, dw: number, dh: number, tx: { idx: Int32Array; wt: Float64Array }, ty: { idx: Int32Array; wt: Float64Array }, k: number): Planes {
  const { width: sw, height: sh, channels: C, data } = img;
  const mid = new Float64Array(dw * sh * C);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      for (let c = 0; c < C; c++) {
        let s = 0;
        for (let j = 0; j < k; j++) s += data[(y * sw + tx.idx[x * k + j]!) * C + c]! * tx.wt[x * k + j]!;
        mid[(y * dw + x) * C + c] = s;
      }
    }
  }
  const out = new Float32Array(dw * dh * C);
  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      for (let c = 0; c < C; c++) {
        let s = 0;
        for (let j = 0; j < k; j++) s += mid[(ty.idx[y * k + j]! * dw + x) * C + c]! * ty.wt[y * k + j]!;
        out[(y * dw + x) * C + c] = s;
      }
    }
  }
  return { width: dw, height: dh, channels: C, data: out };
}

/** Resize with OpenCV's bicubic (`INTER_CUBIC`, a = -0.75, edges replicated); channels as given. */
export function resizeCubic(img: Planes, dw: number, dh: number): Planes {
  return separable(img, dw, dh, cubicTable(img.width, dw), cubicTable(img.height, dh), 4);
}

/** Resize with OpenCV's bilinear (`INTER_LINEAR`) on a float image; channels as given. */
export function resizeLinear(img: Planes, dw: number, dh: number): Planes {
  return separable(img, dw, dh, linearTable(img.width, dw), linearTable(img.height, dh), 2);
}

/** A copy of an RGBA image with premultiplied colour, for resampling without fringes. */
export function premultiply(img: RgbaImage): RgbaImage {
  const d = img.data.slice();
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]!;
    d[i] = d[i]! * a;
    d[i + 1] = d[i + 1]! * a;
    d[i + 2] = d[i + 2]! * a;
  }
  return { width: img.width, height: img.height, data: d };
}

/** Back to straight colour (alpha clipped to 0..1; colour 0 where nothing is left). */
export function unpremultiply(img: RgbaImage): RgbaImage {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = Math.min(1, Math.max(0, d[i + 3]!));
    d[i + 3] = a;
    for (let c = 0; c < 3; c++) d[i + c] = a > 1e-4 ? Math.min(1, Math.max(0, d[i + c]! / a)) : 0;
  }
  return img;
}

/**
 * Turn and move a premultiplied RGBA image: output pixel (x, y) samples the source at `inv` applied to (x, y)
 * (`[a, b, c, d, e, f]`: sx = a x + b y + c, sy = d x + e y + f), bilinear, transparent outside.
 */
export function warpInverse(src: RgbaImage, w: number, h: number, inv: readonly number[]): RgbaImage {
  const out = new Float32Array(w * h * 4);
  const [a, b, c, d, e, f] = inv as [number, number, number, number, number, number];
  const SW = src.width;
  const SH = src.height;
  const s = src.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = a * x + b * y + c;
      const sy = d * x + e * y + f;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < -1 || y0 < -1 || x0 >= SW || y0 >= SH) continue;
      const fx = sx - x0;
      const fy = sy - y0;
      const o = (y * w + x) * 4;
      for (let k = 0; k < 4; k++) {
        const px = x0 + (k & 1);
        const py = y0 + (k >> 1);
        if (px < 0 || py < 0 || px >= SW || py >= SH) continue;
        const wgt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
        if (!wgt) continue;
        const i = (py * SW + px) * 4;
        out[o]! += s[i]! * wgt;
        out[o + 1]! += s[i + 1]! * wgt;
        out[o + 2]! += s[i + 2]! * wgt;
        out[o + 3]! += s[i + 3]! * wgt;
      }
    }
  }
  return { width: w, height: h, data: out };
}
