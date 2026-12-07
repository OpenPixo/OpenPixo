/**
 * Parity with the Python bone-rig prototype on its four characters. Skipped unless PIXO_RIG_PROTOTYPE_DIR points
 * at the prototype folder (or a copy with the same layout whose outputs were rerun: `joint-test/<c>-map.*`,
 * `<c>-locks.json`, `chars/<c>/` and `chars/<c>-auto/{char.json,art,out/rig-data.js}`).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildRigImage } from '../../../src/character/rig/build.js';
import { alphaMask, decodePicture, keyGreen, rgbaToBytes, type Picture } from '../../../src/character/rig/image.js';
import { readJoints } from '../../../src/character/rig/read.js';
import { makeRigSpec, type HairLock, type RigSource } from '../../../src/character/rig/spec.js';
import type { JointRef, Point, RigSpec } from '../../../src/character/rig/types.js';
import { iou, rasterizeMesh } from './mesh-raster.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const CHARS = ['girl', 'mage', 'brute', 'smith'];

const readJson = <T>(...p: string[]): T => JSON.parse(readFileSync(path.join(DIR!, ...p), 'utf8')) as T;
const readPic = (...p: string[]): Promise<Picture> => decodePicture(readFileSync(path.join(DIR!, ...p)));
const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

interface ProtoRig {
  atlas: [number, number];
  atlasURI: string;
  extras: Record<string, number[]>;
  bones: unknown[][];
  parts: { name: string; box: number[]; atlas: number[]; verts: number[]; tris: number[] }[];
}

function readRigJs(c: string): ProtoRig {
  const js = readFileSync(path.join(DIR!, 'chars', `${c}-auto`, 'out', 'rig-data.js'), 'utf8');
  return JSON.parse(js.slice(js.indexOf('(', js.indexOf('push')) + 1, js.lastIndexOf(')'))) as ProtoRig;
}

/** Stored prototype outputs of a palm-hold character were rewritten afterwards by its weapon script. */
const rewrittenByPalmScript = (spec: RigSpec): boolean => spec.hold === 'palm' && spec.weapon.holdTip !== undefined;

describe.skipIf(!DIR)('prototype parity (PIXO_RIG_PROTOTYPE_DIR)', () => {
  for (const c of CHARS) {
    it(`${c}: joints read from the mannequin map`, async () => {
      const want = readJson<Record<string, Point>>('joint-test', `${c}-map.json`);
      const got = readJoints(await readPic('joint-test', `${c}-map.png`));
      expect(got.missing).toEqual([]);
      expect(Object.keys(got.joints).sort()).toEqual(Object.keys(want).sort());
      let worst = 0;
      for (const [k, v] of Object.entries(want)) {
        const d = dist(got.joints[k]!, v);
        worst = Math.max(worst, d);
        expect(d, `${c} ${k}`).toBeLessThanOrEqual(2);
      }
      console.log(`[parity] ${c} map joints: worst ${worst.toFixed(2)} px`);
    }, 120_000);

    it(`${c}: rig spec from template rules`, async () => {
      const source = readJson<RigSource>('chars', c, 'char.json');
      const want = readJson<RigSpec>('chars', `${c}-auto`, 'char.json');
      const pictures: Record<string, Picture> = {};
      for (const stem of [...Object.keys(source.images), 'ref']) pictures[stem] = await readPic('chars', c, 'art', `${stem}.png`);
      const { spec, grip, trimmed } = makeRigSpec({
        name: c,
        source,
        mapJoints: readJson<Record<string, Point>>('joint-test', `${c}-map.json`),
        locks: readJson<{ locks: HairLock[] }>('joint-test', `${c}-locks.json`).locks,
        pictures,
        ...(source.hold === 'palm' ? { map: await readPic('joint-test', `${c}-map.png`) } : {}),
      });
      const rewritten = rewrittenByPalmScript(want);

      expect(spec.label).toBe(want.label);
      expect(spec.extraBones.map((b) => [b[0], b[1]])).toEqual(want.extraBones.map((b) => [b[0], b[1]]));
      expect(spec.chains).toEqual(want.chains);
      // parts: same order, bones and settings; hair reach within 1 px
      const strip = (s: RigSpec): unknown =>
        s.parts.map((p) => ({ ...p, bones: p.bones.map((b) => (typeof b === 'string' ? b : b.b)) }));
      // Departure: the palm hold draws the weapon over the near arm and the arm's own fist (`fistN`) over the weapon,
      // as the designs draw the handle in front of the wrist; the prototype put the weapon under the whole arm.
      const asPrototype = (s: RigSpec): RigSpec => {
        if (!s.parts.some((p) => p.cut)) return s;
        const parts = s.parts.filter((p) => !p.cut);
        const [grip] = parts.splice(parts.findIndex((p) => p.name === 'grip'), 1);
        parts.splice(parts.findIndex((p) => p.name === 'armNear'), 0, grip!);
        return { ...s, parts };
      };
      expect(strip(asPrototype(spec))).toEqual(strip(want));
      asPrototype(spec).parts.forEach((p, i) =>
        p.bones.forEach((b, k) => {
          if (typeof b !== 'string') expect(Math.abs(b.reach - (want.parts[i]!.bones[k] as { reach: number }).reach)).toBeLessThanOrEqual(1);
        }),
      );

      let worst = 0;
      expect(Object.keys(spec.joints).sort()).toEqual(Object.keys(want.joints).sort());
      for (const [k, v] of Object.entries(want.joints)) {
        const d = dist(spec.joints[k]!, v);
        worst = Math.max(worst, d);
        expect(d, `${c} joint ${k}`).toBeLessThanOrEqual(2);
      }
      const resolve = (s: RigSpec, p: JointRef): Point => (typeof p === 'string' ? s.joints[p]! : p);
      spec.extraBones.forEach((b, i) => {
        if (rewritten && b[0] === 'weapon') return;
        const w = want.extraBones[i]!;
        for (const e of [2, 3] as const) {
          const d = dist(resolve(spec, b[e]), resolve(want, w[e]));
          worst = Math.max(worst, d);
          expect(d, `${c} bone ${b[0]} end ${e}`).toBeLessThanOrEqual(2);
        }
      });
      // weapon: guard and tip (the palm hold's fields are rewritten by the prototype's later weapon script)
      if (!rewritten) {
        for (const k of ['guard', 'tip'] as const) {
          const d = dist(spec.weapon[k], want.weapon[k]);
          worst = Math.max(worst, d);
          expect(d, `${c} weapon ${k}`).toBeLessThanOrEqual(2);
        }
      }
      for (const k of ['handle', 'holdDir'] as const) {
        const a = spec.weapon[k];
        const b = want.weapon[k];
        // outputs stored before a rule was added lack its field; fresh outputs must match it
        if (b === undefined) continue;
        expect(a, `${c} weapon ${k}`).toBeDefined();
        expect(dist(a!, b), `${c} weapon ${k}`).toBeLessThan(0.02);
      }
      expect(spec.ignore ? Object.keys(spec.ignore) : []).toEqual(want.ignore ? Object.keys(want.ignore) : []);

      // the trimmed grip picture matches the one the prototype wrote
      let gripIou = NaN;
      if (!rewritten) {
        const protoGrip = alphaMask(keyGreen(await readPic('chars', `${c}-auto`, 'art', 'grip.png')), 0.08);
        const mine = alphaMask(keyGreen(grip ?? pictures.grip!), 0.08);
        gripIou = iou(mine.data, protoGrip.data);
        expect(gripIou).toBeGreaterThan(0.99);
      }
      console.log(
        `[parity] ${c} spec: worst joint/bone/weapon ${worst.toFixed(2)} px, handle trimmed ${trimmed} px, grip IoU ${gripIou.toFixed(4)}`,
      );
    }, 180_000);

    it(`${c}: build (pieces, meshes, atlas)`, async () => {
      const spec = readJson<RigSpec>('chars', `${c}-auto`, 'char.json');
      const want = readRigJs(c);
      const pictures: Record<string, Picture> = {};
      for (const stem of Object.keys(spec.images)) pictures[stem] = await readPic('chars', `${c}-auto`, 'art', `${stem}.png`);
      // Departure: knees and elbows get two vertex loops and a denser outline (limbs bent as straight tubes). Built
      // without them the meshes are the prototype's (checked vertex for vertex below); with them, the limb parts keep
      // their boxes and the prototype's coverage, but not its vertices.
      const { data, atlas } = buildRigImage(spec, pictures, `${c}-auto`, { jointLoops: false });
      const looped = buildRigImage(spec, pictures, `${c}-auto`).data;
      let loopIou = 1;
      looped.parts.forEach((p, i) => {
        const q = data.parts[i]!;
        expect(p.name).toBe(q.name);
        expect(p.box, `${c} ${p.name} box with joint loops`).toEqual(q.box);
        expect(p.atlas, `${c} ${p.name} atlas cell with joint loops`).toEqual(q.atlas);
        if (!/^(arm|leg|thigh|shin)/u.test(p.name)) {
          // only limbs hold knees and elbows
          expect(p.verts, `${c} ${p.name} vertices with joint loops`).toEqual(q.verts);
          return;
        }
        expect(p.verts.length, `${c} ${p.name} has more vertices with joint loops`).toBeGreaterThanOrEqual(q.verts.length);
        const score = iou(rasterizeMesh(p.verts, p.tris, p.box), rasterizeMesh(q.verts, q.tris, q.box));
        loopIou = Math.min(loopIou, score);
        expect(score, `${c} ${p.name} coverage with joint loops`).toBeGreaterThanOrEqual(0.98);
      });

      expect(data.parts.map((p) => p.name)).toEqual(want.parts.map((p) => p.name));
      expect(data.atlasSize).toEqual(want.atlas);
      expect(data.extras).toEqual(want.extras);
      expect(data.bones.map((b) => [b[0], b[1]])).toEqual(want.bones.map((b) => [b[0], b[1]]));
      let worstBox = 0;
      let worstVerts = 0;
      let worstIou = 1;
      data.parts.forEach((p, i) => {
        const w = want.parts[i]!;
        for (let k = 0; k < 4; k++) worstBox = Math.max(worstBox, Math.abs(p.box[k]! - w.box[k]!));
        const nv = p.verts.length / 2;
        const wv = w.verts.length / 2;
        worstVerts = Math.max(worstVerts, Math.abs(nv - wv) / wv);
        expect(Math.abs(nv - wv) / wv, `${c} ${p.name} vertex count ${nv} vs ${wv}`).toBeLessThanOrEqual(0.1);
        const x0 = Math.min(p.box[0], w.box[0]!);
        const y0 = Math.min(p.box[1], w.box[1]!);
        const box: [number, number, number, number] = [
          x0,
          y0,
          Math.max(p.box[0] + p.box[2], w.box[0]! + w.box[2]!) - x0,
          Math.max(p.box[1] + p.box[3], w.box[1]! + w.box[3]!) - y0,
        ];
        const score = iou(rasterizeMesh(p.verts, p.tris, box), rasterizeMesh(w.verts, w.tris, box));
        worstIou = Math.min(worstIou, score);
        expect(score, `${c} ${p.name} mesh IoU`).toBeGreaterThanOrEqual(0.98);
        expect(p.atlas, `${c} ${p.name} atlas cell`).toEqual(w.atlas);
      });
      expect(worstBox).toBeLessThanOrEqual(2);

      // atlas pixels
      const png = Buffer.from(want.atlasURI.slice(want.atlasURI.indexOf(',') + 1), 'base64');
      const proto = await sharp(png).ensureAlpha().raw().toBuffer();
      const mine = rgbaToBytes(atlas);
      expect(mine.length).toBe(proto.length);
      let sum = 0;
      let alphaSum = 0;
      let off = 0;
      for (let i = 0; i < mine.length; i++) {
        const d = Math.abs(mine[i]! - proto[i]!);
        sum += d;
        if (i % 4 === 3) alphaSum += d;
        if (d > 8) off++;
      }
      const mad = sum / mine.length;
      console.log(
        `[parity] ${c} build: worst box ${worstBox} px, worst vertex count diff ${(worstVerts * 100).toFixed(1)}%, worst mesh IoU ${worstIou.toFixed(4)}, limb coverage with joint loops ${loopIou.toFixed(4)}, atlas MAD ${mad.toFixed(4)} (alpha ${(alphaSum / (mine.length / 4)).toFixed(4)}), bytes off by >8: ${off}`,
      );
      expect(mad).toBeLessThan(0.5);
    }, 180_000);
  }
});
