import { createHash } from 'node:crypto';
import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PICTURE_LIST_DIR, type GamePictureList } from '@openpixo/contracts';
import { allPainted, EditFolder, EditMissing, exists, StillPainting, type EditOptions, type EditRecord } from './edits.js';
import { flawCount, placeFlaw, samePlace, stageFlaws, type Alike, type Flaws } from './flaws.js';
import { readRgb, writeRgb } from './images.js';
import type { PictureSource } from './peel.js';
import { delta, resample, type Rgb } from './raster.js';
import { drift, straighten } from './register.js';
import { alikePrompt, cutLayers, liveWriting, pictureEditCount, pictureEdits, platePrompt, smearPrompt, STAY, type PictureEdit } from './requests.js';
import { takeWriting } from './writing.js';

/** Moved further than this, the edit is asked for once more. Less is taken out again without asking. */
const REDO = 0.012, STEADY = 0.0008;

/** What is wrong with an answer, and what to ask for to put it right. */
interface Looked { flaws: Flaws; repair?: { prompt: string; input: Rgb } }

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
    const edits = pictureEdits(this.list);
    for (const edit of edits) {
      const { from, key, map } = edit;
      if (from === 'clean' && !ready.has(from)) ready.set(from, Promise.all([ready.get('writing')!, ready.get('writing-map')!]).then(() => this.#clean()));
      ready.set(key, ready.get(from)!.then(() => this.#edit(edit, map ? ready.get(map) : undefined)));
    }
    await allPainted(ready.values());
    // An edit of an earlier version is never asked for again by itself. What is wrong with it is said once, and the agent decides.
    for (const { from, key, map, prompt, known = prompt, former = known } of edits) {
      const record = this.#edits.records[key];
      if (!map || !record || record.flaws) continue;
      const before = await this.read(from === 'clean' && record.from !== await this.#made('clean', known) && record.from !== await this.#made('clean', former) ? 'plate0' : from);
      record.flaws = (await this.#look(key, map, before, resample(await this.read(key), before, 'lanczos'))).flaws;
      await this.#edits.save();
    }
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
    try { await this.#edit({ from, key, prompt, steady: false }); } catch (error) { if (error instanceof EditMissing) return null; throw error; }
    return this.read(key);
  }

  /** The picture without its live words, for the plates to start from. */
  async #clean(): Promise<void> {
    const picture = await this.read('plate0'), { clean } = takeWriting(picture, { erased: await this.read('writing'), map: await this.read('writing-map') }, Math.min(picture.w, picture.h) / 1000);
    const before = await exists(this.file('clean.png')) ? await this.read('clean') : null;
    if (!before || before.w !== clean.w || before.h !== clean.h || meanOff(before, clean) > 0.3) await writeRgb(this.file('clean.png'), clean);
  }

  /** An edit is known by what it was asked for and the picture it started from. */
  async #made(from: string, prompt: string): Promise<string> { return createHash('sha256').update(prompt).update(await readFile(this.file(`${from}.png`))).digest('hex').slice(0, 12); }

  async #edit({ from, key, prompt, known = prompt, former: earlier = known, map, steady }: PictureEdit, seen: Promise<unknown> = Promise.resolve()): Promise<void> {
    const input = this.file(`${from}.png`), out = this.file(`${key}.png`);
    let record: EditRecord | undefined = this.#edits.records[key];
    // Up to 1.1.4 the first plate was painted from the picture itself. One that is there and paid for still serves.
    if (from === 'clean' && record?.done && record.from === await this.#made('plate0', earlier) && await exists(out)) return;
    const old = earlier !== known && record?.from === await this.#made(from, earlier), asked = old ? earlier : prompt, made = await this.#made(from, old ? earlier : known);
    if (record?.from !== made) record = this.#edits.records[key] = { from: made };
    if (record.done && await exists(out)) return;
    delete record.done;
    const file = (name: string) => `tries/${key}-${made}${name}.png`, before = steady ? await readRgb(input) : null, size = before ?? await readRgb(input);
    const take = async (name: string, base = before) => { const got = await readRgb(this.file(name)), back = base && resample(got, base, 'lanczos'); return { image: back ?? got, moved: back && drift(base!, back) }; };
    const settled = ({ image, moved }: Awaited<ReturnType<typeof take>>) => moved && moved.far > STEADY ? straighten(image, moved) : image;
    if (!record.second) await this.#edits.painted(record, key, asked, `${from}.png`, file(''), size);
    let best = await take(file('')), twice = false;
    if (best.moved && best.moved.far > REDO) {
      if (!record.second) { this.#edits.options.say?.(`${key}: the scene moved by ${(best.moved.far * 100).toFixed(1)} percent, once more`); record.second = true; }
      twice = true;
      await this.#edits.painted(record, key, asked + STAY, `${from}.png`, file('-2'), size);
      const second = await take(file('-2'));
      if (second.moved && second.moved.far < best.moved.far) best = second;
    }
    let image = settled(best);
    if (map && before) {
      await seen;
      const first = await this.#look(key, map, before, image);
      record.flaws = first.flaws;
      if (first.repair && !twice) image = await this.#repair(key, map, record, file, before, image, first);
    }
    await writeRgb(out, image);
    record.done = true;
    await this.#edits.save();
  }

  async #look(key: string, map: string, before: Rgb, after: Rgb): Promise<Looked> {
    const layers = cutLayers(this.list), off = placeFlaw(before, after, await this.read(map)), flaws: Flaws = off ? { strayed: true } : {}, things: string[] = [];
    if (key === `plate${layers.length}`) {
      const { standing, alike, wrong, asked } = await stageFlaws(this.list, { picture: await this.read('plate0'), plate: i => this.#plate(i), map: i => this.read(`map${i}`) }, after);
      if (standing.length) flaws.standing = standing;
      if (alike.length) flaws.alike = alike;
      if (wrong.length) flaws.wrong = wrong;
      things.push(...new Set(standing.map(name => asked.get(name)!)), ...alike.map(({ like, at }) => alikePrompt(asked.get(like)!, at, before)));
    }
    if (off) { const { image, box } = off.filled(); return { flaws, repair: { prompt: smearPrompt(box, before), input: image } }; }
    return things.length ? { flaws, repair: { prompt: platePrompt(things.join('; '), layers[layers.length - 1]!.note, true), input: after } } : { flaws };
  }
  /** The one more edit goes on from the answer that is there, so that what was right stays. */
  async #repair(key: string, map: string, record: EditRecord, file: (name: string) => string, before: Rgb, first: Rgb, { flaws, repair }: Looked): Promise<Rgb> {
    if (!record.second) { this.#edits.options.say?.(`${key}: ${flaws.strayed ? 'the place around the things came back different' : 'something still stands there'}, once more`); record.second = true; }
    await writeRgb(this.file(file('-2-in')), repair!.input);
    try { await this.#edits.painted(record, key, repair!.prompt, file('-2-in'), file('-2'), before); } catch (error) {
      if (error instanceof StillPainting || record.task) throw error;
      // The answer that is there still serves. Its flaws are reported, and the next time it is asked for again.
      delete record.second;
      return first;
    }
    const got = resample(await readRgb(this.file(file('-2'))), before, 'lanczos'), moved = drift(repair!.input, got);
    if (moved && moved.far > REDO) return first;
    const second = moved && moved.far > STEADY ? straighten(got, moved) : got, left = (await this.#look(key, map, before, second)).flaws;
    if (flawCount(left) >= flawCount(flaws)) return first;
    record.flaws = left;
    const taken = (flaws.alike ?? []).filter(one => !left.alike?.some(other => samePlace(one.at, other.at)));
    if (taken.length) record.taken = taken;
    return second;
  }
  #plate(i: number): Promise<Rgb> { return this.read(i ? `plate${i}` : liveWriting(this.list) ? 'clean' : 'plate0'); }

  get taken(): Alike[] { return this.#edits.records[`plate${cutLayers(this.list).length}`]?.taken ?? []; }
  get notes(): Array<[string, string]> {
    const edits = pictureEdits(this.list), after = (key: string): number => edits.reduce((sum, edit) => sum + (edit.from === key || edit.from === 'clean' && key === 'writing' ? 1 + after(edit.key) : 0), 0);
    return edits.flatMap(({ key }): Array<[string, string]> => {
      const { flaws = {}, second } = this.#edits.records[key] ?? {}, { standing = [], alike = [], wrong = [] } = flaws;
      const marks = wrong.map(({ name, x, y }): [string, string] => [name, `the colour map marks something else for it, at ${x},${y}. Say in "what" where it stands and how it differs from that`]);
      if (!flawCount(flaws)) return marks;
      const what = [flaws.strayed && 'the place between the removed things came back different, such as a path of another width',
        standing.length && `${standing.join(', ')} still ${standing.length > 1 ? 'stand' : 'stands'} on the empty stage, whole or as a frame`,
        ...alike.map(({ like, at }) => `another one like ${like} still stands on the empty stage at ${at.x},${at.y}`)].filter(Boolean).join('; ');
      return [...marks, [key, `${what}. ${!second ? `Delete ${this.folder}/${key}.png and run this again: it is repaired with one more edit, two at most${after(key) ? `, and up to ${after(key)} that start from it are painted again` : ''}`
        : flaws.strayed ? 'Say what goes on behind them, in "note", or in "remove" of a layer without parts' : 'Name all that belongs to a part in "what", and list what else stands there or raise "count"'}`]];
    });
  }
}
function meanOff(a: Rgb, b: Rgb): number { let sum = 0; const off = delta(a, b); for (const v of off.data) sum += v; return sum / off.data.length; }
