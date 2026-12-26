import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeRgb } from '../../../src/game/picture/images.js';
import type { PaintOrder, Painter } from '../../../src/game/picture/painter.js';
import { peel } from '../../../src/game/picture/peel.js';
import { installPicturePlayer } from '../../../src/game/picture/player.js';
import { pictureEditCount, pictureEdits, STAY } from '../../../src/game/picture/requests.js';
import { StillPainting, PictureWorkshop } from '../../../src/game/picture/workshop.js';
import { drift } from '../../../src/game/picture/register.js';
import { list, moved, saved } from './painted.js';

let root = '';
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pixo-picture-')); await mkdir(path.join(root, 'art/target'), { recursive: true }); await writeRgb(path.join(root, list.picture), saved.plate0!); });
afterEach(() => rm(root, { recursive: true, force: true }));

/** Paints from the known scene, and remembers what it was asked. */
function fakePainter(answer: (key: string, order: PaintOrder) => Parameters<typeof writeRgb>[1] | Error | null = key => saved[key]!) {
  const orders: PaintOrder[] = [], keyOf = (order: PaintOrder) => /tries\/(.+?)-[0-9a-f]{12}/u.exec(order.output)![1]!;
  const painter: Painter = {
    async order(edit) { orders.push(edit); return String(orders.length - 1); },
    async finished(task) {
      const order = orders[Number(task)]!, got = answer(keyOf(order), order);
      if (got instanceof Error) throw got;
      if (got) await writeRgb(path.join(root, order.output), got);
      return got !== null;
    },
  };
  return { painter, orders, keys: () => orders.map(keyOf) };
}
const open = async (painter: Painter | null, wanted = list) => { const shop = new PictureWorkshop(root, 'level', wanted, { painter, until: Date.now() + 60_000 }); await shop.open(); return shop; };

describe('the folder where a picture is taken apart', () => {
  it('asks for each edit once, and a changed list repaints only what it changes', async () => {
    const first = fakePainter(), shop = await open(first.painter);
    await shop.paint();
    expect(first.keys().sort()).toEqual(pictureEdits(list).map(edit => edit.key).sort());
    expect(first.orders.find(order => order.output.includes('map2-'))).toMatchObject({ input: 'art/picture/level/plate1.png', width: 480, height: 320 });
    expect(shop.progress()).toEqual({ done: 6, total: 6 });
    expect((await peel(list, shop)).scene.parts).toHaveLength(4);

    const none = fakePainter();
    await (await open(none.painter)).paint();
    expect(none.orders).toEqual([]);

    const changed = structuredClone(list), some = fakePainter();
    changed.layers[2]!.parts![0]!.what = 'the big round hero at the left';
    await (await open(some.painter, changed)).paint();
    expect(some.keys().sort()).toEqual(['map2', 'plate2']);
  });

  it('stops when the time is up and goes on with the same task, not a second one', async () => {
    let there = false;
    const slow = fakePainter(key => key === 'plate1' && !there ? null : saved[key]!);
    await expect((await open(slow.painter)).paint()).rejects.toBeInstanceOf(StillPainting);
    const asked = slow.orders.length;
    there = true;
    const again = await open(slow.painter);
    await again.paint();
    expect(slow.keys().filter(key => key === 'plate1')).toHaveLength(1);
    expect(slow.orders.length - asked).toBe(2);
  });

  it('asks once more for a plate that moved the scene, and keeps the better one', async () => {
    const shaky = fakePainter((key, order) => key === 'plate1' && !order.prompt.endsWith(STAY) ? moved(saved.plate1!, 1.04, 0, 0) : saved[key]!), shop = await open(shaky.painter);
    await shop.paint();
    expect(shaky.keys().filter(key => key === 'plate1')).toHaveLength(2);
    expect(drift(saved.plate1!, await shop.read('plate1'))!.far).toBeLessThan(0.001);
  });

  it('forgets a task that failed, so that the next run asks again', async () => {
    let broken = true;
    const painter = fakePainter(key => key === 'map1' && broken ? new Error('The model refused.') : saved[key]!);
    await expect((await open(painter.painter)).paint()).rejects.toThrow('The model refused.');
    broken = false;
    await (await open(painter.painter)).paint();
    expect(painter.keys().filter(key => key === 'map1')).toHaveLength(2);
  });

  it('cuts without what only the painter could add, and never leaves the project', async () => {
    const full = fakePainter(), wanted = { ...structuredClone(list), beyond: true };
    await (await open(full.painter)).paint();
    const shop = await open(null, wanted);
    await shop.paint();
    expect((await peel(wanted, shop)).beyond).toBeUndefined();
    expect(pictureEditCount(wanted)).toBe(7);
    await expect(open(null, { ...list, picture: '../elsewhere.png' })).rejects.toThrow('must be a file of this project');
  });
});

describe('the player in the game', () => {
  const files = [{ name: 'index.ts', text: "export { Picture } from './picture';\n" }, { name: 'picture.ts', text: 'export class Picture {}\n' }, { name: 'README.md', text: '# Picture\n' }];
  it('is added, brought up to date, and left alone once somebody changed it', async () => {
    const file = (name: string) => path.join(root, 'src/openpixo/picture', name);
    expect(await installPicturePlayer(root, files)).toBe('installed');
    expect(await installPicturePlayer(root, files)).toBe('current');
    const next = files.map(one => one.name === 'picture.ts' ? { ...one, text: 'export class Picture { moment() {} }\n' } : one);
    expect(await installPicturePlayer(root, next)).toBe('installed');
    expect(await readFile(file('picture.ts'), 'utf8')).toContain('moment');
    await writeFile(file('picture.ts'), 'export class Picture { mine() {} }\n');
    expect(await installPicturePlayer(root, files)).toBe('changed');
    expect(await readFile(file('picture.ts'), 'utf8')).toContain('mine');
  });
});
