import type { GamePicturePoint } from '@openpixo/contracts';
import { boxOf, count, crop, type Mask } from './raster.js';

/** The convex outline of a shape in at most `most` corners. */
export function hull(mask: Mask, most = 12): GamePicturePoint[] {
  const points: GamePicturePoint[] = [];
  for (let y = 0; y < mask.h; y++) {
    const row = mask.data.subarray(y * mask.w, (y + 1) * mask.w), left = row.indexOf(1);
    if (left < 0) continue;
    const right = row.lastIndexOf(1) + 1;
    points.push([left, y], [left, y + 1], [right, y], [right, y + 1]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a: GamePicturePoint, b: GamePicturePoint, c: GamePicturePoint) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const chain = (list: GamePicturePoint[]) => {
    const line: GamePicturePoint[] = [];
    for (const point of list) {
      while (line.length > 1 && cross(line[line.length - 2]!, line[line.length - 1]!, point) <= 0) line.pop();
      line.push(point);
    }
    return line.slice(0, -1);
  };
  const out = [...chain(points), ...chain([...points].reverse())];
  while (out.length > most) {
    let least = Infinity, at = 0;
    out.forEach((point, i) => {
      const area = cross(out[(i + out.length - 1) % out.length]!, point, out[(i + 1) % out.length]!);
      if (area < least) { least = area; at = i; }
    });
    out.splice(at, 1);
  }
  return out;
}
/** Several convex pieces for a shape one outline would fill in, such as an arch. */
export function pieces(mask: Mask, u: number): GamePicturePoint[][] {
  const split = (box: { x: number; y: number; w: number; h: number }, depth: number): GamePicturePoint[][] => {
    const region = crop(mask, box), size = count(region);
    if (!size) return [];
    const corners = hull(region), shape: GamePicturePoint[] = corners.map(([x, y]) => [x + box.x, y + box.y]);
    const area = Math.abs(corners.reduce((sum, [x, y], i) => { const [r, v] = corners[(i + 1) % corners.length]!; return sum + x * v - y * r; }, 0)) / 2;
    if (!depth || size >= 0.9 * area || area < 40 * u * u) return [shape];
    if (box.w > box.h) {
      const half = Math.floor((2 * box.x + box.w) / 2) - box.x;
      return [...split({ ...box, w: half }, depth - 1), ...split({ ...box, x: box.x + half, w: box.w - half }, depth - 1)];
    }
    const half = Math.floor((2 * box.y + box.h) / 2) - box.y;
    return [...split({ ...box, h: half }, depth - 1), ...split({ ...box, y: box.y + half, h: box.h - half }, depth - 1)];
  };
  return split(boxOf(mask), 4);
}
/** The mask of a filled outline. */
export function filled(size: { w: number; h: number }, outline: GamePicturePoint[]): Mask {
  const data = new Uint8Array(size.w * size.h);
  for (let y = 0; y < size.h; y++) {
    let left = Infinity, right = -Infinity;
    outline.forEach(([x0, y0], i) => {
      const [x1, y1] = outline[(i + 1) % outline.length]!;
      if (y0 === y1 ? y0 !== y : y < Math.min(y0, y1) || y > Math.max(y0, y1)) return;
      for (const x of y0 === y1 ? [x0, x1] : [x0 + (x1 - x0) * (y - y0) / (y1 - y0)]) { left = Math.min(left, x); right = Math.max(right, x); }
    });
    for (let x = Math.max(0, Math.round(left)); x <= Math.min(size.w - 1, Math.round(right)); x++) data[y * size.w + x] = 1;
  }
  return { ...size, data };
}
