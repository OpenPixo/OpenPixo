import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { clamp, type Box, type Rgb, type Size, type Sprite } from './raster.js';

const PIXEL_LIMIT = 64_000_000;

/** Read into memory first: sharp keeps a file it opened by path locked on Windows. */
export async function readRgb(file: string): Promise<Rgb> {
  const { data, info } = await sharp(await readFile(file), { limitInputPixels: PIXEL_LIMIT }).flatten({ background: '#000' })
    .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: Float32Array.from(data) };
}
const bytes = (data: Float32Array) => Uint8Array.from(data, value => Math.round(clamp(value, 0, 255)));

export async function writeRgb(file: string, { w, h, data }: Rgb): Promise<void> {
  const raw = sharp(bytes(data), { raw: { width: w, height: h, channels: 3 } });
  await writeFile(file, await (/\.jpe?g$/iu.test(file) ? raw.jpeg({ quality: 90 }) : raw.png()).toBuffer());
}
export async function writeSprite(file: string, { w, h, data }: Sprite): Promise<void> {
  await writeFile(file, await sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer());
}

export const sprite = (w: number, h: number): Sprite => ({ w, h, data: new Uint8Array(w * h * 4) });
/** The part of a sprite's window that lies on a stage of this size. */
function overlap(stage: Size, part: Size, x: number, y: number): Box {
  const left = Math.max(0, x), top = Math.max(0, y);
  return { x: left, y: top, w: Math.min(stage.w, x + part.w) - left, h: Math.min(stage.h, y + part.h) - top };
}
/** Draws a sprite over an opaque picture. */
export function paint(stage: Rgb, part: Sprite, x: number, y: number): void {
  const seen = overlap(stage, part, x, y);
  for (let j = seen.y; j < seen.y + seen.h; j++) for (let i = seen.x; i < seen.x + seen.w; i++) {
    const from = ((j - y) * part.w + i - x) * 4, to = (j * stage.w + i) * 3, a = part.data[from + 3]! / 255;
    if (a) for (let c = 0; c < 3; c++) stage.data[to + c] = stage.data[to + c]! * (1 - a) + part.data[from + c]! * a;
  }
}
/** Draws a sprite over another transparent one. */
export function overlay(under: Sprite, part: Sprite, x: number, y: number): void {
  const seen = overlap(under, part, x, y);
  for (let j = seen.y; j < seen.y + seen.h; j++) for (let i = seen.x; i < seen.x + seen.w; i++) {
    const from = ((j - y) * part.w + i - x) * 4, to = (j * under.w + i) * 4, a = part.data[from + 3]! / 255, b = under.data[to + 3]! / 255 * (1 - a), sum = a + b;
    if (!sum) continue;
    for (let c = 0; c < 3; c++) under.data[to + c] = Math.round((part.data[from + c]! * a + under.data[to + c]! * b) / sum);
    under.data[to + 3] = Math.round(sum * 255);
  }
}
