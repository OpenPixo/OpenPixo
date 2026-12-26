import type { Sprite } from './raster.js';
import { sprite } from './images.js';

/** Room around each frame, filled with its edge, so that scaled sampling never picks up a neighbour. */
const GUTTER = 2;
export interface AtlasFrames { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>; meta: { size: { w: number; h: number } } }

/** One sheet for all parts, in rows, the highest first. */
export function pack(sprites: ReadonlyMap<string, Sprite>): { image: Sprite; json: AtlasFrames } {
  const w = Math.max(2048, ...[...sprites.values()].map(one => one.w + 2 * GUTTER)), frames: AtlasFrames['frames'] = {};
  let x = 0, y = 0, row = 0;
  for (const [name, one] of [...sprites].sort((a, b) => b[1].h - a[1].h)) {
    if (x + one.w + 2 * GUTTER > w) { x = 0; y += row; row = 0; }
    frames[name] = { frame: { x: x + GUTTER, y: y + GUTTER, w: one.w, h: one.h } };
    x += one.w + 2 * GUTTER;
    row = Math.max(row, one.h + 2 * GUTTER);
  }
  const image = sprite(w, Math.max(1, y + row));
  for (const [name, one] of sprites) {
    const { frame } = frames[name]!;
    for (let j = -GUTTER; j < one.h + GUTTER; j++) for (let i = -GUTTER; i < one.w + GUTTER; i++) {
      const from = (Math.min(one.h - 1, Math.max(0, j)) * one.w + Math.min(one.w - 1, Math.max(0, i))) * 4;
      image.data.set(one.data.subarray(from, from + 4), ((frame.y + j) * w + frame.x + i) * 4);
    }
  }
  return { image, json: { frames, meta: { size: { w, h: image.h } } } };
}
