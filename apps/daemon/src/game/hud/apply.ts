import { randomUUID } from 'node:crypto';
import { rm, rmdir } from 'node:fs/promises';
import type { GameHudApplyRequest, GameHudApplyResponse, GameHudFileChange, GameHudUndoable, GameHudUndoRequest, GameHudUndoResponse } from '@openpixo/contracts';
import { gamePath, installGameSdkFile, writeWhole } from '../sdk-file.js';
import { lineDiff } from './diff.js';
import { HUD_NEEDS, hudExample, hudSteps } from './guide.js';
import { GameHudError, codeState, hudManifest, hudPlaces, hudPreset, lookAt, styleFaults, styleState, styleText, textHash, usedParts, type HudFile, type HudGame } from './kit.js';
import type { HudReceipt, HudReceipts } from './receipts.js';

const putBack = (file: HudFile, before: Buffer | null) => before ? writeWhole(file.path, before) : rm(file.path, { force: true });
/** Folders that were made for a file, the innermost first. One that holds anything by now stays. */
async function takeAway(projectDir: string, folders: readonly string[]): Promise<void> {
  for (const folder of [...new Set(folders)].sort((a, b) => b.length - a.length)) await gamePath(projectDir, folder).then(rmdir).catch(() => {});
}

/** Puts a preset into the game as files that can be edited. Nothing is written before every place was looked at, and all of it is taken back when one file fails. */
export async function applyHud(game: HudGame, receipts: HudReceipts, projectId: string, { preset: id, dryRun = false, replaceStyle = false }: GameHudApplyRequest): Promise<GameHudApplyResponse> {
  const { projectDir, profile } = game, manifest = await hudManifest(game.sdkDir), preset = hudPreset(manifest, profile, id), { part } = preset, places = await hudPlaces(game, part);
  const code = await lookAt(projectDir, places.code.file), style = await lookAt(projectDir, places.style), { last, written } = receipts.read(projectId);
  const wanted = styleText(preset, manifest.version, style.text), before = styleState(style.text, part, manifest, written);
  const plan: (HudFile & { role: GameHudFileChange['role']; after: string; change: GameHudFileChange['change'] })[] = [
    { ...code, role: 'code', after: places.code.text, change: ({ missing: 'added', current: 'unchanged', outdated: 'updated', edited: 'kept' } as const)[codeState(code.text, places.code.text)] },
    { ...style, role: 'style', after: wanted, change: before === 'missing' ? 'added' : style.text === wanted ? 'unchanged' : before === 'edited' && !replaceStyle ? 'kept' : 'updated' },
  ];
  let undo = await undoable(projectDir, last);

  if (!dryRun) {
    const done: typeof plan = [];
    try {
      for (const one of plan.filter(({ change }) => change === 'added' || change === 'updated')) {
        // Somebody may have changed the code since it was looked at.
        if (one.role === 'code' && await installGameSdkFile(projectDir, places.code) === 'changed') { one.change = 'kept'; continue; }
        done.push(one);
        if (one.role === 'style') await writeWhole(one.path, one.after);
      }
      if (done.length) {
        const receipt: HudReceipt = { id: randomUUID(), preset: id, atMs: Date.now(), files: done.map(({ file, after, bytes, folders }) => ({ file, hash: textHash(after), before: bytes?.toString('base64') ?? null, folders })) };
        receipts.keep(projectId, receipt);
        undo = await undoable(projectDir, receipt);
      }
    } catch (error) {
      for (const one of done.reverse()) await putBack(one, one.bytes).catch(() => {});
      await takeAway(projectDir, plan.flatMap(one => one.folders));
      throw error;
    }
  }

  const kept = (role: GameHudFileChange['role']) => plan.some(one => one.role === role && one.change === 'kept'), used = (await usedParts(game)).has(part);
  const place = { part, godot: profile.engine === 'godot', style: style.file, code: code.file };
  return {
    preset: id, part, version: manifest.version, dryRun, needs: HUD_NEEDS[part], used, undo,
    files: plan.map(({ file, role, change, text, after }) => ({ file, role, change, diff: change === 'added' || change === 'updated' ? lineDiff(text, after) : '' })),
    steps: hudSteps(place, { used, kept: { style: kept('style'), code: kept('code') }, faults: kept('style') ? styleFaults(style.text, part) : [] }), example: hudExample(place),
  };
}

/** What of the last `apply` can still be taken back: the files that nobody changed since. */
export async function undoable(projectDir: string, last: HudReceipt | null): Promise<GameHudUndoable | null> {
  if (!last) return null;
  const files = (await Promise.all(last.files.map(async ({ file, hash }) => { const now = await lookAt(projectDir, file).catch(() => null); return now?.text != null && textHash(now.text) === hash ? [file] : []; }))).flat();
  return files.length ? { id: last.id, preset: last.preset, atMs: last.atMs, files } : null;
}

export async function undoHud(projectDir: string, receipts: HudReceipts, projectId: string, { id }: GameHudUndoRequest = {}): Promise<GameHudUndoResponse> {
  const { last } = receipts.read(projectId);
  if (!last) throw new GameHudError(409, 'There is nothing to take back.');
  if (id !== undefined && id !== last.id) throw new GameHudError(409, `Something else was put into the game since: ${last.preset}. Look again before taking it back.`);
  const looked = await Promise.all(last.files.map(async one => ({ ...one, now: await lookAt(projectDir, one.file), before: one.before === null ? null : Buffer.from(one.before, 'base64') }))), files: GameHudUndoResponse['files'] = [];
  for (const { file, hash, now, before } of looked) {
    // Also when somebody put it back already, or an earlier try did and then failed.
    const back = before ? now.bytes?.equals(before) : !now.bytes, ours = now.text !== null && textHash(now.text) === hash;
    if (!back && ours) await putBack(now, before);
    files.push({ file, change: !back && !ours ? 'kept' : before ? 'restored' : 'removed' });
  }
  await takeAway(projectDir, last.files.flatMap(one => one.folders));
  receipts.forget(projectId);
  return { preset: last.preset, files };
}
