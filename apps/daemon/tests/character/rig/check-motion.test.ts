/**
 * The frame-by-frame motion checks.
 *
 * The first block runs everywhere: each check on frames made by hand (a few bones, square meshes), one good and one bad.
 * The second needs the bone-rig prototype (PIXO_RIG_PROTOTYPE_DIR): no approved character (the four built with the palm
 * hold, every armour and weapon variant) fails a check, with no exceptions; and every check fires on a bad sample rebuilt
 * from a real problem by changing the approved data.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

import { buildCharacter, prototypeSource } from '../../../src/character/rig/character.js';
import {
  checkArmSnap,
  checkBodyPop,
  checkFaceCovered,
  checkFistOnFace,
  checkFootInGround,
  checkFootSlide,
  checkHandHidden,
  checkHitForward,
  checkJointsBent,
  checkKneeSide,
  checkKneeSnap,
  checkLegLocked,
  checkLoopSeam,
  checkMeshFlipped,
  checkMeshSpike,
  checkMotions,
  checkSampled,
  checkSetupFlash,
  checkWeaponBehindArm,
  checkWeaponHang,
  checkWeaponInGround,
  checkWeaponReverses,
  checkWeaponTwisted,
  MOTION_CHECKS,
  MOTION_LIMITS,
  type Measured,
  type MotionSubject,
  type SampledMotion,
} from '../../../src/character/rig/check/motion.js';
import { facePoints, meshSetup } from '../../../src/character/rig/check/motion-subject.js';
import { describeFinding, type FixKind } from '../../../src/character/rig/check/report.js';
import {
  buildCharacterData,
  createCharacter,
  fitWeaponToGround,
  meshWorld,
  SLASH,
  Skeleton,
  type CharacterData,
  type MeshData,
  type MeshPose,
  type PoseFrame,
} from '../../../src/character/rig/pose/index.js';
import { decodeTexture, type Raster } from '../../../src/character/rig/render.js';
import type { Point, RigData } from '../../../src/character/rig/types.js';

const L = MOTION_LIMITS;

// --- frames made by hand

interface B {
  name: string;
  x?: number;
  y?: number;
  /** World turn, degrees. */
  deg?: number;
}

const NAMES = ['root', 'hip', 'chest', 'head', 'face', 'armN1', 'armN2', 'handN', 'weapon', 'legN1', 'legN2', 'footN', 'tgtN', 'legF1', 'legF2', 'footF', 'tgtF'];
const INDEX = Object.fromEntries(NAMES.map((n, i) => [n, i]));

function frame(time: number, bones: B[] = [], meshes: MeshPose[] = [], extra: Partial<PoseFrame> = {}): PoseFrame {
  const by = new Map(bones.map((b) => [b.name, b]));
  return {
    time,
    motion: 'm',
    from: null,
    upper: null,
    bones: NAMES.map((name) => {
      const b = by.get(name);
      const r = ((b?.deg ?? 0) * Math.PI) / 180;
      return { name, a: Math.cos(r), b: -Math.sin(r), c: Math.sin(r), d: Math.cos(r), worldX: b?.x ?? 0, worldY: b?.y ?? 0 };
    }),
    meshes,
    drawOrder: meshes.map((m) => m.name),
    events: [],
    hit: null,
    frozen: 0,
    offset: [0, 0],
    tint: null,
    rootMotion: [0, 0],
    trail: null,
    ghosts: [],
    ...extra,
  };
}

function mesh(name: string, o: Partial<MeshData> = {}): MeshData {
  return { name, slot: name, near: false, uvs: new Float32Array(8), triangles: [0, 1, 2, 0, 2, 3], weights: [], rigid: [], vertexCount: 4, ...o };
}

/** A posed square mesh, corners counter-clockwise from the bottom left. */
function square(m: MeshData, x0: number, y0: number, x1: number, y1: number): MeshPose {
  return { name: m.name, slot: m.slot, mesh: m, vertices: Float32Array.from([x0, y0, x1, y0, x1, y1, x0, y1]) };
}

function subject(o: Partial<MotionSubject> = {}): MotionSubject {
  return {
    at: 'test',
    height: 100,
    bones: { ...INDEX },
    origin: [0, 100],
    palm: false,
    fistRadius: 2,
    kneeDrawn: {},
    setupBones: NAMES.map((): Point => [0, 0]),
    meshes: {},
    soleY: 0,
    ...o,
  };
}

function motion(frames: PoseFrame[], o: Partial<SampledMotion> = {}): SampledMotion {
  return { name: 'm', loop: false, ts: 1, duration: frames.length / 60, frames, hangs: false, ...o };
}

const times = (n: number): number[] => Array.from({ length: n }, (_, i) => i / 60);

function expectOver(r: Measured | null, part?: string): Measured {
  expect(r).not.toBeNull();
  expect(r!.over, r!.text).toBe(true);
  if (part) expect(r!.part).toBe(part);
  return r!;
}

function expectFine(r: Measured | null): void {
  if (r) expect(r.over, r.text).toBe(false);
}

/** A leg: thigh straight down from the hip at `x`, the shin bent `knee` degrees. */
const leg = (s: string, knee: number, x = 0): B[] => [
  { name: `leg${s}1`, x, y: 50, deg: -90 },
  { name: `leg${s}2`, x, y: 25, deg: -90 + knee },
];

describe('motion checks on frames made by hand', () => {
  it('knee snap: a knee that jumps between two frames, not one that bends smoothly', () => {
    const smooth = times(20).map((t, i) => frame(t, leg('N', -10 - i)));
    expectFine(checkKneeSnap(subject(), motion(smooth), L));
    const snap = times(20).map((t, i) => frame(t, leg('N', i === 10 ? -40 : -10)));
    const r = expectOver(checkKneeSnap(subject(), motion(snap), L), 'legN2');
    expect(r.frame).toBe(10);
    expect(r.fix.kind).toBe('motion');
  });

  it('body pop: a hip that jumps, unless it is in the impact hold', () => {
    const fr = times(20).map((t, i) => frame(t, [{ name: 'hip', y: i === 8 ? 10 : 0 }]));
    const r = expectOver(checkBodyPop(subject(), motion(fr), L), 'hip');
    expect(r.frame).toBe(8);
    expect(r.measured).toBeCloseTo(0.2, 6);
    expectFine(checkBodyPop(subject(), motion(fr, { hold: [7 / 60, 9 / 60] }), L));
  });

  it('arm snap: a shoulder jump of 30 degrees a frame squared fails, but not inside the strike', () => {
    const fr = times(20).map((t, i) => frame(t, [{ name: 'armN1', deg: i === 10 ? 30 : 0 }]));
    expectOver(checkArmSnap(subject(), motion(fr), L), 'armN1');
    expectFine(checkArmSnap(subject(), motion(fr, { beats: { windup: 9 / 60, impact: 11 / 60, end: 1 } }), L));
  });

  it('weapon reverses: back on itself at speed, except while the swing turns round at the wind-up', () => {
    const xs = [0, 10, 20, 30, 20, 10, 0];
    const fr = xs.map((x, i) => frame(i / 60, [{ name: 'weapon', x }]));
    const s = subject({ palm: true });
    const r = expectOver(checkWeaponReverses(s, motion(fr), L), 'weapon');
    expect(r.frame).toBe(3);
    expectFine(checkWeaponReverses(s, motion(fr, { beats: { windup: 3 / 60, impact: 5 / 60, end: 1 } }), L));
    // slow: a weapon easing to a stop and back
    const slow = [0, 0.2, 0.3, 0.2, 0].map((x, i) => frame(i / 60, [{ name: 'weapon', x }]));
    expectFine(checkWeaponReverses(s, motion(slow), L));
  });

  it('setup flash: the first frame at the setup pose and the next instant posed', () => {
    const s = subject();
    const posed = frame(0, [{ name: 'hip', y: -20 }]);
    const r = expectOver(checkSetupFlash(s, motion([posed], { start: [frame(0), posed] }), L), 'hip');
    expect(r.frame).toBe(0);
    expect(r.fix.kind).toBe('engine');
    expectFine(checkSetupFlash(s, motion([posed], { start: [posed, posed] }), L));
  });

  it('loop seam: keys whose last instant does not meet the first, and a pose that drifts in a cycle', () => {
    const s = subject();
    const f = frame(0, [{ name: 'hip', y: 5 }]);
    const ends = (y: number): [Point[], Point[]] => [NAMES.map((): Point => [0, 0]), NAMES.map((n): Point => [0, n === 'footN' ? y : 0])];
    expectFine(checkLoopSeam(s, motion([f], { loop: true, start: [f, f], cycle: f, ends: ends(0.2) }), L));
    expectOver(checkLoopSeam(s, motion([f], { loop: true, start: [f, f], cycle: f, ends: ends(3) }), L), 'footN');
    expectOver(checkLoopSeam(s, motion([f], { loop: true, start: [f, f], cycle: frame(1, [{ name: 'hip', y: 7 }]) }), L), 'hip');
    expect(checkLoopSeam(s, motion([f], { start: [f, f], cycle: f }), L)).toBeNull();
  });

  it('face covered: the arm drawn over the face, not the arm behind the head', () => {
    const head = mesh('head');
    const arm = mesh('armNear', { near: true });
    // the face fills the head square; samples fixed to its two triangles
    const samples = facePoints({ at: [50, 50], radii: [40, 40], angle: 0 }, 9).map(([x, y]) => (y <= x ? { tri: 0, w: [1 - x / 100, x / 100 - y / 100, y / 100] as [number, number, number] } : { tri: 1, w: [1 - y / 100, x / 100, y / 100 - x / 100] as [number, number, number] }));
    const s = subject({ face: { bone: INDEX.face!, clear: 50, samples: { head: samples } } });
    const over = frame(0, [], [square(head, 0, 0, 100, 100), square(arm, 0, 0, 50, 100)]);
    const under = frame(0, [], [square(arm, 0, 0, 50, 100), square(head, 0, 0, 100, 100)]);
    const r = expectOver(checkFaceCovered(s, motion([under, over]), L), 'armNear');
    expect(r.frame).toBe(1);
    expect(r.measured).toBeGreaterThan(0.4);
    expect(r.measured).toBeLessThan(0.6);
    expectFine(checkFaceCovered(s, motion([under]), L));
  });

  it('fist on face: the fist at the face at the impact', () => {
    const s = subject({ face: { bone: INDEX.face!, clear: 50, samples: {} } });
    const beats = { windup: 0.05, impact: 0.1, end: 0.3 };
    const fr = times(12).map((t) => frame(t, [{ name: 'face', x: 0, y: 100 }, { name: 'handN', x: t >= 0.1 ? 20 : 80, y: 100 }]));
    const r = expectOver(checkFistOnFace(s, motion(fr, { beats }), L), 'handN');
    expect(r.time).toBeCloseTo(0.1, 6);
    const clear = times(12).map((t) => frame(t, [{ name: 'face', x: 0, y: 100 }, { name: 'handN', x: 60, y: 100 }]));
    expectFine(checkFistOnFace(s, motion(clear, { beats }), L));
  });

  it('hand hidden: the fist inside the head and drawn under it for long, but not in the wind-up', () => {
    const head = mesh('head', { slot: 'head' });
    const fist = mesh('fistN', { near: true, of: 'armNear' });
    const hid = (t: number): PoseFrame => frame(t, [], [square(fist, 45, 45, 55, 55), square(head, 0, 0, 100, 100)]);
    const fr = times(30).map(hid);
    const r = expectOver(checkHandHidden(subject(), motion(fr), L), 'handN');
    expect(r.measured).toBeCloseTo(0.5, 6);
    expectFine(checkHandHidden(subject(), motion(fr.slice(0, 5)), L));
    // in front of the head it shows
    const shown = times(30).map((t) => frame(t, [], [square(head, 0, 0, 100, 100), square(fist, 45, 45, 55, 55)]));
    expectFine(checkHandHidden(subject(), motion(shown), L));
  });

  it('weapon twisted: the hand turned round at the wrist from how it is drawn', () => {
    const s = subject({ weapon: { bone: INDEX.weapon!, guard: [0, 0], tip: [10, 0], drawn: 90 }, wrist: 0 });
    const fr = (wrist: number): PoseFrame[] => [frame(0, [{ name: 'armN2', deg: -90 }, { name: 'handN', deg: -90 + wrist }])];
    expectFine(checkWeaponTwisted(s, motion(fr(20)), L));
    const r = expectOver(checkWeaponTwisted(s, motion(fr(170)), L), 'handN');
    expect(r.measured).toBeCloseTo(170, 6);
  });

  it('weapon in the ground: lower than the motion allows', () => {
    const grip = mesh('grip', { slot: 'grip' });
    const s = subject({ palm: true, weapon: { bone: INDEX.weapon!, guard: [0, 0], tip: [10, 0], drawn: 90 } });
    const fr = (y: number): PoseFrame[] => [frame(0, [], [square(grip, 0, y, 10, 50)])];
    expectFine(checkWeaponInGround(s, motion(fr(5), { name: 'standby', hangs: true }), L));
    const r = expectOver(checkWeaponInGround(s, motion(fr(1), { name: 'standby', hangs: true }), L), 'weapon');
    expect(r.limit).toBeCloseTo(1.5, 6);
    expect(r.fix.kind).toBe('param');
    expectFine(checkWeaponInGround(s, motion(fr(-1), { name: 'attack' }), L));
    expectOver(checkWeaponInGround(s, motion(fr(-3), { name: 'attack' }), L));
  });

  it('hit not forward: the weapon pointing at the foe on the hit frame', () => {
    const s = subject({ weapon: { bone: INDEX.weapon!, guard: [0, 0], tip: [10, 0], drawn: 90 } });
    const hit = (deg: number): PoseFrame[] => [frame(0, [{ name: 'weapon', deg }]), frame(1 / 60, [{ name: 'weapon', deg }], [], { events: ['hit'] })];
    expectFine(checkHitForward(s, motion(hit(-10), { attack: 'slash' }), L));
    const r = expectOver(checkHitForward(s, motion(hit(150), { attack: 'slash' }), L), 'weapon');
    expect(r.frame).toBe(1);
    expectFine(checkHitForward(s, motion(hit(70), { attack: 'cast' }), L));
  });

  it('weapon behind the arm: arm, weapon, fist is the only order with the fist overlay', () => {
    const s = subject({ palm: true, weapon: { bone: INDEX.weapon!, guard: [0, 0], tip: [10, 0], drawn: 90 } });
    const arm = mesh('armNear', { near: true });
    const grip = mesh('grip', { slot: 'grip', near: true });
    const fist = mesh('fistN', { near: true, of: 'armNear' });
    const f = (order: MeshData[]): PoseFrame => frame(0, [], order.map((m) => square(m, 0, 0, 1, 1)));
    expectFine(checkWeaponBehindArm(s, motion([f([arm, grip, fist])])));
    const r = expectOver(checkWeaponBehindArm(s, motion([f([arm, grip, fist]), f([grip, arm, fist])])), 'grip');
    expect(r.frame).toBe(1);
    expect(r.fix.kind).toBe('rig');
  });

  it('weapon hangs wrong: drawn head-up, hanging head-down', () => {
    const s = subject({ palm: true, weapon: { bone: INDEX.weapon!, guard: [0, 0], tip: [10, 0], drawn: 80 } });
    const rest = (deg: number): SampledMotion => motion([frame(0, [{ name: 'weapon', deg }])], { name: 'standby', hangs: true });
    expectFine(checkWeaponHang(s, rest(70), L));
    const r = expectOver(checkWeaponHang(s, rest(-100), L), 'weapon');
    expect(r.text).toContain('head-down');
  });

  it('foot slide and foot in the ground', () => {
    const fr = times(10).map((t, i) => frame(t, [{ name: 'footN', x: i * 1 }, { name: 'tgtN' }]));
    const r = expectOver(checkFootSlide(subject(), motion(fr), L), 'footN');
    expect(r.measured).toBeCloseTo(0.09, 6);
    // the walk's planted foot slides back at the ground speed: that is the character walking on
    const walk = times(10).map((t, i) => frame(t, [{ name: 'footN', x: -i }, { name: 'footF', x: 20 - i }]));
    expectFine(checkFootSlide(subject(), motion(walk, { groundSpeed: 60 }), L));
    // a lifted foot moves freely
    const lifted = times(10).map((t, i) => frame(t, [{ name: 'footN', x: i * 5 }, { name: 'tgtN', y: 10 }]));
    expectFine(checkFootSlide(subject(), motion(lifted), L));
    const boot = mesh('shinNear');
    const s = subject({ meshes: { shinNear: meshSetup([0, 0, 10, 0, 10, 10, 0, 10], boot.triangles, [0, 1]) } });
    expectFine(checkFootInGround(s, motion([frame(0, [], [square(boot, 0, -1, 10, 10)])]), L));
    expectOver(checkFootInGround(s, motion([frame(0, [], [square(boot, 0, -3, 10, 10)])]), L), 'shinNear');
  });

  it('knees: on the drawn side, never straight, never folded', () => {
    const s = subject({ kneeDrawn: { N: 2 } });
    const legs = (knee: number): SampledMotion => motion([frame(0, [...leg('N', knee), ...leg('F', -20, 30)])]);
    expectFine(checkKneeSide(s, legs(-20), L));
    const r = expectOver(checkKneeSide(s, legs(20), L), 'legN2');
    expect(r.fix.kind).toBe('engine');
    // drawn bent backward, it keeps bending backward
    expectFine(checkKneeSide(subject({ kneeDrawn: { N: 30 } }), legs(20), L));
    expectOver(checkLegLocked(s, legs(-2), L), 'legN2');
    expectFine(checkLegLocked(s, legs(-8), L));
    expectOver(checkJointsBent(s, legs(-170), L), 'legN2');
    expectFine(checkJointsBent(s, legs(-100), L));
  });

  it('mesh: a torn edge and a part turned over, only where they show', () => {
    const part = mesh('torso');
    const cover = mesh('cape');
    const st = meshSetup([0, 0, 10, 0, 10, 10, 0, 10], part.triangles);
    const s = subject({ meshes: { torso: st } });
    const torn: MeshPose = { ...square(part, 0, 0, 10, 10), vertices: Float32Array.from([0, 0, 10, 0, 10, 20, 0, 10]) };
    expectFine(checkMeshSpike(s, motion([frame(0, [], [torn])]), L));
    const spiked: MeshPose = { ...square(part, 0, 0, 10, 10), vertices: Float32Array.from([0, 0, 10, 0, 40, 40, 0, 10]) };
    const r = expectOver(checkMeshSpike(s, motion([frame(0, [], [spiked])]), L), 'torso');
    expect(r.fix.kind).toBe('engine');
    // under a part drawn over it, it does not show
    expectFine(checkMeshSpike(s, motion([frame(0, [], [spiked, square(cover, -10, -10, 60, 60)])]), L));
    const flipped: MeshPose = { ...square(part, 0, 0, 10, 10), vertices: Float32Array.from([0, 0, 0, 10, 10, 10, 10, 0]) };
    expectOver(checkMeshFlipped(s, motion([frame(0, [], [flipped])]), L), 'torso');
    expectFine(checkMeshFlipped(s, motion([frame(0, [], [square(part, 0, 0, 10, 10)])]), L));
  });

  it('turns broken limits into findings in drawing pixels, and lists the checks that ran', () => {
    const fr = times(20).map((t, i) => frame(t, [{ name: 'hip', x: 10, y: i === 8 ? 10 : 0 }]));
    const res = checkSampled(subject(), [motion(fr, { name: 'standby' })]);
    const pop = res.findings.find((f) => f.code === 'body-pop')!;
    expect(pop).toMatchObject({ level: 'fail', at: 'test', motion: 'standby', part: 'hip', frame: 8 });
    // character (10, 10) is drawing (10, 90) with the origin at (0, 100)
    expect(pop.point).toEqual([10, 90]);
    expect(describeFinding(pop)).toContain('body-pop');
    expect(res.checked).toContain('body-pop');
    expect(res.checked.every((c) => (MOTION_CHECKS as readonly string[]).includes(c))).toBe(true);
    expect(res.measures.length).toBeGreaterThan(res.findings.length);
  });
});

// --- the prototype characters

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const BUILT = path.join(WORKTREE, '.tmp', 'rig-build');
const OUT = path.join(WORKTREE, '.tmp', 'rig-check');
const CHARS = ['girl', 'mage', 'brute', 'smith'];

interface Approved {
  id: string;
  c: string;
  rig: RigData;
  atlas: Raster;
}

const approved: Approved[] = [];

async function load(): Promise<void> {
  for (const c of CHARS) {
    const dir = path.join(BUILT, c);
    const ids = existsSync(dir) ? readdirSync(dir).filter((v) => existsSync(path.join(dir, v, 'rig-data.json'))) : [];
    if (ids.length) {
      for (const id of ids) {
        approved.push({
          id,
          c,
          rig: JSON.parse(readFileSync(path.join(dir, id, 'rig-data.json'), 'utf8')) as RigData,
          atlas: await decodeTexture(readFileSync(path.join(dir, id, 'atlas.png'))),
        });
      }
    } else {
      for (const v of (await buildCharacter(prototypeSource(DIR!, c))).variants) approved.push({ id: v.id, c, rig: v.rig, atlas: await decodeTexture(v.atlasPng) });
    }
  }
}

const base = (c: string): Approved => approved.find((a) => a.c === c && a.id === c) ?? approved.find((a) => a.c === c)!;
const timeline = (d: CharacterData, m: string, bone: string, type: string): { keys: { t: number; a: number; b: number }[] } =>
  d.animations[m]!.timelines.find((t) => t.index === d.boneIndex[bone] && t.type === type)!;

interface Bad {
  code: string;
  c: string;
  motion: string;
  fix: FixKind[];
  /** The real problem this rebuilds. */
  why: string;
  make: (rig: RigData) => CharacterData;
}

/** Each check's bad sample: the approved data changed back to a problem we had. */
const BAD: Bad[] = [
  {
    code: 'face-covered',
    c: 'smith',
    motion: 'attack',
    fix: ['motion'],
    why: 'the swinging arm and weapon kept in front of the head the whole attack (no head-over window while the blade crosses the face)',
    make: (r) => {
      const d = createCharacter(r);
      const an = d.animations.attack!;
      an.front = [0, an.duration];
      delete an.swing;
      return d;
    },
  },
  {
    code: 'fist-on-face',
    c: 'brute',
    motion: 'attack',
    fix: ['motion'],
    why: "the brute's fist on his chin at the impact (built without `fitFistOffFace`)",
    make: (r) => {
      const d = buildCharacterData(r);
      fitWeaponToGround(d);
      return d;
    },
  },
  {
    code: 'weapon-twisted',
    c: 'smith',
    motion: 'standby',
    fix: ['motion', 'rig'],
    why: 'the wrist twisted 170 degrees, as the prototype once did',
    make: (r) => {
      const d = createCharacter(r);
      for (const k of timeline(d, 'standby', 'handN', 'rotate').keys) k.a += 170;
      return d;
    },
  },
  {
    code: 'hand-hidden',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: 'the near hand raised behind the head and held there (the weapon stuck in the neck)',
    make: (r) => {
      const d = createCharacter(r);
      for (const k of timeline(d, 'standby', 'armN1', 'rotate').keys) k.a += 150;
      for (const k of timeline(d, 'standby', 'armN2', 'rotate').keys) k.a += 40;
      return d;
    },
  },
  {
    code: 'foot-slide',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: 'a planted foot keyed to move along the ground',
    make: (r) => {
      const d = createCharacter(r);
      const D = d.animations.standby!.duration;
      for (const k of timeline(d, 'standby', 'tgtN', 'translate').keys) k.a += 40 * Math.sin((2 * Math.PI * k.t) / D);
      return d;
    },
  },
  {
    code: 'foot-in-ground',
    c: 'smith',
    motion: 'move',
    fix: ['motion'],
    why: 'a walking foot turned further than its lift allows, its toe dipping into the ground',
    make: (r) => {
      const d = createCharacter(r);
      for (const s of ['tgtN', 'tgtF']) for (const k of timeline(d, 'move', s, 'rotate').keys) k.a *= 6;
      return d;
    },
  },
  {
    code: 'weapon-in-ground',
    c: 'mage',
    motion: 'standby',
    fix: ['param'],
    why: 'a long staff left hanging straight down from the fist (before the weapon was fitted to the ground)',
    make: (r) => {
      const d = createCharacter(r);
      d.weaponRest = -90 - d.weapon.angleInHand;
      delete d.weaponGuard;
      return d;
    },
  },
  {
    code: 'mesh-spike',
    c: 'smith',
    motion: 'move',
    fix: ['engine'],
    why: 'a vertex following a bone it should not (the top of the head weighted to the far foot)',
    make: (r) => {
      const d = createCharacter(r);
      const sk = new Skeleton(d);
      sk.updateWorldTransform();
      const head = d.meshes.find((m) => m.name === 'head')!;
      const v = new Float64Array(head.vertexCount * 2);
      meshWorld(sk, head, v);
      let top = 0;
      for (let i = 0; i < head.vertexCount; i++) if (v[2 * i + 1]! > v[2 * top + 1]!) top = i;
      const fi = d.boneIndex.footF!;
      const b = sk.bones[fi]!;
      const det = b.a * b.d - b.b * b.c;
      const [ox, oy] = [v[2 * top]! - b.worldX, v[2 * top + 1]! - b.worldY];
      head.weights[top] = [[fi, (b.d * ox - b.b * oy) / det, (b.a * oy - b.c * ox) / det, 1]];
      return d;
    },
  },
  {
    code: 'mesh-flipped',
    c: 'mage',
    motion: 'hurt',
    fix: ['engine'],
    why: 'the near elbow bent backward, as when the arm IK took the other elbow side, the forearm folding over the joint',
    make: (r) => {
      const d = createCharacter(r);
      for (const k of timeline(d, 'hurt', 'armN2', 'rotate').keys) k.a += 150;
      return d;
    },
  },
  {
    code: 'joint-over-bent',
    c: 'girl',
    motion: 'hurt',
    fix: ['motion'],
    why: 'the far elbow folded past its limit',
    make: (r) => {
      const d = createCharacter(r);
      for (const k of timeline(d, 'hurt', 'armF2', 'rotate').keys) k.a += 150;
      return d;
    },
  },
  {
    code: 'knee-wrong-side',
    c: 'girl',
    motion: 'standby',
    fix: ['engine'],
    why: 'the leg IK bending each knee to the other side (the brute\'s knees before they kept their drawn side)',
    make: (r) => {
      const d = createCharacter(r);
      for (const ik of d.ik) ik.bend *= -1;
      return d;
    },
  },
  {
    code: 'leg-locked',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: 'a leg standing straight at the drawing\'s height, as before the stance was lowered and the IK softened',
    make: (r) => {
      const d = createCharacter(r);
      const leg = d.boneIndex.legN2!;
      d.ik.splice(d.ik.findIndex((k) => k.shin === leg), 1);
      for (const k of timeline(d, 'standby', 'hip', 'translate').keys) k.b = 0;
      d.animations.standby!.timelines.push({ type: 'rotate', index: leg, keys: [{ t: 0, a: -d.bones[leg]!.rotation, b: 0 }] });
      return d;
    },
  },
  {
    code: 'knee-snap',
    c: 'girl',
    motion: 'move',
    fix: ['motion'],
    why: 'a foot target key that jumps (the knee snapping between reaches)',
    make: (r) => {
      const d = createCharacter(r);
      timeline(d, 'move', 'tgtN', 'translate').keys[20]!.b += 40;
      return d;
    },
  },
  {
    code: 'body-pop',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: 'a hip key that jumps (the impact pops)',
    make: (r) => {
      const d = createCharacter(r);
      timeline(d, 'standby', 'hip', 'translate').keys[30]!.b += 25;
      return d;
    },
  },
  {
    code: 'arm-snap',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: 'a shoulder key that jumps',
    make: (r) => {
      const d = createCharacter(r);
      timeline(d, 'standby', 'armN1', 'rotate').keys[30]!.a += 25;
      return d;
    },
  },
  {
    code: 'weapon-reverses',
    c: 'girl',
    motion: 'attack',
    fix: ['motion'],
    why: 'a follow-through that swings back the way the strike came',
    make: (r) => {
      const d = createCharacter(r);
      const ks = d.animations.attack!.weaponTrack!.keys;
      const i = ks.findIndex((k) => Math.abs(k.t - SLASH.impact) < 1e-9);
      ks[i + 1]!.a = ks[i]!.a - 4 * (ks[i + 1]!.a - ks[i]!.a);
      ks[i + 1]!.w = ks[i]!.w - (ks[i + 1]!.w - ks[i]!.w);
      return d;
    },
  },
  {
    code: 'setup-flash',
    c: 'girl',
    motion: 'hop',
    fix: ['engine'],
    why: 'the drawing\'s setup pose shown on the first frame before the motion\'s own',
    make: (r) => {
      const d = createCharacter(r);
      for (const tl of d.animations.hop!.timelines) {
        const first = tl.keys[0]!;
        tl.keys.unshift({ t: 0, a: tl.type === 'scale' ? 1 : 0, b: tl.type === 'scale' ? 1 : 0 });
        first.t = 1e-4;
      }
      return d;
    },
  },
  {
    code: 'loop-seam',
    c: 'girl',
    motion: 'standby',
    fix: ['motion'],
    why: "a loop's last key dropped",
    make: (r) => {
      const d = createCharacter(r);
      for (const tl of d.animations.standby!.timelines) if (tl.keys.length > 2) tl.keys.pop();
      return d;
    },
  },
  {
    code: 'hit-not-forward',
    c: 'girl',
    motion: 'attack',
    fix: ['motion'],
    why: 'the weapon turned back at the impact key',
    make: (r) => {
      const d = createCharacter(r);
      for (const k of d.animations.attack!.weaponTrack!.keys) if (Math.abs(k.t - SLASH.impact) < 1e-9) k.w += 150;
      return d;
    },
  },
  {
    code: 'weapon-behind-arm',
    c: 'brute',
    motion: 'attack',
    fix: ['rig'],
    why: "the brute's axe drawn behind his forearm",
    make: (r) => {
      const d = createCharacter(r);
      const o = d.slotOrder;
      const [a, g] = [o.indexOf('armNear'), o.indexOf('grip')];
      [o[a], o[g]] = [o[g]!, o[a]!];
      return d;
    },
  },
  {
    code: 'weapon-hangs-wrong',
    c: 'brute',
    motion: 'standby',
    fix: ['param'],
    why: "the brute's axe, drawn head-up, hanging head-down",
    make: (r) => {
      const d = createCharacter(r);
      d.weaponRest = d.weaponRest! + 180;
      return d;
    },
  },
];

describe.skipIf(!DIR)('motion checks on the prototype characters (PIXO_RIG_PROTOTYPE_DIR)', () => {
  beforeAll(load, 900_000);

  it('fails no approved character, in seconds a character', () => {
    const worst = new Map<string, Measured & { id: string }>();
    const lines: string[] = [];
    let slowest = 0;
    for (const a of approved) {
      const data = createCharacter(a.rig);
      const t0 = performance.now();
      const res = checkMotions(data, a.rig, { at: a.id, atlas: a.atlas });
      const ms = performance.now() - t0;
      slowest = Math.max(slowest, ms);
      expect(res.checked.length, `${a.id} checks that ran`).toBeGreaterThanOrEqual(MOTION_CHECKS.length - 1);
      expect(res.findings.map((f) => `${a.id}: ${describeFinding(f)}`)).toEqual([]);
      lines.push(`${a.id} ${ms.toFixed(0)} ms`);
      for (const m of res.measures) {
        const w = worst.get(m.code);
        const r = (x: Measured): number => (x.code === 'fist-on-face' || x.code === 'leg-locked' ? x.limit / Math.max(1e-9, x.measured) : x.code === 'weapon-in-ground' ? x.limit - x.measured : x.measured / Math.max(1e-9, x.limit));
        if (!w || r(m) > r(w)) worst.set(m.code, { ...m, id: a.id });
      }
    }
    console.log(`[motion checks] per character:\n${lines.join('\n')}`);
    console.log(
      `[motion checks] worst measured on approved characters (code: measured / limit, where):\n${[...worst.values()]
        .map((m) => `${m.code}: ${m.measured.toFixed(3)} / ${m.limit.toFixed(3)} (${m.id} ${m.motion} ${m.part ?? ''})`)
        .join('\n')}`,
    );
    expect(slowest, 'ms to check one character').toBeLessThan(5000);
  }, 900_000);

  for (const bad of BAD) {
    it(`${bad.code}: fires on ${bad.why}`, () => {
      const a = base(bad.c);
      const good = checkMotions(createCharacter(a.rig), a.rig, { motions: [bad.motion], at: a.id, atlas: a.atlas });
      expect(good.findings.filter((f) => f.code === bad.code), `${a.id} approved`).toEqual([]);
      const res = checkMotions(bad.make(a.rig), a.rig, { motions: [bad.motion], at: a.id, atlas: a.atlas });
      const f = res.findings.find((x) => x.code === bad.code);
      expect(f, `${bad.code} on ${a.id} ${bad.motion}; found ${res.findings.map((x) => x.code).join(', ')}`).toBeDefined();
      expect(f!.motion).toBe(bad.motion);
      expect(f!.frame, 'names the frame').toBeTypeOf('number');
      expect(f!.time, 'names the time').toBeTypeOf('number');
      expect(f!.part, 'names the part').toBeTruthy();
      expect(f!.point, 'marks the point').toHaveLength(2);
      expect(bad.fix).toContain(f!.fix.kind);
      expect(f!.text.length).toBeGreaterThan(20);
      console.log(`[motion checks] bad sample: ${describeFinding(f!)}`);
    }, 120_000);
  }

  it('writes a sample report for one character to .tmp/rig-check', () => {
    const a = base('smith');
    const res = checkMotions(createCharacter(a.rig), a.rig, { at: a.id, atlas: a.atlas });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(path.join(OUT, `${a.id}-motion.json`), JSON.stringify(res.findings, null, 1));
    expect(res.findings).toEqual([]);
  }, 120_000);
});
