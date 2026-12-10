/**
 * The automatic redraw loop against fake painters: one that gets it right on the second try, one that never does,
 * one that throws. No image is generated and no service is called. The last block (skipped unless
 * PIXO_RIG_PROTOTYPE_DIR points at the bone-rig prototype) runs the real parts check in the loop: a fake painter hands
 * back the smith's head picture that lost her braids, then one with the braids painted back.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { prototypeSource } from '../../../src/character/rig/character.js';
import { checkParts } from '../../../src/character/rig/check/pictures.js';
import {
  MAX_REDRAWS,
  maxPaints,
  promptWithNotes,
  redrawUntilClean,
  type PaintAttempt,
  type PaintRequest,
  type PictureChecker,
  type PicturePlan,
  type PictureService,
} from '../../../src/character/rig/check/redraw.js';
import type { Finding } from '../../../src/character/rig/check/report.js';
import { decodePicture, encodePicturePng, keyGreen, type Picture } from '../../../src/character/rig/image.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;

const png = (s: string): Buffer => Buffer.from(s, 'utf8');
const bad = (stem: string, text = 'the braids are missing'): Finding => ({
  code: 'part-missing',
  level: 'fail',
  at: stem,
  point: [10, 20],
  text,
  fix: { kind: 'redraw', redraw: stem, text: 'keep the braids' },
});
/** A checker that fails any picture whose bytes say "bad". */
const check: PictureChecker = (stem, p) => (p.toString('utf8').startsWith('bad') ? [bad(stem), { ...bad(stem, 'just a note'), level: 'warn' }] : []);

/** A fake painter: answers each request from a script per stem, and records what it was asked. */
function painter(script: Record<string, (string | Error)[]>): PictureService & { asked: PaintRequest[] } {
  const asked: PaintRequest[] = [];
  return {
    asked,
    async paint(r) {
      asked.push(r);
      const next = script[r.stem]![r.attempt];
      if (next === undefined) throw new Error('the script ran out');
      if (next instanceof Error) throw next;
      return png(next);
    },
  };
}

const PLAN: PicturePlan[] = [
  { stem: 'ref', prompt: 'a chibi smith girl' },
  { stem: 'headthighs', prompt: 'only the head and thighs', referencesFrom: ['ref'] },
];

describe('redraw loop with fake painters', () => {
  it('a plan of n pictures can cause at most n x 3 paints', () => {
    expect(MAX_REDRAWS).toBe(2);
    expect(maxPaints(PLAN)).toBe(6);
    expect(maxPaints(4)).toBe(12);
    expect(maxPaints(PLAN, 1)).toBe(4);
    // never more than the cap, whatever is asked
    expect(maxPaints(PLAN, 9)).toBe(6);
  });

  it('bad first, good second: draws again with the failed checks in the prompt, and passes', async () => {
    const p = painter({ ref: ['good design'], headthighs: ['bad head', 'good head'] });
    const seen: PaintAttempt[] = [];
    const r = await redrawUntilClean(PLAN, p, check, { onAttempt: (a) => seen.push(a) });
    expect(r.ok).toBe(true);
    expect(r.paints).toBe(3);
    expect(r.paints).toBeLessThanOrEqual(maxPaints(PLAN));
    expect(Object.fromEntries(Object.entries(r.pictures).map(([k, v]) => [k, v.toString('utf8')]))).toEqual({ ref: 'good design', headthighs: 'good head' });
    expect(r.attempts.map((a) => [a.stem, a.attempt, a.ok])).toEqual([
      ['ref', 0, true],
      ['headthighs', 0, false],
      ['headthighs', 1, true],
    ]);
    expect(seen).toEqual(r.attempts);
    // the redraw carries the failed check (not the warning) as a note, and the design as its reference
    const redo = p.asked[2]!;
    expect(redo.attempt).toBe(1);
    expect(redo.notes).toHaveLength(1);
    expect(redo.notes[0]).toContain('the braids are missing');
    expect(redo.notes[0]).toContain('keep the braids');
    expect(redo.prompt).toBe(promptWithNotes('only the head and thighs', redo.notes));
    expect(redo.prompt).toContain('only the head and thighs');
    expect(redo.prompt).toContain('- the braids are missing');
    expect(p.asked[1]!.notes).toEqual([]);
    expect(p.asked[1]!.prompt).toBe('only the head and thighs');
    expect(redo.references.map((x) => [x.name, x.png.toString('utf8')])).toEqual([['ref', 'good design']]);
  });

  it('never right: stops after two redraws, says which picture and why, returns nothing half-made', async () => {
    const p = painter({ ref: ['good design'], headthighs: ['bad 1', 'bad 2', 'bad 3', 'good 4'] });
    const r = await redrawUntilClean(PLAN, p, check);
    expect(r.ok).toBe(false);
    expect(r.pictures).toEqual({});
    expect(r.paints).toBe(4);
    expect(p.asked.filter((a) => a.stem === 'headthighs').map((a) => a.attempt)).toEqual([0, 1, 2]);
    expect(r.stopped!.stem).toBe('headthighs');
    expect(r.stopped!.reason).toContain('"headthighs" still fails after 2 redraws');
    expect(r.stopped!.reason).toContain('part-missing');
    expect(r.stopped!.findings.map((f) => f.code)).toEqual(['part-missing']);
    // later pictures are not drawn
    const p2 = painter({ ref: ['bad', 'bad', 'bad'], headthighs: ['good'] });
    const r2 = await redrawUntilClean(PLAN, p2, check);
    expect(r2.stopped!.stem).toBe('ref');
    expect(p2.asked.some((a) => a.stem === 'headthighs')).toBe(false);
  });

  it('a painter that throws: stops at once, counts the paint, returns nothing', async () => {
    const p = painter({ ref: ['good design'], headthighs: [new Error('quota used up')] });
    const r = await redrawUntilClean(PLAN, p, check);
    expect(r.ok).toBe(false);
    expect(r.pictures).toEqual({});
    expect(r.paints).toBe(2);
    expect(r.attempts.at(-1)).toMatchObject({ stem: 'headthighs', attempt: 0, ok: false, error: 'quota used up' });
    expect(r.stopped!.reason).toContain('quota used up');
    // also on a redraw
    const p2 = painter({ ref: ['bad', new Error('network down')], headthighs: ['good'] });
    const r2 = await redrawUntilClean(PLAN, p2, check);
    expect(r2.paints).toBe(2);
    expect(r2.stopped).toMatchObject({ stem: 'ref' });
  });

  it('a checker that throws after a paint: stops, keeps the count of paints made, says why', async () => {
    const throwing: PictureChecker = (stem, p) => {
      if (stem === 'headthighs' && p.toString('utf8') === 'bad head') throw new Error('checker broke');
      return check(stem, p, {});
    };
    const seen: PaintAttempt[] = [];
    const r = await redrawUntilClean(PLAN, painter({ ref: ['good design'], headthighs: ['bad head'] }), throwing, { onAttempt: (a) => seen.push(a) });
    expect(r.ok).toBe(false);
    expect(r.pictures).toEqual({});
    expect(r.paints).toBe(2);
    expect(r.attempts.at(-1)).toMatchObject({ stem: 'headthighs', attempt: 0, ok: false, error: 'checker broke' });
    expect(seen).toEqual(r.attempts);
    expect(r.stopped).toMatchObject({ stem: 'headthighs', findings: [] });
    expect(r.stopped!.reason).toContain('checker broke');
    // an async checker that rejects, on a redraw
    const rejecting: PictureChecker = async (stem, p) => {
      if (p.toString('utf8') === 'bad 2') throw new Error('checker timed out');
      return check(stem, p, {});
    };
    const r2 = await redrawUntilClean(PLAN, painter({ ref: ['bad 1', 'bad 2', 'good'], headthighs: ['good'] }), rejecting);
    expect(r2.paints).toBe(2);
    expect(r2.stopped).toMatchObject({ stem: 'ref' });
    expect(r2.stopped!.reason).toContain('checker timed out');
  });

  it('fewer redraws when asked; a reference drawn later than its user is an error', async () => {
    const r = await redrawUntilClean(PLAN, painter({ ref: ['bad', 'good'], headthighs: ['good'] }), check, { maxRedraws: 0 });
    expect(r.ok).toBe(false);
    expect(r.paints).toBe(1);
    const r2 = await redrawUntilClean([{ stem: 'headthighs', prompt: 'x', referencesFrom: ['ref'] }], painter({ headthighs: ['good'] }), check);
    expect(r2.ok).toBe(false);
    expect(r2.paints).toBe(0);
    expect(r2.stopped!.reason).toContain('"ref" was not drawn');
  });

  it('only fail findings about the picture drawn make it draw again', async () => {
    const other: PictureChecker = (stem) => [{ ...bad('torso'), at: 'torso', fix: { kind: 'redraw', redraw: 'torso', text: 'x' } }, { ...bad(stem), level: 'warn' }];
    const r = await redrawUntilClean([{ stem: 'headthighs', prompt: 'x' }], painter({ headthighs: ['anything'] }), other);
    expect(r.ok).toBe(true);
    expect(r.paints).toBe(1);
  });
});

describe.skipIf(!DIR)('redraw loop with the real parts check (PIXO_RIG_PROTOTYPE_DIR)', () => {
  it("the smith's head picture without braids is drawn again; with the braids painted back it passes", async () => {
    const src = prototypeSource(DIR!, 'smith');
    const read = async (stem: string): Promise<Picture> => decodePicture(readFileSync(path.join(src.artDir, `${stem}.png`)));
    const design = await read('ref');
    const others = { limbs: await read('limbs'), torso: await read('torso'), grip: await read('grip') };
    const headthighs = await read('headthighs');
    // the braids painted back into the head picture (what a good redraw would bring)
    const braids = keyGreen(await read('braids'));
    const fixed: Picture = { width: headthighs.width, height: headthighs.height, data: headthighs.data.slice() };
    for (let i = 0; i < fixed.width * fixed.height; i++) {
      if (braids.data[i * 4 + 3]! < 0.5) continue;
      for (let c = 0; c < 3; c++) fixed.data[i * 3 + c] = Math.round(braids.data[i * 4 + c]! * 255);
    }
    const images = { limbs: ['armNear', 'armFar', 'shinNear', 'shinFar'], headthighs: ['head', 'thighNear', 'thighFar'], torso: ['torso'], grip: ['grip'] };
    const service: PictureService = {
      async paint(r) {
        return encodePicturePng(r.attempt === 0 ? headthighs : fixed);
      },
    };
    const asked: PaintRequest[] = [];
    const spy: PictureService = { paint: (r) => (asked.push(r), service.paint(r)) };
    const checker: PictureChecker = async (stem, p) => checkParts({ design, pictures: { ...others, [stem]: await decodePicture(p) }, images }).findings;
    const r = await redrawUntilClean([{ stem: 'headthighs', prompt: 'the head and thighs of the design', references: [{ name: 'ref', png: await encodePicturePng(design) }] }], spy, checker);
    expect(r.ok).toBe(true);
    expect(r.paints).toBe(2);
    expect(r.attempts[0]!.findings.map((f) => `${f.code} @${f.at}`)).toContain('part-missing @headthighs');
    expect(asked[1]!.notes.length).toBeGreaterThan(0);
    expect(asked[1]!.prompt).toContain('in no part picture');
  }, 300_000);
});
