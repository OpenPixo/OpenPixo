import type { GamePictureWriting } from '@openpixo/contracts';
import { boxOf, boxesOf, components, count, crop, delta, expand, farFrom, maskOf, middleColour, pixels, resample, retained, spread, type Gray, type Mask, type Rgb } from './raster.js';

/** A mark this large is a thing and no writing: 60 by 60 at a short side of 1000. */
const THING = 3600;

/**
 * Behind a figure or a crowd the edit paints the place anew, with the road they stood on. Patches in the shape of the figures would lie on the old
 * road in pieces (tower-path, 2026-12-30), so what the edit changed around them comes along. Each change comes whole or not at all: a title
 * at the end of the reach would lose half its letters.
 */
function behind(mark: Mask, close: Mask, change: Gray, u: number): Mask | null {
  const things = retained(mark, mark, THING * u * u);
  if (!things.n) return null;
  const reach = spread(things, expand(maskOf(mark, i => close.data[i] || change.data[i]! > 13), Math.round(6 * u)), Math.round(150 * u));
  const strong = components(expand(maskOf(mark, i => change.data[i]! > 40), Math.round(11 * u), Math.round(3 * u))), held = new Float64Array(strong.sizes.length);
  for (let i = 0; i < strong.data.length; i++) if (reach.data[i]) held[strong.data[i]!]!++;
  return maskOf(mark, i => strong.data[i] ? held[strong.data[i]!]! > strong.sizes[strong.data[i]!]! / 2 : reach.data[i]);
}

const hex = (colour: readonly number[]) => '#' + colour.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');

/** Takes live words and numbers out of the picture, and says where they stood and how they looked. */
export function takeWriting(source: Rgb, edits: { erased: Rgb; map: Rgb }, u: number): { clean: Rgb; writing: GamePictureWriting[] } {
  const { w, h } = source, erased = resample(edits.erased, source, 'lanczos'), map = resample(edits.map, source, 'linear'), red = maskOf(source, i => map.data[i * 3]! > 110 && map.data[i * 3]! > Math.max(map.data[i * 3 + 1]!, map.data[i * 3 + 2]!) + 55);
  const marks = retained(red, red, Math.max(1, 2 * u * u)), mark = maskOf(source, i => marks.data[i]);
  if (!marks.n) return { clean: source, writing: [] };
  const change = delta(source, erased), close = expand(mark, Math.round(4 * u)), wide = expand(mark, Math.round(6 * u));
  const region = maskOf(source, i => close.data[i] || (wide.data[i] && change.data[i]! > 5));
  const lines = components(expand(region, Math.round(11 * u), Math.round(2 * u))), writing: GamePictureWriting[] = [];
  for (const [id, box] of boxesOf(lines)) {
    const own = crop(lines, box), art = crop(source, box), after = crop(erased, box), changed = crop(change, box), marked = crop(mark, box), around = crop(region, box);
    const letters = maskOf(box, i => own.data[i] === id && marked.data[i]), stroke = maskOf(box, i => own.data[i] === id && around.data[i]);
    if (!count(letters)) continue;
    let ink: Mask = maskOf(box, i => letters.data[i] && changed.data[i]! > 40);
    if (!count(ink)) ink = letters;
    const tone = middleColour(art, ink), mean = (tone[0] + tone[1] + tone[2]) / 3;
    let fill = maskOf(box, i => ink.data[i] && farFrom(art, i, tone) < 70);
    if (count(fill) < 0.2 * count(ink)) fill = ink;
    const light = (from: Rgb, i: number) => (from.data[i * 3]! + from.data[i * 3 + 1]! + from.data[i * 3 + 2]!) / 3, beside = expand(fill, Math.max(1, Math.round(2 * u)));
    const rim = maskOf(box, i => beside.data[i] && stroke.data[i] && !fill.data[i] && changed.data[i]! > 13 && farFrom(art, i, tone) > 95 && light(art, i) < Math.min(light(after, i) - 10, mean - 90));
    const at = boxOf(stroke);
    writing.push({ x: box.x + at.x, y: box.y + at.y, w: at.w, h: at.h, size: boxOf(fill).h, color: hex(middleColour(art, fill)),
      ...(count(rim) > 0.12 * count(fill) ? { edge: hex(middleColour(art, rim)) } : {}) });
  }
  // An outline, a shadow or the frame of a small bar goes with what was marked: the edit took them away as well.
  const near = spread(marks, maskOf(source, i => close.data[i] || change.data[i]! > 26), Math.round(60 * u)), place = behind(maskOf(source, i => marks.data[i]), close, change, u);
  const along = maskOf(source, i => near.data[i] || place?.data[i]), beside = expand(along, pixels(4 * u));
  const data = source.data.slice();
  for (let i = 0; i < region.data.length; i++) if (region.data[i] || along.data[i] || (beside.data[i] && change.data[i]! > 5)) data.set(erased.data.subarray(i * 3, i * 3 + 3), i * 3);
  return { clean: { w, h, data }, writing };
}
