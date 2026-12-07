/**
 * What the automatic checks of a rigged character found, in one shape for pictures and motions.
 *
 * A finding says where the problem is (picture, part, motion, frame), how bad it is against the check's limit, and
 * what to do about it: change a parameter, rewrite a motion, change the rig data, or draw a picture again. The texts
 * are plain English: they go back to the model that made the thing, so they say what to change.
 */
import type { Box, Point } from '../types.js';

/** `fail`: not usable, change or draw it again. `warn`: worth a look, usable as it is. */
export type CheckLevel = 'fail' | 'warn';

/**
 * What fixes it:
 * - `param`: a layer-1 parameter (speed, wind-up, hang angle...).
 * - `motion`: the motion's keys (layer 2).
 * - `rig`: the character's rig data (layer 3: draw order, springs, extra bones).
 * - `redraw`: a picture has to be drawn again (`redraw` names it); paid when hosted.
 * - `engine`: nothing the character's maker can change; a fault of the tool to report.
 */
export type FixKind = 'param' | 'motion' | 'rig' | 'redraw' | 'engine';

export interface Finding {
  /** Which check, stable: for counting, tests and the user interface (`fist-on-face`, `part-missing`). */
  code: string;
  level: CheckLevel;
  /** What it is about: a picture stem (`headthighs`), a variant id (`smith-a2`) or a motion name (`attack`). */
  at: string;
  /** The part, slot or bone (`braidN`, `fistN`, `weapon`, `legN2`). */
  part?: string;
  /** Motion checks: the motion, the worst frame's motion time (seconds) and its index at `CHECK_FPS`. */
  motion?: string;
  time?: number;
  frame?: number;
  /** Motion checks: from when to when it happens, motion seconds. */
  span?: [number, number];
  /** Where to mark it on the overview: drawing pixels of the character (or of the picture, for picture checks). */
  point?: Point;
  box?: Box;
  /** The measured value and the check's limit, in the check's own unit (said in `text`). */
  measured?: number;
  limit?: number;
  /** What is wrong, in plain words. */
  text: string;
  fix: {
    kind: FixKind;
    /** What to change, in plain words. */
    text: string;
    /** `redraw`: the picture stem to draw again (`headthighs`, `grip`, `armour-painted`, `weapons-alone`). */
    redraw?: string;
  };
}

/** Motion checks look at every frame at this rate. */
export const CHECK_FPS = 60;

export const REPORT_FORMAT = 'openpixo-rig-check/1';

/** `check/report.json` of a character. */
export interface CheckReport {
  format: typeof REPORT_FORMAT;
  /** Character slug, and the variant checked (`smith-a2`) when not the base one. */
  character: string;
  variant?: string;
  /** No `fail` finding. */
  ok: boolean;
  findings: Finding[];
  /** Codes of the checks that ran (a check that found nothing is listed here and not in `findings`). */
  checked: string[];
  /** Overview pictures with the findings marked, by variant id, file names relative to the report. */
  overviews?: Record<string, string>;
}

export const failed = (list: readonly Finding[]): boolean => list.some((f) => f.level === 'fail');

export function makeReport(character: string, findings: Finding[], checked: Iterable<string>, variant?: string): CheckReport {
  return {
    format: REPORT_FORMAT,
    character,
    ...(variant !== undefined ? { variant } : {}),
    ok: !failed(findings),
    findings,
    checked: [...new Set(checked)].sort(),
  };
}

/** One line per finding, for logs and for the model that has to fix it. */
export function describeFinding(f: Finding): string {
  const where = [f.at, f.part, f.motion && f.motion !== f.at ? f.motion : undefined, f.time !== undefined ? `${f.time.toFixed(2)} s` : undefined]
    .filter(Boolean)
    .join(', ');
  return `[${f.level}] ${f.code} (${where}): ${f.text} Fix (${f.fix.kind}${f.fix.redraw ? `: redraw ${f.fix.redraw}` : ''}): ${f.fix.text}`;
}
