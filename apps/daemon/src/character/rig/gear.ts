/**
 * Armour: put painted armour back on the character (the armour half of the prototype's `gear-test/apply_gear.py`).
 *
 * The armour sheet holds the character's own pieces as flat magenta mannequins (face cyan, hair yellow), one row per
 * armour set; an image model paints armour over them. Every painted piece is cut from its cell, scaled back up, laid
 * over the character's own piece (where the painting left the mannequin colour or the face, the character's own
 * drawing shows through), nudged a few pixels to fit the piece best, and written as a part picture of its own. The rig
 * (joints, bones, weights) is the character's own: only pictures change.
 *
 * With the palm hold the armoured arm's own fist covers the weapon, so the sheet's `fist` cells are not used.
 */
import {
  components,
  dilate,
  emptyMask,
  erode,
  hsvU8,
  keyGreen,
  maskOr,
  overGreen,
  resizeCubic,
  resizeLinear,
  roundHalfEven,
  type Mask,
  type Picture,
  type Planes,
  type RgbaImage,
} from './image.js';
import { pieces } from './read.js';
import type { Point, RigSpec } from './types.js';

/** One armour piece on the sheet (`layout.json` `armour[]`, written by the prototype's `gear-test/sheets.py`). */
export interface ArmourCell {
  set: number;
  part: string;
  /** The picture the character's own piece is in. */
  stem: string;
  /** Top-left of the piece's box in the character's frame. */
  org: Point;
  /** Size of that box in the character's frame. */
  size: Point;
  /** Top-left of the cell on the sheet. */
  at: Point;
  /** Size of the cell on the sheet. */
  ssize: Point;
  /** Sheet pixels per character pixel for this cell. */
  scale?: number;
}

export interface GearLayout {
  /** Sheet pixels per character pixel. */
  scale: number;
  armour: ArmourCell[];
  weapon?: { col: number; org: Point; at: Point; size: Point }[];
  /** The character's frame, width and height. */
  frame?: Point;
  col?: number;
  armour_sheet?: Point;
}

export interface ArmourInput {
  layout: GearLayout;
  /** The painted armour sheet. */
  painted: Picture;
  /** The sheet as sent to the painter: where it was hair yellow or face cyan, any shade of those counts. */
  sheet?: Picture;
  /** The character's face (white) in its frame: a helmet never covers it. */
  faceMask?: Picture;
  /** Armour set names by row (default iron, fur, bronze). */
  names?: string[];
  /**
   * Which of equally good shifts to use (default: the middle of them). Several shifts tie when the painted piece
   * covers the character's own piece wholly at each of them; a check may try them all.
   */
  pick?: (tied: Point[], part: string, set: number) => Point;
  /** Only these sets and pieces (default all); the others keep the character's own pictures. */
  only?: { sets?: number[]; parts?: string[] };
}

export interface ArmourSet {
  set: number;
  name: string;
  /** The character's spec with this set's part pictures in `images`. */
  spec: RigSpec;
  /** The new part pictures only (`part-<name>`), in the character's frame, on flat green. */
  parts: Record<string, Picture>;
  /** How far each piece was nudged to fit, in character pixels. */
  shifts: Record<string, Point>;
  /** Per piece, every shift that fitted as well as the one used. */
  tied: Record<string, Point[]>;
}

const DEFAULT_NAMES = ['iron', 'fur', 'bronze'];

/** RGBA plus a fifth channel; channel 4 marks mannequin/face/hair the painter left (nothing painted on top there). */
interface Keyed5 {
  width: number;
  height: number;
  rgba: RgbaImage;
  flag: Float32Array;
}

/**
 * The painted sheet, green keyed; mannequin magenta, face cyan and hair yellow also become see-through, and the
 * fifth channel marks where they were (`apply_gear.keyed`).
 */
function keyPainted(painted: Picture, sheet?: Picture): Keyed5 {
  const rgba = keyGreen(painted);
  const { width: W, height: H } = painted;
  const n = W * H;
  const flag = new Float32Array(n);
  let wasY: Mask | null = null;
  let wasC: Mask | null = null;
  if (sheet && sheet.width === W && sheet.height === H) {
    const y = emptyMask(W, H);
    const c = emptyMask(W, H);
    const hsv: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      hsvU8(sheet.data[i * 3]!, sheet.data[i * 3 + 1]!, sheet.data[i * 3 + 2]!, hsv);
      const h = hsv[0] * 2;
      if (hsv[1] > 200) {
        if (Math.abs(h - 60) < 6) y.data[i] = 1;
        if (Math.abs(h - 180) < 6) c.data[i] = 1;
      }
    }
    wasY = dilate(y, 5);
    wasC = dilate(c, 5);
  }
  const hsv: [number, number, number] = [0, 0, 0];
  const d = rgba.data;
  for (let i = 0; i < n; i++) {
    const r = toByteF(d[i * 4]!);
    const g = toByteF(d[i * 4 + 1]!);
    const b = toByteF(d[i * 4 + 2]!);
    hsvU8(r, g, b, hsv);
    const hue = hsv[0] * 2;
    const sat = hsv[1] / 255;
    const val = hsv[2] / 255;
    // a painter may shade the flat colours: magenta and its darker line colour, face cyan, hair left as hair
    // (gold and horn are below 46 degrees)
    const mag = Math.abs(hue - 300) < 22 && sat > 0.45 && val > 0.25;
    let cya = Math.abs(hue - 185) < 18 && sat > 0.4 && val > 0.35;
    let yel = Math.abs(hue - 56) < 10 && sat > 0.55 && val > 0.6;
    if (wasY && wasC) {
      yel ||= !!wasY.data[i] && Math.abs(hue - 55) < 18 && sat > 0.3;
      cya ||= !!wasC.data[i] && Math.abs(hue - 185) < 30 && sat > 0.2;
    }
    if (mag || cya || yel) {
      d[i * 4 + 3] = 0;
      flag[i] = 1;
    }
  }
  return { width: W, height: H, rgba, flag };
}

/** `(np.clip(x, 0, 1) * 255).astype(np.uint8)` for a float32 value. */
function toByteF(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.floor(Math.fround(v * 255));
}

/** Python's `int(round(x))`. */
const pyRound = (x: number): number => roundHalfEven(x);

/** `over(base, top)`: top laid over base, straight alpha, colour 0 where nothing is. */
function over(base: RgbaImage, top: RgbaImage): RgbaImage {
  const out = new Float32Array(base.data.length);
  const b = base.data;
  const t = top.data;
  for (let i = 0; i < out.length; i += 4) {
    const a = t[i + 3]!;
    const ba = b[i + 3]!;
    const oa = a + ba * (1 - a);
    out[i + 3] = oa;
    for (let c = 0; c < 3; c++) {
      const v = t[i + c]! * a + b[i + c]! * ba * (1 - a);
      out[i + c] = oa > 1e-4 ? v / Math.max(oa, 1e-4) : 0;
    }
  }
  return { width: base.width, height: base.height, data: out };
}

function maskFromPicture(p: Picture): Mask {
  const m = emptyMask(p.width, p.height);
  // the prototype reads these masks as grey and thresholds at 127; they are black and white
  for (let i = 0; i < m.data.length; i++) {
    const v = 0.299 * p.data[i * 3]! + 0.587 * p.data[i * 3 + 1]! + 0.114 * p.data[i * 3 + 2]!;
    m.data[i] = v > 127 ? 1 : 0;
  }
  return m;
}

/**
 * Lay every armour set over the character. `pictures` are the character's own pictures by stem (those in
 * `spec.images`); each set keeps them and adds its `part-*` pictures.
 */
export function applyArmour(spec: RigSpec, pictures: Record<string, Picture>, input: ArmourInput): ArmourSet[] {
  const { layout } = input;
  const S = layout.scale;
  const painted = keyPainted(input.painted, input.sheet);
  const PW = painted.width;
  const PH = painted.height;
  const [FW, FH] = layout.frame ?? [1024, 1536];
  const FACE = input.faceMask ? maskFromPicture(input.faceMask) : null;
  const faceInner = FACE ? erode(FACE, 5) : null;
  // the painted face hole: cyan that the painter kept (`cy_` in the prototype), from the raw painting
  const cyRaw = new Float32Array(PW * PH);
  for (let i = 0; i < PW * PH; i++) {
    const r = input.painted.data[i * 3]! / 255;
    const g = input.painted.data[i * 3 + 1]! / 255;
    const b = input.painted.data[i * 3 + 2]! / 255;
    cyRaw[i] = g - r > 0.35 && b - r > 0.35 ? 1 : 0;
  }
  const names = input.names ?? DEFAULT_NAMES;
  const baseLabel = spec.label.replace(' (auto)', '');
  const keyedStems = new Map<string, RgbaImage>();
  const keyedStem = (stem: string): RgbaImage => {
    let k = keyedStems.get(stem);
    if (!k) {
      const p = pictures[stem];
      if (!p) throw new Error(`armour: picture "${stem}" is missing`);
      k = keyGreen(p);
      keyedStems.set(stem, k);
    }
    return k;
  };
  const piecesOf = new Map<string, ReturnType<typeof pieces>>();

  const sets = [...new Set(layout.armour.map((e) => e.set))].sort((a, b) => a - b).filter((s) => !input.only?.sets || input.only.sets.includes(s));
  const out: ArmourSet[] = [];
  for (const s of sets) {
    const parts: Record<string, Picture> = {};
    const shifts: Record<string, Point> = {};
    const tiedBy: Record<string, Point[]> = {};
    const images: Record<string, string[]> = {};
    for (const e of layout.armour.filter((x) => x.set === s)) {
      // palm hold: the armoured arm's own fist covers the weapon, so a gauntlet over the old fist is not needed
      if (e.part === 'fist') continue;
      if (input.only?.parts && !input.only.parts.includes(e.part)) continue;
      const base = keyedStem(e.stem);
      if (base.width !== FW || base.height !== FH) throw new Error(`armour: "${e.stem}" is ${base.width}x${base.height}, the layout's frame ${FW}x${FH}`);
      const [x, y] = e.at;
      const [sw, sh] = e.ssize;
      const [w, h] = e.size;
      const [ox, oy] = e.org;
      const m = Math.trunc(0.15 * Math.max(sw, sh)); // room for armour that sticks out
      const x0 = Math.max(0, x - m);
      const y0 = Math.max(0, y - m);
      const x1 = Math.min(PW, x + sw + m);
      const y1 = Math.min(PH, y + sh + m);
      const cw = x1 - x0;
      const ch = y1 - y0;
      // the cell, 5 channels; keep only what lies mostly inside this piece's cell (no bits of the neighbours)
      const cell = new Float32Array(cw * ch * 5);
      const on = emptyMask(cw, ch);
      for (let yy = 0; yy < ch; yy++) {
        for (let xx = 0; xx < cw; xx++) {
          const si = (y0 + yy) * PW + (x0 + xx);
          const di = yy * cw + xx;
          for (let c = 0; c < 4; c++) cell[di * 5 + c] = painted.rgba.data[si * 4 + c]!;
          cell[di * 5 + 4] = painted.flag[si]!;
          on.data[di] = cell[di * 5 + 3]! > 0.1 ? 1 : 0;
        }
      }
      const cc = components(on);
      const inside = new Array<number>(cc.count).fill(0);
      for (let yy = y - y0; yy < y - y0 + sh; yy++) {
        for (let xx = x - x0; xx < x - x0 + sw; xx++) {
          if (yy < 0 || xx < 0 || yy >= ch || xx >= cw) continue;
          const l = cc.labels[yy * cw + xx]!;
          if (l) inside[l]!++;
        }
      }
      for (let i = 0; i < cw * ch; i++) {
        const l = cc.labels[i]!;
        if (!l || !(inside[l]! > 0.5 * cc.area[l]!)) cell[i * 5 + 3] = 0;
      }
      const PS = e.scale ?? S;
      const bw = pyRound(cw / PS);
      const bh = pyRound(ch / PS);
      const big = resizeCubic({ width: cw, height: ch, channels: 5, data: cell }, bw, bh);
      for (let i = 0; i < bw * bh; i++) big.data[i * 5 + 3] = Math.min(1, Math.max(0, big.data[i * 5 + 3]!));
      const gx = pyRound(ox - (x - x0) / PS);
      const gy = pyRound(oy - (y - y0) / PS);

      // the character's own piece: the pieces of its picture at this box
      let ps = piecesOf.get(e.stem);
      if (!ps) {
        ps = pieces(base);
        piecesOf.set(e.stem, ps);
      }
      let pm = emptyMask(FW, FH);
      const cx = Math.min(FW - 1, ox + Math.floor(w / 2));
      const cy = Math.min(FH - 1, oy + Math.floor(h / 2));
      for (const p of ps) {
        if (p.mask.data[cy * FW + cx] || Math.hypot(p.c[0] - (ox + w / 2), p.c[1] - (oy + h / 2)) < 0.25 * Math.max(w, h)) pm = maskOr(pm, p.mask);
      }
      const isHead = e.part === 'head' && FACE !== null;
      // fit: the shift that best covers the character's own piece (a helmet: its painted face hole onto the face)
      let fitChan: Float32Array;
      if (isHead) {
        const cyCell: Planes = { width: cw, height: ch, channels: 1, data: new Float32Array(cw * ch) };
        for (let yy = 0; yy < ch; yy++) for (let xx = 0; xx < cw; xx++) cyCell.data[yy * cw + xx] = cyRaw[(y0 + yy) * PW + x0 + xx]!;
        const cyBig = resizeLinear(cyCell, bw, bh);
        for (let i = 0; i < bw * bh; i++) big.data[i * 5 + 4] = cyBig.data[i]!;
        fitChan = cyBig.data;
      } else {
        fitChan = new Float32Array(bw * bh);
        for (let i = 0; i < bw * bh; i++) fitChan[i] = big.data[i * 5 + 3]!;
      }
      const target = isHead ? FACE! : pm;
      const tied = bestShifts(fitChan, bw, bh, target, gx, gy);
      const best = input.pick ? input.pick(tied, e.part, s) : middleOf(tied);
      tiedBy[e.part] = tied;
      const X0 = gx + best[0];
      const Y0 = gy + best[1];
      shifts[e.part] = best;

      // the armour layer in the frame
      const layer: RgbaImage = { width: FW, height: FH, data: new Float32Array(FW * FH * 4) };
      const flag5 = new Float32Array(FW * FH);
      for (let by = 0; by < bh; by++) {
        const fy = Y0 + by;
        if (fy < 0 || fy >= FH) continue;
        for (let bx = 0; bx < bw; bx++) {
          const fx = X0 + bx;
          if (fx < 0 || fx >= FW) continue;
          const si = (by * bw + bx) * 5;
          const di = fy * FW + fx;
          for (let c = 0; c < 4; c++) layer.data[di * 4 + c] = big.data[si + c]!;
          flag5[di] = big.data[si + 4]!;
        }
      }
      // the character's own drawing of this piece, a little grown
      const grown = dilate(pm, 7);
      const own: RgbaImage = { width: FW, height: FH, data: base.data.slice() };
      for (let i = 0; i < FW * FH; i++) if (!grown.data[i]) own.data[i * 4 + 3] = 0;
      if (isHead) {
        // a helmet replaces the head: the character's own drawing shows only in the face (and where the painter left
        // it bare); the painting never covers the face, so the eyes are the character's own and never doubled
        for (let i = 0; i < FW * FH; i++) {
          if (!(faceInner!.data[i] || flag5[i]! > 0.5)) own.data[i * 4 + 3] = 0;
          if (faceInner!.data[i]) layer.data[i * 4 + 3] = 0;
        }
      }
      const stem = `part-${e.part}`;
      parts[stem] = overGreen(over(own, layer));
      images[stem] = [e.part];
    }
    const replaced = new Set(Object.values(images).flat());
    for (const [stem, ns] of Object.entries(spec.images)) {
      const rest = ns.filter((n) => !replaced.has(n) || n === 'grip');
      if (rest.length) images[stem] = rest;
    }
    const setSpec: RigSpec = { ...structuredClone(spec), images, label: `${baseLabel} · ${names[s] ?? `set ${s + 1}`}` };
    out.push({ set: s, name: names[s] ?? `set${s + 1}`, spec: setSpec, parts, shifts, tied: tiedBy });
  }
  return out;
}

/**
 * The shifts (even steps within ±24 px) that best cover `target` with the piece: covered target counts, painting off
 * the target counts half against. When the painted piece covers the whole target at several shifts they score the
 * same (up to rounding); all of those are returned, in row order.
 */
function bestShifts(chan: Float32Array, bw: number, bh: number, target: Mask, gx: number, gy: number): Point[] {
  const FW = target.width;
  const FH = target.height;
  const xs: number[] = [];
  const ys: number[] = [];
  const vs: number[] = [];
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const v = chan[y * bw + x]!;
      if (v !== 0) {
        xs.push(x);
        ys.push(y);
        vs.push(v);
      }
    }
  }
  const scored: { p: Point; sc: number }[] = [];
  let bs = -Infinity;
  for (let dy = -24; dy <= 24; dy += 2) {
    for (let dx = -24; dx <= 24; dx += 2) {
      const X0 = gx + dx;
      const Y0 = gy + dy;
      let sc = 0;
      for (let k = 0; k < vs.length; k++) {
        const fx = X0 + xs[k]!;
        const fy = Y0 + ys[k]!;
        if (fx < 0 || fy < 0 || fx >= FW || fy >= FH) continue;
        sc += target.data[fy * FW + fx] ? vs[k]! : -0.5 * vs[k]!;
      }
      scored.push({ p: [dx, dy], sc });
      bs = Math.max(bs, sc);
    }
  }
  const tol = 1e-6 * Math.abs(bs) + 1e-6;
  return scored.filter((s) => s.sc >= bs - tol).map((s) => s.p);
}

/** The tied shift nearest the middle of them all (the steadiest fit on a plateau). */
function middleOf(tied: Point[]): Point {
  const mx = tied.reduce((a, p) => a + p[0], 0) / tied.length;
  const my = tied.reduce((a, p) => a + p[1], 0) / tied.length;
  return tied.reduce((best, p) => (Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(best[0] - mx, best[1] - my) ? p : best));
}
