import type { GamePictureBox } from '@openpixo/contracts';
import { carry, clamp, fade, maskOf, type Rgb, type Size } from './raster.js';
import { locate, sampled, type Place } from './register.js';

/** What windows of other shapes show around a picture: as wide as the longest phone, and as high as a tablet, or that phone upright. */
export function wideBox(picture: Size): GamePictureBox {
  const w = Math.max(picture.w, Math.floor(2.2 * picture.h)), h = Math.max(picture.h, Math.round((picture.h > picture.w ? 2.2 : 0.75) * picture.w));
  return { x: 0 - Math.floor((w - picture.w) / 2), y: 0 - Math.floor((h - picture.h) / 2), w, h };
}
/** The empty stage in the middle of a grey canvas of that size. */
export function wideCanvas(stage: Rgb): { canvas: Rgb; box: GamePictureBox } {
  const box = wideBox(stage), { w, h } = box, x = -box.x, y = -box.y;
  const data = new Float32Array(w * h * 3).fill(136);
  for (let j = 0; j < stage.h; j++) data.set(stage.data.subarray(j * stage.w * 3, (j + 1) * stage.w * 3), ((y + j) * w + x) * 3);
  return { canvas: { w, h, data }, box };
}
/**
 * The painted surroundings with the original stage laid back into the middle, and where that lies. An image
 * model seldom keeps the size and shape of such a canvas, so the stage is looked for in what came back. Then it
 * may reach less far than asked for, and the player goes on from there. Null when the stage is not in it.
 */
export function settle(stage: Rgb, answer: Rgb, u: number): { image: Rgb; box: GamePictureBox } | null {
  const { w, h } = stage, asked = wideBox(stage), found = locate(stage, answer, answer.w / asked.w);
  if (!found) return null;
  const kept: Place = { x: [answer.w / asked.w, -asked.x * answer.w / asked.w], y: [answer.h / asked.h, -asked.y * answer.h / asked.h] };
  const apart = (axis: 'x' | 'y', at: number) => Math.abs(found[axis][0] * at + found[axis][1] - kept[axis][0] * at - kept[axis][1]);
  const place = Math.max(apart('x', 0), apart('x', w), apart('y', 0), apart('y', h)) < 1 ? kept : found;
  // How far it reaches on each side of the stage. A strip too narrow to blend is not worth having.
  const side = ([scale, offset]: [number, number], length: number, from: number, all: number, own: number): [number, number] => {
    const low = Math.max(from, Math.round(-offset / scale)), high = Math.min(from + all, Math.round((length - offset) / scale));
    return [low > -24 * u ? 0 : low, high < own + 24 * u ? own : high];
  };
  const [left, right] = side(place.x, answer.w, asked.x, asked.w, w), [top, bottom] = side(place.y, answer.h, asked.y, asked.h, h), box = { x: left, y: top, w: right - left, h: bottom - top };
  if (box.w === w && box.h === h) return null;
  const art = sampled(answer, place, box), own = (i: number) => {
    const x = i % box.w + left, y = Math.floor(i / box.w) + top;
    if (x < 0 || y < 0 || x >= w || y >= h) return { at: -1, part: 0 };
    return { at: y * w + x, part: fade(Math.min(left ? x : Infinity, right > w ? w - 1 - x : Infinity, top ? y : Infinity, bottom > h ? h - 1 - y : Infinity) / (24 * u)) };
  };
  const off = new Float32Array(art.data.length), known = maskOf(box, i => own(i).at >= 0);
  known.data.forEach((v, i) => { if (v) { const { at } = own(i); for (let c = 0; c < 3; c++) off[i * 3 + c] = stage.data[at * 3 + c]! - art.data[i * 3 + c]!; } });
  // It has its own tone. Taken from the stage's edge, and carried on outside.
  const tone = carry({ ...art, data: off }, known, 4 * u), data = new Float32Array(art.data.length);
  for (let i = 0; i < known.data.length; i++) {
    const { at, part } = own(i);
    for (let c = 0; c < 3; c++) {
      const value = art.data[i * 3 + c]! + tone.data[i * 3 + c]!;
      data[i * 3 + c] = clamp(part ? value + (stage.data[at * 3 + c]! - value) * part : value, 0, 255);
    }
  }
  return { image: { w: box.w, h: box.h, data }, box };
}
