import type { GamePictureList, GamePictureRole } from '@openpixo/contracts';
import { describe, expect, it } from 'vitest';
import { peel } from '../../../src/game/picture/peel.js';
import type { Rgb } from '../../../src/game/picture/raster.js';
import { block, disc, draw, H, map, source, W } from './painted.js';

type Point = readonly [x: number, y: number];
const MINER: Point = [170, 230], LAMP: Point = [60, 70], CRATE = block(330, 200, 70, 70, [170, 110, 50]);
const miner = disc(...MINER, 26, [210, 180, 140]), lamp = disc(...LAMP, 14, [250, 210, 90]);
/** Warm light around both, and an unlit edit that came back darker and bluer everywhere. */
const warm = (x: number, y: number) => [MINER, LAMP].reduce((sum, [cx, cy]) => sum + 60 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 4200), 0);
const each = (from: Rgb, change: (v: number, c: number, x: number, y: number) => number): Rgb => ({ ...from, data: from.data.map((v, i) => Math.min(255, Math.max(0, change(v, i % 3, Math.floor(i / 3) % from.w, Math.floor(i / 3 / from.w))))) });
const lit = (from: Rgb) => each(from, (v, c, x, y) => v + warm(x, y) * [1, 0.7, 0.2][c]!);
const paint = (...shapes: Array<typeof miner>) => { const all = lit(draw([])), over = draw(shapes), bare = draw([]); return each(all, (v, c, x, y) => { const i = (y * W + x) * 3; return [0, 1, 2].some(k => over.data[i + k] !== bare.data[i + k]) ? over.data[i + c]! : v; }); };
const edits: Record<string, Rgb> = {
  plate0: paint(CRATE, lamp, miner), plate1: paint(), map1: map({ shapes: [miner], colour: [255, 0, 0] }, { shapes: [lamp], colour: [0, 255, 0] }, { shapes: [CRATE], colour: [0, 0, 255] }),
  unlit: each(draw([]), (v, c) => v + [-16, -12, 9][c]!),
};
const cut = (does: GamePictureRole) => {
  const list: GamePictureList = { picture: 'mine.png', beyond: false, layers: [{ name: 'things', parts: [
    { id: 'miner', what: 'the miner with his lit helmet', does, light: 'the warm light around him' }, { id: 'lamp', what: 'the lamp at the ceiling', does: 'light', light: 'the warm light around it' },
    { id: 'crate', what: 'the crate', does: 'solid', solid: true }] }] };
  return peel(list, { ...source, read: async key => edits[key]! });
};
const mean = ({ w, data }: Rgb, x: number, y: number, r = 7) => {
  const sum = [0, 0, 0];
  for (let j = y - r; j <= y + r; j++) for (let i = x - r; i <= x + r; i++) for (let c = 0; c < 3; c++) sum[c]! += data[(j * w + i) * 3 + c]!;
  return sum.map(v => v / (2 * r + 1) ** 2);
};
const apart = (a: number[], b: number[]) => Math.max(...a.map((v, c) => Math.abs(v - b[c]!)));

describe('light that a picture holds', () => {
  it('keeps the tone of the picture where no lamp shines, also behind what stood there', async () => {
    const { stage, again } = await cut('player'), clean = edits.plate0!;
    expect(apart(mean(stage, 440, 60), mean(clean, 440, 60))).toBeLessThan(3);
    // Behind the crate, that the game may break.
    expect(apart(mean(stage, 365, 235), mean(edits.plate1!, 365, 235))).toBeLessThan(4);
    // No darker ring around the miner.
    for (const [x, y] of [[170, 197], [204, 230], [136, 230]] as const) expect(apart(mean(again, x, y, 2), mean(clean, x, y, 2))).toBeLessThan(12);
  });

  it('leaves the light of a hanging lamp where it is when the miner carries his own away', async () => {
    const { lights, scene } = await cut('player'), at = (id: string, [x, y]: Point) => {
      const light = lights.find(one => one.id === id), i = light ? (y - light.box.y) * light.box.w + x - light.box.x : 0;
      return light && x >= light.box.x && y >= light.box.y && x < light.box.x + light.box.w && y < light.box.y + light.box.h ? light.strength.data[i]! : 0;
    };
    expect(scene.lights.map(light => light.id).sort()).toEqual(['lamp', 'miner']);
    // Halfway between them, and beside each one.
    expect(at('lamp', [105, 140])).toBeGreaterThan(at('miner', [105, 140]));
    expect(at('miner', [180, 270])).toBeGreaterThan(at('lamp', [180, 270]));
  });

  it('lets light go on past the edge of the picture and fade there', async () => {
    const { lights, rest } = await cut('player'), { box, strength } = lights.find(light => light.id === 'lamp')!, row = (70 - box.y) * box.w;
    expect(box.x).toBeLessThan(-20);
    expect(strength.data[row]!).toBeLessThan(0.02);
    let step = 0;
    for (let i = 1; i < -box.x + 30; i++) step = Math.max(step, Math.abs(strength.data[row + i]! - strength.data[row + i - 1]!));
    expect(step).toBeLessThan(0.02);
    // The player lays this one on by its middle.
    expect(rest!.w - W).toBe(rest!.h - H);
    expect(rest!.w).toBeGreaterThan(W);
  });
});
