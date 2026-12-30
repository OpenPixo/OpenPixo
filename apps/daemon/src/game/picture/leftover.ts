import { components, count, crop, delta, edges, expand, grown, maskOf, pixels, resample, shrink, type Box, type Gray, type Ids, type Mask, type Rgb, type Size } from './raster.js';
import { matcher } from './register.js';

/**
 * What the edits left standing. A thing is cut into a part, and still its frame, or another one just like it, stays painted on the empty
 * stage: the game draws it twice and can never move it. The numbers come from 1616 things in 102 cut pictures.
 */

/** A thing in the picture it was cut from. `own` has its rim too, which a map often leaves out. */
interface Taken { box: Box; tight: Box; own: Mask; core: Mask; art: Rgb }
export function takenOut(ids: Ids, id: number, tight: Box, from: Rgb, u: number): Taken {
  const box = grown(tight, pixels(8 * u), ids), marked = maskOf(box, i => ids.data[(box.y + Math.floor(i / box.w)) * ids.w + box.x + i % box.w] === id);
  return { box, tight, own: expand(marked, pixels(6 * u)), core: shrink(marked, pixels(12 * u)), art: crop(from, box) };
}
/** Thin strokes and dots look like many other things. */
export const largeEnough = ({ w, h }: Box, u: number): boolean => Math.min(w, h) >= 28 * u;

/** Left, right, top or bottom, seen from the middle of the thing. `corner` is how near the diagonal it lies, 0 on it. */
function sideOf({ box, tight }: Taken, x: number, y: number): { side: number; corner: number } {
  const across = (box.x + x + 0.5 - tight.x) / tight.w - 0.5, down = (box.y + y + 0.5 - tight.y) / tight.h - 0.5;
  return { side: Math.abs(across) > Math.abs(down) ? (across < 0 ? 0 : 1) : (down < 0 ? 2 : 3), corner: Math.abs(Math.abs(across) - Math.abs(down)) };
}
/** The same line in the same colour, no further than `slack` away. */
function same(art: Rgb, i: number, sharp: number, on: Rgb, lines: Gray, x: number, y: number, slack: number): boolean {
  for (let top = Math.max(0, y - slack); top <= Math.min(on.h - 1, y + slack); top++) for (let left = Math.max(0, x - slack); left <= Math.min(on.w - 1, x + slack); left++) {
    const at = top * on.w + left;
    if (lines.data[at]! >= 0.5 * sharp && [0, 1, 2].every(c => Math.abs(art.data[i * 3 + c]! - on.data[at * 3 + c]!) < 36)) return true;
  }
  return false;
}

/**
 * Whether the thing or its frame still stands in its place: a line all the way around, on every side. What was only painted on a card or in
 * a gauge leaves one that is open somewhere. Six of six at 95 percent stood there, the next one down had 89.
 */
export function stillStands(thing: Taken, after: Rgb, lines: Gray, u: number): boolean {
  const { box, tight, own, core, art } = thing, sharp = edges(art), slack = pixels(2 * u);
  const held = [new Uint8Array(box.h), new Uint8Array(box.h), new Uint8Array(box.w), new Uint8Array(box.w)];
  for (let i = 0; i < own.data.length; i++) {
    if (!own.data[i] || core.data[i] || sharp.data[i]! <= 16) continue;
    const x = i % box.w, y = (i - x) / box.w, { side } = sideOf(thing, x, y), at = side < 2 ? y : x;
    if (!held[side]![at] && same(art, i, sharp.data[i]!, after, lines, box.x + x, box.y + y, slack)) held[side]![at] = 1;
  }
  return held.every((line, side) => {
    const [start, length] = side < 2 ? [tight.y - box.y, tight.h] : [tight.x - box.x, tight.w], from = Math.round(start + 0.15 * length), to = Math.round(start + 0.85 * length);
    let n = 0;
    for (let k = from; k < to; k++) n += line[k]!;
    return n >= 0.95 * (to - from);
  });
}

/**
 * Whether the map marks something else instead: nothing changed there, and what vanished is marked nowhere. One in 1616 things, where the
 * map took a red button for a glowing ball. Of those that really stay, what nobody owns came to a third of their size at most.
 */
export function markedWrong(ids: Ids, id: number, before: Rgb, after: Rgb, u: number): boolean {
  const change = delta(before, after), own = maskOf(ids, i => ids.data[i] === id), size = count(own);
  if (count(maskOf(ids, i => own.data[i] && change.data[i]! > 40)) > 0.1 * size) return false;
  const near = expand(maskOf(ids, i => ids.data[i]), pixels(12 * u));
  return components(maskOf(ids, i => change.data[i]! > 40 && !near.data[i])).sizes.some((n, k) => k > 0 && n > 0.5 * size);
}

interface Rim { spots: number[]; sharp: Gray; sides: Uint8Array; full: number[] }
/** The lines along the rim, by side. Null when two sides have none: then nothing says where the thing ends. */
function rimOf(thing: Taken): Rim | null {
  const { box, own, core, art } = thing, sharp = edges(art), spots: number[] = [], sides = new Uint8Array(own.data.length), full = [0, 0, 0, 0];
  for (let i = 0; i < own.data.length; i++) {
    if (!own.data[i] || core.data[i] || sharp.data[i]! <= 24) continue;
    const x = i % box.w, { side, corner } = sideOf(thing, x, (i - x) / box.w);
    if (corner < 0.12) continue;
    spots.push(i); sides[i] = side; full[side]!++;
  }
  full.forEach((n, side) => { if (n < 0.4 * (side < 2 ? box.h : box.w)) full[side] = 0; });
  return full.filter(Boolean).length > 2 ? { spots, sharp, sides, full } : null;
}
/** How much of the rim shows with the thing's corner at x, y: the worst of three sides, since something may stand before the fourth. */
function shows({ box, art }: Taken, { spots, sharp, sides, full }: Rim, on: Rgb, lines: Gray, x: number, y: number): number {
  const hits = [0, 0, 0, 0];
  for (const i of spots) if (same(art, i, sharp.data[i]!, on, lines, x + i % box.w, y + Math.floor(i / box.w), 1)) hits[sides[i]!]!++;
  const parts = hits.flatMap((n, side) => full[side] ? [n / full[side]!] : []).sort((a, b) => b - a);
  return parts[2]!;
}

/** Fourteen of fourteen at this much were real. Below it stars and letters come in. */
const ALIKE = 0.55, SMALL = 250;
const light = (from: Rgb): Gray => ({ w: from.w, h: from.h, data: Float32Array.from({ length: from.w * from.h }, (_, i) => 0.3 * from.data[i * 3]! + 0.59 * from.data[i * 3 + 1]! + 0.11 * from.data[i * 3 + 2]! - 128) });
const apart = (a: { x: number; y: number }, b: { x: number; y: number }, { w, h }: Size) => Math.abs(a.x - b.x) > 0.7 * w || Math.abs(a.y - b.y) > 0.7 * h;

/** Where else on the stage one with the same rim stands. Its inside may differ: each card in a row shows another picture. */
export function lookAlikes(stage: Rgb, lines: Gray): (thing: Taken) => Array<{ dx: number; dy: number; like: number }> {
  const k = SMALL / Math.min(stage.w, stage.h), to = { w: Math.round(stage.w * k), h: Math.round(stage.h * k) }, match = matcher(light(resample(stage, to, 'box')));
  return thing => {
    const { box, art, own } = thing, rim = rimOf(thing), size = { w: Math.max(3, Math.round(box.w * k)), h: Math.max(3, Math.round(box.h * k)) };
    if (!rim || size.w >= to.w || size.h >= to.h) return [];
    const near = resample({ w: box.w, h: box.h, data: Float32Array.from(own.data, (v, i) => v && rim.sharp.data[i]! > 24 ? 1 : 0) }, size, 'box'), band = expand(maskOf(size, i => near.data[i]! > 0.1), 1);
    const { n, far } = match(light(resample(art, size, 'box')), { ...size, data: Float32Array.from(band.data) }), spots: Array<{ x: number; y: number; far: number }> = [], picked: typeof spots = [];
    for (let y = 0; y + size.h <= to.h; y++) for (let x = 0; x + size.w <= to.w; x++) spots.push({ x, y, far: far[y * n + x]! });
    spots.sort((a, b) => a.far - b.far);
    for (const spot of spots.slice(0, 6000)) { if (picked.length === 10) break; if (picked.every(one => apart(one, spot, size))) picked.push(spot); }
    const found: Array<{ x: number; y: number; like: number }> = [], reach = Math.ceil(1 / k);
    for (const spot of picked) {
      let best = { x: Math.round(spot.x / k), y: Math.round(spot.y / k), like: 0 };
      for (const [step, wide] of [[2, reach], [1, 1]] as const) {
        const { x, y } = best;
        for (let dy = -wide; dy <= wide; dy += step) for (let dx = -wide; dx <= wide; dx += step) { const like = shows(thing, rim, stage, lines, x + dx, y + dy); if (like > best.like) best = { x: x + dx, y: y + dy, like }; }
      }
      if (best.like >= ALIKE && apart(best, box, box) && found.every(one => apart(one, best, box))) found.push(best);
    }
    return found.map(({ x, y, like }) => ({ dx: x - box.x, dy: y - box.y, like }));
  };
}
