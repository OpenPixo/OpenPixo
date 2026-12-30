// SPDX-License-Identifier: Apache-2.0
/** Somebody who stands behind a counter, a sill or a wall is painted only down to its edge. This keeps them behind it in every pose. */
import type { Picture } from './picture.js';
import type { Box, Image } from './types.js';

const { abs, ceil, floor, max, min, round } = Math;

/** The row of the backdrop where the edge begins that the painted figure ends at. Null when nothing straight lies there. */
export function edgeRow(pixels: ArrayLike<number>, width: number, height: number, from: Box): number | null {
  const left = max(0, round(from.x + from.w * 0.1)), right = min(width, round(from.x + from.w * 0.9)), first = max(2, floor(from.y + from.h * 0.8)), last = min(height - 2, ceil(from.y + from.h * 1.04));
  let best = 0, row: number | null = null;
  const at = (x: number, y: number, c: number): number => pixels[(y * width + x) * 4 + c]!;
  for (let y = first; y < last; y++) {
    const steps: number[] = [];
    for (let x = left; x < right; x++) { let step = 0; for (let c = 0; c < 3; c++) step = max(step, abs(at(x, y, c) + at(x, y + 1, c) - at(x, y - 1, c) - at(x, y - 2, c)) / 2); steps.push(step); }
    const there = steps.filter(step => step > 14).length / max(1, steps.length), usual = steps.sort((a, b) => a - b)[steps.length >> 1] ?? 0;
    if (there > 0.7 && usual > 20 && there * usual > best) { best = there * usual; row = y; }
  }
  return row;
}

/** `row` is where the edge begins, in the coordinates of the painting. */
export function standBehind(picture: Picture, target: Image, painted: Box, row?: number): void {
  const { scene, key, data: { width, height } } = picture;
  if (row === undefined) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const pen = canvas.getContext('2d', { willReadFrequently: true })!;
    pen.drawImage(scene.textures.get(key + ':back').getSourceImage() as CanvasImageSource, 0, 0, width, height);
    row = edgeRow(pen.getImageData(0, 0, width, height).data, width, height, painted) ?? painted.y + painted.h;
  }
  target.clearMask(true);
  // Only the figure is cut. Light and shadows on the counter stay as they are.
  const seen = scene.make.graphics({}, false).fillStyle(0xffffff).fillRect(-4 * width, -4 * height, 9 * width, 4 * height + row);
  target.setMask(seen.createGeometryMask());
  target.once('destroy', () => seen.destroy());
}
