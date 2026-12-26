// SPDX-License-Identifier: Apache-2.0
/** Points on a turned, scaled image, and distances between convex outlines. */
import type { Image, Pt, XY } from './types.js';

const { sin, cos, hypot, min, max } = Math;

export const clamp = (value: number, low: number, high: number): number => max(low, min(high, value));

export const rect = (w: number, h: number): Pt[] => [[0, 0], [w, 0], [w, h], [0, h]];

/** Where a place on the picture (0 left/top, 1 right/bottom) is now, with the image's origin, signed scale and rotation. */
export function point(image: Image, u = 0.5, v = 0.5): XY {
  const x = (u - image.originX) * image.width * image.scaleX, y = (v - image.originY) * image.height * image.scaleY;
  const c = cos(image.rotation), s = sin(image.rotation);
  return { x: image.x + x * c - y * s, y: image.y + x * s + y * c };
}

/** From a point to one convex outline, 0 inside it. */
export function distance(outline: XY[], x: number, y: number): number {
  let inside = true, nearest = Infinity;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!, dx = b.x - a.x, dy = b.y - a.y;
    if (dx * (y - a.y) < dy * (x - a.x)) inside = false;
    const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    nearest = min(nearest, hypot(a.x + dx * t - x, a.y + dy * t - y));
  });
  return inside ? 0 : nearest;
}

// One edge of the first outline with all of the second on its far side.
const separated = (v: XY[], w: XY[]): boolean => v.some((p, i) => {
  const q = v[(i + 1) % v.length]!, dx = q.x - p.x, dy = q.y - p.y;
  return w.every(r => dx * (r.y - p.y) < dy * (r.x - p.x));
});

/** Overlapping, or no further apart than the gap. The overlap test also catches braces that cross without a corner inside. */
export function touching(v: XY[], w: XY[], gap: number): boolean {
  return (!separated(v, w) && !separated(w, v)) ||
    v.some(p => distance(w, p.x, p.y) <= gap) || w.some(p => distance(v, p.x, p.y) <= gap);
}
