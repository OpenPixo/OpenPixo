import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PICTURE_LIST_DIR, type GamePictureList } from '@openpixo/contracts';
import { allPainted, EditFolder, EditMissing, exists, type EditOptions, type EditRecord } from './edits.js';
import { readRgb, writeRgb } from './images.js';
import type { PictureSource } from './peel.js';
import { delta, resample, type Rgb } from './raster.js';
import { drift, straighten } from './register.js';
import { pictureEditCount, pictureEdits, STAY } from './requests.js';
import { takeWriting } from './writing.js';

/** Moved further than this, the edit is asked for once more. Less is taken out again without asking. */
const REDO = 0.012, STEADY = 0.0008;

/**
 * The folder where one picture is taken apart. Every edit is kept with what it was made from, so a
 * changed list repaints only what it changes, and a command that was stopped goes on where it was.
 */
export class PictureWorkshop implements PictureSource {
  readonly #edits: EditFolder;
  constructor(readonly root: string, readonly name: string, readonly list: GamePictureList, options: EditOptions) {
    this.#edits = new EditFolder(root, `${GAME_PICTURE_LIST_DIR}/${name}`, options);
  }
  /** Project-relative, with forward slashes. */
  get folder(): string { return this.#edits.folder; }
  file(name: string): string { return this.#edits.file(name); }

  async open(): Promise<void> {
    const picture = path.resolve(this.root, this.list.picture), inside = path.relative(this.root, picture);
    if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('"picture" must be a file of this project');
    if (!await exists(picture)) throw new Error(`The picture ${this.list.picture} is not there`);
    await this.#edits.open();
    if (/\.png$/iu.test(picture)) await copyFile(picture, this.file('plate0.png'));
    else await writeRgb(this.file('plate0.png'), await readRgb(picture));
  }

  /** Every edit that needs only the picture, each as soon as the one it starts from is there. */
  async paint(): Promise<void> {
    const ready = new Map<string, Promise<void>>([['plate0', Promise.resolve()]]);
    for (const { from, key, prompt, steady } of pictureEdits(this.list)) {
      if (from === 'clean' && !ready.has(from)) ready.set(from, Promise.all([ready.get('writing')!, ready.get('writing-map')!]).then(() => this.#clean()));
      ready.set(key, ready.get(from)!.then(() => this.#edit(from, key, prompt, steady)));
    }
    await allPainted(ready.values());
  }
  /** How many of the edits are there. The ones made after the cut count from the start, so the total never grows. */
  progress(): { done: number; total: number } {
    const done = Object.values(this.#edits.records).filter(record => record.done).length, total = pictureEditCount(this.list);
    return { done: Math.min(done, total), total };
  }

  read(key: string): Promise<Rgb> { return readRgb(this.file(`${key}.png`)); }

  async late(key: string, input: Rgb, prompt: string): Promise<Rgb | null> {
    const from = `${key}-in`, before = this.file(`${from}.png`);
    // It still fits after a small change to what it was made from.
    const same = await exists(before) && await readRgb(before).then(old => old.w === input.w && old.h === input.h && meanOff(old, input) < 9);
    if (!same) await writeRgb(before, input);
    try { await this.#edit(from, key, prompt, false); } catch (error) { if (error instanceof EditMissing) return null; throw error; }
    return this.read(key);
  }

  /** The picture without its live words, for the plates to start from. */
  async #clean(): Promise<void> {
    const picture = await this.read('plate0'), { clean } = takeWriting(picture, { erased: await this.read('writing'), map: await this.read('writing-map') }, Math.min(picture.w, picture.h) / 1000);
    const before = await exists(this.file('clean.png')) ? await this.read('clean') : null;
    if (!before || before.w !== clean.w || before.h !== clean.h || meanOff(before, clean) > 0.3) await writeRgb(this.file('clean.png'), clean);
  }

  async #edit(from: string, key: string, prompt: string, steady: boolean): Promise<void> {
    const input = this.file(`${from}.png`), out = this.file(`${key}.png`);
    const madeFrom = async (file: string) => createHash('sha256').update(prompt).update(await readFile(file)).digest('hex').slice(0, 12), made = await madeFrom(input);
    let record: EditRecord | undefined = this.#edits.records[key];
    // Up to 1.1.4 the first plate was painted from the picture itself. One that is there and paid for still serves.
    if (from === 'clean' && record?.done && record.from === await madeFrom(this.file('plate0.png')) && await exists(out)) return;
    if (record?.from !== made) record = this.#edits.records[key] = { from: made };
    if (record.done && await exists(out)) return;
    delete record.done;
    const first = `tries/${key}-${made}.png`, again = `tries/${key}-${made}-2.png`, before = steady ? await readRgb(input) : null, size = before ?? await readRgb(input);
    const take = async (name: string) => { const got = await readRgb(this.file(name)), back = before && resample(got, before, 'lanczos'); return { image: back ?? got, moved: back && drift(before, back) }; };
    if (!record.second) await this.#edits.painted(record, key, prompt, `${from}.png`, first, size);
    let best = await take(first);
    if (best.moved && best.moved.far > REDO) {
      if (!record.second) { this.#edits.options.say?.(`${key}: the scene moved by ${(best.moved.far * 100).toFixed(1)} percent, once more`); record.second = true; }
      await this.#edits.painted(record, key, prompt + STAY, `${from}.png`, again, size);
      const second = await take(again);
      if (second.moved && second.moved.far < best.moved.far) best = second;
    }
    await writeRgb(out, best.moved && best.moved.far > STEADY ? straighten(best.image, best.moved) : best.image);
    record.done = true;
    await this.#edits.save();
  }
}
function meanOff(a: Rgb, b: Rgb): number { let sum = 0; const off = delta(a, b); for (const v of off.data) sum += v; return sum / off.data.length; }
