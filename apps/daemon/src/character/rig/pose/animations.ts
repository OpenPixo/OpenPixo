/**
 * The standard motions (standby, move, attack as a slash or a cast, hurt, dash, hop) and the weapon track a
 * slash is fitted to. Keys are offsets from each character's own drawn pose, so the same motion plays on any
 * character. Ported from the prototype's `buildAnimations` and `retargetWeapon`, then retimed after Spine's official
 * examples and chibi battle games (see the rig motion study):
 * - standby breathes: the body rises in a third of the loop and settles slowly, the chest tilts, the arms swing with
 *   the forearm and hand following, and the head trails the chest by a quarter second;
 * - move is a bouncy chibi hop walk: short quick steps, the body squashing on landing and stretching as it leaves,
 *   the big head landing a frame or two late;
 * - an attack is a short anticipation with a crouch, a strike of a few frames that eases out into the impact (the
 *   `hit` or `cast` event, where the player freezes both fighters for a hit-stop), and a quick recovery; the body
 *   turns more than 40 degrees and leads, the weapon arm whips after it, the head lags by two frames;
 * - a hurt starts on its big lean-back and knocks the character back (root motion, mostly in the first frames).
 * Standing and walking keep the knees a little bent (the hips sit lower by what each character's legs need), and the
 * weapon track moves through its keys with continuous speed.
 */

import type { BoneRow, Point, RigData } from '../types.js';
import { legReach } from './ik.js';
import { DEG, angUp, clamp, norm180, sampleKeys, type Curve, type Key } from './math.js';

export type TimelineType = 'rotate' | 'translate' | 'scale';

export interface Timeline {
  type: TimelineType;
  /** Bone index. */
  index: number;
  keys: Key[];
}

export interface AnimEvent {
  t: number;
  name: string;
}

/** A time window in seconds of the motion, ends included. */
export type Window = [number, number];

/**
 * One key of a weapon track: wrist angle around the shoulder, reach in arm lengths and weapon angle (degrees, y up,
 * facing the foe). The track is at rest on a key unless `pass` says it moves through it (see `sampleTrack`).
 */
export interface TrackKey {
  t: number;
  a: number;
  r: number;
  w: number;
  pass?: boolean;
}

export interface WeaponTrack {
  keys: TrackKey[];
  /** Arm length (shoulder to elbow to wrist) in drawing pixels. */
  L: number;
  /** The fitted wind-up and impact angles, and whether the fist sweeps under the head. */
  fit: { aW: number; aI: number; under: boolean };
}

/** An attack's beats, motion seconds: the weapon wound up, the impact (the hit event), the motion's end. */
export interface Beats {
  windup: number;
  impact: number;
  end: number;
}

export interface Animation {
  name: string;
  duration: number;
  /** Keys by `bone|type`, as built. */
  tl: Record<string, Key[]>;
  timelines: Timeline[];
  events: AnimEvent[];
  timeScale?: number;
  /** Move: drawing pixels a second the feet cover. */
  groundSpeed?: number;
  /** Draw order windows (see `drawList`). */
  swing?: Window;
  face?: Window;
  behind?: Window;
  front?: Window;
  /** The impact, motion seconds: the hit-stop holds the body here (a window of no width; see `Beats`). */
  hold?: Window;
  weaponTrack?: WeaponTrack;
  /** Attack only: anticipation, strike and recovery. */
  beats?: Beats;
  /** Attack only: how hard it hits (1 an ordinary hit), which sets the hit-stop and the knockback. */
  strength?: number;
  /** The motion places the weapon arm itself (its springs give way while it plays). */
  armHeld?: boolean;
  /**
   * Root motion: how far the whole character travels, keyed in shares of `rootScale` (the hurt's knockback, x toward
   * the foe). Players move the character by it; the springs feel it.
   */
  root?: Key[];
  /** Leaves fading afterimages while it plays and the character travels. */
  ghost?: boolean;
}

export const MOTION_NAMES = ['standby', 'move', 'attack', 'hurt', 'dash', 'hop'] as const;
export type MotionName = (typeof MOTION_NAMES)[number];

interface PoseSpec {
  r?: number;
  x?: number;
  y?: number;
  sx?: number;
  sy?: number;
}

function newAnim(duration: number, extra: Partial<Animation> = {}): Animation {
  return { name: '', duration, tl: {}, timelines: [], events: [], ...extra };
}

function key(an: Animation, bone: string, type: TimelineType, t: number, a: number, b: number | undefined, c: Curve | string | undefined): void {
  const k = `${bone}|${type}`;
  const list = an.tl[k] ?? (an.tl[k] = []);
  list.push({ t, a, b: b ?? (type === 'scale' ? 1 : 0), c });
}

function sampled(an: Animation, n: number, fn: (ph: number) => Record<string, PoseSpec>): Animation {
  for (let i = 0; i <= n; i++) {
    const ph = i / n;
    const t = ph * an.duration;
    const pose = fn(ph % 1);
    for (const bone in pose) {
      const p = pose[bone]!;
      if ('r' in p) key(an, bone, 'rotate', t, p.r!, undefined, undefined);
      if ('x' in p || 'y' in p) key(an, bone, 'translate', t, p.x || 0, p.y || 0, undefined);
      if ('sx' in p || 'sy' in p) key(an, bone, 'scale', t, p.sx ?? 1, p.sy ?? 1, undefined);
    }
  }
  return an;
}

/** rotate rows: [t, angle, curve?]; translate and scale rows: [t, a, b, curve?]. */
type Row = (number | string)[];

function keyed(an: Animation, type: TimelineType, spec: Record<string, Row[]>): Animation {
  for (const bone in spec) {
    for (const k of spec[bone]!) {
      const c = (type === 'rotate' ? k[2] : k[3]) as string | undefined;
      key(an, bone, type, k[0] as number, k[1] as number, type === 'rotate' ? 0 : (k[2] as number), c);
    }
  }
  return an;
}

/**
 * A walking foot's offset from where it was drawn at phase `ph`: planted and sliding back for the `stance` share of the
 * cycle, then a swing forward. The swing leaves and lands at the stance speed (a quintic Hermite with those end slopes:
 * the foot peels back a little before it swings) and its lift and turn start and end at rest and unaccelerated, so the foot never jolts
 * at lift-off or touch-down.
 */
function footCycle(ph: number, stride: number, lift: number, stance: number): { x: number; y: number; r: number } {
  ph = ((ph % 1) + 1) % 1;
  if (ph < stance) return { x: stride - 2 * stride * (ph / stance), y: 0, r: 0 };
  const u = (ph - stance) / (1 - stance);
  const m = (-2 * stride * (1 - stance)) / stance; // the stance speed, per unit of swing
  const u3 = u * u * u;
  const u4 = u3 * u;
  const u5 = u4 * u;
  // quintic Hermite: stance speed and no acceleration at both ends
  const x = (1 - 10 * u3 + 15 * u4 - 6 * u5) * -stride + (u - 6 * u3 + 8 * u4 - 3 * u5) * m + (-4 * u3 + 7 * u4 - 3 * u5) * m + (10 * u3 - 15 * u4 + 6 * u5) * stride;
  const sn = Math.sin(Math.PI * u);
  return { x, y: lift * sn * sn * sn, r: -36 * Math.sin(2 * Math.PI * u) * sn * sn };
}

/** A leg as the IK sees it: where the thigh starts relative to the hip joint, where the ankle is, and the two lengths. */
interface LegShape {
  /** Thigh start minus hip joint, character space (y up). */
  th: Point;
  /** Ankle, character space. */
  an: Point;
  l1: number;
  l2: number;
  hip: Point;
  /** Foot length (ankle to toe), drawing pixels. */
  foot: number;
}

function legShapes(R: RigData): LegShape[] {
  const row = (n: string): BoneRow | undefined => R.bones.find((b) => b[0] === n);
  const O = R.joints.root;
  const hipRow = row('hip');
  if (!O || !hipRow) return [];
  const W = (p: readonly number[]): Point => [p[0]! - O[0], O[1] - p[1]!];
  const hip = W(hipRow[2]);
  const out: LegShape[] = [];
  for (const s of ['N', 'F']) {
    const a = row('leg' + s + '1');
    const b = row('leg' + s + '2');
    if (!a?.[3] || !b?.[3]) continue;
    const th = W(a[2]);
    const ft = row('foot' + s);
    const foot = ft?.[3] ? Math.hypot(ft[3][0] - ft[2][0], ft[3][1] - ft[2][1]) : 0;
    out.push({ th: [th[0] - hip[0], th[1] - hip[1]], an: W(b[3]), l1: Math.hypot(a[3][0] - a[2][0], a[3][1] - a[2][1]), l2: Math.hypot(b[3][0] - b[2][0], b[3][1] - b[2][1]), hip, foot });
  }
  return out;
}

/** A body pose to check the legs against: hip offset and turn, and per leg the foot target's offset (null: not checked). */
interface StancePose {
  x: number;
  y: number;
  r: number;
  feet: (Point | null)[];
}

/**
 * How much lower the hips must sit (drawing pixels) so every foot in these poses is reached with the knee bent at least
 * a little: within the leg's firm reach (`legReach().knee`), never in the soft zone where the foot would lag and the
 * knee would stiffen. Chibi legs are drawn nearly straight, so a standing or walking body at its drawn height would
 * lock them.
 */
function stanceDrop(legs: readonly LegShape[], poses: readonly StancePose[]): number {
  const over = (drop: number): boolean =>
    poses.some((p) =>
      legs.some((g, k) => {
        const f = p.feet[k];
        if (!f) return false;
        const c = Math.cos(p.r * DEG);
        const sn = Math.sin(p.r * DEG);
        const tx = g.hip[0] + p.x + g.th[0] * c - g.th[1] * sn;
        const ty = g.hip[1] + p.y - drop + g.th[0] * sn + g.th[1] * c;
        return Math.hypot(g.an[0] + f[0] - tx, g.an[1] + f[1] - ty) > legReach(g.l1, g.l2).knee;
      }),
    );
  let drop = 0;
  while (drop < 200 && over(drop)) drop += 0.5;
  return drop;
}

/**
 * Where along the ground (x offset from where the foot was drawn) a foot at height `y` must go, nearest to `x`, so the
 * leg reaches it within its firm reach with the hips at `p`: a lunge drags the back foot after the body instead of
 * stretching the leg past straight.
 */
function footInReach(g: LegShape | undefined, p: { x: number; y: number; r?: number }, y: number, x: number): number {
  if (!g) return x;
  const r = (p.r ?? 0) * DEG;
  const tx = g.hip[0] + p.x + g.th[0] * Math.cos(r) - g.th[1] * Math.sin(r);
  const ty = g.hip[1] + p.y + g.th[0] * Math.sin(r) + g.th[1] * Math.cos(r);
  const dy = g.an[1] + y - ty;
  const k = legReach(g.l1, g.l2).knee;
  const half = Math.sqrt(Math.max(0, k * k - dy * dy));
  return clamp(x, tx - g.an[0] - half, tx - g.an[0] + half);
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' ? v : fallback);

/** A smooth periodic bump: 1 at `at`, falling to 0 at `w` away (phase units, wrapping at 1). */
function bump(ph: number, at: number, w: number): number {
  let d = Math.abs(ph - at) % 1;
  if (d > 0.5) d = 1 - d;
  return d >= w ? 0 : (1 + Math.cos((Math.PI * d) / w)) / 2;
}

/**
 * A periodic rise and fall, 0 at phase 0, 1 at `peak`, back to 0 at 1: two half cosines, so it rises in `peak` of
 * the loop and settles over the rest with no kink (velocity zero at both turns).
 */
function riseFall(ph: number, peak: number): number {
  const p = ((ph % 1) + 1) % 1;
  return p < peak ? (1 - Math.cos((Math.PI * p) / peak)) / 2 : (1 + Math.cos((Math.PI * (p - peak)) / (1 - peak))) / 2;
}

/** Leg length (thigh and shin, drawing pixels) the walk's 46 px stride and 34 px lift were made for. */
const WALK_LEG = 360;
/**
 * Kept for older callers: the impact used to be held inside the motion for this long. The hold is now the player's
 * hit-stop (see `HitInfo`), so motions no longer hold.
 */
export const HOLD = 0;
/**
 * Beats of a slash and of a cast, motion seconds (before the character's own speed): the body reaches its wind-up
 * first (`body`), the weapon is cocked (`cocked`) and held a frame or two (the wind-up turns the swing round, so it
 * comes to rest there), the strike leaves at `windup` and eases out into the impact; the body overshoots into its
 * follow-through (`follow`) and the weapon is back at rest by `back`.
 */
export const SLASH: Beats & { body: number; cocked: number; follow: number; back: number } = { body: 0.07, cocked: 0.075, windup: 0.11, impact: 0.165, follow: 0.23, back: 0.4, end: 0.43 };
export const CAST: Beats & { body: number; cocked: number; follow: number } = { body: 0.07, cocked: 0.075, windup: 0.11, impact: 0.17, follow: 0.24, end: 0.43 };
/** Standby loop, seconds. */
export const STANDBY_LOOP = 1.25;
/** How far the body rises breathing (share of the height), and the head's delay behind the chest, seconds. */
export const BREATH_RISE = 0.0105;
export const HEAD_LAG = 0.24;
/** Walk cycle (two steps), seconds; how high each step bounces the body top (share of the height). */
export const WALK_CYCLE = 0.48;
export const WALK_BOUNCE = 0.009;
/**
 * How far a walking foot is drawn in from where the picture put it, toward under its own hip (share of that gap): the
 * design's wide three-quarter stance kept while walking reads as a low fencing lunge, so the walk steps under the body.
 */
export const WALK_NARROW = 0.5;
/** Hurt: length, seconds, and how long the knockback takes (70% of it in the first three frames). */
export const HURT_LEN = 0.4;
export const KNOCKBACK_TIME = 0.3;

/** Build the standard motions for a rig. `boneIndex` drops keys on bones the rig does not have. */
export function buildAnimations(R: RigData, boneIndex: Record<string, number>): Record<string, Animation> {
  const A: Record<string, Animation> = {};
  const P = R.anim || {};
  const kind = P.attack || 'slash';
  const legs = legShapes(R);
  // the drawing's height, ankles to the top of the head (amplitudes below are shares of it)
  const top = R.joints.headTop;
  const ankles = ['anN', 'anF', 'toN', 'toF'].map((n) => R.joints[n]?.[1]).filter((y): y is number => y !== undefined);
  const height = top && ankles.length ? Math.max(...ankles) - top[1] : 1400;
  // the chest's turn in the drawing: a head offset straight up, written in the chest's own axes
  const chestJ = R.joints.chest;
  const neckJ = R.joints.neck;
  const chestA = (chestJ && neckJ ? angUp(chestJ, neckJ) : 90) * DEG;
  const headUp = (dy: number): PoseSpec => ({ x: dy * Math.sin(chestA), y: dy * Math.cos(chestA) });
  // Standing height: every motion but the walk (which works out its own) keeps the hips this much below the drawing,
  // so the knees are a little bent from the first frame on; added to their hip keys at the end.
  const standDrop = stanceDrop(legs, [{ x: 0, y: 0, r: 0, feet: legs.map((): Point => [0, 0]) }]);

  // --- standby: breathing. The body rises in a third of the loop and settles over the rest; the chest tilts back as
  // it rises; the arms swing out a little, forearm and hand following in turn; the head trails the chest by HEAD_LAG.
  const LOOP = STANDBY_LOOP;
  const rise = BREATH_RISE * height;
  const breath = (ph: number): number => riseFall(ph, 1 / 3); // 0..1
  const w = (ph: number): number => 2 * breath(ph) - 1; // -1..1
  const lag = (s: number): number => s / LOOP;
  A.standby = sampled(newAnim(LOOP), 75, (ph) => {
    const body = rise * breath(ph);
    const headBody = rise * breath(ph - lag(HEAD_LAG));
    return {
      hip: { y: body - rise / 2 },
      spine: { r: 1.0 * w(ph - lag(0.04)) },
      chest: { r: 0.6 * w(ph - lag(0.08)), sx: 1, sy: 1 + 0.012 * breath(ph - lag(0.05)) },
      head: { r: 1.6 * w(ph - lag(HEAD_LAG)), ...headUp(headBody - body) },
      armF1: { r: 5.2 * w(ph - lag(0.08)) }, armF2: { r: 4.5 * w(ph - lag(0.17)) }, handF: { r: 5 * w(ph - lag(0.26)) },
      armN1: { r: 4.2 * w(ph - lag(0.1)) }, armN2: { r: 3.5 * w(ph - lag(0.19)) }, handN: { r: 3 * w(ph - lag(0.28)) },
      tgtN: { x: 0, y: 0, r: 0 }, tgtF: { x: 0, y: 0, r: 0 },
    };
  });

  // --- move: a bouncy chibi walk. Body up and legs swinging from the hip, knees a little bent: the hips sit just low
  // enough that a leg never locks straight (see stanceDrop); short legs take proportionally shorter, lower steps.
  // Each step bounces: lowest just after the foot lands (the body squashes), highest as the body passes over the foot
  // (it stretches on the way up); the head lands a frame and a half late and nods.
  const legLen = legs.length ? legs.reduce((a, g) => a + g.l1 + g.l2, 0) / legs.length : WALK_LEG;
  const step = Math.min(1, legLen / WALK_LEG);
  // The other motions move the hips and feet (the attack's crouch, lunge and step, the hurt's lean-back, the dash and
  // the hop) by this share of their keyed pixels: the square of the walk's, since a leg half as long reaches half as
  // far and, its knee and ankle as thick as anyone's, bends only about half as far before its outline folds. The same
  // pixels bent the brute's stubby legs (0.58 of WALK_LEG) about 70 degrees at knee and ankle at once, and his boots and
  // baggy trousers, drawn round a shin shorter than they are thick, tore and folded over (2026-12-07). Legs of
  // WALK_LEG or longer move by the keyed pixels.
  const low = step * step;
  const S = 38 * step;
  const LIFT = 32 * step;
  const ST = 0.5;
  const D = WALK_CYCLE;
  // the hips bounce a little less on short legs (their knees would snap); the squash and stretch above keeps the body's
  // bounce in range
  const hop = WALK_BOUNCE * height * (0.7 + 0.3 * step);
  // per step (s: 0 at a foot's landing): lowest at 0.12, highest at 0.59
  const shape = (s: number): number => {
    const p = (((s - 0.12) % 1) + 1) % 1;
    return riseFall(p, 0.47);
  };
  // stretch while rising, a little while falling, squash just after landing (spine scale along it; width keeps volume)
  const squash = (s: number): number => 0.02 * bump(s, 0.38, 0.3) + 0.006 * bump(s, 0.86, 0.2) - 0.025 * bump(s, 0.1, 0.24);
  const HEAD_LATE = 0.03 / (D / 2); // step phase
  const spineLen = (() => {
    const hipJ = R.joints.hip;
    return hipJ && neckJ ? Math.hypot(neckJ[0] - hipJ[0], neckJ[1] - hipJ[1]) : 0.3 * height;
  })();
  const bob = (ph: number): number => hop * shape((2 * ph) % 1);
  const lift = (ph: number): number => bob(ph) + spineLen * squash((2 * ph) % 1);
  // each foot steps under its own hip instead of where the wide drawn stance put it
  const under = legs.map((g) => WALK_NARROW * (g.hip[0] + g.th[0] - g.an[0]));
  const foot = (ph: number, k = 0): Point => {
    const c = footCycle(ph, S, LIFT, ST);
    return [c.x + (under[k] ?? 0), c.y];
  };
  // a swinging foot turns only as far as its lift lets it: a long foot just off the ground would dip its toe (or heel)
  // into it
  const footTurn = (c: { y: number; r: number }, g: LegShape | undefined): number => {
    const most = g?.foot ? Math.asin(Math.min(1, c.y / g.foot)) / DEG : 90;
    return clamp(c.r * 0.3, -most, most);
  };
  // only the planted feet set the hips' height, so the leg standing under the body is nearly straight (a walk that keeps
  // every foot in easy reach, lifted ones too, sinks into a half squat). A lifted foot far behind may ask for more than
  // the leg reaches: the soft IK eases it in, so the knee does not lock or jolt.
  const planted = (p: Point): Point | null => (p[1] > 0.5 ? null : p);
  const walkDrop = stanceDrop(legs, Array.from({ length: 96 }, (_, i) => ({ x: 0, y: bob(i / 96), r: -1, feet: [planted(foot(i / 96, 0)), planted(foot(i / 96 + 0.5, 1))] })));
  A.move = sampled(newAnim(D, { groundSpeed: (2 * S) / (ST * D) }), 66, (ph) => {
    const n = footCycle(ph, S, LIFT, ST);
    const f = footCycle(ph + 0.5, S, LIFT, ST);
    const c = Math.cos(2 * Math.PI * ph);
    const s = (2 * ph) % 1;
    const sq = squash(s);
    const fwd = (1 + c) / 2;
    const late = lift(ph - HEAD_LATE / 2) - lift(ph);
    const land = bump(s, 0.18, 0.2);
    return {
      hip: { y: bob(ph) - walkDrop, x: 0, r: -1 },
      // upright: a light lean into the walk, the head level with a small nod on each landing
      spine: { r: -2.5, sx: 1 + sq, sy: 1 / (1 + sq) },
      chest: { r: -1.5, sx: 1, sy: 1 },
      head: { r: 2.5 - 2 * land, ...headUp(late) },
      tgtN: { x: n.x + (under[0] ?? 0), y: n.y, r: footTurn(n, legs[0]) }, tgtF: { x: f.x + (under[1] ?? 0), y: f.y, r: footTurn(f, legs[1]) },
      // the free arm swings small and stays bent, hanging by the body (a wide swing reads as reaching for something)
      armF1: { r: 15 * c, sx: 1, sy: 1 }, armF2: { r: 14 + 8 * fwd }, armN1: { r: 6 - 4 * c }, armN2: { r: 6 }, handN: { r: 4 },
    };
  });
  A.move.events.push({ t: 0, name: 'step' }, { t: D / 2, name: 'step' });

  let attack: Animation;
  const strength = num(P.hitStrength, 1 / num(P.speed, 1));
  if (kind === 'slash') {
    // Diagonal slash. The weapon arm follows a weapon track (see retargetWeapon); these keys move the body. The body
    // leads: it crouches and turns back to its wind-up two frames before the weapon, then turns through the impact into
    // the follow-through while the weapon whips after it. The impact eases out to rest (the hit-stop holds it there).
    const { body: WB, impact: I, follow: F, end: END } = SLASH;
    const HL = 0.03; // the head lags the body by two frames
    attack = newAnim(END, { swing: [0.03, SLASH.back], face: [0.02, 0.38], hold: [I, I], beats: { windup: SLASH.windup, impact: I, end: END }, strength, armHeld: true });
    keyed(attack, 'rotate', {
      armF1: [[0, 0, 'ease'], [WB + 0.02, 36, 'ease'], [I, -46, 'linear'], [F, -52, 'ease'], [END, 0]],
      armF2: [[0, 0, 'ease'], [WB + 0.02, 24, 'ease'], [I, 10, 'linear'], [F, 14, 'ease'], [END, 0]],
      hip: [[0, 0, 'ease'], [WB, 1.5, 'ease'], [I, -3, 'linear'], [F, -3.5, 'ease'], [END, 0]],
      spine: [[0, 0, 'ease'], [WB, 9, 'ease'], [I, -9, 'linear'], [F, -13.5, 'ease'], [END, 0]],
      chest: [[0, 0, 'ease'], [WB, 6, 'ease'], [I, -6.5, 'linear'], [F, -9, 'ease'], [END, 0]],
      head: [[0, 0, 'ease'], [WB + HL, -7, 'ease'], [I + HL, 9, 'linear'], [F + HL, 11, 'ease'], [END, 0]],
    });
    keyed(attack, 'scale', {
      chest: [[0, 1, 1, 'ease'], [WB, 0.93, 1.03, 'ease'], [I, 1.07, 0.99, 'linear'], [F, 1.06, 0.99, 'ease'], [END, 1, 1]],
      armF1: [[0, 1, 1, 'ease'], [WB, 1.05, 1, 'ease'], [I, 0.9, 1, 'linear'], [F, 0.9, 1, 'ease'], [END, 1, 1]],
    });
    const lunge = { x: 62 * low, y: -50 * low };
    const crouch = { x: -20 * low, y: -30 * low };
    const follow = { x: 68 * low, y: -52 * low };
    keyed(attack, 'translate', {
      hip: [[0, 0, 0, 'ease'], [WB, crouch.x, crouch.y, 'ease'], [I, lunge.x, lunge.y, 'linear'], [F, follow.x, follow.y, 'ease'], [END, 0, 0]],
      // the front foot lifts on the wind-up and lands just before the impact; it steps back during the recovery
      tgtF: [[0, 0, 0, 'ease'], [WB + 0.02, 34 * low, 22 * low, 'ease'], [I - 0.01, 80 * low, 0, 'linear'], [F + 0.03, 80 * low, 0, 'ease'], [0.34, 34 * low, 12 * low, 'ease'], [END, 0, 0]],
      // the back foot slides in a little, and further if the lunge would stretch that leg past its reach; keyed on the
      // hip's own keys and curves, so it keeps pace with the body in between
      tgtN: [
        [0, 0, 0, 'ease'],
        [WB, footInReach(legs[0], { x: crouch.x, y: crouch.y - standDrop }, 0, 0), 0, 'ease'],
        [I, footInReach(legs[0], { x: lunge.x, y: lunge.y - standDrop }, 0, 12), 0, 'linear'],
        [F, footInReach(legs[0], { x: follow.x, y: follow.y - standDrop }, 0, 14), 0, 'ease'],
        [END, 0, 0],
      ],
    });
    attack.events.push({ t: I, name: 'hit' });
  } else {
    // cast: draw the weapon back, thrust it at the foe, a bolt leaves its tip
    const { body: WB, impact: I, follow: F, end: END } = CAST;
    const HL = 0.03;
    attack = newAnim(END, { face: [0.02, 0.38], behind: [0.05, 0.38], hold: [I, I], beats: { windup: CAST.windup, impact: I, end: END }, strength, armHeld: true }); // the raised staff stays behind the head
    const castArm = num(P.castArm, 96);
    const castHand = num(P.castHand, -40);
    // the weapon arm's own keys come from the character's hold (see retargetWeapon): these stand only for a rig whose
    // hand is drawn with its weapon
    keyed(attack, 'rotate', {
      armN1: [[0, 0, 'ease'], [CAST.cocked, -26, 'linear'], [CAST.windup, -26, 'snap'], [I, castArm, 'linear'], [F, castArm + 2, 'ease'], [END, 0]],
      armN2: [[0, 0, 'ease'], [CAST.cocked, 32, 'linear'], [CAST.windup, 32, 'snap'], [I, -10, 'linear'], [F, -11, 'ease'], [END, 0]],
      handN: [[0, 0, 'ease'], [CAST.cocked, 10, 'linear'], [CAST.windup, 10, 'snap'], [I, castHand, 'linear'], [F, castHand, 'ease'], [END, 0]],
      armF1: [[0, 0, 'ease'], [WB + 0.02, 34, 'ease'], [I, 62, 'linear'], [F, 66, 'ease'], [END, 0]],
      armF2: [[0, 0, 'ease'], [WB + 0.02, 10, 'ease'], [I, 30, 'linear'], [F, 32, 'ease'], [END, 0]],
      // leaning back lowers the back shoulder and the staff with it: a small lean back, a big lean in
      hip: [[0, 0, 'ease'], [WB, 1, 'ease'], [I, -3, 'linear'], [F, -3.5, 'ease'], [END, 0]],
      spine: [[0, 0, 'ease'], [WB, 7, 'ease'], [I, -12, 'linear'], [F, -14, 'ease'], [END, 0]],
      chest: [[0, 0, 'ease'], [WB, 3, 'ease'], [I, -5, 'linear'], [F, -6, 'ease'], [END, 0]],
      head: [[0, 0, 'ease'], [WB + HL, -6, 'ease'], [I + HL, 7, 'linear'], [F + HL, 8, 'ease'], [END, 0]],
    });
    keyed(attack, 'scale', {
      chest: [[0, 1, 1, 'ease'], [WB, 0.93, 1.03, 'ease'], [I, 1.06, 1, 'linear'], [F, 1.05, 1, 'ease'], [END, 1, 1]],
      armN1: [[0, 1, 1, 'ease'], [CAST.windup, 1, 1, 'snap'], [I, 1.08, 1.03, 'linear'], [F, 1.08, 1.03, 'ease'], [END, 1, 1]],
    });
    keyed(attack, 'translate', {
      hip: [[0, 0, 0, 'ease'], [WB, -14 * low, -6 * low, 'ease'], [I, 30 * low, -22 * low, 'linear'], [F, 34 * low, -24 * low, 'ease'], [END, 0, 0]],
      tgtF: [[0, 0, 0, 'ease'], [WB + 0.02, 20 * low, 18 * low, 'ease'], [I - 0.01, 40 * low, 0, 'linear'], [F + 0.04, 40 * low, 0, 'ease'], [END, 0, 0]],
    });
    attack.events.push({ t: I, name: 'cast' });
  }
  attack.timeScale = num(P.speed, 1);
  retargetWeapon(attack, R);
  A.attack = attack;

  // --- hurt: the first frame is already the big lean-back (the player shows it in the hit-stop, flashing and shaking),
  // it recoils a little further, then eases back. The knockback is root motion: 70% of it in the first three frames.
  const hurt = newAnim(HURT_LEN, { face: [0, HURT_LEN - 0.04], root: [{ t: 0, a: 0, b: 0, c: 'kick' }, { t: KNOCKBACK_TIME, a: -1, b: 0 }] });
  const R1 = 0.07;
  keyed(hurt, 'rotate', {
    hip: [[0, 3, 'out'], [R1, 4, 'ease'], [HURT_LEN, 0]],
    spine: [[0, 14, 'out'], [R1, 17, 'ease'], [HURT_LEN, 0]], chest: [[0, 8, 'out'], [R1, 10, 'ease'], [HURT_LEN, 0]], head: [[0, 13, 'out'], [R1 + 0.03, 21, 'ease'], [HURT_LEN, 0]],
    armN1: [[0, 16, 'out'], [R1, 21, 'ease'], [HURT_LEN, 0]], armF1: [[0, 26, 'out'], [R1, 34, 'ease'], [HURT_LEN, 0]], armF2: [[0, 20, 'out'], [R1, 28, 'ease'], [HURT_LEN, 0]],
  });
  keyed(hurt, 'translate', { hip: [[0, -26 * low, -14 * low, 'out'], [R1, -34 * low, -18 * low, 'ease'], [HURT_LEN, 0, 0]] });
  keyed(hurt, 'scale', { chest: [[0, 0.94, 1.02, 'out'], [R1, 0.92, 1.03, 'ease'], [HURT_LEN, 1, 1]] });
  A.hurt = hurt;

  // Held poses for crossing the field: a low forward dash in (leaving afterimages), a tucked hop back. The crossfade
  // does the motion; the springs swing with the travel the player feeds in.
  const hold = (pose: Record<string, PoseSpec>, extra: Partial<Animation> = {}): Animation => sampled(newAnim(0.5, extra), 1, () => pose);
  A.dash = hold(
    {
      hip: { y: -34 * low, x: 14 * low, r: -4 }, spine: { r: -16 }, chest: { r: -6 }, head: { r: 16 }, armN1: { r: 32 }, armN2: { r: 24 }, handN: { r: 12 }, armF1: { r: -42, sx: 0.94, sy: 1 }, armF2: { r: 34 },
      tgtN: { x: -80 * low, y: 46 * low, r: -22 }, tgtF: { x: 70 * low, y: 18 * low, r: -8 },
    },
    { ghost: true },
  );
  A.hop = hold({
    hip: { y: -12 * low }, spine: { r: 7 }, chest: { r: 4 }, head: { r: -5 }, armN1: { r: -12 }, armF1: { r: 36 }, armF2: { r: 26 },
    tgtN: { x: -10 * low, y: 80 * low, r: 14 }, tgtF: { x: 10 * low, y: 56 * low, r: 10 },
  });

  for (const n in A) {
    const an = A[n]!;
    an.name = n;
    if (n !== 'move') {
      const hip = an.tl['hip|translate'] ?? (an.tl['hip|translate'] = [{ t: 0, a: 0, b: 0 }]);
      for (const k of hip) k.b -= standDrop;
    }
  }
  // Every motion keys every bone|channel any motion keys (at rest where it has nothing to say), so a crossfade blends
  // to the rest pose instead of holding the old motion's value until the fade ends and then snapping. The palm-held
  // weapon is left alone: a motion that does not key it lets it hang.
  const all = new Set<string>();
  for (const n in A) for (const k of Object.keys(A[n]!.tl)) if (!k.startsWith('weapon|')) all.add(k);
  for (const n in A) {
    const an = A[n]!;
    for (const k of all) {
      if (an.tl[k]) continue;
      const type = k.split('|')[1] as TimelineType;
      an.tl[k] = [{ t: 0, a: type === 'scale' ? 1 : 0, b: type === 'scale' ? 1 : 0 }];
    }
  }
  for (const n in A) {
    const an = A[n]!;
    an.timelines = [];
    for (const [k, keys] of Object.entries(an.tl)) {
      const [bone, type] = k.split('|') as [string, TimelineType];
      keys.sort((a, b) => a.t - b.t);
      const index = boneIndex[bone];
      if (index !== undefined) an.timelines.push({ type, index, keys });
    }
  }
  return A;
}

function joint(R: RigData, name: string): Point {
  const j = R.joints[name];
  if (!j) throw new Error(`rig "${R.name}" has no joint "${name}"`);
  return j;
}

/** Bounds of the head picture (hair and all) in drawing pixels, from its mesh outline: x0, y0, x1, y1. */
export function headBox(R: RigData): [number, number, number, number] | null {
  const hp = (R.parts || []).find((p) => p.name === 'head');
  if (!hp) return null;
  const b: [number, number, number, number] = [1e9, 1e9, -1e9, -1e9];
  for (let i = 0; i < hp.verts.length; i += 2) {
    const x = hp.verts[i]!;
    const y = hp.verts[i + 1]!;
    b[0] = Math.min(b[0], x);
    b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x);
    b[3] = Math.max(b[3], y);
  }
  return b;
}

/**
 * Whether the gripping fist is clear of the head picture with the wrist at angle `a` (degrees around the near
 * shoulder, y up) and reach `r` (arm lengths), in the drawn pose.
 */
export function fistClear(R: RigData): (a: number, r: number) => boolean {
  const shN = joint(R, 'shN');
  const elN = joint(R, 'elN');
  const wrN = joint(R, 'wrN');
  const haN = joint(R, 'haN');
  const L = Math.hypot(elN[0] - shN[0], elN[1] - shN[1]) + Math.hypot(wrN[0] - elN[0], wrN[1] - elN[1]);
  const box = headBox(R);
  const fist = 1.9 * Math.hypot(haN[0] - wrN[0], haN[1] - wrN[1]);
  return (a: number, r: number): boolean => {
    const x = shN[0] + Math.cos(a * DEG) * r * L;
    const y = shN[1] - Math.sin(a * DEG) * r * L;
    return !box || x + fist < box[0] || x - fist > box[2] || y + fist < box[1] || y - fist > box[3];
  };
}

/**
 * Fit the weapon arm's attack to this character. A cast is keyed on the arm bones from the character's own hold;
 * a slash gets a weapon track instead (the arm reaches it by IK at run time, see `weaponIK`).
 */
export function retargetWeapon(an: Animation, R: RigData): void {
  const drawn = angUp(R.weapon.guard, R.weapon.holdTip || R.weapon.tip);
  if ((R.anim || {}).attack === 'cast') {
    // A cast starts from the character's own hold: dip and lean the weapon back, then raise the hand and hold the
    // weapon nearly upright, leaning 20 degrees toward the foe, while the bolt leaves its tip. Turning a staff held
    // upright to point straight ahead would flip the drawn hand and drag the staff across the face.
    const steps: [number, string, number, number, number][] = [
      // t, curve, armN1, armN2, lean: cocked and held a frame or two, snap into the cast, drift on a little, ease out
      [CAST.cocked, 'linear', 8, 4, 100],
      [CAST.windup, 'snap', 8, 4, 100],
      [CAST.impact, 'linear', -35, -12, 70],
      [CAST.follow, 'ease', -36, -12, 68],
    ];
    // Palm hold (the weapon has a bone of its own in the fist): the fist keeps its drawing and the weapon turns in it,
    // so the lean goes on the weapon bone, measured against the body's own turn at that moment (hips, waist, chest).
    const palm = R.bones.some((b) => b[0] === 'weapon');
    const turned = palm ? 'weapon' : 'handN';
    const turnOf = (bone: string): ((t: number) => number) => {
      const k = (an.tl[`${bone}|rotate`] ?? []).slice().sort((x, y) => x.t - y.t);
      return (t: number): number => (palm && k.length ? sampleKeys(k, t, { a: 0, b: 0 }).a : 0);
    };
    const body = [turnOf('hip'), turnOf('spine'), turnOf('chest')];
    const bodyAt = (t: number): number => body.reduce((a, f) => a + f(t), 0);
    const keys: Record<string, Key[]> = { armN1: [], armN2: [], [turned]: [] };
    for (const b of Object.keys(keys)) keys[b]!.push({ t: 0, a: 0, b: 0, c: 'ease' });
    for (const [t, c, a1, a2, lean] of steps) {
      keys.armN1!.push({ t, a: a1, b: 0, c });
      keys.armN2!.push({ t, a: a2, b: 0, c });
      keys[turned]!.push({ t, a: norm180(lean - drawn) - a1 - a2 - bodyAt(t), b: 0, c });
    }
    for (const b of Object.keys(keys)) {
      keys[b]!.push({ t: CAST.end, a: 0, b: 0 });
      an.tl[b + '|rotate'] = keys[b]!;
    }
    if (palm) delete an.tl['handN|rotate'];
    return;
  }
  // A slash is not keyed on the arm bones at all: a weapon track says where the wrist goes (angle around the shoulder
  // and reach in arm lengths) and where the weapon points, and the arm reaches there by IK. Every character then
  // swings the same path whatever angle its arm and weapon were drawn at.
  for (const b of ['armN1', 'armN2', 'handN']) {
    delete an.tl[b + '|rotate'];
    delete an.tl[b + '|scale'];
  }
  const shN = joint(R, 'shN');
  const elN = joint(R, 'elN');
  const wrN = joint(R, 'wrN');
  const haN = joint(R, 'haN');
  const L = Math.hypot(elN[0] - shN[0], elN[1] - shN[1]) + Math.hypot(wrN[0] - elN[0], wrN[1] - elN[1]);
  const rest = { a: angUp(shN, wrN), r: Math.hypot(wrN[0] - shN[0], wrN[1] - shN[1]) / L, w: drawn };
  // The gripping fist stays off the head picture the whole swing. The path is fitted per character: wind up to the
  // first place behind the head where the fist shows, cut to the first place in front where it clears the chin, and
  // between them go over the top only if that clears the head too; otherwise the fist sweeps under (back, down,
  // forward) while the weapon still goes over the top.
  // (The body's turn into the strike can still bring the face onto the fist: `fitFistOffFace` checks the posed impact.)
  const fistOK = fistClear(R);
  let aW = 128;
  while (aW < 240 && !fistOK(aW, 0.92)) aW += 2;
  let aI = -20;
  while (aI > -76 && !fistOK(aI, 0.98)) aI -= 2;
  aI -= 4; // a little margin under the chin
  const arcClear = (to: number): number => {
    let n = 0;
    for (let k = 0; k <= 24; k++) n += fistOK(aW + ((to - aW) * k) / 24, 0.92 + (0.06 * k) / 24) ? 1 : 0;
    return n;
  };
  const aEnd = arcClear(aI) >= arcClear(aI + 360) ? aI : aI + 360; // over the top, or under
  const wW = clamp(186 - (aW - 128) * 0.8, 140, 186); // laid well back; a low wind-up raises the weapon instead
  // The weapon whips from the wind-up into the impact in a few frames and eases out to rest there (the player's
  // hit-stop holds it), then follows through.
  const { cocked: TC, windup: TW, impact: TI, back: TB, end: TE } = SLASH;
  const hit = { a: aEnd, r: 0.98, w: -8 }; // impact: fist in front below the chin, weapon level with the foe's chest
  const path: TrackKey[] = [
    { t: TC, a: aW, r: 0.92, w: wW }, // wound up: fist behind the head where it shows, weapon laid back
    { t: TW, a: aW, r: 0.92, w: wW }, // held for a frame or two: the swing turns round here
    { t: TW + 0.55 * (TI - TW), a: aW + 0.4 * (aEnd - aW), r: 0.95, w: 116, pass: true }, // weapon still leaning back, then it whips over
    { t: TI, ...hit },
    // follow through the way the fist was going, arm still reaching: on down over the top; after an under swing the
    // fist would rise into the chin, so it stays nearly put and the weapon carries on
    { t: TI + 0.045, a: aEnd + (aEnd > aW ? 4 : -18), r: 0.96, w: -50 },
    { t: TI + 0.075, a: aEnd + (aEnd > aW ? 3 : -16), r: 0.95, w: -46 },
  ];
  // the wind-up is reached the short way from the drawn hold; every later key is measured from it as written
  const a0 = rest.a + norm180(aW - rest.a) - aW;
  const w0 = rest.w + norm180(wW - rest.w) - wW;
  const keys: TrackKey[] = [{ t: 0, ...rest }, ...path.map((k) => ({ ...k, a: k.a + a0, w: k.w + w0 }))];
  // back to the drawn hold: the short way, unless that would swing the weapon back up past the face; then carry on
  // through the swing (down, behind, up onto the shoulder) the way a heavy weapon would
  const last = keys[keys.length - 1]!;
  const dw = norm180(rest.w - last.w);
  const back = { a: last.a + norm180(rest.a - last.a), r: rest.r, w: last.w + (dw > 90 ? dw - 360 : dw) };
  keys.push({ t: TB, ...back }, { t: TE, ...back });
  an.weaponTrack = { keys, L, fit: { aW, aI, under: aEnd !== aI } };
}
