import type { IsoArchwayPart, IsoRoofPart, IsoLayoutMeta, IsoLayoutPiece, IsoBox, IsoCutMode, IsoFacing, IsoGuide, IsoPart, IsoScene, IsoScenePiece } from '@openpixo/contracts';

/**
 * Isometric layout geometry (the kit in skills/game-art-set/references/isometric-kit.md): the game's 2:1 projection, parts as faces, a draw order in which a nearer part always
 * covers a farther one, and the layout of pieces on the canvas. Pure; rasterizing is `raster.ts`.
 */

export type Vec3 = [number, number, number];
export type Point = [number, number];

/** Direction from the scene to the camera: 30° down, turned 45°, from the near corner. */
export const CAMERA: Vec3 = [0.612, 0.5, 0.612];
/** The exact direction `project` flattens (x = z, y = x / (2 · 0.61)), unit length: depth along it orders what covers what. */
const VIEW: Vec3 = (() => { const v: Vec3 = [1, 1 / 1.22, 1]; const len = Math.hypot(...v); return [v[0] / len, v[1] / len, v[2] / len]; })();

/** Depth plane `a·sx + b·sy + c` of a face from its projected corners (larger is nearer). */
export function depthPlane(points: readonly Point[], world: readonly Vec3[]): [number, number, number] {
  const d = world.map(p => dot(p, VIEW));
  const [x0, y0] = points[0]!;
  // The two corners spanning the largest triangle with the first one, for a stable solve.
  let best = 0, j = 1, k = 2;
  for (let p = 1; p < points.length; p++) for (let q = p + 1; q < points.length; q++) {
    const area = Math.abs((points[p]![0] - x0) * (points[q]![1] - y0) - (points[q]![0] - x0) * (points[p]![1] - y0));
    if (area > best) { best = area; j = p; k = q; }
  }
  if (best < 1e-9) { const mean = d.reduce((s, v) => s + v, 0) / d.length; return [0, 0, mean]; }
  const ax = points[j]![0] - x0, ay = points[j]![1] - y0, bx = points[k]![0] - x0, by = points[k]![1] - y0;
  const dj = d[j]! - d[0]!, dk = d[k]! - d[0]!, det = ax * by - ay * bx;
  const a = (dj * by - dk * ay) / det, b = (ax * dk - bx * dj) / det;
  return [a, b, d[0]! - a * x0 - b * y0];
}
/** Light from the top left, as every painted piece of a game uses. */
const LIGHT: Vec3 = [-0.5, 0.75, 0.45];
export const DEFAULT_CANVAS: [number, number] = [1536, 1024];
export const DEFAULT_BACKGROUND = '#212e3b';
/** Free space around a separate piece, and around a small item with a marker part. */
const GAP = 40;
const MARKER_GAP = 60;
const MAX_PIECES = 500;
const MAX_PARTS = 2000;
const MAX_CANVAS = 4096;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** `sx = ox + (x − z) · B/2`, `sy = oy + (x + z) · B/4 − y · 0.61 B`. */
export function project(p: Vec3, origin: Point, B: number): Point {
  return [origin[0] + (p[0] - p[2]) * B / 2, origin[1] + (p[0] + p[2]) * B / 4 - p[1] * 0.61 * B];
}

/** Grey of a face: brighter the more it faces the light. */
export function shade(normal: Vec3): number {
  const d = dot(normal, LIGHT) / Math.hypot(...LIGHT);
  return Math.round(90 + 110 * Math.max(0, d));
}

export interface Face { points: Vec3[]; normal: Vec3; facing: IsoFacing; round?: true }

/** Which way a box face looks. */
function facingOf(normal: Vec3): IsoFacing {
  if (normal[1] > 0.9) return 'top';
  if (normal[2] > 0.9) return 'left';
  if (normal[0] > 0.9) return 'right';
  return 'back';
}

export function boxFaces([x0, x1, y0, y1, z0, z1]: IsoBox): Face[] {
  const faces: Array<[Vec3[], Vec3]> = [
    [[[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [0, 1, 0]],
    [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
    [[[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [1, 0, 0]],
    [[[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [0, 0, -1]],
    [[[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]],
    [[[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]],
  ];
  return faces.map(([points, normal]) => ({ points, normal, facing: facingOf(normal) }));
}

/**
 * Cylinder or cone frustum: built upright in a local frame (u, t, v) with radius `r` at t0 and `top` at t1,
 * then turned so t runs along `axis` (`c` is [x, z] upright, [z, y] along x, [x, y] along z).
 */
export function cylinderFaces(c: [number, number], r: number, t0: number, t1: number, sides: number, axis: 'x' | 'y' | 'z' = 'y', top = r): Face[] {
  const put = ([u, t, v]: Vec3): Vec3 => axis === 'y' ? [c[0] + u, t, c[1] + v] : axis === 'x' ? [t, c[1] + v, c[0] + u] : [c[0] + u, c[1] + v, t];
  const turn = ([u, t, v]: Vec3): Vec3 => axis === 'y' ? [u, t, v] : axis === 'x' ? [t, v, u] : [u, v, t];
  const at = (a: number, t: number, radius: number) => put([radius * Math.cos(a), t, radius * Math.sin(a)]);
  const faces: Face[] = [];
  const h = t1 - t0, slope = r - top;
  for (let i = 0; i < sides; i++) {
    const a0 = 2 * Math.PI * i / sides, a1 = 2 * Math.PI * (i + 1) / sides, am = (a0 + a1) / 2;
    const n: Vec3 = [Math.cos(am) * h, slope, Math.sin(am) * h], len = Math.hypot(...n);
    const points = top > 0 ? [at(a0, t0, r), at(a1, t0, r), at(a1, t1, top), at(a0, t1, top)] : [at(a0, t0, r), at(a1, t0, r), at(am, t1, 0)];
    faces.push({ points, normal: turn([n[0] / len, n[1] / len, n[2] / len]), facing: 'curved', round: true });
  }
  const ring = (t: number, radius: number) => Array.from({ length: sides }, (_, i) => at(2 * Math.PI * i / sides, t, radius));
  if (top > 0) faces.push({ points: ring(t1, top), normal: turn([0, 1, 0]), facing: 'curved' });
  const bottom = turn([0, -1, 0]);
  faces.push({ points: ring(t0, r), normal: bottom, facing: axis === 'y' ? 'back' : 'curved' });
  return faces;
}

/** Gable roof over x × z, eaves at y0, ridge at y1 along `ridge`. */
export function roofFaces([x0, x1]: [number, number], [z0, z1]: [number, number], [y0, y1]: [number, number], ridge: 'x' | 'z'): Face[] {
  const faces: Face[] = [];
  const add = (points: Vec3[], normal: Vec3, facing: IsoFacing) => { const len = Math.hypot(...normal); faces.push({ points, normal: [normal[0] / len, normal[1] / len, normal[2] / len], facing }); };
  if (ridge === 'x') {
    const zm = (z0 + z1) / 2, half = (z1 - z0) / 2, rise = y1 - y0;
    add([[x0, y0, z1], [x1, y0, z1], [x1, y1, zm], [x0, y1, zm]], [0, half, rise], 'curved');
    add([[x0, y0, z0], [x1, y0, z0], [x1, y1, zm], [x0, y1, zm]], [0, half, -rise], 'curved');
    add([[x1, y0, z0], [x1, y0, z1], [x1, y1, zm]], [1, 0, 0], 'right');
    add([[x0, y0, z0], [x0, y0, z1], [x0, y1, zm]], [-1, 0, 0], 'back');
  } else {
    const xm = (x0 + x1) / 2, half = (x1 - x0) / 2, rise = y1 - y0;
    add([[x1, y0, z0], [x1, y0, z1], [xm, y1, z1], [xm, y1, z0]], [rise, half, 0], 'curved');
    add([[x0, y0, z0], [x0, y0, z1], [xm, y1, z1], [xm, y1, z0]], [-rise, half, 0], 'curved');
    add([[x0, y0, z1], [x1, y0, z1], [xm, y1, z1]], [0, 0, 1], 'left');
    add([[x0, y0, z0], [x1, y0, z0], [xm, y1, z0]], [0, 0, -1], 'back');
  }
  add([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], 'back');
  return faces;
}

/** Half cylinder, flat side down, along x (`at` = [z, y]) or along z (`at` = [x, y]). */
export function archFaces(axis: 'x' | 'z', from: number, to: number, c: number, cy: number, r: number, sides: number): Face[] {
  // Build along x, then swap x and z for an arch along z.
  const put = (along: number, y: number, across: number): Vec3 => axis === 'x' ? [along, y, across] : [across, y, along];
  const turn = (n: Vec3): Vec3 => axis === 'x' ? n : [n[2], n[1], n[0]];
  const faces: Face[] = [];
  const at = (along: number, a: number) => put(along, cy + r * Math.sin(a), c + r * Math.cos(a));
  for (let i = 0; i < sides; i++) {
    const a0 = Math.PI * i / sides, a1 = Math.PI * (i + 1) / sides, am = (a0 + a1) / 2;
    const normal = turn([0, Math.sin(am), Math.cos(am)]);
    faces.push({ points: [at(from, a0), at(to, a0), at(to, a1), at(from, a1)], normal, facing: 'curved', round: true });
  }
  const end = (along: number) => Array.from({ length: sides + 1 }, (_, i) => at(along, Math.PI * i / sides));
  const endNormal = (sign: number) => turn([sign, 0, 0]);
  faces.push({ points: end(to), normal: endNormal(1), facing: 'curved' });
  faces.push({ points: end(from).reverse(), normal: endNormal(-1), facing: 'back' });
  return faces;
}

/**
 * Upright half ring, open underneath, made of `sides` wedge stones; built facing ±z (across x, `at` = [x, y]),
 * then turned for an opening facing ±x. The faces shared by two stones are left out: they never show.
 */
export function archwayFaces(axis: 'x' | 'z', from: number, to: number, c: number, cy: number, r: number, inner: number, sides: number): Face[] {
  const put = (across: number, y: number, along: number): Vec3 => axis === 'z' ? [across, y, along] : [along, y, across];
  const turn = (n: Vec3): Vec3 => axis === 'z' ? n : [n[2], n[1], n[0]];
  const ring = (radius: number, a: number, along: number) => put(c + radius * Math.cos(a), cy + radius * Math.sin(a), along);
  const faces: Face[] = [];
  const add = (points: Vec3[], normal: Vec3, round = false) => faces.push({ points, normal, facing: normal[1] < -0.9 ? 'back' : 'curved', ...(round ? { round: true as const } : {}) });
  for (let i = 0; i < sides; i++) {
    const a0 = Math.PI * i / sides, a1 = Math.PI * (i + 1) / sides, am = (a0 + a1) / 2;
    add([ring(inner, a0, to), ring(r, a0, to), ring(r, a1, to), ring(inner, a1, to)], turn([0, 0, 1]));
    add([ring(inner, a1, from), ring(r, a1, from), ring(r, a0, from), ring(inner, a0, from)], turn([0, 0, -1]));
    add([ring(r, a0, from), ring(r, a0, to), ring(r, a1, to), ring(r, a1, from)], turn([Math.cos(am), Math.sin(am), 0]), true);
    add([ring(inner, a1, from), ring(inner, a1, to), ring(inner, a0, to), ring(inner, a0, from)], turn([-Math.cos(am), -Math.sin(am), 0]), true);
  }
  // The two feet, standing on the side posts.
  add([ring(inner, 0, from), ring(r, 0, from), ring(r, 0, to), ring(inner, 0, to)], [0, -1, 0]);
  add([ring(inner, Math.PI, to), ring(r, Math.PI, to), ring(r, Math.PI, from), ring(inner, Math.PI, from)], [0, -1, 0]);
  return faces;
}

export interface SolvedPart { faces: Face[]; bounds: IsoBox; marker: boolean; box: boolean }

function finite(value: unknown, what: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1000) throw new Error(`${what} must be a number of cells`);
  return value;
}
function pair(value: unknown, what: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) throw new Error(`${what} must be [a, b]`);
  return [finite(value[0], what), finite(value[1], what)];
}
function sidesOf(value: unknown, fallback: number, what: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < 3 || (value as number) > 128) throw new Error(`${what}.sides must be a whole number from 3 to 128`);
  return value as number;
}
function ordered([a, b]: [number, number], what: string): [number, number] {
  if (!(b > a)) throw new Error(`${what} must run from the smaller to the larger value`);
  return [a, b];
}

export function solvePart(part: IsoPart, what: string): SolvedPart {
  if (!part || typeof part !== 'object') throw new Error(`${what} must be an object with box, cylinder or arch`);
  const shapes = ['box', 'cylinder', 'arch', 'archway', 'roof'].filter(key => key in part);
  if (shapes.length !== 1) throw new Error(`${what} must have exactly one of box, cylinder, arch, archway or roof`);
  if ((part as { marker?: unknown }).marker !== undefined && typeof (part as { marker?: unknown }).marker !== 'boolean') throw new Error(`${what}.marker must be true or false`);
  const marker = part.marker === true;
  if ('box' in part) {
    const b = part.box;
    if (!Array.isArray(b) || b.length !== 6) throw new Error(`${what}.box must be [x0, x1, y0, y1, z0, z1]`);
    const [x0, x1] = ordered(pair([b[0], b[1]], `${what}.box`), `${what}.box x`);
    const [y0, y1] = ordered(pair([b[2], b[3]], `${what}.box`), `${what}.box y`);
    const [z0, z1] = ordered(pair([b[4], b[5]], `${what}.box`), `${what}.box z`);
    const bounds: IsoBox = [x0, x1, y0, y1, z0, z1];
    return { faces: boxFaces(bounds), bounds, marker, box: true };
  }
  if ('cylinder' in part) {
    const c = part.cylinder;
    if (!c || typeof c !== 'object') throw new Error(`${what}.cylinder must be an object`);
    const axis = c.axis ?? 'y';
    if (!['x', 'y', 'z'].includes(axis)) throw new Error(`${what}.cylinder.axis must be x, y or z`);
    const at = pair(c.at, `${what}.cylinder.at`);
    const r = finite(c.r, `${what}.cylinder.r`);
    if (!(r > 0)) throw new Error(`${what}.cylinder.r must be above 0`);
    const top = c.top === undefined ? r : finite(c.top, `${what}.cylinder.top`);
    if (top < 0) throw new Error(`${what}.cylinder.top must be 0 or more`);
    const [t0, t1] = ordered(pair(c[axis], `${what}.cylinder.${axis} (its length along the axis)`), `${what}.cylinder.${axis}`);
    const m = Math.max(r, top);
    const bounds: IsoBox = axis === 'y' ? [at[0] - m, at[0] + m, t0, t1, at[1] - m, at[1] + m]
      : axis === 'x' ? [t0, t1, at[1] - m, at[1] + m, at[0] - m, at[0] + m] : [at[0] - m, at[0] + m, at[1] - m, at[1] + m, t0, t1];
    return { faces: cylinderFaces(at, r, t0, t1, sidesOf(c.sides, 40, `${what}.cylinder`), axis, top), bounds, marker, box: false };
  }
  if ('roof' in part) {
    const f = (part as IsoRoofPart).roof;
    if (!f || typeof f !== 'object') throw new Error(`${what}.roof must be an object`);
    if (f.ridge !== 'x' && f.ridge !== 'z') throw new Error(`${what}.roof.ridge must be x or z`);
    const x = ordered(pair(f.x, `${what}.roof.x`), `${what}.roof.x`), z = ordered(pair(f.z, `${what}.roof.z`), `${what}.roof.z`);
    const y = ordered(pair(f.y, `${what}.roof.y`), `${what}.roof.y`);
    return { faces: roofFaces(x, z, y, f.ridge), bounds: [x[0], x[1], y[0], y[1], z[0], z[1]], marker, box: false };
  }
  if ('archway' in part) {
    const w = (part as IsoArchwayPart).archway;
    if (!w || typeof w !== 'object') throw new Error(`${what}.archway must be an object`);
    if ((w.x === undefined) === (w.z === undefined)) throw new Error(`${what}.archway needs exactly one of x: [from, to] or z: [from, to]`);
    const axis = w.z !== undefined ? 'z' : 'x';
    const [from, to] = ordered(pair(w.z ?? w.x, `${what}.archway.${axis}`), `${what}.archway.${axis}`);
    const [c, cy] = pair(w.at, `${what}.archway.at`);
    const r = finite(w.r, `${what}.archway.r`), inner = finite(w.inner, `${what}.archway.inner`);
    if (!(inner > 0 && r > inner)) throw new Error(`${what}.archway needs 0 < inner < r`);
    const sides = w.sides === undefined ? 9 : w.sides;
    if (!Number.isInteger(sides) || sides < 3 || sides > 64) throw new Error(`${what}.archway.sides must be a whole number from 3 to 64`);
    const bounds: IsoBox = axis === 'z' ? [c - r, c + r, cy, cy + r, from, to] : [from, to, cy, cy + r, c - r, c + r];
    return { faces: archwayFaces(axis, from, to, c, cy, r, inner, sides), bounds, marker, box: false };
  }
  const a = part.arch;
  if (!a || typeof a !== 'object') throw new Error(`${what}.arch must be an object`);
  if ((a.x === undefined) === (a.z === undefined)) throw new Error(`${what}.arch needs exactly one of x: [from, to] or z: [from, to]`);
  const axis = a.x !== undefined ? 'x' : 'z';
  const [from, to] = ordered(pair(a.x ?? a.z, `${what}.arch.${axis}`), `${what}.arch.${axis}`);
  const [c, cy] = pair(a.at, `${what}.arch.at`);
  const r = finite(a.r, `${what}.arch.r`);
  if (!(r > 0)) throw new Error(`${what}.arch.r must be above 0`);
  const faces = archFaces(axis, from, to, c, cy, r, sidesOf(a.sides, 24, `${what}.arch`));
  const bounds: IsoBox = axis === 'x' ? [from, to, cy, cy + r, c - r, c + r] : [c - r, c + r, cy, cy + r, from, to];
  return { faces, bounds, marker, box: false };
}

/**
 * Which of two parts is nearer the camera, or 0 when that cannot be told from their boxes.
 * Boxes apart along x, z or y: the one further +x, +z or higher is nearer (the camera looks from
 * +x +z above). Overlapping boxes (a part set into another): the larger depth of the box centre.
 */
export function nearer(a: IsoBox, b: IsoBox): number {
  const eps = 1e-9;
  if (a[0] >= b[1] - eps) return 1;
  if (b[0] >= a[1] - eps) return -1;
  if (a[4] >= b[5] - eps) return 1;
  if (b[4] >= a[5] - eps) return -1;
  if (a[2] >= b[3] - eps) return 1;
  if (b[2] >= a[3] - eps) return -1;
  const depth = (box: IsoBox): number => dot([(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, (box[4] + box[5]) / 2], CAMERA);
  return Math.sign(depth(a) - depth(b));
}

interface Rect { left: number; top: number; right: number; bottom: number }
const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Back-to-front order of items with world boxes and screen rectangles: only pairs that overlap on
 * screen are ordered (a topological sort), so a farther part never covers a nearer one. Items that
 * cannot be ordered (a cycle) fall back to their box-centre depth.
 */
export function drawOrder<T extends { bounds: IsoBox; screen: Rect }>(items: readonly T[]): T[] {
  const n = items.length;
  const behind: number[][] = Array.from({ length: n }, () => []);
  const indegree = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!overlaps(items[i]!.screen, items[j]!.screen)) continue;
    const order = nearer(items[i]!.bounds, items[j]!.bounds);
    if (order > 0) { behind[j]!.push(i); indegree[i]!++; }
    else if (order < 0) { behind[i]!.push(j); indegree[j]!++; }
  }
  const depth = (item: T) => dot([(item.bounds[0] + item.bounds[1]) / 2, (item.bounds[2] + item.bounds[3]) / 2, (item.bounds[4] + item.bounds[5]) / 2], CAMERA);
  const done = new Array<boolean>(n).fill(false);
  const result: T[] = [];
  while (result.length < n) {
    // The farthest item nothing remaining must be drawn before; on a cycle, the farthest remaining.
    let pick = -1;
    for (let i = 0; i < n; i++) if (!done[i] && indegree[i] === 0 && (pick < 0 || depth(items[i]!) < depth(items[pick]!))) pick = i;
    if (pick < 0) for (let i = 0; i < n; i++) if (!done[i] && (pick < 0 || depth(items[i]!) < depth(items[pick]!))) pick = i;
    done[pick] = true;
    result.push(items[pick]!);
    for (const next of behind[pick]!) indegree[next]!--;
  }
  return result;
}

export interface LaidOutScene {
  meta: IsoLayoutMeta;
  /** Faces to fill, back to front, with their grey and piece id; `idOnly` faces (axis guides) go into the ID map alone. */
  polygons: Array<{ points: Point[]; plane: [number, number, number]; grey: number; id: number; facing: IsoFacing; idOnly?: true }>;
  /** Guide lines drawn over the layout last (axis guides). */
  lines: GuideLine[];
}

export interface GuideLine { from: Point; to: Point; rgb: [number, number, number]; thick?: true }

const GUIDES: readonly IsoGuide[] = ['exact', 'box', 'axis'];
const GRID_RGB: [number, number, number] = [120, 140, 160];
const FOOTPRINT_RGB: [number, number, number] = [200, 210, 220];
const AXIS_RGB: [number, number, number] = [230, 200, 90];
const X_RGB: [number, number, number] = [230, 120, 110];
const Z_RGB: [number, number, number] = [110, 170, 230];

/** An axis guide: the footprint as a tile grid at the base, a vertical axis from its centre to the top, a tick per cell of height and an x/z cross on top. */
function axisLines([x0, x1, y0, y1, z0, z1]: IsoBox, at: Point, B: number): GuideLine[] {
  const P = (x: number, y: number, z: number) => project([x, y, z], at, B);
  const inner = (lo: number, hi: number) => { const out: number[] = []; for (let v = Math.floor(lo) + 1; v < hi - 1e-6; v++) if (v > lo + 1e-6) out.push(v); return out; };
  const lines: GuideLine[] = [];
  for (const x of inner(x0, x1)) lines.push({ from: P(x, y0, z0), to: P(x, y0, z1), rgb: GRID_RGB });
  for (const z of inner(z0, z1)) lines.push({ from: P(x0, y0, z), to: P(x1, y0, z), rgb: GRID_RGB });
  const corners = [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)];
  corners.forEach((corner, k) => lines.push({ from: corner, to: corners[(k + 1) % 4]!, rgb: FOOTPRINT_RGB, thick: true }));
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, tick = 0.08, arm = Math.min(0.3, (x1 - x0) / 2, (z1 - z0) / 2);
  lines.push({ from: P(cx, y0, cz), to: P(cx, y1, cz), rgb: AXIS_RGB, thick: true });
  for (let t = y0 + 1; t < y1 + 1e-6; t++) lines.push({ from: P(cx - tick, t, cz), to: P(cx + tick, t, cz), rgb: AXIS_RGB, thick: true });
  lines.push({ from: P(cx - arm, y1, cz), to: P(cx + arm, y1, cz), rgb: X_RGB, thick: true });
  lines.push({ from: P(cx, y1, cz - arm), to: P(cx, y1, cz + arm), rgb: Z_RGB, thick: true });
  return lines;
}

/** Parts whose underside is within this of the lowest one stand on the ground, in cells. */
const ON_GROUND = 0.05;
/** A thing stands on a narrow foot when its parts on the ground cover at most this share of the floor below all of it. */
const NARROW_FOOT = 0.3;
/** The floor under the parts that stand on the ground. */
function groundOf(parts: readonly SolvedPart[], space: IsoBox): IsoBox {
  const low = parts.map(part => part.bounds).filter(bounds => bounds[2] <= space[2] + ON_GROUND);
  const least = (k: number) => Math.min(...low.map(bounds => bounds[k]!)), most = (k: number) => Math.max(...low.map(bounds => bounds[k]!));
  return [least(0), most(1), space[2], most(3), least(4), most(5)];
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function parseColour(value: unknown): string {
  if (value === undefined) return DEFAULT_BACKGROUND;
  if (typeof value !== 'string' || !/^#?[0-9a-fA-F]{6}$/.test(value)) throw new Error('background must be a colour like #212e3b');
  return `#${value.replace('#', '').toLowerCase()}`;
}

/** Validates a scene and lays it out: every visible face projected, ordered and assigned to its piece. */
export function layOutScene(input: unknown): LaidOutScene {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('The scene must be a JSON object with B and pieces');
  const scene = input as IsoScene;
  const B = scene.B;
  if (typeof B !== 'number' || !Number.isFinite(B) || B < 16 || B > 2048) throw new Error('B (the tile width in pixels) must be a number from 16 to 2048');
  const canvas = scene.canvas === undefined ? DEFAULT_CANVAS : scene.canvas;
  if (!Array.isArray(canvas) || canvas.length !== 2 || !canvas.every(v => Number.isInteger(v) && v >= 64 && v <= MAX_CANVAS)) throw new Error(`canvas must be [width, height], 64–${MAX_CANVAS} px each`);
  const [width, height] = canvas as [number, number];
  const background = parseColour(scene.background);
  if (scene.guide !== undefined && !GUIDES.includes(scene.guide)) throw new Error('guide must be exact, box or axis');
  if (!Array.isArray(scene.pieces) || scene.pieces.length < 1 || scene.pieces.length > MAX_PIECES) throw new Error(`pieces must list 1–${MAX_PIECES} pieces`);
  const names = new Set<string>();
  let partCount = 0;
  const solved = scene.pieces.map((piece: IsoScenePiece, index) => {
    const what = `pieces[${index}]`;
    if (!piece || typeof piece !== 'object') throw new Error(`${what} must be an object`);
    if (typeof piece.name !== 'string' || !NAME.test(piece.name)) throw new Error(`${what}.name must be letters, digits, _ or - (up to 64)`);
    if (names.has(piece.name)) throw new Error(`Two pieces are named ${piece.name}`);
    names.add(piece.name);
    if (!Array.isArray(piece.parts) || piece.parts.length < 1) throw new Error(`${piece.name} needs at least one part`);
    partCount += piece.parts.length;
    if (partCount > MAX_PARTS) throw new Error(`A scene holds at most ${MAX_PARTS} parts`);
    if (piece.run !== undefined && (typeof piece.run !== 'string' || !NAME.test(piece.run))) throw new Error(`${piece.name}.run must be a short name`);
    if (piece.front !== undefined && (typeof piece.front !== 'string' || piece.front.length > 200)) throw new Error(`${piece.name}.front must be a short text`);
    if (piece.cut !== undefined && !['grown', 'whole', 'nearest'].includes(piece.cut)) throw new Error(`${piece.name}.cut must be grown, whole or nearest`);
    let at: [number, number] | undefined;
    if (piece.at !== undefined) {
      if (!Array.isArray(piece.at) || piece.at.length !== 2 || !piece.at.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 16384)) {
        throw new Error(`${piece.name}.at must be [x, y]: the canvas pixel of the world origin`);
      }
      at = [piece.at[0], piece.at[1]];
    }
    if (piece.guide !== undefined && !GUIDES.includes(piece.guide)) throw new Error(`${piece.name}.guide must be exact, box or axis`);
    const guide: IsoGuide = piece.guide ?? scene.guide ?? 'exact';
    if (guide !== 'exact' && piece.run) throw new Error(`${piece.name}: a run's pieces stand joined and are painted exactly; give it guide "exact"`);
    let parts = piece.parts.map((part, p) => solvePart(part, `${piece.name}.parts[${p}]`));
    const lo = (k: number) => Math.min(...parts.map(part => part.bounds[k]!));
    const hi = (k: number) => Math.max(...parts.map(part => part.bounds[k]!));
    const space: IsoBox = [lo(0), hi(1), lo(2), hi(3), lo(4), hi(5)], ground = groundOf(parts, space);
    const narrow = guide === 'axis' && (ground[1] - ground[0]) * (ground[5] - ground[4]) <= NARROW_FOOT * (space[1] - space[0]) * (space[5] - space[4]);
    const middle = narrow ? ground : space;
    let anchor: Vec3 = [(middle[0] + middle[1]) / 2, space[2], (middle[4] + middle[5]) / 2];
    if (piece.anchor !== undefined) {
      if (!Array.isArray(piece.anchor) || piece.anchor.length !== 3) throw new Error(`${piece.name}.anchor must be [x, y, z]`);
      anchor = piece.anchor.map(v => finite(v, `${piece.name}.anchor`)) as Vec3;
    }
    // A lamp placed by the wall it hangs on does not stand on its lower end.
    const foot = narrow && Math.abs(anchor[1] - space[2]) <= ON_GROUND && anchor[0] >= ground[0] && anchor[0] <= ground[1] && anchor[2] >= ground[4] && anchor[2] <= ground[5];
    // A loose guide keeps only the space the parts fill; the painting replaces it, like a marker.
    if (foot) parts = parts.map(part => ({ ...part, marker: true }));
    else if (guide !== 'exact') parts = [{ faces: boxFaces(space), bounds: space, marker: true, box: true }];
    const marker = parts.some(part => part.marker), stands = foot ? ground : space;
    const cut: IsoCutMode = piece.cut ?? (piece.run ? 'nearest' : marker ? 'whole' : 'grown');
    return { piece, id: index + 1, parts, marker, at, anchor, cut, guide, foot, stands: [stands[0], stands[1], space[2], space[3], stands[4], stands[5]] as IsoBox, boxOnly: parts.every(part => part.box && !part.marker) };
  });

  // Groups that stand together: a run's pieces share one placement; any other piece stands alone.
  const groups = new Map<string, typeof solved>();
  for (const item of solved) {
    const key = item.piece.run ? `run:${item.piece.run}` : `piece:${item.piece.name}`;
    groups.set(key, [...groups.get(key) ?? [], item]);
  }
  // Screen box of each group at origin (0, 0), from its visible faces.
  const visible = (part: SolvedPart) => part.faces.filter(face => dot(face.normal, CAMERA) > 1e-9);
  const groupBoxes = [...groups.values()].map(members => {
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const member of members) for (const part of member.parts) for (const face of visible(part)) for (const p of face.points) {
      const [sx, sy] = project(p, [0, 0], B);
      box.left = Math.min(box.left, sx); box.right = Math.max(box.right, sx);
      box.top = Math.min(box.top, sy); box.bottom = Math.max(box.bottom, sy);
    }
    const ats = members.map(member => member.at).filter((at): at is [number, number] => Boolean(at));
    if (ats.some(at => at[0] !== ats[0]![0] || at[1] !== ats[0]![1])) throw new Error(`The pieces of run ${members[0]!.piece.run} must share one "at" (they stand joined)`);
    const gap = members.some(member => member.marker) ? MARKER_GAP : GAP;
    return { members, box, at: ats[0], gap };
  });
  // Auto layout: left to right in rows, each group `gap` px from the canvas edge and its neighbours.
  // The space between two neighbours is the larger of their two gaps.
  let x = 0, y = 0, rowBottom = 0, leftGap = 0, rowGap = 0, aboveGap = 0;
  for (const group of groupBoxes) {
    if (group.at) continue;
    const w = group.box.right - group.box.left;
    let left = x + Math.max(leftGap, group.gap);
    if (left + w + group.gap > width && x > 0) {
      x = 0; y = rowBottom; aboveGap = rowGap; rowGap = 0; leftGap = 0;
      left = group.gap;
    }
    const top = y + Math.max(aboveGap, group.gap);
    // Whole pixels, rounded away from the neighbours, so no gap ends up a pixel short.
    group.at = [Math.ceil(left - group.box.left), Math.ceil(top - group.box.top)];
    x = group.box.right + group.at[0]; leftGap = group.gap; rowGap = Math.max(rowGap, group.gap);
    rowBottom = Math.max(rowBottom, group.box.bottom + group.at[1]);
  }
  const placed = groupBoxes.map(group => {
    const at = group.at!;
    const rect = { left: group.box.left + at[0], top: group.box.top + at[1], right: group.box.right + at[0], bottom: group.box.bottom + at[1] };
    if (rect.left < 0 || rect.top < 0 || rect.right > width || rect.bottom > height) {
      throw new Error(`${group.members.map(m => m.piece.name).join(', ')} does not fit the ${width}×${height} canvas; use fewer pieces per layout, a smaller B, or move "at"`);
    }
    return { ...group, at, rect };
  });
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
    const a = placed[i]!, b = placed[j]!, gap = Math.max(a.gap, b.gap);
    const apart = Math.max(b.rect.left - a.rect.right, a.rect.left - b.rect.right, b.rect.top - a.rect.bottom, a.rect.top - b.rect.bottom);
    if (apart < gap) {
      throw new Error(`${a.members[0]!.piece.name} and ${b.members[0]!.piece.name} are ${Math.max(0, Math.floor(apart))} px apart; separate pieces need ${gap} px of space (pieces that stand joined share a run)`);
    }
  }

  const polygons: LaidOutScene['polygons'] = [];
  const lines: GuideLine[] = [];
  const faces: IsoLayoutMeta['faces'] = [];
  const pieces: IsoLayoutPiece[] = [];
  for (const group of placed) {
    const items = group.members.flatMap(member => member.parts.map(part => {
      const shown = visible(part).map(face => ({ face, points: face.points.map(p => project(p, group.at, B)) }));
      const xs = shown.flatMap(s => s.points.map(p => p[0])), ys = shown.flatMap(s => s.points.map(p => p[1]));
      return { member, part, shown, bounds: part.bounds, screen: { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) } };
    }));
    for (const item of drawOrder(items)) {
      // Faces of one convex part never overlap once the hidden ones are gone; far to near anyway.
      const sorted = [...item.shown].sort((a, b) => centreDepth(a.face) - centreDepth(b.face));
      for (const { face, points } of sorted) {
        const plane = depthPlane(points, face.points);
        polygons.push({ points, plane, grey: shade(face.normal), id: item.member.id, facing: face.facing, ...(item.member.guide === 'axis' ? { idOnly: true as const } : {}) });
        faces.push({ piece: item.member.id, facing: face.facing, points: points.map(([px, py]) => [round2(px), round2(py)]),
          plane: [round6(plane[0]), round6(plane[1]), round6(plane[2])],
          ...(item.part.marker ? { marker: true as const } : {}), ...(face.round ? { round: true as const } : {}) });
      }
    }
    for (const member of group.members) {
      if (member.guide === 'axis') lines.push(...axisLines(member.stands, group.at, B));
      const points = member.parts.flatMap(part => visible(part).flatMap(face => face.points.map(p => project(p, group.at, B))));
      const left = Math.floor(Math.min(...points.map(p => p[0]))), top = Math.floor(Math.min(...points.map(p => p[1])));
      const right = Math.ceil(Math.max(...points.map(p => p[0]))), bottom = Math.ceil(Math.max(...points.map(p => p[1])));
      const anchorPx = project(member.anchor, group.at, B);
      pieces.push({ name: member.piece.name, id: member.id, cut: member.cut, guide: member.guide, ...(member.piece.run ? { run: member.piece.run } : {}),
        ...(member.piece.front ? { front: member.piece.front } : {}), boxOnly: member.boxOnly, origin: group.at,
        anchor: member.anchor, anchorPx: [round2(anchorPx[0]), round2(anchorPx[1])], ...(member.foot ? { foot: 'narrow' as const } : {}),
        rect: { left, top, width: right - left, height: bottom - top } });
    }
  }
  pieces.sort((a, b) => a.id - b.id);
  return { meta: { version: 1, B, canvas: [width, height], background, pieces, faces }, polygons, lines };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;
function centreDepth(face: Face): number {
  const c: Vec3 = [0, 0, 0];
  for (const p of face.points) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return dot(c, CAMERA) / face.points.length;
}
