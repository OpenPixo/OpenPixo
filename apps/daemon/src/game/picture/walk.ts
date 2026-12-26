import { components, count, clamp, expand, grayOf, maskOf, pixels, quantile, resample, type Rgb, type Sprite } from './raster.js';
import { overlay, paint, sprite } from './images.js';
import { shift } from './register.js';

/** Four walking pictures from one figure: a sheet for the image model, and its answer cut and lined up at the head. */
export interface WalkSheet { sheet: Rgb; pad: number; cell: { w: number; h: number }; top: number }

export function walkSheet(figure: Sprite): WalkSheet {
  const pad = Math.round(0.18 * figure.w), cell = { w: figure.w + 2 * pad, h: Math.round(figure.h * 1.18) }, top = Math.floor((cell.h - figure.h) / 2);
  const sheet: Rgb = { w: 2 * cell.w, h: 2 * cell.h, data: new Float32Array(12 * cell.w * cell.h) };
  for (let i = 1; i < sheet.data.length; i += 3) sheet.data[i] = 255;
  for (let k = 0; k < 4; k++) paint(sheet, figure, k % 2 * cell.w + pad, Math.floor(k / 2) * cell.h + top);
  return { sheet, pad, cell, top };
}
export function walkFrames(figure: Sprite, { sheet, pad, cell, top }: WalkSheet, answer: Rgb, u: number): Sprite[] | null {
  const { w, h } = cell, art = resample(answer, sheet, 'lanczos'), still = sprite(w, h), head = top + 0.62 * figure.h, out: Sprite[] = [];
  overlay(still, figure, pad, top);
  const upper = (i: number) => Math.floor(i / w) < head, light = (s: Sprite, i: number) => (s.data[i * 4]! + s.data[i * 4 + 1]! + s.data[i * 4 + 2]!) / 3;
  const anchor = grayOf(cell, i => upper(i) ? still.data[i * 4 + 3]! / 255 * (60 + light(still, i)) : 0);
  for (let k = 0; k < 4; k++) {
    const pose = sprite(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const from = ((Math.floor(k / 2) * h + y) * sheet.w + k % 2 * w + x) * 3, to = (y * w + x) * 4;
      const r = art.data[from]!, g = art.data[from + 1]!, b = art.data[from + 2]!, other = Math.max(r, b);
      pose.data[to] = r; pose.data[to + 1] = Math.min(g, other + 20); pose.data[to + 2] = b;
      pose.data[to + 3] = Math.round(clamp((170 - g + other) / 150, 0, 1) * 255);
    }
    const body = components(maskOf(cell, i => pose.data[i * 4 + 3]! > 127));
    if (body.sizes.length < 2) return null;
    const main = body.sizes.indexOf(Math.max(...body.sizes)), near = expand(maskOf(cell, i => body.data[i] === main), pixels(2 * u));
    for (let i = 0; i < near.data.length; i++) if (!near.data[i]) pose.data[i * 4 + 3] = 0;
    const { dx, dy } = shift(anchor, grayOf(cell, i => upper(i) ? pose.data[i * 4 + 3]! / 255 * (60 + light(pose, i)) : 0)), placed = sprite(w, h);
    overlay(placed, pose, dx, dy);
    const both = maskOf(cell, i => upper(i) && placed.data[i * 4 + 3]! > 200 && still.data[i * 4 + 3]! > 200);
    if (count(both)) for (let c = 0; c < 3; c++) {
      const off: number[] = [];
      both.data.forEach((v, i) => { if (v) off.push(still.data[i * 4 + c]! - placed.data[i * 4 + c]!); });
      const tone = quantile(off, 0.5);
      for (let i = c; i < placed.data.length; i += 4) placed.data[i] = clamp(placed.data[i]! + tone, 0, 255);
    }
    out.push({ w, h: figure.h, data: placed.data.slice(top * w * 4, (top + figure.h) * w * 4) });
  }
  return out;
}
