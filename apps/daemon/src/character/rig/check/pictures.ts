/**
 * Picture checks of a rigged character (plan section 8): is every painted picture fit to build from?
 *
 * Every check here looks at pictures, not motions: the design, the part pictures (each an edit of the design in the
 * same frame), the mannequin map, the grip picture, the armour sheet and the weapons as held in the palm. Each finding
 * names the picture (`at`, a picture stem or a variant id), where in it (picture pixels), what was measured against what
 * limit, and which picture to draw again (`fix.redraw`).
 *
 * The limits were set on the four approved prototype characters (girl, mage, brute, smith, every armour set and
 * weapon), with margin; each is next to its check with the worst approved value and what a bad picture measures.
 *
 * `checkPictures` runs every check on what a build read and made (`buildCharacter(src, out, { facts: true })`); each
 * check is also exported on its own, for one picture just drawn again (`redraw.ts`) and for tests.
 */
import type { BuildFacts } from '../character.js';
import { fistIn, FIST_PART } from '../fist.js';
import { keyPainted, type ArmourCell, type GearLayout } from '../gear.js';
import {
  alphaMask,
  components,
  dilate,
  emptyMask,
  hsvU8,
  keyGreen,
  labelMask,
  maskCount,
  maskOr,
  openMask,
  type Mask,
  type Picture,
  type RgbaImage,
  type Vec,
} from '../image.js';
import { pieces, readJoints, type MapJoints } from '../read.js';
import type { Box, Point, RigSpec } from '../types.js';
import { MIN_HANDLE_SHOWN, type HandRemoval, type ownWeaponUsable } from '../weapons.js';
import type { Finding } from './report.js';

export interface PictureCheckResult {
  findings: Finding[];
  /** Codes of the checks that ran. */
  checked: string[];
}

// ---------------------------------------------------------------------------------------------- limits

/**
 * Part pictures against the design. An image model's edit is not pixel-true: the smith's hosted part pictures sit up
 * to ~60 px off the design. So a design pixel is explained when some part picture shows its colour (8 levels a
 * channel) within `PART_REACH` of the figure's height of it. What is left, opened with a `PART_OPEN` px square, is
 * missing where a piece of it is over `PART_MISSING` of the figure's area. Part pixels more than that reach outside the
 * figure, in a piece over `PART_EXTRA` of it, are extra. Approved: largest missing piece 0.13% (smith), no extra piece;
 * the smith without her braids picture: 1.43% (a braid, blamed on headthighs); the mage without her back picture: 3.3%.
 */
export const PART_REACH = 0.05;
export const PART_OPEN = 9;
export const PART_MISSING = 0.005;
export const PART_EXTRA = 0.004;

/** Grip picture: handle cut away as running through the body, share of the grip piece (the build cuts over 2%). */
export const HANDLE_TRIM = 0.02;

/**
 * Bone lengths on the mannequin map, as shares of the figure's height (head top to the ground) and near against far.
 * Approved ranges (four characters), widened: see `BONE_LIMITS`.
 */
export const BONE_LIMITS: Record<string, [number, number]> = {
  // approved: 0.231-0.371 (the smith's map draws a small head disc), 0.291-0.453 (the stocky brute), 0.081-0.188,
  // 0.088-0.155, 0.091-0.118, 0.064-0.175 (the brute's short shins)
  head: [0.15, 0.5],
  torso: [0.2, 0.55],
  upperArm: [0.05, 0.26],
  forearm: [0.05, 0.22],
  thigh: [0.05, 0.2],
  shin: [0.035, 0.25],
};
/** Near and far limbs of a pair: the longer at most this many times the shorter (approved worst 1.27). */
export const PAIR_RATIO = 1.6;

/**
 * The head's share of the figure's height in the design (top of the head to the soles, the weapon left out). The plan
 * asks for about 40%. Approved: 0.341 (smith) to 0.417 (mage); limits with margin.
 */
export const HEAD_SHARE: [number, number] = [0.28, 0.55];

/**
 * Marker colours the armour painting left (sheet pixels painted marker-like but not taken as marker by the fit): a
 * piece over `MARKER_AREA` character pixels. Keyed as the prototype did, the smith's three helmets kept a yellow strip
 * under the brim (669-787 px) and the mage's iron and bronze helmets a yellow fringe under the cheek guard (475, 381
 * px); the fit now takes the shaded hair mark as hair (`keyPainted`) and every approved set measures under the limit.
 */
export const MARKER_AREA = 250;
/** Sheet pixels from the sheet's hair and face marks within which a yellow is taken for the hair mark. */
export const MARKER_REACH = 25;

/**
 * The weapon in the palm, at rest. Approved worst (all variants of the four characters): cover 0.986, line 0.43,
 * stray 0.64 (girl), seam 0.23 (brute's armour). Bad: the brute's fist-sheet sword taken out without the fist's own
 * colours keeps old handle bits (stray 2.33); the smith's gauntlets cut with the base fist's outline, not found again
 * on the gauntlet (seam 0.55 on set 2, 0.33 on set 3); half a fist (cover 0.49).
 * - `FIST_COVER`: share of the handle at the palm (within 1.5 handle half-widths) the fist covers.
 * - `HANDLE_LINE`: how far (handle half-widths) the handle's middle strays from the grip point within the fist.
 * - `FIST_STRAY`: weapon pixels beside the handle by the fist (not the head side), uncovered, over this many handle
 *   cross-sections (handle width squared): an old handle left in the fist.
 * - `FIST_SEAM`: share of the fist overlay's edge inside the arm where the colour 3 px inside and 4 px outside differ by
 *   less than `SEAM_EVEN` (sum of RGB, 0..3): the fist cut through its glove, not on a drawn edge.
 */
export const FIST_COVER = 0.8;
export const HANDLE_LINE = 1.2;
export const FIST_STRAY = 1.2;
export const FIST_SEAM = 0.3;
export const SEAM_EVEN = 0.12;

// ---------------------------------------------------------------------------------------------- small helpers

type V = Vec;
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]];
const norm = (a: V): number => Math.hypot(a[0], a[1]);
const unit = (a: V): V => {
  const l = norm(a) || 1;
  return [a[0] / l, a[1] / l];
};
const r2 = (x: number): number => Math.round(x * 1000) / 1000;
const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** Box of a mask (x, y, width, height), or null when empty. */
export function maskBox(m: Mask): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < m.height; y++) {
    for (let x = 0; x < m.width; x++) {
      if (!m.data[y * m.width + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

const boxMiddle = (b: Box): Point => [Math.round(b[0] + b[2] / 2), Math.round(b[1] + b[3] / 2)];

/** Pixels a keyed picture surely shows (alpha over a half). */
function shown(k: RgbaImage, above = 0.5): Mask {
  return alphaMask(k, above);
}

/** The design's figure: its pieces (specks dropped). */
function figureOf(k: RgbaImage): Mask {
  let m = emptyMask(k.width, k.height);
  for (const p of pieces(k)) m = maskOr(m, p.mask);
  return m;
}

/** Pieces of a mask over `minArea`, biggest first. */
function blobs(m: Mask, minArea: number): { mask: Mask; area: number; box: Box; c: V }[] {
  const cc = components(m);
  const out: { mask: Mask; area: number; box: Box; c: V }[] = [];
  for (let l = 1; l < cc.count; l++) {
    if (cc.area[l]! < minArea) continue;
    const mask = labelMask(cc, l, m.width, m.height);
    out.push({ mask, area: cc.area[l]!, box: maskBox(mask)!, c: cc.centroid[l]! });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** A colour as one of 8 x 8 x 8 bins. */
const bin8 = (k: RgbaImage, i: number): number => {
  const q = (v: number): number => Math.min(7, Math.max(0, Math.floor(v * 8)));
  return (q(k.data[i * 4]!) << 6) | (q(k.data[i * 4 + 1]!) << 3) | q(k.data[i * 4 + 2]!);
};

// ---------------------------------------------------------------------------------------------- parts against the design

export interface PartsInput {
  /** The design (`ref`). */
  design: Picture;
  /** Part pictures by stem (only those in `images` are used). */
  pictures: Record<string, Picture>;
  /** Picture stem -> the part names in it (`char.json` `images`). */
  images: Record<string, string[]>;
}

export interface PartsMeasure {
  designArea: number;
  /** Largest unexplained piece and largest extra piece, shares of the design's area. */
  missing: number;
  extra: number;
  /** How far (px) a part's colour may be from where the design shows it. */
  reach: number;
  figure: Mask;
  /** Design pixels no part picture explains (opened), and part pixels far outside the design: for marking. */
  lost: Mask;
  extraMask: Mask;
}

/**
 * Every part picture is an edit of the design in the same frame: whatever the design shows must be in some part
 * picture in about its colour (`part-missing`), and no part picture may paint far outside the design (`part-extra`).
 * A missing piece is blamed on the picture whose own colours it shares most (hair left off a head picture is blamed on
 * the head picture).
 */
export function checkParts(input: PartsInput): PictureCheckResult & { measure: PartsMeasure } {
  const findings: Finding[] = [];
  const refK = keyGreen(input.design);
  const W = refK.width;
  const H = refK.height;
  const figure = figureOf(refK);
  const designArea = maskCount(figure);
  const fb = maskBox(figure) ?? [0, 0, W, H];
  const reach = Math.max(4, Math.round(PART_REACH * fb[3]));
  const stems = Object.keys(input.images).filter((s) => input.pictures[s]);
  const keyed = new Map<string, RgbaImage>();
  for (const s of stems) {
    const p = input.pictures[s]!;
    if (p.width !== W || p.height !== H) {
      findings.push({
        code: 'part-frame',
        level: 'fail',
        at: s,
        measured: p.width,
        limit: W,
        text: `The picture is ${p.width}x${p.height}, the design ${W}x${H}: a part picture must be the design edited in the same frame.`,
        fix: { kind: 'redraw', redraw: s, text: 'Draw it again as an edit of the design, same size and position.' },
      });
      continue;
    }
    keyed.set(s, keyGreen(p));
  }
  const ks = [...keyed.entries()];
  // which colours the part pictures show near each place: 8 x 8 x 8 colour bins per 4 x 4 cell, grown by `reach`
  const C = 4;
  const Wc = Math.ceil(W / C);
  const Hc = Math.ceil(H / C);
  const WORDS = 16;
  let near: Uint32Array = new Uint32Array(Wc * Hc * WORDS);
  for (const [, k] of ks) {
    for (let i = 0; i < W * H; i++) {
      if (k.data[i * 4 + 3]! < 0.5) continue;
      const x = i % W;
      const y = (i - x) / W;
      const b = bin8(k, i);
      near[(((y / C) | 0) * Wc + ((x / C) | 0)) * WORDS + (b >> 5)]! |= 1 << (b & 31);
    }
  }
  near = growBits(near, Wc, Hc, WORDS, Math.ceil(reach / C));
  const un = emptyMask(W, H);
  for (let i = 0; i < W * H; i++) {
    if (!figure.data[i] || refK.data[i * 4 + 3]! < 0.5) continue;
    const x = i % W;
    const y = (i - x) / W;
    const base = (((y / C) | 0) * Wc + ((x / C) | 0)) * WORDS;
    const b = bin8(refK, i);
    if (!(near[base + (b >> 5)]! & (1 << (b & 31)))) un.data[i] = 1;
  }
  const lostMask = openMask(un, PART_OPEN);
  const lost = blobs(lostMask, 50);
  // which picture should have held it: the one whose own colours the lost piece shares most
  const hist = new Map<string, Float64Array>();
  for (const [stem, k] of ks) {
    const h = new Float64Array(512);
    let n = 0;
    for (let i = 0; i < W * H; i++) {
      if (k.data[i * 4 + 3]! < 0.5) continue;
      h[bin8(k, i)]!++;
      n++;
    }
    for (let b = 0; b < 512; b++) h[b] = h[b]! / (n || 1);
    hist.set(stem, h);
  }
  const owner = (m: Mask): string => {
    let best = ks[0]?.[0] ?? 'ref';
    let bs = -1;
    for (const [stem] of ks) {
      const h = hist.get(stem)!;
      let sc = 0;
      let n = 0;
      for (let i = 0; i < m.data.length; i++) {
        if (!m.data[i]) continue;
        n++;
        const b = bin8(refK, i);
        // the colour, or one bin off it in any channel
        let f = h[b]!;
        for (const d of [1, -1, 8, -8, 64, -64]) if (b + d >= 0 && b + d < 512) f = Math.max(f, 0.5 * h[b + d]!);
        if (f > 0.002) sc++;
      }
      const s = sc / (n || 1);
      if (s > bs) {
        bs = s;
        best = stem;
      }
    }
    return best;
  };
  const missing = lost.length ? lost[0]!.area / designArea : 0;
  for (const b of lost) {
    const share = b.area / designArea;
    if (share <= PART_MISSING) continue;
    const stem = owner(b.mask);
    findings.push({
      code: 'part-missing',
      level: 'fail',
      at: stem,
      part: input.images[stem]?.join(', ') ?? stem,
      point: boxMiddle(b.box),
      box: b.box,
      measured: r2(share),
      limit: PART_MISSING,
      text: `A piece of the design (${b.box[2]}x${b.box[3]} px at ${boxMiddle(b.box).join(', ')}, ${pct(share)} of the figure) is in no part picture: none shows its colours within ${reach} px. Its colours are those of "${stem}", so it was left off that picture.`,
      fix: { kind: 'redraw', redraw: stem, text: `Draw "${stem}" again and keep everything the design shows there (around ${boxMiddle(b.box).join(', ')}); or draw that piece as a picture of its own.` },
    });
  }
  // extra: part pixels far outside the design (not the grip picture: a handle run on is the handle trim's to report)
  const grown = dilate(figure, 2 * reach + 1);
  let extra = 0;
  let extraMask = emptyMask(W, H);
  for (const [stem, k] of ks) {
    if (stem === 'grip') continue;
    const out = shown(k);
    for (let i = 0; i < W * H; i++) if (grown.data[i]) out.data[i] = 0;
    const opened = openMask(out, 5);
    extraMask = maskOr(extraMask, opened);
    for (const b of blobs(opened, 50)) {
      const share = b.area / designArea;
      extra = Math.max(extra, share);
      if (share <= PART_EXTRA) continue;
      findings.push({
        code: 'part-extra',
        level: 'fail',
        at: stem,
        part: input.images[stem]?.join(', ') ?? stem,
        point: boxMiddle(b.box),
        box: b.box,
        measured: r2(share),
        limit: PART_EXTRA,
        text: `The picture paints something the design does not show (${b.box[2]}x${b.box[3]} px at ${boxMiddle(b.box).join(', ')}, ${pct(share)} of the figure), more than ${reach} px outside the figure.`,
        fix: { kind: 'redraw', redraw: stem, text: `Draw "${stem}" again with nothing added: only what the design shows, in the same place.` },
      });
    }
  }
  return { findings, checked: ['part-missing', 'part-extra'], measure: { designArea, missing, extra, reach, figure, lost: lostMask, extraMask } };
}

/** Grow per-cell bit sets by `r` cells (a square), OR-ing rows then columns. */
function growBits(bits: Uint32Array, w: number, h: number, words: number, r: number): Uint32Array {
  if (r <= 0) return bits;
  const tmp = new Uint32Array(bits.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * words;
      for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) {
        const s = (y * w + xx) * words;
        for (let k = 0; k < words; k++) tmp[o + k]! |= bits[s + k]!;
      }
    }
  }
  const out = new Uint32Array(bits.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * words;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) {
        const s = (yy * w + x) * words;
        for (let k = 0; k < words; k++) out[o + k]! |= tmp[s + k]!;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------- grip: handle trim

export interface TrimInput {
  trimmed: number;
  gripArea: number;
  trimBox?: Box;
}

/** A handle the image model drew running on through the body: the build cuts it, the check reports it (warn). */
export function checkHandleTrim(t: TrimInput): PictureCheckResult & { measure: number } {
  const share = t.gripArea ? t.trimmed / t.gripArea : 0;
  const findings: Finding[] = [];
  if (share > HANDLE_TRIM) {
    findings.push({
      code: 'handle-through-body',
      level: 'warn',
      at: 'grip',
      part: 'grip',
      ...(t.trimBox ? { box: t.trimBox, point: boxMiddle(t.trimBox) } : {}),
      measured: r2(share),
      limit: HANDLE_TRIM,
      text: `The grip picture draws the handle on past what the design shows, through the body (${t.trimmed} px, ${pct(share)} of the weapon); the build cut it off where the design stops showing it.`,
      fix: { kind: 'redraw', redraw: 'grip', text: 'Usable as built. If the cut handle looks short, draw the grip picture again with the handle only as long as the design shows it.' },
    });
  }
  return { findings, checked: ['handle-through-body'], measure: share };
}

// ---------------------------------------------------------------------------------------------- own weapon

export interface OwnWeaponInput {
  removal: HandRemoval;
  usable: ReturnType<typeof ownWeaponUsable>;
  /** A weapons-alone sheet is there (its first weapon is used instead). */
  weaponsAlone: boolean;
}

/**
 * The own weapon taken out of the grip picture must show enough handle past the hand and its head joined to the
 * handle; a choke grip in three-quarter view hides both (the smith). Without a weapons-alone sheet that is a fail
 * asking for the weapon to be painted alone; with one, a note that it is used.
 */
export function checkOwnWeapon(o: OwnWeaponInput): PictureCheckResult {
  const findings: Finding[] = [];
  if (!o.usable.ok) {
    const point: Point = [Math.round(o.removal.hand[0]), Math.round(o.removal.hand[1])];
    const r = Math.round(o.removal.handRadius);
    findings.push({
      code: 'grip-hides-handle',
      level: o.weaponsAlone ? 'warn' : 'fail',
      at: 'grip',
      part: 'grip',
      point,
      box: [point[0] - r, point[1] - r, 2 * r + 1, 2 * r + 1],
      measured: r2(o.usable.shown),
      limit: MIN_HANDLE_SHOWN,
      text: `The hand in the grip picture hides the weapon: ${o.usable.reason ?? 'too little handle shows'}. The weapon cannot be taken out of the hand${o.weaponsAlone ? '; the one painted alone (weapons-alone) is used' : ''}.`,
      fix: o.weaponsAlone
        ? { kind: 'redraw', redraw: 'weapons-alone', text: 'Nothing to do: the weapon painted alone is used. Draw weapons-alone again only if that weapon is wrong.' }
        : {
            kind: 'redraw',
            redraw: 'weapons-alone',
            text: 'Paint the weapon alone: one upright picture of it on flat green, the own weapon first (gear/weapons-alone.png).',
          },
    });
  }
  return { findings, checked: ['grip-hides-handle'] };
}

// ---------------------------------------------------------------------------------------------- mannequin map

export interface MapMeasure {
  /** Bone lengths over the figure's height, and near over far per pair (longer over shorter). */
  bones: Record<string, number>;
  pairs: Record<string, number>;
}

const SEGMENT_OF: Record<string, string> = {
  neck: 'head (white) and body (grey)',
  headTop: 'head (white)',
  elN: 'near upper arm (red) and forearm (orange)',
  wrN: 'near forearm (orange) and hand (yellow)',
  haN: 'near hand (yellow)',
  shN: 'near upper arm (red)',
  elF: 'far upper arm (magenta) and forearm (purple)',
  wrF: 'far forearm (purple) and hand (pink)',
  haF: 'far hand (pink)',
  shF: 'far upper arm (magenta)',
  knN: 'near thigh (blue) and shin (cyan)',
  anN: 'near shin (cyan) and foot (teal)',
  toN: 'near foot (teal)',
  hpN: 'near thigh (blue)',
  knF: 'far thigh (brown) and shin (tan)',
  anF: 'far shin (tan) and foot (olive)',
  toF: 'far foot (olive)',
  hpF: 'far thigh (brown)',
  hip: 'both thighs',
};

/** The mannequin map reads every joint, and its bones are of plausible length (`map-joints`, `bone-length`). */
export function checkMap(map: Picture, read: MapJoints = readJoints(map)): PictureCheckResult & { measure: MapMeasure } {
  const findings: Finding[] = [];
  const measure: MapMeasure = { bones: {}, pairs: {} };
  const figure: Box = [0, 0, map.width, map.height];
  for (const j of read.missing) {
    findings.push({
      code: 'map-joints',
      level: 'fail',
      at: 'map',
      part: j,
      box: figure,
      text: `The mannequin map does not show joint "${j}": it is read where ${SEGMENT_OF[j] ?? 'two segment colours'} meet, and that colour is missing or too small.`,
      fix: { kind: 'redraw', redraw: 'map', text: 'Draw the mannequin map again: every body segment in its own flat colour, touching its neighbours, on flat green.' },
    });
  }
  const J = read.joints;
  const need = ['headTop', 'neck', 'hip', 'shN', 'elN', 'wrN', 'shF', 'elF', 'wrF', 'hpN', 'knN', 'anN', 'hpF', 'knF', 'anF', 'toN', 'toF'];
  if (need.some((k) => !J[k])) return { findings, checked: ['map-joints', 'bone-length'], measure };
  const d = (a: string, b: string): number => Math.hypot(J[a]![0] - J[b]![0], J[a]![1] - J[b]![1]);
  const ground = Math.max(J.toN![1], J.toF![1]);
  const H = ground - J.headTop![1];
  const bones: [string, string, string, string][] = [
    ['head', 'headTop', 'neck', ''],
    ['torso', 'neck', 'hip', ''],
    ['upperArmN', 'shN', 'elN', 'upperArm'],
    ['upperArmF', 'shF', 'elF', 'upperArm'],
    ['forearmN', 'elN', 'wrN', 'forearm'],
    ['forearmF', 'elF', 'wrF', 'forearm'],
    ['thighN', 'hpN', 'knN', 'thigh'],
    ['thighF', 'hpF', 'knF', 'thigh'],
    ['shinN', 'knN', 'anN', 'shin'],
    ['shinF', 'knF', 'anF', 'shin'],
  ];
  for (const [name, a, b, kind] of bones) {
    const share = H > 0 ? d(a, b) / H : 0;
    measure.bones[name] = r2(share);
    const [lo, hi] = BONE_LIMITS[kind || name]!;
    if (share >= lo && share <= hi) continue;
    findings.push({
      code: 'bone-length',
      level: 'fail',
      at: 'map',
      part: name,
      point: [Math.round((J[a]![0] + J[b]![0]) / 2), Math.round((J[a]![1] + J[b]![1]) / 2)],
      measured: r2(share),
      limit: share < lo ? lo : hi,
      text: `On the mannequin map the ${name} (${a} to ${b}) is ${pct(share)} of the figure's height; a chibi's is ${pct(lo)} to ${pct(hi)}.`,
      fix: { kind: 'redraw', redraw: 'map', text: `Draw the mannequin map again over the design: the ${name}'s colour exactly where the design's ${name} is.` },
    });
  }
  for (const pair of ['upperArm', 'forearm', 'thigh', 'shin']) {
    const n = measure.bones[pair + 'N']!;
    const f = measure.bones[pair + 'F']!;
    const ratio = Math.max(n, f) / Math.max(1e-6, Math.min(n, f));
    measure.pairs[pair] = r2(ratio);
    if (ratio <= PAIR_RATIO) continue;
    findings.push({
      code: 'bone-length',
      level: 'fail',
      at: 'map',
      part: pair,
      measured: r2(ratio),
      limit: PAIR_RATIO,
      point: J[pair === 'upperArm' ? 'elN' : pair === 'forearm' ? 'wrN' : pair === 'thigh' ? 'knN' : 'anN']!,
      text: `On the mannequin map one ${pair} is ${ratio.toFixed(2)} times as long as the other.`,
      fix: { kind: 'redraw', redraw: 'map', text: `Draw the mannequin map again: the near and far ${pair} about as long as each other, as the design draws them.` },
    });
  }
  return { findings, checked: ['map-joints', 'bone-length'], measure };
}

// ---------------------------------------------------------------------------------------------- head size

/**
 * The head's share of the figure's height in the design. The head is the head picture's piece (the one nearest the
 * map's head), its height over the design's figure from the top over the head to the soles; the weapon (what the grip
 * picture shows off the head) is left out, so a raised axe does not count as height. Runs once the head picture is
 * there; a design drawn tall fails here and is drawn again (`redraw: 'ref'`).
 */
export function checkHeadSize(input: { design: Picture; head: Picture; joints: Record<string, Point>; grip?: Picture; figure?: Mask }): PictureCheckResult & {
  measure: number;
} {
  const findings: Finding[] = [];
  const k = keyGreen(input.design);
  const W = k.width;
  const H = k.height;
  const fig = input.figure ?? figureOf(k);
  const J = input.joints;
  const want: V = J.neck && J.headTop ? [(J.neck[0] + J.headTop[0]) / 2, (J.neck[1] + J.headTop[1]) / 2] : [W / 2, H / 4];
  const hp = pieces(keyGreen(input.head));
  if (!hp.length) return { findings, checked: ['head-size'], measure: NaN };
  const head = hp.reduce((b, p) => (norm(sub(p.c, want)) < norm(sub(b.c, want)) ? p : b));
  const hb = maskBox(head.mask)!;
  let weapon: Mask | null = null;
  if (input.grip && input.grip.width === W && input.grip.height === H) {
    weapon = shown(keyGreen(input.grip));
    const keepHead = dilate(head.mask, 31);
    for (let i = 0; i < W * H; i++) if (keepHead.data[i]) weapon.data[i] = 0;
  }
  let top = Infinity;
  let bottom = -Infinity;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!fig.data[i] || weapon?.data[i]) continue;
      if (x >= hb[0] && x < hb[0] + hb[2] && y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  const share = Number.isFinite(top) && bottom > top ? hb[3] / (bottom - top) : 0;
  const [lo, hi] = HEAD_SHARE;
  if (share < lo || share > hi) {
    findings.push({
      code: 'head-size',
      level: 'fail',
      at: 'ref',
      part: 'head',
      point: boxMiddle(hb),
      box: hb,
      measured: r2(share),
      limit: share < lo ? lo : hi,
      text: `The head is ${pct(share)} of the figure's height in the design (head ${hb[3]} px, figure ${Number.isFinite(top) ? bottom - top : 0} px); a chibi's head is about 40% (${pct(lo)} to ${pct(hi)}).`,
      fix: {
        kind: 'redraw',
        redraw: 'ref',
        text: share < lo ? 'Draw the design again as a chibi: a big head about 40% of the height, short body and limbs.' : 'Draw the design again whole: the head about 40% of the height, the body and legs under it.',
      },
    });
  }
  return { findings, checked: ['head-size'], measure: share };
}

// ---------------------------------------------------------------------------------------------- armour markers

export interface MarkerInput {
  layout: GearLayout;
  painted: Picture;
  /** The sheet as sent (its yellow says where hair was). */
  sheet?: Picture;
  /** The character's face mask (white): a helmet's own face hole there is never shown. */
  faceMask?: Picture;
  /** Per set, how far each piece was nudged to fit (`ArmourSet.shifts`). */
  shifts: Record<number, Record<string, Point>>;
  names?: string[];
  /** Key the painting as the prototype did (no shaded hair mark taken as hair): what the fit's fixes are for. */
  prototypeKey?: boolean;
}

export interface MarkerMeasure {
  /** Per set and piece, the biggest leftover marker piece in character pixels. */
  worst: Record<string, number>;
  /** Leftover marker pixels on the painted sheet (sheet pixels), for marking. */
  marks: Mask;
}

const HUES: [string, number, number, number, number][] = [
  // name, hue (degrees), +/- degrees, min saturation, min value
  ['magenta', 300, 30, 0.35, 0.3],
  ['cyan', 185, 25, 0.3, 0.35],
  // the hair mark painted as shaded hair is a deeper yellow (hue 44-52 on the smith) than the plain mark; bronze and
  // gold armour are below 40 degrees
  ['yellow', 56, 14, 0.45, 0.5],
];

/**
 * Marker colours left on the armour after it is laid over the character: the mannequin's magenta, the face's cyan
 * and the hair's yellow, painted as a shade the fit did not take as marker (a yellow hair mark painted as a gradient
 * stays as a yellow strip under a helmet's brim). Looked for on the painted sheet, in what the fit keeps of each cell;
 * yellow only where the sheet had hair (gold armour is not a marker).
 */
export function checkMarkers(input: MarkerInput): PictureCheckResult & { measure: MarkerMeasure } {
  const findings: Finding[] = [];
  const { layout, painted } = input;
  const PW = painted.width;
  const PH = painted.height;
  const measure: MarkerMeasure = { worst: {}, marks: emptyMask(PW, PH) };
  const keyed = keyPainted(painted, input.sheet, { prototype: !!input.prototypeKey });
  // where the sheet had hair yellow and face cyan, grown a little (steel is blue-grey, gold is yellow: not markers)
  let hair: Mask | null = null;
  let faceC: Mask | null = null;
  if (input.sheet && input.sheet.width === PW && input.sheet.height === PH) {
    hair = emptyMask(PW, PH);
    faceC = emptyMask(PW, PH);
    const hsv: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < PW * PH; i++) {
      hsvU8(input.sheet.data[i * 3]!, input.sheet.data[i * 3 + 1]!, input.sheet.data[i * 3 + 2]!, hsv);
      if (hsv[1] > 200 && Math.abs(hsv[0] * 2 - 60) < 6) hair.data[i] = 1;
      if (hsv[1] > 200 && Math.abs(hsv[0] * 2 - 180) < 6) faceC.data[i] = 1;
    }
    // yellow counts near the hair and the face (a painter shades the hair mark on under a helmet's brim, over the
    // mannequin), cyan only on the face
    hair = dilate(maskOr(hair, faceC), 2 * MARKER_REACH + 1);
    faceC = dilate(faceC, 9);
  }
  const face = input.faceMask ? faceOf(input.faceMask) : null;
  const names = input.names ?? ['iron', 'fur', 'bronze'];
  const hsv: [number, number, number] = [0, 0, 0];
  for (const e of layout.armour) {
    if (e.part === 'fist') continue;
    const shift = input.shifts[e.set]?.[e.part];
    if (!shift) continue;
    const { x0, y0, cw, ch, keep } = cellKeep(e, keyed.rgba, PW, PH);
    const PS = e.scale ?? layout.scale;
    const left = emptyMask(cw, ch);
    for (let yy = 0; yy < ch; yy++) {
      for (let xx = 0; xx < cw; xx++) {
        const ci = yy * cw + xx;
        if (!keep.data[ci]) continue;
        const si = (y0 + yy) * PW + x0 + xx;
        if (keyed.rgba.data[si * 4 + 3]! < 0.5) continue;
        hsvU8(painted.data[si * 3]!, painted.data[si * 3 + 1]!, painted.data[si * 3 + 2]!, hsv);
        const hue = hsv[0] * 2;
        const sat = hsv[1] / 255;
        const val = hsv[2] / 255;
        let hit = '';
        for (const [name, h0, dh, s0, v0] of HUES) {
          const dd = Math.abs(((hue - h0 + 540) % 360) - 180);
          if (dd < dh && sat > s0 && val > v0) hit = name;
        }
        if (!hit) continue;
        if (hit === 'yellow' && !(hair?.data[si] ?? false)) continue;
        if (hit === 'cyan' && !(faceC?.data[si] ?? false)) continue;
        // a helmet's face hole: hidden under the character's own face
        if (face && e.part === 'head') {
          const fx = Math.round(e.org[0] + (x0 + xx - e.at[0]) / PS + shift[0]);
          const fy = Math.round(e.org[1] + (y0 + yy - e.at[1]) / PS + shift[1]);
          if (fx >= 0 && fy >= 0 && fx < face.width && fy < face.height && face.data[fy * face.width + fx]) continue;
        }
        left.data[ci] = 1;
        measure.marks.data[si] = 1;
      }
    }
    const found = blobs(left, 3);
    const key = `${names[e.set] ?? `set${e.set + 1}`}/${e.part}`;
    const worstSheet = found.length ? found[0]!.area : 0;
    measure.worst[key] = Math.round(worstSheet / (PS * PS));
    for (const b of found) {
      const area = b.area / (PS * PS);
      if (area <= MARKER_AREA) continue;
      const fx = Math.round(e.org[0] + (x0 + b.box[0] - e.at[0]) / PS + shift[0]);
      const fy = Math.round(e.org[1] + (y0 + b.box[1] - e.at[1]) / PS + shift[1]);
      const box: Box = [fx, fy, Math.max(1, Math.round(b.box[2] / PS)), Math.max(1, Math.round(b.box[3] / PS))];
      findings.push({
        code: 'marker-left',
        level: 'fail',
        at: 'armour-painted',
        part: `${key}`,
        point: boxMiddle(box),
        box,
        measured: Math.round(area),
        limit: MARKER_AREA,
        text: `Armour set ${e.set + 1} (${names[e.set] ?? ''}), ${e.part}: about ${Math.round(area)} px of marker colour are left on the armour (a shaded mark the fit did not take as marker), at ${boxMiddle(box).join(', ')} on the character.`,
        fix: {
          kind: 'redraw',
          redraw: 'armour-painted',
          text: `Draw the armour sheet again: paint over every magenta mannequin pixel, leave the cyan face and yellow hair marks flat and unshaded (or put the real hair on the sheet).`,
        },
      });
    }
  }
  return { findings, checked: ['marker-left'], measure };
}

function faceOf(p: Picture): Mask {
  const m = emptyMask(p.width, p.height);
  for (let i = 0; i < m.data.length; i++) m.data[i] = 0.299 * p.data[i * 3]! + 0.587 * p.data[i * 3 + 1]! + 0.114 * p.data[i * 3 + 2]! > 127 ? 1 : 0;
  return dilate(m, 5);
}

/** What the armour fit keeps of a cell on the painted sheet (`applyArmour`): the pieces mostly inside the cell. */
function cellKeep(e: ArmourCell, rgba: RgbaImage, PW: number, PH: number): { x0: number; y0: number; cw: number; ch: number; keep: Mask } {
  const [x, y] = e.at;
  const [sw, sh] = e.ssize;
  const m = Math.trunc(0.15 * Math.max(sw, sh));
  const x0 = Math.max(0, x - m);
  const y0 = Math.max(0, y - m);
  const x1 = Math.min(PW, x + sw + m);
  const y1 = Math.min(PH, y + sh + m);
  const cw = x1 - x0;
  const ch = y1 - y0;
  const on = emptyMask(cw, ch);
  for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) on.data[yy * cw + xx] = rgba.data[((y0 + yy) * PW + x0 + xx) * 4 + 3]! > 0.1 ? 1 : 0;
  // marker pixels were made see-through by the key; count them in: they are where the painting left the mannequin
  const cc = components(on);
  const inside = new Array<number>(cc.count).fill(0);
  for (let yy = y - y0; yy < y - y0 + sh; yy++) {
    for (let xx = x - x0; xx < x - x0 + sw; xx++) {
      if (yy < 0 || xx < 0 || yy >= ch || xx >= cw) continue;
      const l = cc.labels[yy * cw + xx]!;
      if (l) inside[l]!++;
    }
  }
  const keep = emptyMask(cw, ch);
  for (let i = 0; i < cw * ch; i++) {
    const l = cc.labels[i]!;
    if (l && inside[l]! > 0.5 * cc.area[l]!) keep.data[i] = 1;
  }
  return { x0, y0, cw, ch, keep };
}

// ---------------------------------------------------------------------------------------------- the weapon in the fist

export interface HeldInput {
  /** Variant id (`smith-a2`), the finding's `at`. */
  id: string;
  spec: RigSpec;
  /** The variant's pictures as built: `grip` is the weapon, upright, placed in the palm. */
  pictures: Record<string, Picture>;
  /** Which picture to draw again when this weapon or armour set is wrong. */
  redraw: string;
  /** The fist overlay to judge (default: as the build cuts it, `fistIn`). Tests pass a wrong cut here. */
  fist?: Mask;
}

export interface HeldMeasure {
  /** Share of the handle at the palm the fist covers. */
  cover: number;
  /** Largest stray of the handle's middle from the grip point within the fist, handle half-widths. */
  line: number;
  /** Weapon showing beside the handle by the fist, handle cross-sections. */
  stray: number;
  /** Share of the fist overlay's edge inside the arm that runs through one even colour (a cut, not a drawn edge). */
  seam: number;
  /** The handle's half width at the grip, px. */
  handle: number;
}

/**
 * The weapon in the palm (plan section 8, "fist and handle on one line, the fist or gauntlet covering the handle"),
 * per weapon and per armour set:
 * - `handle-line`: the handle runs straight through the fist (upright picture, rows within the fist).
 * - `fist-cover`: at rest (the weapon turned about the palm to its rest direction, the hand as drawn) the fist or
 *   gauntlet covers the handle where it holds it.
 * - `fist-stray`: nothing of the weapon shows beside the handle by the fist, short of the head side (an old handle
 *   left in the fist).
 * - `fist-cut`: the fist overlay's edge inside the arm follows a drawn edge (the cuff, the wrist's line), not one even
 *   colour: a fist cut through its glove leaves the rest of the glove under the weapon.
 */
export function checkHeld(input: HeldInput): PictureCheckResult & { measure: HeldMeasure } {
  const { spec } = input;
  const findings: Finding[] = [];
  const checked = ['handle-line', 'fist-cover', 'fist-stray', 'fist-cut'];
  const palm = spec.joints.palm;
  const gripPic = input.pictures.grip;
  const armStem = Object.entries(spec.images).find(([, ns]) => ns.includes('armNear'))?.[0];
  const measure: HeldMeasure = { cover: 1, line: 0, stray: 0, seam: 0, handle: 0 };
  if (!palm || !gripPic || !armStem || !input.pictures[armStem] || !spec.weapon.holdTip) return { findings, checked, measure };
  const Wf = gripPic.width;
  const Hf = gripPic.height;
  const weapon = shown(keyGreen(gripPic));
  // the handle's half width at the grip row, and its line through the fist (upright picture)
  const rowSpan = (y: number): [number, number] | null => {
    if (y < 0 || y >= Hf) return null;
    let x = Math.round(palm[0]);
    if (!weapon.data[y * Wf + x]) {
      let best = -1;
      for (let d = 1; d < 40 && best < 0; d++) {
        if (x - d >= 0 && weapon.data[y * Wf + x - d]) best = x - d;
        else if (x + d < Wf && weapon.data[y * Wf + x + d]) best = x + d;
      }
      if (best < 0) return null;
      x = best;
    }
    let lo = x;
    let hi = x;
    while (lo > 0 && weapon.data[y * Wf + lo - 1]) lo--;
    while (hi < Wf - 1 && weapon.data[y * Wf + hi + 1]) hi++;
    return [lo, hi];
  };
  // the handle's half width: the narrower rows round the grip (a stub or a guard only widens a row)
  const halfs: number[] = [];
  for (let y = Math.round(palm[1]) - 40; y <= Math.round(palm[1]) + 40; y++) {
    const s = rowSpan(y);
    if (s) halfs.push((s[1] - s[0] + 1) / 2);
  }
  halfs.sort((a, b) => a - b);
  const h = halfs.length ? Math.max(2, halfs[Math.floor(halfs.length / 4)]!) : 6;
  measure.handle = r2(h);
  // the fist overlay as the build cuts it from this variant's arm picture
  const armK = keyGreen(input.pictures[armStem]!);
  const elN = spec.joints.elN!;
  const armPieces = pieces(armK);
  const arm = armPieces.length ? armPieces.reduce((b, p) => (norm(sub(p.c, elN)) < norm(sub(b.c, elN)) ? p : b)).mask : emptyMask(Wf, Hf);
  const fistPart = spec.parts.find((p) => p.name === FIST_PART);
  const overlay = !!fistPart?.cut || !!input.fist;
  let fist: Mask;
  if (input.fist) fist = input.fist;
  else if (fistPart?.cut) fist = fistIn(armK, arm, fistPart.cut.outline, palm, elN);
  else fist = arm; // the weapon under the whole arm: the arm covers it
  const fistR = overlay ? Math.max(2 * h, Math.sqrt(maskCount(fist) / Math.PI)) : 3 * h;
  // the handle's line through the fist, upright
  let line = 0;
  for (let y = Math.round(palm[1] - fistR); y <= Math.round(palm[1] + fistR); y++) {
    const s = rowSpan(y);
    if (!s) continue;
    if ((s[1] - s[0] + 1) / 2 > 2 * h) continue; // a guard or a head: not the handle
    line = Math.max(line, Math.abs((s[0] + s[1]) / 2 - palm[0]) / h);
  }
  measure.line = r2(line);
  // at rest: the weapon turned about the palm from upright to its rest direction
  const u0 = unit(sub(spec.weapon.tip, palm));
  const u1 = unit(sub(spec.weapon.holdTip, palm));
  const cs = u0[0] * u1[0] + u0[1] * u1[1];
  const sn = u0[0] * u1[1] - u0[1] * u1[0];
  const R = Math.ceil(2.5 * fistR + 4 * h);
  let inBand = 0;
  let inBandCovered = 0;
  const stray = emptyMask(Wf, Hf);
  for (let y = Math.max(0, Math.round(palm[1] - R)); y <= Math.min(Hf - 1, Math.round(palm[1] + R)); y++) {
    for (let x = Math.max(0, Math.round(palm[0] - R)); x <= Math.min(Wf - 1, Math.round(palm[0] + R)); x++) {
      const qx = x - palm[0];
      const qy = y - palm[1];
      // back to the upright picture
      const sx = Math.round(palm[0] + cs * qx + sn * qy);
      const sy = Math.round(palm[1] - sn * qx + cs * qy);
      if (sx < 0 || sy < 0 || sx >= Wf || sy >= Hf || !weapon.data[sy * Wf + sx]) continue;
      const i = y * Wf + x;
      if (Math.hypot(qx, qy) <= 1.5 * h) {
        inBand++;
        if (fist.data[i]) inBandCovered++;
      }
      if (fist.data[i]) continue;
      const along = qx * u1[0] + qy * u1[1];
      const across = Math.abs(-qx * u1[1] + qy * u1[0]);
      if (across > h + 4 && along < 0.5 * fistR && Math.hypot(qx, qy) < 2.2 * fistR) stray.data[i] = 1;
    }
  }
  const cover = inBand ? inBandCovered / inBand : 1;
  measure.cover = r2(cover);
  const cs2 = (2 * h) ** 2;
  const strayBlob = blobs(stray, 1)[0];
  measure.stray = r2((strayBlob?.area ?? 0) / cs2);
  // the overlay's edge inside the arm: the colour a little inside against a little outside, across the edge
  let edge = 0;
  let even = 0;
  const evenAt = emptyMask(Wf, Hf);
  if (overlay) {
    const dirs: V[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    const inArmOnly = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < Wf && y < Hf && !!arm.data[y * Wf + x] && !fist.data[y * Wf + x];
    const inFist = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < Wf && y < Hf && !!fist.data[y * Wf + x] && armK.data[(y * Wf + x) * 4 + 3]! > 0.5;
    const fb = maskBox(fist);
    if (fb) {
      for (let y = fb[1]; y < fb[1] + fb[3]; y++) {
        for (let x = fb[0]; x < fb[0] + fb[2]; x++) {
          if (!fist.data[y * Wf + x]) continue;
          let n = 0;
          let sum = 0;
          for (const [dx, dy] of dirs) {
            if (!inArmOnly(x + dx, y + dy)) continue;
            const ox = x + 4 * dx;
            const oy = y + 4 * dy;
            const ix = x - 3 * dx;
            const iy = y - 3 * dy;
            if (!inArmOnly(ox, oy) || !inFist(ix, iy) || armK.data[(oy * Wf + ox) * 4 + 3]! < 0.5) continue;
            const a = (iy * Wf + ix) * 4;
            const o = (oy * Wf + ox) * 4;
            sum += Math.abs(armK.data[a]! - armK.data[o]!) + Math.abs(armK.data[a + 1]! - armK.data[o + 1]!) + Math.abs(armK.data[a + 2]! - armK.data[o + 2]!);
            n++;
          }
          if (!n) continue;
          edge++;
          if (sum / n < SEAM_EVEN) {
            even++;
            evenAt.data[y * Wf + x] = 1;
          }
        }
      }
    }
  }
  const seam = edge >= 20 ? even / edge : 0;
  measure.seam = r2(seam);
  const P: Point = [Math.round(palm[0]), Math.round(palm[1])];
  const fb = maskBox(fist) ?? [P[0], P[1], 1, 1];
  if (line > HANDLE_LINE) {
    findings.push({
      code: 'handle-line',
      level: 'fail',
      at: input.id,
      part: 'grip',
      point: P,
      box: fb,
      measured: measure.line,
      limit: HANDLE_LINE,
      text: `The handle does not run straight through the fist: within the fist its middle strays ${line.toFixed(1)} handle half-widths from the grip point.`,
      fix: { kind: 'redraw', redraw: input.redraw, text: 'Draw the weapon again with a straight handle, held where the handle is.' },
    });
  }
  if (cover < FIST_COVER) {
    findings.push({
      code: 'fist-cover',
      level: 'fail',
      at: input.id,
      part: FIST_PART,
      point: P,
      box: fb,
      measured: measure.cover,
      limit: FIST_COVER,
      text: `The fist covers only ${pct(cover)} of the handle where it holds it: the handle shows over the fist, or the hand misses it.`,
      fix: { kind: 'redraw', redraw: input.redraw, text: 'Draw it again with the hand closed round the handle (a fist or gauntlet as big as the design draws it).' },
    });
  }
  if (strayBlob && strayBlob.area / cs2 > FIST_STRAY) {
    findings.push({
      code: 'fist-stray',
      level: 'fail',
      at: input.id,
      part: 'grip',
      point: boxMiddle(strayBlob.box),
      box: strayBlob.box,
      measured: measure.stray,
      limit: FIST_STRAY,
      text: `Beside the handle at the fist, ${strayBlob.area} px of the weapon picture show off the handle's line (an old handle or bits of a hand left in the weapon).`,
      fix: { kind: 'redraw', redraw: input.redraw, text: 'Draw the weapon again with nothing but the weapon: no hand, no second handle.' },
    });
  }
  if (seam > FIST_SEAM) {
    const eb = maskBox(evenAt) ?? fb;
    findings.push({
      code: 'fist-cut',
      level: 'fail',
      at: input.id,
      part: FIST_PART,
      point: boxMiddle(eb),
      box: eb,
      measured: measure.seam,
      limit: FIST_SEAM,
      text: `The fist drawn over the weapon is cut through one even colour along ${pct(seam)} of its edge: the cut runs through the glove or gauntlet, so the rest of it shows under the handle.`,
      fix: { kind: 'redraw', redraw: input.redraw, text: 'Draw the glove or gauntlet again as one closed shape round the fist, its edge (a cuff line) at the wrist.' },
    });
  }
  return { findings, checked, measure };
}

// ---------------------------------------------------------------------------------------------- all of them

/** Every picture check on what a build read and made (`buildCharacter(src, out, { facts: true })`). */
export function checkPictures(facts: BuildFacts, built: { own: HandRemoval; ownUsable: ReturnType<typeof ownWeaponUsable> }): PictureCheckResult & {
  measures: {
    parts: PartsMeasure;
    trim: number;
    map: MapMeasure;
    head: number;
    markers?: MarkerMeasure;
    held: Record<string, HeldMeasure>;
  };
} {
  const findings: Finding[] = [];
  const checked: string[] = [];
  const take = (r: PictureCheckResult): void => {
    findings.push(...r.findings);
    checked.push(...r.checked);
  };
  const { pictures } = facts;
  const parts = checkParts({ design: pictures.ref!, pictures, images: facts.source.images });
  take(parts);
  const trim = checkHandleTrim(facts.trim);
  take(trim);
  take(checkOwnWeapon({ removal: built.own, usable: built.ownUsable, weaponsAlone: facts.weaponsAlone }));
  const map = checkMap(facts.map, facts.mapRead ?? readJoints(facts.map));
  take(map);
  const joints = (facts.mapRead ?? readJoints(facts.map)).joints;
  const headStem = Object.entries(facts.source.images).find(([, ns]) => ns.includes('head'))?.[0];
  let head = NaN;
  if (headStem && pictures[headStem]) {
    const r = checkHeadSize({ design: pictures.ref!, head: pictures[headStem]!, joints, ...(pictures.grip ? { grip: pictures.grip } : {}), figure: parts.measure.figure });
    take(r);
    head = r.measure;
  }
  let markers: MarkerMeasure | undefined;
  if (facts.gear?.painted && facts.armour.length) {
    const shifts: Record<number, Record<string, Point>> = {};
    for (const s of facts.armour) shifts[s.set] = s.shifts;
    const m = checkMarkers({
      layout: facts.gear.layout,
      painted: facts.gear.painted,
      ...(facts.gear.sheet ? { sheet: facts.gear.sheet } : {}),
      ...(facts.gear.faceMask ? { faceMask: facts.gear.faceMask } : {}),
      shifts,
    });
    take(m);
    markers = m.measure;
  }
  const held: Record<string, HeldMeasure> = {};
  for (const b of facts.builds) {
    const redraw =
      b.kind === 'armour' ? 'armour-painted' : b.kind === 'weapon' ? (facts.extraFrom === 'fists' ? 'weapon-painted' : 'weapons-alone') : facts.ownUsed === facts.ownTaken ? 'grip' : 'weapons-alone';
    const r = checkHeld({ id: b.id, spec: b.spec, pictures: b.pictures, redraw });
    take(r);
    held[b.id] = r.measure;
  }
  return { findings, checked: [...new Set(checked)].sort(), measures: { parts: parts.measure, trim: trim.measure, map: map.measure, head, ...(markers ? { markers } : {}), held } };
}

