import { describe, expect, it } from 'vitest';
import type { Rgb } from '../../../src/game/picture/raster.js';
import { takeWriting } from '../../../src/game/picture/writing.js';
import { block, disc, draw, H, map, W } from './painted.js';

const u = Math.min(W, H) / 1000, RED = [255, 0, 0] as const, SAND = [215, 170, 100] as const;
/** Pixels of these rows that are not as in the other picture. */
const unlike = (a: Rgb, b: Rgb, from: number, to: number) => {
  let n = 0;
  for (let i = from * W * 3; i < to * W * 3; i += 3) if (Math.abs(a.data[i]! - b.data[i]!) > 13 || Math.abs(a.data[i + 1]! - b.data[i + 1]!) > 13 || Math.abs(a.data[i + 2]! - b.data[i + 2]!) > 13) n++;
  return n;
};

/** Letters side by side. A single mark as large as a word would be a thing. */
const word = (x: number, y: number, n: number, colour: readonly [number, number, number]) => Array.from({ length: n }, (_, i) => block(x + i * 10, y, 8, 16, colour));

describe('taking out what the game draws itself', () => {
  // tower-path, 2026-12-30: ten orcs stood on the road. The edit without them had two narrow roads, and the map showed both with scraps of the old one.
  const crowd = [80, 240, 400].map(x => disc(x, 180, 30, [70, 150, 60])), title = [block(170, 12, 60, 24, [255, 240, 200]), block(236, 12, 60, 24, [255, 240, 200])];
  const picture = draw([block(0, 150, W, 60, SAND), ...crowd, ...title]), erased = draw([block(0, 150, W, 22, SAND), block(0, 188, W, 22, SAND)]), marks = map({ shapes: crowd, colour: RED });

  it('takes the place behind a crowd as the edit painted it, not in pieces', () => {
    const { clean } = takeWriting(picture, { erased, map: marks }, u);
    expect(unlike(picture, erased, 140, 220)).toBeGreaterThan(5_000);
    expect(unlike(clean, erased, 140, 220)).toBe(0);
  });

  it('tells two close lines on a plate apart, and leaves a letter with its dot', () => {
    // camp-day, 2026-12-30: 食物 over 46/100 came as one word of twice the height.
    const PLATE = block(100, 60, 120, 60, [70, 45, 30]), ink = [250, 240, 205] as const, name = [block(130, 70, 18, 14, ink), block(152, 70, 18, 14, ink)], value = [block(120, 88, 8, 12, ink), block(132, 88, 8, 12, ink), block(144, 88, 40, 12, ink)];
    const dotted = [block(310, 70, 8, 2, ink), block(308, 74, 12, 14, ink)], all = [...name, ...value, ...dotted];
    const { writing } = takeWriting(draw([PLATE, ...all]), { erased: draw([PLATE]), map: map({ shapes: all, colour: RED }) }, u);
    expect(writing.map(({ size }) => size).sort((a, b) => a - b)).toEqual([12, 14, 18]);
  });

  it('does not count a picture beside the words among them when only the map marked it', () => {
    const PLATE = block(100, 60, 200, 40, [240, 225, 190]), icon = block(110, 68, 18, 20, [150, 100, 50]), words = word(132, 70, 8, [60, 40, 30]);
    const { writing } = takeWriting(draw([PLATE, icon, ...words]), { erased: draw([PLATE, icon]), map: map({ shapes: [icon, ...words], colour: RED }) }, u);
    expect(writing).toHaveLength(1);
    expect(writing[0]!.x).toBeGreaterThan(128);
  });

  it('leaves the picture beside the words whole, although the map reaches over it and the edit drew it a pixel aside', () => {
    // camp-day, 2026-12-30: ticks and smiles beside the words came back with a bite out of them.
    const PLATE = block(100, 60, 200, 40, [70, 45, 30]), icon = (dx: number) => disc(121 + dx, 78, 9, [230, 180, 40]), words = [...word(134, 70, 3, [250, 240, 205]), ...word(164, 70, 3, [240, 120, 90])];
    const picture = draw([PLATE, icon(0), ...words]), marks = map({ shapes: word(120, 70, 7, [1, 1, 1]), colour: RED });
    const { clean } = takeWriting(picture, { erased: draw([PLATE, icon(1)]), map: marks }, u);
    expect(unlike(clean, draw([PLATE, icon(0)]), 60, 100)).toBe(0);
  });

  it('keeps a title far from it whole, although the edit lost it', () => {
    expect(unlike(takeWriting(picture, { erased, map: marks }, u).clean, picture, 0, 60)).toBe(0);
  });
});
