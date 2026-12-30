import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ASSET_REPAINT_DIR, type AssetRepaintResult } from '@openpixo/contracts';
import { allPainted, EditFolder, exists, StillPainting, type EditOptions } from '../../game/picture/edits.js';
import { readRgb, writeRgb } from '../../game/picture/images.js';
import { cellOf, decode, encode, hashOf } from './files.js';
import { compareSheets } from './proof.js';
import { compared, planRepaint, takeOver, type KnownColours, type RepaintPicture } from './repaint.js';
import { repaintPrompt, type RepaintWish } from './requests.js';

/** What the last runs wrote, by project path: what each file was, what it became and what was asked for. */
type Done = Record<string, { before: string; after: string; as: string; redraw: boolean }>;
export interface RepaintJob {
  projectDir: string; /** Folder under `ASSET_REPAINT_DIR`. */ name: string; /** Project-relative. */ files: string[]; wish: RepaintWish;
  /** More sheets than this need a word from the caller, since each is paid. */ most: number;
  /** Godot would import and ship what lies here. */ godot: boolean;
}

/** The folder's name for a part, such as "the cape" or "披风". What follows a comma only says more about the same part. */
export const repaintName = (part: string): string => part.split(/[,，、;；:：.。(（]/u)[0]!.toLowerCase().replace(/^(?:the|her|his|its|their|a|an) /u, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 40).replace(/-+$/u, '') || 'part';

/**
 * Changes one part in all the pictures and writes them back under their own names. They are kept as they were in
 * `before/`, and a second wish for the same part starts from those, so that "no, blue" never paints over red.
 */
export async function runRepaint({ projectDir, name, files, wish, most, godot }: RepaintJob, options: EditOptions & { list?: boolean }): Promise<AssetRepaintResult> {
  const folder = `${ASSET_REPAINT_DIR}/${name}`, edits = new EditFolder(projectDir, folder, options), own = (file: string) => path.join(projectDir, ...file.split('/')), kept = (file: string) => edits.file(path.join('before', ...file.split('/')));
  const done = JSON.parse(await readFile(edits.file('done.json'), 'utf8').catch(() => '{}')) as Done, starts = new Map<string, Buffer>(), pictures: RepaintPicture[] = [];
  for (const file of files) {
    const now = await readFile(own(file)), was = done[file]?.after === hashOf(now) ? await readFile(kept(file)).catch(() => null) : null, start = was && hashOf(was) === done[file]!.before ? was : now;
    starts.set(file, start);
    pictures.push({ name: file, image: await decode(start, file), cell: await cellOf(own(file)) });
  }
  const plan = planRepaint(pictures, wish), total = plan.sheets.length, figures = new Set(plan.figures.map(one => one.drawing)).size;
  if (!total) throw new Error('There is nothing to see in these pictures');
  // Made from the same pictures with the same words, an edit is the same one and is not paid again.
  const sheets = plan.sheets.map(({ image, placed }) => {
    const prompt = repaintPrompt(wish, placed.length), key = hashOf(prompt + hashOf(Uint8Array.from(image.data, v => Math.max(0, Math.min(255, Math.round(v))))));
    return { image, prompt, key, input: `tries/${key}-in.png`, output: `tries/${key}.png` };
  });
  const there = async () => (await Promise.all(sheets.map(sheet => exists(edits.file(sheet.output))))).filter(Boolean).length;
  const result = { name, figures, sheets: { done: await there(), total } };
  if (options.list) return { ...result, status: 'listed' };
  if (total > most) throw new Error(`This takes ${total} picture edits, and each one is paid. Name fewer pictures, or pass --most ${total} when all of them are wanted.`);

  await edits.open();
  if (godot) await writeFile(path.join(projectDir, ...ASSET_REPAINT_DIR.split('/'), '.gdignore'), '');
  for (const sheet of sheets) if (!await exists(edits.file(sheet.input))) await writeRgb(edits.file(sheet.input), sheet.image);
  try {
    await allPainted(sheets.map(({ image, prompt, key, input, output }, i) => edits.painted(edits.records[key] ??= { from: key }, `sheet ${i + 1} of ${total}`, prompt, input, output, image)));
  } catch (error) {
    if (!(error instanceof StillPainting)) throw error;
    return { ...result, status: 'painting', sheets: { done: await there(), total } };
  }

  // A second try for a few frames gets the colours the others have.
  const known: KnownColours[] = [];
  if (!wish.redraw) for (const [file, last] of Object.entries(done)) {
    if (starts.has(file) || last.redraw || last.as !== wish.as) continue;
    const [before, after] = await Promise.all([readFile(kept(file)), readFile(own(file))]).catch(() => []);
    if (before && after && hashOf(before) === last.before && hashOf(after) === last.after) known.push({ before: await decode(before, file), after: await decode(after, file) });
  }
  const { pictures: painted, unsure } = takeOver(plan, await Promise.all(sheets.map(sheet => readRgb(edits.file(sheet.output)))), wish.redraw, known), written: Array<{ file: string; data: Buffer }> = [];
  for (const [i, file] of files.entries()) {
    const start = starts.get(file)!, same = Buffer.compare(painted[i]!.data, pictures[i]!.image.data) === 0, data = same ? start : await encode(painted[i]!, file), old = await readFile(kept(file)).catch(() => null);
    await mkdir(path.dirname(kept(file)), { recursive: true });
    // An older picture that is another one stays too.
    if (old && hashOf(old) !== hashOf(start)) await writeFile(kept(file).replace(/(\.[^.]+)$/u, `.${hashOf(old)}$1`), old);
    await writeFile(kept(file), start);
    done[file] = { before: hashOf(start), after: hashOf(data), as: wish.as, redraw: wish.redraw };
    written.push({ file, data });
  }
  // Noted first: a run that is stopped here still tells what it wrote from what it found.
  await writeFile(edits.file('done.json'), `${JSON.stringify(done, null, 1)}\n`);
  for (const { file, data } of written) if (hashOf(await readFile(own(file))) !== hashOf(data)) await writeFile(own(file), data);
  const look: string[] = [];
  for (const [i, page] of (await compareSheets(compared(plan, painted))).entries()) { look.push(`${folder}/look-${i + 1}.jpg`); await writeFile(edits.file(`look-${i + 1}.jpg`), page); }
  return { ...result, status: 'ready', sheets: { done: total, total }, written: files.filter((_, i) => Buffer.compare(painted[i]!.data, pictures[i]!.image.data) !== 0), before: `${folder}/before`, look, unsure };
}
