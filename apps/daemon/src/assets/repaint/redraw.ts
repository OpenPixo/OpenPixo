import { blur, components, enclosed, expand, fade, grayOf, maskOf, pixels, spread, type Gray, type Mask, type Rgb, type Sprite } from '../../game/picture/raster.js';
import { matte } from '../../game/picture/matte.js';
import { change, unlike } from './seat.js';
import type { Colour } from './sheet.js';

/**
 * A part in another shape: the painting itself is taken over, with a new outline where the part has one. Colours
 * cannot tell here what belongs to the part, so areas far smaller than it usually is are left alone.
 */
const STRONG = 24, RIM = 14, PLAIN = 26, SMALL = 0.08;

/** The changed areas with everything that changed at their rim. `typical` is how large the part mostly is, in pixels of the sheet. */
export function redrawnPart(before: Rgb, after: Rgb, areas: Mask, typical: number, unit: number): Mask {
  const near = change(before, after, Math.max(0.7, 1.3 * unit)), other = unlike(before, after, unit), parts = components(areas), least = SMALL * typical * unit * unit;
  // Thin ends of the old shape hang on to it, however long they are.
  const whole = spread({ ...parts, data: parts.data.map(id => parts.sizes[id]! >= least ? id : 0) }, maskOf(before, i => near.data[i]! > STRONG && other.data[i]! > STRONG), before.w + before.h);
  const grown = spread(whole, maskOf(before, i => near.data[i]! > RIM), pixels(4 * unit)), inside = maskOf(before, i => grown.data[i]), gaps = enclosed(inside);
  return maskOf(before, i => inside.data[i] || (gaps.data[i] && gaps.sizes[gaps.data[i]!]! < 60 * unit * unit));
}

/** Takes the tint of the background off an edge: what its strong channels have beyond the others. */
function unspill(data: Float32Array, i: number, plain: Colour): void {
  const strong = plain.map(v => v > 127), most = Math.max(...plain.flatMap((_, c) => strong[c] ? [] : [data[i + c]!])), least = Math.min(...plain.flatMap((_, c) => strong[c] ? [data[i + c]!] : []));
  if (least > most) for (let c = 0; c < 3; c++) if (strong[c]) data[i + c] = data[i + c]! - (least - most);
}
/** The figure with the painted part in it. `own` and both paintings show the same window. */
export function redrawn(own: Sprite, after: Rgb, part: Mask, plain: Colour, unit: number): { image: Sprite; soft: Gray } {
  const { w, h } = own, behind: Rgb = { w, h, data: Float32Array.from({ length: w * h * 3 }, (_, i) => plain[i % 3]!) };
  const support = maskOf(own, i => Math.max(Math.abs(after.data[i * 3]! - plain[0]), Math.abs(after.data[i * 3 + 1]! - plain[1]), Math.abs(after.data[i * 3 + 2]! - plain[2])) > PLAIN);
  const { colour, alpha } = matte(after, behind, support, unit, support), rim = expand(maskOf(support, i => !support.data[i]), pixels(1.5 * unit));
  for (let i = 0; i < w * h; i++) if (rim.data[i]) unspill(colour.data, i * 3, plain);
  const near = blur(grayOf(part, i => part.data[i]!), Math.max(0.5, 0.5 * unit));
  // Soft only towards the figure: the rim fades into the drawing that stays.
  const soft = grayOf(part, i => part.data[i] ? 1 : fade((near.data[i]! - 0.15) / 0.7)), data = own.data.slice();
  for (let i = 0; i < w * h; i++) {
    const t = soft.data[i]!;
    if (!t) continue;
    const a = own.data[i * 4 + 3]! / 255 * (1 - t), b = alpha.data[i]! * t, sum = a + b;
    for (let c = 0; c < 3; c++) data[i * 4 + c] = sum ? Math.round((own.data[i * 4 + c]! * a + colour.data[i * 3 + c]! * b) / sum) : 0;
    data[i * 4 + 3] = Math.round(sum * 255);
  }
  return { image: { w, h, data }, soft };
}
