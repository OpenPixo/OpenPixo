import type { IsoLineStats } from '@openpixo/contracts';

/**
 * Which way the straight lines in a picture run, as numbers a model that cannot see the picture can
 * judge. Edges are thinned to one pixel (Sobel with non-maximum suppression), then straight lines are
 * found with a Hough search: each candidate must be one unbroken run of edge pixels at least
 * `minLength` long, and its slope is refit by least squares. Short strokes and wood grain fall away;
 * shelf boards, panel edges and book rows remain. Isometric 2:1 art is made of lines at |slope| 0.5
 * and straight up.
 */

/** Lines within this many degrees of straight up count as vertical. */
const VERTICAL_DEG = 8;
/** |slope| this close to 0.5 counts as on the grid. */
const GRID_TOLERANCE = 0.06;
/** Largest gap, in pixels, inside one line. */
const MAX_GAP = 4;
/** Distance, in pixels, from a candidate line within which an edge pixel belongs to it. */
const BAND = 1.5;
const MAX_LINES = 400;

export interface Line {
  /** dy/dx on screen (y down); Infinity when vertical. */
  slope: number;
  length: number;
}

/** One-pixel edges of a luminance picture (Sobel magnitude above `threshold`, thinned across the edge). */
export function thinEdges(lum: Float32Array, width: number, height: number, threshold = 60): Uint8Array {
  const n = width * height;
  const mag = new Float32Array(n), dir = new Uint8Array(n);
  const at = (x: number, y: number) => lum[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
    const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
    const i = y * width + x;
    mag[i] = Math.hypot(gx, gy);
    // Gradient direction in four bins: 0 = horizontal, 1 = 45°, 2 = vertical, 3 = 135°.
    const angle = ((Math.atan2(gy, gx) * 180 / Math.PI) + 180) % 180;
    dir[i] = angle < 22.5 || angle >= 157.5 ? 0 : angle < 67.5 ? 1 : angle < 112.5 ? 2 : 3;
  }
  const steps: Array<[number, number]> = [[1, 0], [1, 1], [0, 1], [-1, 1]];
  const edge = new Uint8Array(n);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x, m = mag[i]!;
    if (m < threshold) continue;
    const [dx, dy] = steps[dir[i]!]!;
    if (m >= mag[i + dy * width + dx]! && m > mag[i - dy * width - dx]!) edge[i] = 1;
  }
  return edge;
}

/** Straight lines through a set of edge pixels. */
export function findLines(points: ReadonlyArray<readonly [number, number]>, minLength: number): Line[] {
  if (points.length < minLength / 2) return [];
  let cx = 0, cy = 0;
  for (const [x, y] of points) { cx += x; cy += y; }
  cx /= points.length; cy /= points.length;
  const xs = Float32Array.from(points, p => p[0] - cx), ys = Float32Array.from(points, p => p[1] - cy);
  let reach = 1;
  for (let i = 0; i < xs.length; i++) reach = Math.max(reach, Math.ceil(Math.hypot(xs[i]!, ys[i]!)));
  const angles = 180, span = 2 * reach + 1;
  const cos = Float64Array.from({ length: angles }, (_, k) => Math.cos(k * Math.PI / angles));
  const sin = Float64Array.from({ length: angles }, (_, k) => Math.sin(k * Math.PI / angles));
  const acc = new Int32Array(angles * span);
  const vote = (i: number, by: number) => {
    for (let k = 0; k < angles; k++) acc[k * span + Math.round(xs[i]! * cos[k]! + ys[i]! * sin[k]!) + reach]! += by;
  };
  for (let i = 0; i < xs.length; i++) vote(i, 1);
  const alive = new Uint8Array(xs.length).fill(1);
  const lines: Line[] = [];
  for (let guard = 0; guard < MAX_LINES * 4 && lines.length < MAX_LINES; guard++) {
    let best = -1, votes = 0;
    for (let b = 0; b < acc.length; b++) if (acc[b]! > votes) { votes = acc[b]!; best = b; }
    if (best < 0 || votes < minLength / 2) break;
    const k = Math.floor(best / span), rho = best % span - reach;
    // Edge pixels on the candidate, ordered along it; keep the longest unbroken run.
    const on: Array<{ i: number; t: number }> = [];
    for (let i = 0; i < xs.length; i++) {
      if (alive[i] && Math.abs(xs[i]! * cos[k]! + ys[i]! * sin[k]! - rho) <= BAND) on.push({ i, t: -xs[i]! * sin[k]! + ys[i]! * cos[k]! });
    }
    on.sort((a, b) => a.t - b.t);
    let runStart = 0, bestStart = 0, bestEnd = -1;
    for (let j = 0; j < on.length; j++) {
      if (j > 0 && on[j]!.t - on[j - 1]!.t > MAX_GAP) runStart = j;
      if (bestEnd < 0 || on[j]!.t - on[runStart]!.t > on[bestEnd]!.t - on[bestStart]!.t) { bestStart = runStart; bestEnd = j; }
    }
    const length = bestEnd >= 0 ? on[bestEnd]!.t - on[bestStart]!.t : 0;
    if (length < minLength) { acc[best] = 0; continue; }
    const run = on.slice(bestStart, bestEnd + 1).map(entry => entry.i);
    lines.push({ slope: fitSlope(run.map(i => xs[i]!), run.map(i => ys[i]!)), length: Math.round(length) });
    for (const i of run) { alive[i] = 0; vote(i, -1); }
  }
  return lines;
}

/** Least-squares slope of a run of pixels, Infinity when it is within `VERTICAL_DEG` of straight up. */
function fitSlope(xs: number[], ys: number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i]! - mx, dy = ys[i]! - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  // Direction of the principal axis (total least squares), fair to steep and flat lines alike.
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const fromVertical = 90 - Math.abs(theta * 180 / Math.PI);
  if (fromVertical < VERTICAL_DEG) return Number.POSITIVE_INFINITY;
  return Math.tan(theta);
}

/** Lines summed by length: how much runs straight up, and of the rest the median |slope| and how much runs at 0.5. */
export function lineStats(lines: readonly Line[]): IsoLineStats {
  const total = lines.reduce((sum, line) => sum + line.length, 0);
  if (!total) return { lines: 0, length: 0, vertical: 0, medianSlope: null, onGrid: null };
  let vertical = 0, onGrid = 0;
  const slanted: Line[] = [];
  for (const line of lines) {
    if (line.slope === Number.POSITIVE_INFINITY) { vertical += line.length; continue; }
    slanted.push(line);
    if (Math.abs(Math.abs(line.slope) - 0.5) <= GRID_TOLERANCE) onGrid += line.length;
  }
  slanted.sort((a, b) => Math.abs(a.slope) - Math.abs(b.slope));
  const slantedLength = slanted.reduce((sum, line) => sum + line.length, 0);
  const half = slantedLength / 2;
  let medianSlope: number | null = null, walked = 0;
  for (const line of slanted) { walked += line.length; if (walked >= half) { medianSlope = round(Math.abs(line.slope)); break; } }
  return { lines: lines.length, length: Math.round(total), vertical: round(vertical / total), medianSlope,
    onGrid: slantedLength ? round(onGrid / slantedLength) : null };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
