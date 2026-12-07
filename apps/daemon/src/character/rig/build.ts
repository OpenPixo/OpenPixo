/**
 * Build a character from its painted part pictures (the prototype's `build_char.py`): key the green, match
 * each piece to its part by where the part's bones say it should be, mesh every part, and pack the atlas.
 */
import {
  components,
  dilate,
  emptyMask,
  encodeRgbaPng,
  hsvU8,
  keyGreen,
  labelMask,
  maskOr,
  openMask,
  resizeArea,
  roundHalfEven,
  roundTo,
  type Mask,
  type Picture,
  type RgbaImage,
  type Vec,
} from './image.js';
import { fistIn, fistLayer } from './fist.js';
import { meshPart, type JointCut } from './mesh.js';
import { pieces, type Piece } from './read.js';
import { CORE_BONES, TARGET_ROWS } from './template.js';
import type { BoneRow, Box, BuiltPart, FaceEllipse, JointRef, PartSpec, Point, RigData, RigSpec } from './types.js';

/** Atlas pixels per picture pixel. */
export const ATLAS_SCALE = 0.5;
export const ATLAS_WIDTH = 1024;
/** Gap between atlas cells, so mipmaps do not bleed. */
const PAD = 3;

type Row = readonly [string, string | null, JointRef, JointRef | null, ...string[]];

/** The skeleton of a character: core bones, then its extra bones, then the IK targets. */
export function boneTable(spec: RigSpec): Row[] {
  const core = CORE_BONES as readonly Row[];
  return [...core.slice(0, -TARGET_ROWS), ...spec.extraBones, ...core.slice(-TARGET_ROWS)];
}

function resolve(spec: RigSpec, p: JointRef): Point {
  if (typeof p !== 'string') return p;
  const v = spec.joints[p];
  if (!v) throw new Error(`joint "${p}" is missing`);
  return v;
}

/** Where a part should be in its picture: its `at` joint, or the mean of its bones' middles. */
export function expectedCentre(spec: RigSpec, bones: Row[], part: PartSpec): Vec {
  if (part.at) return resolve(spec, part.at);
  const rows = new Map(bones.map((r) => [r[0], r]));
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const b of part.bones) {
    const name = typeof b === 'string' ? b : b.b;
    const r = rows.get(name);
    if (!r) throw new Error(`part "${part.name}" names unknown bone "${name}"`);
    if (r[3] === null) continue;
    const a = resolve(spec, r[2]);
    const c = resolve(spec, r[3]);
    sx += (a[0] + c[0]) / 2;
    sy += (a[1] + c[1]) / 2;
    n++;
  }
  return [sx / n, sy / n];
}

interface Cut {
  name: string;
  box: Box;
  img: RgbaImage;
  verts: number[];
  tris: number[];
  face?: FaceEllipse;
}

/** Match a picture's pieces to the part names it holds. Names starting with `-` are found and dropped. */
function matchPieces(spec: RigSpec, bones: Row[], stem: string, ps: Piece[]): Map<string, Piece[]> {
  const names = spec.images[stem]!;
  if (names.length === 1) return new Map([[names[0]!, ps]]);
  const parts = new Map(spec.parts.map((p) => [p.name, p]));
  const want = new Map<string, Vec>();
  for (const n of names) {
    if (n.startsWith('-')) {
      const at = spec.ignore?.[n];
      if (!at) throw new Error(`${stem}: no place given for "${n}"`);
      want.set(n, at);
    } else {
      const part = parts.get(n);
      if (!part) throw new Error(`${stem}: no part named "${n}"`);
      want.set(n, expectedCentre(spec, bones, part));
    }
  }
  // the largest few pieces only; then nearest pairs first
  const cand = ps
    .map((p, i) => ({ p, i }))
    .sort((a, b) => b.p.area - a.p.area || a.i - b.i)
    .slice(0, names.length * 2)
    .map((e) => e.p);
  const pairs: { d: number; i: number; n: string }[] = [];
  cand.forEach((p, i) => {
    for (const n of names) {
      const w = want.get(n)!;
      pairs.push({ d: Math.hypot(p.c[0] - w[0], p.c[1] - w[1]), i, n });
    }
  });
  pairs.sort((a, b) => a.d - b.d || a.i - b.i || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  const groups = new Map<string, Piece[]>();
  const used = new Set<number>();
  for (const { i, n } of pairs) {
    if (groups.has(n) || used.has(i)) continue;
    groups.set(n, [cand[i]!]);
    used.add(i);
  }
  const missing = names.filter((n) => !groups.has(n));
  if (missing.length) throw new Error(`${stem}: could not find ${missing.join(', ')}`);
  return groups;
}

/**
 * The knees and elbows a limb part holds, from the joints of its bones: a part on the thigh or the shin (or both) holds
 * the knee, a part on the upper arm or forearm the elbow. A part cut at the joint gets the loop on its own side only
 * (the other line leaves the picture).
 */
export function jointCuts(spec: RigSpec, part: PartSpec): JointCut[] {
  const names = new Set(part.bones.filter((b): b is string => typeof b === 'string'));
  const cuts: JointCut[] = [];
  const unit = (a: Point, b: Point): Vec => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  for (const s of ['N', 'F']) {
    for (const [limb, root, mid, end] of [
      ['leg', 'hp', 'kn', 'an'],
      ['arm', 'sh', 'el', 'wr'],
    ] as const) {
      if (!names.has(`${limb}${s}1`) && !names.has(`${limb}${s}2`)) continue;
      const a = spec.joints[root + s];
      const j = spec.joints[mid + s];
      const b = spec.joints[end + s];
      if (!a || !j || !b) continue;
      cuts.push({ at: [j[0], j[1]], upper: unit(a, j), lower: unit(j, b) });
    }
  }
  return cuts;
}

function cutPart(rgba: RgbaImage, group: Piece[], name: string, step: number, cuts: readonly JointCut[] = [], head = false): Cut {
  const { width: W, height: Hh } = rgba;
  let m: Mask = emptyMask(W, Hh);
  for (const p of group) m = maskOr(m, p.mask);
  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  for (let y = 0; y < Hh; y++) {
    for (let x = 0; x < W; x++) {
      if (!m.data[y * W + x]) continue;
      if (x < xmin) xmin = x;
      if (x > xmax) xmax = x;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
  }
  const x0 = Math.max(0, xmin - 6);
  const y0 = Math.max(0, ymin - 6);
  const x1 = Math.min(W, xmax + 7);
  const y1 = Math.min(Hh, ymax + 7);
  // a little extra round the piece keeps its soft edge
  const sel = dilate(m, 7);
  const w = x1 - x0;
  const h = y1 - y0;
  const crop = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y0 + y) * W + x0 + x;
      const di = (y * w + x) * 4;
      crop[di] = rgba.data[si * 4]!;
      crop[di + 1] = rgba.data[si * 4 + 1]!;
      crop[di + 2] = rgba.data[si * 4 + 2]!;
      crop[di + 3] = sel.data[si] ? rgba.data[si * 4 + 3]! : 0;
    }
  }
  const box: Box = [x0, y0, w, h];
  const { verts, tris } = meshPart(sel, box, step, 5, cuts);
  const cut: Cut = { name, box, img: { width: w, height: h, data: crop }, verts, tris };
  if (head) {
    const f = findFace(rgba, m);
    if (f) cut.face = { at: f.at, radii: f.radii, angle: f.angle };
  }
  return cut;
}

/**
 * An overlay part: the fist of `group` (its part's piece), found in this picture with `outline` as the hint (`fistIn`),
 * faded out where it meets the rest of the piece (`fistLayer`), meshed on its own. Drawn over the same pixels of the
 * part itself it shows no edge.
 */
function cutOverlay(rgba: RgbaImage, group: Piece[], outline: readonly Point[], name: string, step: number, palm?: Point, elbow?: Point): Cut {
  const { width: W, height: Hh } = rgba;
  let m: Mask = emptyMask(W, Hh);
  for (const p of group) m = maskOr(m, p.mask);
  const { region, weight } = fistLayer(m, fistIn(rgba, m, outline, palm, elbow));
  let xmin = Infinity;
  let ymin = Infinity;
  let xmax = -Infinity;
  let ymax = -Infinity;
  for (let y = 0; y < Hh; y++) {
    for (let x = 0; x < W; x++) {
      if (!region.data[y * W + x]) continue;
      if (x < xmin) xmin = x;
      if (x > xmax) xmax = x;
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
  }
  if (xmin > xmax) throw new Error(`overlay "${name}" holds no pixels of its part`);
  const x0 = Math.max(0, xmin - 6);
  const y0 = Math.max(0, ymin - 6);
  const w = Math.min(W, xmax + 7) - x0;
  const h = Math.min(Hh, ymax + 7) - y0;
  const crop = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const si = (y0 + y) * W + x0 + x;
      const di = (y * w + x) * 4;
      crop[di] = rgba.data[si * 4]!;
      crop[di + 1] = rgba.data[si * 4 + 1]!;
      crop[di + 2] = rgba.data[si * 4 + 2]!;
      crop[di + 3] = rgba.data[si * 4 + 3]! * weight[si]!;
    }
  }
  const box: Box = [x0, y0, w, h];
  const { verts, tris } = meshPart(region, box, step, 2);
  return { name, box, img: { width: w, height: h, data: crop }, verts, tris };
}

/** The face found on a head picture: an ellipse over the skin of the face, picture pixels. */
export interface FoundFace extends FaceEllipse {
  /** Pixels of the face's skin (eyes and mouth are holes in it), full picture. */
  skin: Mask;
  area: number;
}

/**
 * The face on a head picture: the largest patch of skin colour on the head piece (warm hue, light, not saturated like
 * red hair), its eyes and mouth filled in, as the ellipse of the same spread. Undefined when the head shows almost no
 * skin (a helmet, a mask).
 */
export function findFace(rgba: RgbaImage, head: Mask): FoundFace | undefined {
  const { width: W, height: H } = rgba;
  const hsv: [number, number, number] = [0, 0, 0];
  const skin = emptyMask(W, H);
  let headArea = 0;
  for (let i = 0; i < W * H; i++) {
    if (!head.data[i]) continue;
    headArea++;
    if (rgba.data[i * 4 + 3]! < 0.5) continue;
    const r = Math.round(rgba.data[i * 4]! * 255);
    const g = Math.round(rgba.data[i * 4 + 1]! * 255);
    const b = Math.round(rgba.data[i * 4 + 2]! * 255);
    hsvU8(r, g, b, hsv);
    // OpenCV HSV: hue 0..180 (skin 0..25, or pinkish 170..180), saturation and value 0..255
    if ((hsv[0] <= 25 || hsv[0] >= 170) && hsv[1] >= 18 && hsv[1] <= 150 && hsv[2] >= 150 && r > b) skin.data[i] = 1;
  }
  const cc = components(openMask(skin, 5));
  let best = 0;
  for (let l = 1; l < cc.count; l++) if (!best || cc.area[l]! > cc.area[best]!) best = l;
  if (!best || cc.area[best]! < 0.03 * headArea) return undefined;
  // the face patch with its holes (eyes, mouth, brows) filled: everything the patch surrounds
  const face = labelMask(cc, best, W, H);
  const holes = components({ width: W, height: H, data: face.data.map((v) => 1 - v) });
  const outside = new Set<number>();
  for (let x = 0; x < W; x++) outside.add(holes.labels[x]!).add(holes.labels[(H - 1) * W + x]!);
  for (let y = 0; y < H; y++) outside.add(holes.labels[y * W]!).add(holes.labels[y * W + W - 1]!);
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < W * H; i++) {
    if (!face.data[i] && outside.has(holes.labels[i]!)) continue;
    n++;
    sx += i % W;
    sy += Math.floor(i / W);
  }
  const mx = sx / n;
  const my = sy / n;
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (let i = 0; i < W * H; i++) {
    if (!face.data[i] && outside.has(holes.labels[i]!)) continue;
    const dx = (i % W) - mx;
    const dy = Math.floor(i / W) - my;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }
  cxx /= n;
  cyy /= n;
  cxy /= n;
  // a filled ellipse with semi-axis a spreads a^2 / 4 along it
  const tr = (cxx + cyy) / 2;
  const det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
  const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  return {
    at: [roundTo(mx, 1), roundTo(my, 1)],
    radii: [roundTo(2 * Math.sqrt(tr + det), 1), roundTo(2 * Math.sqrt(Math.max(0, tr - det)), 1)],
    angle: roundTo(angle, 4),
    skin: face,
    area: n,
  };
}

/** Fixed atlas cells the player draws with: a white square, a ground shadow and a soft glow. */
function extraCells(): { name: string; img: RgbaImage }[] {
  const f = Math.fround;
  const white: RgbaImage = { width: 16, height: 16, data: new Float32Array(16 * 16 * 4).fill(1) };
  const shadow: RgbaImage = { width: 192, height: 64, data: new Float32Array(192 * 64 * 4) };
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 192; x++) {
      const r = f(Math.sqrt(f(f(((x - 95.5) / 96) ** 2) + f(((y - 31.5) / 32) ** 2))));
      const v = Math.min(Math.max(f(1 - r), 0), 1);
      shadow.data[(y * 192 + x) * 4 + 3] = f(f(v ** 1.6) * 0.75);
    }
  }
  const glow: RgbaImage = { width: 64, height: 64, data: new Float32Array(64 * 64 * 4).fill(1) };
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const r = f(f(Math.sqrt(f((x - 31.5) ** 2 + (y - 31.5) ** 2))) / 32);
      const v = Math.min(Math.max(f(1 - r), 0), 1);
      glow.data[(y * 64 + x) * 4 + 3] = f(v * v);
    }
  }
  return [
    { name: 'white', img: white },
    { name: 'shadow', img: shadow },
    { name: 'glow', img: glow },
  ];
}

function blit(atlas: RgbaImage, img: RgbaImage, ax: number, ay: number): void {
  for (let y = 0; y < img.height; y++) {
    atlas.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((ay + y) * atlas.width + ax) * 4);
  }
}

/** A part shrunk for the atlas: premultiplied while averaging so the green-free edge does not darken. */
function shrink(img: RgbaImage, pw: number, ph: number): RgbaImage {
  const pm = new Float32Array(img.data.length);
  for (let i = 0; i < img.data.length; i += 4) {
    const a = img.data[i + 3]!;
    pm[i] = img.data[i]! * a;
    pm[i + 1] = img.data[i + 1]! * a;
    pm[i + 2] = img.data[i + 2]! * a;
    pm[i + 3] = a;
  }
  const small = resizeArea({ width: img.width, height: img.height, data: pm }, pw, ph);
  const d = small.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]!;
    const on = a > 1e-4;
    const div = Math.max(a, 1e-4);
    for (let ch = 0; ch < 3; ch++) d[i + ch] = on ? Math.min(Math.max(d[i + ch]! / div, 0), 1) : 0;
  }
  return small;
}

export interface BuiltRig {
  data: RigData;
  atlas: RgbaImage;
}

export interface BuildOptions {
  /**
   * Two loops of vertices across every knee and elbow, and a denser outline there (default on). Off builds the meshes
   * exactly as the prototype did, for comparing with it.
   */
  jointLoops?: boolean;
}

/**
 * Build a rig from its description and pictures (decoded, by stem). Pure: no file access.
 * @param name the rig's name in the built data (the prototype used the character's folder name)
 */
export function buildRigImage(spec: RigSpec, pictures: Record<string, Picture>, name: string = spec.label, o: BuildOptions = {}): BuiltRig {
  const bones = boneTable(spec);
  const partByName = new Map(spec.parts.map((p) => [p.name, p]));
  const built: Cut[] = [];
  const sources = new Map<string, { rgba: RgbaImage; group: Piece[] }>();
  for (const stem of Object.keys(spec.images)) {
    const pic = pictures[stem];
    if (!pic) throw new Error(`picture "${stem}" is missing`);
    const rgba = keyGreen(pic);
    const ps = pieces(rgba);
    if (!ps.length) throw new Error(`${stem}: no pieces found`);
    for (const [partName, group] of matchPieces(spec, bones, stem, ps)) {
      if (partName.startsWith('-')) continue;
      const part = partByName.get(partName);
      if (!part) throw new Error(`${stem}: no part named "${partName}"`);
      sources.set(partName, { rgba, group });
      built.push(cutPart(rgba, group, partName, part.step ?? 34, o.jointLoops === false ? [] : jointCuts(spec, part), (part.slot ?? part.name) === 'head'));
    }
  }
  // overlays: cut once more from their part's own picture (the palm hold's fist)
  for (const part of spec.parts) {
    if (!part.cut) continue;
    const from = sources.get(part.cut.from);
    if (!from) throw new Error(`part "${part.name}" is cut from "${part.cut.from}", which no picture holds`);
    built.push(cutOverlay(from.rgba, from.group, part.cut.outline, part.name, part.step ?? 34, spec.joints.palm, spec.joints.elN));
  }

  // pack: tallest first, left to right in rows
  type Cell = { name: string; img: RgbaImage; pw: number; ph: number; ax: number; ay: number; part?: Cut };
  const extras: Cell[] = extraCells().map((e) => ({ ...e, pw: e.img.width, ph: e.img.height, ax: 0, ay: 0 }));
  const partCells: Cell[] = built.map((b) => ({
    name: b.name,
    img: b.img,
    part: b,
    pw: roundHalfEven(b.img.width * ATLAS_SCALE),
    ph: roundHalfEven(b.img.height * ATLAS_SCALE),
    ax: 0,
    ay: 0,
  }));
  const order = [...partCells, ...extras].map((c, i) => ({ c, i })).sort((a, b) => b.c.ph - a.c.ph || a.i - b.i);
  let x = PAD;
  let y = PAD;
  let row = 0;
  for (const { c } of order) {
    if (x + c.pw + PAD > ATLAS_WIDTH) {
      x = PAD;
      y += row + PAD;
      row = 0;
    }
    c.ax = x;
    c.ay = y;
    x += c.pw + PAD;
    row = Math.max(row, c.ph);
  }
  // power-of-two height, so the player can build mipmaps for small sizes
  const H = 1 << Math.ceil(Math.log2(y + row + PAD));
  const atlas: RgbaImage = { width: ATLAS_WIDTH, height: H, data: new Float32Array(ATLAS_WIDTH * H * 4) };
  for (const e of extras) blit(atlas, e.img, e.ax, e.ay);
  for (const c of partCells) blit(atlas, shrink(c.img, c.pw, c.ph), c.ax, c.ay);

  const boneRows: BoneRow[] = bones.map((r) => {
    const head: [string, string | null, Point, Point | null] = [r[0], r[1], resolve(spec, r[2]), r[3] === null ? null : resolve(spec, r[3])];
    return r.length > 4 ? [...head, r[4]!] : head;
  });
  const parts: BuiltPart[] = partCells.map((c) => ({
    name: c.name,
    box: c.part!.box,
    atlas: [c.ax, c.ay, c.pw, c.ph],
    verts: c.part!.verts.map((v) => roundHalfEven(v * 10) / 10),
    tris: c.part!.tris,
    ...(c.part!.face ? { face: c.part!.face } : {}),
  }));
  const data: RigData = {
    name,
    label: spec.label ?? name,
    scale: ATLAS_SCALE,
    atlasSize: [ATLAS_WIDTH, H],
    extras: Object.fromEntries(extras.map((e) => [e.name, [e.ax, e.ay, e.pw, e.ph] as Box])),
    joints: spec.joints,
    bones: boneRows,
    slots: spec.parts,
    weapon: spec.weapon,
    anim: spec.anim ?? {},
    finish: spec.finish ?? {},
    chains: spec.chains ?? {},
    parts,
  };
  return { data, atlas };
}

/** Build a rig and encode its atlas as PNG. */
export async function buildRig(
  spec: RigSpec,
  pictures: Record<string, Picture>,
  name: string = spec.label,
  o: BuildOptions = {},
): Promise<{ data: RigData; atlasPng: Buffer }> {
  const { data, atlas } = buildRigImage(spec, pictures, name, o);
  return { data, atlasPng: await encodeRgbaPng(atlas) };
}
