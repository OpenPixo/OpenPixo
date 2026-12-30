import { clamp, resample, type Box, type Rgb, type Size, type Sprite } from '../../game/picture/raster.js';
import type { Placed } from './layout.js';

export type Colour = readonly [number, number, number];

/** A window of a picture on a plain colour. */
export function flat(picture: Sprite, box: Box, [r, g, b]: Colour): Rgb {
  const data = new Float32Array(box.w * box.h * 3);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) {
    const from = ((box.y + y) * picture.w + box.x + x) * 4, to = (y * box.w + x) * 3, a = picture.data[from + 3]! / 255;
    data[to] = r + (picture.data[from]! - r) * a; data[to + 1] = g + (picture.data[from + 1]! - g) * a; data[to + 2] = b + (picture.data[from + 2]! - b) * a;
  }
  return { w: box.w, h: box.h, data };
}

/** Lays pictures on one sheet. */
export function drawSheet(size: Size, tiles: Rgb[], placed: Placed[], [r, g, b]: Colour): Rgb {
  const data = new Float32Array(size.w * size.h * 3);
  for (let i = 0; i < data.length; i += 3) { data[i] = r; data[i + 1] = g; data[i + 2] = b; }
  for (const { of, x, y, w, h } of placed) {
    const tile = resample(tiles[of]!, { w, h }, 'lanczos');
    for (let j = 0; j < h; j++) data.set(tile.data.subarray(j * w * 3, (j + 1) * w * 3), ((y + j) * size.w + x) * 3);
  }
  return { ...size, data };
}

const PLAIN: readonly Colour[] = [[128, 134, 144], [66, 72, 84], [196, 202, 210]];
const STRONG: ReadonlyArray<{ colour: Colour; named: RegExp }> = [{ colour: [0, 177, 64], named: /green|emerald|jade|lime|mint|olive|moss|leaf|leaves|绿|翠|苔/iu },
  { colour: [255, 0, 255], named: /magenta|pink|purple|violet|fuchsia|lilac|rose|粉|紫|玫/iu }, { colour: [0, 71, 255], named: /blue|navy|azure|cobalt|sapphire|蓝|靛/iu }];
/**
 * The colour behind the figures: the one fewest of their pixels come near. A new shape has to be cut from it, so that
 * one is strong and none the wish names.
 */
export function backdropFor(pictures: ReadonlyArray<{ picture: Sprite; box: Box }>, newShape: string | null): Colour {
  const free = STRONG.filter(one => !one.named.test(newShape ?? '')), colours = newShape === null ? PLAIN : (free.length ? free : STRONG).map(one => one.colour);
  const near = colours.map(colour => {
    let close = 0;
    for (const { picture, box } of pictures) for (let y = box.y; y < box.y + box.h; y += 2) for (let x = box.x; x < box.x + box.w; x += 2) {
      const i = (y * picture.w + x) * 4;
      if (picture.data[i + 3]! < 128) continue;
      const off = Math.max(Math.abs(picture.data[i]! - colour[0]), Math.abs(picture.data[i + 1]! - colour[1]), Math.abs(picture.data[i + 2]! - colour[2]));
      close += clamp(1 - off / 60, 0, 1);
    }
    return close;
  });
  return colours[near.indexOf(Math.min(...near))]!;
}
