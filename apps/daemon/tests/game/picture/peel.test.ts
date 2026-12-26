import { describe, expect, it } from 'vitest';
import { peel } from '../../../src/game/picture/peel.js';
import { delta, type Rgb } from '../../../src/game/picture/raster.js';
import { drift, seat, straighten } from '../../../src/game/picture/register.js';
import { readMap } from '../../../src/game/picture/segment.js';
import { draw, H, list, moved, saved, source, W } from './painted.js';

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
