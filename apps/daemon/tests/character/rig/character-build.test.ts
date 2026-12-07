/**
 * Building whole characters with the palm hold from the bone-rig prototype's pictures. Skipped unless
 * PIXO_RIG_PROTOTYPE_DIR points at the prototype folder. With PIXO_RIG_RENDER=1 it also builds all four characters
 * and writes contact sheets (standby, move, attack, hurt; 8 frames each) and close-ups of the gripping hand to the
 * worktree's `.tmp/rig-frames/palm-<variant>.png` and `palm-<variant>-hand.png`, for a human to look at.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildCharacter, prototypeSource, type BuiltVariant } from '../../../src/character/rig/character.js';
import { decodePicture, encodePicturePng, keyGreen, overGreen } from '../../../src/character/rig/image.js';
import { createCharacter, sampleMotionFrames, type PoseFrame } from '../../../src/character/rig/pose/index.js';
import { decodeTexture, renderContactSheet, renderFramePng } from '../../../src/character/rig/render.js';
import { readJoints } from '../../../src/character/rig/read.js';
import { makeRigSpec, type HairLock, type RigSource } from '../../../src/character/rig/spec.js';
import type { GearLayout } from '../../../src/character/rig/gear.js';
import { fistPalette, ownWeapon, ownWeaponUsable, weaponsFromFists } from '../../../src/character/rig/weapons.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const RENDER = process.env.PIXO_RIG_RENDER === '1';
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const FRAMES = path.join(WORKTREE, '.tmp', 'rig-frames');
const MOTIONS = ['standby', 'move', 'attack', 'hurt'];

function framesOf(v: BuiltVariant): { frames: PoseFrame[]; labels: string[] } {
  const data = createCharacter(v.rig);
  const frames: PoseFrame[] = [];
  const labels: string[] = [];
  for (const motion of MOTIONS) {
    const an = data.animations[motion]!;
    const span = an.duration / (an.timeScale || 1);
    const times = Array.from({ length: 8 }, (_, i) => ((i + 0.5) / 8) * span);
    sampleMotionFrames(data, motion, times).forEach((f) => {
      frames.push(f);
      labels.push(`${motion} ${f.time.toFixed(2)}s`);
    });
  }
  return { frames, labels };
}

async function writeSheets(v: BuiltVariant): Promise<void> {
  const tex = await decodeTexture(v.atlasPng);
  const { frames, labels } = framesOf(v);
  writeFileSync(path.join(FRAMES, `palm-${v.id}.png`), await renderContactSheet(tex, frames, { columns: 8, cellWidth: 220, cellHeight: 250, labels }));
  // close-ups of the gripping hand: each frame centred on the near hand, the same zoom for all
  const cell = 200;
  const tiles: { input: Buffer; left: number; top: number }[] = [];
  for (const [i, f] of frames.entries()) {
    const h = f.bones.find((b) => b.name === 'handN')!;
    const scale = 0.55;
    const png = await renderFramePng(tex, f, {
      width: cell,
      height: cell,
      view: { scale, originX: cell / 2 - h.worldX * scale, originY: cell / 2 + h.worldY * scale },
      background: [0.86, 0.86, 0.88, 1],
    });
    tiles.push({ input: png, left: (i % 8) * cell, top: Math.floor(i / 8) * cell });
  }
  const sheet = await sharp({ create: { width: 8 * cell, height: Math.ceil(frames.length / 8) * cell, channels: 4, background: '#ddd' } })
    .composite(tiles)
    .png()
    .toBuffer();
  writeFileSync(path.join(FRAMES, `palm-${v.id}-hand.png`), sheet);
}

describe.skipIf(!DIR)('characters with the palm hold (PIXO_RIG_PROTOTYPE_DIR)', () => {
  it('takes the own weapon out of the grip picture for every character', async () => {
    mkdirSync(FRAMES, { recursive: true });
    const verdicts: [string, boolean, string][] = [];
    for (const c of ['girl', 'mage', 'brute', 'smith']) {
      const src = prototypeSource(DIR!, c);
      const source = { ...(JSON.parse(readFileSync(src.charJson, 'utf8')) as RigSource), hold: 'palm' as const };
      const pictures: Record<string, Awaited<ReturnType<typeof decodePicture>>> = {};
      for (const stem of [...Object.keys(source.images), 'ref']) pictures[stem] = await decodePicture(readFileSync(path.join(src.artDir, `${stem}.png`)));
      const map = await decodePicture(readFileSync(src.map));
      const { spec, grip: trimmed } = makeRigSpec({
        name: c,
        source,
        mapJoints: readJoints(map).joints,
        locks: (JSON.parse(readFileSync(src.locks, 'utf8')) as { locks: HairLock[] }).locks,
        pictures,
        map,
      });
      if (src.gearDir && existsSync(path.join(src.gearDir, 'weapon-painted.png')) && !existsSync(path.join(src.gearDir, 'weapons-alone.png'))) {
        // weapons painted into the fist: taken out the same way
        const layout = JSON.parse(readFileSync(path.join(src.gearDir, 'layout.json'), 'utf8')) as GearLayout;
        const { weapons, removals } = weaponsFromFists(
          await decodePicture(readFileSync(path.join(src.gearDir, 'weapon-painted.png'))),
          await decodePicture(readFileSync(path.join(src.gearDir, 'weapon-sheet.png'))),
          layout.weapon!,
          [],
          fistPalette(spec, pictures, map),
        );
        const lines: string[] = [];
        for (const [k, w] of weapons.entries()) {
          const r = removals[k]!;
          writeFileSync(path.join(FRAMES, `palm-weapon-${c}-w${k + 1}.png`), await encodePicturePng(overGreen(w.rgba)));
          lines.push(`[fist weapon] ${c} w${k + 1}: ${w.rgba.width}x${w.rgba.height}, grip ${w.grip.map((x) => x.toFixed(0))}, half width ${r.halfWidth.toFixed(1)}, hand span ${r.span.map((x) => x.toFixed(0))}, section ${r.section.map((x) => x.toFixed(0))}, removed ${r.removed}, filled ${r.filled}`);
        }
        writeFileSync(path.join(FRAMES, `palm-weapon-${c}-fists.txt`), lines.join('\n') + '\n');
      }
      const { weapon, removal } = ownWeapon(spec, pictures, pictures.grip!, map, trimmed);
      writeFileSync(path.join(FRAMES, `palm-weapon-${c}.png`), await encodePicturePng(overGreen(weapon.rgba)));
      const line = `[own weapon] ${c}: ${weapon.rgba.width}x${weapon.rgba.height}, grip ${weapon.grip.map((x) => x.toFixed(0))}, handle dir ${removal.dir.map((x) => x.toFixed(3))} (spec handle ${spec.weapon.handle?.join(',')}), half width ${removal.halfWidth.toFixed(1)}, hand span ${removal.span.map((v) => v.toFixed(0))}, section ${removal.section.map((v) => v.toFixed(0))}, hand ${removal.hand.map((v) => v.toFixed(0))} r ${removal.handRadius.toFixed(0)}, coarse ${removal.coarse.dir.map((v) => v.toFixed(3))} @ ${removal.coarse.origin.map((v) => v.toFixed(0))} run ${removal.coarse.run}, hand px removed ${removal.removed}, handle px filled ${removal.filled}`;
      console.log(line);
      const use = ownWeaponUsable(removal);
      const verdict = `[usable] ${c}: ${use.ok ? 'yes' : 'no'}; handle shown butt ${removal.shown[0].toFixed(0)} px, head side ${removal.shown[1].toFixed(0)} px, handle width ${use.handleWidth.toFixed(0)} px, best side ${use.shown.toFixed(2)} widths (need 0.25), head joined ${use.headJoined}${use.reason ? ` (${use.reason})` : ''}`;
      writeFileSync(path.join(FRAMES, `palm-weapon-${c}.txt`), line + '\n' + verdict + '\n');
      // a choke-gripped hammer drawn in three-quarter view hides its handle: the smith needs her weapon painted alone
      verdicts.push([c, use.ok, verdict]);
      expect(removal.removed).toBeGreaterThan(0);
      // upright: the head is above the grip
      expect(weapon.grip[1]).toBeGreaterThan(0.1 * weapon.rgba.height);
      // the handle runs straight through the grip point: the grip row is filled there
      const a = keyGreen(overGreen(weapon.rgba));
      const gi = Math.round(weapon.grip[1]) * a.width + Math.round(weapon.grip[0]);
      expect(a.data[gi * 4 + 3]).toBeGreaterThan(0.5);
    }
    writeFileSync(path.join(FRAMES, 'palm-own-usable.txt'), verdicts.map((v) => v[2]).join('\n') + '\n');
    // a choke-gripped hammer drawn in three-quarter view hides its handle: the smith needs her weapon painted alone
    expect(verdicts.map(([c, ok]) => [c, ok])).toEqual([
      ['girl', true],
      ['mage', true],
      ['brute', true],
      ['smith', false],
    ]);
  }, 300_000);

  it('builds the smith with every armour set and weapon', async () => {
    const out = path.join(WORKTREE, '.tmp', 'rig-build', 'smith');
    const r = await buildCharacter(prototypeSource(DIR!, 'smith'), out);
    expect(r.variants.map((v) => v.id)).toEqual(['smith', 'smith-a1', 'smith-a2', 'smith-a3', 'smith-w1', 'smith-w2', 'smith-w3', 'smith-w4']);
    for (const v of r.variants) {
      expect(existsSync(path.join(out, v.id, 'rig-data.json'))).toBe(true);
      expect(existsSync(path.join(out, v.id, 'atlas.png'))).toBe(true);
      const w = v.rig.weapon;
      expect(w.guard).toEqual(v.rig.joints.palm);
      // the tip (the heavy end) is above the palm in the upright picture; at rest it hangs diagonally, at most 60 degrees
      // off level
      expect(w.tip[1]).toBeLessThan(w.guard[1]);
      const dx = Math.abs(w.holdTip![0] - w.guard[0]);
      const dy = Math.abs(w.holdTip![1] - w.guard[1]);
      expect((Math.atan2(dy, dx) * 180) / Math.PI).toBeLessThanOrEqual(61);
      expect(dx).toBeGreaterThan(0);
      expect(v.rig.slots.find((s) => s.name === 'grip')?.bones).toEqual(['weapon']);
      // the character still plays
      const data = createCharacter(v.rig);
      expect(sampleMotionFrames(data, 'attack', [0.3]).length).toBe(1);
    }
    expect(r.weaponScale).toBeGreaterThan(0.3);
    expect(r.weaponScale).toBeLessThan(3);
    const len = (v: (typeof r.variants)[number]): number => Math.round(Math.hypot(v.rig.weapon.tip[0] - v.rig.weapon.guard[0], v.rig.weapon.tip[1] - v.rig.weapon.guard[1]));
    const sizes = `[smith] weapons sheet scale ${r.weaponScale?.toFixed(3)}; grip-to-tip px: ${r.variants.map((v) => `${v.id} ${len(v)}`).join(', ')}`;
    console.log(sizes);
    writeFileSync(path.join(FRAMES, 'palm-smith-sizes.txt'), sizes + '\n');
    // her own weapon could not be taken out of the grip picture; the hammer painted alone is used, at the prototype's
    // scale (from the weapons painted into her fist), so the sizes land on the prototype's
    expect(r.ownUsable.ok).toBe(false);
    expect(r.ownFrom).toBe('sheet');
    const proto = [677, 677, 677, 677, 833, 686, 950, 678];
    r.variants.forEach((v, k) => expect(Math.abs(len(v) - proto[k]!) / proto[k]!, `${v.id} ${len(v)} vs ${proto[k]}`).toBeLessThan(0.05));
    expect(JSON.parse(readFileSync(path.join(out, 'variants.json'), 'utf8'))).toHaveLength(8);
  }, 600_000);

  it('the mage casts with the palm hold: staff raised, leaning 20 degrees to the foe, fist as drawn', async () => {
    const r = await buildCharacter(prototypeSource(DIR!, 'mage'));
    const v = r.variants[0]!;
    const data = createCharacter(v.rig);
    const an = data.animations.attack!;
    const cast = an.events.find((e) => e.name === 'cast')!;
    const [f0] = sampleMotionFrames(data, 'standby', [0]);
    const lines: string[] = [];
    for (const t of [0, 0.28, cast.t, 0.75]) {
      const [f] = sampleMotionFrames(data, 'attack', [t / (an.timeScale || 1)]);
      const bone = (fr: PoseFrame, n: string) => fr.bones.find((b) => b.name === n)!;
      const ang = (fr: PoseFrame, n: string): number => (Math.atan2(bone(fr, n).c, bone(fr, n).a) * 180) / Math.PI;
      const weapon = ang(f!, 'weapon');
      // the fist keeps its drawing: the hand turns with the forearm, by as much as at rest
      const wrist = ((ang(f!, 'handN') - ang(f!, 'armN2') - (ang(f0!, 'handN') - ang(f0!, 'armN2')) + 540) % 360) - 180;
      const hand = bone(f!, 'handN');
      const det = hand.a * hand.d - hand.b * hand.c;
      lines.push(`t ${t.toFixed(2)}: weapon ${weapon.toFixed(1)} deg (90 = upright, toward the foe below 90), wrist off its drawing ${wrist.toFixed(1)} deg, hand ${det > 0 ? 'not flipped' : 'FLIPPED'}`);
      expect(Math.abs(wrist)).toBeLessThan(6);
      expect(det).toBeGreaterThan(0);
      if (t === cast.t) expect(Math.abs(weapon - 70)).toBeLessThan(6);
      // a staff rests at the design's own angle, not hung head down
      if (t === 0) expect(Math.abs(weapon - (Math.atan2(-v.rig.weapon.holdDir![1], v.rig.weapon.holdDir![0]) * 180) / Math.PI)).toBeLessThan(3);
    }
    writeFileSync(path.join(FRAMES, 'palm-mage-cast.txt'), lines.join('\n') + '\n');
    console.log(lines.join('\n'));
  }, 600_000);

  it.skipIf(!RENDER)('renders contact sheets of all four characters, armour sets and weapons', async () => {
    mkdirSync(FRAMES, { recursive: true });
    for (const c of ['girl', 'mage', 'brute', 'smith']) {
      const r = await buildCharacter(prototypeSource(DIR!, c), path.join(WORKTREE, '.tmp', 'rig-build', c));
      for (const v of r.variants) {
        if (v.kind === 'armour' && c !== 'smith') continue;
        await writeSheets(v);
      }
    }
  }, 1_800_000);
});
