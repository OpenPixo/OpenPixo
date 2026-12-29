import { boundsOf } from './raster.js';

/**
 * Where a painted thing touches the ground.
 *
 * Seen from the kit's camera, the near edges of whatever stands on the ground rise at 0.5 to both sides of its lowest
 * point. So the painted underside is followed outwards from there for as long as it keeps to that line: along a whole
 * house, along a slab of grass, or only across a trunk. Whether the rest hangs in the air or stands on more legs is
 * told by its outer ends. The tips of a low crown can come down to the line as well, but the crown is then low all the
 * way to its trunk and slants inwards above its tips. A table leaves a gap between its legs, and a chest on short feet
 * goes straight up over them.
 *
 * Measured 2026-12-29 on 87 painted pieces (trees, posts, statues, furniture, carts, houses, walls, bridges).
 */
export interface PaintedFoot {
  /** The middle of the ground it covers, in pixels of the mask. */
  x: number;
  y: number;
  width: number;
  /** It stands on this alone, and it is much narrower than the thing. */
  narrow: boolean;
}

/** How far a painted underside may stray from the ground line, and how large a step up ends it, in tiles (B). */
const STRAY = 0.03;
const STEP = 0.06;
/** A narrow foot has less than this share of the thing's width. */
const NARROW = 0.6;
/** Its outer ends: what lies further out than this share of the way from the foot. */
const OUTER = 0.7;
/** An end that comes down to the line is a leg when the underside between it and the foot rises this far off the line, as a share of the width. */
const GAP = 0.16;
/** Or when, this share of the width and of the height further up, the outline is no further in than the third one. */
const UP: [ofWidth: number, ofHeight: number] = [0.3, 0.35];
const SLANT = 0.05;
/** Or when the thing is lower than this share of its width: no room for a crown over a trunk. */
const LOW = 0.7;
/** A trunk or a post stands within this share of the width from the middle. Otherwise any heavy paint near the line will do: a bridge's far end, a cart's wheel. */
const MIDDLE = 0.12;
const HEAVY = 0.2;

export function paintedFoot(mask: Uint8Array, width: number, B: number): PaintedFoot | null {
  const box = boundsOf(mask, width);
  if (!box) return null;
  const bottom = box.top + box.height - 1, right = box.left + box.width - 1;
  // Per column, how high its lowest paint lies above the lowest of all, and how tall it is.
  const rise = new Float64Array(width).fill(Infinity), tall = new Float64Array(width);
  for (let x = box.left; x <= right; x++) {
    let first = -1, last = -1;
    for (let y = box.top; y <= bottom; y++) if (mask[y * width + x]) { if (first < 0) first = y; last = y; }
    if (last >= 0) { rise[x] = bottom - last; tall[x] = last - first + 1; }
  }
  const lowest: number[] = [];
  for (let x = box.left; x <= right; x++) if (rise[x]! <= 1) lowest.push(x);
  const from = lowest[Math.floor(lowest.length / 2)]!, stray = STRAY * B + 1;
  const above = (x: number) => rise[x]! - Math.abs(x - from) / 2;
  const follow = (step: 1 | -1) => {
    let end = from, top = 0, missed = 0;
    for (let x = from + step; x >= box.left && x <= right && missed <= STRAY * B; x += step) {
      if (above(x) <= stray && rise[x]! <= top + STEP * B) { end = x; top = Math.max(top, rise[x]!); missed = 0; } else missed++;
    }
    return end;
  };
  const x0 = follow(-1), x1 = follow(1), wide = x1 - x0 + 1;
  const foot = { x: (x0 + x1) / 2, y: bottom + 1 - wide / 4, width: wide, narrow: false };
  if (wide >= NARROW * box.width) return foot;
  if (Math.abs(foot.x - (box.left + right) / 2) > MIDDLE * box.width) {
    for (let x = box.left; x <= right; x++) {
      if ((x < x0 || x > x1) && tall[x]! >= HEAVY * box.width && above(x) <= 2 * stray + 0.1 * Math.abs(x - from)) return foot;
    }
    return { ...foot, narrow: true };
  }
  for (const [end, last, step] of [[box.left, x0, 1], [right, x1, -1]] as const) {
    // The outermost place on this side that comes down to the line.
    let tip = end;
    while (tip !== last && !(Math.abs(above(tip)) <= 2 * stray)) tip += step;
    if (tip === last || Math.abs(tip - from) < OUTER * Math.abs(end - from)) continue;
    let gap = 0;
    for (let x = tip; x !== last; x += step) if (Number.isFinite(above(x))) gap = Math.max(gap, above(x));
    const y = bottom - rise[tip]! - Math.round(Math.max(UP[0] * box.width, UP[1] * box.height));
    let outline = end;
    while (y >= box.top && outline !== from && !mask[y * width + outline]) outline += step;
    const upright = y >= box.top && Math.abs(outline - from) >= Math.abs(tip - from) - SLANT * box.width;
    if (gap >= GAP * box.width || upright || box.height < LOW * box.width) return foot;
  }
  return { ...foot, narrow: true };
}
