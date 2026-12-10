/**
 * The automatic redraw loop (plan section 8): draw a picture, check it, and when a check fails draw it again with the
 * failed checks' notes added to the prompt; at most `MAX_REDRAWS` redraws per picture. Past that the loop stops and
 * says which picture failed and why; it never hands back a half-made set.
 *
 * Every hosted paint costs credits, redraws included, so the caller can count the most paints a plan can cause
 * (`maxPaints`) before starting, quote it, and count the paints actually made afterwards (`RedrawResult.paints`).
 *
 * The painters (the user's own image tool, the hosted image model) plug in as a `PictureService`; this module calls
 * nothing itself.
 */
import { describeFinding, type Finding } from './report.js';

/** Redraws allowed per picture after its first drawing. */
export const MAX_REDRAWS = 2;

/** A picture given to the painter to work from (the design, an earlier part picture, a sheet as sent). */
export interface ReferencePicture {
  /** Its stem (`ref`, `headthighs`) or a short name. */
  name: string;
  png: Buffer;
}

export interface PaintRequest {
  /** The picture to draw (`ref`, `headthighs`, `grip`, `armour-painted`, `weapons-alone`). */
  stem: string;
  /** The full prompt: the picture's own prompt, plus the notes of the failed checks when it is drawn again. */
  prompt: string;
  references: ReferencePicture[];
  /** The failed checks of the attempt before, one plain line each (empty on the first drawing). */
  notes: string[];
  /** 0 for the first drawing, then 1, 2 for the redraws. */
  attempt: number;
}

/** Whatever paints: the user's own image tool or the hosted image model. Returns the picture as PNG. */
export interface PictureService {
  paint(request: PaintRequest): Promise<Buffer>;
}

/** One picture to draw. */
export interface PicturePlan {
  stem: string;
  prompt: string;
  references?: ReferencePicture[];
  /** Pictures drawn earlier in the same run to send along as references (the design for the part pictures). */
  referencesFrom?: string[];
}

/** Checks one drawn picture; returns the findings about it (others are ignored). */
export type PictureChecker = (stem: string, png: Buffer, drawn: Readonly<Record<string, Buffer>>) => Promise<Finding[]> | Finding[];

export interface PaintAttempt {
  stem: string;
  attempt: number;
  /** The notes sent with this attempt. */
  notes: string[];
  /** What the checks found on what came back (none when the painter or the checker failed). */
  findings: Finding[];
  /** Whether the picture passed (no `fail` finding about it). */
  ok: boolean;
  /** The painter's or the checker's error, when one failed. */
  error?: string;
}

export interface RedrawResult {
  /** Every picture drawn and passed. */
  ok: boolean;
  /** The pictures, only when every one passed: never a half-made set. */
  pictures: Record<string, Buffer>;
  attempts: PaintAttempt[];
  /** Paints asked of the service (each costs when hosted), failed ones included. */
  paints: number;
  /** Why the loop stopped, when it did. */
  stopped?: { stem: string; reason: string; findings: Finding[] };
}

export interface RedrawOptions {
  /** Redraws per picture (default `MAX_REDRAWS`; never more). */
  maxRedraws?: number;
  /** Told about every attempt as it is made (progress, spending). */
  onAttempt?: (a: PaintAttempt) => void;
}

/** The most paints a plan can cause: each picture once plus its redraws. Quote this before a hosted run. */
export function maxPaints(plan: readonly PicturePlan[] | number, maxRedraws = MAX_REDRAWS): number {
  const n = typeof plan === 'number' ? plan : plan.length;
  return n * (1 + Math.min(Math.max(0, maxRedraws), MAX_REDRAWS));
}

/** The findings that make a picture draw again: a `fail` about this picture. */
export function blocking(stem: string, findings: readonly Finding[]): Finding[] {
  return findings.filter((f) => f.level === 'fail' && (f.at === stem || f.fix.redraw === stem));
}

/** The prompt for a redraw: the picture's prompt and what to fix. */
export function promptWithNotes(prompt: string, notes: readonly string[]): string {
  if (!notes.length) return prompt;
  return `${prompt}\n\nThe last drawing of this picture failed these checks. Draw it again and fix them:\n${notes.map((n) => `- ${n}`).join('\n')}`;
}

/** What one failed check says to the painter: what is wrong and what to change. */
export function noteOf(f: Finding): string {
  const where = f.box ? ` (around x ${f.box[0]}-${f.box[0] + f.box[2]}, y ${f.box[1]}-${f.box[1] + f.box[3]})` : f.point ? ` (around ${f.point[0]}, ${f.point[1]})` : '';
  return `${f.text}${where} ${f.fix.text}`.trim();
}

/**
 * Draw every picture of the plan in order, each checked as it comes back and drawn again on a failed check, at most
 * `maxRedraws` times. Stops at the first picture still failing after that, or at the first painter error, and then
 * returns no pictures. A checker that throws also stops the loop, never the call, so `paints` always reaches the
 * caller to count against.
 */
export async function redrawUntilClean(plan: readonly PicturePlan[], service: PictureService, check: PictureChecker, o: RedrawOptions = {}): Promise<RedrawResult> {
  const maxRedraws = Math.min(Math.max(0, o.maxRedraws ?? MAX_REDRAWS), MAX_REDRAWS);
  const drawn: Record<string, Buffer> = {};
  const attempts: PaintAttempt[] = [];
  let paints = 0;
  const stop = (stem: string, reason: string, findings: Finding[]): RedrawResult => ({ ok: false, pictures: {}, attempts, paints, stopped: { stem, reason, findings } });
  for (const p of plan) {
    const references = [...(p.references ?? [])];
    for (const name of p.referencesFrom ?? []) {
      const png = drawn[name];
      if (!png) return stop(p.stem, `the reference picture "${name}" was not drawn before "${p.stem}"`, []);
      references.push({ name, png });
    }
    let notes: string[] = [];
    let last: Finding[] = [];
    let passed = false;
    for (let attempt = 0; attempt <= maxRedraws; attempt++) {
      paints++;
      let png: Buffer;
      try {
        png = await service.paint({ stem: p.stem, prompt: promptWithNotes(p.prompt, notes), references, notes, attempt });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        const a: PaintAttempt = { stem: p.stem, attempt, notes, findings: [], ok: false, error };
        attempts.push(a);
        o.onAttempt?.(a);
        return stop(p.stem, `the painter failed on "${p.stem}" (attempt ${attempt + 1}): ${error}`, []);
      }
      let findings: Finding[];
      try {
        findings = await check(p.stem, png, drawn);
      } catch (e) {
        // the paint is made and counted; stop with the count rather than lose it in a thrown error
        const error = e instanceof Error ? e.message : String(e);
        const a: PaintAttempt = { stem: p.stem, attempt, notes, findings: [], ok: false, error };
        attempts.push(a);
        o.onAttempt?.(a);
        return stop(p.stem, `the check failed on "${p.stem}" (attempt ${attempt + 1}): ${error}`, []);
      }
      const bad = blocking(p.stem, findings);
      const a: PaintAttempt = { stem: p.stem, attempt, notes, findings, ok: bad.length === 0 };
      attempts.push(a);
      o.onAttempt?.(a);
      if (!bad.length) {
        drawn[p.stem] = png;
        passed = true;
        break;
      }
      last = bad;
      notes = bad.map(noteOf);
    }
    if (!passed) {
      return stop(
        p.stem,
        `"${p.stem}" still fails after ${maxRedraws} redraw${maxRedraws === 1 ? '' : 's'}: ${last.map(describeFinding).join(' ')}`,
        last,
      );
    }
  }
  return { ok: true, pictures: drawn, attempts, paints };
}
