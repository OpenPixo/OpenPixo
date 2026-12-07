/**
 * A small software rasteriser for posed characters: textured triangles with bilinear sampling and premultiplied
 * alpha, drawn back to front into an RGBA buffer, written as PNG with sharp. Plus a contact sheet of frames.
 *
 * Posed vertices are in the character's own space (y up); a `View` maps them to the screen (y down).
 */

import sharp from 'sharp';
import type { PoseFrame } from './pose/character.js';

/** RGBA pixels, premultiplied, 0..1, rows top to bottom. */
export interface Raster {
  width: number;
  height: number;
  data: Float32Array;
}

export type RGBA = [number, number, number, number];

/** screen x = originX + x * scale, screen y = originY - y * scale. */
export interface View {
  scale: number;
  originX: number;
  originY: number;
}

export function createRaster(width: number, height: number, background: RGBA = [0, 0, 0, 0]): Raster {
  const data = new Float32Array(width * height * 4);
  const [r, g, b, a] = background;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r * a;
    data[i + 1] = g * a;
    data[i + 2] = b * a;
    data[i + 3] = a;
  }
  return { width, height, data };
}

/** Decode a PNG (the atlas) into a premultiplied texture. */
export async function decodeTexture(png: Buffer): Promise<Raster> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = new Float32Array(info.width * info.height * 4);
  for (let i = 0; i < out.length; i += 4) {
    const a = data[i + 3]! / 255;
    out[i] = (data[i]! / 255) * a;
    out[i + 1] = (data[i + 1]! / 255) * a;
    out[i + 2] = (data[i + 2]! / 255) * a;
    out[i + 3] = a;
  }
  return { width: info.width, height: info.height, data: out };
}

const SAMPLE: RGBA = [0, 0, 0, 0];

/** Bilinear sample at u, v (0..1, v down), clamped to the edge. */
function sampleBilinear(tex: Raster, u: number, v: number, out: RGBA): RGBA {
  const W = tex.width;
  const H = tex.height;
  let x = u * W - 0.5;
  let y = v * H - 0.5;
  x = x < 0 ? 0 : x > W - 1 ? W - 1 : x;
  y = y < 0 ? 0 : y > H - 1 ? H - 1 : y;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, W - 1);
  const y1 = Math.min(y0 + 1, H - 1);
  const fx = x - x0;
  const fy = y - y0;
  const d = tex.data;
  const i00 = (y0 * W + x0) * 4;
  const i10 = (y0 * W + x1) * 4;
  const i01 = (y1 * W + x0) * 4;
  const i11 = (y1 * W + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  for (let c = 0; c < 4; c++) out[c] = d[i00 + c]! * w00 + d[i10 + c]! * w10 + d[i01 + c]! * w01 + d[i11 + c]! * w11;
  return out;
}

/** Draw one textured mesh. `vertices` in character space, `uvs` 0..1 (v down), `tint` multiplies colour and alpha. */
export function drawMesh(
  target: Raster,
  tex: Raster,
  vertices: ArrayLike<number>,
  uvs: ArrayLike<number>,
  triangles: ArrayLike<number>,
  view: View,
  tint: RGBA = [1, 1, 1, 1],
): void {
  const { width: W, height: H, data } = target;
  const [tr, tg, tb, ta] = tint;
  const sx = (i: number): number => view.originX + vertices[i * 2]! * view.scale;
  const sy = (i: number): number => view.originY - vertices[i * 2 + 1]! * view.scale;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const i0 = triangles[t]!;
    const i1 = triangles[t + 1]!;
    const i2 = triangles[t + 2]!;
    const x0 = sx(i0);
    const y0 = sy(i0);
    const x1 = sx(i1);
    const y1 = sy(i1);
    const x2 = sx(i2);
    const y2 = sy(i2);
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-9) continue;
    const inv = 1 / area;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    const u0 = uvs[i0 * 2]!;
    const v0 = uvs[i0 * 2 + 1]!;
    const u1 = uvs[i1 * 2]!;
    const v1 = uvs[i1 * 2 + 1]!;
    const u2 = uvs[i2 * 2]!;
    const v2 = uvs[i2 * 2 + 1]!;
    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        // barycentric weights of vertices 0, 1, 2 (same sign as area inside)
        const b0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * inv;
        const b1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * inv;
        const b2 = 1 - b0 - b1;
        if (b0 < 0 || b1 < 0 || b2 < 0) continue;
        const s = sampleBilinear(tex, b0 * u0 + b1 * u1 + b2 * u2, b0 * v0 + b1 * v1 + b2 * v2, SAMPLE);
        const a = s[3] * ta;
        if (a <= 0) continue;
        const o = (py * W + px) * 4;
        const k = 1 - a;
        data[o] = s[0] * tr * ta + data[o]! * k;
        data[o + 1] = s[1] * tg * ta + data[o + 1]! * k;
        data[o + 2] = s[2] * tb * ta + data[o + 2]! * k;
        data[o + 3] = a + data[o + 3]! * k;
      }
    }
  }
}

/** Draw a posed frame's meshes back to front. */
export function drawFrame(target: Raster, tex: Raster, frame: PoseFrame, view: View, tint?: RGBA): void {
  for (const m of frame.meshes) drawMesh(target, tex, m.vertices, m.mesh.uvs, m.mesh.triangles, view, tint);
}

/** Box-filter a raster down by an integer factor. */
export function downsample(src: Raster, factor: number): Raster {
  if (factor <= 1) return src;
  const W = Math.floor(src.width / factor);
  const H = Math.floor(src.height / factor);
  const out = new Float32Array(W * H * 4);
  const n = factor * factor;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * src.width + x * factor + dx) * 4;
          for (let c = 0; c < 4; c++) out[o + c]! += src.data[i + c]!;
        }
      }
      for (let c = 0; c < 4; c++) out[o + c]! /= n;
    }
  }
  return { width: W, height: H, data: out };
}

/** 8-bit straight-alpha RGBA bytes of a premultiplied raster. */
export function toRGBA8(r: Raster): Buffer {
  const out = Buffer.alloc(r.width * r.height * 4);
  const d = r.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]!;
    const k = a > 1e-6 ? 1 / a : 0;
    out[i] = Math.round(Math.min(1, d[i]! * k) * 255);
    out[i + 1] = Math.round(Math.min(1, d[i + 1]! * k) * 255);
    out[i + 2] = Math.round(Math.min(1, d[i + 2]! * k) * 255);
    out[i + 3] = Math.round(Math.min(1, a) * 255);
  }
  return out;
}

export async function encodePng(r: Raster): Promise<Buffer> {
  return sharp(toRGBA8(r), { raw: { width: r.width, height: r.height, channels: 4 } }).png().toBuffer();
}

/** Bounds x0, y0, x1, y1 (character space, y up) of every posed vertex of the frames. */
export function frameBounds(frames: readonly PoseFrame[]): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of frames) {
    for (const m of f.meshes) {
      const v = m.vertices;
      for (let i = 0; i < v.length; i += 2) {
        const x = v[i]!;
        const y = v[i + 1]!;
        if (x < b[0]) b[0] = x;
        if (x > b[2]) b[2] = x;
        if (y < b[1]) b[1] = y;
        if (y > b[3]) b[3] = y;
      }
    }
  }
  return b;
}

/** A view that fits `bounds` (character space, y up) into a w x h box with `pad` pixels around it. */
export function fitView(bounds: readonly number[], w: number, h: number, pad = 8): View {
  const [x0, y0, x1, y1] = bounds as [number, number, number, number];
  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);
  const scale = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
  return { scale, originX: w / 2 - ((x0 + x1) / 2) * scale, originY: h / 2 + ((y0 + y1) / 2) * scale };
}

/** Render one frame alone into a w x h PNG, fitted to its own bounds unless a view is given. */
export async function renderFramePng(
  tex: Raster,
  frame: PoseFrame,
  o: { width: number; height: number; view?: View; background?: RGBA; supersample?: number },
): Promise<Buffer> {
  const ss = Math.max(1, Math.round(o.supersample ?? 2));
  const view = o.view ?? fitView(frameBounds([frame]), o.width, o.height);
  const big = createRaster(o.width * ss, o.height * ss, o.background ?? [0, 0, 0, 0]);
  drawFrame(big, tex, frame, { scale: view.scale * ss, originX: view.originX * ss, originY: view.originY * ss });
  return encodePng(downsample(big, ss));
}

export interface ContactSheetOptions {
  /** Frames per row. */
  columns: number;
  cellWidth: number;
  cellHeight: number;
  /** One label per frame, drawn in its cell's top-left corner. */
  labels?: readonly string[];
  background?: RGBA;
  /** Grid line colour between cells. */
  grid?: RGBA;
  /** Render at this many times the size and filter down (default 2). */
  supersample?: number;
  /** Character-space bounds every cell shows; default: all frames' bounds, so motion reads across cells. */
  bounds?: readonly number[];
}

const xmlEscape = (s: string): string => s.replace(/[<>&"']/gu, (c) => `&#${c.charCodeAt(0)};`);

/** A grid of frames, all at the same scale and placement, as a PNG. */
export async function renderContactSheet(tex: Raster, frames: readonly PoseFrame[], o: ContactSheetOptions): Promise<Buffer> {
  const ss = Math.max(1, Math.round(o.supersample ?? 2));
  const cols = Math.max(1, o.columns);
  const rows = Math.max(1, Math.ceil(frames.length / cols));
  const cw = o.cellWidth;
  const ch = o.cellHeight;
  const W = cols * cw;
  const H = rows * ch;
  const labelBand = o.labels ? 18 : 0;
  const view = fitView(o.bounds ?? frameBounds(frames), cw, ch - labelBand, 6);
  const sheet = createRaster(W, H, o.background ?? [0.86, 0.86, 0.88, 1]);
  const cellBg: RGBA = [0, 0, 0, 0];
  frames.forEach((f, i) => {
    const big = createRaster(cw * ss, ch * ss, cellBg);
    drawFrame(big, tex, f, { scale: view.scale * ss, originX: view.originX * ss, originY: (view.originY + labelBand) * ss });
    const cell = downsample(big, ss);
    const ox = (i % cols) * cw;
    const oy = Math.floor(i / cols) * ch;
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const s = (y * cw + x) * 4;
        const a = cell.data[s + 3]!;
        if (a <= 0) continue;
        const d = ((oy + y) * W + ox + x) * 4;
        const k = 1 - a;
        for (let c = 0; c < 3; c++) sheet.data[d + c] = cell.data[s + c]! + sheet.data[d + c]! * k;
        sheet.data[d + 3] = a + sheet.data[d + 3]! * k;
      }
    }
  });
  const grid = o.grid ?? [0.6, 0.6, 0.65, 1];
  const line = (x: number, y: number): void => {
    const d = (y * W + x) * 4;
    sheet.data[d] = grid[0] * grid[3];
    sheet.data[d + 1] = grid[1] * grid[3];
    sheet.data[d + 2] = grid[2] * grid[3];
    sheet.data[d + 3] = grid[3];
  };
  for (let c = 1; c < cols; c++) for (let y = 0; y < H; y++) line(c * cw, y);
  for (let r = 1; r < rows; r++) for (let x = 0; x < W; x++) line(x, r * ch);
  let img = sharp(toRGBA8(sheet), { raw: { width: W, height: H, channels: 4 } });
  if (o.labels && o.labels.length) {
    const texts = o.labels
      .slice(0, frames.length)
      .map((l, i) => `<text x="${(i % cols) * cw + 5}" y="${Math.floor(i / cols) * ch + 13}">${xmlEscape(l)}</text>`)
      .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><style>text{font:12px sans-serif;fill:#222}</style>${texts}</svg>`;
    img = img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]);
  }
  return img.png().toBuffer();
}
