/**
 * Bones driven from the pose rather than keyed: the knee and elbow helpers (a corrective that keeps a bent limb's
 * volume) and the face (features that slide inside the big head as it moves, so it turns like a solid).
 *
 * Both are leaves of the skeleton, so they are posed after the rest of it: call `RigHelpers.step` once a frame, after
 * the skeleton's world transform is up to date (the end of the pose step). It updates only the helper and face bones.
 */

import type { RigData } from '../types.js';
import { JOINT_INNER_MAX, JOINT_MITER, JOINT_STRETCH_MAX, JOINT_STRETCH_MIN, type CharacterData } from './build.js';
import { DEG, clamp, norm180 } from './math.js';
import type { Skeleton } from './skeleton.js';

/**
 * Pose the knee and elbow helpers from the joints' bends: each turns half as far as its joint (further on a stubby limb
 * whose bend reaches further up it than down: `JointHelper.share`) and stretches across the limb by the miter of the
 * bend (relative to the bend it was drawn with), so the joint's vertices neither pinch inside nor flatten outside.
 * Reads the lower bones' local turns, so it holds for a mirrored skeleton too.
 */
export function poseJointHelpers(sk: Skeleton, data: CharacterData): void {
  for (const h of data.helpers) {
    const bend = norm180(sk.bones[h.lower]!.rotation);
    const hb = sk.bones[h.bone]!;
    hb.rotation = bend * h.share;
    hb.scaleX = 1;
    // the inside of the bend goes to where the two sides of the limb meet (the inner corner of a bent tube), so its
    // outline never crosses itself; the outside reaches part way to the outer corner, so it stays round. A stretch of
    // s across the limb about a point moved toward the inside does both.
    const miter = Math.cos((h.rest / 2) * DEG) / Math.max(1e-3, Math.cos((bend / 2) * DEG));
    // a limb wider than it is long (a stubby leg in baggy trousers) is a ball more than a tube: less of it
    const inner = 1 + h.strength * (clamp(miter, JOINT_STRETCH_MIN, JOINT_INNER_MAX) - 1);
    const outer = 1 + h.strength * (clamp(1 + JOINT_MITER * (miter - 1), JOINT_STRETCH_MIN, JOINT_STRETCH_MAX) - 1);
    const s = (inner + outer) / 2;
    hb.scaleY = s;
    // the inside of the bend is on the helper's +y side when the lower bone turned counter-clockwise from its setup
    const off = Math.sign(norm180(bend - h.rest)) * ((inner - outer) / 2) * h.thick;
    const r = hb.rotation * DEG;
    hb.x = h.x - off * Math.sin(r);
    hb.y = h.y + off * Math.cos(r);
    hb.update(sk);
  }
}

/** The face slides at most this share of the head picture's width from where the motion puts it. */
export const FACE_SLIDE_MAX = 0.04;
/** How the face trails the head: spring frequency (Hz), damping ratio and how much of the trail shows. */
export const FACE_SPRING_HZ = 2.6;
export const FACE_DAMPING = 0.45;
export const FACE_INERTIA = 0.5;

/**
 * Translate key values for the face bone (offsets from its setup place, in the head's local space) that slide the
 * features `forward` (toward the foe) and `up` by those shares of the head picture's width. For motions keying the face:
 * a turn, a dash or a hit slides it 0.03 to 0.06. Pure, from the rig data alone, so motions can be built from it.
 */
export function faceSlide(R: RigData, forward: number, up: number): [number, number] {
  const neck = R.joints.neck;
  const top = R.joints.headTop;
  const head = R.parts.find((p) => p.name === 'head');
  if (!neck || !top || !head) return [0, 0];
  // the head bone's setup turn (y up), and the world offset turned into its local space
  const a = Math.atan2(neck[1] - top[1], top[0] - neck[0]);
  const x = forward * head.box[2];
  const y = up * head.box[2];
  return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
}

export interface HelperStepOptions {
  /** Ground motion of the whole character (drawing pixels a second, x toward the facing side, y up). */
  rootVelocity?: [number, number];
}

/** Per playing character: the joint helpers and the face's trail (a spring on where the head carries the face). */
export class RigHelpers {
  readonly data: CharacterData;
  /** Where the face's trailing point is, and its speed, in the skeleton's world space; null until the first step. */
  private p: [number, number] | null = null;
  private v: [number, number] = [0, 0];
  /** The face's current slide from where the motion put it, as shares of the head width (x toward the foe, y up). */
  slide: [number, number] = [0, 0];

  constructor(data: CharacterData) {
    this.data = data;
  }

  /**
   * The whole character moved by (dx, dy) in its own space this frame (walking, a dash, a knockback): the face trails it
   * as it trails the head (like `Physics.translate`). Use this or `rootVelocity`, not both.
   */
  translate(dx: number, dy: number): void {
    if (!this.p) return;
    this.p[0] -= dx;
    this.p[1] -= dy;
  }

  /** Forget the face's trail (a character placed anew). */
  reset(): void {
    this.p = null;
    this.v = [0, 0];
    this.slide = [0, 0];
  }

  /**
   * Pose the helpers for this frame: the joints from their bends; the face trailing where the head carries it (its
   * keyed place, if a motion keys it), by the spring stepped over `dt`. With dt 0 the face keeps its last trail.
   */
  step(sk: Skeleton, dt: number, o: HelperStepOptions = {}): void {
    poseJointHelpers(sk, this.data);
    const f = this.data.face;
    if (!f) return;
    const fb = sk.bones[f.bone]!;
    const hb = sk.bones[f.head]!;
    fb.update(sk);
    const A: [number, number] = [fb.worldX, fb.worldY];
    if (!this.p) this.p = [A[0], A[1]];
    const p = this.p;
    const v = this.v;
    const rv = o.rootVelocity;
    if (dt > 0) {
      if (rv) {
        // the character moved under the trailing point
        p[0] -= rv[0] * sk.scaleX * sk.scale * dt;
        p[1] -= rv[1] * sk.scale * dt;
      }
      const w = 2 * Math.PI * FACE_SPRING_HZ;
      const n = Math.max(1, Math.ceil(dt * 240));
      const h = dt / n;
      for (let k = 0; k < n; k++) {
        v[0] += (w * w * (A[0] - p[0]) - 2 * FACE_DAMPING * w * v[0]) * h;
        v[1] += (w * w * (A[1] - p[1]) - 2 * FACE_DAMPING * w * v[1]) * h;
        p[0] += v[0] * h;
        p[1] += v[1] * h;
      }
    }
    // the trail, limited, as a slide inside the head
    const max = (FACE_SLIDE_MAX * f.width * Math.abs(sk.scale)) / FACE_INERTIA;
    let lx = p[0] - A[0];
    let ly = p[1] - A[1];
    const len = Math.hypot(lx, ly);
    if (len > max) {
      p[0] = A[0] + (lx * max) / len;
      p[1] = A[1] + (ly * max) / len;
      lx = (lx * max) / len;
      ly = (ly * max) / len;
    }
    lx *= FACE_INERTIA;
    ly *= FACE_INERTIA;
    // into the head's local space (the face bone's parent)
    const det = hb.a * hb.d - hb.b * hb.c;
    fb.x += (hb.d * lx - hb.b * ly) / det;
    fb.y += (hb.a * ly - hb.c * lx) / det;
    fb.update(sk);
    const sw = f.width * Math.abs(sk.scale) || 1;
    this.slide = [(lx * Math.sign(sk.scaleX || 1)) / sw, ly / sw];
  }
}
