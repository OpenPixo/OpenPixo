import { stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { GameShippingNote } from '@openpixo/contracts';
import { leftOutOfGodot, type GameText } from './files.js';

/** Less than this nobody notices in a download. */
const LEAST_BYTES = 2_000_000;
const NAMED_PICTURE = /[^"'`()\s]+\.(?:png|webp|jpe?g)\b/gi;

const pixels = async (file: string) => {
  const { width = 0, height = 0 } = await sharp(file).metadata().catch(() => ({ width: 0, height: 0 }));
  return width * height;
};

/**
 * Sheets that ship beside the pieces cut from them. The cut names its pieces after the sheet
 * (`run.png` gives `run-1.png`, `run-2.png`, …), and a sheet is far larger than one piece. A picture
 * the game names itself is shown, whatever lies beside it.
 */
export async function uncutSheetNote(root: string, pictures: readonly string[], texts: readonly GameText[]): Promise<Extract<GameShippingNote, { kind: 'uncut-sheets' }> | null> {
  const pieces = new Map<string, string[]>();
  for (const file of pictures) {
    const stem = /^(.+)[-_]\d+\.\w+$/.exec(file)?.[1];
    if (stem) pieces.set(stem, [...pieces.get(stem) ?? [], file]);
  }
  const sheets = new Map<string, string>();
  for (const file of pictures) {
    const stem = file.replace(/\.\w+$/, '');
    if ((pieces.get(stem)?.length ?? 0) > 1) sheets.set(file, stem);
  }
  const byName = new Map<string, string[]>();
  for (const file of sheets.keys()) {
    const name = path.posix.basename(file).toLowerCase();
    byName.set(name, [...byName.get(name) ?? [], file]);
  }
  for (const { text } of texts) {
    for (const [named] of text.matchAll(NAMED_PICTURE)) {
      const wanted = named.replace(/^(?:res:\/\/|(?:\.{0,2}\/)+)/, '').toLowerCase();
      for (const file of byName.get(path.posix.basename(wanted)) ?? []) if (`/${file.toLowerCase()}`.endsWith(`/${wanted}`)) sheets.delete(file);
    }
  }
  let bytes = 0, count = 0, example: { file: string; pieces: number } | undefined;
  for (const [file, stem] of sheets) {
    const cut = pieces.get(stem)!;
    if (await leftOutOfGodot(path.join(root, file))) continue;
    if (await pixels(path.join(root, file)) < 2 * await pixels(path.join(root, cut[0]!))) continue;
    count += 1;
    bytes += (await stat(path.join(root, file)).catch(() => null))?.size ?? 0;
    example ??= { file, pieces: cut.length };
  }
  return example && bytes >= LEAST_BYTES ? { kind: 'uncut-sheets', count, megabytes: Math.round(bytes / 1e6), example: example.file, pieces: example.pieces } : null;
}
