/**
 * Motion quality of whole characters, sampled at 60 fps: no setup-pose frame, no knee snap, no body pop outside the
 * impact hold, the weapon arm smooth and drawn in front while it swings, a held weapon out of the ground.
 *
 * Skipped unless PIXO_RIG_PROTOTYPE_DIR points at the bone-rig prototype. Characters: the prototype's four rigs, and the
 * four built with the palm hold (every variant found in the worktree's `.tmp/rig-build`, or the base ones built here).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildCharacter, prototypeSource } from '../../../src/character/rig/character.js';
import {
  createCharacter,
  MIN_KNEE_BEND,
  MOTION_NAMES,
  sampleMotionFrames,
  Skeleton,
  WEAPON_ATTACK_DIG,
  WEAPON_REST_CLEARANCE,
  type CharacterData,
  type PoseFrame,
} from '../../../src/character/rig/pose/index.js';
import { readPrototypeRig } from '../../../src/character/rig/prototype.js';
import type { RigData } from '../../../src/character/rig/types.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const BUILT = path.join(WORKTREE, '.tmp', 'rig-build');
const CHARS = ['girl', 'mage', 'brute', 'smith'];

/** Knee bend may change by at most this, degrees per frame squared at 60 fps (it snapped by 12-24 before). */
const KNEE_SNAP = 10;
/** Hip, chest and head may change speed by at most this share of the height per frame (the impact pops were 3-6%). */
const BODY_POP = 0.022;
/** The weapon arm's shoulder turn may change speed by at most this, degrees per frame squared (it jumped by 49). */
const ARM_SNAP = 30;
/**
 * Within the strike (a whip of two to four frames from the cocked weapon to the impact, after Spine's hero and chibi
 * battle games) the arm turns 150-210 degrees in a few frames, so it may change speed by this much; a jump between IK
 * solutions is still caught (those were over 100).
 */
const STRIKE_ARM_SNAP = 80;

interface Subject {
  id: string;
  data: CharacterData;
  palm: boolean;
}

const subjects: Subject[] = [];

async function load(): Promise<void> {
  for (const c of CHARS) {
    const { rig } = await readPrototypeRig(path.join(DIR!, 'chars', `${c}-auto`, 'out', 'rig-data.js'));
    subjects.push({ id: `${c}-auto`, data: createCharacter(rig), palm: rig.bones.some((b) => b[0] === 'weapon') });
  }
  for (const c of CHARS) {
    const dir = path.join(BUILT, c);
    const ids = existsSync(dir) ? readdirSync(dir).filter((v) => existsSync(path.join(dir, v, 'rig-data.json'))) : [];
    if (ids.length) {
      for (const id of ids) subjects.push({ id, data: createCharacter(JSON.parse(readFileSync(path.join(dir, id, 'rig-data.json'), 'utf8')) as RigData), palm: true });
    } else {
      const base = (await buildCharacter(prototypeSource(DIR!, c))).variants.find((v) => v.kind === 'base')!;
      subjects.push({ id: base.id, data: createCharacter(base.rig), palm: true });
    }
  }
}

const loops = (m: string): boolean => m === 'standby' || m === 'move';

/** A motion's frames at 60 fps from its start: one cycle (two for a loop), plus one frame. */
function frames(data: CharacterData, motion: string): PoseFrame[] {
  const an = data.animations[motion]!;
  const n = Math.round((an.duration / (an.timeScale || 1)) * 60) * (loops(motion) ? 2 : 1);
  return sampleMotionFrames(data, motion, Array.from({ length: n + 1 }, (_, i) => i / 60), { loop: loops(motion) });
}

const bone = (f: PoseFrame, name: string): PoseFrame['bones'][number] => f.bones.find((b) => b.name === name)!;
const angle = (b: { a: number; c: number }): number => (Math.atan2(b.c, b.a) * 180) / Math.PI;
const wrap = (x: number): number => ((((x + 180) % 360) + 360) % 360) - 180;
const knee = (f: PoseFrame, s: string): number => wrap(angle(bone(f, `leg${s}2`)) - angle(bone(f, `leg${s}1`)));

function lowestGrip(f: PoseFrame): number {
  let y = Infinity;
  for (const m of f.meshes) if (m.slot === 'grip') for (let i = 1; i < m.vertices.length; i += 2) y = Math.min(y, m.vertices[i]!);
  return y;
}

describe.skipIf(!DIR)('motion quality at 60 fps (PIXO_RIG_PROTOTYPE_DIR)', () => {
  beforeAll(load, 900_000);

  it('never shows the setup pose: a motion starts on its own first frame, and a loop comes back to it', () => {
    for (const { id, data } of subjects) {
      const setup = new Skeleton(data);
      setup.updateWorldTransform();
      for (const m of MOTION_NAMES) {
        const [f0, f1] = sampleMotionFrames(data, m, [0, 1e-4], { loop: loops(m) });
        // the first frame is the motion's pose, a hair before the next one, and not the drawing's setup pose
        const hip = bone(f0!, 'hip');
        expect(Math.hypot(hip.worldX - bone(f1!, 'hip').worldX, hip.worldY - bone(f1!, 'hip').worldY), `${id} ${m} start`).toBeLessThan(0.5);
        // and the frame is posed, not the skeleton left in the setup pose: if it matches the setup pose, so must the frame
        // a moment later (a motion may start at rest on a character whose stance needs no lowering, like the brute
        // since his knees keep their drawn side)
        const atSetup = (f: PoseFrame): boolean => f.bones.every((b, i) => Math.hypot(b.worldX - setup.bones[i]!.worldX, b.worldY - setup.bones[i]!.worldY) <= 1);
        expect(atSetup(f0!) && !atSetup(f1!), `${id} ${m}: frame 0 is the setup pose`).toBe(false);
        if (!loops(m)) continue;
        // one cycle later the body is where it started (springs aside): no flash of another pose at the loop
        const an = data.animations[m]!;
        const [, end] = sampleMotionFrames(data, m, [0, an.duration / (an.timeScale || 1)], { loop: true });
        for (const n of ['hip', 'chest', 'head', 'handN', 'footN', 'footF']) {
          const a = bone(f0!, n);
          const b = bone(end!, n);
          expect(Math.hypot(a.worldX - b.worldX, a.worldY - b.worldY), `${id} ${m} loop ${n}`).toBeLessThan(0.5);
        }
      }
    }
  }, 300_000);

  it(`never snaps a knee by more than ${KNEE_SNAP} degrees a frame squared, and keeps it bent`, () => {
    const worst: string[] = [];
    for (const { id, data } of subjects) {
      for (const m of MOTION_NAMES) {
        const fr = frames(data, m);
        let k2 = 0;
        let at = 0;
        for (let i = 1; i < fr.length - 1; i++) {
          for (const s of ['N', 'F']) {
            const v = Math.abs(knee(fr[i + 1]!, s) - 2 * knee(fr[i]!, s) + knee(fr[i - 1]!, s));
            if (v > k2) [k2, at] = [v, fr[i]!.time];
            // a planted leg is never a straight stick
            expect(Math.abs(knee(fr[i]!, s)), `${id} ${m} ${s} knee at ${fr[i]!.time.toFixed(3)}`).toBeGreaterThan(MIN_KNEE_BEND - 0.5);
          }
        }
        worst.push(`${id} ${m} ${k2.toFixed(2)} @${at.toFixed(3)}`);
        expect(k2, `${id} ${m} knee snap at ${at.toFixed(3)}`).toBeLessThan(KNEE_SNAP);
      }
    }
    console.log(`knee bend, worst change of speed (deg/frame^2):\n${worst.join('\n')}`);
  }, 300_000);

  it(`keeps hips, chest and head from popping (${BODY_POP * 100}% of the height a frame squared) outside the impact hold`, () => {
    const worst: string[] = [];
    for (const { id, data } of subjects) {
      for (const m of MOTION_NAMES) {
        const an = data.animations[m]!;
        const fr = frames(data, m);
        let p2 = 0;
        let at = '';
        for (let i = 1; i < fr.length - 1; i++) {
          const t = fr[i]!.time;
          if (an.hold && t >= an.hold[0] - 1e-6 && t <= an.hold[1] + 1e-6) continue;
          for (const n of ['hip', 'chest', 'head']) {
            const [a, b, c] = [bone(fr[i - 1]!, n), bone(fr[i]!, n), bone(fr[i + 1]!, n)];
            const v = Math.hypot(c.worldX - 2 * b.worldX + a.worldX, c.worldY - 2 * b.worldY + a.worldY);
            if (v > p2) [p2, at] = [v, `${n} @${t.toFixed(3)}`];
          }
        }
        worst.push(`${id} ${m} ${p2.toFixed(1)} px (${((100 * p2) / data.height).toFixed(2)}%) ${at}`);
        expect(p2, `${id} ${m} body pop ${at}`).toBeLessThan(BODY_POP * data.height);
      }
    }
    console.log(`body, worst change of speed (px/frame^2):\n${worst.join('\n')}`);
  }, 300_000);

  // Palm hold only: a hand painted with its weapon as one picture (some of the prototype's own rigs) can turn the
  // weapon only by turning the forearm, and still changes elbow sides mid-swing; characters are built with the palm hold.
  it('moves the weapon arm without jumps, and never turns the weapon back on itself within a frame (palm hold)', () => {
    for (const { id, data, palm } of subjects) {
      if (!palm) continue;
      const wn = 'weapon';
      const fast = 0.01 * data.height;
      for (const m of MOTION_NAMES) {
        const fr = frames(data, m);
        const an = data.animations[m]!;
        const b = an.beats;
        const f1 = (an.timeScale || 1) / 60; // one frame, motion seconds
        const strike = (t: number): boolean => !!b && t >= b.windup - f1 && t <= b.impact + f1;
        // the swing turns round at the wind-up: the weapon is held cocked a frame or two, but the body already turning
        // in (it leads the arm) carries the back shoulder and the held weapon up and forward until the strike leaves
        const turnRound = (t: number): boolean => !!b && t >= b.windup - 3 * f1 && t <= b.windup + f1;
        for (let i = 1; i < fr.length - 1; i++) {
          const t = fr[i]!.time;
          const [a, bb, c] = [bone(fr[i - 1]!, 'armN1'), bone(fr[i]!, 'armN1'), bone(fr[i + 1]!, 'armN1')];
          const turn = Math.abs(wrap(angle(c) - angle(bb)) - wrap(angle(bb) - angle(a)));
          expect(turn, `${id} ${m} shoulder at ${t.toFixed(3)}`).toBeLessThan(strike(t) ? STRIKE_ARM_SNAP : ARM_SNAP);
          // the weapon (where the hand holds it) may stop hard at the impact, but not reverse at speed
          const [p, q, r] = [bone(fr[i - 1]!, wn), bone(fr[i]!, wn), bone(fr[i + 1]!, wn)];
          const v1 = [q.worldX - p.worldX, q.worldY - p.worldY] as const;
          const v2 = [r.worldX - q.worldX, r.worldY - q.worldY] as const;
          const reverses = v1[0] * v2[0] + v1[1] * v2[1] < 0 && Math.min(Math.hypot(...v1), Math.hypot(...v2)) > fast;
          if (!turnRound(t)) expect(reverses, `${id} ${m} weapon reverses at ${t.toFixed(3)}`).toBe(false);
        }
      }
    }
  }, 300_000);

  it('keeps a palm-held weapon above the ground at rest, out of it while it hangs, and digging in at most a little in an attack', () => {
    const lines: string[] = [];
    for (const { id, data, palm } of subjects) {
      if (!palm) continue;
      const low = (m: string): number => Math.min(...frames(data, m).map(lowestGrip));
      const rest = low('standby');
      const walk = low('move');
      const hurt = low('hurt');
      const attack = low('attack');
      lines.push(`${id}: standby ${rest.toFixed(0)}, move ${walk.toFixed(0)}, hurt ${hurt.toFixed(0)}, attack ${attack.toFixed(0)} (height ${data.height})`);
      // at rest a small margin; walking and hurt never under the ground; an attack may touch it
      expect(rest, `${id} standby`).toBeGreaterThanOrEqual(WEAPON_REST_CLEARANCE * data.height - 0.5);
      expect(walk, `${id} move`).toBeGreaterThanOrEqual(0);
      expect(hurt, `${id} hurt`).toBeGreaterThanOrEqual(0);
      expect(attack, `${id} attack`).toBeGreaterThanOrEqual(-WEAPON_ATTACK_DIG * data.height - 0.5);
      // the feet stand on the ground: the origin is at the soles
      const [f] = sampleMotionFrames(data, 'standby', [0]);
      let sole = Infinity;
      for (const mm of f!.meshes) if (/shin|leg/u.test(mm.name)) for (let i = 1; i < mm.vertices.length; i += 2) sole = Math.min(sole, mm.vertices[i]!);
      expect(Math.abs(sole + 9), `${id} soles`).toBeLessThan(16);
    }
    console.log(`lowest point of the weapon (drawing px above the soles):\n${lines.join('\n')}`);
  }, 300_000);

  it('draws the swinging arm in front of the torso and hair while the weapon is in front, the fist over the handle', () => {
    for (const { id, data } of subjects) {
      const an = data.animations.attack!;
      if (!an.weaponTrack || !an.hold) continue;
      const order = (f: PoseFrame): string[] => f.drawOrder;
      const [hit] = sampleMotionFrames(data, 'attack', [(an.hold[0] + an.hold[1]) / 2 / (an.timeScale || 1)], { loop: false });
      const o = order(hit!);
      const arm = o.indexOf('armNear');
      const slot = (n: string): string | undefined => data.meshes.find((m) => m.name === n)?.slot;
      const grip = o.findIndex((n) => slot(n) === 'grip');
      const palm = data.boneIndex.weapon !== undefined;
      const fist = data.meshes.find((m) => m.of === 'armNear')?.name;
      // at the impact the weapon is in front: the arm is over the torso and every hair chain, under the head (a hand
      // painted with its weapon, without the palm hold, is the grip picture itself, drawn over the arm; with the fist
      // overlay the weapon and the arm's own fist are drawn over the arm)
      expect(arm, `${id} arm drawn`).toBeGreaterThan(o.indexOf('torso'));
      for (const n of o.slice(arm + 1)) expect(slot(n) === 'head' || ((!palm || fist) && slot(n) === 'grip') || n === fist, `${id} ${n} over the arm`).toBe(true);
      expect(grip, `${id} grip`).toBeGreaterThanOrEqual(0);
      if (fist) {
        // palm hold with the fist overlay: arm, weapon, the arm's own fist over the handle
        expect(o.slice(arm, arm + 3), `${id} fist over the handle, handle over the arm`).toEqual(['armNear', o[grip], fist]);
      } else if (palm) expect(grip, `${id} fist over the handle`).toBeLessThan(arm);
      else expect(grip, `${id} hand and weapon over the torso`).toBeGreaterThan(o.indexOf('torso'));
      // at rest the drawing's own order stands (hair chains over the arm, as painted)
      const [rest] = sampleMotionFrames(data, 'standby', [0]);
      expect(order(rest!), `${id} standby order`).toEqual(data.slotOrder.filter((s) => order(rest!).includes(s)));
    }
  }, 300_000);
});
