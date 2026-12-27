import { describe, expect, it } from 'vitest';
import { settle, wideBox } from '../../../src/game/picture/beyond.js';
import { peel } from '../../../src/game/picture/peel.js';
import { delta, type Rgb } from '../../../src/game/picture/raster.js';
import { sampled } from '../../../src/game/picture/register.js';
import { draw, H, list, source, W } from './painted.js';

const U = H / 1000, stage = draw([]);
const off = (a: Rgb, b: Rgb, over = 24) => delta(a, b).data.reduce((n, v) => n + (v > over ? 1 : 0), 0) / (a.w * a.h);
/** The wider scene as an image model returns it: in its own size, with the stage at another scale and place. */
const answer = (w: number, h: number, scale: [number, number], left: number, top: number, tone = 0): Rgb => {
  const box = { x: Math.floor(-left / scale[0]) - 2, y: Math.floor(-top / scale[1]) - 2, w: Math.ceil(w / scale[0]) + 6, h: Math.ceil(h / scale[1]) + 6 }, all = draw([], box);
  const back = sampled(all, { x: [1 / scale[0], -left / scale[0] - box.x], y: [1 / scale[1], -top / scale[1] - box.y] }, { x: 0, y: 0, w, h });
  return { ...back, data: back.data.map((v, i) => i % 3 === 2 ? v + tone : v) };
};

describe('scenery painted on beyond the picture', () => {
  it('finds the stage in an answer of another size and shape, and lines it up', () => {
    // Asked for 704 by 360. Came back wider and lower, stretched more upright than across, and a little bluer.
    const settled = settle(stage, answer(790, 380, [1.16, 1.2], 125, 14, 12), U)!, { x, y, w, h } = settled.box;
    expect([x + 108, y + 12, x + w - (790 - 125) / 1.16, y + h - H].map(v => Math.abs(v) < 3)).toEqual([true, true, true, true]);
    expect(off(settled.image, draw([], settled.box))).toBeLessThan(0.02);
    // The stage itself is untouched.
    const at = ((100 - y) * w + 240 - x) * 3;
    expect([...settled.image.data.subarray(at, at + 3)]).toEqual([...stage.data.subarray((100 * W + 240) * 3, (100 * W + 240) * 3 + 3)]);
  });

  it('never reaches further than asked for', () => {
    const { x, y, w, h } = settle(stage, answer(1000, 700, [1, 1], 260, 190), U)!.box;
    expect({ x, y, w, h }).toEqual(wideBox(stage));
  });

  it('leaves out an answer that shows another scene, and says so', async () => {
    const other: Rgb = { w: 704, h: 360, data: Float32Array.from({ length: 704 * 360 * 3 }, (_, i) => { const x = Math.floor(i / 3) % 704, y = Math.floor(i / 3 / 704); return 128 + 90 * Math.sin(x / 13) * Math.cos(y / 17); }) };
    expect(settle(stage, other, U)).toBeNull();
    const cut = await peel(list, { ...source, late: async () => other });
    expect(cut.beyond).toBeUndefined();
    expect(cut.scene.beyond).toBeUndefined();
    expect(cut.report.join()).toMatch(/^beyond: the scenery that came back does not go on from the picture/u);
  });
});
