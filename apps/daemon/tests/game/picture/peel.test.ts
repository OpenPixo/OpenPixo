import { describe, expect, it } from 'vitest';
import { peel } from '../../../src/game/picture/peel.js';
import { delta, type Rgb } from '../../../src/game/picture/raster.js';
import { drift, seat, straighten } from '../../../src/game/picture/register.js';
import { readMap } from '../../../src/game/picture/segment.js';
import { block, disc, draw, H, list, map, moved, saved, source, W } from './painted.js';

const off = (a: Rgb, b: Rgb, over = 24) => delta(a, b).data.reduce((n, v) => n + (v > over ? 1 : 0), 0) / (a.w * a.h);

describe('taking a picture apart', () => {
  it('gives every listed thing its own pixels and place, and puts them back as the picture', async () => {
    const cut = await peel(list, source), place = (id: string) => cut.scene.parts.find(part => part.id === id)!;
    expect(cut.scene.parts.map(part => part.id)).toEqual(['fire', 'hero', 'coin1', 'coin2']);
    expect(place('coin1').x).toBeLessThan(place('coin2').x);
    expect(place('coin1')).toMatchObject({ kind: 'coin', does: 'pickup', layer: 'things' });
    expect(place('fire').z).toBeGreaterThan(place('hero').z);
    const hero = place('hero'), image = cut.sprites.get('hero')!, at = (x: number, y: number) => [...image.data.subarray(((y - hero.y) * image.w + x - hero.x) * 4, ((y - hero.y) * image.w + x - hero.x) * 4 + 4)];
    expect(Math.abs(hero.x - 106) + Math.abs(hero.y - 146)).toBeLessThan(6);
    expect(at(150, 190)).toEqual([225, 190, 150, 255]);
    expect(at(110, 150)[3]).toBeLessThan(20);
    expect(off(cut.again, saved.writing!)).toBeLessThan(0.002);
    // The stage behind the hero is the empty stage, without a rim of the old scene.
    expect(off(cut.stage, draw([]))).toBeLessThan(0.002);
    expect(cut.report).toEqual([]);
  });

  it('says where live writing stood and how it looked, and takes it out of the button', async () => {
    const { scene, sprites } = await peel(list, source), fire = scene.parts.find(part => part.id === 'fire')!, image = sprites.get('fire')!;
    expect(scene.writing).toHaveLength(1);
    expect(scene.writing[0]).toMatchObject({ color: '#ffffff', size: 16 });
    expect([...image.data.subarray(((268 - fire.y) * image.w + 398 - fire.x) * 4, ((268 - fire.y) * image.w + 398 - fire.x) * 4 + 3)]).toEqual([190, 50, 60]);
  });

  it('leaves nothing of a figure on the wall behind it, not even its outline', async () => {
    // A dark wall, a figure with a darker rim that the colour map misses, and an edit that came back a little bluer.
    const wall = block(40, 40, 400, 240, [72, 66, 92]), rim = disc(240, 160, 47, [42, 36, 58]), figure = disc(240, 160, 42, [225, 205, 180]);
    const bluer = (from: Rgb): Rgb => ({ ...from, data: from.data.map((v, i) => i % 3 === 2 ? Math.min(255, v + 9) : v) });
    const edits: Record<string, Rgb> = { plate0: draw([wall, rim, figure]), map1: map({ shapes: [figure], colour: [255, 0, 0] }), plate1: bluer(draw([wall])), map2: map({ shapes: [wall], colour: [255, 0, 0] }), plate2: draw([]) };
    const { scene, sprites } = await peel({ picture: 'wall.png', beyond: false, layers: [{ name: 'cast', parts: [{ id: 'figure', what: 'the pale figure', does: 'actor', solid: true }] }, { name: 'place', parts: [{ id: 'wall', what: 'the dark wall', does: 'solid', solid: true }] }] },
      { ...source, read: async key => edits[key]!, late: async key => { throw new Error(`a moment asks for no ${key}`); } });
    const place = scene.parts.find(part => part.id === 'wall')!, image = sprites.get('wall')!;
    let darkest = 255, step = 0;
    for (let y = 100; y < 220; y++) for (let x = 180; x < 300; x++) {
      const i = ((y - place.y) * image.w + x - place.x) * 4;
      darkest = Math.min(darkest, image.data[i]!); step = Math.max(step, Math.abs(image.data[i + 2]! - image.data[i + 6]!));
    }
    expect(darkest).toBeGreaterThan(66);
    // Whatever is left of the other tone fades out instead of ending in an edge.
    expect(step).toBeLessThan(4);
  });

  it('keeps the inside of a thing that the map left out, and leaves an opening open', async () => {
    // Two huts, each open at the foot by a crack. One has a dark back wall, through the other one sees the place.
    const hut = (x: number) => [block(x, 100, 100, 20, [180, 60, 50]), block(x, 100, 16, 100, [120, 80, 40]), block(x + 84, 100, 16, 100, [120, 80, 40]), block(x, 190, 48, 14, [120, 80, 40]), block(x + 52, 190, 48, 14, [120, 80, 40])];
    const wall = block(80, 120, 74, 70, [50, 34, 24]), crack = block(111, 190, 4, 14, [50, 34, 24]);
    const edits: Record<string, Rgb> = { plate0: draw([wall, crack, ...hut(63), ...hut(300)]), map1: map({ shapes: hut(63), colour: [255, 0, 0] }, { shapes: hut(300), colour: [0, 255, 0] }), plate1: draw([]) };
    const { scene, sprites } = await peel({ picture: 'huts.png', beyond: false, layers: [{ name: 'huts', parts: [{ id: 'closed', what: 'the left hut', does: 'scenery' }, { id: 'open', what: 'the right hut', does: 'scenery' }] }] }, { ...source, read: async key => edits[key]! });
    const at = (id: string, x: number, y: number) => { const part = scene.parts.find(one => one.id === id)!, image = sprites.get(id)!, i = ((y - part.y) * image.w + x - part.x) * 4; return [...image.data.subarray(i, i + 4)]; };
    expect(at('closed', 113, 150)).toEqual([50, 34, 24, 255]);
    expect(at('open', 350, 150)[3]).toBe(0);
  });

  it('draws on what the edge of the picture cut off, for windows that show more', async () => {
    const pillar = block(200, 0, 60, 250, [150, 140, 160]), lamp = disc(60, 6, 18, [250, 200, 90]), edits: Record<string, Rgb> = { plate0: draw([pillar, lamp]), plate1: draw([]), map1: map({ shapes: [pillar], colour: [255, 0, 0] }, { shapes: [lamp], colour: [0, 255, 0] }) };
    const cut = (beyond: boolean) => peel({ picture: 'cave.png', beyond, layers: [{ name: 'things', parts: [{ id: 'pillar', what: 'the pillar up to the ceiling', does: 'solid', solid: true, breaks: 'stone' }, { id: 'lamp', what: 'the lamp at the ceiling', does: 'light' }] }] }, { ...source, read: async key => edits[key]! });
    const { scene, sprites, again } = await cut(true), part = (id: string) => scene.parts.find(one => one.id === id)!, alpha = (id: string, x: number, y: number) => { const image = sprites.get(id)!; return image.data[((y - part(id).y) * image.w + x - part(id).x) * 4 + 3]!; };
    // A tablet shows twenty rows more above this picture. The pillar fills them, and falls to pieces with them.
    expect(part('pillar')).toMatchObject({ y: -20 });
    expect(part('pillar').y + part('pillar').h).toBeGreaterThan(245);
    expect(alpha('pillar', 230, -20)).toBe(255);
    expect(Math.min(...part('pillar').bits!.map(bit => bit.y))).toBe(-20);
    // The lamp fades instead of hanging there twice.
    expect(alpha('lamp', 60, 0)).toBe(255);
    expect(alpha('lamp', 60, part('lamp').y)).toBeLessThan(60);
    expect(off(again, edits.plate0!)).toBeLessThan(0.002);
    expect((await cut(false)).scene.parts.every(one => one.y >= 0)).toBe(true);
  });

  it('says so when a detail far away was taken for part of a thing', async () => {
    const one = structuredClone(list);
    delete one.layers[2]!.parts![1]!.count;
    const { report } = await peel(one, source), apart = { ...source, read: async (key: string) => {
      const got = await source.read(key);
      if (key !== 'map2') return got;
      const data = got.data.slice(); // One coin, and a speck of its colour beside the hero.
      for (let y = 70; y < 110; y++) for (let x = 280; x < 320; x++) data.fill(0, (y * got.w + x) * 3, (y * got.w + x) * 3 + 3);
      for (let y = 180; y < 200; y++) for (let x = 60; x < 80; x++) data.set([0, 255, 0], (y * got.w + x) * 3);
      return { ...got, data };
    } };
    expect(report.join()).not.toContain('far apart');
    expect((await peel(one, apart)).report.join()).toMatch(/coin: came out in places far apart/u);
  });

  it('names what the list has to say better when things are missing', async () => {
    const more = structuredClone(list);
    more.layers[2]!.parts![1]!.count = 3;
    more.layers[2]!.parts!.push({ id: 'key', what: 'a key that is not there' });
    const { report } = await peel(more, source);
    expect(report[0]).toMatch(/^key: missing\./u);
    expect(report[1]).toMatch(/^coin: found 2 of 3\. Say in "what" that all of them are meant/u);
  });
});

describe('edits that moved the scene', () => {
  it('measures how far, and takes it out again', () => {
    const picture = saved.plate0!, back = moved(picture, 1.03, 4, -3), found = drift(picture, back)!;
    expect(found.far).toBeGreaterThan(0.02);
    expect(drift(picture, straighten(back, found))!.far).toBeLessThan(0.004);
    expect(drift(picture, picture)!.far).toBeLessThan(0.0005);
  });

  it('lines a stretched map up with what vanished, and leaves a good one alone', () => {
    const change = delta(saved.plate1!, saved.plate2!), size = { w: Math.round(W / H * 1000), h: 1000 }, good = readMap(saved.map2!, size, 2), bad = readMap(moved(saved.map2!, 1.04, 0, 0), size, 2);
    expect(seat(good, change).off).toBe(0);
    const seated = seat(bad, change);
    expect(seated.off).toBeGreaterThan(0.01);
    const share = (ids: typeof bad) => ids.data.reduce((n, id, i) => n + (Boolean(id) !== Boolean(good.data[i]) ? 1 : 0), 0);
    expect(share(seated.labels)).toBeLessThan(share(bad) / 3);
  });
});
