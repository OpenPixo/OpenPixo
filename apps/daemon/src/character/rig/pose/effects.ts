/**
 * Hit feel drawn by the player, no new pictures: the hit-stop both fighters freeze for, the victim's shake and white
 * flash, a weapon trail (swoosh) along the weapon tip's recent path, and fading afterimages of a dash. Everything here
 * is data in the character's own space (y up, drawing pixels); any player can draw it.
 */

import type { MeshPose } from './character.js';
import { clamp } from './math.js';

/** One frame at 60 fps, seconds. */
export const FRAME = 1 / 60;

/** An impact: how long attacker and victim freeze, and how hard it was (1 is an ordinary hit). */
export interface HitInfo {
  /** The event that landed it (`hit` for a slash, `cast` for a bolt). */
  event: string;
  strength: number;
  /** Hit-stop, seconds: both fighters freeze this long. */
  hitStop: number;
  /** How far the victim is knocked back, as a share of the victim's height. */
  knockback: number;
}

/** Hit-stop for a hit of this strength: 0.05 s for a light hit, growing with strength, never over 0.1 s. */
export function hitStopFor(strength: number): number {
  return clamp(0.045 + 0.03 * strength, 0.05, 0.1);
}

/** Knockback (share of the victim's height) for a hit of this strength. */
export function knockbackFor(strength: number): number {
  return clamp(0.1 * strength, 0.04, 0.2);
}

export function hitInfo(event: string, strength = 1): HitInfo {
  return { event, strength, hitStop: hitStopFor(strength), knockback: knockbackFor(strength) };
}

/** The victim's shake: a left-right offset that starts at `amp` drawing pixels and halves every frame. */
export class Shake {
  private amp = 0;
  private sign = 1;
  private left = 0;

  start(amp: number): void {
    this.amp = amp;
    this.sign = 1;
    this.left = 0;
  }

  /** Advance by `dt` seconds of real time (the shake runs through the hit-stop). */
  step(dt: number): void {
    if (!this.amp) return;
    this.left += dt;
    while (this.left >= FRAME - 1e-9) {
      this.left -= FRAME;
      this.amp *= 0.5;
      this.sign = -this.sign;
      if (this.amp < 0.25) this.amp = 0;
    }
  }

  offset(): [number, number] {
    return [this.amp * this.sign, 0];
  }
}

/** Seconds the flash holds full, and then fades over. */
export const FLASH_HOLD = 2.5 * FRAME;
export const FLASH_FADE = 3.5 * FRAME;

/** The victim's white flash: `peak` for FLASH_HOLD, then fading to nothing over FLASH_FADE (real time). */
export class Flash {
  private t = Infinity;
  private peak = 0;

  start(peak = 0.9): void {
    this.t = 0;
    this.peak = peak;
  }

  step(dt: number): void {
    this.t += dt;
  }

  amount(): number {
    if (this.t <= FLASH_HOLD) return this.peak;
    const u = (this.t - FLASH_HOLD) / FLASH_FADE;
    if (u >= 1) return 0;
    return this.peak * (1 - u * u * (3 - 2 * u));
  }
}

/**
 * A swoosh: a ribbon along the weapon tip's recent path, its outer edge on the tip's path and its inner edge part way
 * down the blade. Vertices go outer, inner, outer, inner... from the oldest to the newest (and a little ahead of the
 * weapon), each with an alpha; `along` runs 0 (tail) to 1 (front) for a gradient.
 */
export interface TrailMesh {
  vertices: Float32Array;
  alpha: Float32Array;
  along: Float32Array;
  triangles: Uint16Array;
}

interface TrailSample {
  /** Seconds of the trail's own clock (it stops in a hit-stop). */
  t: number;
  tip: [number, number];
  inner: [number, number];
}

/** Seconds of path the trail spans (four frames). */
export const TRAIL_SPAN = 4 * FRAME;
/** Seconds the trail fades over once the strike is done. */
export const TRAIL_FADE = 4 * FRAME;
/** How far ahead of the weapon the swoosh runs, as a share of its arc. */
const TRAIL_AHEAD = 0.06;
const TRAIL_POINTS = 14;

export class Trail {
  private samples: TrailSample[] = [];
  private clock = 0;
  /** 1 while the strike is on, fading to 0 after it. */
  private level = 0;
  private fading = false;

  clear(): void {
    this.samples = [];
    this.level = 0;
    this.fading = false;
  }

  /**
   * Advance the trail's clock (`dt` seconds, 0 in a hit-stop) and record the weapon this step. `on` says the strike
   * is under way; once it ends the trail fades over TRAIL_FADE.
   */
  record(dt: number, on: boolean, tip: [number, number], inner: [number, number]): void {
    this.clock += dt;
    if (on) {
      this.level = 1;
      this.fading = false;
    } else if (this.level > 0) {
      this.fading = true;
      this.level = Math.max(0, this.level - dt / TRAIL_FADE);
    }
    if (!on && this.level <= 0) {
      this.samples = [];
      return;
    }
    if (dt > 0 || !this.samples.length) {
      if (!this.fading) this.samples.push({ t: this.clock, tip: [...tip], inner: [...inner] });
      while (this.samples.length > 2 && this.samples[1]!.t < this.clock - TRAIL_SPAN - (this.fading ? TRAIL_FADE : 0)) this.samples.shift();
    }
  }

  /** The swoosh around pivot (the shoulder), or null when there is none to draw. */
  mesh(pivot: [number, number]): TrailMesh | null {
    const s = this.samples;
    if (this.level <= 0 || s.length < 2) return null;
    // polar about the shoulder, so the ribbon follows the arc between the 60 fps samples instead of cutting corners
    const pol = s.map((p) => {
      const a = Math.atan2(p.tip[1] - pivot[1], p.tip[0] - pivot[0]);
      return { a, r: Math.hypot(p.tip[0] - pivot[0], p.tip[1] - pivot[1]), ri: Math.hypot(p.inner[0] - pivot[0], p.inner[1] - pivot[1]), ai: Math.atan2(p.inner[1] - pivot[1], p.inner[0] - pivot[0]) - a };
    });
    for (let i = 1; i < pol.length; i++) {
      let d = pol[i]!.a - pol[i - 1]!.a;
      d -= Math.round(d / (2 * Math.PI)) * 2 * Math.PI;
      pol[i]!.a = pol[i - 1]!.a + d;
    }
    const a0 = pol[0]!.a;
    const a1 = pol[pol.length - 1]!.a;
    const arc = a1 - a0;
    if (Math.abs(arc) < 0.05) return null;
    const ahead = this.fading ? 0 : TRAIL_AHEAD * arc;
    const at = (a: number): { r: number; ri: number; ai: number } => {
      // piecewise-linear in angle along the samples (clamped at the ends)
      const sgn = Math.sign(arc);
      if ((a - a0) * sgn <= 0) return pol[0]!;
      for (let i = 1; i < pol.length; i++) {
        const p = pol[i - 1]!;
        const q = pol[i]!;
        if ((a - q.a) * sgn <= 0) {
          const u = q.a === p.a ? 1 : (a - p.a) / (q.a - p.a);
          return { r: p.r + (q.r - p.r) * u, ri: p.ri + (q.ri - p.ri) * u, ai: p.ai + (q.ai - p.ai) * u };
        }
      }
      return pol[pol.length - 1]!;
    };
    const n = TRAIL_POINTS;
    const vertices = new Float32Array(n * 4);
    const alpha = new Float32Array(n * 2);
    const along = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      const a = a0 + (arc + ahead) * u;
      const p = at(a);
      // narrow at the tail, full width at the weapon, thinning again over the part ahead of it (0..1 along that part)
      const past = Math.abs((arc + ahead) * u) - Math.abs(arc);
      const front = past > 0 && ahead ? Math.min(1, past / Math.abs(ahead)) : 0;
      const width = (0.12 + 0.88 * Math.pow(Math.min(1, u * (1 + TRAIL_AHEAD)), 1.5)) * (1 - 0.6 * front);
      const ri = p.r - (p.r - p.ri) * width;
      vertices[i * 4] = pivot[0] + Math.cos(a) * p.r;
      vertices[i * 4 + 1] = pivot[1] + Math.sin(a) * p.r;
      vertices[i * 4 + 2] = pivot[0] + Math.cos(a + p.ai * width) * ri;
      vertices[i * 4 + 3] = pivot[1] + Math.sin(a + p.ai * width) * ri;
      const fade = Math.pow(u, 1.1) * (1 - 0.7 * front) * this.level;
      alpha[i * 2] = fade;
      alpha[i * 2 + 1] = 0;
      along[i * 2] = u;
      along[i * 2 + 1] = u;
    }
    const triangles = new Uint16Array((n - 1) * 6);
    for (let i = 0; i < n - 1; i++) {
      const k = i * 2;
      triangles.set([k, k + 1, k + 2, k + 1, k + 3, k + 2], i * 6);
    }
    return { vertices, alpha, along, triangles };
  }
}

/** A fading copy of the character as it was a moment ago (dash afterimages). */
export interface Ghost {
  meshes: MeshPose[];
  /** Where the character was then, relative to where it is now (character space): draw the copy moved by this. */
  offset: [number, number];
  alpha: number;
}

/** Seconds between afterimages, how long one lasts, and how many there are at most. */
export const GHOST_EVERY = 0.05;
export const GHOST_LIFE = 0.22;
export const GHOST_MAX = 4;

export class Ghosts {
  private list: { meshes: MeshPose[]; root: [number, number]; age: number }[] = [];
  private since = Infinity;

  clear(): void {
    this.list = [];
    this.since = Infinity;
  }

  /** Age the copies by `dt`; while `on`, take a new one every GHOST_EVERY seconds from `take` (only if it moved). */
  step(dt: number, on: boolean, root: [number, number], minMove: number, take: () => MeshPose[]): void {
    for (const g of this.list) g.age += dt;
    this.list = this.list.filter((g) => g.age < GHOST_LIFE);
    this.since += dt;
    if (!on || this.since < GHOST_EVERY) return;
    const last = this.list[this.list.length - 1];
    if (last && Math.hypot(root[0] - last.root[0], root[1] - last.root[1]) < minMove) return;
    this.since = 0;
    this.list.push({ meshes: take(), root: [...root], age: 0 });
    if (this.list.length > GHOST_MAX) this.list.shift();
  }

  frame(root: [number, number]): Ghost[] {
    return this.list.map((g) => ({ meshes: g.meshes, offset: [g.root[0] - root[0], g.root[1] - root[1]], alpha: 0.5 * (1 - g.age / GHOST_LIFE) }));
  }
}
