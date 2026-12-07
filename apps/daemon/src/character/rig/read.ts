/**
 * Reading painted pictures: cut a keyed picture into pieces, and read joints from the flat-colour
 * mannequin map (the prototype's `build_char.pieces` and `joint-test/readmap.py`, human kind).
 */
import {
  alphaMask,
  closeMask,
  components,
  dilate,
  labelMask,
  maskAnd,
  maskCount,
  maskOr,
  maskPoints,
  maxChamferDistance,
  meanPoint,
  openMask,
  roundHalfEven,
  type Mask,
  type Picture,
  type RgbaImage,
  type Vec,
} from './image.js';
import type { Point } from './types.js';

/** One connected piece of a keyed picture. */
export interface Piece {
  /** Full-picture mask of the piece. */
  mask: Mask;
  area: number;
  /** Centroid, x and y. */
  c: Vec;
}

/**
 * Connected pieces of a keyed picture (`build_char.pieces`): alpha above 0.08, closed with a 5×5 square so
 * hairline gaps do not split a part, 8-connected, small specks dropped. In OpenCV's label order.
 */
export function pieces(rgba: RgbaImage, minArea = 1200): Piece[] {
  const mask = closeMask(alphaMask(rgba, 0.08), 5);
  const cc = components(mask);
  const out: Piece[] = [];
  for (let l = 1; l < cc.count; l++) {
    if (cc.area[l]! < minArea) continue;
    out.push({ mask: labelMask(cc, l, mask.width, mask.height), area: cc.area[l]!, c: cc.centroid[l]! });
  }
  return out;
}

/** Python-style integer point. */
export function toPoint(v: Vec): Point {
  return [roundHalfEven(v[0]), roundHalfEven(v[1])];
}

// ---------------------------------------------------------------------------------------------- mannequin map

/** The mannequin palette: one exact colour per body segment (u upper, l lower, p paw/hand/foot; 1/2 arms, 3/4 legs). */
const PALETTE: [string, string][] = [
  ['head', 'FFFFFF'],
  ['body', '808080'],
  ['tail', '000000'],
  ['u1', 'FF0000'],
  ['l1', 'FF8000'],
  ['p1', 'FFFF00'],
  ['u2', 'FF00FF'],
  ['l2', '8000FF'],
  ['p2', 'FF9FCF'],
  ['u3', '0000FF'],
  ['l3', '00FFFF'],
  ['p3', '008080'],
  ['u4', '804000'],
  ['l4', 'D2A060'],
  ['p4', '606000'],
  ['bg', '00FF00'],
];

/** Pixels farther than this (RGB distance) from every palette colour belong to no segment. */
const FAR = 80;

export interface MapJoints {
  joints: Record<string, Point>;
  /** Joints that could not be read (a segment colour missing from the map). */
  missing: string[];
}

/**
 * Joints from a mannequin map (`readmap.py`, human): a joint is where two segment colours meet; shoulder and
 * hip are the far end of the upper segment moved in by half its width; the head top and toes are tips.
 */
export function readJoints(map: Picture): MapJoints {
  const { width: w, height: h } = map;
  const n = w * h;
  const cols = PALETTE.map(([, hex]) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]);
  const lab = new Uint8Array(n);
  const far = new Uint8Array(n);
  const f = Math.fround;
  for (let i = 0; i < n; i++) {
    const r = map.data[i * 3]!;
    const g = map.data[i * 3 + 1]!;
    const b = map.data[i * 3 + 2]!;
    let best = 0;
    let bd = Infinity;
    for (let k = 0; k < cols.length; k++) {
      const c = cols[k]!;
      // float32 like the prototype, so near-ties resolve the same way
      const d = f(Math.sqrt(f(f(f((r - c[0]) ** 2) + f((g - c[1]) ** 2)) + f((b - c[2]) ** 2))));
      if (d < bd) {
        bd = d;
        best = k;
      }
    }
    lab[i] = best;
    far[i] = bd > FAR ? 1 : 0;
  }
  const M = new Map<string, Mask>();
  PALETTE.forEach(([name], k) => {
    let m: Mask = { width: w, height: h, data: new Uint8Array(n) };
    for (let i = 0; i < n; i++) m.data[i] = lab[i] === k && !far[i] ? 1 : 0;
    m = openMask(m, 5);
    // keep only the largest blob of each colour (stray specks of a colour elsewhere are noise)
    const cc = components(m);
    if (cc.count > 1) {
      let big = 1;
      for (let l = 2; l < cc.count; l++) if (cc.area[l]! > cc.area[big]!) big = l;
      m = cc.area[big]! > 300 ? labelMask(cc, big, w, h) : { width: w, height: h, data: new Uint8Array(n) };
    }
    M.set(name, m);
  });
  const seg = (s: string): Mask => M.get(s)!;
  const any = (m: Mask): boolean => m.data.some((v) => v === 1);
  const unit = (v: Vec): Vec => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };
  const cen = (s: string): Vec | null => meanPoint(maskPoints(seg(s)));
  const meet = (a: string, b: string, r = 4): Vec | null => {
    const A = seg(a);
    const B = seg(b);
    if (!any(A) || !any(B)) return null;
    const k = 2 * r + 1;
    const band = maskOr(maskAnd(A, dilate(B, k)), maskAnd(B, dilate(A, k)));
    return maskCount(band) > 20 ? meanPoint(maskPoints(band)) : null;
  };
  /** The point of a segment farthest along the direction from `from` to its centre (first such in scan order). */
  const farthest = (q: Float64Array, from: Vec): { e: Vec; u: Vec } => {
    const c = meanPoint(q)!;
    const u = unit([c[0] - from[0], c[1] - from[1]]);
    let bi = 0;
    let bv = -Infinity;
    for (let i = 0; i < q.length / 2; i++) {
      const v = q[2 * i]! * u[0] + q[2 * i + 1]! * u[1];
      if (v > bv) {
        bv = v;
        bi = i;
      }
    }
    return { e: [q[2 * bi]!, q[2 * bi + 1]!], u };
  };
  const end = (s: string, from: Vec | null): Vec | null => {
    const m = seg(s);
    if (!any(m) || !from) return null;
    const { e, u } = farthest(maskPoints(m), from);
    const r = maxChamferDistance(m);
    return [e[0] - u[0] * r, e[1] - u[1] * r];
  };
  const tipof = (s: string, from: Vec | null): Vec | null => {
    const m = seg(s);
    if (!any(m) || !from) return null;
    return farthest(maskPoints(m), from).e;
  };

  const J: [string, Vec | null][] = [];
  const put = (k: string, v: Vec | null): Vec | null => {
    J.push([k, v]);
    return v;
  };
  const neck = put('neck', meet('head', 'body'));
  put('headTop', tipof('head', neck));
  for (const [s, [u, l, p]] of [
    ['N', ['u1', 'l1', 'p1']],
    ['F', ['u2', 'l2', 'p2']],
  ] as const) {
    const el = put('el' + s, meet(u, l));
    put('wr' + s, meet(l, p));
    put('ha' + s, cen(p));
    put('sh' + s, end(u, el));
  }
  const hp: (Vec | null)[] = [];
  for (const [s, [u, l, p]] of [
    ['N', ['u3', 'l3', 'p3']],
    ['F', ['u4', 'l4', 'p4']],
  ] as const) {
    const kn = put('kn' + s, meet(u, l));
    const an = put('an' + s, meet(l, p));
    put('to' + s, tipof(p, an));
    hp.push(put('hp' + s, end(u, kn)));
  }
  const [hpN, hpF] = hp;
  put('hip', hpN && hpF ? [(hpN[0] + hpF[0]) / 2, (hpN[1] + hpF[1]) / 2] : null);

  const joints: Record<string, Point> = {};
  const missing: string[] = [];
  for (const [k, v] of J) {
    if (v) joints[k] = toPoint(v);
    else missing.push(k);
  }
  return { joints, missing };
}
