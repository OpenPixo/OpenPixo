/**
 * Building a playable character from its rig data: bone setup pose, leg IK chains, the standard motions, mesh
 * weights and the weapon's points. Ported from the prototype's `buildChar`, without the GPU texture.
 */

import { MESH_GROW } from '../template.js';
import type { BoneRow, BuiltPart, FaceEllipse, PartSpec, Point, RigData } from '../types.js';
import { buildAnimations, type Animation } from './animations.js';
import { DEG, angUp, clamp, norm180 } from './math.js';
import { chainWeights, segDist, Skeleton, type Bone, type BoneData, type Influence, type MeshData, type SkeletonData } from './skeleton.js';

/** Two-bone leg IK: thigh and shin reach the target bone, the foot copies its turn. Bone indices. */
export interface LegIK {
  hip: number;
  thigh: number;
  shin: number;
  foot: number;
  target: number;
  bend: number;
}

export interface WeaponPoints {
  kind: string;
  /** In the weapon bone's setup space. */
  guard: [number, number];
  tip: [number, number];
  /** Angle of guard -> tip in the weapon bone's space, degrees. */
  angleInHand: number;
}

/** A spring chain (hair, braid, skirt, back): bone indices from root to tip. */
export interface SpringChain {
  group: string;
  idx: number[];
}

/** UV rectangles (u0, v0, u1, v1) of the atlas's fixed regions. */
export type UVRect = [number, number, number, number];

export interface CharacterData extends SkeletonData {
  rig: RigData;
  /**
   * Drawing pixels (y down) to the character's own space: origin under the root joint on the soles (the lowest drawn
   * point of the feet), y up. Ground is y = 0.
   */
  toCharacter: (p: readonly number[]) => [number, number];
  /** How far the soles are above the root joint, drawing pixels (the root joint is not always drawn on the ground). */
  ground: number;
  /** Height of the drawing from the soles to the top of the head, drawing pixels. */
  height: number;
  /** Palm hold: the weapon's turn in the character's space at rest (degrees, y up), kept while no motion moves it. */
  weaponRest?: number;
  /** Palm hold: which way (1 counter-clockwise, -1 clockwise) the weapon turns to lift its low end, and how near the ground (drawing pixels) it starts to. */
  weaponGuard?: { side: number; soft: number };
  ik: LegIK[];
  animations: Record<string, Animation>;
  meshes: MeshData[];
  /** Slot names back to front. */
  slotOrder: string[];
  /** `weapon` for a palm hold (the weapon has its own bone), `handN` when hand and weapon are one picture. */
  weaponBone: string;
  weapon: WeaponPoints;
  /** How far the body reaches forward of the feet (drawing pixels, already 0.8 of it). */
  front: number;
  /** How far the weapon tip reaches at the moment of a level cut. */
  tipReach: number;
  chains: SpringChain[];
  regions: Partial<Record<'white' | 'shadow' | 'glow', UVRect>>;
  /** Knee and elbow helper bones, driven from the joints' bends each frame (`poseHelpers`). */
  helpers: JointHelper[];
  /** The face bone under the head, when the head picture shows a face. */
  face?: FaceRig;
}

function joint(R: RigData, name: string): Point {
  const j = R.joints[name];
  if (!j) throw new Error(`rig "${R.name}" has no joint "${name}"`);
  return j;
}

/**
 * The soles: the lowest point of the parts the feet move (their mesh edge sits MESH_GROW outside the picture), in
 * drawing pixels; the root joint's height when no part is moved by a foot bone.
 */
export function soleY(R: RigData): number {
  const feet = new Set(R.bones.filter((b) => b[0].startsWith('foot')).map((b) => b[0]));
  let low = -Infinity;
  for (const slot of R.slots) {
    if (!slot.bones.some((b) => typeof b === 'string' && feet.has(b))) continue;
    const part = R.parts.find((p) => p.name === slot.name);
    if (!part) continue;
    for (let i = 1; i < part.verts.length; i += 2) low = Math.max(low, part.verts[i]!);
  }
  return Number.isFinite(low) ? low - MESH_GROW : joint(R, 'root')[1];
}

/** Share of a limb's half-thickness at the knee or elbow over which the two bones blend, each side of the joint. */
/** A knee drawn bent past this many degrees the backward way keeps bending that way in the IK (see `buildCharacterData`). */
export const KNEE_SIDE_FROM_DRAWING = 10;
export const JOINT_BLEND = 1;
/**
 * The bend reaches at most this share of the shorter bone along the limb, each side of the joint: well short of the
 * hip, shoulder, ankle and wrist, but wide enough on a short thick limb that the outside of the bend has vertices to
 * curve with (narrower, a stubby arm hinged on one stretched triangle).
 */
export const JOINT_ALONG = 0.45;
/**
 * A limb whose lower bone is shorter than the limb is thick at the joint (the brute's shin, inside a boot as wide as
 * it is tall) bends in its softer upper part: above the joint the bend reaches this share of the upper bone (and at
 * most the limb's half-thickness), below it JOINT_ALONG of the short bone as before. A bend that wide is needed for the
 * inside of a thick joint not to fold over itself, and the cloth above takes it while the boot or cuff keeps its
 * drawing.
 */
export const JOINT_ALONG_UPPER = 0.7;

/** A joint where a limb part meets the next part: vertices near it blend toward the bone across it. */
export interface JointBlend {
  /** The joint, character space. */
  at: [number, number];
  /** Unit vector along the limb at the joint, pointing into this part. */
  into: [number, number];
  /** Blend half-width along the limb, and how far across it the blend reaches. */
  half: number;
  reach: number;
  /** Bone index across the joint. */
  bone: number;
}

/** How a limb part is weighted: its own chain's joint widths, and the joints it shares with other parts. */
export interface LimbWeighting {
  widths?: number[];
  across: JointBlend[];
  /** The knee or elbow this part bends at, and which of its bones the part holds. */
  joint?: LimbJoint;
  holds?: 'both' | 'upper' | 'lower';
}

/**
 * A knee or elbow: the bones on each side, where it is and how wide it bends. Vertices near it follow a helper bone
 * that sits on the joint, turns half as far as the joint bends and stretches across the limb as it bends (the miter of
 * a bent tube), so the inside of a bent knee does not pinch and the outside keeps its volume.
 */
export interface LimbJoint {
  /** `kneeN`, `kneeF`, `elbowN`, `elbowF`: the helper bone's name. */
  name: string;
  upper: number;
  lower: number;
  /** The foot or hand bone after the lower bone. */
  end: number;
  /** The joint, character space (setup). */
  at: [number, number];
  /** Unit vectors along the upper and lower bones (setup). */
  u: [number, number];
  l: [number, number];
  /** Bend half-width along the limb, and how far to the side of a limb part cut at the joint the bend reaches. */
  half: number;
  /** The bend's half-width above the joint, along the upper bone (wider than `half` on a stubby limb: JOINT_ALONG_UPPER). */
  halfUp: number;
  reach: number;
  /** Half-thickness of the limb at the joint. */
  thick: number;
  /**
   * A stiff boot (a leg thicker at the ankle than its shin is long): the shin and foot meet along a line through the
   * ankle instead of each vertex taking the bone it is nearest along. Across a boot that wide the nearest bone changes
   * all at once on the line halfway between the two bones, and the boot tore there at the first turn of the ankle. The
   * foot holds what lies past that halfway line (the instep and toe) or below the ankle across the shin (the heel and
   * the whole sole, which must stay on the ground). `at` is the ankle; `n` the unit normal of the halfway line toward
   * the foot, `down` the shin's direction (character space).
   */
  endCut?: { at: [number, number]; n: [number, number]; down: [number, number] };
}

/** A joint helper bone and what drives it (see `LimbJoint`). Bone indices. */
export interface JointHelper {
  bone: number;
  upper: number;
  lower: number;
  /** The joint's bend in the setup pose, degrees (lower bone's turn minus the upper bone's). */
  rest: number;
  /** The helper's local turn in the setup pose (`share` of the setup bend), degrees. */
  turn0: number;
  /**
   * Share of the joint's bend the helper turns: half, or more where the bend reaches further up the limb than down it
   * (`LimbJoint.halfUp`), so each side of the joint line turns by the same amount per pixel.
   */
  share: number;
  /** The joint's place on the upper bone (the helper's setup position, local to the upper bone). */
  x: number;
  y: number;
  /** Half-thickness of the limb at the joint, drawing pixels. */
  thick: number;
  /**
   * How much of the corrective stretch the joint takes (0..1): all of it for a limb at least twice as long (the shorter
   * bone) as it is thick, less for a stubby one, where a bent tube's corners would throw cloth far out.
   */
  strength: number;
}

/**
 * How far toward a sharp corner a bent joint keeps its width: 0 is a round joint (the joint line keeps its length, as
 * a capsule's), 1 the miter of a bent tube (the corners of two straight tubes meeting). Knees and elbows sit between.
 */
export const JOINT_MITER = 0.6;
/** The most the outside of a bent joint reaches out from it, against the setup. */
export const JOINT_STRETCH_MAX = 1.35;
/** The most the inside of a bent joint is held out to its inner corner (a deep bend folds past it). */
export const JOINT_INNER_MAX = 1.7;
/** The least, when a joint drawn bent straightens. */
export const JOINT_STRETCH_MIN = 0.85;

/**
 * The face of the head: a `face` bone under the head carries the eyes, mouth and front of the face; the back of the
 * head and its outline stay on the head bone. Sliding the face bone a little across the head turns a big head like a
 * solid (Spine's face-holder: the outline is the face's inverse follow at -100%, here simply left on the head bone).
 */
export interface FaceRig {
  bone: number;
  head: number;
  /** Width of the head picture, drawing pixels: slides are given as shares of it. */
  width: number;
  /** Unit vectors in the head bone's local space: toward the foe (x in character space) and up (y), in the setup pose. */
  forward: [number, number];
  up: [number, number];
}

/** Vertices within this share of the face ellipse follow the face bone fully; beyond FACE_OUTER, the head. */
export const FACE_CORE = 0.55;
export const FACE_OUTER = 1.25;
/** The face ellipse found on the skin is moved this share of its height up, over the eyes. */
export const FACE_RAISE = 0.25;
/** Within this share of the head's width of the head picture's outline, vertices keep to the head bone. */
export const FACE_RIM = 0.07;

/**
 * Soft knees and elbows. A limb (thigh, shin, foot; upper arm, forearm, hand) bends at the knee or elbow over the
 * limb's own half-thickness there (JOINT_BLEND of it, at least the width the spec asks, at most JOINT_ALONG of the
 * shorter bone) instead of a narrow crease; the ankle and wrist keep the spec's narrow blend, so a boot or a fist keeps
 * its drawing. A limb cut into parts at the joint (a thigh on its own bone meets the shin's part at the knee) blends
 * across it the same way, by distance along the limb from the joint, so both parts bend together and stay joined; only
 * vertices near the joint are touched, so a boot drawn next to a short thigh keeps following its own bones. The
 * weights themselves are `jointWeighting`'s (the joint's helper bone in the bend); `widths` and `across` describe the
 * plain two-bone blend this replaced.
 */
export function limbWeighting(R: RigData, sk: Skeleton): Map<string, LimbWeighting> {
  const out = new Map<string, LimbWeighting>();
  const hardOf = (slot: RigData['slots'][number]): string[] => slot.bones.filter((b): b is string => typeof b === 'string');
  const O = R.joints.root!;
  const ground = soleY(R);
  const toChar = (x: number, y: number): [number, number] => [x - O[0], ground - y];
  for (const [a, end] of [['leg', 'foot'], ['arm', 'hand']] as const) {
    for (const side of ['N', 'F']) {
      const L = [`${a}${side}1`, `${a}${side}2`, `${end}${side}`];
      if (L.some((b) => !sk.bone(b))) continue;
      // limb parts only: a weapon drawn in the hand (the grip) keeps its own weighting
      const slots = R.slots.filter((sl) => {
        const h = hardOf(sl);
        return (sl.slot ?? sl.name) !== 'grip' && !sl.cut && h.length > 0 &&!sl.bones.some((b) => typeof b === 'object') && h.every((b) => L.includes(b));
      });
      if (!slots.length) continue;
      const upper = sk.need(L[0]!);
      const lower = sk.need(L[1]!);
      const J: [number, number] = [lower.worldX, lower.worldY];
      const dx = (upper.a + lower.a) / 2;
      const dy = (upper.c + lower.c) / 2;
      const dn = Math.hypot(dx, dy) || 1;
      const down: [number, number] = [dx / dn, dy / dn];
      // half-thickness at the joint, from the setup outline of the limb's parts near it
      const near: number[] = [];
      for (const sl of slots) {
        const part = R.parts.find((p) => p.name === sl.name);
        if (!part) continue;
        for (let i = 0; i < part.verts.length; i += 2) {
          const [x, y] = toChar(part.verts[i]!, part.verts[i + 1]!);
          const along = (x - J[0]) * down[0] + (y - J[1]) * down[1];
          if (Math.abs(along) < 0.2 * Math.min(upper.data.len, lower.data.len)) near.push(Math.abs((y - J[1]) * down[0] - (x - J[0]) * down[1]));
        }
      }
      near.sort((x, y) => x - y);
      const thick = near.length ? near[Math.floor(0.9 * (near.length - 1))]! : 0;
      let spec = 8;
      for (const sl of slots) {
        const h = hardOf(sl);
        const k = h.indexOf(L[1]!);
        if (k > 0 && sl.chain) spec = Math.max(spec, sl.chain[Math.min(k - 1, sl.chain.length - 1)]!);
      }
      const half = clamp(JOINT_BLEND * thick, spec, Math.max(spec, JOINT_ALONG * Math.min(upper.data.len, lower.data.len)));
      const halfUp = lower.data.len < thick ? clamp(JOINT_BLEND * thick, spec, Math.max(spec, JOINT_ALONG_UPPER * upper.data.len)) : half;
      const un = Math.hypot(upper.a, upper.c) || 1;
      const ln = Math.hypot(lower.a, lower.c) || 1;
      let endCut: LimbJoint['endCut'];
      const E = sk.need(L[2]!);
      if (a === 'leg' && lower.data.len < endThickness(R, sk, lower, E)) {
        const en = Math.hypot(E.a, E.c) || 1;
        const u2: [number, number] = [E.a / en, E.c / en];
        const b: [number, number] = [u2[0] - lower.a / ln, u2[1] - lower.c / ln];
        const bn = Math.hypot(b[0], b[1]);
        // the normal of the halfway line, toward the foot (a straight ankle: the shin's own direction)
        let n: [number, number] = bn > 1e-6 ? [-b[1] / bn, b[0] / bn] : [lower.a / ln, lower.c / ln];
        if (n[0] * u2[0] + n[1] * u2[1] < 0) n = [-n[0], -n[1]];
        endCut = { at: [E.worldX, E.worldY], n, down: [lower.a / ln, lower.c / ln] };
      }
      const joint: LimbJoint = {
        name: (a === 'leg' ? 'knee' : 'elbow') + side,
        upper: sk.data.boneIndex[L[0]!]!,
        lower: sk.data.boneIndex[L[1]!]!,
        end: sk.data.boneIndex[L[2]!]!,
        at: J,
        u: [upper.a / un, upper.c / un],
        l: [lower.a / ln, lower.c / ln],
        half,
        halfUp,
        ...(endCut ? { endCut } : {}),
        // as wide as the limb: baggy cloth beside the joint bends with it (the blend along the limb may be narrower)
        reach: 1.25 * thick,
        thick,
      };
      for (const sl of slots) {
        const h = hardOf(sl);
        const hasU = h.includes(L[0]!);
        const hasL = h.includes(L[1]!) || h.includes(L[2]!);
        const w: LimbWeighting = { across: [], joint, holds: hasU && hasL ? 'both' : hasU ? 'upper' : 'lower' };
        const k = h.indexOf(L[1]!);
        if (k > 0 && sl.chain) {
          // the knee or elbow inside this part's own chain
          w.widths = sl.chain.map((x, j) => (j === k - 1 ? Math.max(x, half) : x));
        }
        const hasUpper = h.includes(L[0]!);
        const hasLower = h.includes(L[1]!);
        if (hasUpper !== hasLower) {
          // this part ends at the joint and another part takes the limb on across it
          const other = hasUpper ? L[1]! : L[0]!;
          if (slots.some((o) => o !== sl && hardOf(o).includes(other))) {
            w.across.push({ at: J, into: hasUpper ? [-down[0], -down[1]] : down, half, reach: Math.min(1.25 * thick, 3 * half), bone: sk.data.boneIndex[other]! });
          }
        }
        out.set(sl.name, w);
      }
    }
  }
  return out;
}

/**
 * The half-thickness of a limb at its ankle or wrist (`lower` the shin or forearm, `end` the foot or hand), from the
 * setup outline of the parts the end bone moves, measured as the knees' is.
 * `sk` holds the rig's own bones in their setup pose.
 */
export function endThickness(R: RigData, sk: Skeleton, lower: Bone, end: Bone): number {
  const parts = R.slots
    .filter((sl) => !sl.cut && sl.bones.includes(end.data.name))
    .map((sl) => R.parts.find((p) => p.name === sl.name))
    .filter((p): p is BuiltPart => !!p);
  const O = joint(R, 'root');
  const ground = soleY(R);
  const n = Math.hypot(lower.a, lower.c) || 1;
  const down: [number, number] = [lower.a / n, lower.c / n];
  const near: number[] = [];
  for (const p of parts) {
    for (let i = 0; i < p.verts.length; i += 2) {
      const x = p.verts[i]! - O[0] - end.worldX;
      const y = ground - p.verts[i + 1]! - end.worldY;
      if (Math.abs(x * down[0] + y * down[1]) < 0.2 * Math.min(lower.data.len, end.data.len)) near.push(Math.abs(y * down[0] - x * down[1]));
    }
  }
  near.sort((a, b) => a - b);
  return near.length ? near[Math.floor(0.9 * (near.length - 1))]! : 0;
}

export function buildCharacterData(R: RigData): CharacterData {
  const root = joint(R, 'root');
  const O: Point = [root[0], soleY(R)];
  const W = (p: readonly number[]): [number, number] => [p[0]! - O[0], O[1] - p[1]!];
  const bones: BoneData[] = [];
  const boneIndex: Record<string, number> = {};
  const abs: Record<string, { pos: [number, number]; a: number }> = {};
  const ang = (a: readonly number[], b: readonly number[]): number => {
    const [ax, ay] = W(a);
    const [bx, by] = W(b);
    return Math.atan2(by - ay, bx - ax) / DEG;
  };
  for (const row of R.bones) {
    const [name, parent, from, to] = row;
    const footOf = (row as BoneRow)[4];
    const pos = W(from);
    let a = to ? ang(from, to) : 0;
    const len = to ? Math.hypot(to[0] - from[0], to[1] - from[1]) : 0;
    if (footOf) {
      const fb = R.bones.find((b) => b[0] === footOf);
      if (!fb || !fb[3]) throw new Error(`rig "${R.name}": IK target ${name} copies unknown foot ${footOf}`);
      a = ang(fb[2], fb[3]);
    }
    abs[name] = { pos, a };
    let x = pos[0];
    let y = pos[1];
    let rot = a;
    if (parent) {
      const pa = abs[parent];
      if (!pa) throw new Error(`rig "${R.name}": bone ${name} comes before its parent ${parent}`);
      const c = Math.cos(-pa.a * DEG);
      const s = Math.sin(-pa.a * DEG);
      const dx = pos[0] - pa.pos[0];
      const dy = pos[1] - pa.pos[1];
      x = dx * c - dy * s;
      y = dx * s + dy * c;
      rot = a - pa.a;
    }
    boneIndex[name] = bones.length;
    bones.push({ name, parent: parent ? boneIndex[parent]! : -1, x, y, rotation: rot, len, ...(name === 'weapon' ? { rigid: true } : {}) });
  }
  const need = (n: string): number => {
    const i = boneIndex[n];
    if (i === undefined) throw new Error(`rig "${R.name}" has no bone "${n}"`);
    return i;
  };
  const ik: LegIK[] = [];
  for (const s of ['N', 'F']) {
    // Knees bend forward, unless the drawing clearly bends this one the other way (a three-quarter view often draws the
    // far or near knee "backward"): then the IK keeps the drawn side, or it would flip the leg to the mirror solution at
    // the first frame and shear everything painted around the knee (the brute's boot cuffs, 2026-12-07).
    const drawn = norm180(bones[need('leg' + s + '2')]!.rotation);
    const bend = drawn > KNEE_SIDE_FROM_DRAWING ? -1 : 1;
    ik.push({ hip: need('hip'), thigh: need('leg' + s + '1'), shin: need('leg' + s + '2'), foot: need('foot' + s), target: need('tgt' + s), bend });
  }
  // The rig's own bones in their setup pose, for the joints and the face
  const sk0 = new Skeleton({ bones, boneIndex });
  sk0.updateWorldTransform();
  const limbs = limbWeighting(R, sk0);
  // Added bones go after the rig's own (whose indices stay as they were), before the motions are built so a motion may
  // key them: a helper on each knee and elbow, and the face under the head.
  const helpers: JointHelper[] = [];
  const jointsByName = new Map<string, LimbJoint>();
  for (const lw of limbs.values()) if (lw.joint) jointsByName.set(lw.joint.name, lw.joint);
  for (const j of jointsByName.values()) {
    if (boneIndex[j.name] !== undefined) continue;
    const low = bones[j.lower]!;
    if (low.parent !== j.upper) continue;
    const rest = norm180(low.rotation);
    const share = j.halfUp / (j.halfUp + j.half);
    boneIndex[j.name] = bones.length;
    bones.push({ name: j.name, parent: j.upper, x: low.x, y: low.y, rotation: rest * share, len: 0 });
    const short = Math.min(bones[j.upper]!.len, low.len);
    helpers.push({
      bone: boneIndex[j.name]!,
      upper: j.upper,
      lower: j.lower,
      rest,
      turn0: rest * share,
      share,
      x: low.x,
      y: low.y,
      thick: j.thick,
      strength: j.thick > 0 ? clamp((0.5 * short) / j.thick, 0, 1) : 1,
    });
  }
  const headSlots = R.slots.filter((sl) => (sl.slot ?? sl.name) === 'head');
  const facePart = [...headSlots.filter((sl) => sl.name === 'head'), ...headSlots]
    .map((sl) => R.parts.find((p) => p.name === sl.name))
    .find((p) => p?.face);
  let face: FaceRig | undefined;
  if (facePart?.face && boneIndex.head !== undefined && boneIndex.face === undefined) {
    const hb = sk0.bones[boneIndex.head]!;
    const at = W(raisedFace(facePart.face).at);
    const det = hb.a * hb.d - hb.b * hb.c;
    const ox = at[0] - hb.worldX;
    const oy = at[1] - hb.worldY;
    // into the head's local space: a world direction (x, y) is (d x - b y, a y - c x) / det there
    const local = (x: number, y: number): [number, number] => {
      const v: [number, number] = [(hb.d * x - hb.b * y) / det, (hb.a * y - hb.c * x) / det];
      const l = Math.hypot(v[0], v[1]) || 1;
      return [v[0] / l, v[1] / l];
    };
    boneIndex.face = bones.length;
    bones.push({ name: 'face', parent: boneIndex.head, x: (hb.d * ox - hb.b * oy) / det, y: (hb.a * oy - hb.c * ox) / det, rotation: 0, len: 0 });
    face = { bone: boneIndex.face, head: boneIndex.head, width: facePart.box[2], forward: local(1, 0), up: local(0, 1) };
  }
  const animations = buildAnimations(R, boneIndex);

  // meshes, weighted in the setup pose
  const sk = new Skeleton({ bones, boneIndex });
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const [AW, AH] = R.atlasSize;
  // The fist moves as one piece with the hand: inside the fist overlay's outline the arm (and the overlay) follow the
  // hand bone alone, easing into the arm's own weights over a short band outside it. The arm's chain weights reach well
  // into a drawn fist (the map's wrist can even sit inside it), and a fist half on the forearm stretches and streaks
  // whenever the wrist turns (the brute's attack, 2026-12-07).
  const fistSlot = R.slots.find((s) => s.cut);
  const fistPart = fistSlot ? R.parts.find((p) => p.name === fistSlot.name) : undefined;
  const handBone = boneIndex.handN;
  const fistBand = fistPart ? FIST_BAND * Math.max(fistPart.box[2], fistPart.box[3]) : 0;
  const fistShare = (x: number, y: number): number => {
    if (!fistPart) return 0;
    const v = fistPart.verts;
    const t = fistPart.tris;
    for (let k = 0; k + 2 < t.length; k += 3) {
      const [a, b, c] = [t[k]! * 2, t[k + 1]! * 2, t[k + 2]! * 2];
      const d1 = (x - v[b]!) * (v[a + 1]! - v[b + 1]!) - (v[a]! - v[b]!) * (y - v[b + 1]!);
      const d2 = (x - v[c]!) * (v[b + 1]! - v[c + 1]!) - (v[b]! - v[c]!) * (y - v[c + 1]!);
      const d3 = (x - v[a]!) * (v[c + 1]! - v[a + 1]!) - (v[c]! - v[a]!) * (y - v[a + 1]!);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return 1;
    }
    let dmin = Infinity;
    for (let k = 0; k < v.length; k += 2) dmin = Math.min(dmin, Math.hypot(x - v[k]!, y - v[k + 1]!));
    const u = clamp(1 - dmin / fistBand, 0, 1);
    return u * u * (3 - 2 * u);
  };
  const meshes: MeshData[] = R.slots.map((slot) => {
    const part = R.parts.find((p) => p.name === slot.name);
    if (!part) throw new Error(`rig "${R.name}": slot ${slot.name} has no part`);
    const n = part.verts.length / 2;
    // an overlay is weighted as the part it is cut from, so it moves exactly as those pixels of that part do
    const ws = slot.cut ? R.slots.find((s) => s.name === slot.cut!.from) : slot;
    if (!ws) throw new Error(`rig "${R.name}": slot ${slot.name} is cut from unknown part ${slot.cut!.from}`);
    const own = ws.bones.filter((b): b is string => typeof b === 'string');
    const soft = ws.bones.filter((b): b is { b: string; reach: number } => typeof b === 'object');
    const limb = soft.length ? undefined : limbs.get(ws.name);
    const hard = own;
    const chain = limb?.widths ?? ws.chain;
    const uvs = new Float32Array(n * 2);
    const weights: Influence[][] = [];
    const rigid: Influence[][] = [];
    const jointW = limb?.joint && boneIndex[limb.joint.name] !== undefined ? jointWeighting(sk, ws, limb, boneIndex[limb.joint.name]!) : null;
    const faceW = face && (slot.slot ?? slot.name) === 'head' && part.face ? faceWeighting(part, face) : null;
    for (let i = 0; i < n; i++) {
      const sx = part.verts[i * 2]!;
      const sy = part.verts[i * 2 + 1]!;
      const [wx, wy] = W([sx, sy]);
      uvs[i * 2] = (part.atlas[0] + (sx - part.box[0]) * R.scale) / AW;
      uvs[i * 2 + 1] = (part.atlas[1] + (sy - part.box[1]) * R.scale) / AH;
      let infl: [number, number][] = [];
      let used = 0;
      if (jointW) {
        infl = jointW(wx, wy);
      } else if (chain) {
        chainWeights(sk, hard, chain, wx, wy).forEach((w, k) => {
          if (w > 0.001) infl.push([need(hard[k]!), w]);
        });
      } else {
        for (const s of soft) {
          const b = sk.need(s.b);
          const [d, t] = segDist(wx, wy, b);
          const w = Math.min(0.95, Math.pow(clamp(1 - d / s.reach, 0, 1), 2) * Math.min(1, t * 1.6));
          if (w > 0.01) {
            infl.push([need(s.b), w]);
            used += w;
          }
        }
        const raw = hard
          .map((h): [number, number] => [need(h), 1 / Math.pow(segDist(wx, wy, sk.need(h))[0] + 6, 4)])
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3);
        const sum = raw.reduce((a, b) => a + b[1], 0);
        for (const [bi, w] of raw) if (w / sum > 0.04) infl.push([bi, (w / sum) * (1 - used)]);
      }
      // the face: its share of the head bone's pull goes to the face bone
      if (faceW) {
        const f = faceW(i);
        if (f > 0.001) {
          const e = infl.find((x) => x[0] === face!.head);
          if (e) {
            infl.push([face!.bone, e[1] * f]);
            e[1] *= 1 - f;
          }
        }
      }
      // across a joint shared with another part: toward the bone across it, half at the joint line
      for (const j of jointW ? [] : (limb?.across ?? [])) {
        const ox = wx - j.at[0];
        const oy = wy - j.at[1];
        const along = ox * j.into[0] + oy * j.into[1];
        const g = clamp((Math.abs(oy * j.into[0] - ox * j.into[1]) - j.reach) / j.reach, 0, 1); // fades out to the side
        const u = clamp((along + j.half) / (2 * j.half), 0, 1);
        const t = (1 - u * u * (3 - 2 * u)) * (1 - g * g * (3 - 2 * g));
        if (t <= 0.001) continue;
        const tot0 = infl.reduce((a, b) => a + b[1], 0);
        for (const e of infl) e[1] *= 1 - t;
        infl.push([j.bone, t * tot0]);
      }
      // the fist (see fistShare above): the arm the overlay is cut from, and the overlay itself
      if (handBone !== undefined && fistSlot && (slot === fistSlot || slot.name === fistSlot.cut!.from)) {
        const f = fistShare(sx, sy);
        if (f > 0) {
          const tot0 = infl.reduce((a, b) => a + b[1], 0);
          for (const e of infl) e[1] *= 1 - f;
          infl.push([handBone, f * tot0]);
        }
      }
      if (jointW || faceW || fistSlot) infl = infl.filter((e) => e[1] > 1e-6);
      const tot = infl.reduce((a, b) => a + b[1], 0);
      const list: Influence[] = infl.map(([bi, w]) => {
        const b = sk.bones[bi]!;
        const det = b.a * b.d - b.b * b.c;
        const ox = wx - b.worldX;
        const oy = wy - b.worldY;
        return [bi, (b.d * ox - b.b * oy) / det, (b.a * oy - b.c * ox) / det, w / tot];
      });
      weights.push(list);
      const best = list.reduce((a, b) => (b[3] > a[3] ? b : a));
      rigid.push([[best[0], best[1], best[2], 1]]);
    }
    return {
      name: slot.name,
      slot: slot.slot || slot.name,
      near: !!slot.near,
      ...(slot.cut ? { of: slot.cut.from } : {}),
      uvs,
      triangles: part.tris,
      weights,
      rigid,
      vertexCount: n,
    };
  });
  const slotOrder = meshes.filter((m) => m.slot === m.name).map((m) => m.slot);

  // weapon points in the weapon bone's space. Palm hold: the weapon has its own bone in the palm and turns there;
  // otherwise it is part of the hand.
  const weaponBone = boneIndex.weapon !== undefined ? 'weapon' : 'handN';
  const h = sk.need(weaponBone);
  const loc = (p: readonly number[]): [number, number] => {
    const [wx, wy] = W(p);
    const det = h.a * h.d - h.b * h.c;
    const ox = wx - h.worldX;
    const oy = wy - h.worldY;
    return [(h.d * ox - h.b * oy) / det, (h.a * oy - h.c * ox) / det];
  };
  const guard = loc(R.weapon.guard);
  const tip = loc(R.weapon.tip);
  const weapon: WeaponPoints = { kind: R.weapon.kind, guard, tip, angleInHand: Math.atan2(tip[1] - guard[1], tip[0] - guard[0]) / DEG };
  // how far the body reaches forward of the feet, and how far the weapon tip reaches at the moment of a level cut
  const front = Math.max(...R.parts.filter((p) => ['torso', 'head', 'armFar'].includes(p.name)).map((p) => p.box[0] + p.box[2] - O[0])) * 0.8;
  const shN = joint(R, 'shN');
  const elN = joint(R, 'elN');
  const wrN = joint(R, 'wrN');
  const armL = Math.hypot(elN[0] - shN[0], elN[1] - shN[1]) + Math.hypot(wrN[0] - elN[0], wrN[1] - elN[1]);
  const tipReach = shN[0] - O[0] + 0.98 * armL + Math.hypot(R.weapon.tip[0] - R.weapon.guard[0], R.weapon.tip[1] - R.weapon.guard[1]);
  // the weapon picture is upright; the design holds it at another angle: that is the weapon bone's setup pose
  // (after the mesh weights, which were taken with the picture upright)
  if (R.weapon.holdTip && boneIndex.weapon !== undefined) {
    bones[boneIndex.weapon]!.rotation += angUp(R.weapon.guard, R.weapon.holdTip) - angUp(R.weapon.guard, R.weapon.tip);
  }
  const chains: SpringChain[] = Object.entries(R.chains || {}).map(([group, names]) => ({
    group,
    idx: names.map((n) => boneIndex[n]).filter((i): i is number => i !== undefined),
  }));
  const regions: CharacterData['regions'] = {};
  for (const n of ['white', 'shadow', 'glow'] as const) {
    const r = R.extras?.[n];
    if (r) regions[n] = [r[0] / AW, r[1] / AH, (r[0] + r[2]) / AW, (r[1] + r[3]) / AH];
  }
  const height = O[1] - joint(R, 'headTop')[1];
  return {
    rig: R,
    toCharacter: W,
    ground: root[1] - O[1],
    height,
    bones,
    boneIndex,
    ik,
    animations,
    meshes,
    slotOrder,
    weaponBone,
    weapon,
    front,
    tipReach,
    chains,
    regions,
    helpers,
    ...(face ? { face } : {}),
  };
}

/** The face ellipse moved up over the eyes (the skin patch's middle is low on the face), picture pixels. */
export function raisedFace(f: FaceEllipse): FaceEllipse {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  const high = Math.hypot(f.radii[0] * s, f.radii[1] * c);
  return { ...f, at: [f.at[0], f.at[1] - FACE_RAISE * high] };
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * How much each vertex of a head picture follows the face bone (0..1): fully over the eyes and mouth, easing off to
 * nothing past the face, and nothing near the head's outline, so sliding the face moves the features inside a head
 * that keeps its shape.
 */
export function faceWeighting(part: BuiltPart, face: FaceRig): (i: number) => number {
  const f = raisedFace(part.face!);
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  const v = part.verts;
  const n = v.length / 2;
  // the mesh's outline: edges of only one triangle
  const count = new Map<number, number>();
  const key = (a: number, b: number): number => (a < b ? a * n + b : b * n + a);
  for (let t = 0; t < part.tris.length; t += 3) {
    for (const [a, b] of [
      [part.tris[t]!, part.tris[t + 1]!],
      [part.tris[t + 1]!, part.tris[t + 2]!],
      [part.tris[t + 2]!, part.tris[t]!],
    ] as const) {
      const k = key(a, b);
      count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  const rim: [number, number][] = [];
  for (const [k, m] of count) if (m === 1) rim.push([Math.floor(k / n), k % n]);
  const rimWidth = FACE_RIM * face.width;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = v[2 * i]!;
    const y = v[2 * i + 1]!;
    const dx = x - f.at[0];
    const dy = y - f.at[1];
    const r = Math.hypot((dx * c + dy * s) / f.radii[0], (-dx * s + dy * c) / f.radii[1]);
    const core = 1 - smooth((r - FACE_CORE) / (FACE_OUTER - FACE_CORE));
    if (core <= 0) continue;
    let d = Infinity;
    for (const [a, b] of rim) {
      const ax = v[2 * a]!;
      const ay = v[2 * a + 1]!;
      const ex = v[2 * b]! - ax;
      const ey = v[2 * b + 1]! - ay;
      const L = ex * ex + ey * ey || 1;
      const t = clamp(((x - ax) * ex + (y - ay) * ey) / L, 0, 1);
      d = Math.min(d, Math.hypot(x - ax - ex * t, y - ay - ey * t));
    }
    out[i] = core * smooth(d / rimWidth);
  }
  return (i) => out[i]!;
}

/** Bones a limb vertex may follow outside a joint's bend, and inside it (with the joint's helper). */
/**
 * The band outside the fist's outline (share of the fist's size) over which the arm eases from the hand into its own
 * weights. Where the fist is drawn over the upper arm (the brute holds his axe up by his shoulder), the shoulder behind
 * it is not drawn, and when the strike swings the hand away whatever the band leaves behind stretches between them: at
 * 0.3 the pauldron tore into dark streaks, at 0.6 the iron pauldron of an armour set smeared into a smooth pale band
 * (2026-12-07). A whole fist's width carries the drawn pauldron round the fist with it, intact, and leaves the stretch
 * at the shoulder, where the body and the arm's own bend cover it.
 */
export const FIST_BAND = 1;
export const LIMB_BONES = 2;
export const LIMB_BONES_AT_JOINT = 3;

/**
 * Weights of a limb part around its knee or elbow (see `LimbJoint`): a vertex's place along the limb from the joint
 * (negative above it) picks the upper bone or the lower bones (lower bone and foot or hand, blended at the ankle or
 * wrist as the spec asks); within the bend's half-width it follows the joint's helper bone instead, fully on the
 * joint line, easing off to nothing at the half-width. A part cut at the joint (a thigh, a shin) bends with the
 * other part the same way, by its place along its own bone, and keeps to its own bones out to the side.
 */
export function jointWeighting(sk: Skeleton, slot: PartSpec, limb: LimbWeighting, helper: number): (wx: number, wy: number) => [number, number][] {
  const j = limb.joint!;
  const hard = slot.bones.filter((b): b is string => typeof b === 'string');
  const U = sk.bones[j.upper]!;
  const L = sk.bones[j.lower]!;
  const E = sk.bones[j.end]!;
  const holds = limb.holds ?? 'both';
  const hasE = hard.includes(E.data.name);
  // the ankle or wrist blend the spec asks for, between the lower bone and the foot or hand
  const k = hard.indexOf(L.data.name);
  const ankle = slot.chain ? slot.chain[Math.min(Math.max(k, 0), slot.chain.length - 1)]! : 8;
  const cut = j.endCut;
  const lowerSide = (wx: number, wy: number): [number, number][] => {
    if (!hasE) return [[j.lower, 1]];
    if (cut) {
      const x = wx - cut.at[0];
      const y = wy - cut.at[1];
      const f = smooth((Math.max(x * cut.n[0] + y * cut.n[1], x * cut.down[0] + y * cut.down[1]) + ankle) / (2 * ankle));
      return [
        [j.lower, 1 - f],
        [j.end, f],
      ];
    }
    const w = chainWeights(sk, [L.data.name, E.data.name], [ankle], wx, wy);
    return [
      [j.lower, w[0]!],
      [j.end, w[1]!],
    ];
  };
  const own = (wx: number, wy: number): [number, number][] => (holds === 'upper' ? [[j.upper, 1]] : lowerSide(wx, wy));
  return (wx, wy) => {
    const ox = wx - j.at[0];
    const oy = wy - j.at[1];
    let s: number;
    let q: number; // how far from the limb's line
    let side = 0; // out to the side of a part cut at the joint, 0..1
    if (holds === 'both') {
      const [dU, tU] = segDist(wx, wy, U);
      const [dL, tL] = segDist(wx, wy, L);
      const dE = hasE ? segDist(wx, wy, E)[0] : Infinity;
      s = dU <= dL && dU <= dE ? -(1 - tU) * U.data.len : dL <= dE ? tL * L.data.len : L.data.len + 1e3;
      q = Math.min(dU, dL);
    } else {
      const dir = holds === 'upper' ? j.u : j.l;
      s = ox * dir[0] + oy * dir[1];
      q = Math.abs(oy * dir[0] - ox * dir[1]);
      side = smooth((q - j.reach) / j.reach);
    }
    const x = s / (s < 0 ? j.halfUp : j.half);
    // the helper carries the limb itself; cloth hanging well beyond its width (a wide sleeve) is not stretched with it
    const far = smooth((q - 1.1 * j.thick) / (0.6 * j.thick));
    const h = Math.abs(x) < 1 ? (1 - x * x) ** 2 * (1 - far) : 0;
    // Without the helper a vertex follows the upper bone above the joint line and the lower ones below it. Out where the
    // helper lets go, the two blend across the bend instead: a hard switch there tore the baggy trousers bulging past
    // the brute's boot cuffs at the knee.
    const low = (1 - far) * (s < 0 ? 0 : 1) + far * smooth((s + j.halfUp) / (j.halfUp + j.half));
    const base: [number, number][] = [[j.upper, 1 - low], ...lowerSide(wx, wy).map(([bi, w]): [number, number] => [bi, w * low])];
    const out = new Map<number, number>();
    const add = (bi: number, w: number): void => void (w > 0 && out.set(bi, (out.get(bi) ?? 0) + w));
    add(helper, h * (1 - side));
    for (const [bi, w] of base) add(bi, w * (1 - h) * (1 - side));
    if (side > 0) for (const [bi, w] of own(wx, wy)) add(bi, w * side);
    // the fewest bones that work: two, three only where the helper takes part
    let list = [...out.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    list = list.slice(0, (out.get(helper) ?? 0) > 1e-3 ? LIMB_BONES_AT_JOINT : LIMB_BONES);
    return list;
  };
}
