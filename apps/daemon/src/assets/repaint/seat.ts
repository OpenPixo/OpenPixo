import { average, blur, clamp, crop, edges, grayOf, maskOf, quantile, resample, spread, type Box, type Gray, type Mask, type Rgb, type Size } from '../../game/picture/raster.js';
import type { Colour } from './sheet.js';
import { drift, sampled, straighten } from '../../game/picture/register.js';

/** Moved less than this, it lies still. */
const STEADY = 0.0008;
/** The whole edited sheet in the size of the one it was made from, and where that one has things. */
export function settle(sheet: Rgb, edit: Rgb, plain: Colour): Rgb {
  const same = resample(edit, sheet, 'lanczos'), moved = drift(sheet, same), still = moved && moved.far > STEADY ? straighten(same, moved) : same;
  // The plain background often comes back a shade lighter. In faint haze that would look like a change.
  const off = plain.map((v, c) => { const seen: number[] = []; for (let i = 0; i < sheet.w * sheet.h; i += 7) if (plain.every((p, k) => sheet.data[i * 3 + k] === p)) seen.push(still.data[i * 3 + c]! - v); return quantile(seen, 0.5); });
  return { ...still, data: still.data.map((v, i) => { const c = i % 3, room = plain[c]! + off[c]!; return v - off[c]! * Math.max(0, 1 - Math.abs(v - room) / 48); }) };
}

const outlines = (from: Rgb, box: Box): Gray => {
  const light = average(crop(from, box));
  return edges({ w: box.w, h: box.h, data: Float32Array.from({ length: light.data.length * 3 }, (_, i) => light.data[Math.floor(i / 3)]!) });
};
/** Where the outlines `a` lie in `b`, at most `reach` away. Null when nowhere near. Roughly first, then to a part of a pixel. */
function found(a: Gray, b: Gray, reach: number): { dx: number; dy: number } | null {
  const like = (one: Gray, other: Gray, dx: number, dy: number, step: number) => {
    let sum = 0;
    for (let y = Math.max(0, -dy); y < Math.min(one.h, one.h - dy); y += step) for (let x = Math.max(0, -dx); x < Math.min(one.w, one.w - dx); x += step) sum += one.data[y * one.w + x]! * other.data[(y + dy) * one.w + x + dx]!;
    return sum;
  };
  const best = (one: Gray, other: Gray, at: { dx: number; dy: number }, far: number, step: number) => {
    let most = -1, place = at;
    for (let dy = at.dy - far; dy <= at.dy + far; dy++) for (let dx = at.dx - far; dx <= at.dx + far; dx++) { const value = like(one, other, dx, dy, step); if (value > most) { most = value; place = { dx, dy }; } }
    return place;
  };
  const few = { w: Math.max(1, Math.round(a.w / 4)), h: Math.max(1, Math.round(a.h / 4)) }, wide = Math.ceil(reach / 4) + 1, rough = best(resample(a, few, 'box'), resample(b, few, 'box'), { dx: 0, dy: 0 }, wide, 1);
  const { dx, dy } = best(a, b, { dx: rough.dx * 4, dy: rough.dy * 4 }, 4, 2);
  if (Math.max(Math.abs(dx), Math.abs(dy)) > reach) return null;
  const between = (less: number, here: number, more: number) => { const bend = 2 * here - less - more; return bend > 0 ? clamp((more - less) / (2 * bend), -0.5, 0.5) : 0; }, here = like(a, b, dx, dy, 1);
  return { dx: dx + between(like(a, b, dx - 1, dy, 1), here, like(a, b, dx + 1, dy, 1)), dy: dy + between(like(a, b, dx, dy - 1, 1), here, like(a, b, dx, dy + 1, 1)) };
}
/** How one figure lies in the edit: a scale and an offset each way, in pixels of the sheet from its own corner. */
export interface Seat { x: [scale: number, offset: number]; y: [scale: number, offset: number] }
/** By its outlines, which stay when a part of it gets another colour. The model draws some figures a little shorter or wider. */
export function seatOf(sheet: Rgb, edit: Rgb, at: Box, reach: number): Seat {
  const x = Math.max(0, at.x - reach), y = Math.max(0, at.y - reach), box = { x, y, w: Math.min(sheet.w, at.x + at.w + reach) - x, h: Math.min(sheet.h, at.y + at.h + reach) - y };
  const a = outlines(sheet, box), b = outlines(edit, box), none = { dx: 0, dy: 0 };
  const moved = (part: Box) => found(crop(a, part), crop(b, part), reach), whole = moved({ x: 0, y: 0, w: box.w, h: box.h }) ?? none, half = { w: Math.ceil(box.w / 2), h: Math.ceil(box.h / 2) };
  const along = (first: Box, last: Box, way: 'dx' | 'dy', length: number): [number, number] => {
    const near = moved(first), far = moved(last);
    // Both halves have to be about where the whole is.
    if (!near || !far || Math.abs(near[way] - whole[way]) > 4 || Math.abs(far[way] - whole[way]) > 4) return [1, whole[way]];
    const slope = (far[way] - near[way]) / (length / 2);
    return [1 + slope, near[way] - slope * (length / 4)];
  };
  const fit = (value: [number, number], inset: number): [number, number] => [value[0], value[1] + (value[0] - 1) * inset];
  return { x: fit(along({ x: 0, y: 0, w: half.w, h: box.h }, { x: box.w - half.w, y: 0, w: half.w, h: box.h }, 'dx', box.w), at.x - x),
    y: fit(along({ x: 0, y: 0, w: box.w, h: half.h }, { x: 0, y: box.h - half.h, w: box.w, h: half.h }, 'dy', box.h), at.y - y) };
}
/** One window of the edited sheet in the figure's own pixels. `place` is where the figure stands, `at` the window around it. */
export function seated(edit: Rgb, place: Box, at: Box, own: Size, { x: [sx, ox], y: [sy, oy] }: Seat): Rgb {
  const w = Math.max(1, Math.ceil(at.w)), h = Math.max(1, Math.ceil(at.h));
  return resample(sampled(edit, { x: [at.w / w * sx, place.x + (at.x - place.x) * sx + ox], y: [at.h / h * sy, place.y + (at.y - place.y) * sy + oy] }, { x: 0, y: 0, w, h }), own, 'lanczos');
}

/** How much the surroundings of each pixel changed. A line that only moved is lighter on one side and darker on the other, and goes away. */
export function change(before: Rgb, after: Rgb, sigma: number): Gray {
  const soft = blur({ ...before, data: after.data.map((v, i) => v - before.data[i]!) }, sigma);
  return grayOf(before, i => Math.max(Math.abs(soft.data[i * 3]!), Math.abs(soft.data[i * 3 + 1]!), Math.abs(soft.data[i * 3 + 2]!)));
}
/**
 * How different the surroundings of each pixel are even when the figure may lie a little beside itself, looked at from
 * both pictures. Feet drawn half a pixel higher change the whole ground line and are still the same feet.
 */
export function unlike(before: Rgb, after: Rgb, unit: number): Gray {
  // The edit knows nothing finer than the sheet, and a large picture would take minutes.
  if (unit > 1.5) {
    const small = { w: Math.max(1, Math.round(before.w / unit)), h: Math.max(1, Math.round(before.h / unit)) };
    return resample(unlike(resample(before, small, 'box'), resample(after, small, 'box'), 1), before, 'lanczos');
  }
  const { w, h } = before, step = Math.max(1, Math.round(unit)), most = new Float32Array(w * h), off: Gray = { w, h, data: new Float32Array(w * h) };
  for (const [a, b] of [[after.data, before.data], [before.data, after.data]] as const) {
    const least = new Float32Array(w * h).fill(Infinity);
    for (let dy = -2 * step; dy <= 2 * step; dy += step) for (let dx = -2 * step; dx <= 2 * step; dx += step) {
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const j = (clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 3;
        off.data[i] = Math.max(Math.abs(a[i * 3]! - b[j]!), Math.abs(a[i * 3 + 1]! - b[j + 1]!), Math.abs(a[i * 3 + 2]! - b[j + 2]!));
      }
      const soft = blur(off, Math.max(0.8, 1.5 * unit));
      for (let i = 0; i < least.length; i++) if (soft.data[i]! < least[i]!) least[i] = soft.data[i]!;
    }
    for (let i = 0; i < most.length; i++) most[i] = Math.max(most[i]!, least[i]!);
  }
  return { w, h, data: most };
}
/** Where the edit shows only the plain background from the outside inwards, because it drew the figure smaller there. */
export function missing(after: Rgb, alpha: Gray, plain: Colour): Mask {
  const { w, h } = after, empty = maskOf(alpha, i => alpha.data[i]! < 0.5), bare = maskOf(after, i => plain.every((v, c) => Math.abs(after.data[i * 3 + c]! - v) < 16));
  const reached = spread({ w, h, data: Int32Array.from(empty.data) }, bare, w + h);
  return maskOf(alpha, i => reached.data[i] && !empty.data[i]);
}
