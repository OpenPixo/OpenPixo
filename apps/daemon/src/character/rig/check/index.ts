/**
 * Check a built character: the picture checks on what the build read and made, the motion checks on every variant,
 * an overview picture per variant with the findings marked, and optionally the final look. Writes
 * `check/report.json` and the overviews when given a folder.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { BuildCharacterResult } from '../character.js';
import { createCharacter } from '../pose/index.js';
import { decodeTexture } from '../render.js';
import { lookAt, type Looker } from './look.js';
import { checkMotions } from './motion.js';
import { renderMotionOverview } from './overview.js';
import { checkPictures } from './pictures.js';
import { makeReport, type CheckReport, type Finding } from './report.js';

export { describeFinding, failed, makeReport, type CheckReport, type Finding } from './report.js';
export { maxPaints, redrawUntilClean, type PictureService, type PicturePlan, type RedrawResult } from './redraw.js';
export { LOOK_CHECKLIST, type Looker } from './look.js';

export interface CheckCharacterOptions {
  /** Character slug written into the report (default: the base variant's id). */
  character?: string;
  /** Only these variants (ids); default every one. */
  variants?: string[];
  /** Only these motions; default every standard motion. */
  motions?: string[];
  /** Write `report.json` and `overview-<variant>.png` here. */
  outDir?: string;
  /**
   * The final look at each variant's overview. Costs when hosted (about 0.025 credits a look): the caller decides,
   * and leaves it out to skip the look.
   */
  looker?: Looker;
}

export interface CheckCharacterResult {
  report: CheckReport;
  /** Overview PNGs by variant id. */
  overviews: Record<string, Buffer>;
}

/**
 * Run every check on a build. Picture checks need the build's facts (`buildCharacter(src, out, { facts: true })`);
 * without them only the motion checks run.
 */
export async function checkCharacter(built: BuildCharacterResult, o: CheckCharacterOptions = {}): Promise<CheckCharacterResult> {
  const findings: Finding[] = [];
  const checked: string[] = [];
  if (built.facts) {
    const p = checkPictures(built.facts, { own: built.own, ownUsable: built.ownUsable });
    findings.push(...p.findings);
    checked.push(...p.checked);
  }
  const overviews: Record<string, Buffer> = {};
  const variants = built.variants.filter((v) => !o.variants || o.variants.includes(v.id));
  for (const v of variants) {
    const data = createCharacter(v.rig);
    const atlas = await decodeTexture(v.atlasPng);
    const m = checkMotions(data, v.rig, { at: v.id, atlas, ...(o.motions ? { motions: o.motions } : {}) });
    findings.push(...m.findings);
    checked.push(...m.checked);
    const png = await renderMotionOverview(data, atlas, m.findings, o.motions ? { motions: o.motions } : {});
    overviews[v.id] = png;
    if (o.looker) {
      const l = await lookAt(png, o.looker, v.id);
      findings.push(...l.findings);
      checked.push(...l.checked);
    }
  }
  const character = o.character ?? built.variants.find((v) => v.kind === 'base')?.id ?? built.variants[0]?.id ?? 'character';
  const report = makeReport(character, findings, checked);
  if (o.outDir) {
    await mkdir(o.outDir, { recursive: true });
    report.overviews = {};
    for (const [id, png] of Object.entries(overviews)) {
      const file = `overview-${id}.png`;
      await writeFile(path.join(o.outDir, file), png);
      report.overviews[id] = file;
    }
    await writeFile(path.join(o.outDir, 'report.json'), JSON.stringify(report, null, 1));
  }
  return { report, overviews };
}
