import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Alike, Flaws } from './flaws.js';
import { PaintFailed, type Painter } from './painter.js';
import type { Size } from './raster.js';

/** The time was up before every edit was there. What was asked for goes on, and is picked up next time. */
export class StillPainting extends Error {}
/** An edit is needed and nobody may paint. */
export class EditMissing extends Error {}

/** One saved edit: what it was made from, and the task that is painting it. `flaws` is there once somebody looked, `taken` is what the second try took away besides. */
export interface EditRecord { from: string; done?: true; task?: string; second?: true; flaws?: Flaws; taken?: Alike[] }
export interface EditOptions { painter: Painter | null; until: number; say?: (line: string) => void; /** How long to wait before a failed edit is asked for once more. */ rest?: number }

const AT_ONCE = 4, REST_MS = 5000;
export const exists = (file: string): Promise<boolean> => stat(file).then(found => found.isFile(), () => false);

/** A folder of edits an image model makes. Each is asked for once, and a command that was stopped goes on where it was. */
export class EditFolder {
  readonly #dir: string;
  records: Record<string, EditRecord> = {};
  #busy = 0;
  readonly #queue: Array<() => void> = [];
  /** `folder` is project-relative, with forward slashes. */
  constructor(readonly root: string, readonly folder: string, readonly options: EditOptions) { this.#dir = path.join(root, ...folder.split('/')); }
  file(name: string): string { return path.join(this.#dir, name); }

  async open(): Promise<void> {
    await mkdir(this.file('tries'), { recursive: true });
    this.records = JSON.parse(await readFile(this.file('edits.json'), 'utf8').catch(() => '{}')) as Record<string, EditRecord>;
  }

  /** Waits for a slot, then for the picture, asking for it unless a run before this one did. */
  async painted(record: EditRecord, key: string, prompt: string, input: string, output: string, size: Size): Promise<void> {
    if (await exists(this.file(output))) { delete record.task; return; }
    const { painter, until } = this.options;
    if (!painter) throw new EditMissing(`${key}: this edit is not painted yet`);
    if (this.#busy >= AT_ONCE) await new Promise<void>(go => this.#queue.push(go));
    this.#busy++;
    try {
      for (let tries = 1; ; tries++) {
        if (!record.task) {
          if (Date.now() >= until) throw new StillPainting();
          record.task = await painter.order({ prompt, input: `${this.folder}/${input}`, output: `${this.folder}/${output}`, width: size.w, height: size.h });
          this.options.say?.(`Painting ${key}`);
          await this.save();
        }
        try {
          if (!await painter.finished(record.task, until)) throw new StillPainting();
          break;
        } catch (error) {
          if (error instanceof StillPainting) throw error;
          // Forgotten, so that the next run asks again instead of waiting for a task that failed.
          delete record.task;
          await this.save();
          const rest = this.options.rest ?? REST_MS;
          if (tries > 1 || !(error instanceof PaintFailed && error.again) || Date.now() + rest >= until) throw error;
          this.options.say?.(`${key} did not come: ${error.message} Once more`);
          await delay(rest);
        }
      }
      delete record.task;
      if (!await exists(this.file(output))) throw new Error(`${key}: the picture was painted for another folder than ${this.root}`);
      await this.save();
    } finally { this.#busy--; this.#queue.shift()?.(); }
  }
  #saving: Promise<void> = Promise.resolve();
  save(): Promise<void> {
    return this.#saving = this.#saving.then(() => writeFile(this.file('edits.json'), `${JSON.stringify(this.records, null, 1)}\n`));
  }
}
/** Runs them all, and throws what says most when some did not get there. */
export async function allPainted(edits: Iterable<Promise<void>>): Promise<void> {
  const problems = (await Promise.allSettled(edits)).flatMap(one => one.status === 'rejected' ? [one.reason as Error] : []);
  // An edit that failed says more than those that wait for it.
  const first = problems.find(one => !(one instanceof StillPainting)) ?? problems[0];
  if (first) throw first;
}
