import sharp from 'sharp';
import { hexRgb } from '../../../assets/ops/iso/layout.js';
import { clamp, columns, join, put, smooth, strip, type Strip } from './pixels.js';

export interface Loop { width: number; height: number; /** Plain RGBA. */ data: Uint8ClampedArray }

/**
 * Paintings side by side as one that goes round without a cut: each runs into the next, and the last into the first,
 * where the two differ least. `haze` is the air in front of it: farther away means paler, softer and less green, so
 * that nothing back there looks like ground one could stand on.
 */
export async function loopPaintings(paintings: readonly Buffer[], height: number, { haze, fade = 0.5 }: { haze?: string | undefined; fade?: number | undefined } = {}): Promise<Loop> {
  const parts: Strip[] = [];
  for (const painting of paintings) {
    const { data, info } = await sharp(painting).toColourspace('srgb').ensureAlpha().resize({ height }).raw().toBuffer({ resolveWithObject: true }), part = strip(info.width, info.height);
    for (let i = 0; i < data.length; i += 4) { const alpha = data[i + 3]!; for (let c = 0; c < 3; c++) part.data[i + c] = data[i + c]! * alpha / 255; part.data[i + 3] = alpha; }
    parts.push(part);
  }
  const shared = Math.min(Math.round(height * 0.44), ...parts.map(part => Math.floor(part.width / 3)));
  const line = parts.reduce((all, part) => join(all, part, shared, 5)), wide = line.width - shared;
  // The end lies over the beginning.
  const turn = join(columns(line, line.width - shared, line.width), columns(line, 0, shared), shared, 5), round = strip(wide, height);
  put(round, turn, 0);
  put(round, columns(line, shared, wide), shared);
  if (haze && fade > 0) hazed(round, hexRgb(haze), fade);
  const data = new Uint8ClampedArray(wide * height * 4);
  for (let i = 0; i < data.length; i += 4) { const alpha = round.data[i + 3]!; if (alpha > 0) { for (let c = 0; c < 3; c++) data[i + c] = round.data[i + c]! * 255 / alpha; data[i + 3] = alpha; } }
  return { width: wide, height, data };
}

function hazed(round: Strip, air: readonly number[], fade: number): void {
  const { width, height, data } = round, sigma = 3 * fade * height / 720;
  const planes = [0, 1, 2, 3].map(c => { const plane = new Float32Array(width * height); for (let i = 0; i < plane.length; i++) plane[i] = data[i * 4 + c]!; return smooth(smooth(plane, width, height, sigma, 'x', true), width, height, sigma, 'y'); });
  for (let i = 0; i < width * height; i++) {
    const thick = clamp(fade * (0.75 + 0.5 * clamp((Math.floor(i / width) / height - 0.35) / 0.65))), alpha = planes[3]![i]!, grey = (planes[0]![i]! + planes[1]![i]! + planes[2]![i]!) / 3;
    for (let c = 0; c < 3; c++) { const calm = planes[c]![i]! + (grey - planes[c]![i]!) * 0.5 * fade; data[i * 4 + c] = calm * (1 - thick) + air[c]! * alpha / 255 * thick; }
    data[i * 4 + 3] = alpha;
  }
}
