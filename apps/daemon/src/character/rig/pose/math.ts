/**
 * Small maths shared by the pose runtime: angles in degrees, easing curves and keyframe sampling.
 *
 * Ported from the bone-rig prototype (`gear-test.html`); the formulas are kept exactly as there so the
 * port can be compared with it vertex by vertex.
 */

export const DEG = Math.PI / 180;

export const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Blend two angles in degrees the short way round. */
export const lerpAngle = (a: number, b: number, t: number): number => a + (((((b - a) % 360) + 540) % 360) - 180) * t;
/** An angle in degrees brought into [-180, 180). */
export const norm180 = (d: number): number => (((d % 360) + 540) % 360) - 180;
/** Angle in degrees of the line from `a` to `b`, drawing pixels (y down) turned to y up. */
export const angUp = (a: readonly number[], b: readonly number[]): number =>
  Math.atan2(a[1]! - b[1]!, b[0]! - a[0]!) / DEG;

/**
 * Easing to the next key: `ease` (smoothstep), `in` (cubic), `out` (cubic), anything else linear. Two more start and
 * end at rest, so a key reached with one never jolts: `strike` speeds up late and stops firmly (into an impact),
 * `snap` leaves fast and settles (a flinch). `kick` leaves at full speed (root motion of a knockback).
 */
export type Curve = 'ease' | 'in' | 'out' | 'strike' | 'snap' | 'kick' | 'linear' | undefined;

/** Power of `kick`: 70% of the way in the first sixth of the time (three frames of a 0.3 s knockback). */
export const KICK_POWER = Math.log(0.3) / Math.log(5 / 6);

/** Starts and ends at rest; fastest past the middle (at 0.58), then a firm stop (twice the slowing of its start). */
const strike = (x: number): number => x * x * (2 - x * x);

export function curve(c: Curve | string | undefined, x: number): number {
  switch (c) {
    case 'ease':
      return x * x * (3 - 2 * x);
    case 'in':
      return x * x * x;
    case 'out':
      return 1 - (1 - x) ** 3;
    case 'strike':
      return strike(x);
    case 'snap':
      return 1 - strike(1 - x);
    case 'kick':
      // at full speed from the start, slowing to rest: a knockback
      return 1 - (1 - x) ** KICK_POWER;
    default:
      return x;
  }
}

/** One key of a timeline: time, two values (angle, or x and y, or scale x and y) and the easing to the next key. */
export interface Key {
  t: number;
  a: number;
  b: number;
  c?: Curve | string | undefined;
}

/** Index of the last key at or before `t` (the first key when `t` is before it). */
export function findKey(keys: readonly Key[], t: number): number {
  let lo = 0;
  let hi = keys.length - 1;
  if (t >= keys[hi]!.t) return hi;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (keys[m]!.t <= t) lo = m;
    else hi = m - 1;
  }
  return lo;
}

/** Sampled values of a timeline; reused to avoid allocation per bone per frame. */
export interface Sampled {
  a: number;
  b: number;
}

export function sampleKeys(keys: readonly Key[], t: number, out: Sampled): Sampled {
  const i = findKey(keys, t);
  const k0 = keys[i]!;
  if (i >= keys.length - 1 || t < k0.t) {
    out.a = k0.a;
    out.b = k0.b;
    return out;
  }
  const k1 = keys[i + 1]!;
  const x = curve(k0.c, (t - k0.t) / (k1.t - k0.t));
  out.a = k0.a + (k1.a - k0.a) * x;
  out.b = k0.b + (k1.b - k0.b) * x;
  return out;
}
