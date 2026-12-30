import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const BEHIND = pathToFileURL(path.resolve(import.meta.dirname, '../../../game-sdk/openpixo-picture/phaser/behind.ts')).href;
type Colour = readonly [number, number, number];
/** 400 by 300: `above` down to row 200, then a counter with grain. */
function backdrop(above: (x: number, y: number) => Colour, below: (x: number, y: number) => Colour): Uint8Array {
  const data = new Uint8Array(400 * 300 * 4);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) data.set([...(y < 200 ? above(x, y) : below(x, y)), 255], (y * 400 + x) * 4);
  return data;
}
const edge = async (pixels: Uint8Array, box: { x: number; y: number; w: number; h: number }): Promise<number | null> => (await import(BEHIND) as { edgeRow(pixels: Uint8Array, width: number, height: number, from: typeof box): number | null }).edgeRow(pixels, 400, 300, box);
const wood = (x: number, y: number): Colour => [200 + (x * 7 + y * 13) % 9, 150, 90], night = (x: number, y: number): Colour => (Math.hypot(x % 60 - 30, y % 70 - 30) < 12 ? [250, 210, 120] : [40, 40, 110]);

// A dessert van, 2026-12-30: the keeper's new poses were put over the window sill, with the line where they were cut off.
describe('the edge a painted figure ends at', () => {
  it('is where the counter begins, also when the hands of the figure reach over it', async () => {
    expect(await edge(backdrop(night, wood), { x: 120, y: 60, w: 160, h: 152 })).toBe(200);
  });
  it('is not found on open ground', async () => {
    expect(await edge(backdrop((x, y) => [60, 120 + (x + y) % 7, 60], (x, y) => [60, 122 + (x + y) % 7, 60]), { x: 120, y: 60, w: 160, h: 152 })).toBeNull();
  });
  it('is no line that is only under a part of the figure', async () => {
    expect(await edge(backdrop(night, (x, y) => (x < 200 ? wood(x, y) : [40, 40, 110])), { x: 120, y: 60, w: 160, h: 152 })).toBeNull();
  });
});
