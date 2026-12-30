import type { GamePictureList } from '@openpixo/contracts';
import { expect, it } from 'vitest';
import { peel } from '../../../src/game/picture/peel.js';
import type { Rgb } from '../../../src/game/picture/raster.js';
import { block, disc, draw, map, type Shape } from './painted.js';

const RED = [255, 0, 0] as const, GREEN = [0, 255, 0] as const;
const PLATE = block(120, 80, 240, 160, [60, 36, 28]);
const cut = (list: GamePictureList, saved: Record<string, Rgb>) => peel(list, { name: 'page', read: async key => { const got = saved[key]; if (!got) throw new Error(`no ${key}`); return got; }, late: async () => null });
const list = (parts: GamePictureList['layers'][number]['parts'], solid = true): GamePictureList => ({ picture: 'page.png', beyond: false, layers: [
  ...parts ? [{ name: 'marks', parts }] : [], { name: 'plates', parts: [{ id: 'plate', what: 'the dark plate', does: 'panel', ...solid ? { solid } : {} }] }] });
/** How much of a sprite shows, in pixels of the picture. */
const area = (sprite: { data: Uint8Array } | undefined) => { let sum = 0; for (let i = 3; i < sprite!.data.length; i += 4) sum += sprite!.data[i]! / 255; return sum; };

// camp-day, 2026-12-30: ticks, smiles and a moon on their cards came out with a bite, because the map had drawn them larger and to one side.
it('cuts a small mark on a plate whole, where the map drew it larger and beside its place', async () => {
  const coin = disc(200, 150, 11, [240, 200, 60]), gem = disc(200, 178, 9, [90, 220, 120]), star = disc(219, 143, 2.6, [240, 200, 60]);
  const got = await cut(list([{ id: 'coin', what: 'the coin with its spark', does: 'panel' }, { id: 'gem', what: 'the gem under it', does: 'panel' }]), {
    plate0: draw([PLATE, coin, gem, star]), plate1: draw([PLATE]), plate2: draw([]),
    map1: map({ shapes: [disc(207, 162, 17, [0, 0, 0])], colour: RED }, { shapes: [disc(204, 190, 12, [0, 0, 0])], colour: GREEN }), map2: map({ shapes: [PLATE], colour: RED }),
  });
  // The spark over the coin has no place on the map and comes along.
  expect(area(got.sprites.get('coin'))).toBeGreaterThan(Math.PI * 121 * 0.95);
  expect(area(got.sprites.get('coin'))).toBeLessThan(Math.PI * 121 * 1.25);
  expect(area(got.sprites.get('gem'))).toBeGreaterThan(Math.PI * 81 * 0.95);
  expect(area(got.sprites.get('gem'))).toBeLessThan(Math.PI * 81 * 1.25);
});

it('takes no ground along that the edit painted in another tone', async () => {
  const darker = (from: Rgb, by: number): Rgb => ({ ...from, data: from.data.map(value => value * by) });
  const empty = draw([]), picture = draw([PLATE]), ground = darker(empty, 0.7);
  // In the picture the ground is darker than in the edit without the plate.
  const plate0: Rgb = { ...picture, data: picture.data.map((value, i) => { const at = Math.floor(i / 3), x = at % picture.w, y = Math.floor(at / picture.w); return PLATE(x, y) ? value : ground.data[i]!; }) };
  const got = await cut(list(undefined), { plate0, plate1: empty, map1: map({ shapes: [PLATE], colour: RED }) }), part = got.scene.parts[0]!;
  expect([part.x, part.y, part.w, part.h].map(Math.round)).toEqual([expect.closeTo(120, -0.5), expect.closeTo(80, -0.5), expect.closeTo(240, -1), expect.closeTo(160, -1)]);
  expect(area(got.sprites.get('plate'))).toBeLessThan(240 * 160 * 1.03);
});

it('lets the shine around a lit plate fade out', async () => {
  const lit = draw([PLATE]);
  const picture: Rgb = { ...lit, data: lit.data.map((value, i) => {
    const at = Math.floor(i / 3), x = at % lit.w, y = Math.floor(at / lit.w), far = Math.hypot(Math.max(120 - x, 0, x - 359), Math.max(80 - y, 0, y - 239));
    return far ? value + ([200, 110, 0][i % 3]! * Math.max(0, 1 - far / 5) ** 1.5) : value;
  }) };
  const got = await cut(list(undefined), { plate0: picture, plate1: draw([]), map1: map({ shapes: [PLATE], colour: RED }) }), part = got.scene.parts[0]!, sprite = got.sprites.get('plate')!;
  const row = Math.round(160 - part.y), shown = (x: number) => { const at = Math.round(x - part.x); return at < 0 ? 0 : sprite.data[(row * sprite.w + at) * 4 + 3]!; };
  expect(shown(130)).toBe(255);
  for (let x = 119; x > 114; x--) expect(shown(x)).toBeGreaterThanOrEqual(shown(x - 1));
  expect(shown(118)).toBeLessThan(200);
  expect(shown(118)).toBeGreaterThan(20);
  expect(shown(115)).toBeLessThan(40);
});
