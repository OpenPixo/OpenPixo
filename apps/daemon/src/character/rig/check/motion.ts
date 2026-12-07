/**
 * Frame-by-frame checks of a rigged character's motions: every motion sampled at `CHECK_FPS` (a loop for two
 * cycles), and each problem reported once per motion at its worst frame, with where it is, how bad against the
 * check's limit, and what to change.
 *
 * The checks (codes):
 * - the face: `face-covered` (the near arm, fist or weapon drawn over the face), `fist-on-face` (the fist on the
 *   face at the impact), `hand-hidden` (the near hand behind the head for long, outside the strike);
 * - the weapon: `weapon-twisted` (the weapon hand turned round at the wrist), `weapon-in-ground`,
 *   `hit-not-forward` (not pointing at the foe on the hit), `weapon-behind-arm` (draw order around the hand),
 *   `weapon-hangs-wrong` (a palm-held weapon at rest upside down or across the legs), `weapon-reverses`;
 * - feet and legs: `foot-slide`, `foot-in-ground`, `knee-wrong-side`, `leg-locked`, `joint-over-bent`;
 * - the mesh, where it shows (pass the atlas for that to be exact): `mesh-spike` (an edge torn far longer than drawn), `mesh-flipped` (triangles turned over);
 * - smoothness: `knee-snap`, `body-pop`, `arm-snap`, `setup-flash`, `loop-seam`.
 *
 * Checks only report; they change nothing. The limits come from the motion quality tests (the jitter limits and their
 * exemptions are those of `motion-quality.test.ts`) and were tuned so the approved characters pass with margin (the brute's torn shins are a known engine fault).
 */
import {
  createCharacter,
  KNEE_SIDE_FROM_DRAWING,
  MIN_KNEE_BEND,
  MOTION_NAMES,
  norm180,
  sampleMotionFrames,
  applyAnim,
  Skeleton,
  solveIK,
  type TrackEntry,
  WEAPON_ATTACK_DIG,
  WEAPON_REST_CLEARANCE,
  type CharacterData,
  type PoseFrame,
} from '../pose/index.js';
import type { Animation, Beats, Window } from '../pose/animations.js';
import type { Raster } from '../render.js';
import type { Point, RigData } from '../types.js';
import { CHECK_FPS, type Finding } from './report.js';
import { boneAngle, bounds, meshCovers, motionSubject, posed, toDrawing, triArea, type MotionSubject } from './motion-subject.js';

export { motionSubject, type MotionSubject } from './motion-subject.js';

/** Every limit, in the check's own unit. */
export const MOTION_LIMITS = {
  /** Share of the face's area the near arm, fist or weapon may cover when drawn over the head. */
  faceCover: 0.12,
  /** At the impact the fist stays at least this share of the face's clearance (face half-width plus the hand) from the face's middle. */
  fistFace: 0.9,
  /** Degrees the weapon hand may turn at the wrist from how it is drawn. */
  twist: 60,
  /** Seconds the near hand may stay hidden behind the head outside the strike. */
  hiddenHand: 0.14,
  /** Total slide of a planted foot in one cycle, share of the height. */
  footSlide: 0.045,
  /** How far a sole may go below the ground, share of the height. */
  footDepth: 0.012,
  /** An edge pulled past this many times its drawn length is torn... */
  stretch: 2,
  /** ...and breaks the limit when longer by more than this share of the height, where it shows. */
  spike: 0.06,
  /** Share of a mesh's drawn area that may be turned over where it shows. */
  flip: 0.03,
  /** Most an elbow and a knee may bend, degrees. */
  elbow: 160,
  knee: 150,
  /** Degrees a knee may bend to the side it is not drawn on. */
  kneeSide: 3,
  /** Knee bend never under this, degrees (a planted leg never a straight stick). */
  kneeMin: MIN_KNEE_BEND - 0.5,
  /** Knee bend change of speed, degrees a frame squared. */
  kneeSnap: 10,
  /** Hip, chest and head change of speed, share of the height a frame squared, outside the impact hold. */
  bodyPop: 0.022,
  /** Weapon arm's shoulder turn change of speed, degrees a frame squared; within the strike. */
  armSnap: 30,
  strikeArmSnap: 80,
  /** The weapon reverses "at speed" above this share of the height a frame. */
  weaponFast: 0.01,
  /** The setup pose: the hip may move this far (drawing pixels) between the first frame and a hair later. */
  startJump: 0.5,
  /** A loop's frame one cycle on may be this far (drawing pixels) from its first, bone by bone. */
  loopGap: 0.5,
  /** Degrees off straight ahead the weapon may point on the hit: a slash, a cast. */
  hitAim: 45,
  castAim: 85,
  /** Degrees a weapon at rest may hang turned from how it is drawn. */
  hangTurn: 90,
  /** Share of a resting weapon's length that may lie across the legs (between them, below the hips) while it lies flat. */
  acrossLegs: 0.5,
};
export type MotionLimits = typeof MOTION_LIMITS;

/** Every check code, in report order. */
export const MOTION_CHECKS = [
  'face-covered',
  'fist-on-face',
  'hand-hidden',
  'weapon-twisted',
  'weapon-in-ground',
  'hit-not-forward',
  'weapon-behind-arm',
  'weapon-hangs-wrong',
  'weapon-reverses',
  'foot-slide',
  'foot-in-ground',
  'knee-wrong-side',
  'leg-locked',
  'joint-over-bent',
  'mesh-spike',
  'mesh-flipped',
  'knee-snap',
  'body-pop',
  'arm-snap',
  'setup-flash',
  'loop-seam',
] as const;
export type MotionCheck = (typeof MOTION_CHECKS)[number];

/** One motion as the checks see it: its frames at `CHECK_FPS` and the facts about it. */
export interface SampledMotion {
  name: string;
  loop: boolean;
  /** The motion's own speed (motion seconds a second). */
  ts: number;
  /** Motion seconds. */
  duration: number;
  /** One cycle (two for a loop) and one frame, at `CHECK_FPS` from the start. */
  frames: PoseFrame[];
  beats?: Beats;
  hold?: Window;
  /** Move: drawing pixels a motion second the planted feet slide back (the character walks forward as much). */
  groundSpeed?: number;
  attack?: 'slash' | 'cast';
  /** No key moves the palm-held weapon: it hangs at its rest angle. */
  hangs: boolean;
  /** The frame at the start and one a hair later (a frame of the setup pose would show between them). */
  start?: [PoseFrame, PoseFrame];
  /** A loop's frame exactly one cycle after the start (the same pose, springs aside). */
  cycle?: PoseFrame;
  /**
   * A loop's keys alone (no springs, no weapon arm; the legs reach their targets) at its first and its last instant,
   * not wrapped round: world positions of every bone. A loop whose last keys do not meet its first jumps at the seam.
   */
  ends?: [Point[], Point[]];
}

/** World positions of every bone posed by a motion's keys alone at motion time `t` (not wrapped), legs solved. */
export function keyedPose(data: CharacterData, an: Animation, t: number): Point[] {
  const sk = new Skeleton(data);
  sk.setToSetupPose();
  const e: TrackEntry = { anim: an, name: an.name, time: t, loop: false, timeScale: an.timeScale || 1, from: null, mixTime: 0, mixDuration: 0 };
  applyAnim(sk, e, 1);
  for (const ik of data.ik) solveIK(sk, ik);
  sk.updateWorldTransform();
  return sk.bones.map((b): Point => [b.worldX, b.worldY]);
}

/** What a check measured on one motion: the worst value, whether it breaks the limit, and what to say about it. */
export interface Measured {
  code: MotionCheck;
  motion: string;
  measured: number;
  limit: number;
  /** The limit is broken. */
  over: boolean;
  /** Worst frame, an index into the motion's frames (-1: not a frame of the sampled run). */
  frame: number;
  time?: number;
  span?: [number, number];
  part?: string;
  /** Character space (y up); turned into drawing pixels in the finding. */
  point?: Point;
  /** Character space x0, y0, x1, y1. */
  box?: [number, number, number, number];
  text: string;
  fix: Finding['fix'];
}

export interface MotionCheckOptions {
  /** The motions to check (default: all of the character's standard motions). */
  motions?: string[];
  /** What findings are about (default: the rig's name). */
  at?: string;
  /** The decoded atlas: a covering part then counts only where its picture is opaque. */
  atlas?: Raster;
  limits?: Partial<MotionLimits>;
}

export interface MotionCheckResult {
  findings: Finding[];
  /** Codes of the checks that ran. */
  checked: string[];
  /** The motions checked. */
  motions: string[];
  /** Every check's worst value per motion, broken or not (for tuning and logs). */
  measures: Measured[];
}

const loops = (m: string): boolean => m === 'standby' || m === 'move';

/** Sample one motion of a character for the checks. */
export function sampleForCheck(data: CharacterData, name: string): SampledMotion {
  const an = data.animations[name];
  if (!an) throw new Error(`no motion "${name}"`);
  const ts = an.timeScale || 1;
  const loop = loops(name);
  const wall = an.duration / ts;
  const n = Math.round(wall * CHECK_FPS) * (loop ? 2 : 1);
  const frames = sampleMotionFrames(data, name, Array.from({ length: n + 1 }, (_, i) => i / CHECK_FPS), { loop });
  const [a, b] = sampleMotionFrames(data, name, [0, 1e-4], { loop });
  const wi = data.boneIndex.weapon;
  const hangs = !an.weaponTrack && !an.timelines.some((tl) => tl.index === wi);
  const out: SampledMotion = {
    name,
    loop,
    ts,
    duration: an.duration,
    frames,
    hangs,
    start: [a!, b!],
    ...(an.beats ? { beats: an.beats } : {}),
    ...(an.hold ? { hold: an.hold } : {}),
    ...(an.groundSpeed ? { groundSpeed: an.groundSpeed } : {}),
    ...(an.beats ? { attack: an.weaponTrack ? 'slash' : 'cast' } : {}),
  };
  if (loop) {
    out.cycle = sampleMotionFrames(data, name, [0, wall], { loop })[1]!;
    out.ends = [keyedPose(data, an, 0), keyedPose(data, an, an.duration)];
  }
  return out;
}

// --- small helpers

const bone = (f: PoseFrame, i: number): PoseFrame['bones'][number] => f.bones[i]!;
const pos = (b: { worldX: number; worldY: number }): Point => [b.worldX, b.worldY];
const r1 = (x: number): string => (Math.abs(x) >= 10 ? x.toFixed(0) : x.toFixed(1));
const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

/** Knee (or elbow) bend: the lower bone's world turn less the upper bone's, degrees. */
function bend(f: PoseFrame, upper: number, lower: number): number {
  return norm180(boneAngle(bone(f, lower)) - boneAngle(bone(f, upper)));
}

/** Motion times of the first and last frames where `on` holds. */
function spanOf(m: SampledMotion, on: (i: number) => boolean): [number, number] | undefined {
  let a = -1;
  let b = -1;
  for (let i = 0; i < m.frames.length; i++) {
    if (!on(i)) continue;
    if (a < 0) a = i;
    b = i;
  }
  return a < 0 ? undefined : [m.frames[a]!.time, m.frames[b]!.time];
}

/** One frame, in motion seconds. */
const frameTime = (m: SampledMotion): number => m.ts / CHECK_FPS;

/** The strike: from a frame before the wind-up leaves to a frame after the impact. */
function inStrike(m: SampledMotion, t: number): boolean {
  const b = m.beats;
  const f1 = frameTime(m);
  return !!b && t >= b.windup - f1 && t <= b.impact + f1;
}

/** The swing turns round at the wind-up: the weapon is held cocked while the body already turns in. */
function inTurnRound(m: SampledMotion, t: number): boolean {
  const b = m.beats;
  const f1 = frameTime(m);
  return !!b && t >= b.windup - 3 * f1 && t <= b.windup + f1;
}

/** Posed guard and tip of the weapon. */
function weaponAt(s: MotionSubject, f: PoseFrame): [Point, Point] | null {
  const w = s.weapon;
  if (!w) return null;
  const b = bone(f, w.bone);
  return [posed(b, w.guard), posed(b, w.tip)];
}

const dirOf = (g: Point, t: Point): number => (Math.atan2(t[1] - g[1], t[0] - g[0]) * 180) / Math.PI;

function result(
  code: MotionCheck,
  m: SampledMotion,
  o: Omit<Measured, 'code' | 'motion' | 'time'> & { time?: number },
): Measured {
  const time = o.time ?? (o.frame >= 0 ? m.frames[o.frame]?.time : undefined);
  return { code, motion: m.name, ...o, ...(time !== undefined ? { time } : {}) };
}

// --- the face

const coversFace = (p: PoseFrame['meshes'][number]): boolean => p.mesh.near || p.slot === 'grip' || !!p.mesh.of;

/** Share of the face covered by the near arm, fist or weapon drawn after the head, per frame. */
export function faceCover(s: MotionSubject, f: PoseFrame): { share: number; at: Point | null } {
  if (!s.face) return { share: 0, at: null };
  let hi = -1;
  for (let k = f.meshes.length - 1; k >= 0; k--) {
    if (f.meshes[k]!.slot === 'head') {
      hi = k;
      break;
    }
  }
  if (hi < 0) return { share: 0, at: null };
  const head = f.meshes[hi]!;
  const samples = s.face.samples[head.name] ?? [];
  const over = f.meshes.slice(hi + 1).filter(coversFace);
  if (!samples.length || !over.length) return { share: 0, at: null };
  const boxes = over.map((m) => bounds(m.vertices));
  const v = head.vertices;
  const t = head.mesh.triangles;
  let hit = 0;
  let sx = 0;
  let sy = 0;
  for (const smp of samples) {
    const [a, b, c] = [t[3 * smp.tri]! * 2, t[3 * smp.tri + 1]! * 2, t[3 * smp.tri + 2]! * 2];
    const x = smp.w[0] * v[a]! + smp.w[1] * v[b]! + smp.w[2] * v[c]!;
    const y = smp.w[0] * v[a + 1]! + smp.w[1] * v[b + 1]! + smp.w[2] * v[c + 1]!;
    const covered = over.some((m, k) => {
      const bb = boxes[k]!;
      return x >= bb[0] && x <= bb[2] && y >= bb[1] && y <= bb[3] && meshCovers(m.vertices, m.mesh, x, y, s.atlas);
    });
    if (covered) {
      hit++;
      sx += x;
      sy += y;
    }
  }
  return { share: hit / samples.length, at: hit ? [sx / hit, sy / hit] : null };
}

export function checkFaceCovered(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!s.face) return null;
  const shares = m.frames.map((f) => faceCover(s, f));
  let i = 0;
  shares.forEach((c, k) => {
    if (c.share > shares[i]!.share) i = k;
  });
  const w = shares[i]!;
  const span = spanOf(m, (k) => shares[k]!.share > L.faceCover);
  const near = m.frames[i]!.meshes.filter(coversFace).map((p) => p.name);
  return result('face-covered', m, {
    measured: w.share,
    limit: L.faceCover,
    over: w.share > L.faceCover,
    frame: i,
    ...(span ? { span } : {}),
    part: near.join('+') || 'weapon',
    ...(w.at ? { point: w.at } : {}),
    text: `The near arm or the weapon is drawn over the face and hides ${pct(w.share)} of it (at most ${pct(L.faceCover)}).`,
    fix: { kind: 'motion', text: 'Keep the weapon and the fist low in front of the body, or take them over and behind the head (keep the head drawn on top while they cross the face).' },
  });
}

export function checkFistOnFace(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const hand = s.bones.handN;
  if (!s.face || !m.beats || hand === undefined) return null;
  const I = m.beats.impact;
  let i = -1;
  let d = Infinity;
  m.frames.forEach((f, k) => {
    if (f.time < I - 1e-6 || f.time > I + 0.09 + 1e-6) return;
    const dd = Math.hypot(bone(f, hand).worldX - bone(f, s.face!.bone).worldX, bone(f, hand).worldY - bone(f, s.face!.bone).worldY);
    if (dd < d) [d, i] = [dd, k];
  });
  if (i < 0) return null;
  const share = d / s.face.clear;
  return result('fist-on-face', m, {
    measured: share,
    limit: L.fistFace,
    over: share < L.fistFace,
    frame: i,
    span: [I, I + 0.09],
    part: 'handN',
    point: pos(bone(m.frames[i]!, hand)),
    text: `At the impact the fist comes within ${pct(share)} of the face's clearance (face half-width plus the hand) of the face; it must stay ${pct(L.fistFace)} away.`,
    fix: { kind: 'motion', text: 'Strike lower: move the impact keys of the weapon track down (wrist angle) and turn the weapon up by as much, so the tip lands where it did.' },
  });
}

/** Where the near fist is drawn and its index in the draw order: the fist overlay, or the near arm's hand. */
function fistOf(s: MotionSubject, f: PoseFrame): { at: Point; index: number } | null {
  const k = f.meshes.findIndex((p) => !!p.mesh.of);
  if (k >= 0) {
    const v = f.meshes[k]!.vertices;
    let x = 0;
    let y = 0;
    for (let i = 0; i < v.length; i += 2) {
      x += v[i]!;
      y += v[i + 1]!;
    }
    const n = v.length / 2 || 1;
    return { at: [x / n, y / n], index: k };
  }
  const h = s.bones.handN;
  if (h === undefined) return null;
  const arm = f.meshes.findIndex((p) => p.mesh.near && p.slot !== 'grip');
  const grip = f.meshes.findIndex((p) => p.slot === 'grip');
  return { at: pos(bone(f, h)), index: Math.max(arm, s.palm ? -1 : grip) };
}

export function checkHandHidden(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const r = s.fistRadius;
  const hidden = m.frames.map((f) => {
    const fist = fistOf(s, f);
    let hi = -1;
    for (let k = f.meshes.length - 1; k >= 0; k--) if (f.meshes[k]!.slot === 'head') hi = hi < 0 ? k : hi;
    if (!fist || hi < 0 || fist.index < 0 || hi < fist.index) return false;
    const head = f.meshes[hi]!;
    const [x, y] = fist.at;
    return [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]].every(([dx, dy]) => meshCovers(head.vertices, head.mesh, x + dx!, y + dy!));
  });
  // the wind-up may cock the fist behind the head for a moment before it whips over
  const b = m.beats;
  const free = (t: number): boolean => !!b && t >= b.windup - 0.06 && t <= b.impact + frameTime(m);
  let best = { len: 0, from: -1 };
  let run = { len: 0, from: -1 };
  m.frames.forEach((f, k) => {
    if (hidden[k] && !free(f.time)) {
      run = run.len ? { len: run.len + 1, from: run.from } : { len: 1, from: k };
      if (run.len > best.len) best = { ...run };
    } else run = { len: 0, from: -1 };
  });
  const secs = best.len / CHECK_FPS;
  const mid = best.from < 0 ? -1 : best.from + Math.floor(best.len / 2);
  const fist = mid >= 0 ? fistOf(s, m.frames[mid]!) : null;
  return result('hand-hidden', m, {
    measured: secs,
    limit: L.hiddenHand,
    over: secs > L.hiddenHand,
    frame: mid,
    ...(best.from >= 0 ? { span: [m.frames[best.from]!.time, m.frames[best.from + best.len - 1]!.time] as [number, number] } : {}),
    part: 'handN',
    ...(fist ? { point: fist.at } : {}),
    text: `The near hand stays hidden behind the head for ${secs.toFixed(2)} s (at most ${L.hiddenHand} s outside the strike): the weapon looks stuck in the neck.`,
    fix: { kind: 'motion', text: 'Keep the near hand out from behind the head: raise it higher behind the head (where the fist shows) or keep it low in front.' },
  });
}

// --- the weapon

/**
 * The weapon hand turned against the forearm away from how it is drawn: the wrist twisted round. With the palm hold
 * the weapon turns freely in a fist that keeps its drawing (a slash turns it up to 180 degrees against the forearm),
 * so the hand is measured; a hand painted with its weapon is the weapon itself.
 */
export function checkWeaponTwisted(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const fore = s.bones.armN2;
  const hand = s.bones.handN;
  if (!s.weapon || fore === undefined || hand === undefined || s.wrist === undefined) return null;
  let i = 0;
  let worst = -1;
  const twist = m.frames.map((f) => Math.abs(norm180(boneAngle(bone(f, hand)) - boneAngle(bone(f, fore)) - s.wrist!)));
  twist.forEach((x, k) => {
    if (x > worst) [worst, i] = [x, k];
  });
  const span = spanOf(m, (k) => twist[k]! > L.twist);
  return result('weapon-twisted', m, {
    measured: worst,
    limit: L.twist,
    over: worst > L.twist,
    frame: i,
    ...(span ? { span } : {}),
    part: 'handN',
    point: pos(bone(m.frames[i]!, hand)),
    text: `The weapon hand turns ${r1(worst)} degrees at the wrist from how it is drawn (at most ${L.twist}): the wrist looks twisted round.`,
    fix: { kind: 'motion', text: 'Turn the weapon, not the hand: take the hand\'s turn out of the keys (with the palm hold the weapon turns in the fist; a hand painted with its weapon turns at most a little).' },
  });
}

export function checkWeaponInGround(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!s.palm || !s.weapon) return null;
  let low = Infinity;
  let i = 0;
  let at: Point = [0, 0];
  m.frames.forEach((f, k) => {
    for (const p of f.meshes) {
      if (p.slot !== 'grip') continue;
      for (let v = 1; v < p.vertices.length; v += 2) {
        if (p.vertices[v]! < low) {
          low = p.vertices[v]!;
          i = k;
          at = [p.vertices[v - 1]!, low];
        }
      }
    }
  });
  if (!Number.isFinite(low)) return null;
  const h = s.height;
  // at rest a small margin; walking, hurt and held poses never under the ground; an attack may dig in a little
  const limit = m.name === 'standby' ? WEAPON_REST_CLEARANCE * h - 0.5 : m.hangs ? 0 : -WEAPON_ATTACK_DIG * h - 0.5;
  return result('weapon-in-ground', m, {
    measured: low,
    limit,
    over: low < limit,
    frame: i,
    part: 'weapon',
    point: at,
    text: `The held weapon's lowest point is ${r1(low)} px above the ground (at least ${r1(limit)} in ${m.name}).`,
    fix: m.hangs
      ? { kind: 'param', text: 'Hang the weapon higher at rest: raise its hang angle toward level, or hold it further up the handle.' }
      : { kind: 'motion', text: 'Keep the weapon up through the swing: level off the follow-through, or lift the hand while the weapon passes under it.' },
  });
}

export function checkHitForward(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!s.weapon || !m.attack) return null;
  const i = m.frames.findIndex((f) => f.hit || f.events.includes('hit') || f.events.includes('cast'));
  if (i < 0) return null;
  const [g, t] = weaponAt(s, m.frames[i]!)!;
  const off = Math.abs(norm180(dirOf(g, t)));
  const limit = m.attack === 'slash' ? L.hitAim : L.castAim;
  return result('hit-not-forward', m, {
    measured: off,
    limit,
    over: off > limit,
    frame: i,
    part: 'weapon',
    point: t,
    text: `On the hit the weapon points ${r1(off)} degrees away from straight at the foe (at most ${limit}).`,
    fix: { kind: 'motion', text: 'Point the weapon at the foe on the impact key of the weapon track (its weapon angle w near level for a slash, leaning toward the foe for a cast).' },
  });
}

export function checkWeaponBehindArm(s: MotionSubject, m: SampledMotion): Measured | null {
  if (!s.weapon) return null;
  const bad = m.frames.map((f) => {
    const arm = f.meshes.findIndex((p) => p.mesh.near && p.slot !== 'grip' && !p.mesh.of);
    const grip = f.meshes.findIndex((p) => p.slot === 'grip');
    const fist = f.meshes.findIndex((p) => !!p.mesh.of);
    if (arm < 0 || grip < 0) return false;
    // with the fist overlay: arm, weapon, the arm's own fist; palm hold without it: the arm's fist over the handle
    if (fist >= 0) return !(arm < grip && grip < fist);
    return s.palm ? grip > arm : false;
  });
  const n = bad.filter(Boolean).length;
  // report the offending frame nearest the impact (where it shows most), else the first
  let i = bad.indexOf(true);
  if (m.beats && n) {
    let best = Infinity;
    bad.forEach((b, k) => {
      const d = Math.abs(m.frames[k]!.time - m.beats!.impact);
      if (b && d < best) [best, i] = [d, k];
    });
  }
  const span = spanOf(m, (k) => bad[k]!);
  const hand = s.bones.handN;
  return result('weapon-behind-arm', m, {
    measured: n,
    limit: 0,
    over: n > 0,
    frame: i,
    ...(span ? { span } : {}),
    part: 'grip',
    ...(i >= 0 && hand !== undefined ? { point: pos(bone(m.frames[i]!, hand)) } : {}),
    text: `In ${n} frame${n === 1 ? '' : 's'} the weapon is drawn in the wrong place against the near arm (it must be over the arm and under the arm's own fist).`,
    fix: { kind: 'rig', text: 'Draw order: near arm, then the weapon, then the arm\'s own fist over the handle.' },
  });
}

export function checkWeaponHang(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!s.palm || !s.weapon || !m.hangs || m.name !== 'standby') return null;
  const w = s.weapon;
  const up = Math.sin((w.drawn * Math.PI) / 180) > Math.sin((10 * Math.PI) / 180);
  const hip = s.bones.hip;
  let worst = { score: -1, dev: 0, across: 0, i: 0, down: false };
  m.frames.forEach((f, k) => {
    const [g, t] = weaponAt(s, f)!;
    const d = dirOf(g, t);
    const dev = Math.abs(norm180(d - w.drawn));
    const down = up && Math.sin((d * Math.PI) / 180) < -Math.sin((10 * Math.PI) / 180);
    // across the legs: lying flat (more across than down) between the legs' sides, below the hips
    let x0 = Infinity;
    let x1 = -Infinity;
    for (const p of f.meshes) {
      if (!s.meshes[p.name]?.foot.length) continue;
      const b = bounds(p.vertices);
      x0 = Math.min(x0, b[0]);
      x1 = Math.max(x1, b[2]);
    }
    const top = hip === undefined ? Infinity : bone(f, hip).worldY;
    let inLegs = 0;
    for (let j = 0; j <= 10; j++) {
      const x = g[0] + ((t[0] - g[0]) * j) / 10;
      const y = g[1] + ((t[1] - g[1]) * j) / 10;
      if (x > x0 && x < x1 && y > 0 && y < top) inLegs++;
    }
    const flat = Math.abs(Math.cos((d * Math.PI) / 180)) > Math.cos((60 * Math.PI) / 180);
    const across = flat ? inLegs / 11 : 0;
    // lying across the legs counts when it is not how the weapon is drawn hanging
    const score = Math.max(dev / L.hangTurn, dev > 45 ? across / L.acrossLegs : 0, down ? 2 : 0);
    if (score > worst.score) worst = { score, dev, across, i: k, down };
  });
  const f = m.frames[worst.i]!;
  const [g, t] = weaponAt(s, f)!;
  const why = worst.down
    ? `drawn head-up, it hangs head-down`
    : worst.dev > 45 && worst.across > L.acrossLegs
      ? `it lies across the legs (${pct(worst.across)} of its length)`
      : `it hangs turned ${r1(worst.dev)} degrees from how it is drawn (at most ${L.hangTurn})`;
  return result('weapon-hangs-wrong', m, {
    measured: worst.dev,
    limit: L.hangTurn,
    over: worst.score > 1,
    frame: worst.i,
    part: 'weapon',
    point: [(g[0] + t[0]) / 2, (g[1] + t[1]) / 2],
    text: `At rest the held weapon hangs wrong: ${why}.`,
    fix: { kind: 'param', text: 'Set the weapon\'s hang angle at rest to the way it is drawn (head-up stays head-up), beside the body and not across the legs.' },
  });
}

export function checkWeaponReverses(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const wi = s.bones.weapon;
  if (!s.palm || wi === undefined) return null;
  const fast = L.weaponFast * s.height;
  const fr = m.frames;
  let worst = { v: 0, i: -1 };
  const bad: boolean[] = fr.map(() => false);
  for (let i = 1; i < fr.length - 1; i++) {
    if (inTurnRound(m, fr[i]!.time)) continue;
    const [p, q, r] = [bone(fr[i - 1]!, wi), bone(fr[i]!, wi), bone(fr[i + 1]!, wi)];
    const v1 = [q.worldX - p.worldX, q.worldY - p.worldY] as const;
    const v2 = [r.worldX - q.worldX, r.worldY - q.worldY] as const;
    const speed = Math.min(Math.hypot(...v1), Math.hypot(...v2));
    if (v1[0] * v2[0] + v1[1] * v2[1] < 0 && speed > fast) {
      bad[i] = true;
      if (speed > worst.v) worst = { v: speed, i };
    }
  }
  const span = spanOf(m, (k) => bad[k]!);
  return result('weapon-reverses', m, {
    measured: worst.v,
    limit: fast,
    over: worst.i >= 0,
    frame: worst.i,
    ...(span ? { span } : {}),
    part: 'weapon',
    ...(worst.i >= 0 ? { point: pos(bone(fr[worst.i]!, wi)) } : {}),
    text: `The weapon turns back on itself within a frame while moving ${r1(worst.v)} px a frame (it may reverse only below ${r1(fast)}).`,
    fix: { kind: 'motion', text: 'Ease the weapon to a stop before it turns back: give the weapon track keys around this moment more time, or move them so the path does not double back.' },
  });
}

// --- feet and legs

const SIDES = ['N', 'F'] as const;

export function checkFootSlide(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const fr = m.frames;
  let worst = { total: 0, side: 'N' as string, i: -1, at: [0, 0] as Point };
  for (const side of SIDES) {
    const tg = s.bones[`tgt${side}`];
    const ft = s.bones[`foot${side}`];
    if (tg === undefined || ft === undefined) continue;
    const planted = fr.map((f) => bone(f, tg).worldY - s.setupBones[tg]![1] <= 0.5);
    let total = 0;
    let peak = { v: 0, i: -1 };
    for (let i = 1; i < fr.length; i++) {
      if (!planted[i] || !planted[i - 1]) continue;
      const dt = fr[i]!.time - fr[i - 1]!.time;
      const dx = Math.abs(bone(fr[i]!, ft).worldX - bone(fr[i - 1]!, ft).worldX + (m.groundSpeed ?? 0) * dt);
      total += dx;
      if (dx > peak.v) peak = { v: dx, i };
    }
    total /= m.loop ? 2 : 1;
    if (total > worst.total) worst = { total, side, i: peak.i, at: peak.i >= 0 ? pos(bone(fr[peak.i]!, ft)) : [0, 0] };
  }
  const share = worst.total / s.height;
  return result('foot-slide', m, {
    measured: share,
    limit: L.footSlide,
    over: share > L.footSlide,
    frame: worst.i,
    part: `foot${worst.side}`,
    ...(worst.i >= 0 ? { point: worst.at } : {}),
    text: `A planted foot slides ${r1(worst.total)} px (${pct(share)} of the height) over the ground in ${m.loop ? 'a cycle' : 'the motion'} (at most ${pct(L.footSlide)}).`,
    fix: { kind: 'motion', text: 'Keep a planted foot still: lift it to move it, or move it within a couple of frames.' },
  });
}

export function checkFootInGround(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  let low = Infinity;
  let i = 0;
  let at: Point = [0, 0];
  let part = '';
  m.frames.forEach((f, k) => {
    for (const p of f.meshes) {
      const foot = s.meshes[p.name]?.foot;
      if (!foot?.length) continue;
      for (const v of foot) {
        const y = p.vertices[2 * v + 1]!;
        if (y < low) {
          low = y;
          i = k;
          at = [p.vertices[2 * v]!, y];
          part = p.name;
        }
      }
    }
  });
  if (!Number.isFinite(low)) return null;
  const depth = (s.soleY - low) / s.height;
  return result('foot-in-ground', m, {
    measured: depth,
    limit: L.footDepth,
    over: depth > L.footDepth,
    frame: i,
    part,
    point: at,
    text: `A foot goes ${r1(s.soleY - low)} px (${pct(depth)} of the height) below the ground (at most ${pct(L.footDepth)}).`,
    fix: { kind: 'motion', text: 'Keep the soles on the ground: lift the foot before turning it, or turn it less.' },
  });
}

export function checkKneeSide(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  let worst = { v: -Infinity, side: 'N' as string, i: 0 };
  for (const side of SIDES) {
    const [a, b] = [s.bones[`leg${side}1`], s.bones[`leg${side}2`]];
    const drawn = s.kneeDrawn[side];
    if (a === undefined || b === undefined || drawn === undefined) continue;
    // the knee bends the way it is drawn when the drawing clearly bends it backward, else forward
    const want = drawn > KNEE_SIDE_FROM_DRAWING ? 1 : -1;
    m.frames.forEach((f, k) => {
      const wrong = -want * bend(f, a, b);
      if (wrong > worst.v) worst = { v: wrong, side, i: k };
    });
  }
  if (!Number.isFinite(worst.v)) return null;
  const knee = s.bones[`leg${worst.side}2`]!;
  return result('knee-wrong-side', m, {
    measured: worst.v,
    limit: L.kneeSide,
    over: worst.v > L.kneeSide,
    frame: worst.i,
    part: `leg${worst.side}2`,
    point: pos(bone(m.frames[worst.i]!, knee)),
    text: `The ${worst.side === 'N' ? 'near' : 'far'} knee bends ${r1(Math.max(0, worst.v))} degrees to the side it is not drawn on: everything painted round the knee shears.`,
    fix: { kind: 'engine', text: 'The leg IK must keep the knee on the side the drawing bends it.' },
  });
}

export function checkLegLocked(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  let worst = { v: Infinity, side: 'N' as string, i: 0 };
  for (const side of SIDES) {
    const [a, b] = [s.bones[`leg${side}1`], s.bones[`leg${side}2`]];
    if (a === undefined || b === undefined) continue;
    m.frames.forEach((f, k) => {
      const v = Math.abs(bend(f, a, b));
      if (v < worst.v) worst = { v, side, i: k };
    });
  }
  if (!Number.isFinite(worst.v)) return null;
  const span = spanOf(m, (k) => SIDES.some((sd) => {
    const [a, b] = [s.bones[`leg${sd}1`], s.bones[`leg${sd}2`]];
    return a !== undefined && b !== undefined && Math.abs(bend(m.frames[k]!, a, b)) < L.kneeMin;
  }));
  return result('leg-locked', m, {
    measured: worst.v,
    limit: L.kneeMin,
    over: worst.v < L.kneeMin,
    frame: worst.i,
    ...(span ? { span } : {}),
    part: `leg${worst.side}2`,
    point: pos(bone(m.frames[worst.i]!, s.bones[`leg${worst.side}2`]!)),
    text: `The ${worst.side === 'N' ? 'near' : 'far'} leg straightens to ${r1(worst.v)} degrees at the knee (keep at least ${r1(L.kneeMin)}): it reads as a stiff stick.`,
    fix: { kind: 'motion', text: 'Sit the hips lower, or bring the foot nearer under the hip, so the knee stays a little bent.' },
  });
}

export function checkJointsBent(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const joints: [string, string, number][] = [
    ['armN1', 'armN2', L.elbow],
    ['armF1', 'armF2', L.elbow],
    ['legN1', 'legN2', L.knee],
    ['legF1', 'legF2', L.knee],
  ];
  let worst = { r: -1, v: 0, limit: 0, part: '', i: 0 };
  for (const [up, low, limit] of joints) {
    const [a, b] = [s.bones[up], s.bones[low]];
    if (a === undefined || b === undefined) continue;
    m.frames.forEach((f, k) => {
      const v = Math.abs(bend(f, a, b));
      if (v / limit > worst.r) worst = { r: v / limit, v, limit, part: low, i: k };
    });
  }
  if (worst.r < 0) return null;
  const elbow = worst.part.startsWith('arm');
  return result('joint-over-bent', m, {
    measured: worst.v,
    limit: worst.limit,
    over: worst.r > 1,
    frame: worst.i,
    part: worst.part,
    point: pos(bone(m.frames[worst.i]!, s.bones[worst.part]!)),
    text: `The ${elbow ? 'elbow' : 'knee'} (${worst.part}) bends ${r1(worst.v)} degrees (at most ${worst.limit}): the limb folds onto itself.`,
    fix: { kind: 'motion', text: `Bend the ${elbow ? 'arm' : 'leg'} less here: ease its keys toward the drawn pose.` },
  });
}

// --- the mesh

/** Whether (x, y) on mesh `k` of a frame is hidden by a mesh drawn after it. */
function hiddenAt(s: MotionSubject, f: PoseFrame, k: number, x: number, y: number, boxes: ([number, number, number, number] | null)[]): boolean {
  for (let j = k + 1; j < f.meshes.length; j++) {
    const p = f.meshes[j]!;
    const b = boxes[j] ?? (boxes[j] = bounds(p.vertices));
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (meshCovers(p.vertices, p.mesh, x, y, s.atlas)) return true;
  }
  return false;
}

/** Whether a mesh's picture shows at the middle of triangle `j` (always, without the atlas). */
function opaqueAt(s: MotionSubject, mesh: PoseFrame['meshes'][number]['mesh'], j: number): boolean {
  const A = s.atlas;
  if (!A) return true;
  const t = mesh.triangles;
  const uv = mesh.uvs;
  const [a, b, c] = [t[3 * j]! * 2, t[3 * j + 1]! * 2, t[3 * j + 2]! * 2];
  const u = (uv[a]! + uv[b]! + uv[c]!) / 3;
  const v = (uv[a + 1]! + uv[b + 1]! + uv[c + 1]!) / 3;
  const px = Math.min(A.width - 1, Math.max(0, Math.floor(u * A.width)));
  const py = Math.min(A.height - 1, Math.max(0, Math.floor(v * A.height)));
  return A.data[(py * A.width + px) * 4 + 3]! > 0.5;
}

const centroid = (v: ArrayLike<number>, t: readonly number[], j: number): Point => {
  const [a, b, c] = [t[3 * j]! * 2, t[3 * j + 1]! * 2, t[3 * j + 2]! * 2];
  return [(v[a]! + v[b]! + v[c]!) / 3, (v[a + 1]! + v[b + 1]! + v[c + 1]!) / 3];
};

/**
 * A spike or a tear: a triangle with an edge pulled past `stretch` times its drawn length and longer by more than
 * `spike` of the height, where it shows (its picture is there, and no part drawn later covers it). Measured: the extra
 * length, share of the height.
 */
export function checkMeshSpike(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  let worst = { v: 0, i: 0, part: '', at: null as Point | null };
  let any = false;
  const over: boolean[] = m.frames.map(() => false);
  m.frames.forEach((f, k) => {
    const boxes: ([number, number, number, number] | null)[] = f.meshes.map(() => null);
    f.meshes.forEach((p, pk) => {
      const st = s.meshes[p.name];
      if (!st) return;
      any = true;
      const v = p.vertices;
      const t = p.mesh.triangles;
      for (let j = 0; j < st.area.length; j++) {
        let extra = 0;
        for (let e = 0; e < 3; e++) {
          const l0 = st.triLen[3 * j + e]!;
          if (l0 < 3) continue;
          const a = t[3 * j + e]! * 2;
          const b = t[3 * j + ((e + 1) % 3)]! * 2;
          const l = Math.hypot(v[b]! - v[a]!, v[b + 1]! - v[a + 1]!);
          if (l > L.stretch * l0) extra = Math.max(extra, l - l0);
        }
        const share = extra / s.height;
        // only what could be the worst or break the limit is worth the look at what covers it
        if (share <= 0 || (share <= worst.v && share <= L.spike)) continue;
        const [x, y] = centroid(v, t, j);
        if (!opaqueAt(s, p.mesh, j) || hiddenAt(s, f, pk, x, y, boxes)) continue;
        if (share > L.spike) over[k] = true;
        if (share > worst.v) worst = { v: share, i: k, part: p.name, at: [x, y] };
      }
    });
  });
  if (!any) return null;
  const span = spanOf(m, (k) => over[k]!);
  return result('mesh-spike', m, {
    measured: worst.v,
    limit: L.spike,
    over: worst.v > L.spike,
    frame: worst.i,
    ...(span ? { span } : {}),
    ...(worst.part ? { part: worst.part } : {}),
    ...(worst.at ? { point: worst.at } : {}),
    text: `Part of ${worst.part || 'a part'} is torn where it shows: an edge pulled past ${L.stretch} times its drawn length, ${r1(worst.v * s.height)} px (${pct(worst.v)} of the height) longer (at most ${pct(L.spike)}).`,
    fix: { kind: 'engine', text: 'Vertices here follow bones that move apart (the weighting across a joint reaches too far): the part tears as the joint turns.' },
  });
}

/** Triangles turned over where they show, share of the part's drawn area. */
export function checkMeshFlipped(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  let worst = { share: 0, i: 0, part: '', at: null as Point | null };
  let any = false;
  m.frames.forEach((f, k) => {
    const boxes: ([number, number, number, number] | null)[] = f.meshes.map(() => null);
    f.meshes.forEach((p, pk) => {
      const st = s.meshes[p.name];
      if (!st) return;
      any = true;
      const t = p.mesh.triangles;
      const v = p.vertices;
      let flipped = 0;
      let big = 0;
      let at: Point | null = null;
      for (let j = 0; j < st.area.length; j++) {
        const a0 = st.area[j]!;
        if (Math.abs(a0) < 1) continue;
        if (triArea(v, t[3 * j]!, t[3 * j + 1]!, t[3 * j + 2]!) * a0 >= 0) continue;
        const c = centroid(v, t, j);
        if (!opaqueAt(s, p.mesh, j) || hiddenAt(s, f, pk, c[0], c[1], boxes)) continue;
        flipped += Math.abs(a0);
        if (Math.abs(a0) > big) [big, at] = [Math.abs(a0), c];
      }
      const share = st.total ? flipped / st.total : 0;
      if (share > worst.share) worst = { share, i: k, part: p.name, at };
    });
  });
  if (!any) return null;
  return result('mesh-flipped', m, {
    measured: worst.share,
    limit: L.flip,
    over: worst.share > L.flip,
    frame: worst.i,
    ...(worst.part ? { part: worst.part } : {}),
    ...(worst.at ? { point: worst.at } : {}),
    text: `${pct(worst.share)} of ${worst.part || 'a part'} is turned over where it shows (at most ${pct(L.flip)}): the picture folds through itself.`,
    fix: { kind: 'engine', text: 'The part folds over at a joint or is pulled across itself: the bend or the weighting near it is wrong.' },
  });
}

// --- smoothness (limits and exemptions of the motion quality tests)

export function checkKneeSnap(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const fr = m.frames;
  let worst = { v: 0, i: -1, side: 'N' as string };
  for (const side of SIDES) {
    const [a, b] = [s.bones[`leg${side}1`], s.bones[`leg${side}2`]];
    if (a === undefined || b === undefined) continue;
    const k = fr.map((f) => bend(f, a, b));
    for (let i = 1; i < fr.length - 1; i++) {
      const v = Math.abs(k[i + 1]! - 2 * k[i]! + k[i - 1]!);
      if (v > worst.v) worst = { v, i, side };
    }
  }
  if (worst.i < 0) return null;
  return result('knee-snap', m, {
    measured: worst.v,
    limit: L.kneeSnap,
    over: worst.v > L.kneeSnap,
    frame: worst.i,
    part: `leg${worst.side}2`,
    point: pos(bone(fr[worst.i]!, s.bones[`leg${worst.side}2`]!)),
    text: `The ${worst.side === 'N' ? 'near' : 'far'} knee snaps: its bend changes speed by ${r1(worst.v)} degrees a frame squared (at most ${L.kneeSnap}).`,
    fix: { kind: 'motion', text: 'Smooth the foot target and hip keys here, so the leg does not jump between reaches.' },
  });
}

export function checkBodyPop(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const fr = m.frames;
  const hold = m.hold;
  let worst = { v: 0, i: -1, part: '' };
  for (const n of ['hip', 'chest', 'head']) {
    const bi = s.bones[n];
    if (bi === undefined) continue;
    for (let i = 1; i < fr.length - 1; i++) {
      const t = fr[i]!.time;
      if (hold && t >= hold[0] - 1e-6 && t <= hold[1] + 1e-6) continue;
      const [a, b, c] = [bone(fr[i - 1]!, bi), bone(fr[i]!, bi), bone(fr[i + 1]!, bi)];
      const v = Math.hypot(c.worldX - 2 * b.worldX + a.worldX, c.worldY - 2 * b.worldY + a.worldY);
      if (v > worst.v) worst = { v, i, part: n };
    }
  }
  if (worst.i < 0) return null;
  const share = worst.v / s.height;
  return result('body-pop', m, {
    measured: share,
    limit: L.bodyPop,
    over: share > L.bodyPop,
    frame: worst.i,
    part: worst.part,
    point: pos(bone(fr[worst.i]!, s.bones[worst.part]!)),
    text: `The ${worst.part} pops: it changes speed by ${r1(worst.v)} px a frame squared (${pct(share)} of the height; at most ${pct(L.bodyPop)}).`,
    fix: { kind: 'motion', text: `Ease the ${worst.part}'s keys in and out here instead of a sudden change of speed.` },
  });
}

export function checkArmSnap(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  const bi = s.bones.armN1;
  if (bi === undefined) return null;
  const fr = m.frames;
  let worst = { r: 0, v: 0, limit: L.armSnap, i: -1 };
  for (let i = 1; i < fr.length - 1; i++) {
    const [a, b, c] = [boneAngle(bone(fr[i - 1]!, bi)), boneAngle(bone(fr[i]!, bi)), boneAngle(bone(fr[i + 1]!, bi))];
    const v = Math.abs(norm180(c - b) - norm180(b - a));
    const limit = inStrike(m, fr[i]!.time) ? L.strikeArmSnap : L.armSnap;
    if (v / limit > worst.r) worst = { r: v / limit, v, limit, i };
  }
  if (worst.i < 0) return null;
  return result('arm-snap', m, {
    measured: worst.v,
    limit: worst.limit,
    over: worst.r > 1,
    frame: worst.i,
    part: 'armN1',
    point: pos(bone(fr[worst.i]!, bi)),
    text: `The weapon arm jumps at the shoulder: its turn changes speed by ${r1(worst.v)} degrees a frame squared (at most ${worst.limit}${worst.limit === L.strikeArmSnap ? ' in the strike' : ''}).`,
    fix: { kind: 'motion', text: 'Give the arm more frames here, or move the weapon track keys so the arm does not switch to another reach.' },
  });
}

export function checkSetupFlash(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!m.start) return null;
  const [f0, f1] = m.start;
  const hip = s.bones.hip;
  if (hip === undefined) return null;
  const jump = Math.hypot(bone(f0, hip).worldX - bone(f1, hip).worldX, bone(f0, hip).worldY - bone(f1, hip).worldY);
  const atSetup = (f: PoseFrame): boolean => f.bones.every((b, i) => Math.hypot(b.worldX - s.setupBones[i]![0], b.worldY - s.setupBones[i]![1]) <= 1);
  const flash = atSetup(f0) && !atSetup(f1);
  return result('setup-flash', m, {
    measured: jump,
    limit: L.startJump,
    over: jump >= L.startJump || flash,
    frame: 0,
    time: f0.time,
    part: 'hip',
    point: pos(bone(f0, hip)),
    text: flash
      ? 'The first frame shows the drawing\'s setup pose before the motion\'s own first pose.'
      : `The body jumps ${r1(jump)} px between the first frame and the next instant (at most ${L.startJump}): the first frame is not the motion's own pose.`,
    fix: { kind: 'engine', text: 'A motion must be posed at its first frame before it is drawn.' },
  });
}

export function checkLoopSeam(s: MotionSubject, m: SampledMotion, L: MotionLimits): Measured | null {
  if (!m.loop || !m.start || (!m.cycle && !m.ends)) return null;
  const f0 = m.start[0];
  const f1 = m.cycle ?? f0;
  let worst = { d: -1, part: '' };
  for (const n of ['hip', 'chest', 'head', 'face', 'handN', 'footN', 'footF']) {
    const bi = s.bones[n];
    if (bi === undefined) continue;
    // one cycle on the frame is where it started (springs aside), and the keys' last instant meets their first
    const played = Math.hypot(bone(f0, bi).worldX - bone(f1, bi).worldX, bone(f0, bi).worldY - bone(f1, bi).worldY);
    const keyed = m.ends ? Math.hypot(m.ends[0][bi]![0] - m.ends[1][bi]![0], m.ends[0][bi]![1] - m.ends[1][bi]![1]) : 0;
    const v = Math.max(played, keyed);
    if (v > worst.d) worst = { d: v, part: n };
  }
  if (worst.d < 0) return null;
  const n = Math.round((m.duration / m.ts) * CHECK_FPS);
  return result('loop-seam', m, {
    measured: worst.d,
    limit: L.loopGap,
    over: worst.d > L.loopGap,
    frame: Math.min(n, m.frames.length - 1),
    time: f1.time,
    part: worst.part,
    point: pos(bone(f1, s.bones[worst.part]!)),
    text: `The loop does not close: one cycle on, the ${worst.part} is ${r1(worst.d)} px from where it started (at most ${L.loopGap}), so it jumps at the seam.`,
    fix: { kind: 'motion', text: `Make the loop's last keys meet its first (the ${worst.part} and what carries it).` },
  });
}

/** Every check, in report order (each run on one motion; a check that does not apply returns null). */
const CHECKS: Record<MotionCheck, (s: MotionSubject, m: SampledMotion, L: MotionLimits) => Measured | null> = {
  'face-covered': checkFaceCovered,
  'fist-on-face': checkFistOnFace,
  'hand-hidden': checkHandHidden,
  'weapon-twisted': checkWeaponTwisted,
  'weapon-in-ground': checkWeaponInGround,
  'hit-not-forward': checkHitForward,
  'weapon-behind-arm': (s, m) => checkWeaponBehindArm(s, m),
  'weapon-hangs-wrong': checkWeaponHang,
  'weapon-reverses': checkWeaponReverses,
  'foot-slide': checkFootSlide,
  'foot-in-ground': checkFootInGround,
  'knee-wrong-side': checkKneeSide,
  'leg-locked': checkLegLocked,
  'joint-over-bent': checkJointsBent,
  'mesh-spike': checkMeshSpike,
  'mesh-flipped': checkMeshFlipped,
  'knee-snap': checkKneeSnap,
  'body-pop': checkBodyPop,
  'arm-snap': checkArmSnap,
  'setup-flash': checkSetupFlash,
  'loop-seam': checkLoopSeam,
};

/** The finding for a broken limit. */
export function toFinding(s: Pick<MotionSubject, 'at' | 'origin'>, r: Measured): Finding {
  const box = r.box;
  return {
    code: r.code,
    level: 'fail',
    at: s.at,
    ...(r.part ? { part: r.part } : {}),
    motion: r.motion,
    ...(r.time !== undefined ? { time: r.time } : {}),
    ...(r.frame >= 0 ? { frame: r.frame } : {}),
    ...(r.span ? { span: r.span } : {}),
    ...(r.point ? { point: toDrawing(s, r.point) } : {}),
    ...(box
      ? { box: [box[0] + s.origin[0], s.origin[1] - box[3], box[2] - box[0], box[3] - box[1]] as [number, number, number, number] }
      : {}),
    measured: r.measured,
    limit: r.limit,
    text: r.text,
    fix: r.fix,
  };
}

/** Run the checks on sampled motions of a subject. */
export function checkSampled(s: MotionSubject, motions: readonly SampledMotion[], limits: Partial<MotionLimits> = {}): MotionCheckResult {
  const L = { ...MOTION_LIMITS, ...limits };
  const measures: Measured[] = [];
  const ran = new Set<string>();
  for (const m of motions) {
    for (const code of MOTION_CHECKS) {
      const r = CHECKS[code](s, m, L);
      if (!r) continue;
      ran.add(code);
      measures.push(r);
    }
  }
  return {
    findings: measures.filter((r) => r.over).map((r) => toFinding(s, r)),
    checked: MOTION_CHECKS.filter((c) => ran.has(c)),
    motions: motions.map((m) => m.name),
    measures,
  };
}

/**
 * Check a character's motions frame by frame. `data` is the built character (`createCharacter(rig)`); `rig` is the
 * rig it was built from (a fresh build is made from it when `data` is not given).
 */
export function checkMotions(data: CharacterData | null, rig: RigData, o: MotionCheckOptions = {}): MotionCheckResult {
  const d = data ?? createCharacter(rig);
  const names = o.motions ?? MOTION_NAMES.filter((n) => d.animations[n]);
  const s = motionSubject(d, { at: o.at ?? rig.name, ...(o.atlas ? { atlas: o.atlas } : {}) });
  return checkSampled(
    s,
    names.map((n) => sampleForCheck(d, n)),
    o.limits,
  );
}
