/**
 * A posed, playing character: the prototype's fighter without screen placement or battle logic.
 * Each step plays the motion (and an upper-body layer over it), solves the legs, places the weapon arm, steps the
 * overlap physics, hangs a held weapon and updates the world transform in the character's own space (origin on the
 * soles below the root joint, x toward the foe, y up, drawing pixels). Physics runs in fixed 1/60 s steps, so a fixed
 * dt gives reproducible results.
 *
 * Hit feel is data for the player: an attack's frame carries `hit` at its impact; the player freezes both fighters
 * (`landHit`), and the victim (`takeHit`) shakes, flashes white, leans back on its first hurt frame and is knocked
 * back by root motion. Frames also carry a weapon trail around the strike and dash afterimages.
 */

import type { RigData } from '../types.js';
import { SLASH, fistClear, type AnimEvent, type Animation, type TrackKey } from './animations.js';
import { buildCharacterData, type CharacterData } from './build.js';
import { drawList, type Wear } from './draw-order.js';
import { FRAME, Flash, Ghosts, hitInfo, Shake, Trail, knockbackFor, type Ghost, type HitInfo, type TrailMesh } from './effects.js';
import { solveIK, weaponIK } from './ik.js';
import { DEG, lerpAngle, norm180, sampleKeys } from './math.js';
import { RigHelpers } from './helpers.js';
import { Physics, physicsSpecs } from './physics.js';
import { meshWorld, Skeleton, type MeshData } from './skeleton.js';
import { AnimationState, mixAlpha, type SetOptions, type TrackEntry } from './state.js';

/** Build a character's static data (bones, meshes, motions) from its rig data, its weapon fitted to the ground. */
export function createCharacter(rig: RigData): CharacterData {
  const data = buildCharacterData(rig);
  fitFistOffFace(data, rig);
  fitWeaponToGround(data);
  return data;
}

/** Degrees the impact moves down (and the weapon up) per try while the fist still covers the face. */
const FIST_FACE_STEP = 3;

/**
 * Keep the gripping fist off the face through the impact and its follow-through, checked on the posed character (the
 * body's turn into the strike and the head's own keys carry the face toward the fist, which a test on the drawing
 * misses: the brute's fist landed on his chin, 2026-12-07). While the fist comes within the face's half-width plus
 * its own size of the face, the impact keys move the fist down and turn the weapon up by as much, so the weapon's tip
 * strikes about where it did.
 */
function fitFistOffFace(data: CharacterData, R: RigData): void {
  const an = data.animations.attack;
  const track = an?.weaponTrack;
  const face = R.parts.find((p) => p.face)?.face;
  const fb = data.boneIndex.face ?? data.boneIndex.head;
  const hi = data.boneIndex.handN;
  const wr = R.joints.wrN;
  const ha = R.joints.haN;
  if (!an || !track || !face || fb === undefined || hi === undefined || !wr || !ha) return;
  const need = Math.max(...face.radii) + Math.hypot(ha[0] - wr[0], ha[1] - wr[1]);
  const ts = an.timeScale || 1;
  const near = track.keys.filter((k) => k.t >= SLASH.impact - 1e-9 && k.t <= SLASH.impact + 0.08);
  const times = Array.from({ length: 10 }, (_, i) => (SLASH.impact + i * 0.01) / ts);
  for (let n = 0; n < 15; n++) {
    const fr = sampleMotionFrames(data, 'attack', times);
    const d = Math.min(...fr.map((f) => Math.hypot(f.bones[hi]!.worldX - f.bones[fb]!.worldX, f.bones[hi]!.worldY - f.bones[fb]!.worldY)));
    if (d >= need) return;
    for (const k of near) {
      k.a -= FIST_FACE_STEP;
      k.w += FIST_FACE_STEP;
    }
  }
}

/** A held weapon at rest keeps its lowest point this share of the character's height above the ground. */
export const WEAPON_REST_CLEARANCE = 0.02;
/** In an attack the weapon may touch the ground, and dig in at most this share of the height. */
export const WEAPON_ATTACK_DIG = 0.01;
/** A weapon slides through the fist at most this share of its length to clear the ground at rest. */
const MAX_SLIDE = 0.1;

/**
 * While a palm-held weapon hangs (no motion moves it), keep it out of the ground: if its lowest point comes within
 * `soft` of the ground, turn it toward level on the side its low end hangs, just enough that the lowest point eases
 * toward the ground and never reaches it (the same soft curve as the legs' reach, so the turn starts without a jolt).
 */
function groundGuard(sk: Skeleton, data: CharacterData, wi: number): void {
  const g = data.weaponGuard;
  if (!g) return;
  const wb = sk.bones[wi]!;
  const pts = GRIP.get(data) ?? (GRIP.set(data, gripLocal(data)), GRIP.get(data)!);
  wb.update(sk);
  const now = Math.atan2(wb.c, wb.a) / DEG;
  const palm = wb.worldY;
  // the weapon is rigid: its lowest point at world turn `deg` (degrees, y up)
  const low = (deg: number): number => {
    const sn = Math.sin(deg * DEG);
    const cs = Math.cos(deg * DEG);
    let y = Infinity;
    for (const [lx, ly] of pts) y = Math.min(y, lx * sn + ly * cs);
    return palm + y;
  };
  const free = low(now);
  const s = g.soft;
  if (free >= s) return;
  const want = s * Math.exp((free - s) / s);
  let lo = 0;
  let hi = 0;
  for (let a = 2; a <= 120; a += 2) {
    if (low(now + g.side * a) >= want) {
      hi = a;
      break;
    }
    lo = a;
  }
  if (!hi) return;
  for (let k = 0; k < 16; k++) {
    const mid = (lo + hi) / 2;
    if (low(now + g.side * mid) >= want) hi = mid;
    else lo = mid;
  }
  wb.rotation = wb.localTurnFor(now + g.side * hi);
}

/** Whether a motion leaves the palm-held weapon to hang as it rests (it has no weapon track or weapon keys). */
function hangs(data: CharacterData, an: Animation): boolean {
  const wi = data.boneIndex.weapon;
  return !an.weaponTrack && !an.timelines.some((tl) => tl.index === wi);
}

/**
 * How strongly the rest hang holds the weapon this frame: the share of the crossfade played by motions that let it
 * hang, less what an upper-layer motion that moves the weapon takes.
 */
function hangWeight(data: CharacterData, st: AnimationState): number {
  const e = st.cur;
  if (!e) return 0;
  const mix = mixAlpha(e);
  const w = (hangs(data, e.anim) ? mix : 0) + (e.from && hangs(data, e.from.anim) ? 1 - mix : 0);
  return st.upper && !hangs(data, st.upper.anim) ? w * (1 - st.upperWeight()) : w;
}

/** How much the motions playing place the weapon arm themselves (0..1): its springs give way by as much. */
function armHeldWeight(st: AnimationState): number {
  const e = st.cur;
  let h = 0;
  if (e) {
    const mix = mixAlpha(e);
    h = (e.anim.armHeld ? mix : 0) + (e.from?.anim.armHeld ? 1 - mix : 0);
  }
  if (st.upper?.anim.armHeld) h += (1 - h) * st.upperWeight();
  return h;
}

/** Grip vertices per character, for the ground guard (taken once the fit has slid the weapon). */
const GRIP = new WeakMap<CharacterData, [number, number][]>();

/** Grip vertices in the weapon bone's setup space (palm hold). */
function gripLocal(data: CharacterData): [number, number][] {
  const wi = data.boneIndex.weapon;
  const out: [number, number][] = [];
  for (const m of data.meshes) {
    if (m.slot !== 'grip') continue;
    for (const infl of m.weights) for (const [bi, lx, ly] of infl) if (bi === wi) out.push([lx, ly]);
  }
  return out;
}

/** Lowest posed grip vertex of a motion's frames at 60 fps, and when (motion seconds). */
function gripLowest(data: CharacterData, motion: string, from = 0, to = Infinity): { y: number; t: number } {
  const an = data.animations[motion]!;
  const loop = motion === 'standby' || motion === 'move';
  const n = Math.round((an.duration / (an.timeScale || 1)) * 60);
  const frames = sampleMotionFrames(data, motion, Array.from({ length: n + 1 }, (_, i) => i / 60), { loop });
  let y = Infinity;
  let t = 0;
  for (const f of frames) {
    if (f.time < from - 1e-9 || f.time > to + 1e-9) continue;
    for (const m of f.meshes) {
      if (m.slot !== 'grip') continue;
      for (let i = 1; i < m.vertices.length; i += 2) {
        if (m.vertices[i]! < y) {
          y = m.vertices[i]!;
          t = f.time;
        }
      }
    }
  }
  return { y, t };
}

/**
 * Keep a palm-held weapon out of the ground, as a rule on its length against the hand's height:
 * - at rest (standby, walk, hurt, where it hangs at a fixed angle), its lowest point stays WEAPON_REST_CLEARANCE of
 *   the height above the soles: a weapon hanging down is raised toward level (not past 15 degrees below it), then
 *   any weapon still too long slides through the fist (a staff stands higher in the hand, a hammer is choked up);
 * - in a slash, the follow-through and the swing back to rest dig at most WEAPON_ATTACK_DIG of the height into the
 *   ground: the follow-through levels off, and a weapon too long to swing back under the hand is lifted forward as
 *   it passes straight down;
 * - in a cast, the weapon slides further through the fist if the dip of the cast would dig it in.
 */
export function fitWeaponToGround(data: CharacterData): void {
  const wi = data.boneIndex.weapon;
  if (wi === undefined) return;
  const pts = gripLocal(data);
  if (!pts.length) return;
  const sk = new Skeleton(data);
  sk.updateWorldTransform();
  const wb = sk.bones[wi]!;
  const theta0 = Math.atan2(wb.c, wb.a) / DEG;
  const len = Math.hypot(data.weapon.tip[0] - data.weapon.guard[0], data.weapon.tip[1] - data.weapon.guard[1]);
  const margin = WEAPON_REST_CLEARANCE * data.height;
  const dig = -WEAPON_ATTACK_DIG * data.height;
  // where the palm goes at rest; the weapon hangs at a fixed angle there, so its lowest point separates
  let palmLow = Infinity;
  for (const m of ['standby', 'move']) {
    const an = data.animations[m];
    if (!an) continue;
    const n = Math.round((an.duration / (an.timeScale || 1)) * 60);
    for (const f of sampleMotionFrames(data, m, Array.from({ length: n + 1 }, (_, i) => i / 60), { loop: true })) palmLow = Math.min(palmLow, f.bones[wi]!.worldY);
  }
  const lowest = (theta: number, slide: number): number => {
    const sn = Math.sin(theta * DEG);
    const cs = Math.cos(theta * DEG);
    let y = Infinity;
    for (const [lx, ly] of pts) y = Math.min(y, (lx + slide) * sn + ly * cs);
    return palmLow + y;
  };
  let theta = theta0;
  const pointing = (): number => theta + data.weapon.angleInHand;
  if (Math.sin(pointing() * DEG) < 0) {
    const up = Math.cos(pointing() * DEG) >= 0 ? 1 : -1; // toward level on the side it hangs
    while (lowest(theta, 0) < margin && Math.sin(pointing() * DEG) < -Math.sin(15 * DEG)) theta += up;
  }
  const raise = Math.sin(pointing() * DEG) > 0 ? 1 : -1; // sliding toward the tip raises a weapon pointing up
  let slide = 0;
  while (lowest(theta, slide) < margin && Math.abs(slide) < MAX_SLIDE * len) slide += 2 * raise;
  const applySlide = (d: number): void => {
    if (!d) return;
    for (const m of data.meshes) {
      if (m.slot !== 'grip') continue;
      for (const list of [m.weights, m.rigid]) for (const infl of list) for (const w of infl) if (w[0] === wi) w[1] += d;
    }
    GRIP.delete(data);
    data.weapon.guard[0] += d;
    data.weapon.tip[0] += d;
    data.tipReach += Math.max(0, d);
  };
  applySlide(slide);
  data.bones[wi]!.rotation += theta - theta0;
  data.weaponRest = theta;
  // the ground guard turns the low end of the weapon toward level on the side it hangs at rest
  let low: [number, number] = [0, -1];
  for (const [lx, ly] of pts) {
    const x = (lx + slide) * Math.cos(theta * DEG) - ly * Math.sin(theta * DEG);
    const y = (lx + slide) * Math.sin(theta * DEG) + ly * Math.cos(theta * DEG);
    if (y < low[1]) low = [x, y];
  }
  data.weaponGuard = { side: low[0] >= 0 ? 1 : -1, soft: margin };
  const attack = data.animations.attack;
  if (!attack) return;
  const track = attack.weaponTrack;
  if (!track) {
    // a cast keys the weapon bone itself, from its rest: its lean keys keep their angle in the world
    for (const tl of attack.timelines) {
      if (tl.index !== wi || tl.type !== 'rotate') continue;
      for (const k of tl.keys) if (k.t > 0 && k.t < attack.duration) k.a -= theta - theta0;
    }
    // and it slides further through the fist if its dip digs in
    for (let k = 0; k < 20 && Math.abs(slide) < 1.5 * MAX_SLIDE * len && gripLowest(data, 'attack').y < dig; k++) {
      applySlide(4 * raise);
      slide += 4 * raise;
    }
    return;
  }
  // the track starts and ends at the hold it was fitted to: move those keys with the new hang
  for (const key of track.keys) if (key.t === 0 || key.t >= SLASH.back) key.w += theta - theta0;
  fitSlashToGround(data, track.keys, dig);
}

/**
 * Fit a slash to the ground so it digs in no more than `dig`: a weapon that would pass under a low hand on the
 * wind-up turns later; the follow-through levels off. A weapon too long to swing back under the hand
 * to its rest angle gets the hand lifted forward (no higher than level) while it swings under; failing that, it
 * swings back over the top instead (the draw order then keeps the head over it while it crosses the face).
 */
function fitSlashToGround(data: CharacterData, keys: TrackKey[], dig: number): void {
  const an = data.animations.attack!;
  const H = SLASH.impact;
  const at = (t: number): TrackKey | undefined => keys.find((k) => Math.abs(k.t - t) < 1e-9);
  const hit = at(H);
  const ft = keys.filter((k) => k.t > H && k.t < SLASH.back);
  const last = ft[ft.length - 1];
  const back = at(SLASH.back);
  const rest = at(0);
  const wind = at(SLASH.cocked);
  if (!hit || !last || !back || !rest || !wind) return;
  // wind-up: a weapon that would pass under a low hand turns later, once the hand has risen
  if (gripLowest(data, 'attack', 0, wind.t).y < dig) {
    const mid: TrackKey = { t: wind.t / 2, a: (rest.a + wind.a) / 2, r: (rest.r + wind.r) / 2, w: (rest.w + wind.w) / 2, pass: true };
    keys.splice(keys.indexOf(wind), 0, mid);
    // the weapon turns later; failing that the hand also rises sooner (the crouch of the wind-up lowers it)
    for (const g of [0.5, 0.65, 0.8]) {
      mid.a = rest.a + g * (wind.a - rest.a);
      for (let f = 0.4; f >= 0 && gripLowest(data, 'attack', 0, wind.t).y < dig; f -= 0.1) mid.w = rest.w + f * (wind.w - rest.w);
      if (gripLowest(data, 'attack', 0, wind.t).y >= dig) break;
    }
  }
  // straight down in the track's own turns (keys are unwrapped: a multiple of 360 apart from world angles)
  const down = last.w + norm180(-90 - last.w);
  const crosses = (down - last.w) * (down - back.w) < 0;
  // a weapon that does not pass straight down on its way back is kept up by its follow-through all the way back
  const end = crosses ? last.t + 0.15 * (back.t - last.t) : back.t;
  for (let k = 0; k < 12 && gripLowest(data, 'attack', H, end).y < dig; k++) for (const f of ft) f.w = Math.min(hit.w, f.w + 4);
  const returns = (): number => gripLowest(data, 'attack', last.t, back.t).y;
  if (!crosses || returns() >= dig) return;
  // under: the hand stays up while the weapon swings under it to its rest angle, then comes down with it
  const fwd = Math.cos(last.a * DEG) >= 0 ? 1 : -1;
  const level = last.a + norm180((fwd > 0 ? 0 : 180) - last.a);
  const cross: TrackKey = { t: last.t + 0.3 * (back.t - last.t), a: last.a, r: 0.95, w: down, pass: true };
  const hang: TrackKey = { t: last.t + 0.55 * (back.t - last.t), a: last.a, r: 0.95, w: back.w };
  keys.splice(keys.indexOf(back), 0, cross, hang);
  // (not so high that the fist meets the head: the arm would be pushed back off it while it rises)
  const clear = fistClear(data.rig);
  while (returns() < dig && (level - cross.a) * fwd > 0) {
    const next = fwd > 0 ? Math.min(level, cross.a + 6) : Math.max(level, cross.a - 6);
    if (!clear(next, cross.r)) break;
    cross.a = next;
    hang.a = cross.a;
  }
  if (returns() >= dig) return;
  // over the top
  keys.splice(keys.indexOf(cross), 2);
  const turn = back.w > last.w ? -360 : 360;
  for (const k of keys) if (k.t >= back.t) k.w += turn;
  an.swing = [an.swing?.[0] ?? 0.1, back.t];
}

export interface BonePose {
  name: string;
  a: number;
  b: number;
  c: number;
  d: number;
  worldX: number;
  worldY: number;
}

export interface MeshPose {
  name: string;
  slot: string;
  /** x0 y0 x1 y1 ... in the character's own space (y up). */
  vertices: Float32Array;
  mesh: MeshData;
}

export interface PoseFrame {
  /** Motion time in seconds (scaled by the motion's own speed). */
  time: number;
  motion: string;
  /** Previous motion still fading out, and how far the fade has gone (0..1, eased). */
  from: { motion: string; weight: number } | null;
  /** The upper-body layer, when one plays over the motion: its motion, time and weight (0..1). */
  upper: { motion: string; time: number; weight: number } | null;
  bones: BonePose[];
  /** Back to front. */
  meshes: MeshPose[];
  drawOrder: string[];
  /** Events crossed since the previous frame was taken (or since the motion started). */
  events: string[];
  /** The impact, on the frame an attack's hit or cast event was crossed: freeze both fighters for `hitStop`. */
  hit: HitInfo | null;
  /** Hit-stop seconds left: the character stands still while this is above 0. */
  frozen: number;
  /** Draw the whole character moved by this (character space, drawing pixels): the hit shake. */
  offset: [number, number];
  /** Mix every drawn pixel toward `color` by `amount` (the hit flash), or null. */
  tint: { color: [number, number, number]; amount: number } | null;
  /** The motion's own travel since the previous frame (a knockback), character space: move the character by it. */
  rootMotion: [number, number];
  /** The weapon's swoosh, around the strike only. */
  trail: TrailMesh | null;
  /** Fading copies of the character a moment ago (a dash), oldest first. */
  ghosts: Ghost[];
}

export interface StepOptions {
  /** Ground motion of the whole character (drawing pixels a second, x toward the facing side, y up); the physics feels it. */
  rootVelocity?: [number, number];
  /** The same as a displacement this step (drawing pixels); used instead of `rootVelocity` when given. */
  rootMove?: [number, number];
}

export interface InstanceOptions {
  /** Kept for older callers (the springs' idle sway is gone: the physics moves with the body). */
  phase?: number;
  /** Rigid weights: every vertex follows only its strongest bone. */
  rigid?: boolean;
  /** Freeze for the hit-stop on the character's own impact, as if every hit landed (for previews and checks). */
  autoHitStop?: boolean;
}

/** The victim's shake starts at this share of its height (halving every frame). */
export const SHAKE = 0.012;
/** The white flash's strength. */
export const FLASH = 0.9;

/** Root motion of a motion at time `t`, in drawing pixels (its keys are shares of `scale`). */
function rootAt(an: Animation, t: number, scale: number): [number, number] {
  if (!an.root?.length) return [0, 0];
  const s = sampleKeys(an.root, Math.min(t, an.duration), { a: 0, b: 0 });
  return [s.a * scale, s.b * scale];
}

export class CharacterInstance {
  readonly data: CharacterData;
  readonly sk: Skeleton;
  readonly state: AnimationState;
  readonly physics: Physics;
  /** Knee and elbow correctives and the face's trail inside the head (posed after everything else). */
  readonly helpers: RigHelpers;
  phase: number;
  rigid: boolean;
  wear: Wear | null = null;
  autoHitStop: boolean;
  /** Events crossed since `takeEvents` was last called. */
  private pending: string[] = [];
  private pendingHit: HitInfo | null = null;
  /** Where the character has travelled (fed movement and root motion), character space. */
  private root: [number, number] = [0, 0];
  private rootPending: [number, number] = [0, 0];
  /** Root motion keys are shares of this many drawing pixels (the hurt's knockback). */
  private rootScale: number;
  private frozenLeft = 0;
  private started = false;
  private readonly shake = new Shake();
  private readonly flash = new Flash();
  private readonly trail = new Trail();
  private readonly ghosts = new Ghosts();

  constructor(data: CharacterData, o: InstanceOptions = {}) {
    this.data = data;
    this.sk = new Skeleton(data);
    this.state = new AnimationState(data.animations, (ev: AnimEvent, e: TrackEntry) => this.onEvent(ev, e));
    this.physics = new Physics(physicsSpecs(data));
    this.helpers = new RigHelpers(data);
    this.phase = o.phase ?? 0;
    this.rigid = !!o.rigid;
    this.autoHitStop = !!o.autoHitStop;
    this.rootScale = knockbackFor(1) * data.height;
    this.sk.updateWorldTransform();
  }

  private onEvent(ev: AnimEvent, e: TrackEntry): void {
    this.pending.push(ev.name);
    const b = e.anim.beats;
    if (b && Math.abs(ev.t - b.impact) < 1e-9) {
      const hit = hitInfo(ev.name, e.anim.strength ?? 1);
      this.pendingHit = hit;
      if (this.autoHitStop) this.freeze(hit.hitStop);
    }
  }

  /**
   * Play a motion. Standby and move loop unless told otherwise; others play once. The crossfade from the motion
   * playing takes the mix table's time (see `mixFor`) unless `mix` says otherwise. The skeleton is posed at once at
   * the motion's first frame (or the start of the crossfade into it), so a frame taken before the first step is never
   * the setup pose. A fresh character's first loop starts with its physics already swinging as it will every loop.
   */
  play(name: string, o: SetOptions = {}): void {
    this.state.set(name, { loop: name === 'standby' || name === 'move', ...o });
    if (!this.started) this.warm();
    this.settle(0, 0);
  }

  /** Play a motion on the upper body over the current one (an attack while walking); it fades out when it ends. */
  playUpper(name: string, o: SetOptions = {}): void {
    this.state.setUpper(name, o);
    this.settle(0, 0);
  }

  /** Stand still for a hit-stop of `seconds` (motion, physics and trail stop; a crossfade under way still finishes). */
  freeze(seconds: number): void {
    this.frozenLeft = Math.max(this.frozenLeft, seconds);
  }

  /** This character's hit landed: it and the victim freeze together, and the victim takes the hit. */
  landHit(hit: HitInfo, victim?: CharacterInstance | null): void {
    this.freeze(hit.hitStop);
    victim?.takeHit(hit);
  }

  /**
   * Take a hit: freeze for the hit-stop, shake and flash white through it, snap into the hurt motion (its first frame
   * is the lean-back) and be knocked back by its root motion once the freeze ends.
   */
  takeHit(hit: HitInfo): void {
    this.freeze(hit.hitStop);
    this.shake.start(SHAKE * this.data.height * Math.min(1.5, hit.strength));
    this.flash.start(FLASH);
    this.rootScale = hit.knockback * this.data.height;
    this.state.clearUpper(0.05);
    if (this.data.animations.hurt) this.state.set('hurt', { loop: false, restart: true });
    this.settle(0, 0);
  }

  step(dt: number, o: StepOptions = {}): void {
    if (!this.started) this.started = true;
    const frozen = Math.min(this.frozenLeft, dt);
    this.frozenLeft -= frozen;
    const live = dt - frozen;
    // movement fed by the player, and the motion's own root motion
    const mv: [number, number] = o.rootMove ? [o.rootMove[0], o.rootMove[1]] : o.rootVelocity ? [o.rootVelocity[0] * dt, o.rootVelocity[1] * dt] : [0, 0];
    const e0 = this.state.cur;
    const t0 = e0 ? e0.time : 0;
    if (frozen > 0) this.state.update(frozen, true);
    if (live > 0) this.state.update(live);
    if (e0 && e0 === this.state.cur && e0.anim.root) {
      const a = rootAt(e0.anim, t0, this.rootScale);
      const b = rootAt(e0.anim, e0.time, this.rootScale);
      const rx = b[0] - a[0];
      const ry = b[1] - a[1];
      this.rootPending[0] += rx;
      this.rootPending[1] += ry;
      mv[0] += rx;
      mv[1] += ry;
    }
    this.root[0] += mv[0];
    this.root[1] += mv[1];
    this.physics.translate(mv[0], mv[1]);
    this.helpers.translate(mv[0], mv[1]);
    this.settle(live, dt);
  }

  /** Run a looping motion's first loop silently so its physics starts the way every later loop does. */
  private warm(): void {
    this.started = true;
    const e = this.state.cur;
    if (!e || !e.loop) return;
    const n = Math.round((e.anim.duration / e.timeScale) * 60);
    for (let i = 0; i < n; i++) {
      this.state.update(1 / 60);
      this.settle(1 / 60, 0);
    }
    e.time = 0;
    this.pending = [];
    this.pendingHit = null;
  }

  /**
   * Pose the skeleton for the state's current time: motion, legs, weapon arm, physics stepped by `live` seconds,
   * world transform; then the effects, advanced by `real` seconds (they run through a hit-stop).
   */
  private settle(live: number, real: number): void {
    const st = this.state;
    const sk = this.sk;
    st.apply(sk);
    for (const ik of this.data.ik) solveIK(sk, ik);
    sk.x = 0;
    sk.y = 0;
    sk.scaleX = 1;
    sk.scale = 1;
    // the weapon arm: the current motion's weapon track, then an upper-layer attack's over it by its weight
    const tracks: [TrackEntry, number][] = [];
    if (st.cur?.anim.weaponTrack) tracks.push([st.cur, mixAlpha(st.cur)]);
    if (st.upper?.anim.weaponTrack) tracks.push([st.upper, st.upperWeight()]);
    for (const [e, w] of tracks) {
      if (w <= 0) continue;
      sk.updateWorldTransform();
      weaponIK(sk, this.data, e, this.rigid, w);
    }
    // overlap physics: hair, skirts, chest, head, elbows and hands trail what carries them
    this.physics.apply(sk, live, 1 - armHeldWeight(st));
    // a palm-held weapon hangs at its rest angle whatever the arm does, unless the motion moves it
    const wi = this.data.boneIndex.weapon;
    const rest = this.data.weaponRest;
    if (st.cur && wi !== undefined && rest !== undefined) {
      const w = hangWeight(this.data, st);
      if (w > 0) {
        sk.updateWorldTransform();
        const wb = sk.bones[wi]!;
        wb.rotation = lerpAngle(wb.rotation, wb.localTurnFor(rest), w);
        groundGuard(sk, this.data, wi);
      }
    }
    this.phase += live;
    sk.updateWorldTransform();
    // leaf bones posed from the finished pose: joint correctives, then the face trailing the head
    this.helpers.step(sk, live);
    if (real > 0) this.effects(live, real);
  }

  /** Advance shake and flash by real time, the trail by live time, and take afterimages. */
  private effects(live: number, real: number): void {
    this.shake.step(real);
    this.flash.step(real);
    const lead = this.state.lead();
    const b = lead?.anim.beats;
    const ts = lead?.timeScale ?? 1;
    const on = !!(lead && b && lead.time >= b.windup - FRAME * ts && lead.time <= b.impact + FRAME * ts);
    const [tip, inner] = this.weaponPoints();
    this.trail.record(live, on, tip, inner);
    this.ghosts.step(live, !!lead?.anim.ghost, this.root, 0.02 * this.data.height, () => this.meshPoses());
  }

  /** The weapon's tip and a point on its outer blade (where the swoosh's inner edge runs), character space. */
  private weaponPoints(): [[number, number], [number, number]] {
    const wb = this.sk.need(this.data.weaponBone);
    const at = (p: readonly number[], k = 1): [number, number] => {
      const g = this.data.weapon.guard;
      const x = g[0] + (p[0]! - g[0]) * k;
      const y = g[1] + (p[1]! - g[1]) * k;
      return [wb.a * x + wb.b * y + wb.worldX, wb.c * x + wb.d * y + wb.worldY];
    };
    return [at(this.data.weapon.tip), at(this.data.weapon.tip, 0.7)];
  }

  /** Event names crossed since the last call. */
  takeEvents(): string[] {
    const e = this.pending;
    this.pending = [];
    return e;
  }

  /** The meshes to draw this frame, back to front. */
  drawList(): MeshData[] {
    return drawList(this.data, this.state, this.sk, this.wear, this.rigid);
  }

  private meshPoses(): MeshPose[] {
    return this.drawList().map((m) => {
      const v = new Float32Array(m.vertexCount * 2);
      meshWorld(this.sk, m, v, this.rigid);
      return { name: m.name, slot: m.slot, vertices: v, mesh: m };
    });
  }

  /** The current pose: bone world transforms, posed meshes in draw order, events and effects since the last frame. */
  pose(): PoseFrame {
    const sk = this.sk;
    const cur = this.state.cur;
    const meshes = this.meshPoses();
    const up = this.state.upper;
    const hit = this.pendingHit;
    this.pendingHit = null;
    const rootMotion: [number, number] = [this.rootPending[0], this.rootPending[1]];
    this.rootPending = [0, 0];
    const flash = this.flash.amount();
    const sh = this.sk.need('armN1');
    return {
      time: cur ? cur.time : 0,
      motion: cur ? cur.name : '',
      from: cur && cur.from ? { motion: cur.from.name, weight: mixAlpha(cur) } : null,
      upper: up ? { motion: up.name, time: up.time, weight: this.state.upperWeight() } : null,
      bones: sk.bones.map((b) => ({ name: b.data.name, a: b.a, b: b.b, c: b.c, d: b.d, worldX: b.worldX, worldY: b.worldY })),
      meshes,
      drawOrder: meshes.map((m) => m.name),
      events: this.takeEvents(),
      hit,
      frozen: this.frozenLeft,
      offset: this.shake.offset(),
      tint: flash > 0 ? { color: [1, 1, 1], amount: flash } : null,
      rootMotion,
      trail: this.trail.mesh([sh.worldX, sh.worldY]),
      ghosts: this.ghosts.frame(this.root),
    };
  }
}

export interface SampleOptions {
  /** Fixed simulation step, seconds (default 1/60). */
  dt?: number;
  loop?: boolean;
  /** Play this motion first for `time` seconds, then crossfade over `mix` seconds into the sampled one. */
  from?: { motion: string; time: number; loop?: boolean };
  mix?: number;
  phase?: number;
  rigid?: boolean;
  /** Freeze for the hit-stop at the motion's own impact, as when the hit lands. */
  hitStop?: boolean;
  /** Feed this ground motion to the physics every step (drawing pixels a second). */
  rootVelocity?: [number, number];
}

/**
 * Play a motion from its start and take frames at the given times (seconds of wall time since it started,
 * ascending). The character is stepped with a fixed dt; a time between steps gets one shorter step.
 */
export function sampleMotionFrames(data: CharacterData, motion: string, times: readonly number[], o: SampleOptions = {}): PoseFrame[] {
  const dt = o.dt ?? 1 / 60;
  const inst = new CharacterInstance(data, { phase: o.phase ?? 0, rigid: !!o.rigid, autoHitStop: !!o.hitStop });
  const step: StepOptions = o.rootVelocity ? { rootVelocity: o.rootVelocity } : {};
  const advance = (from: number, to: number): void => {
    let t = from;
    while (to - t > 1e-9) {
      const h = Math.min(dt, to - t);
      inst.step(h, step);
      t += h;
    }
  };
  if (o.from) {
    inst.play(o.from.motion, o.from.loop === undefined ? {} : { loop: o.from.loop });
    advance(0, o.from.time);
    inst.takeEvents();
    inst.play(motion, { restart: true, mix: o.mix ?? 0.16, ...(o.loop === undefined ? {} : { loop: o.loop }) });
  } else {
    inst.play(motion, o.loop === undefined ? {} : { loop: o.loop });
  }
  const frames: PoseFrame[] = [];
  let now = 0;
  for (const t of times) {
    if (t < now - 1e-9) throw new Error('sample times must ascend');
    advance(now, t);
    now = Math.max(now, t);
    frames.push(inst.pose());
  }
  return frames;
}

/** One frame of a motion at time `t` seconds after it started (see `sampleMotionFrames`). */
export function sampleMotion(data: CharacterData, motion: string, t: number, o: SampleOptions = {}): PoseFrame {
  return sampleMotionFrames(data, motion, [t], o)[0]!;
}
