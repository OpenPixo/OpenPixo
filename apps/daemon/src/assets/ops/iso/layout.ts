import sharp from 'sharp';
import type { IsoLayoutDetail, IsoLayoutMeta } from '@openpixo/contracts';
import { depthAt, drawLine, fillPolygonDepth } from './raster.js';
import { layOutScene } from './scene.js';

/** Outline grey of every layout face. */
const OUTLINE = 40;
const MAX_SCENE_BYTES = 4 * 1024 * 1024;

export function hexRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** The grey layout image (RGB) and the ID map (R = id % 256, G = floor(id / 256)) of a laid-out scene. */
export function renderLayout(scene: ReturnType<typeof layOutScene>): { grey: Buffer; ids: Buffer } {
  const [width, height] = scene.meta.canvas;
  const [br, bg, bb] = hexRgb(scene.meta.background);
  const grey = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) { grey[i * 3] = br; grey[i * 3 + 1] = bg; grey[i * 3 + 2] = bb; }
  const ids = Buffer.alloc(width * height * 3);
  const depth = new Float32Array(width * height).fill(Number.NEGATIVE_INFINITY);
  for (const polygon of scene.polygons) {
    const g = polygon.grey, idLow = polygon.id & 255, idHigh = polygon.id >> 8;
    fillPolygonDepth(polygon.points, polygon.plane, width, height, depth, (x, y) => {
      const i = (y * width + x) * 3;
      if (!polygon.idOnly) { grey[i] = g; grey[i + 1] = g; grey[i + 2] = g; }
      ids[i] = idLow; ids[i + 1] = idHigh; ids[i + 2] = 0;
    });
  }
  // Outlines last, only where their face is the nearest thing (edges hidden behind other parts stay hidden).
  const slack = 4 / scene.meta.B;
  for (const polygon of scene.polygons) {
    if (polygon.idOnly) continue;
    const outline = (x: number, y: number) => {
      if (depthAt(polygon.plane, x, y) < depth[y * width + x]! - slack) return;
      const i = (y * width + x) * 3; grey[i] = OUTLINE; grey[i + 1] = OUTLINE; grey[i + 2] = OUTLINE;
    };
    polygon.points.forEach((point, k) => drawLine(point, polygon.points[(k + 1) % polygon.points.length]!, width, height, outline));
  }
  // Axis guides: lines only, over everything (they stand apart from other pieces).
  for (const line of scene.lines) {
    const [r, g, b] = line.rgb;
    const put = (x: number, y: number) => { const i = (y * width + x) * 3; grey[i] = r; grey[i + 1] = g; grey[i + 2] = b; };
    drawLine(line.from, line.to, width, height, put);
    if (line.thick) {
      const steep = Math.abs(line.to[1] - line.from[1]) > Math.abs(line.to[0] - line.from[0]);
      const [dx, dy] = steep ? [1, 0] : [0, 1];
      drawLine([line.from[0] + dx, line.from[1] + dy], [line.to[0] + dx, line.to[1] + dy], width, height, put);
    }
  }
  return { grey, ids };
}

/** A laid-out scene ready to store: its data, the layout image (grey shapes, RGB PNG) and its ID map. */
export interface IsoLayoutPlan {
  meta: IsoLayoutMeta;
  image: Buffer;
  map: Buffer;
  pieces: IsoLayoutDetail['pieces'];
}

/** Parses a scene (`IsoScene` as JSON text) and renders it; throws a plain message on a bad scene. */
export async function planIsoLayout(text: string): Promise<IsoLayoutPlan> {
  if (Buffer.byteLength(text) > MAX_SCENE_BYTES) throw new Error('The scene is too large');
  let scene: unknown;
  try { scene = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (error) { throw new Error(`The scene is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  const laid = layOutScene(scene);
  const meta: IsoLayoutMeta = laid.meta;
  const { grey, ids } = renderLayout(laid);
  const [width, height] = meta.canvas;
  const raw = { raw: { width, height, channels: 3 as const } };
  const [image, map] = await Promise.all([sharp(grey, raw).png().toBuffer(), sharp(ids, raw).png({ palette: false }).toBuffer()]);
  return { meta, image, map,
    pieces: meta.pieces.map(({ name, id, cut, guide, rect, anchorPx }) => ({ name, id, cut, guide: guide ?? 'exact', rect, anchorPx })) };
}
