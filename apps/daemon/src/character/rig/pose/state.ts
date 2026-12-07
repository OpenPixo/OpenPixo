/**
 * Playing motions on a skeleton: one current motion, optionally crossfading from the previous one, with events
 * reported as the time crosses them. Ported from the prototype's `applyAnim` and `AnimationState`, with:
 * - a mix table: how long a crossfade lasts depends on the pair (into an attack or hurt almost at once, within walking
 *   a little longer, back to standby longest), and crossfades ease in and out instead of blending linearly;
 * - an upper-body layer: a second motion (an attack) played over the current one (a walk) on the bones above the waist
 *   only, blended in at the waist, so the legs keep walking;
 * - a hit-stop: time can stand still while crossfades still finish (a victim reaches its hurt pose inside the freeze).
 */

import type { AnimEvent, Animation, Window } from './animations.js';
import { clamp, lerp, lerpAngle, sampleKeys, type Sampled } from './math.js';
import type { Skeleton, SkeletonData } from './skeleton.js';

export interface TrackEntry {
  anim: Animation;
  name: string;
  /** Seconds of the motion played (already multiplied by its time scale). */
  time: number;
  loop: boolean;
  timeScale: number;
  /** The motion being faded out, while the crossfade lasts. */
  from: TrackEntry | null;
  mixTime: number;
  mixDuration: number;
  /** The weapon arm's last solution (wrist in chest space, elbow side), so the next frame's arm stays near it. */
  armIK?: { t: number; x: number; y: number; dx: number; dy: number; sgn: number };
  /** Upper layer only: fading out once it has played, seconds into the fade and its length. */
  fadeOut?: { time: number; duration: number };
}

export interface SetOptions {
  /** Loop the motion (default true). */
  loop?: boolean;
  /** Crossfade seconds from the current motion (default: the mix table, see `mixFor`). */
  mix?: number;
  /** Start again even when this motion is already playing. */
  restart?: boolean;
}

/** Motions that cross the ground. */
const LOCOMOTION = new Set(['standby', 'move', 'dash', 'hop']);

/**
 * Crossfade seconds from one motion to another: into an attack or a hurt 0.05 (the anticipation, or the flinch,
 * does the blending); within walking 0.15; from anything else back to standby 0.22; otherwise 0.18.
 */
export function mixFor(from: string | null | undefined, to: string): number {
  if (!from) return 0;
  if (to === 'attack' || to === 'hurt') return 0.05;
  if (to === 'standby' && !LOCOMOTION.has(from)) return 0.22;
  if (LOCOMOTION.has(from) && LOCOMOTION.has(to)) return 0.15;
  return 0.18;
}

/** Eased share 0..1 (smoothstep): crossfades start and end gently. */
export const easeMix = (u: number): number => {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
};

/** How far the crossfade into this entry has gone, eased (1 when nothing is fading out). */
export function mixAlpha(e: TrackEntry): number {
  return e.from && e.mixDuration > 0 ? easeMix(e.mixTime / e.mixDuration) : 1;
}

/**
 * Per bone, how much the upper-body layer drives it: the waist (spine) blends at UPPER_WAIST, the chest and all it
 * carries (arms, head, hair, the weapon) fully, the hips, legs and their targets not at all.
 */
export const UPPER_WAIST = 0.55;

const UPPER_MASKS = new WeakMap<SkeletonData, Float32Array>();

export function upperMask(data: SkeletonData): Float32Array {
  let m = UPPER_MASKS.get(data);
  if (m) return m;
  m = new Float32Array(data.bones.length);
  data.bones.forEach((b, i) => {
    if (b.name === 'spine') m![i] = UPPER_WAIST;
    else if (b.name === 'chest') m![i] = 1;
    else if (b.parent >= 0 && m![b.parent]! >= 1) m![i] = 1;
  });
  UPPER_MASKS.set(data, m);
  return m;
}

const SAMPLED: Sampled = { a: 0, b: 0 };

/**
 * Pose the skeleton's local transforms from a motion at its time, blended over what is there by `alpha` (times
 * `mask[bone]` when given).
 */
export function applyAnim(sk: Skeleton, e: TrackEntry, alpha: number, mask?: Float32Array): void {
  const an = e.anim;
  const d = an.duration;
  const t = e.loop ? e.time % d : Math.min(e.time, d);
  for (const tl of an.timelines) {
    const w = mask ? alpha * mask[tl.index]! : alpha;
    if (w <= 0) continue;
    const b = sk.bones[tl.index]!;
    sampleKeys(tl.keys, t, SAMPLED);
    if (tl.type === 'rotate') b.rotation = lerpAngle(b.rotation, b.data.rotation + SAMPLED.a, w);
    else if (tl.type === 'translate') {
      b.x = lerp(b.x, b.data.x + SAMPLED.a, w);
      b.y = lerp(b.y, b.data.y + SAMPLED.b, w);
    } else {
      b.scaleX = lerp(b.scaleX, SAMPLED.a, w);
      b.scaleY = lerp(b.scaleY, SAMPLED.b, w);
    }
  }
}

function newEntry(anim: Animation, name: string, o: SetOptions, from: TrackEntry | null, mixDuration: number): TrackEntry {
  return { anim, name, time: 0, loop: o.loop !== false, timeScale: anim.timeScale || 1, from, mixTime: 0, mixDuration };
}

export class AnimationState {
  readonly animations: Record<string, Animation>;
  cur: TrackEntry | null = null;
  /** The upper-body layer (see `setUpper`). */
  upper: TrackEntry | null = null;
  listener: (ev: AnimEvent, e: TrackEntry) => void;

  constructor(animations: Record<string, Animation>, listener: (ev: AnimEvent, e: TrackEntry) => void = () => {}) {
    this.animations = animations;
    this.listener = listener;
  }

  private anim(name: string): Animation {
    const anim = this.animations[name];
    if (!anim) throw new Error(`no motion "${name}"`);
    return anim;
  }

  set(name: string, o: SetOptions = {}): TrackEntry {
    const anim = this.anim(name);
    const cur = this.cur;
    if (cur && cur.anim === anim && !o.restart) return cur;
    const e = newEntry(anim, name, o, cur, cur ? (o.mix ?? mixFor(cur.name, name)) : 0);
    if (cur) cur.from = null;
    this.cur = e;
    return e;
  }

  /**
   * Play a motion on the upper-body layer, over the current motion (an attack while walking): it does not loop unless
   * told to, fades in over the mix table's time from what is below, and fades out by itself once it has played.
   */
  setUpper(name: string, o: SetOptions = {}): TrackEntry {
    const anim = this.anim(name);
    const below = this.upper && !this.upper.fadeOut ? this.upper.name : this.cur?.name;
    // it fades in over what is below by its own weight (see upperWeight), not through rom
    const e = newEntry(anim, name, { loop: false, ...o }, null, Math.max(1e-3, o.mix ?? mixFor(below, name)));
    this.upper = e;
    return e;
  }

  /** Fade the upper layer out over `mix` seconds (default: the mix table back to what is below). */
  clearUpper(mix?: number): void {
    const u = this.upper;
    if (u && !u.fadeOut) u.fadeOut = { time: 0, duration: Math.max(1e-3, mix ?? mixFor(u.name, this.cur?.name ?? 'standby')) };
  }

  /** How strongly the upper layer is on now, 0..1. */
  upperWeight(): number {
    const u = this.upper;
    if (!u) return 0;
    const fin = easeMix(u.mixTime / u.mixDuration);
    return u.fadeOut ? fin * (1 - easeMix(u.fadeOut.time / u.fadeOut.duration)) : fin;
  }

  /** The entry that leads the weapon arm and the draw order: the upper layer while it is mostly on, else the current. */
  lead(): TrackEntry | null {
    return this.upper && this.upperWeight() >= 0.5 ? this.upper : this.cur;
  }

  /**
   * Advance by `dt` seconds. While `frozen` (a hit-stop) motion time stands still and no events fire, but crossfades
   * still go on, so a motion played in the freeze is reached by its end.
   */
  update(dt: number, frozen = false): void {
    const e = this.cur;
    if (e) this.advance(e, dt, frozen);
    const u = this.upper;
    if (u) {
      this.advance(u, dt, frozen);
      if (!frozen && !u.loop && u.time >= u.anim.duration) this.clearUpper();
      if (u.fadeOut) {
        u.fadeOut.time += dt;
        if (u.fadeOut.time >= u.fadeOut.duration) this.upper = null;
      }
    }
  }

  private advance(e: TrackEntry, dt: number, frozen: boolean): void {
    if (!frozen) {
      const a = e.time;
      e.time += dt * e.timeScale;
      const b = e.time;
      const d = e.anim.duration;
      for (const ev of e.anim.events) {
        if (!e.loop) {
          if (ev.t >= a && ev.t < b) this.listener(ev, e);
          continue;
        }
        for (let base = Math.floor(a / d) * d; base < b; base += d) {
          const T = base + ev.t;
          if (T >= a && T < b) this.listener(ev, e);
        }
      }
      if (e.from) e.from.time += dt * e.from.timeScale;
    }
    if (e.from || e.mixTime < e.mixDuration) {
      e.mixTime += dt;
      if (e.mixTime >= e.mixDuration) e.from = null;
    }
  }

  apply(sk: Skeleton): void {
    sk.setToSetupPose();
    const e = this.cur;
    if (e) {
      if (e.from) {
        applyAnim(sk, e.from, 1);
        applyAnim(sk, e, mixAlpha(e));
      } else applyAnim(sk, e, 1);
    }
    const u = this.upper;
    if (u) {
      const w = this.upperWeight();
      if (w > 0) applyAnim(sk, u, w, upperMask(sk.data));
    }
  }

  /** A motion that does not loop has played to its end. */
  done(): boolean {
    const e = this.cur;
    return !!e && !e.loop && e.time >= e.anim.duration;
  }

  /** Whether the leading entry's time is inside the window. */
  within(w: Window | undefined, e: TrackEntry | null = this.lead()): boolean {
    return !!(e && w && e.time >= w[0] && e.time <= w[1]);
  }
}
