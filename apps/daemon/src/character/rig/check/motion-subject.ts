/**
 * What the motion checks need to know about a character, taken once from its built data: bone indices, the setup
 * pose of every mesh (edge lengths and triangle sides, to see a mesh torn or flipped), where the face lies on each
 * head picture, how the knees and the weapon were drawn. Plain data, so a check can also be run on frames made by
 * hand (the unit tests) without a built character.
 *
 * Positions are in the character's own space (drawing pixels, origin on the soles, y up) unless a field says otherwise.
 */
import { angUp, norm180, meshWorld, Skeleton, type CharacterData, type MeshData, type PoseFrame } from '../pose/index.js';
import type { Raster } from '../render.js';
import type { FaceEllipse, Point, RigData } from '../types.js';

/** A point on the face, fixed to one triangle of a head picture's mesh (barycentric weights of its corners). */
export interface FaceSample {
  tri: number;
  w: [number, number, number];
}

/** A mesh in the setup pose: what its edges and triangles were before anything moved. */
export interface MeshSetup {
  /** Setup length of each triangle's edges, three per triangle (corner 0 to 1, 1 to 2, 2 to 0). */
  triLen: Float64Array;
  /** Signed setup area of each triangle (in `MeshData.triangles` order). */
  area: Float64Array;
  /** The mesh's whole drawn area. */
  total: number;
  /** Vertices carried by a shin or a foot (more than half their weight): the soles. */
  foot: Uint32Array;
}

export interface MotionSubject {
  /** What findings are about: a variant id (`smith-a2`) or the character's name. */
  at: string;
  /** Soles to the top of the head, drawing pixels. */
  height: number;
  /** Bone name to index in `PoseFrame.bones`. */
  bones: Record<string, number>;
  /** The character's origin in drawing pixels (y down): drawing = (x + origin.x, origin.y - y). */
  origin: Point;
  /** The weapon has its own bone in the fist (the palm hold). */
  palm: boolean;
  /** The weapon's bone, guard and tip in that bone's setup space, and how it was drawn. */
  weapon?: {
    bone: number;
    guard: Point;
    tip: Point;
    /** Direction it is drawn pointing (degrees, y up, guard to tip). */
    drawn: number;
  };
  /** The near hand's turn against the forearm as drawn, degrees (hand bone less forearm bone). */
  wrist?: number;
  /** The face: its bone (or the head's), how near a fist may come, and sample points on each head picture by mesh name. */
  face?: { bone: number; clear: number; samples: Record<string, FaceSample[]> };
  /** Half the fist's size: the drawn hand's length (wrist to knuckles) halved. */
  fistRadius: number;
  /** Knee bends as drawn, degrees (lower leg's turn minus the thigh's; positive bends the backward way). */
  kneeDrawn: { N?: number; F?: number };
  /** Setup pose world positions of the bones (for the setup-pose flash). */
  setupBones: Point[];
  /** Setup data per mesh name. */
  meshes: Record<string, MeshSetup>;
  /** Lowest sole vertex in the setup pose (the mesh edge sits a little below the drawn sole). */
  soleY: number;
  /** The atlas, decoded: when given, a covering mesh counts only where its picture is opaque. */
  atlas?: Raster;
}

/** A drawing-pixel point (y down) of a character-space point. */
export const toDrawing = (s: Pick<MotionSubject, 'origin'>, p: readonly number[]): Point => [p[0]! + s.origin[0], s.origin[1] - p[1]!];

/** World angle of a posed bone's x axis, degrees, y up. */
export const boneAngle = (b: { a: number; c: number }): number => (Math.atan2(b.c, b.a) * 180) / Math.PI;

/** A point given in a bone's setup space, posed. */
export function posed(b: PoseFrame['bones'][number], p: readonly number[]): Point {
  return [b.a * p[0]! + b.b * p[1]! + b.worldX, b.c * p[0]! + b.d * p[1]! + b.worldY];
}

/** Barycentric weights of (x, y) in triangle a, b, c, or null outside it. */
export function barycentric(x: number, y: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): [number, number, number] | null {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return null;
  const w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
  const w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
  const w2 = 1 - w0 - w1;
  const e = -1e-9;
  return w0 >= e && w1 >= e && w2 >= e ? [w0, w1, w2] : null;
}

/** Whether (x, y) lies on one of a posed mesh's triangles; with an atlas, only where its picture is opaque there. */
export function meshCovers(v: ArrayLike<number>, mesh: Pick<MeshData, 'triangles' | 'uvs'>, x: number, y: number, atlas?: Raster): boolean {
  const t = mesh.triangles;
  for (let k = 0; k + 2 < t.length; k += 3) {
    const a = t[k]! * 2;
    const b = t[k + 1]! * 2;
    const c = t[k + 2]! * 2;
    const ax = v[a]!;
    const bx = v[b]!;
    const cx = v[c]!;
    if ((x < ax && x < bx && x < cx) || (x > ax && x > bx && x > cx)) continue;
    const ay = v[a + 1]!;
    const by = v[b + 1]!;
    const cy = v[c + 1]!;
    if ((y < ay && y < by && y < cy) || (y > ay && y > by && y > cy)) continue;
    const w = barycentric(x, y, ax, ay, bx, by, cx, cy);
    if (!w) continue;
    if (!atlas) return true;
    const u = w[0] * mesh.uvs[a]! + w[1] * mesh.uvs[b]! + w[2] * mesh.uvs[c]!;
    const vv = w[0] * mesh.uvs[a + 1]! + w[1] * mesh.uvs[b + 1]! + w[2] * mesh.uvs[c + 1]!;
    const px = Math.min(atlas.width - 1, Math.max(0, Math.floor(u * atlas.width)));
    const py = Math.min(atlas.height - 1, Math.max(0, Math.floor(vv * atlas.height)));
    if (atlas.data[(py * atlas.width + px) * 4 + 3]! > 0.5) return true;
  }
  return false;
}

/** Bounds x0, y0, x1, y1 of posed vertices. */
export function bounds(v: ArrayLike<number>): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < v.length; i += 2) {
    const x = v[i]!;
    const y = v[i + 1]!;
    if (x < b[0]) b[0] = x;
    if (x > b[2]) b[2] = x;
    if (y < b[1]) b[1] = y;
    if (y > b[3]) b[3] = y;
  }
  return b;
}

/** Edge lengths, signed triangle areas and the sole vertices of a mesh, posed as `v`. */
export function meshSetup(v: ArrayLike<number>, triangles: readonly number[], foot: Iterable<number> = []): MeshSetup {
  const n = Math.floor(triangles.length / 3);
  const triLen = new Float64Array(3 * n);
  const area = new Float64Array(n);
  let total = 0;
  for (let k = 0; k < n; k++) {
    for (let e = 0; e < 3; e++) {
      const p = triangles[3 * k + e]! * 2;
      const q = triangles[3 * k + ((e + 1) % 3)]! * 2;
      triLen[3 * k + e] = Math.hypot(v[q]! - v[p]!, v[q + 1]! - v[p + 1]!);
    }
    area[k] = triArea(v, triangles[3 * k]!, triangles[3 * k + 1]!, triangles[3 * k + 2]!);
    total += Math.abs(area[k]!);
  }
  return { triLen, area, total, foot: Uint32Array.from(foot) };
}

/** Signed area of a triangle of posed vertices (positive counter-clockwise, y up). */
export function triArea(v: ArrayLike<number>, i: number, j: number, k: number): number {
  const ax = v[2 * i]!;
  const ay = v[2 * i + 1]!;
  return ((v[2 * j]! - ax) * (v[2 * k + 1]! - ay) - (v[2 * j + 1]! - ay) * (v[2 * k]! - ax)) / 2;
}

/** Points spread over a face ellipse, drawing pixels: a grid of `n` across each axis, inside the ellipse. */
export function facePoints(f: FaceEllipse, n = 13): Point[] {
  const out: Point[] = [];
  const cs = Math.cos(f.angle);
  const sn = Math.sin(f.angle);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const u = (2 * (i + 0.5)) / n - 1;
      const w = (2 * (j + 0.5)) / n - 1;
      if (u * u + w * w > 1) continue;
      const a = u * f.radii[0];
      const b = w * f.radii[1];
      out.push([f.at[0] + a * cs - b * sn, f.at[1] + a * sn + b * cs]);
    }
  }
  return out;
}

/** The drawn length of a joint pair, drawing pixels (0 when either is missing). */
function jointGap(R: RigData, a: string, b: string): number {
  const p = R.joints[a];
  const q = R.joints[b];
  return p && q ? Math.hypot(q[0] - p[0], q[1] - p[1]) : 0;
}

/** Shin and foot bones of a character: the vertices they carry are its soles. */
const SOLE_BONES = ['legN2', 'legF2', 'footN', 'footF'];

/** Take what the motion checks need from a built character. */
export function motionSubject(data: CharacterData, o: { at?: string; atlas?: Raster } = {}): MotionSubject {
  const R = data.rig;
  const t0 = data.toCharacter([0, 0]);
  const origin: Point = [-t0[0], t0[1]];
  const sk = new Skeleton(data);
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const idx = data.boneIndex;
  const soleBones = new Set(SOLE_BONES.map((n) => idx[n]).filter((i): i is number => i !== undefined));
  const meshes: Record<string, MeshSetup> = {};
  let soleY = Infinity;
  for (const m of data.meshes) {
    const v = new Float64Array(m.vertexCount * 2);
    meshWorld(sk, m, v);
    const foot: number[] = [];
    m.weights.forEach((infl, i) => {
      if (infl.reduce((s, x) => s + (soleBones.has(x[0]) ? x[3] : 0), 0) > 0.5) foot.push(i);
    });
    for (const i of foot) soleY = Math.min(soleY, v[2 * i + 1]!);
    meshes[m.name] = meshSetup(v, m.triangles, foot);
  }
  // the weapon: its points in its bone's setup space, and how it was drawn
  let weapon: MotionSubject['weapon'];
  const wb = idx[data.weaponBone];
  if (wb !== undefined) {
    weapon = { bone: wb, guard: [...data.weapon.guard], tip: [...data.weapon.tip], drawn: angUp(R.weapon.guard, R.weapon.holdTip ?? R.weapon.tip) };
  }
  // the near hand's turn against the forearm, as drawn
  const hand = idx.handN;
  const fore = idx.armN2;
  const wrist = hand !== undefined && fore !== undefined ? norm180(boneAngle(sk.bones[hand]!) - boneAngle(sk.bones[fore]!)) : undefined;
  // the face: sample points of the face ellipse, fixed to the triangles of every picture that fills the head slot
  let face: MotionSubject['face'];
  const main = R.parts.find((p) => p.face)?.face;
  const fb = idx.face ?? idx.head;
  if (main && fb !== undefined) {
    const samples: Record<string, FaceSample[]> = {};
    for (const m of data.meshes) {
      if (m.slot !== 'head') continue;
      const part = R.parts.find((p) => p.name === m.name);
      if (!part) continue;
      const list: FaceSample[] = [];
      for (const [x, y] of facePoints(part.face ?? main)) {
        const v = part.verts;
        const t = part.tris;
        for (let k = 0; k + 2 < t.length; k += 3) {
          const a = t[k]! * 2;
          const b = t[k + 1]! * 2;
          const c = t[k + 2]! * 2;
          const w = barycentric(x, y, v[a]!, v[a + 1]!, v[b]!, v[b + 1]!, v[c]!, v[c + 1]!);
          if (w) {
            list.push({ tri: k / 3, w });
            break;
          }
        }
      }
      samples[m.name] = list;
    }
    // the fist may come no nearer the face's middle than the face's half-width plus the hand (as `fitFistOffFace`)
    face = { bone: fb, clear: Math.max(...main.radii) + jointGap(R, 'wrN', 'haN'), samples };
  }
  const knee = (s: string): number | undefined => {
    const i = idx[`leg${s}2`];
    return i === undefined ? undefined : norm180(data.bones[i]!.rotation);
  };
  const kN = knee('N');
  const kF = knee('F');
  return {
    at: o.at ?? R.name,
    height: data.height,
    bones: { ...idx },
    origin,
    palm: idx.weapon !== undefined,
    ...(weapon ? { weapon } : {}),
    ...(wrist !== undefined ? { wrist } : {}),
    ...(face ? { face } : {}),
    fistRadius: 0.5 * (jointGap(R, 'wrN', 'haN') || (idx.handN !== undefined ? data.bones[idx.handN]!.len : 0)),
    kneeDrawn: { ...(kN !== undefined ? { N: kN } : {}), ...(kF !== undefined ? { F: kF } : {}) },
    setupBones: sk.bones.map((b): Point => [b.worldX, b.worldY]),
    meshes,
    soleY: Number.isFinite(soleY) ? soleY : 0,
    ...(o.atlas ? { atlas: o.atlas } : {}),
  };
}
