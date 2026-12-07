/**
 * Bones, skeleton and skinning of the pose runtime (headless port of the prototype's runtime core).
 *
 * World space here is the character's own space: origin on the ground (the soles) below the root joint, x toward
 * the foe, y up, one unit per drawing pixel, unless the skeleton is given a placement (`x`, `y`, `scaleX`, `scale`).
 */

import { clamp, DEG } from './math.js';

/** A bone in its setup pose: local to its parent bone (or to the skeleton for the root). */
export interface BoneData {
  name: string;
  /** Index of the parent bone, -1 for the root. */
  parent: number;
  x: number;
  y: number;
  /** Degrees, counter-clockwise, y up. */
  rotation: number;
  /** Length in drawing pixels; 0 for a point bone (IK targets). */
  len: number;
  /** Takes its parent's position and turn but none of its stretch or squash (a held weapon never deforms). */
  rigid?: boolean;
}

export interface SkeletonData {
  bones: BoneData[];
  boneIndex: Record<string, number>;
}

export class Bone {
  readonly data: BoneData;
  parent: Bone | null = null;
  a = 1;
  b = 0;
  c = 0;
  d = 1;
  worldX = 0;
  worldY = 0;
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;

  constructor(data: BoneData) {
    this.data = data;
    this.reset();
  }

  reset(): void {
    const d = this.data;
    this.x = d.x;
    this.y = d.y;
    this.rotation = d.rotation;
    this.scaleX = 1;
    this.scaleY = 1;
  }

  update(sk: Skeleton): void {
    const r = this.rotation * DEG;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const la = cos * this.scaleX;
    const lb = -sin * this.scaleY;
    const lc = sin * this.scaleX;
    const ld = cos * this.scaleY;
    const p = this.parent;
    if (!p) {
      const sx = sk.scaleX * sk.scale;
      const s = sk.scale;
      this.a = la * sx;
      this.b = lb * sx;
      this.c = lc * s;
      this.d = ld * s;
      this.worldX = this.x * sx + sk.x;
      this.worldY = this.y * s + sk.y;
      return;
    }
    this.a = p.a * la + p.b * lc;
    this.b = p.a * lb + p.b * ld;
    this.c = p.c * la + p.d * lc;
    this.d = p.c * lb + p.d * ld;
    this.worldX = p.a * this.x + p.b * this.y + p.worldX;
    this.worldY = p.c * this.x + p.d * this.y + p.worldY;
    if (this.data.rigid) {
      // keep the direction of the bone (and a mirror, if any), drop the stretch and shear it inherited
      const n = Math.hypot(this.a, this.c) || 1;
      const s = Math.abs(sk.scale) * this.scaleX;
      const flip = this.a * this.d - this.b * this.c < 0 ? -1 : 1;
      this.a = (this.a / n) * s;
      this.c = (this.c / n) * s;
      this.b = -this.c * flip * (this.scaleY / this.scaleX);
      this.d = this.a * flip * (this.scaleY / this.scaleX);
    }
  }

  /** The local turn (degrees) that points this bone's x axis at world angle `deg`, given its parent's current world transform. */
  localTurnFor(deg: number): number {
    const p = this.parent;
    if (!p) return deg;
    const vx = Math.cos(deg * DEG);
    const vy = Math.sin(deg * DEG);
    const det = p.a * p.d - p.b * p.c;
    return Math.atan2((p.a * vy - p.c * vx) / det, (p.d * vx - p.b * vy) / det) / DEG;
  }
}

export class Skeleton {
  readonly data: SkeletonData;
  readonly bones: Bone[];
  x = 0;
  y = 0;
  /** 1 facing right, -1 facing left. */
  scaleX = 1;
  scale = 1;

  constructor(data: SkeletonData) {
    this.data = data;
    this.bones = data.bones.map((d) => new Bone(d));
    this.bones.forEach((b, i) => {
      const p = data.bones[i]!.parent;
      if (p >= 0) b.parent = this.bones[p]!;
    });
  }

  bone(name: string): Bone | null {
    const i = this.data.boneIndex[name];
    return i === undefined ? null : this.bones[i]!;
  }

  /** A bone that must exist (the standard skeleton's core bones). */
  need(name: string): Bone {
    const b = this.bone(name);
    if (!b) throw new Error(`rig has no bone "${name}"`);
    return b;
  }

  setToSetupPose(): void {
    for (const b of this.bones) b.reset();
  }

  updateWorldTransform(): void {
    for (const b of this.bones) b.update(this);
  }
}

/** Distance from a point to a bone's segment in world space, and where along the bone (0..1) it is closest. */
export function segDist(px: number, py: number, b: Bone): [number, number] {
  const ex = b.worldX + b.a * b.data.len;
  const ey = b.worldY + b.c * b.data.len;
  const vx = ex - b.worldX;
  const vy = ey - b.worldY;
  const L = vx * vx + vy * vy || 1;
  const t = clamp(((px - b.worldX) * vx + (py - b.worldY) * vy) / L, 0, 1);
  return [Math.hypot(px - (b.worldX + vx * t), py - (b.worldY + vy * t)), t];
}

/**
 * Chain weights: a vertex follows the one bone of the chain it is nearest along the chain, and blends between
 * two bones only within `widths[j]` px of joint j, so a limb bends near its joints and nowhere else.
 */
export function chainWeights(sk: Skeleton, names: readonly string[], widths: readonly number[], wx: number, wy: number): number[] {
  const bones = names.map((n) => sk.need(n));
  const starts: number[] = [];
  let acc = 0;
  let best: { d: number; s: number } | null = null;
  for (const b of bones) {
    starts.push(acc);
    const [d, t] = segDist(wx, wy, b);
    if (!best || d < best.d) best = { d, s: acc + t * b.data.len };
    acc += b.data.len;
  }
  const s = best ? best.s : 0;
  const w = bones.map(() => 0);
  let k = bones.length - 1;
  for (let i = 1; i < bones.length; i++) {
    if (s < starts[i]!) {
      k = i - 1;
      break;
    }
  }
  w[k] = 1;
  for (let j = 1; j < bones.length; j++) {
    const hw = widths[Math.min(j - 1, widths.length - 1)]!;
    const u = clamp((s - (starts[j]! - hw)) / (2 * hw), 0, 1);
    if (u > 0 && u < 1) {
      const e = u * u * (3 - 2 * u);
      w.fill(0);
      w[j - 1] = 1 - e;
      w[j] = e;
    }
  }
  return w;
}

/** One bone's pull on a vertex: bone index, the vertex in that bone's setup space, and the weight. */
export type Influence = [bone: number, lx: number, ly: number, w: number];

/** A mesh part built for skinning. */
export interface MeshData {
  name: string;
  /** The slot this mesh fills in draw order (an attack face fills `head`). */
  slot: string;
  near: boolean;
  /** An overlay cut from another part's picture (the palm hold's fist): that part's name. It moves as that part does. */
  of?: string;
  /** Atlas UVs, 0..1, v down. */
  uvs: Float32Array;
  triangles: number[];
  /** Per vertex, the weighted bones. */
  weights: Influence[][];
  /** Per vertex, only its strongest bone (the prototype's rigid comparison). */
  rigid: Influence[][];
  vertexCount: number;
}

/** Posed vertex positions of a mesh, x0 y0 x1 y1 ..., in the skeleton's world space. */
export function meshWorld(sk: Skeleton, m: MeshData, out: Float32Array | Float64Array, useRigid = false): number {
  const W8 = useRigid ? m.rigid : m.weights;
  const bones = sk.bones;
  for (let v = 0; v < m.vertexCount; v++) {
    let x = 0;
    let y = 0;
    for (const [bi, lx, ly, w] of W8[v]!) {
      const b = bones[bi]!;
      x += (b.a * lx + b.b * ly + b.worldX) * w;
      y += (b.c * lx + b.d * ly + b.worldY) * w;
    }
    out[v * 2] = x;
    out[v * 2 + 1] = y;
  }
  return m.vertexCount;
}
