/**
 * Parity of the pose runtime with the bone-rig prototype it was ported from.
 *
 * Skipped unless PIXO_RIG_PROTOTYPE_DIR points at the prototype folder (the one holding `gear-test.html` and
 * `chars/`). The prototype's own script runs in a Node `vm` context with every DOM and WebGL object replaced by
 * one inert stub. The setup pose, bone hierarchy and meshes must match it exactly. The motions were improved on
 * purpose (see DEPARTURES), so they are compared within a bound per sequence, with the same events and, apart from
 * the listed draw-order change, the same draw order. Afterwards a contact sheet per character is written to the
 * worktree's `.tmp/rig-frames/` for a human to look at.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

import {
  buildCharacterData,
  CharacterInstance,
  createCharacter,
  limbWeighting,
  meshWorld,
  sampleMotionFrames,
  Skeleton,
  type CharacterData,
  type PoseFrame,
} from '../../../src/character/rig/pose/index.js';
import { readPrototypeRig } from '../../../src/character/rig/prototype.js';
import { decodeTexture, renderContactSheet } from '../../../src/character/rig/render.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const CHARS = ['girl-auto', 'mage-auto', 'brute-auto', 'smith-auto'];
const DT = 1 / 60;
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');

type Any = any;

/** One inert object standing for every DOM and WebGL thing the prototype touches. */
function inertStub(): Any {
  const stub: Any = new Proxy(function inert() {}, {
    get(_t, k) {
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k === 'getBoundingClientRect') return () => ({ width: 540, height: 960 });
      return stub;
    },
    set: () => true,
    apply: () => stub,
    construct: () => stub,
  });
  return stub;
}

/** Load the prototype page's main script with its rigs; its block-level functions land on the context (sloppy-mode hoisting). */
function loadPrototype(dir: string): Any {
  const html = readFileSync(path.join(dir, 'gear-test.html'), 'utf8');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((m) => m[1]!);
  const main = blocks.find((b) => b.includes('function buildChar('));
  if (!main) throw new Error('gear-test.html: main script not found');
  const any = inertStub();
  const ctx: Any = {
    document: any,
    devicePixelRatio: 1,
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    ResizeObserver: class {
      observe(): void {}
    },
    Image: class {},
    console,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const c of CHARS) vm.runInContext(readFileSync(path.join(dir, 'chars', c, 'out', 'rig-data.js'), 'utf8'), ctx);
  vm.runInContext(main, ctx, { filename: 'gear-test.html' });
  for (const n of ['buildChar', 'drawList', 'meshWorld']) if (typeof ctx[n] !== 'function') throw new Error(`prototype function ${n} not reachable`);
  if (!ctx.__rig?.teams?.L?.[0]) throw new Error('prototype fighters not created');
  return ctx;
}

interface Snapshot {
  order: string[];
  verts: Map<string, Float64Array>;
  events: string[];
}

/** What both sides can do: start a motion, step, take a snapshot in the character's own space. */
interface Actor {
  set(name: string, o: { loop: boolean; mix?: number }): void;
  step(dt: number): void;
  snap(): Snapshot;
}

function prototypeActor(ctx: Any, rigName: string): Actor {
  const R = ctx.RIGS.find((r: Any) => r.name === rigName);
  const data = ctx.buildChar(R);
  const Fighter = ctx.__rig.teams.L[0].constructor;
  const f = new Fighter(data, { gx: 0, gz: 0, facing: 1, side: 'L', tint: [1, 1, 1] });
  f.phase = 0;
  f.foe = null;
  f.mode = 'parity'; // none of the battle modes: no automatic return to standby
  f.state.cur = null;
  let events: string[] = [];
  f.state.listener = (ev: Any) => events.push(ev.name);
  const buf = new Float32Array(8192);
  return {
    set: (name, o) => void f.state.set(name, o),
    step: (dt) => f.update(dt),
    snap: () => {
      const sk = f.sk;
      sk.x = 0;
      sk.y = 0;
      sk.scaleX = 1;
      sk.scale = 1;
      sk.updateWorldTransform();
      const list = ctx.drawList(f) as Any[];
      const verts = new Map<string, Float64Array>();
      for (const m of list) {
        const n = ctx.meshWorld(sk, m, buf, false);
        verts.set(m.name, Float64Array.from(buf.subarray(0, n * 2)));
      }
      const e = events;
      events = [];
      return { order: list.map((m) => m.name), verts, events: e };
    },
  };
}

/** Port vertices in the prototype's frame: the port's origin sits on the soles, the prototype's on the root joint. */
function toPrototypeFrame(v: Float32Array, data: CharacterData): Float64Array {
  const out = Float64Array.from(v);
  for (let k = 1; k < out.length; k += 2) out[k] = out[k]! + data.ground;
  return out;
}

function portActor(rigFile: string, cache: Map<string, ReturnType<typeof createCharacter>>, rig: Awaited<ReturnType<typeof readPrototypeRig>>['rig']): Actor {
  let data = cache.get(rigFile);
  if (!data) {
    data = createCharacter(rig);
    cache.set(rigFile, data);
  }
  const d = data;
  const inst = new CharacterInstance(d, { phase: 0 });
  return {
    set: (name, o) => void inst.state.set(name, o),
    step: (dt) => inst.step(dt),
    snap: () => {
      const p = inst.pose();
      return { order: p.drawOrder, verts: new Map(p.meshes.map((m) => [m.name, toPrototypeFrame(m.vertices, d)])), events: p.events };
    },
  };
}

/**
 * Every deliberate departure of the motions from the prototype, with its reason. A sequence's poses may differ from
 * the prototype's by at most `bound` drawing pixels; anything else (events, the draw order outside `order`) must match.
 */
const DEPARTURES: { what: string; why: string }[] = [
  { what: 'every motion but the walk: hips lower by the standing crouch', why: 'chibi legs are drawn straight; standing at the drawn height locked the knees' },
  { what: 'leg IK: soft near full reach, knee never under 12 degrees', why: 'a leg reaching past straight locked, then snapped bent in one frame' },
  { what: 'walk: hips lower by the walking crouch, foot leaves and lands at stance speed, smooth arm swing', why: 'the knee and foot jolted at lift-off and touch-down' },
  { what: 'walk: short legs take proportionally shorter, lower steps', why: 'a 46 px stride is half a stubby leg: the brute did the splits' },
  { what: 'attack: the body eases into the impact and only then recovers', why: 'body went in and back out within a frame (40-90 px pops)' },
  { what: 'attack: weapon track moves with continuous speed and comes to rest at the impact', why: 'the weapon jolted between keys' },
  { what: 'attack: weapon arm IK refined and kept near the last frame', why: 'the arm jumped between grid candidates (up to 130 px in a frame)' },
  { what: 'attack: back foot slides in when the lunge would overstretch it', why: 'the back leg snapped straight during the lunge' },
  { what: 'knees and elbows blend over the limb half-thickness; parts cut at a joint blend across it', why: 'limbs bent with a crease or as straight tubes' },
  { what: 'knees and elbows: vertices near the joint follow a helper bone (half the bend, stretched across the limb)', why: 'bent knees pinched inside and flattened outside' },
  { what: 'draw order: the near arm and what it holds are drawn over hair chains while the hand is ahead of the chest', why: 'the swinging arm vanished behind the braids' },
  { what: 'palm-held weapon: hang raised to clear the ground, held at that angle while it hangs, eased off the ground', why: 'the hanging hammer head went through the floor' },
  { what: 'palm-held weapon: never stretched or squashed with the chest', why: 'a held weapon is rigid' },
  { what: 'slash: follow-through, return and wind-up fitted so a long weapon digs into the ground at most 1% of the height', why: 'long weapons swung deep through the floor' },
  { what: 'attack retimed: 0.11 s anticipation with a crouch, 3-4 frame strike, 0.27 s recovery (0.43 s, was 1.0-1.1)', why: "owner's motion study: the attack read slow and floaty next to Spine's 0.4 s hero attack" },
  { what: 'attack: body turns over 40 degrees and leads, the head lags two frames, the weapon is held cocked two frames', why: 'everything reached its key pose on the same frame; the wind-up turns the swing round' },
  { what: 'attack: no hold inside the motion; the impact is a hit-stop the player applies to both fighters', why: 'hit-stop scales with the hit and freezes attacker and victim together' },
  { what: 'slash: after an under swing the fist stays near the impact and the weapon carries the follow-through', why: 'the fist turned back on itself right after the impact, or rose into the chin' },
  { what: 'slash: a long weapon swinging back under the hand lifts the hand only until the fist would meet the head', why: 'the arm rose into the head box and was pushed back off it' },
  { what: 'walk: a swinging foot turns only as far as its lift allows', why: "a long foot just off the ground dipped its toe below it" },
  { what: 'standby: 1.25 s breath, body rises 1% in a third of the loop, chest tilts 3 degrees, arms swing 11-14 degrees, head trails 0.27 s', why: 'the idle stood like a statue: arms 3 degrees, head in lockstep with the chest' },
  { what: 'move: a bouncy hop walk (head bounces 5-7% of the height), squash on landing, stretch rising, head lands late', why: 'the chibi walk was a flat human stride' },
  { what: 'hurt: starts on its lean-back and is knocked back by root motion (70% in three frames)', why: 'the victim eased into the flinch, pinned to the spot' },
  { what: 'springs replaced by Spine 4.2-style physics on hair, skirts, chest, head, elbows and hands, fed by root movement', why: 'secondary motion only followed hip velocity and never the body itself' },
  { what: 'crossfades eased, with per-pair lengths, and every motion keys every channel some motion keys', why: 'linear blends, and channels snapped when a fade into a motion that did not key them ended' },
];

/**
 * Worst allowed deviation per sequence, drawing pixels: a sanity bound, a little over what the departures above make
 * (the largest are the weapon's tip, 700-950 px from the hand, on a new path, and a part of the brute's shin drawn
 * above the knee, which the prototype swung with the shin and the port keeps with the thigh).
 */
const BOUND: Record<string, number> = { standby: 260, move: 560, attack: 2400, hurt: 800, 'standby>attack': 2400 };
/**
 * Retimed sequences: the attack (and the walk cycle) no longer run on the prototype's clock, so their poses are only
 * sanity-bounded (a 900 px weapon on another phase of its swing) and their events are compared by name, not by frame.
 */
const RETIMED = new Set(['move', 'attack', 'standby>attack']);
/** Sequences whose draw order may change by the near arm coming ahead of the hair chains (the hurt flings it forward). */
const ORDER_MAY_CHANGE = new Set(['attack', 'standby>attack', 'hurt']);

interface Sequence {
  name: string;
  /** [motion, loop, mix?, steps, snapshot every n steps] */
  phases: [string, boolean, number | undefined, number, number][];
}

const SEQUENCES: Sequence[] = [
  { name: 'standby', phases: [['standby', true, undefined, 88, 11]] },
  { name: 'move', phases: [['move', true, undefined, 40, 5]] },
  { name: 'attack', phases: [['attack', false, undefined, 78, 6]] },
  { name: 'hurt', phases: [['hurt', false, undefined, 32, 4]] },
  { name: 'standby>attack', phases: [['standby', true, undefined, 20, 0], ['attack', false, 0.12, 36, 3]] },
];

interface Result {
  frames: number;
  worst: number;
  worstAt: string;
  orderMismatches: number;
  eventMismatches: number;
  /** Sanity: vertex coordinates compared, how far the prototype's vertices moved from the first frame, events seen, frames drawn out of slot order. */
  compared: number;
  moved: number;
  events: string[];
  reordered: number;
}

/** Whether two draw orders differ only in where the near parts (in their own order) sit. */
function sameApartFromNear(a: string[], b: string[], near: Set<string>): boolean {
  const strip = (o: string[]): string => o.filter((n) => !near.has(n)).join();
  const only = (o: string[]): string => o.filter((n) => near.has(n)).join();
  return strip(a) === strip(b) && only(a) === only(b);
}

function runSequence(seq: Sequence, a: Actor, b: Actor, near: Set<string> = new Set()): Result {
  const r: Result = { frames: 0, worst: 0, worstAt: '', orderMismatches: 0, eventMismatches: 0, compared: 0, moved: 0, events: [], reordered: 0 };
  const protoEvents: string[] = [];
  let step = 0;
  let first: Snapshot | null = null;
  let restOrder: string | null = null;
  for (const [motion, loop, mix, steps, every] of seq.phases) {
    const o = mix === undefined ? { loop } : { loop, mix };
    a.set(motion, o);
    b.set(motion, o);
    for (let i = 1; i <= steps; i++) {
      a.step(DT);
      b.step(DT);
      step++;
      if (!every || i % every) continue;
      const sa = a.snap();
      const sb = b.snap();
      r.frames++;
      if (sa.order.join() !== sb.order.join() && !(ORDER_MAY_CHANGE.has(seq.name) && sameApartFromNear(sa.order, sb.order, near))) r.orderMismatches++;
      if (!RETIMED.has(seq.name) && sa.events.join() !== sb.events.join()) r.eventMismatches++;
      r.events.push(...sa.events);
      protoEvents.push(...sb.events);
      restOrder ??= sa.order.join();
      if (sa.order.join() !== restOrder) r.reordered++;
      first ??= sa;
      for (const [name, va] of sa.verts) {
        const v0 = first.verts.get(name);
        if (v0) for (let k = 0; k < va.length; k++) r.moved = Math.max(r.moved, Math.abs(va[k]! - v0[k]!));
        r.compared += va.length;
        const vb = sb.verts.get(name);
        if (!vb || vb.length !== va.length) {
          r.worst = Infinity;
          r.worstAt = `${name} missing at step ${step}`;
          continue;
        }
        for (let k = 0; k < va.length; k++) {
          const d = Math.abs(va[k]! - vb[k]!);
          if (d > r.worst) {
            r.worst = d;
            r.worstAt = `${motion} step ${step} ${name}`;
          }
        }
      }
    }
  }
  // retimed: the same kinds of event, and a one-off motion's events as many times
  if (RETIMED.has(seq.name)) {
    const kinds = (e: string[]): string => [...new Set(e)].sort().join();
    const once = seq.phases.every(([, loop]) => !loop || seq.phases.length > 1);
    if (kinds(r.events) !== kinds(protoEvents) || (once && r.events.length !== protoEvents.length)) r.eventMismatches++;
  }
  return r;
}

describe.skipIf(!DIR)('pose runtime parity with the bone-rig prototype', () => {
  it('builds the same bone hierarchy, setup pose and meshes', async () => {
    const ctx = loadPrototype(DIR!);
    for (const c of CHARS) {
      const { rig } = await readPrototypeRig(path.join(DIR!, 'chars', c, 'out', 'rig-data.js'));
      const R = ctx.RIGS.find((r: Any) => r.name === c);
      const proto = ctx.buildChar(R);
      // the build itself; createCharacter then fits a palm-held weapon to the ground on purpose (checked below)
      const data = buildCharacterData(rig);
      // bones: same names, parents and lengths; same local setup transforms, but the root, which the port puts on the soles
      // Departure: a helper bone on each knee and elbow (and a face bone under the head when the head picture shows a
      // face) comes after the prototype's bones (limbs pinched at bent joints; a big head turned like a card)
      const own = data.bones.slice(0, proto.bones.length);
      expect(own.map((b) => [b.name, b.parent, b.len])).toEqual(proto.bones.map((b: Any) => [b.name, b.parent, b.len]));
      expect(data.bones.slice(proto.bones.length).map((b) => b.name).filter((n) => n !== 'face').sort()).toEqual(['elbowF', 'elbowN', 'kneeF', 'kneeN']);
      own.forEach((b, i) => {
        const p = proto.bones[i];
        expect(Math.abs(b.x - p.x), `${c} ${b.name} x`).toBeLessThan(1e-9);
        expect(Math.abs(b.y + (i === 0 ? data.ground : 0) - p.y), `${c} ${b.name} y`).toBeLessThan(1e-9);
        expect(Math.abs(b.rotation - p.rotation), `${c} ${b.name} rotation`).toBeLessThan(1e-9);
      });
      expect(data.slotOrder).toEqual(proto.slotOrder);
      // meshes: same triangles and texture coordinates, and the same setup pose vertex for vertex
      const sk = new Skeleton(data);
      sk.updateWorldTransform();
      const psk = new ctx.__rig.teams.L[0].sk.constructor(proto);
      psk.setToSetupPose();
      psk.updateWorldTransform();
      const buf = new Float32Array(16384);
      const pbuf = new Float32Array(16384);
      const limbs = limbWeighting(rig, sk);
      data.meshes.forEach((m, i) => {
        const pm = proto.meshes[i];
        expect(m.name).toBe(pm.name);
        expect(m.triangles).toEqual(pm.triangles);
        expect([...m.uvs]).toEqual([...pm.uvs]);
        const n = meshWorld(sk, m, buf);
        ctx.meshWorld(psk, pm, pbuf, false);
        let worst = 0;
        for (let k = 0; k < n * 2; k++) worst = Math.max(worst, Math.abs(buf[k]! + (k % 2 ? data.ground : 0) - pbuf[k]!));
        expect(worst, `${c} ${m.name} setup vertices`).toBeLessThan(1e-3);
        // weights: the prototype's, but on limb parts (blended across the knees and elbows on purpose) and on a head whose
        // face follows the face bone
        if (!limbs.has(m.name) && !(data.face && m.slot === 'head')) expect(m.weights.map((v) => v.map((w) => w.map((x) => +x.toFixed(9))))).toEqual(pm.weights.map((v: Any) => v.map((w: Any) => w.map((x: number) => +x.toFixed(9)))));
      });
      // the ground fit changes nothing but the weapon: its bone's turn, and where the weapon sits in the fist
      const fitted = createCharacter(rig);
      const wi = fitted.boneIndex.weapon;
      fitted.bones.forEach((b, i) => {
        if (i !== wi) expect([b.x, b.y, b.rotation]).toEqual([data.bones[i]!.x, data.bones[i]!.y, data.bones[i]!.rotation]);
      });
      fitted.meshes.forEach((m, i) => {
        if (m.slot !== 'grip') expect(m.weights).toEqual(data.meshes[i]!.weights);
      });
    }
  }, 120_000);

  it('plays every motion as the prototype does, apart from the listed departures', async () => {
    const ctx = loadPrototype(DIR!);
    const cache = new Map<string, ReturnType<typeof createCharacter>>();
    const table: string[] = [];
    const failures: string[] = [];
    for (const c of CHARS) {
      const file = path.join(DIR!, 'chars', c, 'out', 'rig-data.js');
      const { rig } = await readPrototypeRig(file);
      const near = new Set(rig.slots.filter((sl) => sl.near).map((sl) => sl.name));
      for (const seq of SEQUENCES) {
        const r = runSequence(seq, prototypeActor(ctx, c), portActor(file, cache, rig), near);
        table.push(`${c.padEnd(11)} ${seq.name.padEnd(15)} frames ${String(r.frames).padStart(2)}  worst ${r.worst.toFixed(1).padStart(6)} px (bound ${BOUND[seq.name]}, ${r.worstAt})  order mismatches ${r.orderMismatches}  event mismatches ${r.eventMismatches}  | coords ${r.compared}  moved ${r.moved.toFixed(0)} px  reordered ${r.reordered}  events ${r.events.join(',') || '-'}`);
        if (!(r.worst <= BOUND[seq.name]!) || r.orderMismatches || r.eventMismatches) failures.push(`${c} ${seq.name}`);
        // the comparison is not vacuous: vertices were compared and the character moved
        if (r.compared < 1000 || r.moved < 1) failures.push(`${c} ${seq.name}: nothing compared or nothing moved`);
      }
    }
    console.log(`\nmotions against the prototype (dt 1/60); departures:\n${DEPARTURES.map((d) => `- ${d.what}: ${d.why}`).join('\n')}\n${table.join('\n')}`);
    expect(failures).toEqual([]);
    // and the comparison does see a difference: the same run with the springs' sway half a second ahead
    const file = path.join(DIR!, 'chars', 'girl-auto', 'out', 'rig-data.js');
    const { rig } = await readPrototypeRig(file);
    const shifted = portActor(file, cache, rig);
    shifted.step(0.5);
    const r = runSequence(SEQUENCES[0]!, prototypeActor(ctx, 'girl-auto'), shifted);
    expect(r.worst).toBeGreaterThan(1);
  }, 120_000);

  it('writes a contact sheet of standby, move, attack and hurt per character', async () => {
    const out = path.join(WORKTREE, '.tmp', 'rig-frames');
    mkdirSync(out, { recursive: true });
    for (const c of CHARS) {
      const { rig, atlasPng } = await readPrototypeRig(path.join(DIR!, 'chars', c, 'out', 'rig-data.js'));
      const data = createCharacter(rig);
      const tex = await decodeTexture(atlasPng);
      const frames: PoseFrame[] = [];
      const labels: string[] = [];
      for (const motion of ['standby', 'move', 'attack', 'hurt']) {
        const an = data.animations[motion]!;
        const span = an.duration / (an.timeScale || 1);
        const times = Array.from({ length: 8 }, (_, i) => ((i + 0.5) / 8) * span);
        const got = sampleMotionFrames(data, motion, times);
        got.forEach((f) => {
          frames.push(f);
          labels.push(`${motion} ${f.time.toFixed(2)}s`);
        });
      }
      const png = await renderContactSheet(tex, frames, { columns: 8, cellWidth: 220, cellHeight: 250, labels });
      const file = path.join(out, `${c}.png`);
      writeFileSync(file, png);
      expect(png.length).toBeGreaterThan(1000);
    }
  }, 120_000);
});
