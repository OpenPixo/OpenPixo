import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { wideCanvas } from '../../../src/game/picture/beyond.js';
import { StillPainting } from '../../../src/game/picture/edits.js';
import { writeRgb } from '../../../src/game/picture/images.js';
import { PaintFailed, type Painter } from '../../../src/game/picture/painter.js';
import { pictureStopped } from '../../../src/game/picture/picture-cli.js';
import { peel } from '../../../src/game/picture/peel.js';
import { installPicturePlayer } from '../../../src/game/picture/player.js';
import { pictureEditCount, pictureEdits, STAY } from '../../../src/game/picture/requests.js';
import { PictureWorkshop } from '../../../src/game/picture/workshop.js';
import { delta, type Rgb } from '../../../src/game/picture/raster.js';
import { drift } from '../../../src/game/picture/register.js';
import { list, moved, painterIn, saved } from './painted.js';

const off = (a: Rgb, b: Rgb, over = 24) => delta(a, b).data.reduce((n, v) => n + (v > over ? 1 : 0), 0) / (a.w * a.h);
let root = '';
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pixo-picture-')); await mkdir(path.join(root, 'art/target'), { recursive: true }); await writeRgb(path.join(root, list.picture), saved.plate0!); });
afterEach(() => rm(root, { recursive: true, force: true }));

const fakePainter = (answer?: Parameters<typeof painterIn>[1]) => painterIn(root, answer);
const open = async (painter: Painter | null, wanted = list) => { const shop = new PictureWorkshop(root, 'level', wanted, { painter, until: Date.now() + 60_000, rest: 0 }); await shop.open(); return shop; };

describe('the folder where a picture is taken apart', { timeout: 60_000 }, () => {
  it('asks for each edit once, and a changed list repaints only what it changes', async () => {
    const first = fakePainter(), shop = await open(first.painter);
    await shop.paint();
    expect(first.keys().sort()).toEqual(pictureEdits(list).map(edit => edit.key).sort());
    expect(first.orders.find(order => order.output.includes('map2-'))).toMatchObject({ input: 'art/picture/level/plate1.png', width: 480, height: 320 });
    // The scenery past the edges is the seventh. It starts from the empty stage, so it comes with the cut.
    expect(shop.progress()).toEqual({ done: 6, total: 7 });
    expect((await peel(list, shop)).scene.parts).toHaveLength(4);
    expect(shop.progress()).toEqual({ done: 7, total: 7 });

    const none = fakePainter();
    await (await open(none.painter)).paint();
    expect(none.orders).toEqual([]);

    const changed = structuredClone(list), some = fakePainter();
    changed.layers[2]!.parts![0]!.what = 'the big round hero at the left';
    await (await open(some.painter, changed)).paint();
    expect(some.keys().sort()).toEqual(['map2', 'plate2']);
  });

  it('starts the plates from the picture without its words, so that nothing taken out comes back', async () => {
    const asked = fakePainter(), shop = await open(asked.painter);
    await shop.paint();
    expect(asked.orders.find(order => order.output.includes('/plate1-'))!.input).toBe('art/picture/level/clean.png');
    expect(off(await shop.read('clean'), saved.writing!)).toBe(0);
    // Without live words there is nothing to take out first.
    expect(pictureEdits({ ...list, layers: list.layers.slice(1) }).find(edit => edit.key === 'plate1')!.from).toBe('plate0');
  });

  it('says what stays, so that the ring around a sign does not go with the sign', async () => {
    const asked = fakePainter();
    await (await open(asked.painter)).paint();
    const [, near, far] = list.layers, prompt = (key: string) => asked.orders.find(order => order.output.includes(`/${key}-`))!.prompt;
    for (const { what } of far!.parts!) expect(prompt('plate1')).toMatch(new RegExp(`These stay, [^.]*${what}`, 'u'));
    for (const { what } of near!.parts!) expect(prompt('plate1').split('These stay')[1]).not.toContain(what);
    expect(prompt('plate2')).not.toContain('These stay');
  });

  it.each(['plate1', 'writing-map'])('keeps the %s that an earlier version painted from the picture itself', async key => {
    await (await open(fakePainter().painter)).paint();
    const file = path.join(root, 'art/picture/level/edits.json'), records = JSON.parse(await readFile(file, 'utf8')) as Record<string, { from: string }>;
    // In the words of that version, and with nothing left in "tries" to take instead.
    const { former } = pictureEdits(list).find(edit => edit.key === key)!;
    await rm(path.join(root, 'art/picture/level/tries'), { recursive: true });
    records[key]!.from = createHash('sha256').update(former!).update(await readFile(path.join(root, 'art/picture/level/plate0.png'))).digest('hex').slice(0, 12);
    await writeFile(file, JSON.stringify(records));
    const none = fakePainter();
    await (await open(none.painter)).paint();
    expect(none.orders).toEqual([]);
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

  it('asks once more for an edit that failed for a passing reason, and goes on as if nothing had been', async () => {
    let failures = 1;
    const shaky = fakePainter(key => { if (key === 'map1' && failures-- > 0) throw new PaintFailed('The painter could not start.', true); return saved[key]!; }), shop = await open(shaky.painter);
    await shop.paint();
    expect(shaky.keys().filter(key => key === 'map1')).toHaveLength(2);
    expect(shop.progress().done).toBe(6);
  });

  it('keeps what is there when an edit does not come, says so, and asks only for that one the next time', async () => {
    for (const again of [true, false]) {
      await rm(path.join(root, 'art/picture'), { recursive: true, force: true });
      const broken = fakePainter(key => { if (key === 'map2') throw new PaintFailed('The painter could not start.', again); return saved[key]!; }), shop = await open(broken.painter);
      const error = await shop.paint().then(() => null, (problem: Error) => problem);
      expect(error).toBeInstanceOf(PaintFailed);
      // One that would cost something, or that would be refused again, is left to whoever asked.
      expect(broken.keys().filter(key => key === 'map2')).toHaveLength(again ? 2 : 1);
      const said = pictureStopped(error as PaintFailed, shop.progress());
      expect(said).toContain('The painter could not start. 4 of 7 picture edits are there and stay.');
      expect(said.includes('Run the same command again')).toBe(again);
      const later = fakePainter();
      await (await open(later.painter)).paint();
      expect(later.keys()).toEqual(['map2']);
    }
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
    const full = fakePainter();
    await (await open(full.painter)).paint();
    const shop = await open(null);
    await shop.paint();
    expect((await peel(list, shop)).beyond).toBeUndefined();
    await expect(open(null, { ...list, picture: '../elsewhere.png' })).rejects.toThrow('must be a file of this project');
  });
});

describe('what lies past the edges of the picture', { timeout: 60_000 }, () => {
  it('is painted unless the list says no, and goes on from the empty stage without a seam', async () => {
    const moment = { ...structuredClone(list), beyond: false }, asked = fakePainter(), shop = await open(asked.painter);
    expect([pictureEditCount(list), pictureEditCount(moment)]).toEqual([7, 6]);
    await shop.paint();
    const { scene, beyond } = await peel(list, shop);
    expect(scene.beyond).toEqual({ x: -112, y: -20, w: 704, h: 360 });
    expect(off(beyond!, saved.beyond!)).toBeLessThan(0.002);
  });

  it('leaves room for a tablet and for the longest phone, whichever way the picture stands', () => {
    const room = (w: number, h: number) => { const { box } = wideCanvas({ w, h, data: new Float32Array(w * h * 3) }); return [box.w, box.h]; };
    expect(room(160, 90)).toEqual([198, 120]);
    expect(room(90, 160)).toEqual([352, 198]);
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
