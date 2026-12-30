import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cellOf, decode, encode, findPictures } from '../../../src/assets/repaint/files.js';
import { repaintName, runRepaint, type RepaintJob } from '../../../src/assets/repaint/job.js';
import { planRepaint } from '../../../src/assets/repaint/repaint.js';
import { writeRgb } from '../../../src/game/picture/images.js';
import type { PaintOrder, Painter } from '../../../src/game/picture/painter.js';
import { edited, knight, only, type Paint, type Pose } from './knight.js';

const POSES: Pose[] = [{ lean: 0 }, { lean: 6 }, { lean: 12 }], FILES = POSES.map((_, i) => `art/knight/walk-${i + 1}.png`), CAPE = only('cape', POSES[0]!);
let root = '';
const file = (name: string) => path.join(root, ...name.split('/')), read = (name: string) => readFile(file(name)), picture = async (name: string) => decode(await read(name), name);
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pixo-repaint-'));
  await mkdir(file('art/knight'), { recursive: true });
  for (const [i, name] of FILES.entries()) await writeFile(file(name), await encode(knight(POSES[i]!), name));
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** Paints the cape as it was asked, always from the cream one: whoever hands it a red one gets the wrong sheet back. */
function fakePainter(there: () => boolean = () => true) {
  const orders: PaintOrder[] = [], painter: Painter = {
    async order(edit) { orders.push(edit); return String(orders.length - 1); },
    async finished(task) {
      if (!there()) return false;
      const { prompt, output } = orders[Number(task)]!, cape: Paint['cape'] = prompt.includes('blue') ? 'blue' : 'red', plan = planRepaint(FILES.map((name, i) => ({ name, image: knight(POSES[i]!) })), { as: '', redraw: false });
      await writeRgb(file(output), edited(plan, POSES.map(pose => knight(pose, { cape })))[0]!);
      return true;
    },
  };
  return { painter, orders };
}
const run = (painter: Painter | null, as = 'red wool', job: Partial<RepaintJob> = {}, list = false) => runRepaint({ projectDir: root, name: 'cape', files: FILES, wish: { part: 'the cape', as, redraw: false }, most: 4, godot: false, ...job }, { painter, until: Date.now() + 60_000, list });
const middle = async (name: string, c: number) => { const { data } = await picture(name), seen = CAPE.map(i => data[i * 4 + c]!).sort((a, b) => a - b); return seen[seen.length >> 1]!; };

describe('repainting the pictures of a project', () => {
  it('writes them under their own names, keeps them as they were and asks for nothing twice', async () => {
    const was = await Promise.all(FILES.map(read)), first = fakePainter(), result = await run(first.painter);
    expect(first.orders).toHaveLength(1);
    expect(first.orders[0]).toMatchObject({ width: 1536, height: 864, prompt: expect.stringContaining('the cape becomes red wool') });
    expect(result).toMatchObject({ name: 'cape', status: 'ready', sheets: { done: 1, total: 1 }, figures: 3, written: FILES, before: 'art/repaint/cape/before', look: ['art/repaint/cape/look-1.jpg'], unsure: [] });
    for (const [i, name] of FILES.entries()) expect(await read(`art/repaint/cape/before/${name}`)).toEqual(was[i]);
    expect(await middle(FILES[0]!, 1)).toBeLessThan(40);
    expect((await stat(file('art/repaint/cape/look-1.jpg'))).size).toBeGreaterThan(5000);

    const now = await Promise.all(FILES.map(read)), again = fakePainter();
    expect(await run(again.painter)).toMatchObject({ status: 'ready', written: FILES });
    expect(again.orders).toEqual([]);
    expect(await Promise.all(FILES.map(read))).toEqual(now);
  });

  it('starts another colour from the pictures as they were, not from the last one', async () => {
    const was = await Promise.all(FILES.map(read)), { painter, orders } = fakePainter();
    await run(painter);
    await run(painter, 'blue wool');
    expect(orders).toHaveLength(2);
    // Both were made from the same sheet, the one with the cream cape.
    expect(await read(orders[1]!.input)).toEqual(await read(orders[0]!.input));
    expect(await middle(FILES[0]!, 2)).toBeGreaterThan(110);
    for (const [i, name] of FILES.entries()) expect(await read(`art/repaint/cape/before/${name}`)).toEqual(was[i]);
  });

  it('starts from a picture somebody changed since, and still loses none of the older ones', async () => {
    const first = await read(FILES[0]!);
    await run(fakePainter().painter);
    const drawn = await encode(knight({ lean: 0, hat: 'small' }), FILES[0]!);
    await writeFile(file(FILES[0]!), drawn);
    await run(fakePainter().painter);
    expect(await read(`art/repaint/cape/before/${FILES[0]}`)).toEqual(drawn);
    const { before } = (JSON.parse(String(await read('art/repaint/cape/done.json'))) as Record<string, { before: string }>)[FILES[1]!]!;
    expect(before).toMatch(/^[0-9a-f]{16}$/u);
    const { hashOf } = await import('../../../src/assets/repaint/files.js');
    expect(await read(`art/repaint/cape/before/${FILES[0]!.replace('.png', `.${hashOf(first)}.png`)}`)).toEqual(first);
  });

  it('goes on with the same paid picture when the time was up', async () => {
    let there = false;
    const slow = fakePainter(() => there), was = await read(FILES[0]!);
    expect(await run(slow.painter)).toMatchObject({ status: 'painting', sheets: { done: 0, total: 1 } });
    expect(await read(FILES[0]!)).toEqual(was);
    there = true;
    expect(await run(slow.painter)).toMatchObject({ status: 'ready' });
    expect(slow.orders).toHaveLength(1);
  });

  it('says what it would take without painting or writing, and does not take more than was allowed', async () => {
    const { painter, orders } = fakePainter();
    expect(await run(painter, 'red wool', {}, true)).toEqual({ name: 'cape', status: 'listed', figures: 3, sheets: { done: 0, total: 1 } });
    await expect(stat(file('art/repaint'))).rejects.toThrow();
    await expect(run(painter, 'red wool', { most: 0 })).rejects.toThrow('This takes 1 picture edits');
    await expect(run(null)).rejects.toThrow('not painted yet');
    expect(orders).toEqual([]);
  });

  it('keeps its folder out of a Godot game', async () => {
    await run(fakePainter().painter, 'red wool', { godot: true });
    expect((await stat(file('art/repaint/.gdignore'))).isFile()).toBe(true);
  });
});

describe('the pictures that are meant', () => {
  it('finds them by pattern, folder or name, in the order of their numbers, and leaves its own copies out', async () => {
    await writeFile(file('art/knight/walk-10.png'), await read(FILES[0]!));
    await writeFile(file('art/knight/walk.sheet.json'), '{"cell":{"width":168,"height":160}}');
    await mkdir(file('art/repaint/cape/before'), { recursive: true });
    await writeFile(file('art/repaint/cape/before/walk-1.png'), await read(FILES[0]!));
    const all = [...FILES, 'art/knight/walk-10.png'];
    expect(await findPictures(root, ['art/knight/*.png'])).toEqual(all);
    expect(await findPictures(root, ['art/knight', 'art/knight/walk-1.png'])).toEqual(all);
    expect(await findPictures(root, ['walk-?.png'], file('art/knight'))).toEqual(FILES);
    expect(await cellOf(file('art/knight/walk.png'))).toEqual({ w: 168, h: 160 });
    expect(await cellOf(file(FILES[0]!))).toBeUndefined();
    await expect(findPictures(root, ['art/horse/*.png'])).rejects.toThrow('There is no picture art/horse/*.png');
    await expect(findPictures(root, ['art/repaint/cape/before/*.png'])).rejects.toThrow('not the copies');
    await expect(findPictures(root, ['art/knight/walk.sheet.json'])).rejects.toThrow('is not a png');
    await expect(findPictures(path.join(root, 'art/knight'), ['../repaint/cape/before/walk-1.png'])).rejects.toThrow('is not in this project');
  });

  it('keeps every pixel of a png and a webp', async () => {
    const own = knight({ lean: 3 });
    for (const name of ['a.png', 'a.webp']) expect((await decode(await encode(own, name), name)).data).toEqual(own.data);
  });

  it('names the folder after the part', () => {
    expect(['the cape', 'The Cape, also the strip of it behind the arm', 'her dark blue witch hat', '披风', '!?'].map(repaintName)).toEqual(['cape', 'cape', 'dark-blue-witch-hat', '披风', 'part']);
  });
});
