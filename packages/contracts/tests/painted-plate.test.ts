import { describe, expect, it } from 'vitest';
import { measurePaintedPlate, type PlatePixels } from '../src/api/painted-plate.js';

type Colour = readonly [number, number, number];
const WOOD: Colour = [70, 40, 25], GOLD: Colour = [240, 170, 50], DARK: Colour = [30, 15, 8];

/** A picture by a rule: the colour of each pixel, or null where nothing is painted. */
function paint(width: number, height: number, colour: (x: number, y: number) => Colour | null): PlatePixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const c = colour(x, y); if (c) data.set([...c, 255], (y * width + x) * 4); }
  return { width, height, data };
}
/** How deep a pixel lies in a box with round corners. */
const depth = (x: number, y: number, w: number, h: number, round: number): number => {
  const dx = Math.max(round - x, x - (w - 1 - round), 0), dy = Math.max(round - y, y - (h - 1 - round), 0);
  return dx && dy ? round - Math.hypot(dx, dy) : Math.min(x, y, w - 1 - x, h - 1 - y) + (round ? 0 : 1);
};
const grain = (x: number, y: number): Colour => { const by = ((x * 7 + y * 31) % 11) - 5; return [WOOD[0] + by, WOOD[1] + by, WOOD[2] + by]; };
/** The HUD pill of the camp game: a dark rim, a golden line, wood. */
const pill = (x: number, y: number): Colour | null => { const in_ = depth(x, y, 246, 70, 35); return in_ < 0 ? null : in_ < 5 ? DARK : in_ < 10 ? GOLD : grain(x, y); };

describe('the free middle of a painted plate', () => {
  it('ends where the frame begins', () => {
    const { room } = measurePaintedPlate(paint(246, 70, pill))!;
    expect(room.top).toBeGreaterThanOrEqual(10); expect(room.top).toBeLessThanOrEqual(14);
    expect(room.bottom).toBeGreaterThanOrEqual(10); expect(room.bottom).toBeLessThanOrEqual(14);
    // Words as high as the middle of the pill touch its round end nowhere.
    for (const y of [22, 35, 48]) for (const x of [room.left, 245 - room.right]) expect(depth(x, y, 246, 70, 35)).toBeGreaterThanOrEqual(10);
    expect(room.left).toBeLessThan(30);
  });

  it('keeps round ends from being stretched', () => {
    const { corners } = measurePaintedPlate(paint(246, 70, pill))!;
    for (const side of [corners.left, corners.right]) { expect(side).toBeGreaterThan(18); expect(side).toBeLessThan(60); }
  });

  it('does not count what is transparent around it as room', () => {
    const { room } = measurePaintedPlate(paint(256, 256, (x, y) => (x >= 5 && x < 251 && y >= 90 && y < 160 ? pill(x - 5, y - 90) : null)))!;
    expect(room.top).toBeGreaterThanOrEqual(100); expect(room.top).toBeLessThanOrEqual(105); expect(room.left).toBeGreaterThanOrEqual(15);
  });

  it('looks past the gaps of a board made of planks', () => {
    const { room } = measurePaintedPlate(paint(200, 240, (x, y) => (depth(x, y, 200, 240, 12) < 0 ? null : depth(x, y, 200, 240, 12) < 8 ? DARK : y % 60 < 4 ? DARK : grain(x, y))))!;
    expect(room.top).toBeLessThan(16); expect(room.bottom).toBeLessThan(16); expect(room.left).toBeLessThan(14);
  });

  it('finds the box inside a speech bubble', () => {
    const { room } = measurePaintedPlate(paint(240, 180, (x, y) => { const at = Math.hypot((x - 120) / 120, (y - 90) / 90); return at > 1 ? null : at > 0.93 ? DARK : [250, 235, 205]; }))!;
    for (const [x, y] of [[room.left, 90], [239 - room.right, 90], [120, room.top], [120, 179 - room.bottom]] as const) expect(Math.hypot((x - 120) / 120, (y - 90) / 90)).toBeLessThan(0.94);
    expect((240 - room.left - room.right) * (180 - room.top - room.bottom)).toBeGreaterThan(240 * 180 * 0.35);
  });

  it('says nothing of a picture that is no plate', () => {
    expect(measurePaintedPlate(paint(120, 120, (x, y) => { const in_ = depth(x, y, 120, 120, 60); return in_ < 0 ? null : in_ < 8 ? GOLD : Math.abs(x - 60) > 10 && Math.abs(x - 60) < 26 && Math.abs(y - 60) < 30 ? [255, 255, 255] : WOOD; }))).toBeNull();
    expect(measurePaintedPlate(paint(120, 120, (x, y) => ((x >> 3) + (y >> 3)) % 2 ? GOLD : DARK))).toBeNull();
    expect(measurePaintedPlate(paint(8, 4, () => WOOD))).toBeNull();
    expect(measurePaintedPlate(paint(100, 100, () => null))).toBeNull();
  });
});
