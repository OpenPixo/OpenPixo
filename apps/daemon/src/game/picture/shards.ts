import type { GamePictureCut, GamePicturePart } from '@openpixo/contracts';
import { boxOf, clamp, count, crop, expand, maskOf, pixels, type Mask, type Sprite } from './raster.js';
import { hull } from './outline.js';

/** Broken pieces of a solid thing: long splinters for wood, chunks for stone. The same every time. */
export function shards(image: Sprite, material: NonNullable<GamePicturePart['breaks']>, area: number, u: number): Array<{ sprite: Sprite; cut: GamePictureCut }> {
  const solid: Mask = maskOf(image, i => image.data[i * 4 + 3]), at: number[] = [];
  solid.data.forEach((v, i) => { if (v) at.push(i); });
  const n = Math.min(at.length, Math.floor(clamp(area / (material === 'wood' ? 520 : 860), 3, 11))), { w } = image;
  let seed = 3;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const middles = Array.from({ length: n }, () => { const i = at[Math.floor(random() * at.length)]!; return { x: i % w, y: Math.floor(i / w) }; });
  const [sy, sx] = material !== 'wood' ? [1, 1] : w > image.h ? [0.15, 1] : [1, 0.15], owner = new Int16Array(solid.data.length).fill(-1);
  for (let round = 0; round < 3; round++) {
    const sums = middles.map(() => ({ x: 0, y: 0, n: 0 }));
    for (const i of at) {
      const x = i % w, y = Math.floor(i / w);
      let least = Infinity, best = 0;
      middles.forEach((m, k) => { const far = (y - m.y) ** 2 / sy! + (x - m.x) ** 2 / sx!; if (far < least) { least = far; best = k; } });
      owner[i] = best;
      const sum = sums[best]!; sum.x += x; sum.y += y; sum.n++;
    }
    sums.forEach((sum, k) => { if (sum.n) middles[k] = { x: sum.x / sum.n, y: sum.y / sum.n }; });
  }
  return middles.flatMap((_, k) => {
    const bit = maskOf(image, i => owner[i] === k);
    if (!count(bit)) return [];
    const box = boxOf(bit), sprite = crop(image, box), inside = crop(bit, box), seam = crop(expand(maskOf(image, i => solid.data[i] && !bit.data[i]), pixels(1.5 * u)), box);
    for (let i = 0; i < inside.data.length; i++) {
      if (!inside.data[i]) sprite.data[i * 4 + 3] = 0;
      else if (seam.data[i]) for (let c = i * 4; c < i * 4 + 3; c++) sprite.data[c] = sprite.data[c]! * 0.52;
    }
    return [{ sprite, cut: { ...box, outline: hull(inside) } }];
  });
}
