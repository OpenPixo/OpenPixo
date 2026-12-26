import type { GamePictureRole } from '@openpixo/contracts';
import { fade, type Size, type Sprite } from './raster.js';
import { sprite } from './images.js';

/** A sprite and where its top left corner lies in the picture. */
export interface Placed { image: Sprite; x: number; y: number }

/** Figures and whatever keeps to the window's edge are never drawn on. */
const GOES_ON = new Set<GamePictureRole>(['solid', 'scenery', 'cloth', 'light']);

/**
 * A pillar that runs out of the top of the picture, a cloud at its side: the edge cut it off, and a window of
 * another shape would show that flat cut. So it goes on outside, turned over at the edge, as far as such a window
 * reaches. A solid thing goes on whole, anything else fades out before its own shape comes back.
 */
export function overhang(placed: Placed, does: GamePictureRole = 'solid', picture: Size, room: { x: number; y: number }): Placed {
  if (!GOES_ON.has(does)) return placed;
  let { image, x, y } = placed;
  const least = Math.min(picture.w, picture.h) / 100, solid = (column: number, row: number) => image.data[(row * image.w + column) * 4 + 3]! > 127;
  const cut = (length: number, at: (i: number) => boolean) => { let n = 0; for (let i = 0; i < length; i++) if (at(i)) n++; return n >= least; };
  const on = (left: number, top: number, right: number, bottom: number) => {
    const { w, h } = image, out = sprite(w + left + right, h + top + bottom);
    for (let j = 0; j < out.h; j++) for (let i = 0; i < out.w; i++) {
      const u = i - left, v = j - top, overX = u < 0 ? -u : u >= w ? u - w + 1 : 0, overY = v < 0 ? -v : v >= h ? v - h + 1 : 0;
      const from = ((overY ? v < 0 ? overY - 1 : h - overY : v) * w + (overX ? u < 0 ? overX - 1 : w - overX : u)) * 4, to = (j * out.w + i) * 4;
      out.data.set(image.data.subarray(from, from + 4), to);
      const far = Math.max(overX / w, overY / h);
      if (far && does !== 'solid') out.data[to + 3] = Math.round(out.data[to + 3]! * (1 - fade((far - 0.3) / 0.3)));
    }
    image = out; x -= left; y -= top;
  };
  // How much to add where the thing reaches the picture's edge. Never more than its own size.
  const side = (touches: boolean, wanted: number, length: number) => touches ? Math.min(wanted, length) : 0;
  const left = side(x <= 1 && cut(image.h, j => solid(Math.max(0, -x), j)), room.x, image.w);
  const right = side(x + image.w >= picture.w - 1 && cut(image.h, j => solid(Math.min(image.w, picture.w - x) - 1, j)), room.x, image.w);
  if (left || right) on(left, 0, right, 0);
  const top = side(y <= 1 && cut(image.w, i => solid(i, Math.max(0, -y))), room.y, image.h);
  const bottom = side(y + image.h >= picture.h - 1 && cut(image.w, i => solid(i, Math.min(image.h, picture.h - y) - 1)), room.y, image.h);
  if (top || bottom) on(0, top, 0, bottom);
  return { image, x, y };
}
