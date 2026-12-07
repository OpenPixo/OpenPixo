/**
 * Motion feel, measured at 60 fps: attack timing and hit-stop, a living idle, overlap physics, hit feedback, the bouncy
 * walk, the weapon trail and dash afterimages, the mix table and the upper-body layer (the owner-approved rig motion
 * study, items 1-4 and 6-8).
 *
 * The runtime pieces are checked on small skeletons always; whole characters only when PIXO_RIG_PROTOTYPE_DIR points at
 * the bone-rig prototype: its four rigs, and every built variant in the worktree's `.tmp/rig-build` (or the base ones
 * built here).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildCharacter, prototypeSource } from '../../../src/character/rig/character.js';
import {
  CharacterInstance,
  createCharacter,
  FLASH_FADE,
  FLASH_HOLD,
  hitInfo,
  hitStopFor,
  mixAlpha,
  mixFor,
  Physics,
  sampleMotionFrames,
  Skeleton,
  upperMask,
  UPPER_WAIST,
  type BoneData,
  type CharacterData,
  type PoseFrame,
} from '../../../src/character/rig/pose/index.js';
import { readPrototypeRig } from '../../../src/character/rig/prototype.js';
import type { RigData } from '../../../src/character/rig/types.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const BUILT = path.join(WORKTREE, '.tmp', 'rig-build');
const CHARS = ['girl', 'mage', 'brute', 'smith'];
const FPS = 60;
const DT = 1 / FPS;

const bone = (f: PoseFrame, name: string): PoseFrame['bones'][number] => f.bones.find((b) => b.name === name)!;
const angle = (b: { a: number; c: number }): number => (Math.atan2(b.c, b.a) * 180) / Math.PI;
const wrap = (x: number): number => ((((x + 180) % 360) + 360) % 360) - 180;
/** Range of a per-frame value; angles are unwrapped against the first frame. */
function span(values: number[], angles = false): number {
  const v = angles ? values.map((x) => values[0]! + wrap(x - values[0]!)) : values;
  return Math.max(...v) - Math.min(...v);
}
const len = (data: CharacterData, m: string): number => data.animations[m]!.duration / (data.animations[m]!.timeScale || 1);
const every = (data: CharacterData, m: string, loop: boolean, cycles = 1): PoseFrame[] =>
  sampleMotionFrames(data, m, Array.from({ length: Math.round(len(data, m) * FPS * cycles) + 1 }, (_, i) => i / FPS), { loop });

describe('mix table and crossfades', () => {
  it('times each pair as the table says and eases the blend', () => {
    // into an attack or a hurt at once, within walking a little longer, back to standby longest
    for (const from of ['standby', 'move', 'dash', 'hop', 'attack']) expect(mixFor(from, 'attack')).toBeLessThanOrEqual(0.05);
    for (const from of ['standby', 'move', 'attack', 'dash']) expect(mixFor(from, 'hurt')).toBeLessThanOrEqual(0.05);
    for (const [a, b] of [['standby', 'move'], ['move', 'standby'], ['move', 'dash'], ['dash', 'move'], ['hop', 'move']]) {
      expect(mixFor(a, b!)).toBeGreaterThanOrEqual(0.1);
      expect(mixFor(a, b!)).toBeLessThanOrEqual(0.2);
    }
    for (const from of ['attack', 'hurt']) {
      expect(mixFor(from, 'standby')).toBeGreaterThanOrEqual(0.15);
      expect(mixFor(from, 'standby')).toBeLessThanOrEqual(0.3);
    }
    expect(mixFor(null, 'standby')).toBe(0);
    // eased: a quarter of the way through the fade, well under a quarter of the new motion
    const e = { from: {}, mixTime: 0.25, mixDuration: 1 } as unknown as Parameters<typeof mixAlpha>[0];
    expect(mixAlpha(e)).toBeCloseTo(0.15625, 9);
    expect(mixAlpha({ ...e, mixTime: 0.5 })).toBeCloseTo(0.5, 9);
  });

  it('blends the upper layer at the waist and not below it', () => {
    const bones: BoneData[] = ['root', 'hip', 'spine', 'chest', 'head', 'armN1', 'legN1', 'tgtN'].map((name, i) => ({
      name,
      parent: { root: -1, hip: 0, spine: 1, chest: 2, head: 3, armN1: 3, legN1: 1, tgtN: 0 }[name]!,
      x: 0,
      y: 0,
      rotation: 0,
      len: i ? 10 : 0,
    }));
    const m = upperMask({ bones, boneIndex: Object.fromEntries(bones.map((b, i) => [b.name, i])) });
    expect([...m]).toEqual([0, 0, UPPER_WAIST, 1, 1, 1, 0, 0].map((x) => Math.fround(x)));
  });
});

describe('overlap physics on a small skeleton', () => {
  /** A root and a hair bone 100 px long hanging from it; `step` poses it as drawn (as a motion would) and runs physics. */
  function hair(): { sk: Skeleton; ph: Physics; spec: ConstructorParameters<typeof Physics>[0][number]; step: (dt?: number) => void } {
    const bones: BoneData[] = [
      { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
      { name: 'hair', parent: 0, x: 0, y: 0, rotation: -90, len: 100 },
    ];
    const sk = new Skeleton({ bones, boneIndex: { root: 0, hair: 1 } });
    const spec = { bone: 1, rotate: 1, translate: 0, inertia: 0.5, strength: 100, damping: 0.85, mass: 1, limit: 600, len: 100, maxTurn: 40, maxShift: 0 };
    const ph = new Physics([spec]);
    const step = (dt = DT): void => {
      sk.bones[1]!.rotation = -90;
      ph.apply(sk, dt);
    };
    return { sk, ph, spec, step };
  }
  const turnOf = (sk: Skeleton): number => wrap(angle(sk.bones[1]!) + 90);

  it('trails a moving parent, the way Spine does: against the move, then springs back and settles', () => {
    const { sk, ph, step } = hair();
    step();
    const turns: number[] = [];
    for (let i = 0; i < 120; i++) {
      // carried toward +x at 300 px a second for a fifth of a second, then still
      if (i < 12) sk.bones[0]!.x += 300 * DT;
      step();
      turns.push(turnOf(sk));
    }
    // the tip stays behind: hanging down, the hair turns clockwise (toward -x)
    expect(turns[8]!).toBeLessThan(-3);
    // it never flips round: the swing back is smaller than the lag
    const lag = Math.max(...turns.slice(0, 14).map((t) => -t));
    expect(Math.max(...turns.slice(14))).toBeLessThan(lag);
    // it settles: under a tenth of a degree a second and a half after the move stopped
    expect(Math.abs(turns[turns.length - 1]!)).toBeLessThan(0.1);
    expect(ph.extent().speed).toBeLessThan(0.5);
  });

  it('holds its speed limit and never explodes, however far the parent jumps', () => {
    const { sk, spec, step } = hair();
    step();
    // a teleport of 10 000 px in one frame feeds in at most limit x dt of movement
    sk.bones[0]!.x += 10_000;
    step();
    const lever = Math.atan2(spec.limit * DT, spec.len) / (Math.PI / 180); // the most one frame may turn it, degrees
    expect(Math.abs(turnOf(sk))).toBeLessThanOrEqual(spec.inertia * lever + 1e-6);
    // shaken hard for four seconds and teleported back and forth: always finite, never past its limit
    for (let i = 0; i < 240; i++) {
      sk.bones[0]!.x += i % 2 ? 5000 : -5000;
      sk.bones[0]!.y += Math.sin(i) * 400;
      step();
      const t = turnOf(sk);
      expect(Number.isFinite(t)).toBe(true);
      expect(Math.abs(t)).toBeLessThanOrEqual(spec.maxTurn + 1e-6);
    }
    // left alone, it settles
    for (let i = 0; i < 240; i++) step();
    expect(Math.abs(turnOf(sk))).toBeLessThan(0.1);
  });

  it('feels the whole character travel (physicsTranslate) and steps in fixed 1/60 s steps', () => {
    const a = hair();
    const b = hair();
    a.step();
    b.step();
    // a moves its bone; b is told the whole character moved: the same lag
    a.sk.bones[0]!.x += 5;
    a.step();
    b.ph.translate(5, 0);
    b.step();
    expect(Math.abs(turnOf(a.sk))).toBeGreaterThan(0.5);
    expect(turnOf(b.sk)).toBeCloseTo(turnOf(a.sk), 3);
    // two half steps are one step: the remainder waits for the next
    const c = hair();
    const d = hair();
    c.step();
    d.step();
    c.sk.bones[0]!.x += 5;
    d.sk.bones[0]!.x += 5;
    c.step();
    d.step(DT / 2);
    d.step(DT / 2);
    for (let i = 0; i < 10; i++) {
      c.step();
      d.step();
    }
    expect(turnOf(d.sk)).toBeCloseTo(turnOf(c.sk), 6);
  });
});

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

/** Play an attack and land its hit on a victim, as a player would; frames of both. */
function duel(data: CharacterData, victimData = data, steps = 70): { a: PoseFrame[]; v: PoseFrame[]; hitAt: number } {
  const att = new CharacterInstance(data);
  const vic = new CharacterInstance(victimData);
  att.play('standby');
  vic.play('standby');
  att.play('attack', { loop: false, restart: true });
  const a: PoseFrame[] = [];
  const v: PoseFrame[] = [];
  let hitAt = -1;
  for (let i = 0; i < steps; i++) {
    att.step(DT);
    vic.step(DT);
    const fa = att.pose();
    if (fa.hit) {
      hitAt = i;
      att.landHit(fa.hit, vic);
    }
    a.push(fa);
    v.push(vic.pose());
  }
  return { a, v, hitAt };
}

describe.skipIf(!DIR)('motion feel of whole characters at 60 fps (PIXO_RIG_PROTOTYPE_DIR)', () => {
  beforeAll(load, 900_000);

  it('attacks in 0.45-0.6 s: 4-8 frames of anticipation, a 2-4 frame strike, a hit-stop, 0.25-0.35 s of recovery', () => {
    const lines: string[] = [];
    for (const { id, data } of subjects) {
      const an = data.animations.attack!;
      const b = an.beats!;
      const ts = an.timeScale || 1;
      const hit = hitInfo('hit', an.strength ?? 1);
      const ant = (b.windup / ts) * FPS;
      const strike = ((b.impact - b.windup) / ts) * FPS;
      const rec = (b.end - b.impact) / ts;
      const total = b.end / ts + hit.hitStop;
      lines.push(`${id}: anticipation ${ant.toFixed(1)} f, strike ${strike.toFixed(1)} f, hit-stop ${(hit.hitStop * 1000).toFixed(0)} ms, recovery ${rec.toFixed(3)} s, total ${total.toFixed(3)} s`);
      expect(ant, `${id} anticipation`).toBeGreaterThanOrEqual(4);
      expect(ant, `${id} anticipation`).toBeLessThanOrEqual(8);
      expect(strike, `${id} strike`).toBeGreaterThanOrEqual(2);
      expect(strike, `${id} strike`).toBeLessThanOrEqual(4);
      expect(hit.hitStop).toBeGreaterThanOrEqual(0.05);
      expect(hit.hitStop).toBeLessThanOrEqual(0.1);
      expect(rec, `${id} recovery`).toBeGreaterThanOrEqual(0.25);
      expect(rec, `${id} recovery`).toBeLessThanOrEqual(0.35);
      expect(total, `${id} total`).toBeGreaterThanOrEqual(0.45);
      expect(total, `${id} total`).toBeLessThanOrEqual(0.6);
      // the hit event sits on the impact, and the motion really is that fast: the weapon tip is fastest in the strike
      expect(an.events.map((e) => e.t)).toEqual([b.impact]);
      const fr = every(data, 'attack', false);
      const tip = fr.map((f) => {
        const w = bone(f, data.weaponBone);
        const [x, y] = data.weapon.tip;
        return [w.a * x + w.b * y + w.worldX, w.c * x + w.d * y + w.worldY] as const;
      });
      let best = 0;
      let at = 0;
      for (let i = 1; i < tip.length; i++) {
        const s = Math.hypot(tip[i]![0] - tip[i - 1]![0], tip[i]![1] - tip[i - 1]![1]);
        if (s > best) [best, at] = [s, fr[i]!.time];
      }
      expect(at, `${id} fastest tip at ${at.toFixed(3)}`).toBeGreaterThanOrEqual(b.windup);
      expect(at, `${id} fastest tip at ${at.toFixed(3)}`).toBeLessThanOrEqual(b.impact + ts / FPS);
      // a big key pose: the chest turns over 40 degrees in a slash (a cast keeps the staff up: over 30)
      const turn = span(fr.map((f) => angle(bone(f, 'chest'))), true);
      expect(turn, `${id} chest turn`).toBeGreaterThan(an.weaponTrack ? 40 : 30);
    }
    console.log(lines.join('\n'));
  }, 600_000);

  it('freezes attacker and victim together for the hit-stop, scaled by the hit and capped', () => {
    expect(hitStopFor(0)).toBe(0.05);
    expect(hitStopFor(1)).toBeGreaterThan(hitStopFor(0.5));
    expect(hitStopFor(5)).toBe(0.1);
    for (const { id, data } of subjects) {
      const { a, v, hitAt } = duel(data);
      expect(hitAt, `${id} hit`).toBeGreaterThan(0);
      const stop = a[hitAt]!.hit!.hitStop;
      const n = Math.round(stop * FPS);
      // both stand still for the same frames: the attacker's pose and the victim's motion time
      const frozenA = a.slice(hitAt + 1).findIndex((f) => f.frozen <= 0);
      const frozenV = v.slice(hitAt + 1).findIndex((f) => f.frozen <= 0);
      expect(frozenA, `${id} attacker frozen frames`).toBeGreaterThanOrEqual(n - 1);
      expect(frozenA, `${id} attacker frozen frames`).toBeLessThanOrEqual(n);
      expect(frozenV).toBe(frozenA);
      const h0 = bone(a[hitAt + 1]!, 'chest');
      const h1 = bone(a[hitAt + frozenA]!, 'chest');
      expect(Math.hypot(h0.worldX - h1.worldX, h0.worldY - h1.worldY), `${id} attacker still in the hit-stop`).toBeLessThan(1e-6);
      expect(v[hitAt + frozenA]!.time, `${id} victim's hurt waits for the hit-stop`).toBe(0);
    }
  }, 600_000);

  it('the victim shakes (halving each frame), flashes white, leans back at once and is knocked back mostly at first', () => {
    for (const { id, data } of subjects) {
      const { v, hitAt } = duel(data);
      const after = v.slice(hitAt);
      // shake: left-right, halving every frame
      const sx = after.slice(0, 5).map((f) => f.offset[0]);
      expect(Math.abs(sx[0]!), `${id} shake`).toBeGreaterThan(0.005 * data.height);
      for (let i = 1; i < sx.length; i++) {
        if (!sx[i]) break;
        expect(sx[i]! * sx[i - 1]!).toBeLessThan(0);
        expect(Math.abs(sx[i]!) / Math.abs(sx[i - 1]!)).toBeCloseTo(0.5, 6);
      }
      // flash: 0.8-1 for its first two frames, gone within seven
      const tint = after.map((f) => f.tint?.amount ?? 0);
      expect(tint[0]).toBeGreaterThanOrEqual(0.8);
      expect(tint[1]).toBeGreaterThanOrEqual(0.8);
      expect(tint.findIndex((x) => x === 0), `${id} flash fades`).toBeLessThanOrEqual(Math.ceil((FLASH_HOLD + FLASH_FADE) * FPS) + 1);
      // the hurt pose is reached inside the freeze: the chest leaned back by 15 degrees or more on its first frame
      const lean = wrap(angle(bone(after[after.findIndex((f) => f.frozen <= 0) - 1]!, 'chest')) - angle(bone(v[hitAt - 1]!, 'chest')));
      expect(lean, `${id} lean-back`).toBeGreaterThan(15);
      // knockback: away from the foe, none in the freeze, 70% of it in the first three frames of the hurt
      const xs = after.map((f) => f.rootMotion[0]);
      const total = xs.reduce((s, x) => s + x, 0);
      expect(total, `${id} knocked back`).toBeLessThan(-0.05 * data.height);
      const upTo = (t: number): number => {
        let s = 0;
        for (const f of after) {
          s += f.rootMotion[0];
          if (f.time >= t - 1e-9) break;
        }
        return s / total;
      };
      expect(upTo(1e-9), `${id} no knockback in the freeze`).toBeLessThan(0.45);
      expect(upTo(3 / FPS), `${id} knockback in 3 frames`).toBeGreaterThanOrEqual(0.68);
      expect(upTo(3 / FPS), `${id} knockback in 3 frames`).toBeLessThan(0.85);
      expect(upTo(0.25), `${id} knockback done`).toBeGreaterThan(0.95);
    }
  }, 600_000);

  it('idles alive: body rise about 1%, chest tilt 2-4 degrees, upper arms 10-15, head 0.15-0.35 s behind; the loop closes', () => {
    const lines: string[] = [];
    for (const { id, data } of subjects) {
      const T = len(data, 'standby');
      expect(T).toBeGreaterThanOrEqual(1);
      expect(T).toBeLessThanOrEqual(1.5);
      const fr = every(data, 'standby', true);
      const y = (n: string): number[] => fr.map((f) => bone(f, n).worldY);
      const a = (n: string): number[] => fr.map((f) => angle(bone(f, n)));
      const rise = span(y('chest')) / data.height;
      const tilt = span(a('chest'), true);
      const armN = span(a('armN1'), true);
      const armF = span(a('armF1'), true);
      const peak = (v: number[]): number => fr[v.indexOf(Math.max(...v))]!.time;
      const lag = (((peak(y('head')) - peak(y('chest'))) % T) + T) % T;
      lines.push(`${id}: rise ${(rise * 100).toFixed(2)}%, rises in ${((peak(y('chest')) / T) * 100).toFixed(0)}% of the loop, chest tilt ${tilt.toFixed(1)}, upper arms ${armN.toFixed(1)} / ${armF.toFixed(1)}, head lag ${lag.toFixed(2)} s`);
      expect(rise, `${id} rise`).toBeGreaterThanOrEqual(0.007);
      expect(rise, `${id} rise`).toBeLessThanOrEqual(0.014);
      expect(peak(y('chest')) / T, `${id} rises in a third`).toBeGreaterThan(0.25);
      expect(peak(y('chest')) / T, `${id} rises in a third`).toBeLessThan(0.42);
      expect(tilt, `${id} chest tilt`).toBeGreaterThanOrEqual(2);
      expect(tilt, `${id} chest tilt`).toBeLessThanOrEqual(4);
      for (const s of [armN, armF]) {
        expect(s, `${id} upper arm`).toBeGreaterThanOrEqual(10);
        expect(s, `${id} upper arm`).toBeLessThanOrEqual(15);
      }
      expect(lag, `${id} head lag`).toBeGreaterThanOrEqual(0.15);
      expect(lag, `${id} head lag`).toBeLessThanOrEqual(0.35);
      // the loop closes, physics and all: the next loop starts where this one did
      const [f0, f1] = sampleMotionFrames(data, 'standby', [0, T], { loop: true });
      for (const n of ['hip', 'chest', 'head', 'armN2', 'handF', ...data.chains.flatMap((c) => c.idx.map((i) => data.bones[i]!.name))]) {
        const p = bone(f0!, n);
        const q = bone(f1!, n);
        expect(Math.hypot(p.worldX - q.worldX, p.worldY - q.worldY), `${id} loop ${n}`).toBeLessThan(1);
      }
    }
    console.log(lines.join('\n'));
  }, 600_000);

  it('keeps the physics stable on every character: bounded in a dash and a hurt, at rest after', () => {
    for (const { id, data } of subjects) {
      const inst = new CharacterInstance(data);
      inst.play('standby');
      inst.play('dash', { loop: false });
      const lim = { turn: 0, shift: 0 };
      for (let i = 0; i < 40; i++) {
        inst.step(DT, { rootVelocity: [i < 20 ? 2.5 * data.height : 0, 0] });
        const e = inst.physics.extent();
        lim.turn = Math.max(lim.turn, e.turn);
        lim.shift = Math.max(lim.shift, e.shift);
        for (const b of inst.pose().bones) expect(Number.isFinite(b.worldX + b.worldY), `${id} ${b.name}`).toBe(true);
      }
      inst.takeHit(hitInfo('hit', 2));
      for (let i = 0; i < 40; i++) inst.step(DT);
      // the state's safety bound (the pose itself eases toward each part's own, smaller limit)
      expect(lim.turn, `${id} turn`).toBeLessThanOrEqual(2.5 * 34 + 1e-6);
      expect(lim.shift, `${id} shift`).toBeLessThanOrEqual(2.5 * 0.022 * data.height + 1e-6);
      // standing still, it settles (the held dash pose has nothing keyed that moves)
      inst.play('dash', { loop: true });
      for (let i = 0; i < 180; i++) inst.step(DT);
      const e = inst.physics.extent();
      expect(e.turn, `${id} settles`).toBeLessThan(0.5);
      expect(e.shift, `${id} settles`).toBeLessThan(0.5);
    }
  }, 600_000);

  it('swings hair and skirts with the travel the player feeds in, back against it', () => {
    for (const { id, data } of subjects) {
      if (!data.chains.length) continue;
      // the same walk twice, in place and travelling toward +x: frame by frame, how much more each chain's first bone
      // has turned clockwise (hanging down, its tip lagging back toward -x)
      const still = new CharacterInstance(data);
      const going = new CharacterInstance(data);
      still.play('move');
      going.play('move');
      let s = 0;
      for (let i = 0; i < 90; i++) {
        still.step(DT);
        going.step(DT, { rootVelocity: [data.animations.move!.groundSpeed!, 0] });
        if (i >= 30) for (const c of data.chains) s += wrap(angle(going.sk.bones[c.idx[0]!]!) - angle(still.sk.bones[c.idx[0]!]!));
      }
      expect(s / 60 / data.chains.length, `${id} chains trail the walk`).toBeLessThan(-1);
    }
  }, 600_000);

  // Owner 2026-12-07 ("现在移动的姿势好奇怪"): a 5-10% hop bounce on planted feet sank every walk into a half squat; the
  // walk now stays upright with a small bounce, and the head's nod carries the liveliness.
  it('walks with a bounce of 1-4% of the height, the head landing late, feet planted on the ground', () => {
    const lines: string[] = [];
    for (const { id, data } of subjects) {
      const an = data.animations.move!;
      const fr = every(data, 'move', true, 2);
      const head = fr.map((f) => bone(f, 'head').worldY);
      const chest = fr.map((f) => bone(f, 'chest').worldY);
      const bounce = span(head) / data.height;
      // per step, the head's top comes 0.5-2.5 frames after the chest's
      const half = Math.round((len(data, 'move') / 2) * FPS);
      const top = (v: number[], k: number): number => {
        const s = v.slice(k * half, (k + 1) * half);
        return k * half + s.indexOf(Math.max(...s));
      };
      const late = top(head, 1) - top(chest, 1);
      lines.push(`${id}: bounce ${(bounce * 100).toFixed(2)}%, head ${late} frames after the chest`);
      expect(bounce, `${id} bounce`).toBeGreaterThanOrEqual(0.01);
      expect(bounce, `${id} bounce`).toBeLessThanOrEqual(0.04);
      expect(late, `${id} head late`).toBeGreaterThanOrEqual(1);
      expect(late, `${id} head late`).toBeLessThanOrEqual(3);
      // the body squashes and stretches a little (more reads as rubber), keeping its volume
      const sx = an.timelines.find((t) => data.bones[t.index]!.name === 'spine' && t.type === 'scale')!.keys;
      const squash = Math.max(...sx.map((k) => k.a)) - Math.min(...sx.map((k) => k.a));
      expect(squash).toBeGreaterThan(0.03);
      expect(squash).toBeLessThan(0.06);
      for (const k of sx) expect(k.a * k.b).toBeCloseTo(1, 9);
      // a planted foot does not slide: its world x moves back at the ground speed while it is down
      const speed = an.groundSpeed! / FPS;
      for (const s of ['N', 'F']) {
        for (let i = 1; i < fr.length; i++) {
          const [p, q] = [bone(fr[i - 1]!, `foot${s}`), bone(fr[i]!, `foot${s}`)];
          const [tp, tq] = [bone(fr[i - 1]!, `tgt${s}`), bone(fr[i]!, `tgt${s}`)];
          const down = Math.abs(tp.worldY - tq.worldY) < 1e-6 && Math.abs(q.worldY - bone(fr[0]!, `tgt${s}`).worldY) < 2;
          if (!down || i === 1) continue;
          expect(Math.abs(q.worldX - p.worldX + speed), `${id} foot ${s} slides at ${fr[i]!.time.toFixed(3)}`).toBeLessThan(0.1 * speed + 0.5);
        }
      }
      // and never sinks: the soles stay on or above the ground
      // (measured against the character's own standing soles: some drawings sit their boots a little below the ground)
      const [stand] = sampleMotionFrames(data, 'standby', [0]);
      let sole = Infinity;
      for (const m of stand!.meshes) if (/shin|leg/u.test(m.name)) for (let i = 1; i < m.vertices.length; i += 2) sole = Math.min(sole, m.vertices[i]!);
      for (const f of fr) {
        const feet = ['footN', 'footF'].map((n) => bone(f, n));
        const reach = Math.max(...['footN', 'footF'].map((n) => data.bones[data.boneIndex[n]!]!.len)) * 0.8;
        for (const m of f.meshes) {
          if (!/shin|leg/u.test(m.name)) continue;
          for (let i = 0; i < m.vertices.length; i += 2) {
            const [x, y] = [m.vertices[i]!, m.vertices[i + 1]!];
            if (feet.some((b) => Math.hypot(x - b.worldX, y - b.worldY) < reach)) expect(y, `${id} sole at ${f.time.toFixed(3)}`).toBeGreaterThan(Math.min(sole, 0) - 0.015 * data.height);
          }
        }
      }
    }
    console.log(lines.join('\n'));
  }, 600_000);

  it('draws a weapon trail only around the strike, ahead of the weapon at the impact', () => {
    for (const { id, data } of subjects) {
      const an = data.animations.attack!;
      const b = an.beats!;
      const ts = an.timeScale || 1;
      const { a, hitAt } = duel(data);
      const on = a.map((f, i) => (f.trail ? i : -1)).filter((i) => i >= 0);
      expect(on.length, `${id} trail frames`).toBeGreaterThan(3);
      for (const i of on) {
        const f = a[i]!;
        // around the strike: from just before it leaves to a few frames after the impact (the hit-stop holds it)
        expect(f.time, `${id} trail at ${f.time.toFixed(3)}`).toBeGreaterThanOrEqual(b.windup - (2 * ts) / FPS);
        expect(f.time, `${id} trail at ${f.time.toFixed(3)}`).toBeLessThanOrEqual(b.impact + (6 * ts) / FPS);
        const t = f.trail!;
        expect(t.vertices.length).toBe(t.alpha.length * 2);
        for (const x of t.vertices) expect(Number.isFinite(x)).toBe(true);
        for (const x of t.alpha) expect(x).toBeGreaterThanOrEqual(0);
      }
      // nothing before the anticipation ends or once the recovery is under way
      expect(a.filter((f) => f.trail && (f.time < b.windup - (2 * ts) / FPS || f.time > b.impact + (6 * ts) / FPS))).toEqual([]);
      // at the impact the swoosh's front runs a little past the weapon tip, the way it swung
      const f = a[hitAt]!;
      const t = f.trail!;
      const sh = bone(f, 'armN1');
      const w = bone(f, data.weaponBone);
      const [x, y] = data.weapon.tip;
      const tip = [w.a * x + w.b * y + w.worldX, w.c * x + w.d * y + w.worldY];
      const ang = (px: number, py: number): number => Math.atan2(py - sh.worldY, px - sh.worldX);
      const n = t.vertices.length / 4;
      const front = ang(t.vertices[(n - 1) * 4]!, t.vertices[(n - 1) * 4 + 1]!);
      const back = ang(t.vertices[0]!, t.vertices[1]!);
      const atTip = ang(tip[0]!, tip[1]!);
      // the way it swung: its newest stretch (a swing can sweep more than half a turn)
      const prev = ang(t.vertices[(n - 3) * 4]!, t.vertices[(n - 3) * 4 + 1]!);
      void back;
      const dir = Math.sign(wrap(((front - prev) * 180) / Math.PI));
      expect(dir * wrap(((front - atTip) * 180) / Math.PI), `${id} trail ahead of the tip`).toBeGreaterThan(0);
    }
  }, 600_000);

  it('leaves 3-5 fading afterimages behind a dash, none standing still', () => {
    for (const { id, data } of subjects) {
      const inst = new CharacterInstance(data);
      inst.play('standby');
      for (let i = 0; i < 20; i++) inst.step(DT);
      expect(inst.pose().ghosts, `${id} standby`).toEqual([]);
      inst.play('dash', { loop: false });
      let most = 0;
      let last: PoseFrame | null = null;
      for (let i = 0; i < 20; i++) {
        inst.step(DT, { rootVelocity: [2 * data.height, 0] });
        last = inst.pose();
        most = Math.max(most, last.ghosts.length);
      }
      expect(most, `${id} afterimages`).toBeGreaterThanOrEqual(3);
      expect(most, `${id} afterimages`).toBeLessThanOrEqual(5);
      // oldest first: further behind and fainter
      const g = last!.ghosts;
      for (let i = 1; i < g.length; i++) {
        expect(g[i]!.alpha).toBeGreaterThan(g[i - 1]!.alpha);
        expect(g[i]!.offset[0]).toBeGreaterThan(g[i - 1]!.offset[0]);
      }
      expect(g[0]!.meshes.length).toBe(last!.meshes.length);
    }
  }, 600_000);

  it('plays an attack on the upper body over the walk: the legs keep walking, the waist blends, then it fades out', () => {
    for (const { id, data } of subjects) {
      const walk = new CharacterInstance(data);
      const both = new CharacterInstance(data);
      walk.play('move');
      both.play('move');
      for (let i = 0; i < 10; i++) {
        walk.step(DT);
        both.step(DT);
      }
      both.playUpper('attack');
      let hits = 0;
      let turned = 0;
      for (let i = 0; i < 60; i++) {
        walk.step(DT);
        both.step(DT);
        const [fw, fb] = [walk.pose(), both.pose()];
        if (fb.hit) hits++;
        // the legs and hips are the walk's, exactly
        for (const n of ['hip', 'legN1', 'legN2', 'footN', 'legF1', 'legF2', 'footF', 'tgtN', 'tgtF']) {
          const [p, q] = [bone(fw, n), bone(fb, n)];
          expect(Math.hypot(p.worldX - q.worldX, p.worldY - q.worldY) + Math.abs(wrap(angle(p) - angle(q))), `${id} ${n} at ${i}`).toBeLessThan(1e-6);
        }
        turned = Math.max(turned, Math.abs(wrap(angle(bone(fb, 'chest')) - angle(bone(fw, 'chest')))));
      }
      expect(hits, `${id} hit event from the upper layer`).toBe(1);
      expect(turned, `${id} upper body attacks`).toBeGreaterThan(10);
      // gone after its end and the fade back
      expect(both.state.upper, `${id} upper layer faded out`).toBeNull();
    }
  }, 600_000);
});
