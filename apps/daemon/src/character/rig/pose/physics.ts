/**
 * Overlap physics, after Spine 4.2's physics constraint: each soft bone lags behind where its parent carries it and is
 * pulled back by a spring. Fixed steps of 1/60 s (leftover time carries to the next frame); `damping` is the share of
 * velocity kept per 1/60 s; `inertia` is how much of the bone's movement turns into lag; `strength` pulls back, `mass`
 * resists; `limit` caps how fast movement feeds in (drawing pixels a second). Rotation lags so the bone's tip stays
 * where it was; translation lags the bone's origin itself (Spine's head-base and body-top trick).
 *
 * Movement of the whole character in the world (walking, a dash, a knockback) feeds in through `translate`, like
 * Spine's `physicsTranslate`, so hair and skirts swing when the character travels, not only when a key moves a bone.
 */

import type { CharacterData } from './build.js';
import { DEG, clamp } from './math.js';
import type { Bone, Skeleton } from './skeleton.js';

/** Fixed physics step, seconds. */
export const PHYSICS_STEP = 1 / 60;

export interface PhysicsSpec {
  /** Bone index. */
  bone: number;
  /** Share of the rotation offset applied (0: none). */
  rotate: number;
  /** Share of the translation offset applied (0: none). */
  translate: number;
  inertia: number;
  strength: number;
  damping: number;
  mass: number;
  /** Drawing pixels a second of movement that may feed in. */
  limit: number;
  /** Lever length for rotation, drawing pixels (the bone's own length, or a share of the height for a point bone). */
  len: number;
  /** The most the bone may turn away from where it is carried, degrees, and be moved off it, drawing pixels. */
  maxTurn: number;
  maxShift: number;
  /** A part of the weapon arm: eased out while a motion places that arm (the weapon track or cast keys). */
  weaponArm?: boolean;
}

/** One soft bone's state: offsets, velocities, and where its origin and tip were after the last step. */
interface Body {
  spec: PhysicsSpec;
  /** Rotation offset, radians, and its velocity. */
  r: number;
  vr: number;
  /** Translation offset, world pixels, and its velocity. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Origin as carried (before this bone's own offset) last step, for translation inertia. */
  ux: number;
  uy: number;
  /** Origin as drawn last step, and the vector to its tip, for rotation inertia. */
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  fresh: boolean;
}

type Tuning = Omit<PhysicsSpec, 'bone' | 'len' | 'limit'>;

/**
 * Spring groups of the rig and how they move (Spine's example values: inertia 0.5, strength 100, damping 0.85). Left
 * and right sides differ a little (see `physicsSpecs`) so they never swing as one.
 */
const GROUPS: Record<string, Tuning> = {
  hair: { rotate: 0.55, translate: 0, inertia: 0.45, strength: 100, damping: 0.85, mass: 1, maxTurn: 30, maxShift: 0 },
  braid: { rotate: 0.7, translate: 0, inertia: 0.5, strength: 90, damping: 0.85, mass: 1, maxTurn: 34, maxShift: 0 },
  back: { rotate: 0.6, translate: 0, inertia: 0.5, strength: 100, damping: 0.85, mass: 1, maxTurn: 30, maxShift: 0 },
  cape: { rotate: 0.7, translate: 0, inertia: 0.5, strength: 90, damping: 0.85, mass: 1, maxTurn: 34, maxShift: 0 },
  // a skirt is a panel of cloth on the hips: celestial-circus' skirt, stiffer, heavier, damped more, and turned less
  skirt: { rotate: 0.5, translate: 0, inertia: 0.3, strength: 120, damping: 0.88, mass: 2, maxTurn: 20, maxShift: 0 },
};

/**
 * Light physics on the body itself (Spine's body-top and head-base trick, and soft elbows and gloves): the upper body
 * and the head trail the hips by a few pixels, elbows and hands trail the arm by a few degrees. Short levers and the
 * walk's arm swing would make these ring, so they keep little of the movement and lose their speed fast.
 */
const BODY: Record<string, Tuning> = {
  chest: { rotate: 0, translate: 0.3, inertia: 0.12, strength: 100, damping: 0.85, mass: 1, maxTurn: 0, maxShift: 0.015 },
  head: { rotate: 0, translate: 0.35, inertia: 0.22, strength: 120, damping: 0.8, mass: 1, maxTurn: 0, maxShift: 0.022 },
  armF2: { rotate: 0.5, translate: 0, inertia: 0.15, strength: 120, damping: 0.75, mass: 1, maxTurn: 14, maxShift: 0 },
  handF: { rotate: 0.5, translate: 0, inertia: 0.1, strength: 150, damping: 0.7, mass: 1, maxTurn: 12, maxShift: 0 },
  armN2: { rotate: 0.45, translate: 0, inertia: 0.15, strength: 115, damping: 0.75, mass: 1, maxTurn: 12, maxShift: 0, weaponArm: true },
};

/** Which spring group a chain name belongs to (braidL, braidR and braid are all braids). */
function groupOf(name: string): string {
  for (const g of Object.keys(GROUPS)) if (name.startsWith(g)) return g;
  return 'hair';
}

/** A small, fixed difference per side: far or right parts are a little softer and slower to settle. */
function sideOf(name: string): number {
  return /(?:R|F)\d*$/u.test(name) ? 1 : /(?:L|N)\d*$/u.test(name) ? -1 : 0;
}

/** The soft bones of a character, parents before children. */
export function physicsSpecs(data: CharacterData): PhysicsSpec[] {
  const H = data.height;
  const out: PhysicsSpec[] = [];
  const named = (bone: number, base: Tuning, k: number, limit: number): PhysicsSpec => {
    const b = data.bones[bone]!;
    const side = sideOf(b.name);
    return {
      ...base,
      bone,
      strength: base.strength * (1 - 0.07 * side) * (1 - 0.05 * k),
      damping: clamp(base.damping + 0.015 * side, 0, 0.99),
      inertia: base.inertia * (1 + 0.06 * side),
      limit,
      len: Math.max(b.len, 0.06 * H),
      maxShift: base.maxShift * H,
    };
  };
  for (const c of data.chains) {
    const g = GROUPS[groupOf(c.group)]!;
    c.idx.forEach((bi, k) => out.push(named(bi, g, k, 2.2 * H)));
  }
  for (const [name, spec] of Object.entries(BODY)) {
    const bi = data.boneIndex[name];
    if (bi !== undefined) out.push(named(bi, spec, 0, 1.2 * H));
  }
  return out.sort((a, b) => a.bone - b.bone);
}

export class Physics {
  readonly bodies: Body[];
  private readonly byBone: Map<number, Body>;
  /** Time not yet stepped, seconds (less than one step). */
  private remaining = 0;

  constructor(specs: readonly PhysicsSpec[]) {
    this.bodies = specs.map((spec) => ({ spec, r: 0, vr: 0, x: 0, y: 0, vx: 0, vy: 0, ux: 0, uy: 0, cx: 0, cy: 0, tx: 0, ty: 0, fresh: true }));
    this.byBone = new Map(this.bodies.map((b) => [b.spec.bone, b]));
  }

  /** Forget all motion: the next frame starts at rest wherever the bones are. */
  reset(): void {
    this.remaining = 0;
    for (const b of this.bodies) {
      b.r = b.vr = b.x = b.y = b.vx = b.vy = 0;
      b.fresh = true;
    }
  }

  /** The whole character moved by (dx, dy) in its own space: every soft bone lags behind it (Spine's physicsTranslate). */
  translate(dx: number, dy: number): void {
    for (const b of this.bodies) {
      b.ux -= dx;
      b.uy -= dy;
      b.cx -= dx;
      b.cy -= dy;
    }
  }

  /** Largest offsets now, for checks: rotation (degrees) and translation (pixels). */
  extent(): { turn: number; shift: number; speed: number } {
    let turn = 0;
    let shift = 0;
    let speed = 0;
    for (const b of this.bodies) {
      turn = Math.max(turn, Math.abs(b.r) / DEG);
      shift = Math.max(shift, Math.hypot(b.x, b.y));
      speed = Math.max(speed, Math.abs(b.vr) / DEG, Math.hypot(b.vx, b.vy));
    }
    return { turn, shift, speed };
  }

  /**
   * Step the soft bones by `dt` seconds and fold their offsets into the skeleton's local transforms, parents before
   * children, so each bone lags behind its already lagging parent. `weaponArm` (0..1) is how free the weapon arm is.
   * The skeleton's world transforms are updated on the way.
   */
  apply(sk: Skeleton, dt: number, weaponArm = 1): void {
    this.remaining += Math.max(0, dt);
    let steps = 0;
    while (this.remaining >= PHYSICS_STEP - 1e-9) {
      this.remaining -= PHYSICS_STEP;
      steps++;
    }
    const bones = sk.bones;
    for (let i = 0; i < bones.length; i++) {
      const bone = bones[i]!;
      bone.update(sk);
      const b = this.byBone.get(i);
      if (!b) continue;
      const mix = b.spec.weaponArm ? weaponArm : 1;
      this.stepBody(b, bone, sk, steps, dt);
      if (mix > 0) fold(bone, sk, b, mix);
    }
  }

  private stepBody(b: Body, bone: Bone, sk: Skeleton, steps: number, dt: number): void {
    const s = b.spec;
    const bx = bone.worldX;
    const by = bone.worldY;
    const ca = Math.atan2(bone.c, bone.a);
    const scale = Math.hypot(bone.a, bone.c) || 1;
    if (b.fresh) {
      b.fresh = false;
      b.ux = bx;
      b.uy = by;
      b.cx = bx;
      b.cy = by;
      b.tx = Math.cos(ca) * s.len * scale;
      b.ty = Math.sin(ca) * s.len * scale;
      return;
    }
    if (dt <= 0) return;
    const q = s.limit * dt;
    const t = PHYSICS_STEP;
    const d = Math.pow(s.damping, 60 * t);
    const m = t / s.mass;
    const e = s.strength;
    if (s.translate > 0) {
      b.x += clamp((b.ux - bx) * s.inertia, -q, q);
      b.y += clamp((b.uy - by) * s.inertia, -q, q);
      b.ux = bx;
      b.uy = by;
      for (let k = 0; k < steps; k++) {
        b.vx += -b.x * e * m;
        b.vy += -b.y * e * m;
        b.x += b.vx * t;
        b.y += b.vy * t;
        b.vx *= d;
        b.vy *= d;
      }
      // a safety bound on the state; what is shown eases toward maxShift (see `fold`)
      const n = Math.hypot(b.x, b.y);
      if (n > SAFETY * s.maxShift) {
        b.x *= (SAFETY * s.maxShift) / n;
        b.y *= (SAFETY * s.maxShift) / n;
      }
    }
    if (s.rotate > 0) {
      // where the tip was, seen from where the origin is now: the turn that would keep it there
      const dx = clamp(b.cx - bx, -q, q);
      const dy = clamp(b.cy - by, -q, q);
      let r = Math.atan2(dy + b.ty, dx + b.tx) - ca - b.r * s.rotate;
      r -= Math.ceil(r / (2 * Math.PI) - 0.5) * 2 * Math.PI;
      b.r += r * s.inertia;
      for (let k = 0; k < steps; k++) {
        b.vr -= b.r * e * m;
        b.r += b.vr * t;
        b.vr *= d;
      }
      const lim = SAFETY * s.maxTurn * DEG;
      b.r = clamp(b.r, -lim, lim);
      // the tip as the state has it (as Spine keeps it): the soft limit is only for show
      const a = ca + b.r * s.rotate;
      b.tx = Math.cos(a) * s.len * scale;
      b.ty = Math.sin(a) * s.len * scale;
    }
    b.cx = bx;
    b.cy = by;
    void sk;
  }
}

/** The state may run past the limits by this much; the pose never does. */
const SAFETY = 2.5;

/** A soft limit: about `x` while small, easing toward `m` (never a hard stop). */
const soft = (x: number, m: number): number => (m > 0 ? m * Math.tanh(x / m) : 0);

/** The rotation offset shown, radians: eased toward the bone's limit. */
function turnShown(b: Body): number {
  return soft(b.r, b.spec.maxTurn * DEG);
}

/** Fold a body's offsets into its bone's local transform (rotation in degrees, translation through the parent). */
function fold(bone: Bone, sk: Skeleton, b: Body, mix: number): void {
  const s = b.spec;
  if (s.rotate > 0 && b.r) bone.rotation += (turnShown(b) * s.rotate * mix) / DEG;
  if (s.translate > 0 && (b.x || b.y)) {
    const n = Math.hypot(b.x, b.y);
    const k = n > 0 ? soft(n, s.maxShift) / n : 0;
    const wx = b.x * k * s.translate * mix;
    const wy = b.y * k * s.translate * mix;
    const p = bone.parent;
    if (p) {
      const det = p.a * p.d - p.b * p.c || 1;
      bone.x += (p.d * wx - p.b * wy) / det;
      bone.y += (p.a * wy - p.c * wx) / det;
    } else {
      bone.x += wx;
      bone.y += wy;
    }
  }
  bone.update(sk);
}
