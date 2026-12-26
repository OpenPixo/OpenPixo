import type { GamePictureBox } from '@openpixo/contracts';
import { clamp, edges, fade, quantile, resample, type Rgb, type Size } from './raster.js';
import { shift } from './register.js';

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
/** The painted surroundings with the original stage laid back into the middle. */
export function settle(stage: Rgb, answer: Rgb, box: GamePictureBox, u: number): Rgb {
  const art = resample(answer, box, 'lanczos'), x0 = -box.x, y0 = -box.y, { w, h } = stage;
  const middle: Rgb = { w, h, data: new Float32Array(w * h * 3) };
  for (let j = 0; j < h; j++) middle.data.set(art.data.subarray(((y0 + j) * box.w + x0) * 3, ((y0 + j) * box.w + x0 + w) * 3), j * w * 3);
  let { dx, dy } = shift(edges(stage), edges(middle));
  if (Math.max(Math.abs(dx), Math.abs(dy)) >= 0.04 * Math.min(w, h)) dx = dy = 0;
  const at = (x: number, y: number) => (clamp(y - dy, 0, box.h - 1) * box.w + clamp(x - dx, 0, box.w - 1)) * 3;
  const tone = [0, 1, 2].map(c => {
    const off: number[] = [];
    for (let j = 0; j < h; j += 4) for (let i = 0; i < w; i += 4) off.push(stage.data[(j * w + i) * 3 + c]! - art.data[at(x0 + i, y0 + j) + c]!);
    return quantile(off, 0.5);
  });
  const data = new Float32Array(box.w * box.h * 3);
  for (let y = 0, to = 0; y < box.h; y++) for (let x = 0; x < box.w; x++, to += 3) {
    const from = at(x, y), i = x - x0, j = y - y0, own = i >= 0 && j >= 0 && i < w && j < h ? fade(Math.min(i, w - 1 - i, j, h - 1 - j) / (24 * u)) : 0;
    for (let c = 0; c < 3; c++) {
      const value = art.data[from + c]! + tone[c]!;
      data[to + c] = clamp(own ? value + (stage.data[(j * w + i) * 3 + c]! - value) * own : value, 0, 255);
    }
  }
  return { w: box.w, h: box.h, data };
}
