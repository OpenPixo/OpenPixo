import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { inProject } from '../files.js';

const MOST_BYTES = 64 * 1024 * 1024, MOST_PIXELS = 40_000_000;

/** A painting in memory: its brightness, and its colours in Lab, where equal steps look equally different. */
export interface Painting { width: number; height: number; /** 0 to 255. */ gray: Float32Array; lab: Float32Array; hash: string; file: string; data: Buffer }

export async function readPainting(projectDir: string, file: string): Promise<Painting> {
  const data = await readFile(inProject(projectDir, file)).catch(() => null);
  if (!data) throw new Error(`"over" names ${file}, which is not there`);
  if (data.length > MOST_BYTES) throw new Error(`${file} is too large for this`);
  const { data: rgb, info: { width, height } } = await sharp(data, { limitInputPixels: MOST_PIXELS }).flatten({ background: '#000000' }).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const gray = new Float32Array(width * height), lab = new Float32Array(width * height * 3), step = rgb.length / (width * height);
  for (let i = 0; i < gray.length; i++) {
    const [r, g, b] = step < 3 ? [rgb[i * step]!, rgb[i * step]!, rgb[i * step]!] : [rgb[i * step]!, rgb[i * step + 1]!, rgb[i * step + 2]!];
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!, fx = root((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.9505), fy = root(0.2126 * lr + 0.7152 * lg + 0.0722 * lb), fz = root((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.089);
    lab[i * 3] = 116 * fy - 16; lab[i * 3 + 1] = 500 * (fx - fy); lab[i * 3 + 2] = 200 * (fy - fz);
  }
  return { width, height, gray, lab, hash: createHash('sha256').update(data).digest('hex').slice(0, 16), file, data };
}
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4);
const root = (v: number) => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;

/** One value of a picture between its pixels, or NaN outside of it. */
export function sample(plane: Float32Array, width: number, height: number, x: number, y: number, channels = 1, channel = 0): number {
  const px = x - 0.5, py = y - 0.5;
  if (px < 0 || py < 0 || px > width - 1 || py > height - 1) return NaN;
  const i = Math.min(Math.floor(px), width - 2), j = Math.min(Math.floor(py), height - 2), a = px - i, b = py - j, at = (j * width + i) * channels + channel, down = width * channels;
  return (plane[at]! * (1 - a) + plane[at + channels]! * a) * (1 - b) + (plane[at + down]! * (1 - a) + plane[at + down + channels]! * a) * b;
}

/** A running mean over `2 * reach + 1` values along one axis. What is NaN does not count. */
export function smoothed(plane: Float32Array, width: number, height: number, reach: number, down: boolean): Float32Array {
  const out = new Float32Array(plane.length), lines = down ? width : height, long = down ? height : width, step = down ? width : 1;
  for (let line = 0; line < lines; line++) {
    const first = down ? line : line * width;
    let sum = 0, count = 0;
    const add = (n: number, by: 1 | -1) => { if (n < 0 || n >= long) return; const v = plane[first + n * step]!; if (v === v) { sum += v * by; count += by; } };
    for (let n = 0; n < reach; n++) add(n, 1);
    for (let n = 0; n < long; n++) { add(n + reach, 1); add(n - reach - 1, -1); out[first + n * step] = count ? sum / count : NaN; }
  }
  return out;
}

export function median(values: ArrayLike<number>): number {
  const sorted = Float64Array.from(values).sort();
  return sorted.length ? sorted.length % 2 ? sorted[sorted.length >> 1]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2 : 0;
}
