/**
 * The palm hold: every weapon is a picture of its own, upright, held in the palm of the near arm's own fist (the
 * prototype's `gear-test/palm_weapons.py`, reworked so one weapon picture per weapon is enough).
 *
 * - The character's own weapon comes from its `grip` picture (hand and weapon painted together): the gripping hand
 *   is taken away (it sticks out sideways from the handle's band), the handle is carried on through where the hand
 *   was (the arm's own fist is drawn over it), and the weapon is turned upright along its handle line. Its grip
 *   point is where the design's hand held the handle.
 * - Extra weapons are either painted alone and upright on one sheet with the own weapon first (scaled so the own
 *   weapon on the sheet is as long as the one taken from the grip picture), or painted into the character's fist,
 *   one per column, at the character's scale (taken out of the fist the same way as the own weapon). A weapon painted
 *   alone has its grip found from its shape (`gripRow`); one painted in the fist is held where that fist was.
 * - At rest the weapon hangs diagonally beside the body (`hang`).
 */
import {
  alphaMask,
  closeMask,
  components,
  dilate,
  emptyMask,
  erode,
  keyGreen,
  labelMask,
  maskAnd,
  maskCount,
  maskOr,
  maskPoints,
  openMask,
  overGreen,
  premultiply,
  resizeArea,
  roundHalfEven,
  unpremultiply,
  warpInverse,
  type Mask,
  type Picture,
  type RgbaImage,
  type Vec,
} from './image.js';
import { pieces, toPoint, type Piece } from './read.js';
import type { JointRef, Point, RigSpec } from './types.js';

/** A weapon alone and upright (head up), with the point the palm holds. */
export interface WeaponPicture {
  name: string;
  /** Straight-alpha RGBA, cropped to the weapon. */
  rgba: RgbaImage;
  /** The grip point in `rgba` pixels. */
  grip: Vec;
  /** Half the handle's width at the grip, px, when known. */
  handle?: number;
}

/** How a weapon was taken out of a hand, for checks and reports. */
export interface HandRemoval {
  /** A point on the handle's centreline and the unit direction along it towards the head (picture pixels). */
  origin: Vec;
  dir: Vec;
  /** Half the handle's width, px. */
  halfWidth: number;
  /** Hand pixels taken away and handle pixels filled in where the hand was. */
  removed: number;
  filled: number;
  /** The hand's middle and radius, px. */
  hand: Vec;
  handRadius: number;
  /** The first guess of the handle line (before the fit on its cross-sections). */
  coarse: { origin: Vec; dir: Vec; run: number };
  /** Where along the handle (from `origin`) the hand reached, and where its cross-section was copied from. */
  span: [number, number];
  section: [number, number];
  /** Handle showing past the hand, px: on the butt side and on the head side (up to a head or a guard). */
  shown: [number, number];
  /** The head is one piece with the handle (not cut off from it by where the hand was). */
  headJoined: boolean;
}

/** Degrees below level a weapon hangs at rest, head down and back beside the body. */
export const HANG = 60;

type V = Vec;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1];
const norm = (a: V): number => Math.hypot(a[0], a[1]);
const unit = (a: V): V => mul(a, 1 / (norm(a) || 1));
const perpOf = (u: V): V => [-u[1], u[0]];

// ---------------------------------------------------------------------------------------------- finding the hand

/** The map's near hand (pure yellow), the yellow piece nearest the near-hand joint. */
export function nearHandBlob(map: Picture, haN: Point): Mask {
  const yel = emptyMask(map.width, map.height);
  for (let i = 0; i < yel.data.length; i++) {
    yel.data[i] = map.data[i * 3]! > 200 && map.data[i * 3 + 1]! > 200 && map.data[i * 3 + 2]! < 80 ? 1 : 0;
  }
  const cc = components(yel);
  let best = 0;
  let bd = Infinity;
  for (let l = 1; l < cc.count; l++) {
    const d = norm(sub(cc.centroid[l]!, haN));
    if (d < bd) {
      bd = d;
      best = l;
    }
  }
  if (!best) throw new Error('the map shows no near hand');
  return labelMask(cc, best, map.width, map.height);
}

function alphaOf(img: RgbaImage, i: number): number {
  return img.data[i * 4 + 3]!;
}

// ---------------------------------------------------------------------------------------------- the handle line

interface Line {
  origin: V;
  dir: V;
  /** Run of filled slices found along it (both sides together), in 6 px slices. */
  run: number;
}

/**
 * The handle is the straight, thin run that goes through the hand: of all lines through the hand's middle (every
 * degree, offsets up to half the hand's radius), the one with the most 6 px slices filled in a row outwards from the
 * hand on both sides. A curved blade, a tassel or a wide head lose to it.
 */
function findHandleLine(on: Mask, zone: Mask, hc: V, R: number): Line {
  const pts = maskPoints(maskAnd(on, invert(zone)));
  const n = pts.length / 2;
  const reach = 9 * R;
  const offMax = 0.5 * R;
  const PB = Math.ceil((offMax + 6) / 2); // perp bins of 2 px on each side
  const AB = Math.ceil(reach / 6) + 1;
  let best: Line = { origin: hc, dir: [0, -1], run: -1 };
  const hist = new Int32Array(2 * AB * (2 * PB + 1));
  for (let deg = 0; deg < 180; deg++) {
    const u: V = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const p = perpOf(u);
    hist.fill(0);
    for (let i = 0; i < n; i++) {
      const dx = pts[2 * i]! - hc[0];
      const dy = pts[2 * i + 1]! - hc[1];
      const a = dx * u[0] + dy * u[1];
      const b = dx * p[0] + dy * p[1];
      if (Math.abs(b) > offMax + 6 || Math.abs(a) >= reach) continue;
      const side = a >= 0 ? 0 : 1;
      const ab = Math.floor(Math.abs(a) / 6);
      const pb = Math.floor(b / 2) + PB;
      if (pb < 0 || pb > 2 * PB) continue;
      hist[(side * AB + ab) * (2 * PB + 1) + pb]!++;
    }
    for (let c = -offMax; c <= offMax; c += 4) {
      const lo = Math.floor((c - 4) / 2) + PB;
      let run = 0;
      for (let side = 0; side < 2; side++) {
        const cnt = (ab: number): number => {
          let s = 0;
          for (let k = Math.max(0, lo); k < Math.min(2 * PB + 1, lo + 4); k++) s += hist[(side * AB + ab) * (2 * PB + 1) + k]!;
          return s;
        };
        // start past the hand's middle; skip slices the hand covered; then count filled slices in a row
        let k = Math.floor(R / 6);
        while (k < AB && cnt(k) < 30 && k < Math.floor((3.5 * R) / 6)) k++;
        while (k < AB && cnt(k) >= 30) {
          run++;
          k++;
        }
      }
      if (run > best.run) best = { origin: add(hc, mul(p, c)), dir: u, run };
    }
  }
  return best;
}

function invert(m: Mask): Mask {
  const o = emptyMask(m.width, m.height);
  for (let i = 0; i < o.data.length; i++) o.data[i] = m.data[i] ? 0 : 1;
  return o;
}

interface Slice {
  /** Along the line from the origin, px (signed). */
  a: number;
  centre: number;
  width: number;
}

/**
 * Cut the picture across the line every 4 px and measure the run of pixels that crosses the line in each cut
 * (gaps of up to 2 px bridged), out to where the run stops.
 */
function slicesAlong(on: Mask, zone: Mask, origin: V, u: V, R: number, maxAlong: number): Slice[] {
  const p = perpOf(u);
  const span = Math.ceil(1.5 * R);
  const out: Slice[] = [];
  const pts = maskPoints(maskAnd(on, invert(zone)));
  const n = pts.length / 2;
  const bins = new Map<number, Uint8Array>();
  for (let i = 0; i < n; i++) {
    const dx = pts[2 * i]! - origin[0];
    const dy = pts[2 * i + 1]! - origin[1];
    const a = dx * u[0] + dy * u[1];
    if (Math.abs(a) >= maxAlong) continue;
    const b = Math.round(dx * p[0] + dy * p[1]);
    if (Math.abs(b) > span) continue;
    const k = Math.floor(a / 4);
    let row = bins.get(k);
    if (!row) bins.set(k, (row = new Uint8Array(2 * span + 1)));
    row[b + span] = 1;
  }
  for (const [k, row] of bins) {
    // the run through the line (or nearest it within 3 px)
    let s = -1;
    for (let d = 0; d <= 3 && s < 0; d++) {
      if (row[span + d]) s = span + d;
      else if (row[span - d]) s = span - d;
    }
    if (s < 0) continue;
    let lo = s;
    let hi = s;
    while (lo - 1 >= 0 && (row[lo - 1] || (lo - 2 >= 0 && row[lo - 2]))) lo--;
    while (hi + 1 < row.length && (row[hi + 1] || (hi + 2 < row.length && row[hi + 2]))) hi++;
    out.push({ a: k * 4 + 2, centre: (lo + hi) / 2 - span, width: hi - lo + 1 });
  }
  return out.sort((x, y) => x.a - y.a);
}

/** Slices that run on from the hand without a break, on one side (sign of `a`). */
function contiguousFromHand(sl: Slice[], sgn: 1 | -1): Slice[] {
  const side = sl.filter((s) => s.a * sgn > 0).sort((x, y) => Math.abs(x.a) - Math.abs(y.a));
  const out: Slice[] = [];
  for (const s of side) {
    if (out.length && Math.abs(s.a) - Math.abs(out[out.length - 1]!.a) > 8.5) break;
    out.push(s);
  }
  return out;
}

/** numpy-style linear percentile. */
const percentileOf = (v: number[], q: number): number => {
  const s = v.slice().sort((a, b) => a - b);
  if (!s.length) return NaN;
  const pos = ((s.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.min(s.length - 1, lo + 1);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
};

/**
 * Which colour bins look like the hand: bins holding at least 0.2% of its pixels, and their neighbours. Outline
 * colours (dark and grey) are left out: they belong to everything in a drawing. A dark shade of the glove's own colour
 * is not an outline and stays in.
 */
function paletteTable(bins: Uint32Array, n: number): Uint8Array {
  const like = new Uint8Array(4096);
  const minCount = Math.max(3, 0.002 * n);
  for (let b = 0; b < 4096; b++) {
    if (bins[b]! < minCount) continue;
    const r = b >> 8;
    const g = (b >> 4) & 15;
    const bl = b & 15;
    if (isOutlineBin(b)) continue;
    for (let dr = -1; dr <= 1; dr++)
      for (let dg = -1; dg <= 1; dg++)
        for (let db = -1; db <= 1; db++) {
          const R2 = r + dr;
          const G2 = g + dg;
          const B2 = bl + db;
          if (R2 < 0 || G2 < 0 || B2 < 0 || R2 > 15 || G2 > 15 || B2 > 15) continue;
          like[(R2 << 8) | (G2 << 4) | B2] = 1;
        }
  }
  return like;
}

/** An outline colour: dark and nearly grey (a drawing's lines and deepest shadows), not a dark shade of a colour. */
const isOutline = (r: number, g: number, b: number): boolean => {
  const hi = Math.max(r, g, b);
  return hi < 0.25 && hi - Math.min(r, g, b) < 0.08;
};
/** Bin quantisation: on the square root, so dark shades keep as much detail as light ones. */
const binOf = (v: number): number => Math.min(15, Math.max(0, Math.floor(Math.sqrt(Math.max(0, v)) * 16)));
const binMid = (k: number): number => ((k + 0.5) / 16) ** 2;
const isOutlineBin = (bin: number): boolean => isOutline(binMid(bin >> 8), binMid((bin >> 4) & 15), binMid(bin & 15));
const isDark = isOutlineBin;

/** A colour as one of 16 x 16 x 16 bins (square-root steps). */
const colourBin = (img: RgbaImage, i: number): number =>
  (binOf(img.data[i * 4]!) << 8) | (binOf(img.data[i * 4 + 1]!) << 4) | binOf(img.data[i * 4 + 2]!);

const median = (v: number[]): number => {
  const s = v.slice().sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : NaN;
};

// ---------------------------------------------------------------------------------------------- taking the hand away

export interface TakeOptions {
  /** The hand, roughly (from the mannequin map, or the hand the painter was given). */
  hand: Mask;
  /** The near arm's own picture: the hand's glove and cuff are where it is. */
  arm?: Mask;
  /** A point towards the weapon's head; without it the long, heavy end is the head. */
  towardsHead?: V;
  /**
   * Where the hand's own colours can be seen (default: the hand in this picture). The map's hand may be a little
   * off the drawing; the arm's own fist, or the hand as it was given to a painter, shows the true colours.
   */
  palette?: { img: RgbaImage; mask: Mask };
  /** Pixels to leave out of the weapon (a handle the design does not show: the spec's handle trim). */
  drop?: Mask;
  name: string;
}

/**
 * Take a weapon out of a picture of a hand holding it: the hand goes, the handle runs on through where it was, and
 * the weapon is turned upright about the hand's spot on the handle, which becomes the grip point.
 */
export function takeWeaponFromHand(img: RgbaImage, o: TakeOptions): { weapon: WeaponPicture; removal: HandRemoval } {
  const W = img.width;
  const H = img.height;
  const handPts = maskPoints(o.hand);
  const nh = handPts.length / 2;
  if (!nh) throw new Error(`${o.name}: no hand to take away`);
  let hc: V = [0, 0];
  for (let i = 0; i < nh; i++) hc = add(hc, [handPts[2 * i]!, handPts[2 * i + 1]!]);
  hc = mul(hc, 1 / nh);
  const R = Math.sqrt(nh / Math.PI);

  // the weapon and hand: the piece that holds the hand
  const handGrown = dilate(o.hand, 9);
  let piece: Piece | null = null;
  let bestOv = -1;
  for (const p of pieces(img)) {
    const ov = maskCount(maskAnd(p.mask, handGrown));
    if (ov > bestOv) {
      bestOv = ov;
      piece = p;
    }
  }
  if (!piece || bestOv <= 0) throw new Error(`${o.name}: no weapon in the hand`);
  const on = emptyMask(W, H);
  for (let i = 0; i < on.data.length; i++) on.data[i] = piece.mask.data[i] && alphaOf(img, i) > 0.08 ? 1 : 0;

  // Where the hand may be. `zone` is surely hand (the map's hand grown a little); `reach` is where its glove, fingers
  // and cuff may go (near the hand, and the arm's own fist and cuff); only the hand's own colours are taken there.
  let zone = handGrown;
  let reach = dilate(o.hand, 2 * Math.round(1.2 * R) + 1);
  let armZone: Mask | null = null;
  if (o.arm) {
    const near = emptyMask(W, H);
    const rr = 2.5 * R;
    for (let y = Math.max(0, Math.floor(hc[1] - rr)); y <= Math.min(H - 1, Math.ceil(hc[1] + rr)); y++) {
      for (let x = Math.max(0, Math.floor(hc[0] - rr)); x <= Math.min(W - 1, Math.ceil(hc[0] + rr)); x++) {
        if (Math.hypot(x - hc[0], y - hc[1]) < rr) near.data[y * W + x] = 1;
      }
    }
    armZone = maskAnd(dilate(o.arm, 9), near);
    reach = maskOr(reach, armZone);
  }

  // the handle line through the hand (searched with everything the hand may cover left out)
  const coarse = findHandleLine(on, armZone ? maskOr(zone, armZone) : zone, hc, R);
  let u = coarse.dir;
  let origin = coarse.origin;

  // which way is the head: the hint, or the long and heavy end
  let head = 1;
  if (o.towardsHead) head = dot(sub(o.towardsHead, hc), u) >= 0 ? 1 : -1;
  else {
    const q = maskPoints(on);
    const score: number[] = [];
    for (const sgn of [1, -1]) {
      let L = 0;
      for (let i = 0; i < q.length / 2; i++) L = Math.max(L, sgn * dot(sub([q[2 * i]!, q[2 * i + 1]!], origin), u));
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < q.length / 2; i++) {
        const r = sub([q[2 * i]!, q[2 * i + 1]!], origin);
        if (sgn * dot(r, u) > 0.75 * L) {
          const b = dot(r, perpOf(u));
          lo = Math.min(lo, b);
          hi = Math.max(hi, b);
        }
      }
      score.push(L * (hi - lo + 1) ** 2);
    }
    head = score[0]! >= score[1]! ? 1 : -1;
  }
  u = mul(u, head);

  const alongBlob = (): [number, number] => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < nh; i++) {
      const a = (handPts[2 * i]! - origin[0]) * u[0] + (handPts[2 * i + 1]! - origin[1]) * u[1];
      lo = Math.min(lo, a);
      hi = Math.max(hi, a);
    }
    return [lo, hi];
  };
  // cross-sections a little past the map's hand on each side (index 0 the head side, 1 the butt side), to 5 radii
  const pastHand = (): Slice[][] => {
    const sl = slicesAlong(on, zone, origin, u, R, 5 * R);
    const [lo, hi] = alongBlob();
    return ([1, -1] as const).map((sgn) =>
      sl.filter((s) => (s.a - (sgn > 0 ? hi : lo)) * sgn > 0.25 * R && Math.abs(s.a) < 5 * R).sort((x, y) => Math.abs(x.a) - Math.abs(y.a)),
    );
  };
  // The handle's width, on the butt side where the handle is (a blade on the head side may be thinner than the
  // handle); the head side only when the butt shows none. `first`: where the handle comes out of the hand (the first 4
  // cross-sections past it; a wider one, such as a cord or a cap crossing, left out). Else the narrowest steady
  // stretch (3 cross-sections within 20% of each other), used while bits of the glove may still lie beside the handle.
  const steadyWidth = (s: Slice[], first: boolean): { width: number; near: number; far: number } => {
    if (first) {
      const w = s.slice(0, 4).filter((x, i, all) => !i || Math.abs(x.a - all[i - 1]!.a) <= 6);
      if (w.length < 3) return steadyWidth(s, false);
      const lo = Math.min(...w.map((x) => x.width));
      const keep = w.filter((x) => x.width <= 1.5 * lo);
      return { width: median(keep.map((x) => x.width)), near: keep[0]!.a, far: keep[keep.length - 1]!.a };
    }
    let best = { width: Infinity, near: NaN, far: NaN };
    for (let i = 0; i + 3 <= s.length; i++) {
      const w = s.slice(i, i + 3);
      if (Math.abs(w[2]!.a - w[0]!.a) > 10) continue; // a gap: not one stretch
      const ws = w.map((x) => x.width);
      const m = median(ws);
      if (Math.max(...ws) <= 1.2 * Math.min(...ws) + 1 && m < best.width) best = { width: m, near: w[0]!.a, far: w[2]!.a };
    }
    return best;
  };
  /** The handle's width, the side it was measured on (0 head, 1 butt) and the stretch (along) it was measured on. */
  const handleWidth = (first: boolean): { width: number; side: 0 | 1; near: number; far: number } => {
    const sides = pastHand();
    const butt = steadyWidth(sides[1]!, first);
    if (Number.isFinite(butt.width)) return { ...butt, width: Math.min(butt.width, 1.2 * R), side: 1 };
    const hd = steadyWidth(sides[0]!, first);
    return Number.isFinite(hd.width) ? { ...hd, width: Math.min(hd.width, 1.2 * R), side: 0 } : { width: 0.5 * R, side: 0, near: NaN, far: NaN };
  };
  const offBand = (x: number, y: number, hw: number): boolean => {
    const p = perpOf(u);
    return Math.abs((x - origin[0]) * p[0] + (y - origin[1]) * p[1]) > hw;
  };

  // The glove may reach past the map's hand (fingers wrap the handle, a cuff sticks out): grow the hand from its zone
  // into `reach`, off the handle's band, through pixels of the hand's own colours. A metal head or a guard next to
  // the hand has other colours and stays.
  const like = new Uint8Array(4096);
  {
    // provisional: the narrowest steady stretch (bits of the glove beside the handle are still there)
    const hw0 = handleWidth(false).width / 2 + 1;
    const bins = new Uint32Array(4096);
    let nHand = 0;
    if (o.palette) {
      const pm = o.palette.mask;
      for (let i = 0; i < pm.data.length; i++) {
        if (!pm.data[i] || o.palette.img.data[i * 4 + 3]! < 0.5) continue;
        bins[colourBin(o.palette.img, i)]!++;
        nHand++;
      }
    } else {
      for (let i = 0; i < W * H; i++) {
        if (!o.hand.data[i] || !on.data[i] || alphaOf(img, i) < 0.5 || !offBand(i % W, Math.floor(i / W), hw0)) continue;
        bins[colourBin(img, i)]!++;
        nHand++;
      }
    }
    like.set(paletteTable(bins, nHand));
    const tight = dilate(o.hand, 2 * Math.round(0.4 * R) + 1);
    {
      const grown = emptyMask(W, H);
      const stack: number[] = [];
      const seen = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) {
        if (zone.data[i] && on.data[i]) {
          stack.push(i);
          seen[i] = 1;
        }
      }
      while (stack.length) {
        const i = stack.pop()!;
        const x = i % W;
        const y = (i - x) / W;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const X = x + dx;
            const Y = y + dy;
            if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
            const j = Y * W + X;
            if (seen[j] || !on.data[j] || !reach.data[j] || !offBand(X, Y, hw0)) continue;
            const bin = colourBin(img, j);
            // the hand's own colours; its dark outline only close to the hand
            if (!like[bin] && !(isOutlineBin(bin) && tight.data[j])) continue;
            seen[j] = 1;
            grown.data[j] = 1;
            stack.push(j);
          }
        }
      }
      zone = maskOr(zone, grown);
    }
  }

  // Refine the line on the handle's own cross-sections: on each side the stretch past the hand, a side much wider than
  // the other (a head, a guard) left out, each cross-section near its side's usual width; a robust (Theil-Sen) fit.
  const fit = (): void => {
    const sides = pastHand();
    const mw = sides.map((s) => (s.length >= 3 ? median(s.map((x) => x.width)) : Infinity));
    const thin = Math.min(...mw);
    if (!Number.isFinite(thin)) return;
    const use: Slice[] = [];
    sides.forEach((s, k) => {
      if (!(mw[k]! <= 1.4 * thin + 2)) return;
      for (const x of s) if (Math.abs(x.width - mw[k]!) <= 0.25 * mw[k]! + 2) use.push(x);
    });
    if (use.length < 4) return;
    const slopes: number[] = [];
    for (let i = 0; i < use.length; i++) {
      for (let j = i + 1; j < use.length; j++) {
        const da = use[j]!.a - use[i]!.a;
        if (Math.abs(da) >= 8) slopes.push((use[j]!.centre - use[i]!.centre) / da);
      }
    }
    if (!slopes.length) return;
    const k = median(slopes);
    const b0 = median(use.map((x) => x.centre - k * x.a));
    const p = perpOf(u);
    origin = add(origin, mul(p, b0));
    u = unit(add(u, mul(p, k)));
  };
  fit();
  fit();
  const p = perpOf(u);
  const AA = (x: number, y: number): number => (x - origin[0]) * u[0] + (y - origin[1]) * u[1];
  const BB = (x: number, y: number): number => (x - origin[0]) * p[0] + (y - origin[1]) * p[1];
  // now the glove is known: the first steady stretch past the hand is the handle
  const { width, side: handleSide, near: steadyNear, far: steadyFar } = handleWidth(true);
  const hw = width / 2 + 1;

  // Take the hand away: everything in its zone off the handle's band. The hand's reach along the handle is where the
  // map's hand is, or where something of the hand sits close beside the handle (fingers wrap it).
  const out: RgbaImage = { width: W, height: H, data: img.data.slice() };
  for (let i = 0; i < W * H; i++) if (!piece.mask.data[i]) out.data[i * 4 + 3] = 0;
  let removed = 0;
  let [aLo, aHi] = alongBlob();
  let sumAlong = 0;
  let nAlong = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!zone.data[i] || !on.data[i]) continue;
      const b = Math.abs(BB(x, y));
      if (b <= hw) continue;
      // the map's hand may overlap a head or a guard: only the hand's own colours and dark lines go
      const bin = colourBin(img, i);
      if (!like[bin] && !isOutlineBin(bin)) continue;
      out.data[i * 4 + 3] = 0;
      removed++;
      if (b <= hw + 0.35 * R) {
        const a = AA(x, y);
        sumAlong += a;
        nAlong++;
        aLo = Math.min(aLo, a);
        aHi = Math.max(aHi, a);
      }
    }
  }

  const handAlong = nAlong > 50 ? sumAlong / nAlong : null;

  // Carry the handle on through where the hand was: the handle's cross-section where it was measured (the steady
  // stretch past the hand on the butt side, unless only the head side shows a handle), drawn along the band over the
  // hand, and over the gap to that stretch when it is short (an outline or a cuff edge may lie across it).
  const sgn = handleSide === 1 ? -1 : 1;
  const edge = sgn > 0 ? aHi : aLo;
  // the longest stretch of the handle's own width past where the hand really was (a ring or a cap next to the hand is
  // short; the handle itself runs on), sampled in its middle (one end may still be a ring); else the stretch the width
  // came from
  const past = slicesAlong(on, zone, origin, u, R, 6 * R)
    .filter((x) => (x.a - edge) * sgn > 1 && Math.abs(x.a - edge) < 5 * R)
    .sort((x, y) => Math.abs(x.a - edge) - Math.abs(y.a - edge));
  let run: Slice[] = [];
  let cur: Slice[] = [];
  for (const x of past) {
    const fits = Math.abs(x.width - width) <= 0.25 * width + 2;
    if (fits && cur.length && Math.abs(x.a - cur[cur.length - 1]!.a) <= 6) cur.push(x);
    else cur = fits ? [x] : [];
    if (cur.length > run.length) run = cur;
  }
  const hasRun = run.length >= 3;
  const hasSteady = Number.isFinite(steadyNear) && Number.isFinite(steadyFar);
  const mid = Math.max(0, Math.floor(run.length / 2) - 2);
  const [nearA, farA] = hasRun ? [run[mid]!.a, run[Math.min(run.length, mid + 4) - 1]!.a] : [steadyNear, steadyFar];
  const sLo = hasRun || hasSteady ? Math.min(nearA, farA) - 2 : sgn > 0 ? edge + 0.2 * R : edge - 0.2 * R - 8;
  const sHi = hasRun || hasSteady ? Math.max(nearA, farA) + 2 : sgn > 0 ? edge + 0.2 * R + 8 : edge - 0.2 * R;
  const toStretch = sgn > 0 ? sLo - edge : edge - sHi;
  const gap = toStretch > 0 && toStretch <= 0.35 * R ? toStretch : 0;
  const len = Math.ceil(2 * hw) + 3;
  const lists: number[][] = Array.from({ length: len * 4 }, () => []);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!on.data[i] || zone.data[i] || alphaOf(img, i) < 0.5) continue;
      const b = BB(x, y);
      const a = AA(x, y);
      if (Math.abs(b) > hw || a < sLo || a > sHi) continue;
      const k = Math.round(b + hw);
      for (let c = 0; c < 4; c++) lists[k * 4 + c]!.push(img.data[i * 4 + c]!);
    }
  }
  // the middle value per place across the handle: one stray outline pixel does not tint the whole shaft
  const section = Float64Array.from(lists, (l) => (l.length ? median(l) : NaN));
  const fillLo = sgn < 0 ? aLo - Math.max(gap, 1) : aLo - 1;
  const fillHi = sgn > 0 ? aHi + Math.max(gap, 1) : aHi + 1;
  let filled = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const a = AA(x, y);
      const b = BB(x, y);
      if (Math.abs(b) > hw || a < fillLo || a > fillHi) continue;
      // the whole stretch the hand covered (fingers drawn over the handle too), and the gap to the cross-section
      const k = Math.round(b + hw);
      if (Number.isNaN(section[k * 4 + 3]!)) {
        out.data[i * 4 + 3] = 0;
        continue;
      }
      for (let c = 0; c < 4; c++) out.data[i * 4 + c] = section[k * 4 + c]!;
      filled++;
    }
  }
  // what the design does not show of the handle (cut away by the spec's handle trim) goes
  if (o.drop) for (let i = 0; i < W * H; i++) if (o.drop.data[i]) out.data[i * 4 + 3] = 0;
  // what the hand hid of a head or a guard beside it: filled from around it, inside that part's own outline
  fillHidden(out, on, zone, (x, y) => Math.abs(BB(x, y)) > hw);
  // How much handle shows past the hand on each side (butt, head), and whether the head is joined to the handle: a
  // hand that hides most of the handle, or the join to the head, leaves nothing honest to hold (`ownWeaponUsable`).
  const shown: [number, number] = [0, 0];
  let headJoined = true;
  {
    const wHandle = 2 * hw - 2;
    const cross = (t: number): number => {
      // width of the run that crosses the handle's middle line at `t` along it
      const span = Math.ceil(3 * hw);
      let lo = 0;
      let hi = -1;
      const opaque = (b: number): boolean => {
        const x = Math.round(origin[0] + u[0] * t + p[0] * b);
        const y = Math.round(origin[1] + u[1] * t + p[1] * b);
        return x >= 0 && y >= 0 && x < W && y < H && out.data[(y * W + x) * 4 + 3]! > 0.5;
      };
      if (!opaque(0)) return 0;
      for (lo = 0; lo > -span && (opaque(lo - 1) || opaque(lo - 2)); lo--);
      for (hi = 0; hi < span && (opaque(hi + 1) || opaque(hi + 2)); hi++);
      return hi - lo + 1;
    };
    ([-1, 1] as const).forEach((sgn, k) => {
      const edge = sgn > 0 ? aHi : aLo;
      let miss = 0;
      let last = edge;
      for (let t = edge + sgn; Math.abs(t - edge) < 6 * R; t += 2 * sgn) {
        const w = cross(t);
        if (w >= 0.6 * wHandle && w <= 1.6 * wHandle) {
          last = t;
          miss = 0;
        } else if (++miss > 2) break;
      }
      shown[k] = Math.abs(last - edge);
    });
    // the head: what lies well past the hand on the head side; joined if most of it is one piece with the handle (a
    // real join, not a corner touching: thinned by 2 px first)
    const lab = components(erode(alphaMask(out, 0.5), 5));
    const g = add(origin, mul(u, handAlong ?? dot(sub(hc, origin), u)));
    const gl = lab.labels[Math.round(g[1]) * W + Math.round(g[0])] ?? 0;
    let headN = 0;
    let joined = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (!lab.labels[i] || AA(x, y) <= aHi + 0.5 * R) continue;
        headN++;
        if (lab.labels[i] === gl) joined++;
      }
    }
    headJoined = headN > 0 && gl > 0 && joined >= 0.5 * headN;
  }
  // what is left of the hand in loose crumbs falls away: only the weapon's own piece stays
  const left = emptyMask(W, H);
  for (let i = 0; i < W * H; i++) left.data[i] = out.data[i * 4 + 3]! > 0.1 ? 1 : 0;
  // thin leftovers of the hand (a strap end, a fingertip, a line of the glove) beside the handle near where it was
  const opened = openMask(left, 7);
  for (let i = 0; i < W * H; i++) {
    if (left.data[i] && !opened.data[i] && reach.data[i] && offBand(i % W, Math.floor(i / W), hw)) {
      out.data[i * 4 + 3] = 0;
      left.data[i] = 0;
    }
  }
  const cc = components(closeMask(left, 3));
  let keep = 1;
  for (let l = 2; l < cc.count; l++) if (cc.area[l]! > cc.area[keep]!) keep = l;
  for (let i = 0; i < W * H; i++) if (cc.labels[i] !== keep) out.data[i * 4 + 3] = 0;
  // and bits only just touching it near the hand (a strap end, a fingertip) go too
  for (let i = 0; i < W * H; i++) left.data[i] = out.data[i * 4 + 3]! > 0.1 ? 1 : 0;
  const raw = components(left);
  let main = 1;
  for (let l = 2; l < raw.count; l++) if (raw.area[l]! > raw.area[main]!) main = l;
  const nearHand = new Uint8Array(raw.count);
  for (let i = 0; i < W * H; i++) if (raw.labels[i] && reach.data[i]) nearHand[raw.labels[i]!] = 1;
  for (let i = 0; i < W * H; i++) {
    const l = raw.labels[i]!;
    if (l && l !== main && nearHand[l]) out.data[i * 4 + 3] = 0;
  }

  // pinholes and hairline slits left where the hand met the weapon: filled from around them
  {
    for (let i = 0; i < W * H; i++) left.data[i] = out.data[i * 4 + 3]! > 0.5 ? 1 : 0;
    const closed = closeMask(left, 5);
    const todo = new Uint8Array(W * H);
    let n = 0;
    for (let i = 0; i < W * H; i++) {
      if (closed.data[i] && !left.data[i] && reach.data[i] && !o.drop?.data[i]) {
        todo[i] = 1;
        n++;
      }
    }
    diffuse(out, todo, n);
  }
  // the grip: the hand's middle along the handle, from what was taken away beside the handle (the map's hand may be
  // a little off the drawing), else from the map's hand
  const grip = add(origin, mul(u, handAlong ?? dot(sub(hc, origin), u)));
  const upright = turnUpright(out, grip, u);
  return {
    weapon: { name: o.name, rgba: upright.rgba, grip: upright.grip, handle: hw },
    removal: { origin, dir: u, halfWidth: hw, removed, filled, hand: hc, handRadius: R, coarse, span: [aLo, aHi], section: [sLo, sHi], shown, headJoined },
  };
}

/** Turn a picture about `pivot` so that `dir` points up; crop to what is there. */
export function turnUpright(img: RgbaImage, pivot: V, dir: V): { rgba: RgbaImage; grip: V } {
  const th = Math.atan2(-1, 0) - Math.atan2(dir[1], dir[0]);
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  // bounds of what is there, turned
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3]! <= 0.02) continue;
      const dx = x - pivot[0];
      const dy = y - pivot[1];
      const X = cs * dx - sn * dy;
      const Y = sn * dx + cs * dy;
      x0 = Math.min(x0, X);
      y0 = Math.min(y0, Y);
      x1 = Math.max(x1, X);
      y1 = Math.max(y1, Y);
    }
  }
  if (!Number.isFinite(x0)) throw new Error('nothing to turn');
  const pad = 3;
  const ox = Math.floor(x0) - pad;
  const oy = Math.floor(y0) - pad;
  const w = Math.ceil(x1) - ox + pad + 1;
  const h = Math.ceil(y1) - oy + pad + 1;
  // output pixel (X, Y) is the turned offset (X + ox, Y + oy) from the pivot; turn it back onto the source
  const inv = [cs, sn, cs * ox + sn * oy + pivot[0], -sn, cs, -sn * ox + cs * oy + pivot[1]];
  const rgba = unpremultiply(warpInverse(premultiply(img), w, h, inv));
  return { rgba, grip: [-ox, -oy] };
}

// ---------------------------------------------------------------------------------------------- grips and the rest hold

/**
 * The lowest stretch of an upright weapon that is about as thin as its handle gets: where a hand holds it (the
 * prototype's `palm_weapons.grip_row`, from the gear-character engine). A round pommel is passed over.
 */
export function gripRow(m: Mask): { grip: V; thin: number } {
  const rowSpan = (y: number): [number, number] | null => {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < m.width; x++) {
      if (!m.data[y * m.width + x]) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    return lo < 0 ? null : [lo, hi];
  };
  let y0 = -1;
  let y1 = -1;
  for (let y = 0; y < m.height; y++) {
    if (rowSpan(y)) {
      if (y0 < 0) y0 = y;
      y1 = y;
    }
  }
  if (y0 < 0) throw new Error('an empty weapon');
  const n = roundHalfEven((y1 - y0) * 0.45);
  const width = (y: number): number => {
    const s = rowSpan(y);
    return s ? s[1] - s[0] + 1 : 0;
  };
  const wv = Array.from({ length: n }, (_, k) => width(y1 - k));
  const body = wv.slice(roundHalfEven(n * 0.12)).filter((v) => v > 6).sort((a, b) => a - b);
  const thin = body.length ? body[Math.trunc(body.length * 0.08)]! : 20;
  let start = -1;
  let run = 0;
  for (let k = 0; k < n; k++) {
    if (thin * 0.8 <= wv[k]! && wv[k]! <= thin * 1.3) {
      if (start < 0) start = k;
      run++;
    } else if (start >= 0) {
      if (run >= 12) break;
      start = -1;
      run = 0;
    }
  }
  const y = start >= 0 ? y1 - start - Math.min(40, run / 2) : y1 - (y1 - y0) * 0.2;
  const s = rowSpan(Math.trunc(y)) ?? rowSpan(Math.round(y))!;
  return { grip: [(s[0] + s[1]) / 2, y], thin };
}

/** Weapon kinds held at rest at the design's own angle: a staff is planted or carried upright, not hung. */
export const UPRIGHT_AT_REST: ReadonlySet<string> = new Set(['staff']);

/**
 * How far up (share of the unit hold direction, y up) a design must hold its weapon for it to rest at the design's own
 * angle: a weapon drawn head-up beside the body turned head-down hangs its head across the legs (the brute's axe,
 * 2026-12-07).
 */
export const HEAD_UP_IN_DESIGN = 0.3;

/**
 * Rest hold. A weapon the design holds head-up, or a kind in `UPRIGHT_AT_REST`, keeps the design's own angle
 * (`holdDir`). Others hang diagonally beside the body, head down and back (the side the design holds it), as steep as
 * `HANG` degrees, but shallower when a long weapon would reach the ground. Returns where the tip (the head) rests;
 * `length` is grip to tip.
 */
export function hang(grip: V, length: number, joints: Record<string, Point>, holdDir: V, kind = ''): Point {
  if (UPRIGHT_AT_REST.has(kind) || holdDir[1] < -HEAD_UP_IN_DESIGN) return [roundHalfEven(grip[0] + holdDir[0] * length), roundHalfEven(grip[1] + holdDir[1] * length)];
  const side = holdDir[0] <= 0 ? -1 : 1;
  const root = joints.root!;
  const headTop = joints.headTop!;
  const ground = root[1] - 0.03 * (root[1] - headTop[1]);
  let a = (HANG * Math.PI) / 180;
  const room = ground - grip[1];
  if (length * Math.sin(a) > room) a = Math.asin(Math.max(0, Math.min(1, room / length)));
  return [roundHalfEven(grip[0] + side * Math.cos(a) * length), roundHalfEven(grip[1] + Math.sin(a) * length)];
}

/**
 * An upright weapon with its heavy end on top. The heavy end is the one that is long and wide (length times width
 * squared, measured from the grip over its outer quarter): a blade, an axe or hammer head, a staff's crystal, never a
 * bare handle. A picture with the heavy end at the bottom is turned half round about the grip.
 */
export function heavyEndUp(w: WeaponPicture): WeaponPicture {
  const { width: W, height: H, data } = w.rgba;
  const gy = Math.round(w.grip[1]);
  const span = (y: number): [number, number] | null => {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < W; x++) {
      if (data[(y * W + x) * 4 + 3]! <= 0.3) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    return lo < 0 ? null : [lo, hi];
  };
  /** Heaviness of the end above (-1) or below (1) the grip. */
  const end = (dir: -1 | 1): number => {
    let far = -1;
    if (dir < 0) {
      for (let y = 0; y < gy && far < 0; y++) if (span(y)) far = y;
    } else {
      for (let y = H - 1; y > gy && far < 0; y--) if (span(y)) far = y;
    }
    if (far < 0) return 0;
    const L = Math.abs(far - gy);
    let lo = Infinity;
    let hi = -Infinity;
    const from = Math.round(gy + dir * 0.75 * L);
    for (let y = Math.min(from, far); y <= Math.max(from, far); y++) {
      const s = span(y);
      if (!s) continue;
      lo = Math.min(lo, s[0]);
      hi = Math.max(hi, s[1]);
    }
    return Number.isFinite(lo) ? L * (hi - lo + 1) ** 2 : 0;
  };
  if (end(-1) >= end(1)) return w;
  const n = W * H;
  const out = new Float32Array(data.length);
  for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) out[(n - 1 - i) * 4 + c] = data[i * 4 + c]!;
  return { ...w, rgba: { width: W, height: H, data: out }, grip: [W - 1 - w.grip[0], H - 1 - w.grip[1]] };
}

// ---------------------------------------------------------------------------------------------- the character's weapons

/** The near arm's own piece (the one nearest the elbow) in its picture. */
function armNear(spec: RigSpec, pictures: Record<string, Picture>): { mask: Mask; img: RgbaImage } | undefined {
  const elN = spec.joints.elN;
  if (!elN) return undefined;
  for (const [stem, names] of Object.entries(spec.images)) {
    if (!names.includes('armNear')) continue;
    const pic = pictures[stem];
    if (!pic) return undefined;
    const img = keyGreen(pic);
    const ps = pieces(img);
    if (!ps.length) return undefined;
    return { mask: ps.reduce((b, p) => (norm(sub(p.c, elN)) < norm(sub(b.c, elN)) ? p : b)).mask, img };
  }
  return undefined;
}

/** The hand's own colours: the near arm's own fist (its piece near the map's hand). */
export function fistPalette(spec: RigSpec, pictures: Record<string, Picture>, map: Picture): { img: RgbaImage; mask: Mask } | undefined {
  const haN = spec.joints.haN;
  const arm = armNear(spec, pictures);
  if (!haN || !arm) return undefined;
  const hand = nearHandBlob(map, haN);
  const R = Math.sqrt(maskCount(hand) / Math.PI);
  const mask = maskAnd(arm.mask, dilate(hand, 2 * Math.round(R) + 1));
  return maskCount(mask) > 200 ? { img: arm.img, mask } : undefined;
}

/**
 * The character's own weapon, from its grip picture alone (hand and weapon painted together). `grip` should be the
 * picture as painted; `map` is the mannequin map (its yellow near hand says where the hand is); `trimmed` is the same
 * picture with the handle cut to what the design shows (`makeRigSpec`'s `grip`), when the spec trimmed it.
 */
export function ownWeapon(
  spec: RigSpec,
  pictures: Record<string, Picture>,
  grip: Picture,
  map: Picture,
  trimmed?: Picture,
): { weapon: WeaponPicture; removal: HandRemoval } {
  const haN = spec.joints.haN;
  if (!haN) throw new Error('the spec has no near-hand joint');
  const hold = spec.weapon.holdDir ?? unit(sub(spec.weapon.tip, spec.weapon.guard));
  const arm = armNear(spec, pictures);
  const hand = nearHandBlob(map, haN);
  const palette = fistPalette(spec, pictures, map);
  const raw = keyGreen(grip);
  // the handle as far as the design shows it: what the spec's handle trim cut away is left out
  let drop: Mask | undefined;
  if (trimmed) {
    const t = keyGreen(trimmed);
    drop = emptyMask(raw.width, raw.height);
    for (let i = 0; i < drop.data.length; i++) drop.data[i] = raw.data[i * 4 + 3]! > 0.08 && t.data[i * 4 + 3]! <= 0.08 ? 1 : 0;
  }
  return takeWeaponFromHand(raw, {
    hand,
    ...(drop ? { drop } : {}),
    ...(arm ? { arm: arm.mask } : {}),
    ...(palette ? { palette } : {}),
    towardsHead: add(haN, mul(hold, 100)),
    name: 'own',
  });
}

/**
 * Whether a weapon taken out of a hand is fit to use. It is not when the hand hid almost all of the handle that
 * matters (less than `MIN_HANDLE_SHOWN` handle widths show past the hand on the better side), or when the head is
 * not one piece with the handle (the hand hid where they join). A choke grip drawn in three-quarter view does both;
 * such a character needs its weapon painted alone.
 */
export function ownWeaponUsable(r: HandRemoval): { ok: boolean; shown: number; handleWidth: number; headJoined: boolean; reason?: string } {
  const handleWidth = 2 * r.halfWidth - 2;
  const shown = Math.max(r.shown[0], r.shown[1]) / handleWidth;
  const reasons: string[] = [];
  if (shown < MIN_HANDLE_SHOWN) reasons.push(`only ${shown.toFixed(2)} handle widths of handle show past the hand`);
  if (!r.headJoined) reasons.push('the head is not joined to the handle');
  return { ok: !reasons.length, shown, handleWidth, headJoined: r.headJoined, ...(reasons.length ? { reason: reasons.join('; ') } : {}) };
}

/** Handle widths of handle that must show past the hand for a weapon taken out of it to be used. */
export const MIN_HANDLE_SHOWN = 0.25;

/** Length of an upright weapon: rows from its top to its bottom. */
export function weaponLength(w: WeaponPicture): number {
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < w.rgba.height; y++) {
    for (let x = 0; x < w.rgba.width; x++) {
      if (w.rgba.data[(y * w.rgba.width + x) * 4 + 3]! > 0.3) {
        if (top < 0) top = y;
        bottom = y;
        break;
      }
    }
  }
  return bottom - top + 1;
}

function cropRgba(img: RgbaImage, x0: number, y0: number, w: number, h: number, keep?: Mask): RgbaImage {
  const out = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y0 + y) * img.width + x0 + x;
      const di = y * w + x;
      for (let c = 0; c < 4; c++) out[di * 4 + c] = img.data[si * 4 + c]!;
      if (keep && !keep.data[si]) out[di * 4 + 3] = 0;
    }
  }
  return { width: w, height: h, data: out };
}

function boundsOf(m: Mask): [number, number, number, number] {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      if (!m.data[y * m.width + x]) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return [x0, y0, x1 + 1, y1 + 1];
}

/**
 * The head of an upright weapon: its pixels above the grip that lie off the handle (farther from the handle's line
 * than half its width at the grip). A count of pixels; 0 for a weapon whose head is no wider than its
 * handle (a staff, a spear shaft).
 */
export function headArea(w: WeaponPicture): number {
  const { width: W, height: H, data } = w.rgba;
  const gy = Math.round(w.grip[1]);
  // the handle's line runs straight up through the grip
  const axis = w.grip[0];
  let half = w.handle;
  if (half === undefined) {
    const spans: number[] = [];
    const band = Math.max(4, Math.round(0.04 * H));
    for (let y = Math.max(0, gy - band); y <= Math.min(H - 1, gy + band); y++) {
      let lo = -1;
      let hi = -1;
      for (let x = 0; x < W; x++) {
        if (data[(y * W + x) * 4 + 3]! <= 0.3) continue;
        if (lo < 0) lo = x;
        hi = x;
      }
      if (lo >= 0) spans.push(hi - lo + 1);
    }
    if (!spans.length) return 0;
    half = median(spans) / 2;
  }
  let n = 0;
  for (let y = 0; y < gy; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3]! > 0.3 && Math.abs(x - axis) > half + 2) n++;
  return n;
}

/** The weapons on a weapons-alone sheet (on flat green, upright), left to right, each cropped to itself. */
function sheetCrops(sheet: Picture): RgbaImage[] {
  const keyed = keyGreen(sheet);
  const on = emptyMask(sheet.width, sheet.height);
  for (let i = 0; i < on.data.length; i++) on.data[i] = keyed.data[i * 4 + 3]! > 0.3 ? 1 : 0;
  const cc = components(on);
  return Array.from({ length: cc.count - 1 }, (_, i) => i + 1)
    .filter((l) => cc.area[l]! > 3000)
    .map((l) => {
      const m = labelMask(cc, l, sheet.width, sheet.height);
      return { m, b: boundsOf(m) };
    })
    .sort((a, b) => a.b[0] - b.b[0])
    .map((it) => cropRgba(keyed, it.b[0], it.b[1], it.b[2] - it.b[0], it.b[3] - it.b[1], it.m));
}

/**
 * The scale of a weapons-alone sheet from the same weapons painted into the character's fist, one per column (at the
 * character's scale): the median of their heights over the sheet's (the prototype's `palm_weapons.py`). Column `k` of
 * the fist sheet holds the sheet's weapon `k + 1` (the own weapon comes first on the sheet).
 */
export function fistSheetScale(painted: Picture, columns: FistColumn[], sheet: Picture): number {
  const alone = sheetCrops(sheet);
  const keyed = keyGreen(painted);
  const W = painted.width;
  const H = painted.height;
  const ratios: number[] = [];
  for (const e of columns) {
    const target = alone[e.col + 1];
    if (!target) continue;
    const x0 = Math.max(0, e.at[0] - 60);
    const x1 = Math.min(W, e.at[0] + e.size[0] + 60);
    const strip = emptyMask(x1 - x0, H);
    for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) strip.data[y * (x1 - x0) + x - x0] = keyed.data[(y * W + x) * 4 + 3]! > 0.3 ? 1 : 0;
    const cc = components(strip);
    if (cc.count < 2) continue;
    let big = 1;
    for (let l = 2; l < cc.count; l++) if (cc.area[l]! > cc.area[big]!) big = l;
    const b = boundsOf(labelMask(cc, big, x1 - x0, H));
    ratios.push((b[3] - b[1]) / target.height);
  }
  if (!ratios.length) throw new Error('the fist sheet shows none of the weapons on the weapons-alone sheet');
  return median(ratios);
}

/**
 * Weapons painted alone and upright on one sheet, the character's own weapon first, all at one scale, each gripped
 * where its shape says (`gripRow`). The scale is given (`fistSheetScale`), or found by matching the own weapon's head
 * on the sheet to the head of `own` (one taken from the grip picture; the head is the part both show in full), or the
 * lengths when neither has a head wider than its handle.
 */
export function weaponsFromSheet(
  sheet: Picture,
  scaleBy: { scale: number } | { own: WeaponPicture },
  names: string[] = [],
): { own: WeaponPicture; weapons: WeaponPicture[]; scale: number; by: 'given' | 'head' | 'length' } {
  const crops = sheetCrops(sheet);
  if (crops.length < 1) throw new Error('the weapon sheet holds no weapon');
  let S: number;
  let by: 'given' | 'head' | 'length' = 'given';
  if ('scale' in scaleBy) S = scaleBy.scale;
  else {
    const sheetOwn = withGripRow('own', crops[0]!);
    const a0 = headArea(scaleBy.own);
    const a1 = headArea(sheetOwn);
    by = a0 > 500 && a1 > 500 ? 'head' : 'length';
    S = by === 'head' ? Math.sqrt(a0 / a1) : weaponLength(scaleBy.own) / weaponLength(sheetOwn);
  }
  const all = crops.map((c, k) => withGripRow(k ? (names[k - 1] ?? `weapon${k}`) : 'own', scaleRgba(c, S)));
  return { own: all[0]!, weapons: all.slice(1), scale: S, by };
}

function scaleRgba(img: RgbaImage, S: number): RgbaImage {
  const w = Math.max(1, roundHalfEven(img.width * S));
  const h = Math.max(1, roundHalfEven(img.height * S));
  if (S <= 1) return unpremultiply(resizeArea(premultiply(img), w, h));
  // enlarge: bilinear
  const inv = [1 / S, 0, 0.5 / S - 0.5, 0, 1 / S, 0.5 / S - 0.5];
  return unpremultiply(warpInverse(premultiply(img), w, h, inv));
}

function withGripRow(name: string, rgba: RgbaImage): WeaponPicture {
  const m = emptyMask(rgba.width, rgba.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = rgba.data[i * 4 + 3]! > 0.3 ? 1 : 0;
  const { grip, thin } = gripRow(m);
  return { name, rgba, grip, handle: thin / 2 };
}

export interface FistColumn {
  col: number;
  /** Where the hand was put on the sheet (top-left) and its size. */
  at: Point;
  size: Point;
}

/**
 * Weapons painted into the character's own fist, one per column (the fist is at the character's scale already): each
 * is found by matching the hand we put on the sheet and taken out of the fist like the own weapon; the grip is where
 * the painted fist held it.
 */
export function weaponsFromFists(
  painted: Picture,
  handSheet: Picture,
  columns: FistColumn[],
  names: string[] = [],
  palette?: { img: RgbaImage; mask: Mask },
): { weapons: WeaponPicture[]; removals: HandRemoval[] } {
  const keyed = keyGreen(painted);
  const sheetKeyed = keyGreen(handSheet);
  let like: Uint8Array | null = null;
  if (palette) {
    const bins = new Uint32Array(4096);
    let n = 0;
    for (let i = 0; i < palette.mask.data.length; i++) {
      if (!palette.mask.data[i] || palette.img.data[i * 4 + 3]! < 0.5) continue;
      bins[colourBin(palette.img, i)]!++;
      n++;
    }
    like = paletteTable(bins, n);
  }
  const W = painted.width;
  const H = painted.height;
  const weapons: WeaponPicture[] = [];
  const removals: HandRemoval[] = [];
  for (const [k, e] of columns.entries()) {
    const [ax, ay] = e.at;
    const [w, h] = e.size;
    // the hand we put in: what is not green in its box on the sheet as sent
    const handPx: [number, number, number, number, number][] = [];
    for (let y = ay; y < ay + h; y++) {
      for (let x = ax; x < ax + w; x++) {
        const i = y * W + x;
        const r = handSheet.data[i * 3]!;
        const g = handSheet.data[i * 3 + 1]!;
        const b = handSheet.data[i * 3 + 2]!;
        if (g - Math.max(r, b) > 120) continue;
        handPx.push([x, y, r, g, b]);
      }
    }
    // where the painter left it: the shift (within 64 px) where most of its pixels keep their colour
    let best: [number, number] = [0, 0];
    let bs = -1;
    const R_ = 64;
    for (let dy = -R_; dy <= R_; dy += 2) {
      for (let dx = -R_; dx <= R_; dx += 2) {
        let sc = 0;
        for (const [x, y, r, g, b] of handPx) {
          const X = x + dx;
          const Y = y + dy;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const i = Y * W + X;
          if (Math.abs(painted.data[i * 3]! - r) + Math.abs(painted.data[i * 3 + 1]! - g) + Math.abs(painted.data[i * 3 + 2]! - b) < 90) sc++;
        }
        if (sc > bs) {
          bs = sc;
          best = [dx, dy];
        }
      }
    }
    let hand = emptyMask(W, H);
    for (const [x, y] of handPx) {
      const X = x + best[0];
      const Y = y + best[1];
      if (X >= 0 && Y >= 0 && X < W && Y < H && keyed.data[(Y * W + X) * 4 + 3]! > 0.08) hand.data[Y * W + X] = 1;
    }
    // The hand put on the sheet carries bits of the old handle above and below the fist: keep only the fist, its own
    // colours and the outline around them.
    if (like) {
      const fist = emptyMask(W, H);
      const dark = emptyMask(W, H);
      for (let i = 0; i < W * H; i++) {
        if (!hand.data[i]) continue;
        const bin = colourBin(keyed, i);
        if (like[bin]) fist.data[i] = 1;
        else if (isDark(bin)) dark.data[i] = 1;
      }
      if (maskCount(fist) > 500) {
        const cc = components(closeMask(fist, 9));
        let big = 1;
        for (let l = 2; l < cc.count; l++) if (cc.area[l]! > cc.area[big]!) big = l;
        const core = labelMask(cc, big, W, H);
        hand = maskAnd(hand, maskOr(core, maskAnd(dark, dilate(core, 13))));
      }
    }
    // the hand's colours: the arm's own fist when given, else the hand as it was given to the painter
    const given = emptyMask(W, H);
    for (const [x, y] of handPx) given.data[y * W + x] = 1;
    const { weapon, removal } = takeWeaponFromHand(keyed, { hand, palette: palette ?? { img: sheetKeyed, mask: given }, name: names[k] ?? `weapon${k + 1}` });
    // the grip is where the painted fist held it (its shape alone may not tell a pommel from the handle)
    weapons.push(weapon);
    removals.push(removal);
  }
  return { weapons, removals };
}

// ---------------------------------------------------------------------------------------------- putting it in the palm

export interface PlacedWeapon {
  spec: RigSpec;
  /** Every picture of the build, widened alike when the weapon reaches past the frame; `grip` is the weapon. */
  pictures: Record<string, Picture>;
  /** How far the frame grew on the left and top. */
  pad: Point;
}

/**
 * Put a weapon in the palm: upright, grip on the palm joint, as the `grip` picture of the build; the weapon bone runs
 * from the palm to the tip, and `weapon.holdTip` says where the tip rests (`hang`). A weapon reaching past the frame
 * widens every picture of the build alike and moves its points with it.
 */
export function placeWeapon(spec: RigSpec, pictures: Record<string, Picture>, held: WeaponPicture, label?: string): PlacedWeapon {
  // the tip is always the heavy end, at rest and in every motion
  const weapon = heavyEndUp(held);
  const palm = spec.joints.palm;
  if (!palm) throw new Error('the palm hold needs a palm joint');
  const any = pictures[Object.keys(spec.images)[0]!]!;
  const FW = any.width;
  const FH = any.height;
  const w = weapon.rgba;
  // weapon picture origin in the frame
  const ox = Math.round(palm[0] - weapon.grip[0]);
  const oy = Math.round(palm[1] - weapon.grip[1]);
  let top = -1;
  for (let y = 0; y < w.height && top < 0; y++) for (let x = 0; x < w.width; x++) if (w.data[(y * w.width + x) * 4 + 3]! > 0.3) { top = y; break; }
  // room for what reaches past the frame, and a little more
  const pl = ox < 0 ? -ox + 12 : 0;
  const pt = oy < 0 ? -oy + 12 : 0;
  const pr = ox + w.width > FW ? ox + w.width - FW + 12 : 0;
  const pb = oy + w.height > FH ? oy + w.height - FH + 12 : 0;
  const NW = FW + pl + pr;
  const NH = FH + pt + pb;
  const widen = (p: Picture): Picture => {
    if (!pl && !pt && !pr && !pb) return p;
    const d = new Uint8Array(NW * NH * 3);
    for (let i = 0; i < NW * NH; i++) d[i * 3 + 1] = 255;
    for (let y = 0; y < p.height; y++) d.set(p.data.subarray(y * p.width * 3, (y + 1) * p.width * 3), ((y + pt) * NW + pl) * 3);
    return { width: NW, height: NH, data: d };
  };
  const out: Record<string, Picture> = {};
  for (const [k, p] of Object.entries(pictures)) out[k] = widen(p);
  const layer: RgbaImage = { width: NW, height: NH, data: new Float32Array(NW * NH * 4) };
  for (let y = 0; y < w.height; y++) {
    const Y = y + oy + pt;
    if (Y < 0 || Y >= NH) continue;
    for (let x = 0; x < w.width; x++) {
      const X = x + ox + pl;
      if (X < 0 || X >= NW) continue;
      for (let c = 0; c < 4; c++) layer.data[(Y * NW + X) * 4 + c] = w.data[(y * w.width + x) * 4 + c]!;
    }
  }
  out.grip = overGreen(layer);

  const v: RigSpec = structuredClone(spec);
  const sh = (q: Point): Point => [q[0] + pl, q[1] + pt];
  if (pl || pt) {
    v.joints = Object.fromEntries(Object.entries(v.joints).map(([k, q]) => [k, sh(q)]));
    v.extraBones = v.extraBones.map((e) => [e[0], e[1], ...e.slice(2).map((x) => (Array.isArray(x) ? sh(x as Point) : x))] as [string, string, JointRef, JointRef]);
    if (v.ignore) v.ignore = Object.fromEntries(Object.entries(v.ignore).map(([k, q]) => [k, sh(q)]));
    for (const p of v.parts) if (p.cut) p.cut.outline = p.cut.outline.map(sh);
  }
  const g = v.joints.palm!;
  // the tip: the far end of the heavy end, in the direction of its middle from the grip (straight up for a straight
  // weapon; a head drawn to one side of its handle, as a three-quarter view may show it, is followed)
  let cx = 0;
  let cy = 0;
  let cn = 0;
  for (let y = 0; y < Math.min(w.height, weapon.grip[1]); y++) {
    for (let x = 0; x < w.width; x++) {
      if (w.data[(y * w.width + x) * 4 + 3]! <= 0.3) continue;
      cx += x;
      cy += y;
      cn++;
    }
  }
  let dir: V = cn ? unit([cx / cn - weapon.grip[0], cy / cn - weapon.grip[1]]) : [0, -1];
  if (!(dir[1] < 0)) dir = [0, -1];
  let reachTip = 0;
  for (let y = 0; y < w.height; y++) {
    for (let x = 0; x < w.width; x++) {
      if (w.data[(y * w.width + x) * 4 + 3]! <= 0.3) continue;
      reachTip = Math.max(reachTip, (x - weapon.grip[0]) * dir[0] + (y - weapon.grip[1]) * dir[1]);
    }
  }
  if (!(reachTip > 0)) reachTip = weapon.grip[1] - top;
  const tip: Point = toPoint([g[0] + dir[0] * reachTip, g[1] + dir[1] * reachTip]);
  const L = Math.hypot(tip[0] - g[0], tip[1] - g[1]);
  const holdDir = v.weapon.holdDir ?? v.weapon.handle ?? [0, -1];
  v.weapon.guard = g;
  v.weapon.tip = tip;
  v.weapon.holdTip = hang(g, L, v.joints, unit(holdDir), v.weapon.kind);
  v.extraBones = v.extraBones.map((e) => (e[0] === 'weapon' ? ['weapon', 'handN', 'palm', tip] : e));
  if (label) v.label = label;
  return { spec: v, pictures: out, pad: [pl, pt] };
}

/** Convex hull (counter-clockwise) of points given as the first and last pixel of each row of a mask. */
function rowHull(m: Mask, label: Int32Array, l: number): V[] {
  const pts: V[] = [];
  for (let y = 0; y < m.height; y++) {
    let lo = -1;
    let hi = -1;
    for (let x = 0; x < m.width; x++) {
      if (label[y * m.width + x] !== l) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    if (lo >= 0) pts.push([lo, y], [hi, y]);
  }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: V, a: V, b: V): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: V[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: V[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

function insideHull(h: V[], x: number, y: number): boolean {
  if (h.length < 3) return false;
  for (let i = 0; i < h.length; i++) {
    const a = h[i]!;
    const b = h[(i + 1) % h.length]!;
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

/**
 * A hand may hide part of a head or a guard beside it. Where the hand was taken away inside the outline (convex hull)
 * of a part of the weapon off the handle, fill it from the colours around it, inwards.
 */
function fillHidden(out: RgbaImage, on: Mask, zone: Mask, offBand: (x: number, y: number) => boolean): number {
  const W = out.width;
  const H = out.height;
  const rest = emptyMask(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (out.data[(y * W + x) * 4 + 3]! > 0.5 && offBand(x, y)) rest.data[y * W + x] = 1;
  const cc = components(rest);
  const todo = new Uint8Array(W * H);
  let n = 0;
  for (let l = 1; l < cc.count; l++) {
    if (cc.area[l]! < 300) continue;
    const hull = rowHull(rest, cc.labels, l);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (todo[i] || !zone.data[i] || !on.data[i] || out.data[i * 4 + 3]! > 0.5 || !offBand(x, y)) continue;
        if (!insideHull(hull, x, y)) continue;
        todo[i] = 1;
        n++;
      }
    }
  }
  diffuse(out, todo, n);
  return n;
}

/** Fill the `todo` pixels (`n` of them) from the colours around them, inwards one ring at a time. */
function diffuse(out: RgbaImage, todo: Uint8Array, n: number): void {
  const W = out.width;
  const H = out.height;
  // inwards from the known edge, one ring at a time
  let left = n;
  while (left > 0) {
    const ring: [number, number, number, number][] = [];
    for (let i = 0; i < W * H; i++) {
      if (!todo[i]) continue;
      const x = i % W;
      const y = (i - x) / W;
      let r = 0;
      let g = 0;
      let b = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx;
          const Y = y + dy;
          if ((!dx && !dy) || X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const j = Y * W + X;
          if (todo[j] || out.data[j * 4 + 3]! <= 0.5) continue;
          r += out.data[j * 4]!;
          g += out.data[j * 4 + 1]!;
          b += out.data[j * 4 + 2]!;
          k++;
        }
      }
      if (k) ring.push([i, r / k, g / k, b / k]);
    }
    if (!ring.length) break;
    for (const [i, r, g, b] of ring) {
      out.data[i * 4] = r;
      out.data[i * 4 + 1] = g;
      out.data[i * 4 + 2] = b;
      out.data[i * 4 + 3] = 1;
      todo[i] = 0;
      left--;
    }
  }
}
