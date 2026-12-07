/**
 * Knees, elbows and the big head's face.
 *
 * Without the prototype: joint loops on a painted limb, the face found on a painted head, the face's trail. With
 * PIXO_RIG_PROTOTYPE_DIR, on the four characters built from the prototype's pictures: the face bone slides the
 * features while the head's outline stays, every knee and elbow has its two loops, a limb vertex follows at most two
 * bones away from a joint, and a bent knee or elbow keeps its volume (see `joint-measure.ts`).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRigImage, findFace } from '../../../src/character/rig/build.js';
import { decodePicture, dilate, type Mask, type Picture, type RgbaImage } from '../../../src/character/rig/image.js';
import { JOINT_LOOP_GAP, jointThickness, meshPart } from '../../../src/character/rig/mesh.js';
import {
  FACE_SLIDE_MAX,
  LIMB_BONES,
  LIMB_BONES_AT_JOINT,
  RigHelpers,
  Skeleton,
  buildCharacterData,
  faceSlide,
  meshWorld,
  poseJointHelpers,
  type CharacterData,
} from '../../../src/character/rig/pose/index.js';
import type { RigData, RigSpec } from '../../../src/character/rig/types.js';
import { limbMeshes, measureJoint, outlineEdges } from './joint-measure.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const CHARS = ['girl', 'mage', 'brute', 'smith'];

/** A straight limb 60 px wide, 300 px long, on a 200 x 400 mask, with its joint halfway down. */
function limbMask(): Mask {
  const W = 200;
  const H = 400;
  const data = new Uint8Array(W * H);
  for (let y = 50; y < 350; y++) for (let x = 70; x < 130; x++) data[y * W + x] = 1;
  return { width: W, height: H, data };
}

describe('joint loops', () => {
  it('put two rows of vertices across a knee, a quarter of the limb thickness apart, and one on the joint', () => {
    const sel = dilate(limbMask(), 7);
    const box: [number, number, number, number] = [40, 30, 120, 340];
    const cut = { at: [100, 200] as [number, number], upper: [0, 1] as [number, number], lower: [0, 1] as [number, number] };
    const plain = meshPart(sel, box, 22);
    const looped = meshPart(sel, box, 22, 5, [cut]);
    // without cuts the mesh is the prototype's, vertex for vertex
    expect(meshPart(sel, box, 22, 5, [])).toEqual(plain);
    const v = looped.verts;
    const rows = new Map<number, number[]>();
    for (let i = 0; i < v.length; i += 2) {
      const y = Math.round(v[i + 1]! * 4) / 4;
      rows.set(y, [...(rows.get(y) ?? []), v[i]!]);
    }
    const grown = jointThickness(dilate(sel, 9), { ...cut, at: [100, 200] });
    const gap = JOINT_LOOP_GAP * grown;
    const across = (y: number): number[] => [...rows].filter(([k]) => Math.abs(k - y) < 0.3).flatMap(([, xs]) => xs);
    for (const y of [200 - gap / 2, 200 + gap / 2]) {
      const xs = across(y);
      expect(xs.length, `row at y ${y.toFixed(1)}`).toBeGreaterThanOrEqual(3);
      // from one side of the limb to the other
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(0.9 * grown);
    }
    expect(across(200).length).toBeGreaterThanOrEqual(1);
    expect(looped.tris.length % 3).toBe(0);
    expect(looped.tris.length).toBeGreaterThan(plain.tris.length);
  });
});

/** A head on green: a teal hair disc with a skin ellipse low and to the right. */
function headPicture(): { rgba: RgbaImage; mask: Mask } {
  const W = 400;
  const H = 400;
  const data = new Float32Array(W * H * 4);
  const mask: Mask = { width: W, height: H, data: new Uint8Array(W * H) };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const head = (x - 200) ** 2 + (y - 200) ** 2 < 170 ** 2;
      const skin = ((x - 250) / 90) ** 2 + ((y - 250) / 70) ** 2 < 1;
      // two dark eyes inside the face
      const eye = (x - 225) ** 2 + (y - 225) ** 2 < 12 ** 2 || (x - 285) ** 2 + (y - 225) ** 2 < 12 ** 2;
      const c = !head ? [0, 1, 0] : skin && !eye ? [0.98, 0.84, 0.74] : skin ? [0.1, 0.1, 0.15] : [0.35, 0.62, 0.66];
      data.set([c[0]!, c[1]!, c[2]!, head ? 1 : 0], o);
      mask.data[y * W + x] = head ? 1 : 0;
    }
  }
  return { rgba: { width: W, height: H, data }, mask };
}

describe('the face on a head picture', () => {
  it('is the skin patch with its eyes, as an ellipse', () => {
    const { rgba, mask } = headPicture();
    const f = findFace(rgba, mask)!;
    expect(f).toBeDefined();
    expect(Math.abs(f.at[0] - 250)).toBeLessThan(3);
    expect(Math.abs(f.at[1] - 250)).toBeLessThan(3);
    expect(Math.abs(f.radii[0] - 90) / 90).toBeLessThan(0.08);
    expect(Math.abs(f.radii[1] - 70) / 70).toBeLessThan(0.08);
  });

  it('is not found on a head without skin', () => {
    const { rgba, mask } = headPicture();
    for (let i = 0; i < rgba.width * rgba.height; i++) if (mask.data[i]) rgba.data.set([0.35, 0.62, 0.66], i * 4);
    expect(findFace(rgba, mask)).toBeUndefined();
  });
});

describe.skipIf(!DIR)('knees, elbows and the face on the four characters (PIXO_RIG_PROTOTYPE_DIR)', () => {
  const built = new Map<string, RigData>();
  const rig = async (c: string): Promise<RigData> => {
    let r = built.get(c);
    if (!r) {
      const dir = path.join(DIR!, 'chars', `${c}-auto`);
      const spec = JSON.parse(readFileSync(path.join(dir, 'char.json'), 'utf8')) as RigSpec;
      const pictures: Record<string, Picture> = {};
      for (const stem of Object.keys(spec.images)) pictures[stem] = await decodePicture(readFileSync(path.join(dir, 'art', `${stem}.png`)));
      r = buildRigImage(spec, pictures, `${c}-auto`).data;
      built.set(c, r);
    }
    return r;
  };
  const posedHead = (data: CharacterData, sk: Skeleton): Float32Array[] =>
    data.meshes
      .filter((m) => m.slot === 'head')
      .map((m) => {
        const v = new Float32Array(m.vertexCount * 2);
        meshWorld(sk, m, v);
        return v;
      });

  for (const c of CHARS) {
    it(`${c}: sliding the face bone moves the features and leaves the head's outline`, async () => {
      const R = await rig(c);
      const data = buildCharacterData(R);
      expect(data.face, 'face found on the head picture').toBeDefined();
      const f = data.face!;
      expect(data.bones[f.bone]!.name).toBe('face');
      expect(data.bones[f.bone]!.parent).toBe(data.boneIndex.head);
      const sk0 = new Skeleton(data);
      sk0.updateWorldTransform();
      const sk = new Skeleton(data);
      const [dx, dy] = faceSlide(R, FACE_SLIDE_MAX, 0);
      sk.bones[f.bone]!.x += dx;
      sk.bones[f.bone]!.y += dy;
      sk.updateWorldTransform();
      const slide = FACE_SLIDE_MAX * f.width;
      const before = posedHead(data, sk0);
      const after = posedHead(data, sk);
      const heads = data.meshes.filter((m) => m.slot === 'head');
      let faceMoved = Infinity;
      let faceCount = 0;
      let rimDrift = 0;
      let flipped = 0;
      heads.forEach((m, k) => {
        const a = before[k]!;
        const b = after[k]!;
        for (let i = 0; i < m.vertexCount; i++) {
          const w = m.weights[i]!.filter((x) => x[0] === f.bone).reduce((s, x) => s + x[3], 0);
          const d = Math.hypot(b[i * 2]! - a[i * 2]!, b[i * 2 + 1]! - a[i * 2 + 1]!);
          if (w > 0.95) {
            faceCount++;
            faceMoved = Math.min(faceMoved, d);
          }
        }
        for (const i of new Set(outlineEdges(m).flat())) rimDrift = Math.max(rimDrift, Math.hypot(b[i * 2]! - a[i * 2]!, b[i * 2 + 1]! - a[i * 2 + 1]!));
        // nothing smears: no triangle turns over
        const tri = m.triangles;
        const area = (v: Float32Array, t: number): number => {
          const [i, j, q] = [tri[t]!, tri[t + 1]!, tri[t + 2]!];
          return (v[j * 2]! - v[i * 2]!) * (v[q * 2 + 1]! - v[i * 2 + 1]!) - (v[q * 2]! - v[i * 2]!) * (v[j * 2 + 1]! - v[i * 2 + 1]!);
        };
        for (let t = 0; t < tri.length; t += 3) if (Math.sign(area(a, t)) !== Math.sign(area(b, t)) && Math.abs(area(a, t)) > 1) flipped++;
      });
      console.log(`[face] ${c}: slide ${slide.toFixed(1)} px, ${faceCount} face vertices move at least ${faceMoved.toFixed(1)} px, outline drifts at most ${rimDrift.toFixed(2)} px, flipped triangles ${flipped}`);
      expect(faceCount).toBeGreaterThan(4);
      expect(faceMoved).toBeGreaterThan(0.9 * slide);
      expect(rimDrift).toBeLessThan(2);
      expect(flipped).toBe(0);
    }, 120_000);

    it(`${c}: every knee and elbow has two loops of vertices, and limbs follow at most two bones off the joints`, async () => {
      const data = buildCharacterData(await rig(c));
      expect(data.helpers.map((h) => data.bones[h.bone]!.name).sort()).toEqual(['elbowF', 'elbowN', 'kneeF', 'kneeN']);
      const sk = new Skeleton(data);
      sk.updateWorldTransform();
      for (const h of data.helpers) {
        const U = sk.bones[h.upper]!;
        const L = sk.bones[h.lower]!;
        const J: [number, number] = [L.worldX, L.worldY];
        const meshes = limbMeshes(data, [U.data.name, L.data.name]);
        const rowsOn = (dir: [number, number], sgn: number): number => {
          const l = Math.hypot(dir[0], dir[1]);
          const d: [number, number] = [dir[0] / l, dir[1] / l];
          const rows = new Map<number, number[]>();
          for (const m of meshes) {
            const v = new Float32Array(m.vertexCount * 2);
            meshWorld(sk, m, v);
            for (let i = 0; i < m.vertexCount; i++) {
              const ox = v[i * 2]! - J[0];
              const oy = v[i * 2 + 1]! - J[1];
              const along = ox * d[0] + oy * d[1];
              if (along * sgn <= 0.5 || Math.abs(along) > h.thick) continue;
              const key = Math.round(along * 4);
              rows.set(key, [...(rows.get(key) ?? []), oy * d[0] - ox * d[1]]);
            }
          }
          // rows of at least three vertices spanning most of the limb
          return [...rows.values()].filter((xs) => xs.length >= 3 && Math.max(...xs) - Math.min(...xs) > 0.6 * h.thick).length;
        };
        const name = data.bones[h.bone]!.name;
        expect(rowsOn([U.a, U.c], -1), `${c} ${name}: loop above the joint`).toBeGreaterThanOrEqual(1);
        expect(rowsOn([L.a, L.c], 1), `${c} ${name}: loop below the joint`).toBeGreaterThanOrEqual(1);
      }
      const helpers = new Set(data.helpers.map((h) => h.bone));
      for (const m of data.meshes.filter((x) => /^(arm|leg|thigh|shin)/u.test(x.name))) {
        for (const ws of m.weights) {
          const atJoint = ws.some((w) => helpers.has(w[0]));
          expect(ws.length, `${c} ${m.name}`).toBeLessThanOrEqual(atJoint ? LIMB_BONES_AT_JOINT : LIMB_BONES);
        }
      }
    }, 120_000);

    it(`${c}: a bent knee or elbow keeps its volume`, async () => {
      const data = buildCharacterData(await rig(c));
      const lines: string[] = [];
      for (const h of data.helpers) {
        const name = data.bones[h.bone]!.name;
        const U = data.bones[h.upper]!.name;
        const L = data.bones[h.lower]!.name;
        // knees fold back 90 degrees (the walk and a crouch go past it); elbows forward 60 (the motions bend them up to
        // about 55, the brute's drawn-bent arm 70)
        // about 55, the brute's drawn-bent arm 70); an elbow drawn bent bends further the way it is drawn
        const bend = name.startsWith('knee') ? -90 : Math.abs(h.rest) > 20 ? 60 * Math.sign(h.rest) : 60;
        const meshes = limbMeshes(data, [U, L]);
        const on = measureJoint(data, U, L, bend, meshes, true);
        const off = measureJoint(data, U, L, bend, meshes, false);
        lines.push(`${name} strength ${h.strength.toFixed(2)}: pinch ${off.pinch.toFixed(2)} -> ${on.pinch.toFixed(2)}, outer ${off.outer.toFixed(2)} -> ${on.outer.toFixed(2)}, outer edge ${off.outerEdge.toFixed(2)} -> ${on.outerEdge.toFixed(2)}`);
        // a limb wider than it is long (the brute's arm and legs, the smith's near thigh) is only reported: it bends as
        // a lump either way
        if (h.strength < 0.5) continue;
        // the outside never flattens more than plain blending does
        expect(on.outer, `${c} ${name} outer`).toBeGreaterThanOrEqual(off.outer - 0.02);
        if (h.strength < 0.99) continue;
        // a limb at least twice as long as it is thick: a tube's volume
        if (Number.isFinite(on.pinch)) expect(on.pinch, `${c} ${name} pinch`).toBeLessThan(0.15);
        expect(on.outer, `${c} ${name} outer`).toBeGreaterThan(0.95);
        expect(on.outer, `${c} ${name} outer`).toBeLessThan(1.4);
        expect(on.outerEdge, `${c} ${name} outer edge`).toBeGreaterThan(1);
        expect(on.outerEdge, `${c} ${name} outer edge`).toBeLessThan(2.4);
      }
      console.log(`[joints] ${c}, knees at 90 degrees, elbows at 60 (helpers off -> on):\n  ${lines.join('\n  ')}`);
    }, 120_000);
  }

  it('the joint helpers and the face leave the setup pose as drawn', async () => {
    for (const c of CHARS) {
      const data = buildCharacterData(await rig(c));
      const sk0 = new Skeleton(data);
      sk0.updateWorldTransform();
      const sk = new Skeleton(data);
      sk.updateWorldTransform();
      poseJointHelpers(sk, data);
      const helpers = new RigHelpers(data);
      for (let k = 0; k < 30; k++) helpers.step(sk, 1 / 60);
      for (const m of data.meshes) {
        const a = new Float32Array(m.vertexCount * 2);
        const b = new Float32Array(m.vertexCount * 2);
        meshWorld(sk0, m, a);
        meshWorld(sk, m, b);
        for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - b[i]!), `${c} ${m.name}`).toBeLessThan(1e-3);
      }
    }
  }, 120_000);

  it('the face trails a turning head within its limit, the same way every run, and settles', async () => {
    const data = buildCharacterData(await rig('girl'));
    const run = (): number[] => {
      const sk = new Skeleton(data);
      const helpers = new RigHelpers(data);
      const head = sk.bones[data.boneIndex.head!]!;
      const out: number[] = [];
      for (let k = 0; k < 120; k++) {
        sk.setToSetupPose();
        // a quick nod forward and back, then still
        head.rotation = head.data.rotation + (k < 20 ? -k : k < 40 ? -(40 - k) : 0) * 1.2;
        sk.updateWorldTransform();
        helpers.step(sk, 1 / 60);
        out.push(Math.hypot(...helpers.slide));
      }
      return out;
    };
    const a = run();
    expect(run()).toEqual(a);
    // a dash toward the foe: the face trails back in the head, within its limit
    const sk = new Skeleton(data);
    sk.updateWorldTransform();
    const dash = new RigHelpers(data);
    dash.step(sk, 1 / 60);
    for (let k = 0; k < 8; k++) {
      sk.setToSetupPose();
      sk.updateWorldTransform();
      dash.translate(25, 0);
      dash.step(sk, 1 / 60);
    }
    expect(dash.slide[0]).toBeLessThan(-0.01);
    expect(Math.hypot(...dash.slide)).toBeLessThanOrEqual(FACE_SLIDE_MAX + 1e-9);
    expect(Math.max(...a)).toBeGreaterThan(0.005);
    expect(Math.max(...a)).toBeLessThanOrEqual(FACE_SLIDE_MAX + 1e-9);
    expect(a[a.length - 1]!).toBeLessThan(0.002);
  }, 120_000);
});
