/** The final look against fake lookers: no model or service is called. */
import { describe, expect, it } from 'vitest';
import { fixFor, LOOK_CHECKLIST, lookAt, lookFindings, type Looker } from '../../../src/character/rig/check/look.js';

const PNG = Buffer.from('overview');

describe('final look', () => {
  it('asks a fixed checklist covering the plan', () => {
    const all = LOOK_CHECKLIST.join(' ').toLowerCase();
    for (const w of ['body part', 'held in the fist', 'face is not covered', 'nothing floats', 'armour fits', 'marker colours', 'through the body']) expect(all).toContain(w);
    expect(Object.isFrozen(LOOK_CHECKLIST) || Array.isArray(LOOK_CHECKLIST)).toBe(true);
  });

  it('a pass gives no finding; the looker is given the picture and the checklist', async () => {
    const calls: [Buffer, readonly string[]][] = [];
    const looker: Looker = {
      async look(png, list) {
        calls.push([png, list]);
        return { pass: true, problems: [] };
      },
    };
    const r = await lookAt(PNG, looker, 'smith');
    expect(r).toEqual({ findings: [], checked: ['look'] });
    expect(calls).toEqual([[PNG, LOOK_CHECKLIST]]);
  });

  it('a fail gives one failing finding per problem, with a fix by what it names', async () => {
    const looker: Looker = {
      look: async () => ({ pass: false, problems: ['The hammer floats beside the hand.', 'A yellow strip shows under the helmet brim (marker).', 'The fist covers the face in the attack.'] }),
    };
    const { findings } = await lookAt(PNG, looker, 'smith-a1');
    expect(findings.map((f) => [f.code, f.level, f.at, f.fix.kind, f.fix.redraw])).toEqual([
      ['look', 'fail', 'smith-a1', 'rig', undefined],
      ['look', 'fail', 'smith-a1', 'redraw', 'armour-painted'],
      ['look', 'fail', 'smith-a1', 'motion', undefined],
    ]);
    expect(findings[0]!.text).toContain('The hammer floats');
  });

  it('a pass with remarks gives warnings; a fail with no problem named still fails', () => {
    expect(lookFindings({ pass: true, problems: ['The cape is a little stiff.'] }, 'mage').map((f) => f.level)).toEqual(['warn']);
    expect(lookFindings({ pass: false, problems: [] }, 'mage').map((f) => [f.level, f.fix.kind])).toEqual([['fail', 'engine']]);
  });

  it('an answer that cannot be read, or a looker that throws, is a warning, never a silent pass', async () => {
    expect(lookFindings({ ok: true }, 'x').map((f) => [f.code, f.level])).toEqual([['look', 'warn']]);
    expect(lookFindings({ pass: true, problems: [3] }, 'x').map((f) => f.level)).toEqual(['warn']);
    const r = await lookAt(PNG, { look: async () => Promise.reject(new Error('no credits')) }, 'x');
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({ code: 'look', level: 'warn' });
    expect(r.findings[0]!.text).toContain('no credits');
  });

  it('maps problems to fixes', () => {
    expect(fixFor('The left braid is missing')).toEqual({ kind: 'redraw' });
    expect(fixFor('The gauntlet does not fit the arm')).toEqual({ kind: 'redraw', redraw: 'armour-painted' });
    expect(fixFor('The feet slide on the ground')).toEqual({ kind: 'motion' });
    expect(fixFor('Something odd')).toEqual({ kind: 'engine' });
  });
});
