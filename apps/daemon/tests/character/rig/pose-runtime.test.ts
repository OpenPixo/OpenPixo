import { describe, expect, it } from 'vitest';

import type { Animation, TrackKey } from '../../../src/character/rig/pose/animations.js';
import { armAhead } from '../../../src/character/rig/pose/draw-order.js';
import type { LegIK } from '../../../src/character/rig/pose/build.js';
import { legReach, MIN_KNEE_BEND, sampleTrack, softReach, solveIK } from '../../../src/character/rig/pose/ik.js';
import { curve, DEG, lerpAngle, norm180, sampleKeys, type Key } from '../../../src/character/rig/pose/math.js';
import { chainWeights, meshWorld, Skeleton, type BoneData, type MeshData, type SkeletonData } from '../../../src/character/rig/pose/skeleton.js';
import { AnimationState } from '../../../src/character/rig/pose/state.js';

/** root at the origin; arm `a` 10 px along x, `b` 10 px further. */
function armSkeleton(): Skeleton {
  const bones: BoneData[] = [
    { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
    { name: 'a', parent: 0, x: 0, y: 0, rotation: 0, len: 10 },
    { name: 'b', parent: 1, x: 10, y: 0, rotation: 0, len: 10 },
  ];
  const data: SkeletonData = { bones, boneIndex: { root: 0, a: 1, b: 2 } };
  const sk = new Skeleton(data);
  sk.updateWorldTransform();
  return sk;
}

function bone(sk: Skeleton, n: string) {
  return sk.need(n);
}

describe('skinning', () => {
  it('moves a vertex with its bone and blends a shared vertex', () => {
    const sk = armSkeleton();
    const mesh: MeshData = {
      name: 'arm',
      slot: 'arm',
      near: false,
      uvs: new Float32Array(4),
      triangles: [],
      // vertex 0 at (15, 0) on b alone; vertex 1 at (10, 2) half on a, half on b
      weights: [[[2, 5, 0, 1]], [[1, 10, 2, 0.5], [2, 0, 2, 0.5]]],
      rigid: [[[2, 5, 0, 1]], [[1, 10, 2, 1]]],
      vertexCount: 2,
    };
    const out = new Float64Array(4);
    meshWorld(sk, mesh, out);
    expect([...out]).toEqual([15, 0, 10, 2]);
    bone(sk, 'b').rotation = 90;
    sk.updateWorldTransform();
    meshWorld(sk, mesh, out);
    expect(out[0]).toBeCloseTo(10, 9);
    expect(out[1]).toBeCloseTo(5, 9);
    // a keeps (10, 2); b turns (0, 2) to (-2, 0) about the joint at (10, 0): halfway is (9, 1)
    expect(out[2]).toBeCloseTo(9, 9);
    expect(out[3]).toBeCloseTo(1, 9);
    // rigid weights follow only the strongest bone
    meshWorld(sk, mesh, out, true);
    expect(out[2]).toBeCloseTo(10, 9);
    expect(out[3]).toBeCloseTo(2, 9);
  });

  it('chain weights blend only near the joint', () => {
    const sk = armSkeleton();
    expect(chainWeights(sk, ['a', 'b'], [4], 3, 0)).toEqual([1, 0]);
    expect(chainWeights(sk, ['a', 'b'], [4], 17, 1)).toEqual([0, 1]);
    const mid = chainWeights(sk, ['a', 'b'], [4], 10, 3);
    expect(mid[0]).toBeCloseTo(0.5, 9);
    expect(mid[1]).toBeCloseTo(0.5, 9);
    const near = chainWeights(sk, ['a', 'b'], [4], 8, 0);
    expect(near[0]).toBeGreaterThan(0.5);
    expect(near[0]! + near[1]!).toBeCloseTo(1, 9);
  });
});

describe('leg IK', () => {
  function leg(): { sk: Skeleton; ik: LegIK } {
    const bones: BoneData[] = [
      { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
      { name: 'hip', parent: 0, x: 0, y: 100, rotation: 0, len: 0 },
      { name: 'thigh', parent: 1, x: 0, y: 0, rotation: -90, len: 50 },
      { name: 'shin', parent: 2, x: 50, y: 0, rotation: 0, len: 50 },
      { name: 'foot', parent: 3, x: 50, y: 0, rotation: 90, len: 10 },
      { name: 'tgt', parent: 0, x: 0, y: 0, rotation: 0, len: 0 },
    ];
    const sk = new Skeleton({ bones, boneIndex: Object.fromEntries(bones.map((b, i) => [b.name, i])) });
    return { sk, ik: { hip: 1, thigh: 2, shin: 3, foot: 4, target: 5, bend: 1 } };
  }

  it('puts the ankle on a reachable target and copies its turn to the foot', () => {
    const { sk, ik } = leg();
    const tg = sk.need('tgt');
    tg.x = 20;
    tg.y = 30;
    tg.rotation = 12;
    solveIK(sk, ik);
    sk.updateWorldTransform();
    const foot = sk.need('foot');
    expect(foot.worldX).toBeCloseTo(20, 6);
    expect(foot.worldY).toBeCloseTo(30, 6);
    expect((Math.atan2(foot.c, foot.a) * 180) / Math.PI).toBeCloseTo(12, 6);
    // the knee bends forward (positive x) for bend 1
    expect(sk.need('shin').worldX).toBeGreaterThan(20);
  });

  it('reaches toward an unreachable target with the knee still a little bent, forward', () => {
    const { sk, ik } = leg();
    const tg = sk.need('tgt');
    tg.x = 0;
    tg.y = -200;
    solveIK(sk, ik);
    sk.updateWorldTransform();
    const foot = sk.need('foot');
    const { max } = legReach(50, 50);
    expect(foot.worldX).toBeCloseTo(0, 6);
    // the hip is at 100: the ankle stops just short of the longest reach, straight below it
    expect(100 - foot.worldY).toBeLessThanOrEqual(max + 1e-9);
    expect(100 - foot.worldY).toBeGreaterThan(max - 0.01);
    const knee = (Math.atan2(sk.need('shin').c, sk.need('shin').a) - Math.atan2(sk.need('thigh').c, sk.need('thigh').a)) / DEG;
    expect(Math.abs(knee)).toBeGreaterThanOrEqual(MIN_KNEE_BEND - 1e-6);
    expect(sk.need('shin').worldX).toBeGreaterThan(0);
  });

  it('bends the knee smoothly as the target passes out of reach: no lock, no snap', () => {
    const { sk, ik } = leg();
    const tg = sk.need('tgt');
    const knees: number[] = [];
    // the target moves away at a steady 1.5 px a frame, from well within reach to far past it
    for (let i = 0; i <= 80; i++) {
      tg.x = 0;
      tg.y = 100 - (60 + 1.5 * i);
      solveIK(sk, ik);
      sk.updateWorldTransform();
      knees.push((Math.atan2(sk.need('shin').c, sk.need('shin').a) - Math.atan2(sk.need('thigh').c, sk.need('thigh').a)) / DEG);
    }
    let worst = 0;
    for (let i = 1; i < knees.length - 1; i++) worst = Math.max(worst, Math.abs(knees[i + 1]! - 2 * knees[i]! + knees[i - 1]!));
    expect(Math.min(...knees.map(Math.abs))).toBeGreaterThanOrEqual(MIN_KNEE_BEND - 1e-6);
    // the plain two-bone solve changes its knee by tens of degrees a frame squared right at full reach
    expect(worst).toBeLessThan(3);
  });

  it('reaches exactly within the firm zone and eases only past it', () => {
    const { knee, max, soft } = legReach(50, 50);
    expect(softReach(knee - 5, 50, 50)).toBe(knee - 5);
    expect(softReach(knee + soft, 50, 50)).toBeLessThan(max);
    expect(softReach(knee + soft, 50, 50)).toBeGreaterThan(knee);
    expect(softReach(1e6, 50, 50)).toBeCloseTo(max, 9);
  });
});

describe('curves and keys', () => {
  it('eases', () => {
    expect(curve('ease', 0.5)).toBe(0.5);
    expect(curve('ease', 0.25)).toBeCloseTo(0.15625, 12);
    expect(curve('in', 0.5)).toBe(0.125);
    expect(curve('out', 0.5)).toBe(0.875);
    expect(curve('linear', 0.3)).toBe(0.3);
    expect(curve(undefined, 0.3)).toBe(0.3);
  });

  it('samples keys with the easing of the earlier key and holds the ends', () => {
    const keys: Key[] = [
      { t: 0.2, a: 0, b: 0, c: 'ease' },
      { t: 1.2, a: 10, b: 20 },
      { t: 2.2, a: 0, b: 0 },
    ];
    const s = { a: 0, b: 0 };
    expect(sampleKeys(keys, 0, s)).toEqual({ a: 0, b: 0 });
    sampleKeys(keys, 0.45, s);
    expect(s.a).toBeCloseTo(1.5625, 12);
    expect(s.b).toBeCloseTo(3.125, 12);
    sampleKeys(keys, 1.7, s);
    expect(s.a).toBeCloseTo(5, 12);
    expect(sampleKeys(keys, 5, s)).toEqual({ a: 0, b: 0 });
  });

  it('blends angles the short way', () => {
    expect(lerpAngle(170, -170, 0.5)).toBe(180);
    expect(lerpAngle(-10, 10, 0.25)).toBe(-5);
    expect(norm180(190)).toBe(-170);
    expect(norm180(-180)).toBe(-180);
  });
});

describe('animation state', () => {
  const hold = (name: string, angle: number, events: Animation['events'] = []): Animation => ({
    name,
    duration: 1,
    tl: {},
    timelines: [{ type: 'rotate', index: 1, keys: [{ t: 0, a: angle, b: 0 }] }],
    events,
  });

  it('crossfades from the previous motion over the mix time', () => {
    const sk = armSkeleton();
    const st = new AnimationState({ up: hold('up', 40), down: hold('down', -40) });
    st.set('up');
    st.update(0.1);
    st.apply(sk);
    expect(sk.need('a').rotation).toBe(40);
    const e = st.set('down', { mix: 0.2 });
    expect(e.from?.name).toBe('up');
    st.update(0.1);
    st.apply(sk);
    expect(sk.need('a').rotation).toBeCloseTo(0, 9);
    st.update(0.1);
    expect(st.cur?.from).toBeNull();
    st.apply(sk);
    expect(sk.need('a').rotation).toBe(-40);
  });

  it('reports events crossed, every loop, and ends a motion that does not loop', () => {
    const seen: string[] = [];
    const st = new AnimationState({ walk: hold('walk', 0, [{ t: 0, name: 'step' }, { t: 0.5, name: 'step2' }]) }, (ev) => seen.push(ev.name));
    st.set('walk');
    st.update(0.4);
    st.update(0.4);
    st.update(0.4); // crosses 1.0 (the next loop's step)
    expect(seen).toEqual(['step', 'step2', 'step']);
    const once = new AnimationState({ walk: hold('walk', 0) });
    once.set('walk', { loop: false });
    once.update(0.9);
    expect(once.done()).toBe(false);
    once.update(0.2);
    expect(once.done()).toBe(true);
    expect(once.within([0.5, 1.2])).toBe(true);
  });
});

describe('smooth motion pieces', () => {
  const slope = (f: (x: number) => number, x: number): number => (f(x + 1e-6) - f(x - 1e-6)) / 2e-6;

  it('strike and snap start and end at rest, so a key reached with them never jolts', () => {
    for (const c of ['strike', 'snap']) {
      const f = (x: number): number => curve(c, Math.min(1, Math.max(0, x)));
      expect(f(0)).toBe(0);
      expect(f(1)).toBe(1);
      expect(Math.abs(slope(f, 1e-6))).toBeLessThan(1e-3);
      expect(Math.abs(slope(f, 1 - 1e-6))).toBeLessThan(1e-3);
      // and they move one way only
      for (let x = 0; x < 1; x += 0.01) expect(f(x + 0.01)).toBeGreaterThanOrEqual(f(x));
    }
    // a strike is fastest past the middle: it lands an impact; a snap is fastest early: it is a flinch
    expect(slope((x) => curve('strike', x), 0.6)).toBeGreaterThan(slope((x) => curve('strike', x), 0.3));
    expect(slope((x) => curve('snap', x), 0.3)).toBeGreaterThan(slope((x) => curve('snap', x), 0.7));
  });

  it('a weapon track rests on its keys, moves through pass keys at speed, never overshoots, never jumps', () => {
    const keys: TrackKey[] = [
      { t: 0, a: 0, r: 1, w: 0 },
      { t: 0.2, a: 100, r: 1, w: 50 },
      { t: 0.3, a: 160, r: 1, w: 120, pass: true },
      { t: 0.4, a: 180, r: 1, w: 130 },
      { t: 0.6, a: 180, r: 1, w: 130 },
    ];
    const at = (t: number): number => sampleTrack(keys, t).a;
    expect(at(0.2)).toBeCloseTo(100, 9);
    expect(Math.abs(slope(at, 0.2 + 1e-5))).toBeLessThan(1);
    expect(slope(at, 0.3)).toBeGreaterThan(300);
    for (let t = 0; t < 0.6; t += 0.001) {
      expect(at(t)).toBeLessThanOrEqual(180 + 1e-9);
      expect(Math.abs(at(t + 0.001) - at(t))).toBeLessThan(1.5);
    }
    // speed is continuous through the pass key
    expect(Math.abs(slope(at, 0.3 - 1e-4) - slope(at, 0.3 + 1e-4))).toBeLessThan(5);
  });

  it('a rigid bone follows its parent but takes none of its stretch', () => {
    const bones: BoneData[] = [
      { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
      { name: 'arm', parent: 0, x: 0, y: 0, rotation: 30, len: 10 },
      { name: 'weapon', parent: 1, x: 10, y: 0, rotation: 20, len: 50, rigid: true },
    ];
    const sk = new Skeleton({ bones, boneIndex: { root: 0, arm: 1, weapon: 2 } });
    sk.need('arm').scaleX = 0.8;
    sk.need('arm').scaleY = 1.2;
    sk.updateWorldTransform();
    const w = sk.need('weapon');
    expect(Math.hypot(w.a, w.c)).toBeCloseTo(1, 9);
    expect(Math.hypot(w.b, w.d)).toBeCloseTo(1, 9);
    expect(w.a * w.b + w.c * w.d).toBeCloseTo(0, 9);
    // it still sits on the end of the (stretched) arm and points where its parent turns it
    expect(w.worldX).toBeCloseTo(10 * 0.8 * Math.cos(30 * DEG), 9);
    // and a turn can be asked for in the world
    w.rotation = w.localTurnFor(-75);
    sk.updateWorldTransform();
    expect(Math.atan2(w.c, w.a) / DEG).toBeCloseTo(-75, 9);
  });

  it('brings the near arm and its grip over hair chains, below the head, only while the hand is ahead of the chest', () => {
    const bones: BoneData[] = [
      { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
      { name: 'chest', parent: 0, x: 0, y: 100, rotation: 90, len: 50 },
      { name: 'handN', parent: 0, x: -20, y: 60, rotation: 0, len: 10 },
    ];
    const sk = new Skeleton({ bones, boneIndex: { root: 0, chest: 1, handN: 2 } });
    sk.updateWorldTransform();
    const mesh = (name: string, near = false, slot = name): MeshData => ({ name, slot, near, uvs: new Float32Array(0), triangles: [], weights: [], rigid: [], vertexCount: 0 });
    const fist = mesh('fist');
    const list = [mesh('torso'), mesh('grip', true), mesh('armNear', true), mesh('braid'), mesh('head')];
    const worn = [list[0]!, list[1]!, fist, list[2]!, list[3]!, list[4]!];
    expect(armAhead(sk, list).map((m) => m.name)).toEqual(['torso', 'grip', 'armNear', 'braid', 'head']);
    sk.need('handN').x = 30;
    sk.updateWorldTransform();
    expect(armAhead(sk, list).map((m) => m.name)).toEqual(['torso', 'braid', 'grip', 'armNear', 'head']);
    // a worn fist stays over the handle
    expect(armAhead(sk, worn, { fist }).map((m) => m.name)).toEqual(['torso', 'braid', 'grip', 'fist', 'armNear', 'head']);
  });
});
