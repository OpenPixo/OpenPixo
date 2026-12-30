import type { Box, Size } from '../../game/picture/raster.js';

/** 16:9 is the shape every image model keeps, and no reference may be longer than this. */
export const SHEET: Size = { w: 1536, h: 864 };
/** How long most figures should at least be on the sheet, or twice as long as in the game when they are smaller there. */
const LEGIBLE = 150, GAP = 16, LARGEST = 3;

/** One picture on a sheet. `of` says which. */
export interface Placed extends Box { of: number }

const lengthOf = (size: Size) => Math.max(size.w, size.h);
/** Rows on one sheet, the highest first. Null when they do not fit. */
function rows(sizes: Size[], ids: number[], scaleOf: (of: number) => number, room: number): Placed[] | null {
  const placed: Placed[] = [], own = ids.map(of => {
    const scale = scaleOf(of), w = Math.max(1, Math.round(sizes[of]!.w * scale)), h = Math.max(1, Math.round(sizes[of]!.h * scale));
    return { of, w, h, pad: Math.round(room * Math.max(w, h)) };
  }).sort((a, b) => b.h + 2 * b.pad - a.h - 2 * a.pad || a.of - b.of);
  let x = GAP, y = GAP, row = 0;
  for (const { of, w, h, pad } of own) {
    if (x > GAP && x + w + 2 * pad + GAP > SHEET.w) { x = GAP; y += row + GAP; row = 0; }
    if (x + w + 2 * pad + GAP > SHEET.w || y + h + 2 * pad + GAP > SHEET.h) return null;
    placed.push({ of, x: x + pad, y: y + pad, w, h });
    x += w + 2 * pad + GAP;
    row = Math.max(row, h + 2 * pad);
  }
  return placed;
}

/**
 * As few sheets as possible, because each costs a picture, and every figure as large as they allow. Pictures
 * that follow each other stay on one sheet: they are frames of one movement, and one sheet is painted alike.
 * `room` is what a new shape may need around a figure, as a part of its length.
 */
export function layOut(sizes: Size[], room = 0): Placed[][] {
  if (!sizes.length) return [];
  const middle = sizes.map(lengthOf).sort((a, b) => a - b)[sizes.length >> 1]!, enough = Math.min(LEGIBLE, 2 * middle);
  // One much larger picture among many must not press the others small.
  const own = sizes.map(size => Math.min(1, 1.6 * middle / lengthOf(size)));
  for (let count = 1; ; count++) {
    const groups = Array.from({ length: count }, (_, n) => sizes.flatMap((_, i) => Math.floor(i * count / sizes.length) === n ? [i] : []));
    const least = count >= sizes.length ? 0.01 : enough / middle;
    for (let scale = LARGEST; scale >= least; scale *= 0.985) {
      const sheets = groups.map(ids => rows(sizes, ids, of => own[of]! * scale, room));
      if (sheets.every(sheet => sheet !== null)) return sheets;
    }
  }
}
