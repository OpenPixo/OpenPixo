import { blur, components, enclosed, fade, grayOf, maskOf, pixels, shrink, spread, type Gray, type Mask, type Rgb, type Sprite } from '../../game/picture/raster.js';
import type { Dye } from './dye.js';
import { change, unlike } from './seat.js';

/**
 * Which pixels of a figure are the part. `unit` is how many of the figure's own pixels one pixel of the sheet takes:
 * what the image model does not draw exactly is about as large as that.
 */
const CHANGED = 24;
/** Where the part would hardly look different, nothing can be told from the difference. */
const FAINT = 10;

/** Areas that surely changed. Lines are left out: an outline drawn a little differently is no change. */
export function changedAreas(before: Rgb, after: Rgb, unit: number): Mask {
  const near = change(before, after, Math.max(0.7, 1.3 * unit)), wide = change(before, after, Math.max(1, 2.6 * unit)), other = unlike(before, after, unit);
  const core = shrink(maskOf(before, i => near.data[i]! > CHANGED && wide.data[i]! > 0.7 * CHANGED && other.data[i]! > CHANGED), pixels(1.2 * unit)), areas = components(core);
  return maskOf(core, i => areas.data[i] && areas.sizes[areas.data[i]!]! >= Math.max(3, 14 * unit * unit));
}

/**
 * The whole part, once it is known what the edit makes of each colour: a pixel belongs to it when it changed as the
 * dye says rather than staying as it was. That tells the cream cape from the cream wax and the gold clasp beside it,
 * and works for half-transparent pixels too, where every change is small. Values from 0 to 1.
 */
export function dyedPart(own: Sprite, before: Rgb, after: Rgb, areas: Mask, dye: Dye, unit: number): Gray {
  const { w, h } = own, did: Rgb = { w, h, data: new Float32Array(w * h * 3) }, wish: Rgb = { w, h, data: new Float32Array(w * h * 3) };
  for (let i = 0; i < w * h; i++) {
    const a = own.data[i * 4 + 3]! / 255;
    if (!a) continue;
    const to = dye.of(own.data.subarray(i * 4, i * 4 + 3));
    for (let c = 0; c < 3; c++) { did.data[i * 3 + c] = after.data[i * 3 + c]! - before.data[i * 3 + c]!; wish.data[i * 3 + c] = (to[c]! - own.data[i * 4 + c]!) * a; }
  }
  const sigma = Math.max(0.6, unit), was = blur(did, sigma), wanted = blur(wish, sigma);
  const share = grayOf(own, i => {
    if (!own.data[i * 4 + 3]) return 0;
    let along = 0, long = 0, off = 0;
    for (let c = i * 3; c < i * 3 + 3; c++) { along += was.data[c]! * wanted.data[c]!; long += wanted.data[c]! ** 2; }
    const part = along / Math.max(FAINT ** 2, long);
    // Changed another way, it is something else: what moved a little is only darker or lighter there.
    for (let c = i * 3; c < i * 3 + 3; c++) off += (was.data[c]! - part * wanted.data[c]!) ** 2;
    return part - Math.sqrt(off / Math.max(FAINT ** 2, long));
  });
  const like = maskOf(share, i => share.data[i]! > 0.5), reached = spread({ w, h, data: Int32Array.from(areas.data, (v, i) => v & like.data[i]!) }, like, w + h), inside = maskOf(share, i => reached.data[i]);
  // Dark folds and seams inside hardly change and do not tell.
  const gaps = enclosed(inside);
  for (let i = 0; i < inside.data.length; i++) if (gaps.data[i] && gaps.sizes[gaps.data[i]!]! < 60 * unit * unit && own.data[i * 4 + 3]) inside.data[i] = 1;
  const rim = spread({ w, h, data: Int32Array.from(inside.data) }, maskOf(share, i => share.data[i]! > 0.2), pixels(unit));
  return grayOf(share, i => inside.data[i] ? 1 : rim.data[i] ? fade((share.data[i]! - 0.2) / 0.3) : 0);
}

/** The figure with the part in its new colours. Everything else, and all transparency, is what it was. */
export function dyed(own: Sprite, part: Gray, dye: Dye): Sprite {
  const data = own.data.slice();
  for (let i = 0; i < part.data.length; i++) {
    const much = part.data[i]!;
    if (!much || !data[i * 4 + 3]) continue;
    const to = dye.of(own.data.subarray(i * 4, i * 4 + 3));
    for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(own.data[i * 4 + c]! + (to[c]! - own.data[i * 4 + c]!) * much);
  }
  return { ...own, data };
}
