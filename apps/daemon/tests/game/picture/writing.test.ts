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

describe('taking out what the game draws itself', () => {
  // tower-path, 2026-12-30: ten orcs stood on the road. The edit without them had two narrow roads, and the map showed both with scraps of the old one.
  const crowd = [80, 240, 400].map(x => disc(x, 180, 30, [70, 150, 60])), title = [block(170, 12, 60, 24, [255, 240, 200]), block(236, 12, 60, 24, [255, 240, 200])];
  const picture = draw([block(0, 150, W, 60, SAND), ...crowd, ...title]), erased = draw([block(0, 150, W, 22, SAND), block(0, 188, W, 22, SAND)]), marks = map({ shapes: crowd, colour: RED });

  it('takes the place behind a crowd as the edit painted it, not in pieces', () => {
    const { clean } = takeWriting(picture, { erased, map: marks }, u);
    expect(unlike(picture, erased, 140, 220)).toBeGreaterThan(5_000);
    expect(unlike(clean, erased, 140, 220)).toBe(0);
  });

  it('keeps a title far from it whole, although the edit lost it', () => {
    expect(unlike(takeWriting(picture, { erased, map: marks }, u).clean, picture, 0, 60)).toBe(0);
  });
});
