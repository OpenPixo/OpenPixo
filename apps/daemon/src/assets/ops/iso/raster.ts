/**
 * Small exact raster helpers for the isometric kit: polygon fill and lines with no anti-aliasing
 * (an ID map must hold exact flat colours), and binary mask operations on a window of the canvas
 * (grow, shrink, close, fill holes, connected parts, nearest piece). Masks are `Uint8Array`s of 0/1.
 */

export type Point = [number, number];

/** Calls `put(x, y)` for every pixel whose centre lies inside the polygon (even-odd), clipped to the canvas. */
export function fillPolygon(points: readonly Point[], width: number, height: number, put: (x: number, y: number) => void): void {
  if (points.length < 3) return;
  let minY = Infinity, maxY = -Infinity;
  for (const [, y] of points) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const y0 = Math.max(0, Math.ceil(minY - 0.5)), y1 = Math.min(height - 1, Math.floor(maxY - 0.5));
  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[i]!, [bx, by] = points[j]!;
      if ((ay <= cy) !== (by <= cy)) xs.push(ax + (cy - ay) * (bx - ax) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k]! - 0.5)), to = Math.min(width - 1, Math.floor(xs[k + 1]! - 0.5));
      for (let x = from; x <= to; x++) put(x, y);
    }
  }
}

/** Depth (larger is nearer) of a plane at a pixel's centre. */
export const depthAt = (plane: readonly [number, number, number], x: number, y: number) => plane[0] * (x + 0.5) + plane[1] * (y + 0.5) + plane[2];

/**
 * Fills a polygon through a depth buffer: a pixel is drawn where the polygon's plane is at least as near
 * as what is there (a tie goes to the later polygon), so parts that cut into each other show correctly.
 */
export function fillPolygonDepth(points: readonly Point[], plane: readonly [number, number, number], width: number, height: number,
  depth: Float32Array, put: (x: number, y: number) => void): void {
  fillPolygon(points, width, height, (x, y) => {
    const i = y * width + x, d = depthAt(plane, x, y);
    if (d >= depth[i]! - 1e-4) { depth[i] = d; put(x, y); }
  });
}

/** A one-pixel line between two points (DDA), clipped to the canvas. */
export function drawLine(a: Point, b: Point, width: number, height: number, put: (x: number, y: number) => void): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))));
  for (let i = 0; i <= steps; i++) {
    const x = Math.floor(a[0] + (b[0] - a[0]) * i / steps), y = Math.floor(a[1] + (b[1] - a[1]) * i / steps);
    if (x >= 0 && y >= 0 && x < width && y < height) put(x, y);
  }
}

/** A rectangle of the canvas that mask work is limited to. */
export interface Window { left: number; top: number; width: number; height: number }

export function windowAround(rect: Window, margin: number, canvasWidth: number, canvasHeight: number): Window {
  const left = Math.max(0, rect.left - margin), top = Math.max(0, rect.top - margin);
  const right = Math.min(canvasWidth, rect.left + rect.width + margin), bottom = Math.min(canvasHeight, rect.top + rect.height + margin);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/** City-block distance from every pixel to the nearest set pixel (exact, two passes). */
export function cityDistance(mask: Uint8Array, width: number, height: number): Uint32Array {
  const far = width + height + 1;
  const d = new Uint32Array(mask.length);
  for (let i = 0; i < mask.length; i++) d[i] = mask[i] ? 0 : far;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x > 0) d[i] = Math.min(d[i]!, d[i - 1]! + 1);
    if (y > 0) d[i] = Math.min(d[i]!, d[i - width]! + 1);
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x < width - 1) d[i] = Math.min(d[i]!, d[i + 1]! + 1);
    if (y < height - 1) d[i] = Math.min(d[i]!, d[i + width]! + 1);
  }
  return d;
}

/** Grows a mask by `n` steps of the 4-neighbour cross (the same as n plain dilations). */
export function grow(mask: Uint8Array, width: number, height: number, n: number): Uint8Array {
  if (n <= 0) return mask.slice();
  const d = cityDistance(mask, width, height);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = d[i]! <= n ? 1 : 0;
  return out;
}

/** Shrinks a mask by `n` steps; pixels outside the window count as empty. */
export function shrink(mask: Uint8Array, width: number, height: number, n: number): Uint8Array {
  if (n <= 0) return mask.slice();
  // Pad by one so the window's edge counts as empty, as scipy's erosion does.
  const pw = width + 2, ph = height + 2;
  const inverse = new Uint8Array(pw * ph).fill(1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) inverse[(y + 1) * pw + x + 1] = mask[y * width + x] ? 0 : 1;
  const d = cityDistance(inverse, pw, ph);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = d[(y + 1) * pw + x + 1]! > n ? 1 : 0;
  return out;
}

export const close = (mask: Uint8Array, width: number, height: number, n: number): Uint8Array =>
  shrink(grow(mask, width, height, n), width, height, n);

/** Sets every empty pixel the window's edge cannot reach through empty pixels (4-neighbour). */
export function fillHoles(mask: Uint8Array, width: number, height: number): Uint8Array {
  const reached = new Uint8Array(mask.length);
  const stack: number[] = [];
  const seed = (i: number) => { if (!mask[i] && !reached[i]) { reached[i] = 1; stack.push(i); } };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop()!, x = i % width;
    if (x > 0) seed(i - 1);
    if (x < width - 1) seed(i + 1);
    if (i >= width) seed(i - width);
    if (i < mask.length - width) seed(i + width);
  }
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] || !reached[i] ? 1 : 0;
  return out;
}

/** Keeps the 4-connected parts of `mask` that touch a set pixel of `seeds`. */
export function keepTouching(mask: Uint8Array, seeds: Uint8Array, width: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  const stack: number[] = [];
  const push = (i: number) => { if (mask[i] && !out[i]) { out[i] = 1; stack.push(i); } };
  for (let i = 0; i < mask.length; i++) if (seeds[i]) push(i);
  while (stack.length) {
    const i = stack.pop()!, x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < mask.length - width) push(i + width);
  }
  return out;
}

/** The pixels of each 4-connected part of a mask. */
export function partsOf(mask: Uint8Array, width: number): number[][] {
  const left = mask.slice(), parts: number[][] = [];
  for (let start = 0; start < mask.length; start++) {
    if (!left[start]) continue;
    const part: number[] = [];
    const push = (i: number) => { if (left[i]) { left[i] = 0; part.push(i); } };
    push(start);
    for (let k = 0; k < part.length; k++) {
      const i = part[k]!, x = i % width;
      if (x > 0) push(i - 1);
      if (x < width - 1) push(i + 1);
      if (i >= width) push(i - width);
      if (i < mask.length - width) push(i + width);
    }
    parts.push(part);
  }
  return parts;
}

/**
 * For every pixel, the label of the nearest labelled pixel (`labels` > 0), by an 8-neighbour
 * chamfer distance (3 straight, 4 diagonal): close to Euclidean, exact on ties only up to a pixel.
 */
export function nearestLabel(labels: Uint16Array, width: number, height: number): Uint16Array {
  const far = 0x7fffffff;
  const d = new Int32Array(labels.length).fill(far);
  const near = new Uint16Array(labels);
  for (let i = 0; i < labels.length; i++) if (labels[i]) d[i] = 0;
  const relax = (i: number, j: number, cost: number) => {
    if (d[j]! !== far && d[j]! + cost < d[i]!) { d[i] = d[j]! + cost; near[i] = near[j]!; }
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x > 0) relax(i, i - 1, 3);
    if (y > 0) {
      relax(i, i - width, 3);
      if (x > 0) relax(i, i - width - 1, 4);
      if (x < width - 1) relax(i, i - width + 1, 4);
    }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x < width - 1) relax(i, i + 1, 3);
    if (y < height - 1) {
      relax(i, i + width, 3);
      if (x < width - 1) relax(i, i + width + 1, 4);
      if (x > 0) relax(i, i + width - 1, 4);
    }
  }
  return near;
}

/**
 * Spreads labels through a mask, from every labelled pixel at once (4-neighbour): a pixel of the mask gets the
 * label that has the shortest way to it inside the mask, and none (0) when no label can reach it.
 */
export function spreadLabels(labels: Uint16Array, mask: Uint8Array, width: number): Uint16Array {
  const out = labels.slice(), queue = new Uint32Array(mask.length);
  let end = 0;
  for (let i = 0; i < out.length; i++) if (out[i]) queue[end++] = i;
  for (let k = 0; k < end; k++) {
    const i = queue[k]!, x = i % width;
    const go = (j: number) => { if (mask[j] && !out[j]) { out[j] = out[i]!; queue[end++] = j; } };
    if (x > 0) go(i - 1);
    if (x < width - 1) go(i + 1);
    if (i >= width) go(i - width);
    if (i < mask.length - width) go(i + width);
  }
  return out;
}

/** 3×3 box blur of a 0/1 mask into 0–255 alpha, for a soft one-pixel edge. */
export function softAlpha(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      sum += mask[yy * width + xx]!; n++;
    }
    out[y * width + x] = Math.round(255 * sum / n);
  }
  return out;
}

export function count(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i]!;
  return n;
}

export function boundsOf(mask: Uint8Array, width: number): Window | null {
  let left = Infinity, top = Infinity, right = -1, bottom = -1;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = (i - x) / width;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}
