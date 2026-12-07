/**
 * Armour: put painted armour back on the character (the armour half of the prototype's `gear-test/apply_gear.py`).
 *
 * The armour sheet holds the character's own pieces as flat magenta mannequins (face cyan, hair yellow), one row per
 * armour set; an image model paints armour over them. Every painted piece is cut from its cell, scaled back up, laid
 * over the character's own piece (where the painting left the mannequin colour or the face, the character's own
 * drawing shows through), nudged a few pixels to fit the piece best, and written as a part picture of its own. The rig
 * (joints, bones, weights) is the character's own: only pictures change.
 *
 * Beyond the prototype: the painting is keyed with fewer specks and the hair mark shaded on as hair is taken as hair
 * (`keyPainted`), cells are scaled premultiplied (no green or yellow fringes), and a helmet is laid over the face by
 * `helmetOverFace` (own hair under the brim, the face set into the helmet's own opening with a softened edge).
 *
 * With the palm hold the armoured arm's own fist covers the weapon, so the sheet's `fist` cells are not used.
 */
import {
  closeMask,
  components,
  dilate,
  emptyMask,
  erode,
  hsvU8,
  keyGreen,
  maskAnd,
  maskOr,
  openMask,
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
/** Cell channels: RGBA (premultiplied while scaled), face cyan, inner hair. */
const CELL_CHANNELS = 6;

/** RGBA plus a fifth channel; channel 4 marks mannequin/face/hair the painter left (nothing painted on top there). */
export interface Keyed5 {
  width: number;
  height: number;
  rgba: RgbaImage;
  flag: Float32Array;
  /** The face cyan the painter left (a helmet's face hole). */
  cyan: Uint8Array;
  /**
   * Hair the painter put inside a helmet's face hole, over where the sheet had the mannequin's skull or face: the
   * yellow hair mark shaded on under a brim. The character's own drawing shows there (its own hair, same place).
   */
  inner: Uint8Array;
}

export interface KeyOptions {
  /**
   * Key exactly as the prototype did (`apply_gear.keyed`): its loose shade rules, no specks put back, no shaded hair
   * mark followed, no inner hair. For showing what the fixes are for.
   */
  prototype?: boolean;
}

/** Hue window of the hair mark painted as shaded hair (the smith's is 38-58 degrees; bronze and gold sit lower). */
const HAIR_HUE: [number, number] = [39, 66];
/** The most sheet pixels an enclosed mark may have to count as a speck of the painting. */
const SPECK = 12;
/** How far (sheet pixels) the shaded hair mark is followed from the mark itself. */
const HAIR_REACH = 12;

/**
 * The painted sheet, green keyed; mannequin magenta, face cyan and hair yellow also become see-through, and the
 * fifth channel marks where they were (`apply_gear.keyed`).
 *
 * Beyond the prototype (unless `prototype`):
 * - The loose "any shade where the sheet had hair or face" rule needs some value: near-black outline pixels have no
 *   hue to speak of and were keyed as hair or face (holes in the brute's dark helmet lines). Its face cyan stops short
 *   of blue-grey steel (hue 205 and up: the brute's iron cheek guard was keyed as face), its hair yellow needs some
 *   saturation and starts above bronze (pale horn, bronze and its highlights at 37-40 degrees were keyed as hair).
 * - A mark that the painting wholly encloses (touching no background and no other mark) is the painting's own colour
 *   when it is a speck, or yellow away from the face (a highlight on gold): put back. Near the face, yellow is hair
 *   seen between a nose guard and a cheek guard, and stays a mark.
 * - The hair mark shaded on as deeper hair (an image model paints the flat yellow as a gradient) is followed from the
 *   mark through hair-coloured pixels and keyed as hair too.
 * - That hair, where it lies over the sheet's skull or face and reaches the face hole, is `inner` hair: under a brim.
 */
export function keyPainted(painted: Picture, sheet?: Picture, opts: KeyOptions = {}): Keyed5 {
  const rgba = keyGreen(painted);
  const { width: W, height: H } = painted;
  const n = W * H;
  const flag = new Float32Array(n);
  const cyan = new Uint8Array(n);
  const inner = new Uint8Array(n);
  const fixes = !opts.prototype;
  let wasY: Mask | null = null;
  let wasC: Mask | null = null;
  let sheetY: Mask | null = null;
  let sheetSkull: Mask | null = null;
  if (sheet && sheet.width === W && sheet.height === H) {
    const y = emptyMask(W, H);
    const c = emptyMask(W, H);
    const skull = emptyMask(W, H);
    const hsv: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      hsvU8(sheet.data[i * 3]!, sheet.data[i * 3 + 1]!, sheet.data[i * 3 + 2]!, hsv);
      const h = hsv[0] * 2;
      if (hsv[1] > 200) {
        if (Math.abs(h - 60) < 6) y.data[i] = 1;
        if (Math.abs(h - 180) < 6) c.data[i] = 1;
        if (Math.abs(h - 180) < 6 || Math.abs(h - 300) < 6) skull.data[i] = 1;
      }
    }
    sheetY = y;
    sheetSkull = skull;
    wasY = dilate(y, 5);
    wasC = dilate(c, 5);
  }
  const hsv: [number, number, number] = [0, 0, 0];
  const d = rgba.data;
  // kind per pixel: 1 magenta, 2 cyan, 4 yellow; `bg` where the painting is background (green)
  const kind = new Uint8Array(n);
  const hairy = fixes ? emptyMask(W, H) : null;
  const warm = fixes ? emptyMask(W, H) : null;
  const bg = emptyMask(W, H);
  for (let i = 0; i < n; i++) {
    if (d[i * 4 + 3]! < 0.1) bg.data[i] = 1;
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
      yel ||= !!wasY.data[i] && Math.abs(hue - 55) < 18 && sat > (fixes ? 0.5 : 0.3) && (!fixes || (val > 0.3 && hue > 40));
      cya ||= !!wasC.data[i] && Math.abs(hue - 185) < 30 && sat > 0.2 && (!fixes || (val > 0.3 && hue < 205));
    }
    kind[i] = (mag ? 1 : 0) | (cya ? 2 : 0) | (yel ? 4 : 0);
    if (hairy && !bg.data[i] && hue >= HAIR_HUE[0] && hue <= HAIR_HUE[1] && sat > 0.55 && val > 0.25) hairy.data[i] = 1;
    if (warm && !bg.data[i] && hue >= 10 && hue <= 70 && sat > 0.35) warm.data[i] = 1;
  }
  if (fixes) {
    putBackEnclosed(kind, bg, W, H);
    if (sheetY && sheetSkull) followHair(kind, hairy!, warm!, bg, sheetY, sheetSkull, inner, W, H);
  }
  for (let i = 0; i < n; i++) {
    if (kind[i]) {
      d[i * 4 + 3] = 0;
      flag[i] = 1;
      if (kind[i]! & 2) cyan[i] = 1;
    }
  }
  return { width: W, height: H, rgba, flag, cyan, inner };
}

/**
 * Marks the painting wholly encloses (touching no background and no other mark) stay painted when they are specks, or
 * yellow away from the face hole (highlights on gold armour).
 */
function putBackEnclosed(kind: Uint8Array, bg: Mask, W: number, H: number): void {
  for (const [bit, others] of [
    [4, 1 | 2],
    [1, 2 | 4],
    [2, 1 | 4],
  ] as const) {
    const m = emptyMask(W, H);
    const open = emptyMask(W, H);
    for (let i = 0; i < W * H; i++) {
      if (kind[i]! & bit) m.data[i] = 1;
      else if (bg.data[i] || kind[i]! & others) open.data[i] = 1;
    }
    const cc = components(m);
    const touches = new Uint8Array(cc.count);
    // a highlight: yellow away from the face hole
    const line = new Uint8Array(cc.count).fill(bit === 4 ? 1 : 0);
    if (bit === 4) {
      const face = emptyMask(W, H);
      for (let i = 0; i < W * H; i++) if (kind[i]! & 2) face.data[i] = 1;
      const nearFace = dilate(face, 31);
      for (let i = 0; i < W * H; i++) if (nearFace.data[i]) line[cc.labels[i]!] = 0;
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const l = cc.labels[y * W + x]!;
        if (!l || touches[l] || (cc.area[l]! > SPECK && !line[l])) continue;
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) {
          touches[l] = 1;
          continue;
        }
        for (let dy = -1; dy <= 1 && !touches[l]; dy++) for (let dx = -1; dx <= 1; dx++) if (open.data[(y + dy) * W + x + dx]) touches[l] = 1;
      }
    }
    for (let i = 0; i < W * H; i++) {
      const l = cc.labels[i]!;
      if (l && !touches[l] && (cc.area[l]! <= SPECK || line[l])) kind[i] = kind[i]! & ~bit;
    }
  }
}

/**
 * The hair mark painted as shaded hair: followed from the yellow mark (its solid part, not thin anti-aliased edges)
 * through hair-coloured pixels, up to `HAIR_REACH`, and keyed as yellow. Hair over the sheet's skull or face that
 * reaches the face hole (cyan) is `inner`: hair under the brim, where the character's own hair belongs.
 */
function followHair(kind: Uint8Array, hairy: Mask, warm: Mask, bg: Mask, sheetY: Mask, sheetSkull: Mask, inner: Uint8Array, W: number, H: number): void {
  const n = W * H;
  const yel = emptyMask(W, H);
  for (let i = 0; i < n; i++) if (kind[i]! & 4) yel.data[i] = 1;
  let front = openMask(yel, 3);
  const hair = maskOr(yel, front);
  for (let step = 0; step < HAIR_REACH; step++) {
    const grown = dilate(front, 3);
    let any = false;
    const next = emptyMask(W, H);
    for (let i = 0; i < n; i++) {
      if (grown.data[i] && hairy.data[i] && !hair.data[i]) {
        hair.data[i] = 1;
        next.data[i] = 1;
        any = true;
      }
    }
    if (!any) break;
    front = next;
  }
  for (let i = 0; i < n; i++) if (hair.data[i]) kind[i] = kind[i]! | 4;
  // the hair's own outline and anti-aliased rim: thin warm painting along the hair (thick armour is kept)
  const solid = emptyMask(W, H);
  for (let i = 0; i < n; i++) solid.data[i] = !bg.data[i] && !kind[i] ? 1 : 0;
  const thick = openMask(solid, 3);
  const byHair = dilate(hair, 5);
  for (let i = 0; i < n; i++) {
    if (solid.data[i] && !thick.data[i] && byHair.data[i] && warm.data[i]) {
      hair.data[i] = 1;
      kind[i] = kind[i]! | 4;
    }
  }
  // crumbs of painting left alone in the hair (a dark strand tip): part of the hair
  const left = emptyMask(W, H);
  for (let i = 0; i < n; i++) left.data[i] = !bg.data[i] && !kind[i] ? 1 : 0;
  const crumbs = components(left);
  const byHair1 = dilate(hair, 3);
  const touch = new Uint8Array(crumbs.count);
  for (let i = 0; i < n; i++) if (crumbs.labels[i] && byHair1.data[i]) touch[crumbs.labels[i]!] = 1;
  for (let i = 0; i < n; i++) {
    const l = crumbs.labels[i]!;
    if (l && touch[l] && crumbs.area[l]! <= SPECK) kind[i] = kind[i]! | 4;
  }
  // inner: hair over the sheet's skull or face (not its hair, not beside the figure), in pieces that reach the face hole
  const offHair = dilate(sheetY, 3);
  const m = emptyMask(W, H);
  const face = emptyMask(W, H);
  for (let i = 0; i < n; i++) {
    // inside the face hole the hair needs no mark to start from: any hair colour off the sheet's hair counts
    if ((hair.data[i] || hairy.data[i]) && !offHair.data[i] && sheetSkull.data[i]) m.data[i] = 1;
    if (kind[i]! & 2) face.data[i] = 1;
  }
  const nearFace = dilate(face, 5);
  const cc = components(m);
  const reach = new Uint8Array(cc.count);
  for (let i = 0; i < n; i++) if (cc.labels[i] && nearFace.data[i]) reach[cc.labels[i]!] = 1;
  const innerM = emptyMask(W, H);
  for (let i = 0; i < n; i++) {
    if (cc.labels[i] && reach[cc.labels[i]!] && cc.area[cc.labels[i]!]! >= 12) {
      inner[i] = 1;
      innerM.data[i] = 1;
      kind[i] = kind[i]! | 4;
    }
  }
  // its rim: the brim's shadow painted on the hair (a darker, warmer shade), a few pixels
  const rim = dilate(innerM, 9);
  for (let i = 0; i < n; i++) {
    if (rim.data[i] && !kind[i] && warm.data[i] && sheetSkull.data[i]) {
      inner[i] = 1;
      kind[i] = kind[i]! | 4;
    }
  }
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
      // the cell: RGBA, face cyan, inner hair; keep only what lies mostly inside this piece's cell (no bits of the
      // neighbours)
      const C = CELL_CHANNELS;
      const cell = new Float32Array(cw * ch * C);
      const on = emptyMask(cw, ch);
      for (let yy = 0; yy < ch; yy++) {
        for (let xx = 0; xx < cw; xx++) {
          const si = (y0 + yy) * PW + (x0 + xx);
          const di = yy * cw + xx;
          for (let c = 0; c < 4; c++) cell[di * C + c] = painted.rgba.data[si * 4 + c]!;
          cell[di * C + 4] = painted.cyan[si]!;
          cell[di * C + 5] = painted.inner[si]!;
          on.data[di] = cell[di * C + 3]! > 0.1 ? 1 : 0;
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
        if (!l || !(inside[l]! > 0.5 * cc.area[l]!)) cell[i * C + 3] = 0;
        // premultiplied: the colour of what was keyed away (green, the yellow hair mark) must not bleed into the
        // edges of what stays when the cell is scaled up (green and yellow fringes)
        for (let c = 0; c < 3; c++) cell[i * C + c] = cell[i * C + c]! * cell[i * C + 3]!;
      }
      const PS = e.scale ?? S;
      const bw = pyRound(cw / PS);
      const bh = pyRound(ch / PS);
      const big = resizeCubic({ width: cw, height: ch, channels: C, data: cell }, bw, bh);
      for (let i = 0; i < bw * bh; i++) {
        const a = Math.min(1, Math.max(0, big.data[i * C + 3]!));
        big.data[i * C + 3] = a;
        for (let c = 0; c < 3; c++) big.data[i * C + c] = a > 1e-4 ? Math.min(1, Math.max(0, big.data[i * C + c]! / a)) : 0;
      }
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
        fitChan = resizeLinear(cyCell, bw, bh).data;
      } else {
        fitChan = new Float32Array(bw * bh);
        for (let i = 0; i < bw * bh; i++) fitChan[i] = big.data[i * C + 3]!;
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
      const cyanF = emptyMask(FW, FH);
      const innerF = emptyMask(FW, FH);
      for (let by = 0; by < bh; by++) {
        const fy = Y0 + by;
        if (fy < 0 || fy >= FH) continue;
        for (let bx = 0; bx < bw; bx++) {
          const fx = X0 + bx;
          if (fx < 0 || fx >= FW) continue;
          const si = (by * bw + bx) * C;
          const di = fy * FW + fx;
          for (let c = 0; c < 4; c++) layer.data[di * 4 + c] = big.data[si + c]!;
          cyanF.data[di] = big.data[si + 4]! > 0.5 ? 1 : 0;
          innerF.data[di] = big.data[si + 5]! > 0.5 ? 1 : 0;
        }
      }
      // the character's own drawing of this piece, a little grown
      const grown = dilate(pm, 7);
      const own: RgbaImage = { width: FW, height: FH, data: base.data.slice() };
      for (let i = 0; i < FW * FH; i++) if (!grown.data[i]) own.data[i * 4 + 3] = 0;
      if (isHead) helmetOverFace(own, layer, FACE!, cyanF, innerF, Math.max(w, h));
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
 * A helmet over the character's own head (`own` and `layer` are changed in place). The character's own drawing shows
 * in its face, in the helmet's face hole (the cyan the painter kept), in the hair under the brim (`inner`), and next
 * to the face wherever the painting left nothing. Metal that reaches into the face from outside (a cheek guard, a nose
 * guard) stays on top, so the face is cut by the helmet's own painted edge, not by the face mask; the painting's
 * other marks inside the face (its painted eyes and lines) never show, so the eyes are never doubled. The edge
 * between the two is softened by a few pixels: the face sits in the helmet instead of being pasted on it.
 */
function helmetOverFace(own: RgbaImage, layer: RgbaImage, faceMask: Mask, cyan: Mask, inner: Mask, size: number): void {
  const { width: W, height: H } = faceMask;
  const n = W * H;
  const odd = (v: number): number => 2 * Math.max(1, Math.round(v / 2)) + 1;
  // the face mask is cut coarsely (steps, notches): rounded, so no step of it shows as an edge
  const fb = boxBlur(faceMask, Math.round(0.015 * size));
  const face = emptyMask(W, H);
  for (let i = 0; i < n; i++) face.data[i] = fb[i]! > 0.5 ? 1 : 0;
  const faceInner = erode(face, 5);
  // crumbs of painting floating free of the helmet (bits of the hair mark's dark strands): dropped
  const any = emptyMask(W, H);
  for (let i = 0; i < n; i++) any.data[i] = layer.data[i * 4 + 3]! > 0.05 ? 1 : 0;
  const bits = components(any);
  const crumb = Math.max(4, Math.round((0.02 * size) ** 2));
  for (let i = 0; i < n; i++) if (bits.labels[i] && bits.area[bits.labels[i]!]! < crumb) layer.data[i * 4 + 3] = 0;
  const painted = emptyMask(W, H);
  for (let i = 0; i < n; i++) painted.data[i] = layer.data[i * 4 + 3]! >= 0.5 ? 1 : 0;
  // metal reaching into the face: painting too thick to be a painted line, in pieces that run on outside the face
  const thick = openMask(painted, odd(0.025 * size));
  const cc = components(thick);
  const inFace = new Uint8Array(cc.count);
  const outside = new Uint8Array(cc.count);
  const faceOut = dilate(face, 3);
  for (let i = 0; i < n; i++) {
    const l = cc.labels[i]!;
    if (!l) continue;
    if (faceInner.data[i]) inFace[l] = 1;
    if (!faceOut.data[i]) outside[l] = 1;
  }
  const metal0 = emptyMask(W, H);
  for (let i = 0; i < n; i++) {
    const l = cc.labels[i]!;
    if (l && inFace[l] && outside[l]) metal0.data[i] = 1;
  }
  const metal = maskAnd(dilate(metal0, 3), painted);
  const near = dilate(face, odd(0.03 * size));
  // the helmet's face hole is beside the face (a stray cyan-ish fleck up on the helmet is not)
  const beside = dilate(face, odd(0.12 * size));
  const show = emptyMask(W, H);
  for (let i = 0; i < n; i++) {
    if (metal.data[i]) continue;
    if (faceInner.data[i] || (cyan.data[i] && beside.data[i]) || inner.data[i] || (near.data[i] && !painted.data[i])) show.data[i] = 1;
  }
  // thin painting inside what shows (the painter's strands and lines over the face hole) is not armour
  const around = maskOr(closeMask(show, odd(0.03 * size)), dilate(show, 7));
  for (let i = 0; i < n; i++) if (around.data[i] && !metal.data[i] && (!thick.data[i] || !painted.data[i])) show.data[i] = 1;
  // a hole the helmet and the face close in (hair the painter left between a nose guard and the helmet's side): the
  // character's own head is seen through it, never the empty background
  const shut = closeMask(maskOr(painted, show), 5);
  const free = emptyMask(W, H);
  for (let i = 0; i < n; i++) free.data[i] = shut.data[i] ? 0 : 1;
  const fc = components(free);
  const open = new Uint8Array(fc.count);
  for (let x = 0; x < W; x++) {
    open[fc.labels[x]!] = 1;
    open[fc.labels[(H - 1) * W + x]!] = 1;
  }
  for (let y = 0; y < H; y++) {
    open[fc.labels[y * W]!] = 1;
    open[fc.labels[y * W + W - 1]!] = 1;
  }
  // (beside the face only: not a pocket at the helmet's rim, where the head under it would show in bits)
  for (let i = 0; i < n; i++) if (fc.labels[i] && !open[fc.labels[i]!] && !painted.data[i] && beside.data[i]) show.data[i] = 1;
  // likewise a notch in the helmet's outline beside the face (its side left open over the hair; not a gap up between
  // a horn and the helmet)
  const hull = closeMask(maskOr(painted, show), odd(0.08 * size));
  for (let i = 0; i < n; i++) if (hull.data[i] && beside.data[i] && !painted.data[i]) show.data[i] = 1;
  // the head under the helmet reaches a little past what shows, so the helmet's soft edge lies over it, never over
  // nothing (a see-through seam)
  const ownW = boxBlur(dilate(show, 9), 2);
  const layW = boxBlur(show, 2);
  for (let i = 0; i < n; i++) {
    own.data[i * 4 + 3] = own.data[i * 4 + 3]! * ownW[i]!;
    layer.data[i * 4 + 3] = layer.data[i * 4 + 3]! * (1 - layW[i]!);
  }
}

/** A mask's (2r+1)-square mean, 0..1 per pixel (pixels outside the image count as 0). */
function boxBlur(m: Mask, r: number): Float32Array {
  const { width: W, height: H } = m;
  const k = 2 * r + 1;
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  const line = new Float64Array(Math.max(W, H) + 1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) line[x + 1] = line[x]! + m.data[y * W + x]!;
    for (let x = 0; x < W; x++) tmp[y * W + x] = (line[Math.min(W, x + r + 1)]! - line[Math.max(0, x - r)]!) / k;
  }
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) line[y + 1] = line[y]! + tmp[y * W + x]!;
    for (let y = 0; y < H; y++) out[y * W + x] = (line[Math.min(H, y + r + 1)]! - line[Math.max(0, y - r)]!) / k;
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
