import { createHash, randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { AssetOpItemResult, AssetOpReport, AssetOpRequest, IsoCutDetail, IsoLayoutDetail } from '@openpixo/contracts';
import { assetRelPath } from '../../paths.js';
import { assetPath, hashFile, OccupiedOutputError, occupied, publishFiles, writeNew } from '../files.js';
import { planIsoCut } from './cut.js';
import { planIsoLayout } from './layout.js';
import { leaveOutOfGodotGame } from '../../../game/godot-leave-out.js';
import { checkedIsoRefDir, ISO_FILES, newIsoRef } from './store.js';

export interface IsoOpContext {
  /** Absolute project root: the scene and painting are read from it, sprites written to it. */
  projectRoot: string;
  /** The project's work folder in the daemon's data root (`isoWorkDir`): layouts and check images. */
  workDir: string;
}

const message = (error: unknown): string => error instanceof Error ? error.message : String(error);

/**
 * The isometric kit ops. Unlike the other asset ops they keep their working files out of the
 * project: `iso-layout` stores its image, ID map and data under a `ref:` handle in `workDir` and
 * writes nothing into the project; `iso-cut` writes only the sprites and `sprites.json` into the
 * project and its check image beside the layout. Neither writes a report file into the project.
 */
export async function runIsoOp(ctx: IsoOpContext, request: AssetOpRequest): Promise<AssetOpReport> {
  const params = request.params ?? {};
  const dryRun = request.dryRun === true;
  const root = ctx.projectRoot;
  // A scene sent inline is input, not a setting: it is not echoed back.
  const shownParams = Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'scene'));
  const report: AssetOpReport = { op: request.op, params: shownParams, tool: `sharp ${sharp.versions.sharp}`, dryRun,
    results: [], originalsPreserved: true, counts: { succeeded: 0, failed: 0, skipped: 0 } };

  if (request.op === 'iso-layout' && params.scene !== undefined) {
    if (request.inputs.length) throw new Error('Give iso layout a scene file or --scene-file, not both');
    if (typeof params.scene !== 'string') throw new Error('scene must be the scene JSON as text');
    const result: AssetOpItemResult = { source: 'scene', sourceSha256: createHash('sha256').update(params.scene).digest('hex'), output: null, status: 'failed' };
    report.results.push(result);
    try { await storeLayout(ctx.workDir, params.scene, dryRun, result); } catch (error) { result.error = message(error); }
    report.counts[result.status]++;
    return report;
  }
  if (!request.inputs.length) throw new Error(request.op === 'iso-layout' ? 'iso layout needs a scene: a project .json file or --scene-file <path|->' : 'iso cut needs the painting');

  const sources: { result: AssetOpItemResult; source: string; file: string }[] = [];
  for (const source of request.inputs) {
    const result: AssetOpItemResult = { source, sourceSha256: null, output: null, status: 'failed' };
    report.results.push(result);
    try {
      const normalized = assetRelPath(source);
      const file = await assetPath(root, normalized);
      if (!(await stat(file)).isFile()) throw new Error('Input must be a regular file');
      result.sourceSha256 = await hashFile(file);
      sources.push({ result, source: normalized, file });
    } catch (error) { result.error = message(error); }
  }
  const out = request.op === 'iso-cut' ? assetRelPath(request.out ?? 'derived/iso-cut') : '';
  for (const { result, source, file } of sources) {
    try {
      if (request.op === 'iso-layout') {
        if (path.posix.extname(source).toLowerCase() !== '.json') throw new Error('iso layout takes a scene .json file');
        await storeLayout(ctx.workDir, await readFile(file, 'utf8'), dryRun, result);
        continue;
      }
      const plan = await planIsoCut(source, file, params, out, ctx.workDir);
      for (const output of plan.outputs) if (await occupied(await assetPath(root, output))) throw new OccupiedOutputError(output);
      result.output = plan.outputs[0]!;
      result.extraOutputs = plan.outputs.slice(1);
      result.parentHashes = [result.sourceSha256!];
      const detail = plan.detail as unknown as IsoCutDetail;
      if (!dryRun) {
        const hashes = await publishFiles(root, plan.outputs, plan.produce);
        result.outputHashes = hashes;
        result.outputSha256 = hashes[plan.outputs[0]!]!;
        const check = path.join(await checkedIsoRefDir(ctx.workDir, params.layout), `check-${randomBytes(4).toString('hex')}.png`);
        await writeNew(check, plan.check);
        detail.check = check;
        // The game shows the pieces. The painting stays for the next cut.
        await leaveOutOfGodotGame(root, file);
      }
      result.detail = detail as unknown as Record<string, unknown>;
      result.status = 'succeeded';
    } catch (error) {
      result.status = error instanceof OccupiedOutputError ? 'skipped' : 'failed';
      result.error = message(error);
      result.output = null;
      delete result.extraOutputs;
    }
  }
  for (const { result, source } of sources) {
    try {
      result.sourceSha256After = await hashFile(await assetPath(root, source));
      if (result.sourceSha256After !== result.sourceSha256) throw new Error('Original hash changed during processing');
    } catch (error) { report.originalsPreserved = false; result.status = 'failed'; result.error = `Preservation check failed: ${message(error)}`; }
  }
  for (const result of report.results) report.counts[result.status]++;
  return report;
}

/** Lays out one scene and, unless dry, stores it under a new handle. Nothing goes into the project. */
async function storeLayout(workDir: string, text: string, dryRun: boolean, result: AssetOpItemResult): Promise<void> {
  const plan = await planIsoLayout(text);
  const detail: IsoLayoutDetail = { ref: null, image: null, B: plan.meta.B, canvas: plan.meta.canvas, pieces: plan.pieces };
  if (!dryRun) {
    const { ref } = newIsoRef();
    const dir = await checkedIsoRefDir(workDir, ref, true);
    await writeNew(path.join(dir, ISO_FILES.data), `${JSON.stringify(plan.meta)}\n`);
    await writeNew(path.join(dir, ISO_FILES.map), plan.map);
    await writeNew(path.join(dir, ISO_FILES.image), plan.image);
    detail.ref = ref;
    detail.image = path.join(dir, ISO_FILES.image);
  }
  result.detail = detail as unknown as Record<string, unknown>;
  result.status = 'succeeded';
}
