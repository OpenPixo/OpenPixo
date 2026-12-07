/**
 * Measuring a bent knee or elbow on posed meshes: bend the lower bone by a given angle from the setup pose, pose the
 * joint helpers, and compare the limb near the joint with the setup pose.
 *
 * - `pinch`: how far the inside of the bend collapses toward the joint: 1 minus the smallest ratio, over the outline
 *   vertices on the inside within the bend, of their distance from the joint posed over setup. Plain two-bone blending
 *   pinches by 1 - cos(bend / 2) on the joint line (0.29 at 90 degrees).
 * - `outer`: how far the outside of the limb reaches from the joint, across the bend, posed over setup. Plain blending
 *   flattens it to cos(bend / 2); a round joint keeps 1; the corner of a bent tube is 1 / cos(bend / 2).
 * - `outerEdge`: length of the outline on the outside of the bend near the joint, posed over setup.
 */
import { meshWorld, poseJointHelpers, Skeleton, type CharacterData, type MeshData } from '../../../src/character/rig/pose/index.js';

export interface JointMeasure {
  pinch: number;
  outer: number;
  outerEdge: number;
}

type Vec = [number, number];

function insideAny(tris: Vec[][], p: Vec): boolean {
  for (const [a, b, c] of tris) {
    const d1 = (p[0] - b![0]) * (a![1] - b![1]) - (a![0] - b![0]) * (p[1] - b![1]);
    const d2 = (p[0] - c![0]) * (b![1] - c![1]) - (b![0] - c![0]) * (p[1] - c![1]);
    const d3 = (p[0] - a![0]) * (c![1] - a![1]) - (c![0] - a![0]) * (p[1] - a![1]);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    if (!(neg && pos)) return true;
  }
  return false;
}

/** How far from `o` along `dir` the meshes cover without a gap wider than 2 px. */
function reach(tris: Vec[][], o: Vec, dir: Vec, max: number): number {
  let last = 0;
  for (let t = 0; t <= max; t += 0.5) {
    if (insideAny(tris, [o[0] + dir[0] * t, o[1] + dir[1] * t])) last = t;
    else if (t - last > 2) break;
  }
  return last;
}

function posed(sk: Skeleton, meshes: MeshData[]): { tris: Vec[][]; verts: Float64Array[] } {
  const tris: Vec[][] = [];
  const verts: Float64Array[] = [];
  for (const m of meshes) {
    const v = new Float64Array(m.vertexCount * 2);
    meshWorld(sk, m, v);
    verts.push(v);
    for (let t = 0; t < m.triangles.length; t += 3) tris.push([0, 1, 2].map((k) => [v[m.triangles[t + k]! * 2]!, v[m.triangles[t + k]! * 2 + 1]!] as Vec));
  }
  return { tris, verts };
}

/** Outline edges of a mesh (edges of one triangle only), as vertex index pairs. */
export function outlineEdges(m: MeshData): [number, number][] {
  const count = new Map<string, number>();
  const key = (a: number, b: number): string => (a < b ? `${a},${b}` : `${b},${a}`);
  for (let t = 0; t < m.triangles.length; t += 3) {
    for (const [a, b] of [
      [m.triangles[t]!, m.triangles[t + 1]!],
      [m.triangles[t + 1]!, m.triangles[t + 2]!],
      [m.triangles[t + 2]!, m.triangles[t]!],
    ] as const) count.set(key(a, b), (count.get(key(a, b)) ?? 0) + 1);
  }
  return [...count].filter(([, c]) => c === 1).map(([e]) => e.split(',').map(Number) as [number, number]);
}

const unit = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};

/**
 * Bend `lower` by `bend` degrees from the setup pose and measure the joint on the meshes that hold its bones.
 * @param helpers pose the joint helpers (off: what plain blending gives)
 */
export function measureJoint(data: CharacterData, upper: string, lower: string, bend: number, meshes: MeshData[], helpers = true): JointMeasure {
  const ui = data.boneIndex[upper]!;
  const li = data.boneIndex[lower]!;
  const frame = (sk: Skeleton): { J: Vec; along: Vec; n: Vec; inner: Vec } => {
    const U = sk.bones[ui]!;
    const L = sk.bones[li]!;
    const u = unit([U.a, U.c]);
    const l = unit([L.a, L.c]);
    const along = unit([u[0] + l[0], u[1] + l[1]]);
    return { J: [L.worldX, L.worldY], along, n: [-along[1], along[0]], inner: [l[0] - u[0], l[1] - u[1]] };
  };
  const sk0 = new Skeleton(data);
  sk0.updateWorldTransform();
  if (helpers) poseJointHelpers(sk0, data);
  const sk = new Skeleton(data);
  sk.bones[li]!.rotation += bend;
  sk.updateWorldTransform();
  if (helpers) poseJointHelpers(sk, data);
  const f0 = frame(sk0);
  const f1 = frame(sk);
  // the inside of the bend: where the lower bone turned toward; the same side of the limb in the setup pose
  const sgn = f1.inner[0] * f1.n[0] + f1.inner[1] * f1.n[1] >= 0 ? 1 : -1;
  const in1: Vec = [f1.n[0] * sgn, f1.n[1] * sgn];
  const in0: Vec = [f0.n[0] * sgn, f0.n[1] * sgn];
  const p0 = posed(sk0, meshes);
  const p1 = posed(sk, meshes);
  const max = 600;
  const out0 = reach(p0.tris, f0.J, [-in0[0], -in0[1]], max);
  const outer = reach(p1.tris, f1.J, [-in1[0], -in1[1]], max) / Math.max(1, out0);
  const thick = Math.max(out0, reach(p0.tris, f0.J, in0, max));
  let minRatio = Infinity;
  let len0 = 0;
  let len1 = 0;
  meshes.forEach((m, k) => {
    const v0 = p0.verts[k]!;
    const v1 = p1.verts[k]!;
    const place = (i: number): { along: number; side: number; d: number } => {
      const dx = v0[i * 2]! - f0.J[0];
      const dy = v0[i * 2 + 1]! - f0.J[1];
      return { along: dx * f0.along[0] + dy * f0.along[1], side: dx * in0[0] + dy * in0[1], d: Math.hypot(dx, dy) };
    };
    const rim = new Set(outlineEdges(m).flat());
    const outside: { i: number; along: number }[] = [];
    for (const i of rim) {
      const p = place(i);
      // inside the bend, on the joint's own stretch of the outline
      if (Math.abs(p.along) < 0.5 * thick && p.side > 0.5 * thick) {
        const d1 = Math.hypot(v1[i * 2]! - f1.J[0], v1[i * 2 + 1]! - f1.J[1]);
        minRatio = Math.min(minRatio, d1 / p.d);
      }
      if (Math.abs(p.along) < 1.2 * thick && -p.side > 0.4 * thick) outside.push({ i, along: p.along });
    }
    // the outside outline as a path along the limb
    outside.sort((x, y) => x.along - y.along);
    for (let k = 1; k < outside.length; k++) {
      const a = outside[k - 1]!.i;
      const b = outside[k]!.i;
      len0 += Math.hypot(v0[a * 2]! - v0[b * 2]!, v0[a * 2 + 1]! - v0[b * 2 + 1]!);
      len1 += Math.hypot(v1[a * 2]! - v1[b * 2]!, v1[a * 2 + 1]! - v1[b * 2 + 1]!);
    }
  });
  return { pinch: Number.isFinite(minRatio) ? Math.max(0, 1 - minRatio) : NaN, outer, outerEdge: len0 > 0 ? len1 / len0 : NaN };
}

/** The meshes that hold a limb's bones (whole leg, or thigh and shin; the arm), by bone names. */
export function limbMeshes(data: CharacterData, bones: string[]): MeshData[] {
  const idx = new Set(bones.map((b) => data.boneIndex[b]));
  return data.meshes.filter((m) => m.slot !== 'grip' && /arm|leg|thigh|shin/u.test(m.name) && m.weights.some((vs) => vs.some((w) => idx.has(w[0]))));
}
