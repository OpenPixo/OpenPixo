import { describe, expect, it } from 'vitest';
import type { Sprite } from '../../../src/game/picture/raster.js';
import { layOut, SHEET } from '../../../src/assets/repaint/layout.js';
import { planRepaint, takeOver, type RepaintPicture } from '../../../src/assets/repaint/repaint.js';
import { repaintPrompt } from '../../../src/assets/repaint/requests.js';
import { edited, knight, only, packed, SIZE, type Pose } from './knight.js';

const RED = { as: 'deep red wool', redraw: false }, POSES: Pose[] = [{ lean: 0 }, { lean: 6 }, { lean: 12 }, { lean: -5 }, { lean: 9 }];
const named = (images: Sprite[]): RepaintPicture[] => images.map((image, i) => ({ name: `art/knight/walk-${i + 1}.png`, image }));
const pixel = ({ data }: Sprite, i: number) => [...data.subarray(i * 4, i * 4 + 3)];
/** How far the worst of these pixels is from what it should be, leaving out the worst few of a hundred. */
const far = (a: Sprite, b: Sprite, where: number[], part = 0.98) => where.map(i => Math.max(...pixel(a, i).map((v, c) => Math.abs(v - b.data[i * 4 + c]!)))).sort((x, y) => x - y)[Math.floor(part * (where.length - 1))]!;
const clear = ({ data }: Sprite) => data.filter((_, i) => i % 4 === 3);

describe('one part in all pictures of a figure', () => {
  const before = POSES.map(pose => knight(pose)), wanted = POSES.map(pose => knight(pose, { cape: 'red' }));

  it('gives the cape its new colour and leaves wax, sword and clasp of nearly the same colour alone', () => {
    const plan = planRepaint(named(before), RED), { pictures, unsure } = takeOver(plan, edited(plan, wanted), false);
    expect(plan.sheets).toHaveLength(1);
    expect(unsure).toEqual([]);
    for (const [i, pose] of POSES.entries()) {
      expect(far(pictures[i]!, wanted[i]!, only('cape', pose))).toBeLessThan(26);
      // The end of the cape can be seen through, and turns red as well.
      expect(far(pictures[i]!, wanted[i]!, only('smoke', pose), 0.9)).toBeLessThan(40);
      for (const thing of ['wax', 'sword', 'body'] as const) expect(far(pictures[i]!, before[i]!, only(thing, pose), 0.97), `${thing} of picture ${i + 1}`).toBe(0);
      expect(clear(pictures[i]!)).toEqual(clear(before[i]!));
    }
  });

  it('keeps what the model changed elsewhere out of the pictures', () => {
    const plan = planRepaint(named(before), RED), { pictures } = takeOver(plan, edited(plan, POSES.map(pose => knight(pose, { cape: 'red', sash: true }))), false);
    for (const [i, pose] of POSES.entries()) expect(far(pictures[i]!, before[i]!, only('sash', pose), 0.9)).toBe(0);
  });

  it('leaves a picture without the part as it is and says so', () => {
    const poses: Pose[] = [...POSES.slice(0, 3), { lean: 3, cape: false }], own = poses.map(pose => knight(pose)), plan = planRepaint(named(own), RED);
    const { pictures, unsure } = takeOver(plan, edited(plan, poses.map(pose => knight(pose, { cape: 'red' }))), false);
    expect(pictures[3]!.data).toEqual(own[3]!.data);
    expect(unsure).toEqual(['walk-4.png: nothing changed here. Is the part hidden in it?']);
  });

  it('says when nothing changed at all', () => {
    const plan = planRepaint(named(before), RED), { pictures, unsure } = takeOver(plan, edited(plan, before), false);
    expect(pictures.map(one => one.data)).toEqual(before.map(one => one.data));
    expect(unsure).toEqual([expect.stringContaining('Nothing changed in any picture')]);
  });

  it('paints a frame and the same frame in its packed sheet once, and changes both alike', () => {
    const own = [...before, packed(before, 3)], plan = planRepaint(named(own), RED);
    expect(plan.figures).toHaveLength(10);
    expect(new Set(plan.figures.map(one => one.drawing)).size).toBe(5);
    const { pictures } = takeOver(plan, edited(plan, [...wanted, packed(wanted, 3)]), false), again = packed(pictures.slice(0, 5), 3), all = Array.from({ length: again.w * again.h }, (_, i) => i);
    expect(far(pictures[5]!, again, all, 0.995)).toBeLessThan(12);
  });

  it('gives a frame that is done later the colours the others have', () => {
    const plan = planRepaint(named(before.slice(3)), RED), known = before.slice(0, 3).map((one, i) => ({ before: one, after: wanted[i]! }));
    // This time the model mixed another red.
    const other = wanted.slice(3).map(one => ({ ...one, data: one.data.map((v, i) => i % 4 === 0 && v > 90 && one.data[i + 1]! < 60 ? v + 40 : v) }));
    const cape = only('cape', POSES[3]!), alone = takeOver(plan, edited(plan, other), false).pictures[0]!, along = takeOver(plan, edited(plan, other), false, known).pictures[0]!;
    expect(far(along, wanted[3]!, cape, 0.5)).toBeLessThan(far(alone, wanted[3]!, cape, 0.5));
  });
});

describe('a part in another shape', () => {
  const poses: Pose[] = POSES.map(pose => ({ ...pose, hat: 'small' })), before = poses.map(pose => knight(pose)), wide = poses.map(pose => knight(pose, { cape: 'cream', hat: 'wide' }));
  const HAT = { as: 'a wide blue hat', redraw: true };

  it('takes over the new shape with its own outline and nothing below it', () => {
    const plan = planRepaint(named(before), HAT), { pictures } = takeOver(plan, edited(plan, wide), true);
    for (const [i, one] of pictures.entries()) {
      const brim = only('hat', { ...poses[i]!, hat: 'wide' });
      expect(brim.filter(p => one.data[p * 4 + 3]! > 200).length / brim.length).toBeGreaterThan(0.95);
      expect(far(one, wide[i]!, brim, 0.9)).toBeLessThan(40);
      expect(one.data.subarray(62 * SIZE * 4)).toEqual(before[i]!.data.subarray(62 * SIZE * 4));
    }
  });

  it('stays in its own cell of a packed sheet', () => {
    const own = packed(before, 5), plan = planRepaint([{ name: 'art/knight/walk.png', image: own, cell: { w: SIZE, h: SIZE } }], HAT);
    const { pictures: [one] } = takeOver(plan, edited(plan, [packed(wide, 5)]), true);
    // Between the cells nothing was drawn before, and nothing is now.
    for (let cell = 1; cell < 5; cell++) for (let y = 0; y < SIZE; y++) for (const x of [cell * SIZE - 1, cell * SIZE]) expect(one!.data[(y * one!.w + x) * 4 + 3]).toBe(own.data[(y * own.w + x) * 4 + 3]);
  });

  it('is cut from a colour the wish does not name', () => {
    expect(planRepaint(named(before), HAT).plain).not.toEqual([0, 71, 255]);
    expect(planRepaint(named(before), { as: 'a green hood', redraw: true }).plain).not.toEqual([0, 177, 64]);
  });
});

describe('the sheets', () => {
  it('puts 25 frames of a figure on one, and more only when they would get too small', () => {
    const frames = Array.from({ length: 25 }, () => ({ w: 150, h: 130 }));
    expect(layOut(frames)).toHaveLength(1);
    const many = layOut(Array.from({ length: 90 }, () => ({ w: 220, h: 260 })));
    expect(many.length).toBeGreaterThan(1);
    expect(many.flat().map(one => one.of).sort((a, b) => a - b)).toEqual(Array.from({ length: 90 }, (_, i) => i));
    for (const { x, y, w, h } of many.flat()) expect(x >= 0 && y >= 0 && x + w <= SHEET.w && y + h <= SHEET.h).toBe(true);
  });

  it('asks for the part and nothing else', () => {
    const text = repaintPrompt({ part: 'the cape', as: 'deep red wool', redraw: false }, 25);
    expect(text).toContain('the cape becomes deep red wool');
    expect(text).toContain('25 pictures');
    expect(repaintPrompt({ part: 'the hat', as: 'a straw hat', redraw: true }, 1)).toContain('drawn anew');
  });
});
