/**
 * The overview picture of the motion checks: a contact sheet of the checked motions with each finding's frame framed
 * in red and its point marked. Needs the bone-rig prototype (PIXO_RIG_PROTOTYPE_DIR) and a built character in the
 * worktree's `.tmp/rig-build`; writes the sample to `.tmp/rig-check/` to look at.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { checkMotions } from '../../../src/character/rig/check/motion.js';
import { renderMotionOverview } from '../../../src/character/rig/check/overview.js';
import { createCharacter, SLASH } from '../../../src/character/rig/pose/index.js';
import { decodeTexture } from '../../../src/character/rig/render.js';
import type { RigData } from '../../../src/character/rig/types.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;
const WORKTREE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const SMITH = path.join(WORKTREE, '.tmp', 'rig-build', 'smith', 'smith');
const OUT = path.join(WORKTREE, '.tmp', 'rig-check');

/** Pixels of the overview's marking red. */
async function redPixels(png: Buffer): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let i = 0; i < info.width * info.height * 4; i += 4) if (Math.abs(data[i]! - 224) < 6 && Math.abs(data[i + 1]! - 24) < 6 && Math.abs(data[i + 2]! - 45) < 6) n++;
  return n;
}

describe.skipIf(!DIR || !existsSync(path.join(SMITH, 'rig-data.json')))('the motion check overview (PIXO_RIG_PROTOTYPE_DIR)', () => {
  it('draws every motion and frames the finding in red, its point marked', async () => {
    const rig = JSON.parse(readFileSync(path.join(SMITH, 'rig-data.json'), 'utf8')) as RigData;
    const atlas = await decodeTexture(readFileSync(path.join(SMITH, 'atlas.png')));
    // one bad thing: the weapon turned back at the impact key
    const data = createCharacter(rig);
    for (const k of data.animations.attack!.weaponTrack!.keys) if (Math.abs(k.t - SLASH.impact) < 1e-9) k.w += 150;
    const res = checkMotions(data, rig, { at: 'smith', atlas });
    expect(res.findings.map((f) => f.code)).toEqual(['hit-not-forward']);
    const t0 = performance.now();
    const png = await renderMotionOverview(data, atlas, res.findings);
    const ms = performance.now() - t0;
    const plain = await renderMotionOverview(data, atlas, []);
    mkdirSync(OUT, { recursive: true });
    writeFileSync(path.join(OUT, 'overview-smith.png'), png);
    const meta = await sharp(png).metadata();
    // a row per motion (six), cells of the default size
    expect(meta.height).toBe(6 * 190);
    expect(meta.width! % 150).toBe(0);
    expect(await redPixels(png)).toBeGreaterThan((await redPixels(plain)) + 400);
    console.log(`[overview] ${meta.width}x${meta.height} in ${ms.toFixed(0)} ms, written to ${path.join(OUT, 'overview-smith.png')}`);
  }, 120_000);
});
