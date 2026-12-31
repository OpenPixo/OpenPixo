// SPDX-License-Identifier: Apache-2.0
/** Other levels from the same cuts: longer beams, wider panels and towers joined as they are in the picture. */
import type { Picture } from './picture.js';
import { clamp, rect } from './geometry.js';
import { frameOf, WHOLE, type Box, type Part, type Pt } from './types.js';

const { min, max, floor, ceil, round } = Math;
export type Row = string | [string, number?, number?, string?];
type Seat = { on: string; sunk: number; step: number };

/** Draw the two caps once and fill only the middle, given as [start, end], with whole source pixels. Returns a texture key. */
export function tiled(picture: Picture, part: Part, width: number, height: number, across: Pt, down: Pt): string {
  const { textures } = picture.scene, frame = textures.getFrame(picture.key + ':parts', frameOf(part));
  const key = [picture.key, frame.name, width, height, ...across, ...down].join(':');
  if (textures.exists(key)) return key;
  const strips = (size: number, target: number, [start, end]: Pt): [from: number, to: number, length: number][] => {
    if (target < size || start < 0 || start >= end || end > size) throw new Error('Invalid repeat section for ' + part.id);
    const list: [number, number, number][] = [[0, 0, start]], cap = target - size + end;
    for (let at = start; at < cap; at += end - start) list.push([start, at, min(cap - at, end - start)]);
    return [...list, [end, cap, size - end]];
  };
  const texture = textures.createCanvas(key, width, height)!;
  for (const [u, x, w] of strips(frame.width, width, across))
    for (const [v, y, h] of strips(frame.height, height, down))
      if (w && h) texture.context.drawImage(frame.source.image as CanvasImageSource, frame.cutX + u, frame.cutY + v, w, h, x, y, w, h);
  texture.refresh();
  return key;
}

export class Builder {
  private readonly picture: Picture;
  private readonly painted = new Map<string, Box>(); // where the solid cuts stand in the picture, before a level moves them

  constructor(picture: Picture) {
    this.picture = picture;
    for (const { does, id, x, y, w, h } of picture.data.parts) if (does === 'solid') this.painted.set(id, { x, y, w, h });
  }

  stack(x: number, bottom: number, rows: Row[]): void {
    let below = '';
    for (const row of rows) {
      const [source, step, overlap, id] = typeof row === 'string' ? [row] : row;
      const seat = this.seat(source);
      x += step ?? (below && seat?.on === below ? seat.step : 0);
      bottom += (overlap ?? (below && seat ? seat.sunk : 0)) - this.picture.part(source).h;
      this.picture.place(source, x, bottom, id);
      below = source;
    }
  }

  // What a cut rests on in the picture, how far it sinks into it and how far it stands aside.
  private seat(id: string): Seat | undefined {
    const p = this.painted.get(id);
    if (!p) return undefined;
    const foot = p.y + p.h;
    let best: Seat | undefined, widest = 0;
    for (const [on, q] of this.painted) {
      if (on === id || q.y <= p.y + p.h * 0.4 || q.y > foot + 4 * this.picture.unit || q.y + q.h <= foot) continue;
      const shared = min(p.x + p.w, q.x + q.w) - max(p.x, q.x), fit = shared / max(p.w, q.w);
      if (fit > widest) { widest = fit; best = { on, sunk: max(0, foot - q.y), step: p.x - q.x }; }
    }
    return best;
  }

  repeat(id: string, width: number, middle?: Pt): void {
    const p = this.picture.part(id), [a, b] = middle ?? [floor(p.w * 0.4), ceil(p.w * 0.6)];
    const key = tiled(this.picture, p, width, p.h, [a, b], [0, p.h]), extra = width - p.w;
    const extend = (outline: Pt[]): Pt[] => outline.map(([x, y]) => [x + extra * clamp((x - a) / (b - a), 0, 1), y]);
    p.outline = extend(p.outline ?? rect(p.w, p.h));
    if (p.shapes) p.shapes = p.shapes.map(extend);
    p.w = width;
    this.picture.image(id).setTexture(key, WHOLE).setPosition(p.x + width / 2, p.y + p.h / 2);
    if (!p.bits?.length) return;
    // The painted shards are too short now, so the new strip is cut into its own.
    const texture = this.picture.scene.textures.get(key), count = ceil(width / (1.5 * p.h));
    p.bits = Array.from({ length: count }, (_, j) => {
      const x = round(j * width / count), w = round((j + 1) * width / count) - x;
      if (!texture.has(String(j))) texture.add(String(j), 0, x, 0, w, p.h);
      return { x: p.x + x, y: p.y, w, h: p.h };
    });
  }
}
