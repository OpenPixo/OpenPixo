import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GamePictureList } from '@openpixo/contracts';
import { readRgb, writeRgb } from '../../../src/game/picture/images.js';
import type { PaintOrder } from '../../../src/game/picture/painter.js';
import { peel } from '../../../src/game/picture/peel.js';
import { delta, type Rgb } from '../../../src/game/picture/raster.js';
import { pictureEdits } from '../../../src/game/picture/requests.js';
import { PictureWorkshop } from '../../../src/game/picture/workshop.js';
import { block, disc, H, map, painterIn, W, type Shape } from './painted.js';

/** Bushes all over the meadow, to see by them that nothing moved. */
const BUSHES = [[20, 20], [90, 60], [170, 30], [330, 70], [420, 25], [460, 95], [25, 95], [140, 290], [300, 295], [440, 280]].map(([x, y], i) => disc(x!, y!, 7 + i % 4, [40, 110, 40]));
/** A meadow and what stands on it, in plain colours with a little grain. */
const scene = (...things: Shape[]): Rgb => {
  const shapes = [...BUSHES, ...things];
  const data = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let colour: readonly [number, number, number] = [110, 170, 60];
    for (const shape of shapes) colour = shape(x, y) ?? colour;
    const cell = Math.sin(Math.floor(x / 5) * 12.9 + Math.floor(y / 5) * 78.2) * 43758.5, grain = (cell - Math.floor(cell)) * 9;
    data.set(colour.map(v => Math.round(Math.min(255, v + grain))), (y * W + x) * 3);
  }
  return { w: W, h: H, data };
};
const RED = [255, 0, 0] as const, off = (a: Rgb, b: Rgb) => delta(a, b).data.reduce((n, v) => n + (v > 24 ? 1 : 0), 0) / (W * H);
let root = '';
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'pixo-flaws-')); await mkdir(path.join(root, 'art')); });
afterEach(() => rm(root, { recursive: true, force: true }));
const open = async (list: GamePictureList, answer: ((key: string, order: PaintOrder) => Rgb | Error | null) | null) => {
  const asked = painterIn(root, answer ?? undefined), shop = new PictureWorkshop(root, 'level', list, { painter: answer && asked.painter, until: Date.now() + 60_000 });
  await shop.open();
  return { shop, ...asked };
};
const repairs = (order: PaintOrder) => order.output.endsWith('-2.png');

describe('a crowd that stood on a path', { timeout: 60_000 }, () => {
  const SAND = [225, 185, 120] as const, crowd = Array.from({ length: 7 }, (_, i) => disc(50 + i * 62, 160, 24, [60, 60, 150])), path_ = (y: number, h: number) => block(0, y, W, h, SAND);
  const before = scene(path_(116, 88), ...crowd), wide = scene(path_(116, 88)), narrow = scene(path_(116, 28), path_(176, 28)), crowdMap = map({ shapes: crowd, colour: RED });
  const list: GamePictureList = { picture: 'art/level.png', beyond: false, layers: [{ name: 'crowd', remove: 'the seven walkers' }, { name: 'things', parts: [{ id: 'stone', what: 'the grey stone at the lower left', does: 'solid' }] }] };
  const stone = disc(60, 270, 20, [130, 130, 135]), withStone = (from: Rgb) => ({ ...from, data: from.data.map((v, i) => { const at = Math.floor(i / 3), c = stone(at % W, Math.floor(at / W)); return c ? c[i % 3]! : v; }) });
  const others: Record<string, Rgb> = { 'writing-map': crowdMap, map1: map({ shapes: [stone], colour: RED }), plate1: wide };
  /** Sand from the upper to the lower edge of the path. */
  const width = (from: Rgb, x: number) => { let n = 0; for (let y = 100; y < 220; y++) if (from.data[(y * W + x) * 3]! > 190 && from.data[(y * W + x) * 3 + 2]! < 150) n++; return n; };
  beforeEach(() => writeRgb(path.join(root, list.picture), withStone(before)));

  it('leaves the path as wide as it was, also when the edit painted two narrow ones', async () => {
    let shown: Rgb | null = null;
    const { shop, orders, keys } = await open(list, (key, order) => key === 'writing' ? withStone(repairs(order) ? wide : narrow) : others[key]!);
    await shop.paint();
    expect(keys().filter(key => key === 'writing')).toHaveLength(2);
    // The model is shown the wide path. Told about it in words it painted the narrow ones again.
    shown = await readRgb(path.join(root, orders.find(repairs)!.input));
    for (let x = 10; x < W; x += 10) expect(width(shown, x), `path shown at ${x}`).toBeGreaterThan(80);
    const clean = await shop.read('clean');
    for (let x = 0; x < W; x++) expect(width(clean, x), `path at ${x}`).toBe(88);
    expect(shop.notes).toEqual([]);
  });

  it('asks nothing more when the path went on behind them, and keeps the first answer when the second is no better', async () => {
    const good = await open(list, key => key === 'writing' ? withStone(wide) : others[key]!);
    await good.shop.paint();
    expect(good.orders.filter(repairs)).toEqual([]);
    await rm(path.join(root, 'art/picture'), { recursive: true });
    const bad = await open(list, key => key === 'writing' ? withStone(narrow) : others[key]!);
    await bad.shop.paint();
    expect(bad.orders.filter(repairs)).toHaveLength(1);
    expect(bad.shop.notes).toMatchObject([['writing', expect.stringContaining('path of another width')]]);
    // Before the repair the agent hears what it costs with all that was made from this one.
    await rm(path.join(root, 'art/picture'), { recursive: true });
    const poor = await open(list, (key, order) => repairs(order) ? new Error('The budget is used up.') : key === 'writing' ? withStone(narrow) : others[key]!);
    await poor.shop.paint();
    expect(poor.shop.notes[0]![1]).toMatch(/writing\.png and run this again: it is repaired with one more edit, two at most, and up to 1 that start from it are painted again$/u);
  });

  it('takes no shadow for a part of the place', async () => {
    const shade: Shape = (x, y) => (x - 240) ** 2 / 9 + (y - 60) ** 2 < 900 ? [66, 102, 36] : null, bird = disc(240, 40, 20, [60, 60, 150]);
    await writeRgb(path.join(root, list.picture), withStone(scene(path_(116, 88), shade, bird)));
    const { shop, orders } = await open(list, key => ({ ...others, writing: withStone(wide), 'writing-map': map({ shapes: [bird], colour: RED }) })[key]!);
    await shop.paint();
    expect(orders.filter(repairs)).toEqual([]);
  });
});

describe('what is left on the empty stage', { timeout: 60_000 }, () => {
  /** A card with a light rim. Each shows something else. */
  const card = (x: number, middle: readonly [number, number, number], at = 180): Shape[] => [block(x, at, 100, 70, [240, 220, 150]), block(x + 5, at + 5, 90, 60, [40, 40, 70]), disc(x + 50, at + 35, 14, middle)];
  const frame = (x: number): Shape[] => [block(x, 180, 100, 70, [240, 220, 150]), block(x + 5, 185, 90, 60, [110, 170, 60])];
  const cards = [card(30, [200, 60, 60]), card(190, [60, 200, 90]), card(350, [70, 90, 220])], list: GamePictureList = { picture: 'art/level.png', beyond: false, layers: [{ name: 'cards', parts: [{ id: 'card', what: 'the card at the left', does: 'button', solid: true }] }] };
  const cardMap = map({ shapes: [block(30, 180, 100, 70, [0, 0, 0])], colour: RED }), before = scene(...cards.flat()), empty = scene();
  beforeEach(() => writeRgb(path.join(root, list.picture), before));

  it('takes out the others that look like the listed one, and cuts each into a part of its own', async () => {
    const { shop, orders } = await open(list, (key, order) => key === 'map1' ? cardMap : repairs(order) ? empty : scene(...cards[1]!, ...cards[2]!));
    await shop.paint();
    const [again] = orders.filter(repairs);
    // It goes on from the first answer, where only they are left.
    expect(off(await readRgb(path.join(root, again!.input)), scene(...cards[1]!, ...cards[2]!))).toBe(0);
    expect(again!.prompt).toContain('looks like "the card at the left", centered 50 percent from the left and 67 percent from the top');
    const cut = await peel(list, shop);
    expect(cut.scene.parts.map(({ id, kind, x }) => [id, kind, Math.round(x / 10)]).sort()).toEqual([['card', 'card', 3], ['card2', 'card', 19], ['card3', 'card', 35]]);
    expect(off(cut.stage, empty)).toBeLessThan(0.002);
    expect(off(cut.again, before)).toBeLessThan(0.002);
    expect(cut.report).toEqual([]);
    // Nothing is asked for again, and the others stay parts.
    const none = await open(list, () => new Error('paid for already'));
    await none.shop.paint();
    expect(none.orders).toEqual([]);
    expect((await peel(list, none.shop)).scene.parts).toHaveLength(3);
  });

  it('takes one off the stage that stood on a listed panel, and leaves it painted on the panel', async () => {
    const panel = block(170, 160, 140, 110, [120, 80, 50]), both: GamePictureList = { ...list, layers: [{ name: 'all', parts: [...list.layers[0]!.parts!, { id: 'panel', what: 'the brown panel in the middle', does: 'panel', solid: true }] }] };
    await writeRgb(path.join(root, list.picture), scene(...cards[0]!, panel, ...cards[1]!));
    const bothMap = map({ shapes: [block(30, 180, 100, 70, [0, 0, 0])], colour: RED }, { shapes: [panel], colour: [0, 255, 0] });
    const { shop } = await open(both, (key, order) => key === 'map1' ? bothMap : repairs(order) ? empty : scene(...cards[1]!));
    await shop.paint();
    const cut = await peel(both, shop);
    expect(cut.scene.parts.map(one => one.id).sort()).toEqual(['card', 'panel']);
    expect(off(cut.stage, empty)).toBeLessThan(0.002);
    expect(off(cut.again, scene(...cards[0]!, panel, ...cards[1]!))).toBeLessThan(0.002);
    expect(cut.report).toEqual([expect.stringMatching(/^card: another one at 1[89]\d,1[78]\d stays painted on panel\. Raise "count"/u)]);
  });

  it('has a frame taken away that stayed when its filling went', async () => {
    const one = scene(...cards[0]!);
    await writeRgb(path.join(root, list.picture), one);
    const { shop, orders } = await open(list, (key, order) => key === 'map1' ? cardMap : repairs(order) ? empty : scene(...frame(30)));
    await shop.paint();
    expect(orders.filter(repairs)).toHaveLength(1);
    expect(off((await peel(list, shop)).stage, empty)).toBeLessThan(0.002);
  });

  it('blames the map when it marks something else, and pays for no repair', async () => {
    const wrong = map({ shapes: [block(190, 180, 100, 70, [0, 0, 0])], colour: RED });
    await writeRgb(path.join(root, list.picture), scene(...cards[0]!, ...cards[1]!));
    const { shop, orders } = await open(list, key => key === 'map1' ? wrong : scene(...cards[1]!));
    await shop.paint();
    expect(orders.filter(repairs)).toEqual([]);
    expect(shop.notes).toEqual([['card', expect.stringMatching(/^the colour map marks something else for it, at 1[89]\d,1[78]\d\. Say in "what"/u)]]);
  });

  it('leaves alone the frame of something that only had its picture taken out', async () => {
    const inside: GamePictureList = { ...list, layers: [{ name: 'art', parts: [{ id: 'art', what: 'the picture on the left half of the card', solid: true }] }] };
    const art = block(35, 185, 45, 60, [200, 120, 60]), bare: Shape[] = [block(30, 180, 100, 70, [240, 220, 150]), block(35, 185, 90, 60, [40, 40, 70])];
    await writeRgb(path.join(root, list.picture), scene(...bare, art));
    const { shop, orders } = await open(inside, key => key === 'map1' ? map({ shapes: [art], colour: RED }) : scene(...bare));
    await shop.paint();
    expect(orders.filter(repairs)).toEqual([]);
  });

  it('goes on without the repair when nobody paints it, and says what is left', async () => {
    const { shop } = await open(list, (key, order) => key === 'map1' ? cardMap : repairs(order) ? new Error('The budget is used up.') : scene(...cards[1]!, ...cards[2]!));
    await shop.paint();
    const cut = await peel(list, shop);
    expect(cut.scene.parts).toHaveLength(1);
    expect(cut.report).toEqual([expect.stringMatching(/^plate1: another one like card still stands on the empty stage at 1[89]\d,1[78]\d; another one like card .* at 3[45]\d,1[78]\d\. Delete art\/picture\/level\/plate1\.png/u)]);
  });

  it('asks for nothing again in a game made with an earlier version, and repairs its plate once that is deleted', async () => {
    const answer = (key: string, order: PaintOrder) => key === 'map1' ? cardMap : repairs(order) ? empty : scene(...cards[1]!, ...cards[2]!);
    const [, plate] = pictureEdits(list), file = (name: string) => path.join(root, 'art/picture/level', name);
    // The folder as 1.1.4 leaves it: its own words in the hash, and nothing about flaws.
    await mkdir(file('tries'), { recursive: true });
    const made = (prompt: string) => createHash('sha256').update(prompt).update(before_).digest('hex').slice(0, 12), before_ = await (async () => { const { shop } = await open(list, null); return readFile(shop.file('plate0.png')); })();
    const [mapEdit] = pictureEdits(list), from = { map1: made(mapEdit!.prompt), plate1: made(plate!.former!) };
    for (const [key, image] of [['map1', cardMap], ['plate1', scene(...cards[1]!, ...cards[2]!)]] as const) { await writeRgb(file(`${key}.png`), image); await writeRgb(file(`tries/${key}-${from[key]}.png`), image); }
    await writeFile(file('edits.json'), JSON.stringify({ map1: { from: from.map1, done: true }, plate1: { from: from.plate1, done: true } }));

    const old = await open(list, answer);
    await old.shop.paint();
    expect(old.orders).toEqual([]);
    const cut = await peel(list, old.shop);
    expect(cut.scene.parts).toHaveLength(1);
    expect(cut.report[0]).toContain('another one like card');

    await rm(file('plate1.png'));
    const mended = await open(list, answer);
    await mended.shop.paint();
    expect(mended.orders.map(repairs)).toEqual([true]);
    expect((await peel(list, mended.shop)).scene.parts).toHaveLength(3);
  });
});
