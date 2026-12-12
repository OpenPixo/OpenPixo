import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { IsoBlockoutDetail, IsoBlockoutMeta } from '@openpixo/contracts';
import { writeNew } from '../files.js';
import type { OpPlan } from '../images.js';
import { depthAt, drawLine, fillPolygonDepth } from './raster.js';
import { layOutScene } from './scene.js';

/** Outline grey of every blockout face. */
const OUTLINE = 40;
const MAX_SCENE_BYTES = 4 * 1024 * 1024;

export function hexRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** The grey blockout (RGB) and the ID map (R = id % 256, G = floor(id / 256)) of a laid-out scene. */
export function renderBlockout(scene: ReturnType<typeof layOutScene>): { grey: Buffer; ids: Buffer } {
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

/**
 * `iso-blockout`: a scene JSON (`IsoScene`) → `<stem>-blockout.png` (grey, to paint over),
 * `<stem>-id.png` (exact flat colours) and `<stem>-blockout.json` (`IsoBlockoutMeta`, read by `iso-cut`).
 */
export async function planIsoBlockout(source: string, file: string, out: string): Promise<OpPlan> {
  if (path.posix.extname(source).toLowerCase() !== '.json') throw new Error('iso blockout takes a scene .json file');
  const text = await readFile(file, 'utf8');
  if (Buffer.byteLength(text) > MAX_SCENE_BYTES) throw new Error('The scene file is too large');
  let scene: unknown;
  try { scene = JSON.parse(text.replace(/^﻿/, '')); } catch (error) { throw new Error(`The scene is not valid JSON: ${error instanceof Error ? error.message : String(error)}`); }
  const laid = layOutScene(scene);
  const stem = path.posix.basename(source, path.posix.extname(source));
  const names = { blockout: `${stem}-blockout.png`, idMap: `${stem}-id.png`, meta: `${stem}-blockout.json` };
  const meta: IsoBlockoutMeta = { version: 1, B: laid.meta.B, canvas: laid.meta.canvas, background: laid.meta.background,
    files: { blockout: names.blockout, idMap: names.idMap }, pieces: laid.meta.pieces, faces: laid.meta.faces };
  const { grey, ids } = renderBlockout(laid);
  const [width, height] = laid.meta.canvas;
  const raw = { raw: { width, height, channels: 3 as const } };
  const [greyPng, idPng] = await Promise.all([sharp(grey, raw).png().toBuffer(), sharp(ids, raw).png({ palette: false }).toBuffer()]);
  const detail: IsoBlockoutDetail = { B: meta.B, canvas: meta.canvas,
    pieces: meta.pieces.map(({ name, id, cut, guide, rect, anchorPx }) => ({ name, id, cut, guide: guide ?? 'exact', rect, anchorPx })) };
  return {
    outputs: [path.posix.join(out, names.meta), path.posix.join(out, names.blockout), path.posix.join(out, names.idMap)],
    detail: detail as unknown as Record<string, unknown>,
    produce: async ([metaFile, greyFile, idFile]) => {
      await writeNew(metaFile!, `${JSON.stringify(meta, null, 1)}\n`);
      await writeNew(greyFile!, greyPng);
      await writeNew(idFile!, idPng);
    },
  };
}
