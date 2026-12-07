/**
 * Armour parity with the bone-rig prototype's `gear-test/apply_gear.py`. Skipped unless PIXO_RIG_PROTOTYPE_DIR points
 * at the prototype folder (inputs: `chars/<c>-auto/{char.json,art}` and `gear-test/<c>-auto/`). The expected part
 * pictures are read from PIXO_RIG_GEAR_EXPECTED_DIR when set (a folder of fresh Python reruns with the same layout,
 * `chars/<c>-auto-a<k>/art/part-*.png`), else from the worktree's `.tmp/rig-golden` reruns when present, else from the
 * prototype's stored outputs (the mage's a1 torso there is stale: a fresh rerun of the Python differs from it too).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyArmour, type ArmourInput, type GearLayout } from '../../../src/character/rig/gear.js';
import { decodePicture, type Picture } from '../../../src/character/rig/image.js';
import type { RigSpec } from '../../../src/character/rig/types.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const CHARS = ['brute', 'mage', 'smith'];
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
// fresh Python reruns kept in the worktree win over the prototype's stored outputs (some of those are stale)
const RERUNS = path.join(WORKTREE, '.tmp', 'rig-golden');
const EXPECTED =
  process.env.PIXO_RIG_GEAR_EXPECTED_DIR ?? (existsSync(path.join(RERUNS, 'chars', 'mage-auto-a1', 'art')) ? RERUNS : DIR);

/**
 * Deliberate improvements over the prototype, allowed by name (everything else must match: alpha IoU 0.98, mean colour
 * difference under 4):
 * - Every helmet (`part-head`): the hair mark shaded on under the brim shows the character's own hair instead of a
 *   yellow strip, the face sits in the helmet's own painted opening with a softened edge instead of being pasted in by
 *   the face mask, and specks keyed out of the painting are put back. The same helmet in the same place: alpha IoU at
 *   least 0.9; colours differ by design.
 * - The brute's bronze far greave: the prototype keyed holes into its black outline (near-black taken as hair), so its
 *   fit lands 14 px higher; both cover the thigh wholly. Alpha IoU at least 0.85; colours differ where they do not
 *   overlap the same way.
 */
const IMPROVED: Record<string, { iou: number; reason: string }> = {
  head: { iou: 0.9, reason: 'own hair under the brim, face set into the painted opening, specks put back' },
  'brute a3 thighFar': { iou: 0.85, reason: 'the prototype keyed holes into the greave outline: a different, equally covering fit' },
};
const improvedFor = (c: string, k: number, part: string): { iou: number; reason: string } | undefined =>
  IMPROVED[`${c} a${k} ${part}`] ?? IMPROVED[part];

const readPic = (...p: string[]): Promise<Picture> => decodePicture(readFileSync(path.join(...p)));
const isGreen = (p: Picture, i: number): boolean => p.data[i * 3 + 1]! > 250 && p.data[i * 3]! < 5 && p.data[i * 3 + 2]! < 5;

describe.skipIf(!DIR)('armour parity (PIXO_RIG_PROTOTYPE_DIR)', () => {
  for (const c of CHARS) {
    it(`${c}: armour sets match apply_gear.py`, async () => {
      const cdir = path.join(DIR!, 'chars', `${c}-auto`);
      const gdir = path.join(DIR!, 'gear-test', `${c}-auto`);
      const spec = JSON.parse(readFileSync(path.join(cdir, 'char.json'), 'utf8')) as RigSpec;
      const pictures: Record<string, Picture> = {};
      for (const stem of Object.keys(spec.images)) pictures[stem] = await readPic(cdir, 'art', `${stem}.png`);
      const layout = JSON.parse(readFileSync(path.join(gdir, 'layout.json'), 'utf8')) as GearLayout;
      const input: ArmourInput = {
        layout,
        painted: await readPic(gdir, 'armour-painted.png'),
        sheet: await readPic(gdir, 'armour-sheet.png'),
        ...(existsSync(path.join(gdir, 'face-mask.png')) ? { faceMask: await readPic(gdir, 'face-mask.png') } : {}),
      };
      const sets = applyArmour(spec, pictures, input);
      expect(sets.length).toBe(3);
      const lines: string[] = [];
      let worstIou = 1;
      let worstDiff = 0;
      const failures: string[] = [];
      const compare = (mine: Picture, want: Picture): { iou: number; mean: number } => {
        expect([mine.width, mine.height]).toEqual([want.width, want.height]);
        let inter = 0;
        let union = 0;
        let diff = 0;
        for (let i = 0; i < mine.width * mine.height; i++) {
          const a = !isGreen(mine, i);
          const b = !isGreen(want, i);
          if (a || b) union++;
          if (a && b) {
            inter++;
            for (let ch = 0; ch < 3; ch++) diff += Math.abs(mine.data[i * 3 + ch]! - want.data[i * 3 + ch]!);
          }
        }
        return { iou: inter / Math.max(1, union), mean: diff / Math.max(1, inter * 3) };
      };
      for (const set of sets) {
        const k = set.set + 1;
        const expDir = path.join(EXPECTED!, 'chars', `${c}-auto-a${k}`, 'art');
        const row: string[] = [];
        for (const [stem, first] of Object.entries(set.parts)) {
          const want = await readPic(expDir, `${stem}.png`);
          let { iou, mean } = compare(first, want);
          let note = '';
          const part = stem.slice(5);
          const tied = set.tied[part]!;
          if (!(iou >= 0.98 && mean < 4) && tied.length > 1) {
            // a plateau: several shifts cover the piece equally (the prototype's pick among them follows float
            // rounding). Accept when one of the equally good shifts gives the prototype's picture.
            for (const t of tied) {
              const [again] = applyArmour(spec, pictures, { ...input, only: { sets: [set.set], parts: [part] }, pick: () => t });
              const r = compare(again!.parts[stem]!, want);
              if (r.iou > iou) {
                ({ iou, mean } = r);
                note = ` (tie: ${tied.length} equal shifts, prototype's ${JSON.stringify(t)}, ours ${JSON.stringify(set.shifts[part])})`;
              }
              if (iou >= 0.98 && mean < 4) break;
            }
          }
          const improved = improvedFor(c, k, part);
          row.push(`${part} ${iou.toFixed(4)}/${mean.toFixed(2)}${note}${improved ? ` (improved: ${improved.reason})` : ''}`);
          if (improved) {
            if (!(iou >= improved.iou)) failures.push(`${c} a${k} ${stem} alpha IoU ${iou.toFixed(4)} (improved piece, at least ${improved.iou})`);
            continue;
          }
          worstIou = Math.min(worstIou, iou);
          worstDiff = Math.max(worstDiff, mean);
          if (!(iou >= 0.98)) failures.push(`${c} a${k} ${stem} alpha IoU ${iou.toFixed(4)}`);
          if (!(mean < 4)) failures.push(`${c} a${k} ${stem} mean colour difference ${mean.toFixed(2)} (0..255)`);
        }
        // the set's spec names every new picture and keeps the rest
        expect(Object.keys(set.spec.images).filter((s) => s.startsWith('part-')).sort()).toEqual(Object.keys(set.parts).sort());
        lines.push(`a${k} ${set.name}: ${row.join(', ')}`);
      }
      const report = `[armour parity] ${c} vs ${EXPECTED === DIR ? 'stored' : 'rerun'} outputs, improved pieces aside: worst IoU ${worstIou.toFixed(4)}, worst mean colour diff ${worstDiff.toFixed(2)}\n  ${lines.join('\n  ')}`;
      console.log(report);
      const out = path.join(WORKTREE, '.tmp', 'rig-frames');
      mkdirSync(out, { recursive: true });
      writeFileSync(path.join(out, `armour-parity-${c}-${EXPECTED === DIR ? 'stored' : 'rerun'}.txt`), report + '\n');
      expect(failures).toEqual([]);
    }, 300_000);
  }
});
