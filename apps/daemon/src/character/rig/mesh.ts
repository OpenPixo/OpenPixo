/**
 * Triangle mesh over a cut part (the prototype's `build_char.mesh`): points along the simplified outline of
 * the slightly grown part, a grid of points well inside it, Delaunay triangles, and only the triangles whose
 * centre lies on the part kept.
 *
 * A limb part also gets two vertex loops across each knee or elbow it holds (and a vertex on the joint), so the
 * limb bends on rows of vertices lying across it instead of on whatever grid triangle happens to straddle the joint.
 */
import Delaunator from 'delaunator';
import { cropMask, dilate, erode, outerContours, polygonArea, simplifyClosed, type Mask, type Vec } from './image.js';
import { MESH_GROW } from './template.js';
import type { Box } from './types.js';

export { MESH_GROW };

export interface PartMesh {
  /** x0, y0, x1, y1, ... in picture pixels (float32 values, as the prototype kept them). */
  verts: number[];
  /** Three vertex indices per triangle. */
  tris: number[];
}

/** A knee or elbow inside a limb part, picture pixels. */
export interface JointCut {
  at: Vec;
  /** Unit vectors along the bone above the joint (toward it) and the bone below it (away from it). */
  upper: Vec;
  lower: Vec;
}

/** Spacing of the two loops across a joint, as a share of the limb's thickness there. */
export const JOINT_LOOP_GAP = 0.25;
/** A joint drawn bent more than this (degrees) gets only its centre vertex: lines across one bone would cut the other. */
const LOOP_MAX_BEND = 75;

/** Where the line through `c` along `n` runs inside the mask: the stretch holding `c` (or nearest to it), t from c. */
function runAcross(m: Mask, c: Vec, n: Vec, max: number): [number, number] | null {
  const inside = (t: number): boolean => {
    const x = Math.round(c[0] + n[0] * t);
    const y = Math.round(c[1] + n[1] * t);
    return x >= 0 && y >= 0 && x < m.width && y < m.height && m.data[y * m.width + x] === 1;
  };
  let t0 = 0;
  if (!inside(0)) {
    // the nearest inside point along the line, within a few pixels
    let found: number | null = null;
    for (let d = 1; d <= 6 && found === null; d++) {
      if (inside(d)) found = d;
      else if (inside(-d)) found = -d;
    }
    if (found === null) return null;
    t0 = found;
  }
  let a = t0;
  let b = t0;
  while (a - 1 > -max && inside(a - 1)) a--;
  while (b + 1 < max && inside(b + 1)) b++;
  return [a, b];
}

const unit = (v: Vec): Vec => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};

/** The line across a joint (square to the mean of its two bones) and where it runs inside the mask. */
function acrossJoint(m: Mask, cut: JointCut): { across: Vec; run: [number, number] | null } {
  const along = unit([cut.upper[0] + cut.lower[0], cut.upper[1] + cut.lower[1]]);
  const across: Vec = [-along[1], along[0]];
  return { across, run: runAcross(m, cut.at, across, m.width + m.height) };
}

/** The limb's thickness across a joint, pixels (0 when the joint is off the mask). */
export function jointThickness(m: Mask, cut: JointCut): number {
  const { run } = acrossJoint(m, cut);
  return run ? run[1] - run[0] : 0;
}

/** Loop vertices across one joint, part-local pixels: the centre, then each loop's two ends and inner points. */
export function jointLoops(m: Mask, cut: JointCut, step: number): number[] {
  const max = m.width + m.height;
  const { across, run } = acrossJoint(m, cut);
  if (!run) return [];
  const thick = run[1] - run[0];
  if (thick < 8) return [];
  const out: number[] = [];
  const mid = (run[0] + run[1]) / 2;
  // the centre vertex, on the joint line halfway across the limb
  out.push(cut.at[0] + across[0] * mid, cut.at[1] + across[1] * mid);
  const bend = Math.acos(Math.max(-1, Math.min(1, cut.upper[0] * cut.lower[0] + cut.upper[1] * cut.lower[1]))) / (Math.PI / 180);
  if (bend > LOOP_MAX_BEND) return out;
  const gap = Math.max(4, JOINT_LOOP_GAP * thick);
  // one loop on each bone, square to it, half the gap from the joint
  for (const [dir, sgn] of [
    [cut.upper, -1],
    [cut.lower, 1],
  ] as const) {
    const c: Vec = [cut.at[0] + sgn * dir[0] * (gap / 2) + across[0] * mid, cut.at[1] + sgn * dir[1] * (gap / 2) + across[1] * mid];
    const n: Vec = [-dir[1], dir[0]];
    const r = runAcross(m, c, n, max);
    // a line that leaves the limb (past the end of a part cut at the joint, or into another limb) is skipped
    if (!r || r[1] - r[0] < 0.5 * thick || r[1] - r[0] > 1.6 * thick) continue;
    const k = Math.max(2, Math.ceil((r[1] - r[0]) / (0.6 * step)));
    for (let i = 0; i <= k; i++) {
      const t = r[0] + ((r[1] - r[0]) * i) / k;
      out.push(c[0] + n[0] * t, c[1] + n[1] * t);
    }
  }
  return out;
}

/**
 * @param mask full-picture mask of the part
 * @param box  x, y, width, height of the part's box inside the picture
 * @param step outline spacing and inner grid step, px
 * @param eps  outline simplification tolerance, px
 * @param cuts knees and elbows inside the part, picture pixels: each gets two loops of vertices across the limb
 */
export function meshPart(mask: Mask, box: Box, step = 34, eps = 5, cuts: readonly JointCut[] = []): PartMesh {
  const [x0, y0, w, h] = box;
  const f = Math.fround;
  const m = cropMask(mask, x0, y0, w, h);
  // grown a little so the mesh edge sits outside the soft outline
  const grown = dilate(m, MESH_GROW);
  // joint loops first: around a joint the outline is sampled twice as densely, so a bent joint's edge curves smoothly
  const loops: number[] = [];
  const dense: { at: Vec; r: number }[] = [];
  for (const cut of cuts) {
    const at: Vec = [cut.at[0] - x0, cut.at[1] - y0];
    const lp = jointLoops(grown, { ...cut, at }, step);
    for (const v of lp) loops.push(f(v));
    if (lp.length) dense.push({ at: [lp[0]!, lp[1]!], r: jointThickness(grown, { ...cut, at }) });
  }
  const outline: number[] = [];
  for (const contour of outerContours(grown)) {
    if (polygonArea(contour) < 200) continue;
    const poly = simplifyClosed(contour, eps);
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const mx = (a[0] + b[0]) / 2;
      const my = (a[1] + b[1]) / 2;
      const s = dense.some((d) => Math.hypot(mx - d.at[0], my - d.at[1]) < d.r) ? step / 2 : step;
      const n = Math.max(1, Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / s));
      for (let k = 0; k < n; k++) outline.push(f(a[0] + (b[0] - a[0]) * (k / n)), f(a[1] + (b[1] - a[1]) * (k / n)));
    }
  }
  // inner grid only where a whole 15 px square fits, so no point sits on the outline
  const inner = erode(m, 15);
  const half = Math.floor(step / 2);
  const grid: number[] = [];
  for (let yy = half; yy < h; yy += step) for (let xx = half; xx < w; xx += step) if (inner.data[yy * w + xx]) grid.push(xx, yy);
  // grid and outline points crowding the loops are dropped (a sliver triangle bends badly)
  const near = (px: number, py: number, r: number): boolean => {
    for (let i = 0; i < loops.length; i += 2) if (Math.hypot(loops[i]! - px, loops[i + 1]! - py) < r) return true;
    return false;
  };
  const pts: number[] = [];
  for (let i = 0; i < outline.length; i += 2) if (!loops.length || !near(outline[i]!, outline[i + 1]!, 4)) pts.push(outline[i]!, outline[i + 1]!);
  for (let i = 0; i < grid.length; i += 2) if (!loops.length || !near(grid[i]!, grid[i + 1]!, 0.45 * step)) pts.push(grid[i]!, grid[i + 1]!);
  pts.push(...loops);
  const hit = dilate(grown, 5);
  const tris: number[] = [];
  if (pts.length >= 6) {
    const tri = new Delaunator(Float64Array.from(pts)).triangles;
    for (let t = 0; t < tri.length; t += 3) {
      const a = tri[t]!;
      const b = tri[t + 1]!;
      const c = tri[t + 2]!;
      const cx = f((pts[2 * a]! + pts[2 * b]! + pts[2 * c]!) / 3);
      const cy = f((pts[2 * a + 1]! + pts[2 * b + 1]! + pts[2 * c + 1]!) / 3);
      const px = Math.trunc(Math.min(Math.max(cx, 0), w - 1));
      const py = Math.trunc(Math.min(Math.max(cy, 0), h - 1));
      if (hit.data[py * w + px]) tris.push(a, b, c);
    }
  }
  const verts = pts.map((v, i) => f(v + (i % 2 === 0 ? x0 : y0)));
  return { verts, tris };
}
