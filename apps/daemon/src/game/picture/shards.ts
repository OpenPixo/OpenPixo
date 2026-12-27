import type { GamePictureCut } from '@openpixo/contracts';
import { boxOf, clamp, count, crop, fade, grayOf, maskOf, type Gray, type Ids, type Mask, type Sprite } from './raster.js';
import { fracture, type Fracture, type Material } from './fracture.js';
import { hull } from './outline.js';

/** Broken pieces of a solid thing: long splinters for wood, chunks for stone. The same every time. */
export function shards(image: Sprite, material: Material, area: number, u: number): Array<{ sprite: Sprite; cut: GamePictureCut }> {
  const solid: Mask = maskOf(image, i => image.data[i * 4 + 3]);
  const n = Math.min(count(solid), Math.floor(clamp(area / (material === 'wood' ? 950 : 1100), 3, 11)));
  if (!n) return [];
  const broken = fracture(image, solid, material, n, u), face = paintBreaks(image, solid, broken, material, u), most = Math.max(...new Set(broken.owner.data));
  return Array.from({ length: most }, (_, k) => {
    const bit = maskOf(image, i => broken.owner.data[i] === k + 1), box = boxOf(bit), sprite = crop(face, box), inside = crop(bit, box);
    for (let i = 0; i < inside.data.length; i++) if (!inside.data[i]) sprite.data[i * 4 + 3] = 0;
    return { sprite, cut: { ...box, outline: hull(inside) } };
  });
}

/** How far each pixel is from the next piece, up to `most`. The rim of the thing itself does not count. */
function depth({ w, h, data }: Ids, most: number): Gray {
  const far = new Float32Array(w * h).fill(most);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, id = data[i]!;
    if (id && ((x && data[i - 1] && data[i - 1] !== id) || (x < w - 1 && data[i + 1] && data[i + 1] !== id) || (y && data[i - w] && data[i - w] !== id) || (y < h - 1 && data[i + w] && data[i + w] !== id))) far[i] = 0;
  }
  const near = (i: number, x: number, y: number, dx: number, dy: number) => {
    if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) far[i] = Math.min(far[i]!, far[i + dy * w + dx]! + (dx && dy ? 1.41 : 1));
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (const [dx, dy] of [[-1, 0], [0, -1], [-1, -1], [1, -1]] as const) near(y * w + x, x, y, dx, dy);
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]] as const) near(y * w + x, x, y, dx, dy);
  return { w, h, data: far };
}

/**
 * The broken edge as the picture's painter would do it: a line in the thing's own darkest colour, of uneven
 * width, as strong as the outline the thing itself has, and behind it the fresh break, light where it faces
 * up and dark where it faces down.
 */
function paintBreaks(image: Sprite, solid: Mask, { owner, lines, rough }: Fracture, material: Material, u: number): Sprite {
  const { w, h } = image, far = depth(owner, 14 * u), data = image.data.slice(), ink = tone(image, solid, 0.03), lit = tone(image, solid, 0.93), drawn = 0.3 + 0.58 * outlined(image, u), wood = material === 'wood';
  // A piece that parts at a painted joint has its edge already.
  const joint = grayOf(image, i => far.data[i]! < 2 * u ? lines.data[i]! : 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, d = far.data[i]!;
    if (!owner.data[i] || d >= 10 * u) continue;
    const at = (dx: number, dy: number) => far.data[clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)]!;
    const gx = at(-2, 0) - at(2, 0), gy = at(0, -2) - at(0, 2), length = Math.hypot(gx, gy) || 1, up = (-gy - 0.5 * gx) / length;
    let seam = 0;
    const r = Math.round(3 * u);
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] as const) if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) seam = Math.max(seam, joint.data[(y + dy) * w + x + dx]!);
    const line = u * (0.9 + 1.5 * rough.data[i]!), wide = line + u * (wood ? 1.5 + 5 * rough.data[i]! : 1 + 5.5 * rough.data[i]!) * (1 - 0.8 * seam);
    const dark = drawn * fade((line + 0.7 - d) / 1.1), fresh = fade((wide + 0.5 - d) / 1.2);
    // Lighter by at most 60, the same for every colour, or a dark board would turn green.
    const most = Math.max(1, ...lit.map((v, c) => v - image.data[i * 4 + c]!)), gain = Math.min(0.6, 60 / most);
    for (let c = 0; c < 3; c++) {
      const own = image.data[i * 4 + c]!, broken = wood || up > 0.1 ? own + Math.max(0, lit[c]! - own) * gain : own + (ink[c]! - own) * 0.32;
      const value = own + (broken - own) * fresh;
      data[i * 4 + c] = Math.round(value + (ink[c]! - value) * dark);
    }
  }
  return { ...image, data };
}
/** Whether the thing is drawn with a dark outline, 0 to 1: its rim beside the colours further in. */
function outlined({ w, h, data }: Sprite, u: number): number {
  const full = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && data[(y * w + x) * 4 + 3]! > 200;
  const inside = (x: number, y: number, r: number) => full(x, y) && full(x - r, y) && full(x + r, y) && full(x, y - r) && full(x, y + r);
  const near = Math.max(1, Math.round(2 * u)), deep = Math.max(3, Math.round(6 * u)), sum = [0, 0], n = [0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (full(x, y)) {
    const part = inside(x, y, deep) ? 1 : inside(x, y, near) ? -1 : 0, i = (y * w + x) * 4;
    if (part >= 0) { sum[part]! += data[i]! + data[i + 1]! + data[i + 2]!; n[part]!++; }
  }
  // A plain painted thing keeps more than four fifths of its light up to the rim, a drawn one about half.
  return n[0] && n[1] ? fade((0.9 - sum[0]! / n[0] / Math.max(1, sum[1]! / n[1])) / 0.3) : 0;
}
/** The colour at this place between the thing's darkest and lightest. */
function tone(image: Sprite, solid: Mask, part: number): [number, number, number] {
  const seen: Array<[light: number, at: number]> = [];
  for (let i = 0; i < solid.data.length; i++) if (image.data[i * 4 + 3]! > 200) seen.push([image.data[i * 4]! + image.data[i * 4 + 1]! + image.data[i * 4 + 2]!, i]);
  if (!seen.length) return [0, 0, 0];
  seen.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const middle = Math.floor(seen.length * part), some = seen.slice(Math.max(0, middle - Math.ceil(seen.length * 0.02)), middle + Math.ceil(seen.length * 0.02));
  return [0, 1, 2].map(c => some.reduce((sum, [, i]) => sum + image.data[i * 4 + c]!, 0) / some.length) as [number, number, number];
}
