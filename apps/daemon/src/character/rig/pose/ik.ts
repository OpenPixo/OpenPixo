/**
 * Inverse kinematics: legs reach their target bones, and in a slash the near arm follows the weapon track.
 * Ported from the prototype's `solveIK` and `weaponIK`; the leg is soft near full reach (see `legReach`).
 */

import type { Point } from '../types.js';
import type { CharacterData, LegIK } from './build.js';
import type { TrackKey } from './animations.js';
import { DEG, clamp, lerpAngle, norm180 } from './math.js';
import { meshWorld, type Skeleton } from './skeleton.js';
import { mixAlpha, type TrackEntry } from './state.js';

/** The knee never straightens past this bend (degrees), so a leg never reads as a stiff stick. */
export const MIN_KNEE_BEND = 6;
/** Width of the soft zone before the longest reach, as a share of the leg's length. */
export const LEG_SOFTNESS = 0.02;

/**
 * How far a two-bone leg reaches. `max` is the hip-to-ankle distance with the knee at its least bend; past `knee`
 * (`max` less the soft width) the reach eases toward `max` and never gets there, the way Spine's IK softness works, so
 * the knee bends smoothly as the target goes out of reach instead of locking straight and snapping back.
 */
export function legReach(l1: number, l2: number): { max: number; soft: number; knee: number } {
  const max = Math.sqrt(l1 * l1 + l2 * l2 + 2 * l1 * l2 * Math.cos(MIN_KNEE_BEND * DEG));
  const soft = LEG_SOFTNESS * (l1 + l2);
  return { max, soft, knee: max - soft };
}

/** The distance the leg actually reaches for a target `d` away from the hip (smooth, below `legReach().max`). */
export function softReach(d: number, l1: number, l2: number): number {
  const r = legReach(l1, l2);
  return d > r.knee ? r.max - r.soft * Math.exp(-(d - r.knee) / r.soft) : d;
}

/** Two-bone leg IK on local transforms (works before the world transform is updated). */
export function solveIK(sk: Skeleton, ik: LegIK): void {
  const hip = sk.bones[ik.hip]!;
  const th = sk.bones[ik.thigh]!;
  const sh = sk.bones[ik.shin]!;
  const ft = sk.bones[ik.foot]!;
  const tg = sk.bones[ik.target]!;
  const hr = -hip.rotation * DEG;
  const cs = Math.cos(hr);
  const sn = Math.sin(hr);
  const dx = tg.x - hip.x;
  const dy = tg.y - hip.y;
  const tx = dx * cs - dy * sn - th.x;
  const ty = dx * sn + dy * cs - th.y;
  const l1 = sh.data.x;
  const l2 = ft.data.x;
  const d = Math.max(softReach(Math.hypot(tx, ty), l1, l2), Math.abs(l1 - l2) + 0.01);
  const angle = Math.atan2(ty, tx);
  const a1 = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const a2 = Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));
  th.rotation = (angle + ik.bend * a1) / DEG;
  sh.rotation = (-ik.bend * (Math.PI - a2)) / DEG;
  ft.rotation = tg.rotation - hip.rotation - th.rotation - sh.rotation;
}

/**
 * A weapon track at time `t`: a cubic through the keys that rests on every key but a `pass` one, where it keeps moving
 * at the speed of the keys either side (limited so it never overshoots a key: Fritsch-Carlson). Speed is continuous
 * all the way, so the weapon whips through the impact into the follow-through without a jolt.
 */
export function sampleTrack(keys: readonly TrackKey[], t: number): { a: number; r: number; w: number } {
  let i = 0;
  while (i < keys.length - 2 && t >= keys[i + 1]!.t) i++;
  const k0 = keys[i]!;
  const k1 = keys[i + 1] ?? k0;
  const T = k1.t - k0.t;
  const u = T > 0 ? clamp((t - k0.t) / T, 0, 1) : 1;
  const slope = (j: number, f: 'a' | 'r' | 'w'): number => {
    const k = keys[j]!;
    const p = keys[j - 1];
    const n = keys[j + 1];
    if (!k.pass || !p || !n) return 0;
    const s0 = (k[f] - p[f]) / (k.t - p.t);
    const s1 = (n[f] - k[f]) / (n.t - k.t);
    if (s0 * s1 <= 0) return 0;
    const m = (n[f] - p[f]) / (n.t - p.t);
    return Math.sign(m) * Math.min(Math.abs(m), 3 * Math.abs(s0), 3 * Math.abs(s1));
  };
  const u2 = u * u;
  const u3 = u2 * u;
  const h = (f: 'a' | 'r' | 'w'): number =>
    (2 * u3 - 3 * u2 + 1) * k0[f] + (u3 - 2 * u2 + u) * T * slope(i, f) + (-2 * u3 + 3 * u2) * k1[f] + (u3 - u2) * T * slope(i + 1, f);
  return { a: h('a'), r: h('r'), w: h('w') };
}

/** How fast (arm lengths a second) the wrist's offset from the weapon track may change. */
export const ARM_SETTLE = 2.5;

/** Scratch for posed head vertices (float32, as the prototype, so borderline choices match it). */
const FACE = new Float32Array(16384);

function jointOf(data: CharacterData, name: string): Point {
  const j = data.rig.joints[name];
  if (!j) throw new Error(`rig "${data.rig.name}" has no joint "${name}"`);
  return j;
}

/**
 * Place the near arm so the wrist and weapon follow the motion's weapon track. Works in the character's own space
 * (y up, facing right): the skeleton must have been updated once with no placement before this runs.
 */
export function weaponIK(sk: Skeleton, data: CharacterData, e: TrackEntry, useRigid = false, alpha: number = mixAlpha(e)): void {
  const tr = e.anim.weaponTrack;
  if (!tr) return;
  const k = sampleTrack(tr.keys, Math.min(e.time, e.anim.duration));
  const A = k.a * DEG;
  const Rr = k.r * tr.L;
  const B = k.w;
  const c = sk.need('chest');
  const a1 = sk.need('armN1');
  const a2 = sk.need('armN2');
  const h = sk.need('handN');
  const tx = a1.worldX + Math.cos(A) * Rr;
  const ty = a1.worldY + Math.sin(A) * Rr;
  const det = c.a * c.d - c.b * c.c;
  const ox = tx - c.worldX;
  const oy = ty - c.worldY;
  const lx = (c.d * ox - c.b * oy) / det; // wrist target in chest space
  const ly = (c.a * oy - c.c * ox) / det;
  const l1 = a2.data.x;
  const l2 = h.data.x;
  const L = l1 + l2;
  const chestA = Math.atan2(c.c, c.a) / DEG;
  const wIn = data.weapon.angleInHand;
  const hRest = h.data.rotation;
  const toW = (x: number, y: number): [number, number] => [c.a * x + c.b * y + c.worldX, c.c * x + c.d * y + c.worldY];
  // Hand and weapon are one drawing, so the hand looks held only near the wrist angle it was drawn at: the wrist bends
  // at most WRIST degrees from it. The arm is then placed to weigh three things: the wrist near the track's wrist, the
  // weapon near the track's angle, and the fist off the head picture (a chibi head hangs below the shoulders).
  const wb = sk.bone('weapon'); // palm hold: the weapon turns, the fist does not
  const WRIST = wb ? 0 : 30;
  const head = data.meshes.find((m) => m.slot === 'head');
  let hb: [number, number, number, number] | null = null;
  if (head) {
    const n = meshWorld(sk, head, FACE, useRigid);
    hb = [1e9, 1e9, -1e9, -1e9];
    for (let v = 0; v < n; v++) {
      const x = FACE[v * 2]!;
      const y = FACE[v * 2 + 1]!;
      hb[0] = Math.min(hb[0], x);
      hb[2] = Math.max(hb[2], x);
      hb[1] = Math.min(hb[1], y);
      hb[3] = Math.max(hb[3], y);
    }
  }
  const s = Math.hypot(c.a, c.c);
  const wrN = jointOf(data, 'wrN');
  const haN = jointOf(data, 'haN');
  const elN = jointOf(data, 'elN');
  const hl = (l2 * Math.hypot(haN[0] - wrN[0], haN[1] - wrN[1])) / Math.hypot(wrN[0] - elN[0], wrN[1] - elN[1]);
  // the fist off the forearm line, as drawn
  const hdir = Math.atan2(-(haN[1] - wrN[1]), haN[0] - wrN[0]) - Math.atan2(-(wrN[1] - elN[1]), wrN[0] - elN[0]);
  const fist = 0.9 * hl * s; // fist clearance in world units
  const sW = toW(a1.x, a1.y);
  const prev = e.armIK && e.armIK.t <= e.time ? e.armIK : null;
  /**
   * Score the arm reaching for (qx, qy) with the elbow on side `sgn`. Every term is continuous in the target, so the
   * best arm moves smoothly with it: the fist's depth inside the head box (not just whether it is in), and, after the
   * first frame, how far the wrist would jump from where it was and how bent the elbow is if it would change sides.
   */
  const evaluate = (qx: number, qy: number, sgn: number): { score: number; r1: number; r2: number; got: number; wx: number; wy: number } => {
    const dx = qx - a1.x;
    const dy = qy - a1.y;
    const d = clamp(Math.hypot(dx, dy), Math.abs(l1 - l2) + 0.01, L - 0.01);
    const base = Math.atan2(dy, dx);
    const bend = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const r1 = base + sgn * bend;
    const ex = a1.x + Math.cos(r1) * l1;
    const ey = a1.y + Math.sin(r1) * l1;
    const wx = a1.x + Math.cos(base) * d;
    const wy = a1.y + Math.sin(base) * d;
    const phi = Math.atan2(wy - ey, wx - ex);
    const need = norm180(B - chestA - phi / DEG - wIn - hRest);
    const got = clamp(need, -WRIST, WRIST);
    const fa = phi + hdir + got * DEG;
    const EY = toW(ex, ey)[1];
    const [WX, WY] = toW(wx + Math.cos(fa) * hl, wy + Math.sin(fa) * hl); // the fist, not the wrist
    let inHead = 0;
    if (hb) {
      const depth = Math.min(WX - (hb[0] - fist), hb[2] + fist - WX, WY - (hb[1] - fist), hb[3] + fist - WY);
      if (depth > 0) inHead = Math.min(1, depth / (0.15 * L * s));
    }
    const score =
      Math.hypot(wx - lx, wy - ly) / L +
      (wb ? 0 : Math.abs(need - got) / 35) +
      3 * inHead +
      (0.6 * Math.max(0, EY - sW[1])) / (L * s) + // an elbow raised over the shoulder looks wrong
      // With the palm hold the elbow changes sides only where both sides meet, the arm nearly straight: elsewhere it
      // would jump. A hand painted with its weapon can aim the weapon only with the forearm, so it may change sides.
      (prev ? (0.5 * Math.hypot(wx - prev.x, wy - prev.y)) / L + (sgn === prev.sgn ? 0 : wb ? 6 * Math.min(1, bend / (20 * DEG)) : 0.4) : 0);
    return { score, r1: r1 / DEG, r2: norm180((phi - r1) / DEG), got, wx, wy };
  };
  let best: (ReturnType<typeof evaluate> & { qx: number; qy: number; sgn: number }) | null = null;
  const tryAt = (qx: number, qy: number, sgn: number): void => {
    const r = evaluate(qx, qy, sgn);
    if (!best || r.score < best.score) best = { ...r, qx, qy, sgn };
  };
  for (let gx = -4; gx <= 4; gx++) for (let gy = -4; gy <= 4; gy++) for (const sgn of [1, -1]) tryAt(lx + gx * 0.12 * L, ly + gy * 0.12 * L, sgn);
  if (prev) for (const sgn of [1, -1]) tryAt(prev.x, prev.y, sgn);
  // refine around the best so it is not held to the grid
  for (let step = 0.06 * L; step > 0.004 * L; step /= 2) {
    const b0: { qx: number; qy: number; sgn: number } = best!;
    for (let ix = -1; ix <= 1; ix++) for (let iy = -1; iy <= 1; iy++) if (ix || iy) tryAt(b0.qx + ix * step, b0.qy + iy * step, b0.sgn);
  }
  let found = best as (ReturnType<typeof evaluate> & { sgn: number }) | null;
  if (!found) return;
  // How far the wrist sits off the track (to keep the fist off the head, or short of a target out of reach) may change
  // only so fast: where the best arm would jump to another place, it gets there over a few frames instead.
  if (prev && e.time > prev.t) {
    const step = ARM_SETTLE * L * (e.time - prev.t);
    const ddx = found.wx - lx - prev.dx;
    const ddy = found.wy - ly - prev.dy;
    const dd = Math.hypot(ddx, ddy);
    if (dd > step) {
      const k = step / dd;
      found = { ...evaluate(lx + prev.dx + ddx * k, ly + prev.dy + ddy * k, found.sgn), sgn: found.sgn };
    }
  }
  e.armIK = { t: e.time, x: found.wx, y: found.wy, dx: found.wx - lx, dy: found.wy - ly, sgn: found.sgn };
  // how much of the arm the track places: the crossfade into it, or the upper layer's weight
  const w = alpha;
  a1.rotation = lerpAngle(a1.rotation, found.r1, w);
  a2.rotation = lerpAngle(a2.rotation, found.r2, w);
  h.rotation = lerpAngle(h.rotation, hRest + found.got, w);
  for (const b of [a1, a2, h]) {
    b.scaleX = 1;
    b.scaleY = 1;
  }
  if (wb) {
    // the weapon points at the track's angle in the world, whatever stretch the chest has
    for (const b of [a1, a2, h]) b.update(sk);
    wb.rotation = lerpAngle(wb.rotation, wb.localTurnFor(B - wIn), w);
  }
}
