/**
 * The final look (plan section 8, last row): a vision model looks at the character's overview picture with a fixed
 * checklist and answers pass or not, with the problems it saw. Its answer becomes findings (`code: 'look'`).
 *
 * The model plugs in as a `Looker` (the hosted look, about 0.025 credits a look, is wired later); this module calls
 * nothing itself.
 */
import type { FixKind, Finding } from './report.js';

/** What the looker is asked, in this order. Fixed: the model does not choose what to look for. */
export const LOOK_CHECKLIST: readonly string[] = [
  'Every body part is there: head, hair (and any braids or back hair the character has), torso, both arms, both legs.',
  'The weapon is held in the fist: the fist or gauntlet closes round the handle, the handle runs straight through it.',
  'The weapon does not run through the body, the neck or the head, and does not stick into the ground.',
  'The face is not covered by the fist, the weapon or the armour (a helmet leaves the face open).',
  'Nothing floats: no part, piece of armour or weapon is detached from the body or from the hand.',
  'The armour fits the body: no gaps, no armour hanging off a limb, no doubled limbs.',
  'No flat marker colours are left: no magenta, cyan or bright yellow patches or strips (under a helmet brim, at an edge).',
  'Arms, legs and the wrist bend naturally: nothing bent backwards, twisted inside out or stretched.',
  'The feet stand on the ground in standing and running frames.',
  'Every frame shows the same character in the same art style.',
];

export interface LookAnswer {
  pass: boolean;
  /** Each problem seen, one plain sentence. */
  problems: string[];
}

/** Whatever looks: the hosted vision model, or a fake in tests. */
export interface Looker {
  look(png: Buffer, checklist: readonly string[]): Promise<LookAnswer>;
}

/** Which kind of fix a problem the looker named most likely needs, and the picture to draw again. */
export function fixFor(problem: string): { kind: FixKind; redraw?: string } {
  const t = problem.toLowerCase();
  if (/\b(magenta|cyan|marker|yellow (strip|patch|band))\b/.test(t)) return { kind: 'redraw', redraw: 'armour-painted' };
  if (/\b(armou?r|helmet|gauntlet)\b/.test(t)) return { kind: 'redraw', redraw: 'armour-painted' };
  if (/\b(missing|not there|absent)\b/.test(t)) return { kind: 'redraw' };
  if (/\b(float|detach|gaps?\b|separat)/.test(t)) return { kind: 'rig' };
  if (/\b(weapon|fist|handle|grip|hand|face|wrist|bend|bent|feet|foot|ground|slid)/.test(t)) return { kind: 'motion' };
  if (/\b(style)\b/.test(t)) return { kind: 'redraw' };
  return { kind: 'engine' };
}

/**
 * The looker's answer as findings about `at` (a variant id or a motion name). A pass with problems listed gives
 * warnings; a fail gives one failing finding per problem (or one, when it named none).
 */
export function lookFindings(answer: unknown, at: string): Finding[] {
  const a = answer as Partial<LookAnswer> | null;
  if (!a || typeof a.pass !== 'boolean' || !Array.isArray(a.problems) || a.problems.some((p) => typeof p !== 'string')) {
    return [
      {
        code: 'look',
        level: 'warn',
        at,
        text: 'The final look gave no answer that could be read (expected pass and a list of problems); nothing was judged.',
        fix: { kind: 'engine', text: 'Look again; report the tool fault if it repeats.' },
      },
    ];
  }
  const problems = a.problems.map((p) => p.trim()).filter(Boolean);
  const level = a.pass ? 'warn' : 'fail';
  if (!a.pass && !problems.length) {
    return [{ code: 'look', level: 'fail', at, text: 'The final look did not pass the overview and named no problem.', fix: { kind: 'engine', text: 'Look again and ask for the problems; report it if it repeats.' } }];
  }
  return problems.map((p): Finding => {
    const fix = fixFor(p);
    return {
      code: 'look',
      level,
      at,
      text: `Final look: ${p}`,
      fix: { kind: fix.kind, ...(fix.redraw ? { redraw: fix.redraw } : {}), text: `Change what the look names: ${p}` },
    };
  });
}

/** Ask the looker about one overview picture; a looker that throws gives a warning, never a silent pass. */
export async function lookAt(png: Buffer, looker: Looker, at: string, checklist: readonly string[] = LOOK_CHECKLIST): Promise<{ findings: Finding[]; checked: string[] }> {
  try {
    return { findings: lookFindings(await looker.look(png, checklist), at), checked: ['look'] };
  } catch (e) {
    return {
      findings: [
        {
          code: 'look',
          level: 'warn',
          at,
          text: `The final look could not be made: ${e instanceof Error ? e.message : String(e)}. Nothing was judged.`,
          fix: { kind: 'engine', text: 'Look again later.' },
        },
      ],
      checked: ['look'],
    };
  }
}
