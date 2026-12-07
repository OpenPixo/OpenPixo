/**
 * The whole check on a built character: picture and motion checks together, one report, an overview per variant, the
 * final look asked once per variant. Skipped unless PIXO_RIG_PROTOTYPE_DIR points at the bone-rig prototype.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

import { buildCharacter, prototypeSource } from '../../../src/character/rig/character.js';
import { checkCharacter, describeFinding, type CheckReport, type Looker } from '../../../src/character/rig/check/index.js';

const DIR = process.env.PIXO_RIG_PROTOTYPE_DIR;

describe.skipIf(!DIR)('checkCharacter on the smith (PIXO_RIG_PROTOTYPE_DIR)', () => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'rig-check-'));
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('passes the approved smith, writes the report and one overview per variant, and asks the looker once per variant', async () => {
    const built = await buildCharacter(prototypeSource(DIR!, 'smith'), undefined, { facts: true });
    const asked: number[] = [];
    const looker: Looker = {
      look: async (png) => {
        asked.push(png.length);
        return { pass: true, problems: [] };
      },
    };
    const { report, overviews } = await checkCharacter(built, { outDir: out, looker });
    expect(report.findings.filter((f) => f.level === 'fail').map(describeFinding)).toEqual([]);
    expect(report.ok).toBe(true);
    // picture and motion checks both ran, and the look
    for (const code of ['part-missing', 'marker-left', 'fist-cover', 'face-covered', 'knee-wrong-side', 'look']) expect(report.checked).toContain(code);
    const ids = built.variants.map((v) => v.id);
    expect(Object.keys(overviews).sort()).toEqual([...ids].sort());
    expect(asked).toHaveLength(ids.length);
    const written = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8')) as CheckReport;
    expect(written.format).toBe('openpixo-rig-check/1');
    expect(written.character).toBe('smith');
    for (const id of ids) expect(existsSync(path.join(out, written.overviews![id]!))).toBe(true);
  }, 600_000);
});
