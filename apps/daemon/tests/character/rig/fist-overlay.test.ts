/**
 * The palm hold's fist overlay: the near arm under the weapon, the arm's own fist over it (a design draws the handle in
 * front of the wrist and forearm and only the fist over it; the brute's bandaged wrist covered his axe handle,
 * 2026-12-07).
 *
 * The first block runs everywhere (a drawn test picture, and the draw order on test meshes). The second builds the
 * prototype's four characters with every armour set and weapon; skipped unless PIXO_RIG_PROTOTYPE_DIR points at the
 * bone-rig prototype.
 */
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildCharacter, prototypeSource, type BuiltVariant } from '../../../src/character/rig/character.js';
import { FIST_PART, findFist, fistLayer } from '../../../src/character/rig/fist.js';
import { emptyMask, type Mask, type RgbaImage } from '../../../src/character/rig/image.js';
import { armAhead, createCharacter, sampleMotionFrames, Skeleton, wearOn, type BoneData, type MeshData, type PoseFrame } from '../../../src/character/rig/pose/index.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;

/**
 * A cartoon fist on a bandaged wrist: a skin disc with a thick black outline, sitting on a cream band (the bandage,
 * also outlined) that runs on to the elbow. The map's hand is a disc a little off the drawn fist.
 */
function drawnArm(): { img: RgbaImage; arm: Mask; hand: Mask; fist: Mask; bandage: Mask } {
  const W = 240;
  const H = 200;
  const img: RgbaImage = { width: W, height: H, data: new Float32Array(W * H * 4) };
  const arm = emptyMask(W, H);
  const fist = emptyMask(W, H);
  const bandage = emptyMask(W, H);
  const hand = emptyMask(W, H);
  const set = (i: number, c: [number, number, number]): void => {
    img.data.set([c[0], c[1], c[2], 1], i * 4);
    arm.data[i] = 1;
  };
  const SKIN: [number, number, number] = [0.98, 0.72, 0.5];
  const CREAM: [number, number, number] = [0.96, 0.9, 0.78];
  const LINE: [number, number, number] = [0.05, 0.04, 0.04];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const df = Math.hypot(x - 70, y - 100);
      const inBand = x >= 90 && x <= 230 && Math.abs(y - 100) <= 40;
      if (df <= 40) {
        set(i, SKIN);
        fist.data[i] = 1;
      } else if (df <= 46) {
        set(i, LINE);
        fist.data[i] = 1;
      } else if (inBand) {
        const edge = x <= 95 || x >= 225 || Math.abs(y - 100) >= 35;
        set(i, edge ? LINE : CREAM);
        if (!edge) bandage.data[i] = 1;
      }
      if (Math.hypot(x - 64, y - 104) <= 36) hand.data[i] = 1;
    }
  }
  // the cream band runs under the fist's outline on its right: the fist is drawn over the bandage
  return { img, arm, hand, fist, bandage };
}

describe('the fist overlay', () => {
  it('finds the drawn fist with its outline, and leaves the bandage out', () => {
    const { img, arm, hand, fist, bandage } = drawnArm();
    const found = findFist({ img, arm, hand, palm: [64, 104], elbow: [230, 100] });
    let inFist = 0;
    let fistArea = 0;
    let onBandage = 0;
    for (let i = 0; i < found.data.length; i++) {
      fistArea += fist.data[i]!;
      if (found.data[i] && fist.data[i]) inFist++;
      if (found.data[i] && bandage.data[i]) onBandage++;
    }
    expect(inFist / fistArea, 'the fist and its outline').toBeGreaterThan(0.97);
    expect(onBandage, 'bandage pixels taken').toBe(0);
    // cut: whole inside, fading out toward the bandage, nothing of the bandage held
    const { region, weight } = fistLayer(arm, found);
    expect(weight[100 * img.width + 70]).toBe(1);
    expect(weight[100 * img.width + 160]).toBe(0);
    expect(region.data[100 * img.width + 160]).toBe(0);
  });

  const mesh = (name: string, near = false, of?: string): MeshData => ({
    name,
    slot: name,
    near,
    ...(of ? { of } : {}),
    uvs: new Float32Array(0),
    triangles: [],
    weights: [],
    rigid: [],
    vertexCount: 0,
  });

  it('keeps arm, weapon and fist together and in that order when the arm comes ahead', () => {
    const bones: BoneData[] = [
      { name: 'root', parent: -1, x: 0, y: 0, rotation: 0, len: 0 },
      { name: 'chest', parent: 0, x: 0, y: 100, rotation: 90, len: 50 },
      { name: 'handN', parent: 0, x: 30, y: 60, rotation: 0, len: 10 },
    ];
    const sk = new Skeleton({ bones, boneIndex: { root: 0, chest: 1, handN: 2 } });
    sk.updateWorldTransform();
    const list = [mesh('torso'), mesh('armNear', true), mesh('grip', true), mesh(FIST_PART, true, 'armNear'), mesh('braid'), mesh('head')];
    expect(armAhead(sk, list).map((m) => m.name)).toEqual(['torso', 'braid', 'armNear', 'grip', FIST_PART, 'head']);
  });

  it('wears gear over the overlay: a worn fist replaces it, a worn arm without its own fist drops the bare one', () => {
    const base = [mesh('torso'), mesh('armNear', true), mesh('grip', true), mesh(FIST_PART, true, 'armNear'), mesh('head')];
    const gauntlet = mesh('fist');
    expect(wearOn(base, { fist: gauntlet }).map((m) => m.name)).toEqual(['torso', 'armNear', 'grip', 'fist', 'head']);
    const plate = mesh('armNear', true);
    expect(wearOn(base, { armNear: plate }).map((m) => m.name)).toEqual(['torso', 'armNear', 'grip', 'head']);
    const plateFist = mesh(FIST_PART, true, 'armNear');
    const worn = wearOn(base, { armNear: plate, [FIST_PART]: plateFist });
    expect(worn).toEqual([base[0], plate, base[2], plateFist, base[4]]);
  });
});

/** Whether a point lies on a posed mesh (character space). */
function covers(v: Float32Array, tris: number[], x: number, y: number): boolean {
  for (let t = 0; t < tris.length; t += 3) {
    const [a, b, c] = [tris[t]!, tris[t + 1]!, tris[t + 2]!];
    const ax = v[2 * a]!;
    const ay = v[2 * a + 1]!;
    const d = (v[2 * b]! - ax) * (v[2 * c + 1]! - ay) - (v[2 * b + 1]! - ay) * (v[2 * c]! - ax);
    if (d === 0) continue;
    const w1 = ((x - ax) * (v[2 * c + 1]! - ay) - (y - ay) * (v[2 * c]! - ax)) / d;
    const w2 = ((v[2 * b]! - ax) * (y - ay) - (v[2 * b + 1]! - ay) * (x - ax)) / d;
    if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) return true;
  }
  return false;
}

describe.skipIf(!DIR)('the fist overlay on the prototype characters (PIXO_RIG_PROTOTYPE_DIR)', () => {
  it('draws arm, weapon, fist in that order at rest and through the attack, the fist over the palm, in every build', async () => {
    const variants: BuiltVariant[] = [];
    for (const c of ['brute', 'smith', 'girl', 'mage']) variants.push(...(await buildCharacter(prototypeSource(DIR!, c))).variants);
    const lines: string[] = [];
    for (const v of variants) {
      // every design here draws the handle over the forearm (see the report in `makeRigSpec`'s `handleOver`)
      const slots = v.rig.slots.map((s) => s.name);
      const arm = slots.indexOf('armNear');
      expect(slots.slice(arm, arm + 3), `${v.id} slots`).toEqual(['armNear', 'grip', FIST_PART]);
      expect(v.rig.slots[arm + 2]!.cut?.from).toBe('armNear');
      // the overlay is opaque at the palm in the atlas
      const part = v.rig.parts.find((p) => p.name === FIST_PART)!;
      const palm = v.rig.joints.palm!;
      const { data, info } = await sharp(v.atlasPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const ax = Math.round(part.atlas[0] + (palm[0] - part.box[0]) * v.rig.scale);
      const ay = Math.round(part.atlas[1] + (palm[1] - part.box[1]) * v.rig.scale);
      expect(data[(ay * info.width + ax) * 4 + 3]!, `${v.id} overlay alpha at the palm`).toBeGreaterThan(200);

      const ch = createCharacter(v.rig);
      // the fist moves as one piece with the hand: every overlay vertex follows the hand bone alone (a fist half on the
      // forearm stretched and streaked whenever the wrist turned: the brute's attack, 2026-12-07)
      const hand = ch.boneIndex.handN!;
      const overlay = ch.meshes.find((m) => m.name === FIST_PART)!;
      for (const [i, infl] of overlay.weights.entries()) {
        const onHand = infl.filter((x) => x[0] === hand).reduce((s, x) => s + x[3]!, 0);
        expect(onHand, `${v.id} fist vertex ${i} on the hand`).toBeGreaterThan(0.999);
      }
      const check = (f: PoseFrame, what: string): void => {
        const o = f.drawOrder;
        const a = o.indexOf('armNear');
        expect(o.slice(a, a + 3), `${v.id} ${what} ${f.time.toFixed(3)}`).toEqual(['armNear', 'grip', FIST_PART]);
        const fist = f.meshes.find((m) => m.name === FIST_PART)!;
        const w = f.bones.find((b) => b.name === 'weapon')!;
        expect(covers(fist.vertices, fist.mesh.triangles, w.worldX, w.worldY), `${v.id} ${what} ${f.time.toFixed(3)}: the fist over the palm`).toBe(true);
      };
      for (const motion of ['standby', 'move', 'attack']) {
        const an = ch.animations[motion]!;
        const span = an.duration / (an.timeScale || 1);
        const n = Math.round(span * 60);
        const frames = sampleMotionFrames(ch, motion, Array.from({ length: n + 1 }, (_, i) => (i * span) / n), { loop: motion !== 'attack' });
        for (const f of frames) check(f, motion);
      }
      lines.push(`${v.id}: ${slots.join(',')}`);
    }
    console.log(`[fist overlay] slot order per build:\n${lines.join('\n')}`);
  }, 900_000);
});
