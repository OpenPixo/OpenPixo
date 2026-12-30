import { boxOf, components, expand, grown, maskOf, type Box, type Mask, type Sprite } from '../../game/picture/raster.js';

/**
 * What there is to see in a picture: a frame holds one figure, a packed sheet many. Each is painted by itself,
 * so that the empty room between them costs nothing on the sheet the image model gets.
 */
const SEEN = 12;
const solid = (picture: Sprite): Mask => maskOf(picture, i => picture.data[i * 4 + 3]! > SEEN);

const meet = (a: Box, b: Box, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
const around = (a: Box, b: Box): Box => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
const apart = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));

/** The places of the figures in a picture, in reading order. A picture without transparency is one. */
export function figuresIn(picture: Sprite): Box[] {
  const seen = solid(picture), all = boxOf(seen);
  if (!all.w) return [];
  const near = expand(seen, Math.max(1, Math.round(Math.min(picture.w, picture.h) / 128))), areas = components(near), found = new Map<number, Box>();
  for (let y = 0, i = 0; y < picture.h; y++) for (let x = 0; x < picture.w; x++, i++) {
    const id = seen.data[i] ? areas.data[i]! : 0, at = found.get(id);
    if (!id) continue;
    if (!at) found.set(id, { x, y, w: 1, h: 1 });
    else { const right = Math.max(at.x + at.w, x + 1); at.x = Math.min(at.x, x); at.w = right - at.x; at.h = y + 1 - at.y; }
  }
  let boxes = [...found.values()];
  const largest = Math.max(...boxes.map(box => box.w * box.h)), join = (test: (a: Box, b: Box) => boolean) => {
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < boxes.length && !again; i++) for (let j = i + 1; j < boxes.length && !again; j++) if (test(boxes[i]!, boxes[j]!)) {
        boxes = [...boxes.filter((_, n) => n !== i && n !== j), around(boxes[i]!, boxes[j]!)];
        again = true;
      }
    }
  };
  join((a, b) => meet(a, b, 0));
  // Sparks, smoke and dust belong to the figure beside them.
  const small = boxes.filter(box => box.w * box.h < largest / 12), figures = boxes.filter(box => box.w * box.h >= largest / 12);
  for (const box of small) {
    const nearest = figures.reduce((best, one, i) => apart(one, box) < apart(figures[best]!, box) ? i : best, 0);
    figures[nearest] = around(figures[nearest]!, box);
  }
  boxes = figures;
  join((a, b) => meet(a, b, 0));
  return boxes.map(box => grown(box, 1, picture)).sort((a, b) => a.y + a.h <= b.y ? -1 : b.y + b.h <= a.y ? 1 : a.x - b.x);
}
