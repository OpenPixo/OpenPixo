import type { GamePictureLayer, GamePicturePart } from '@openpixo/contracts';
import { boxOf, clamp, count, crop, edges, expand, maskOf, resample, retained, shrink, spread, type Box, type Ids, type Mask, type Rgb, type Size } from './raster.js';
import type { PictureReport } from './report.js';
import { MAP_COLOURS } from './requests.js';

/** From the colour map of one layer to numbered things. Works at 1000 pixels on the short side. */
export interface Thing extends GamePicturePart { name: string; area: number }
export interface LayerThings { ids: Ids; things: Thing[] }

/** Which name of the layer each pixel belongs to. Blends between two colours belong to nobody. */
export function readMap(map: Rgb, size: Size, names: number): Ids {
  const art = resample(map, size, 'linear'), { w, h } = size;
  const colours = [[0, 0, 0], ...MAP_COLOURS.slice(0, names).map(([, hex]) => [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16)))];
  const raw = new Int32Array(w * h);
  for (let i = 0; i < raw.length; i++) {
    let least = Infinity;
    for (let k = 0; k < colours.length; k++) {
      const c = colours[k]!, far = (art.data[i * 3]! - c[0]!) ** 2 + (art.data[i * 3 + 1]! - c[1]!) ** 2 + (art.data[i * 3 + 2]! - c[2]!) ** 2;
      if (far < least) { least = far; raw[i] = k; }
    }
  }
  const labels: Ids = { w, h, data: new Int32Array(w * h) }, around = new Array<number>(9);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let same = true;
    for (let n = 0; n < 9; n++) {
      around[n] = raw[clamp(y + Math.floor(n / 3) - 1, 0, h - 1) * w + clamp(x + n % 3 - 1, 0, w - 1)]!;
      if (around[n] !== around[0]) same = false;
    }
    labels.data[y * w + x] = same ? around[0]! : [...around].sort((a, b) => a - b)[4]!;
  }
  const flat = maskOf(size, i => {
    const id = labels.data[i]!, c = colours[id]!;
    return id && Math.max(Math.abs(art.data[i * 3]! - c[0]!), Math.abs(art.data[i * 3 + 1]! - c[1]!), Math.abs(art.data[i * 3 + 2]! - c[2]!)) < 48;
  });
  const surrounded = (i: number) => {
    const x = i % w, id = labels.data[i];
    return (x === 0 || labels.data[i - 1] === id) && (x === w - 1 || labels.data[i + 1] === id) && (i < w || labels.data[i - w] === id) && (i >= w * (h - 1) || labels.data[i + w] === id);
  };
  const out: Ids = { w, h, data: new Int32Array(w * h) };
  for (let id = 1; id < colours.length; id++) {
    const own = maskOf(size, i => labels.data[i] === id), pure = maskOf(size, i => own.data[i] && flat.data[i]), sure = maskOf(size, i => pure.data[i] && surrounded(i));
    const near = expand(count(sure) ? sure : pure, 2);
    for (let i = 0; i < own.data.length; i++) if (own.data[i] && near.data[i]) out.data[i] = id;
  }
  return out;
}

/** Repeats that touch: worn down until they part, then grown back. */
function splitTouching(mask: Mask, art: Rgb, wanted: number, least: number): Ids | null {
  const edge = edges(art), all = count(mask);
  for (const shape of [mask, maskOf(mask, i => mask.data[i] && edge.data[i]! < 48), maskOf(mask, i => mask.data[i] && edge.data[i]! < 22)]) {
    for (const part of [0, 0.04, 0.09, 0.16, 0.24, 0.32, 0.4]) {
      const core = shrink(shape, Math.round(Math.sqrt(all / wanted) * part)), pieces = retained(core, core, Math.max(least * 0.3, all * 0.045 / wanted));
      if (pieces.n !== wanted) continue;
      const ids = spread(pieces, mask, mask.w + mask.h), sizes = new Array<number>(wanted).fill(0);
      for (const id of ids.data) if (id) sizes[id - 1]!++;
      // Repeats are of a kind. Pieces of very different size are one thing torn apart.
      if (Math.max(...sizes) < 3 * Math.min(...sizes) && sizes.reduce((a, b) => a + b, 0) > 0.98 * all) return ids;
    }
  }
  return null;
}

function instances(mask: Mask, part: GamePicturePart, art: Rgb, report: PictureReport): Mask[] {
  const wanted = part.count ?? 0, least = Math.max(1, Math.round(part.least ?? 32));
  const radii = part.join !== undefined ? [part.join] : wanted ? [0, 1, 2, 3, 4, 6, 8, 12, 16, 24] : [2];
  let best: (Ids & { n: number }) | undefined;
  for (const radius of radii) {
    const found = retained(expand(mask, Math.round(radius)), mask, least, part.least === undefined ? 0.03 : 0);
    if (!best || Math.abs(found.n - wanted) < Math.abs(best.n - wanted)) best = found;
    if (!wanted || found.n <= wanted) break;
  }
  let { n } = best!, ids: Ids = best!;
  if (wanted && n > 0 && n < wanted) {
    const split = splitTouching(mask, art, wanted, least);
    if (split) { ids = split; n = wanted; }
  }
  if (wanted && n && n !== wanted) {
    report.warn(95, part.id, `found ${n} of ${wanted}. ${n < wanted ? 'Say in "what" that all of them are meant, or give touching objects separate names' : 'Increase "join" to group the loose pieces'}`);
  }
  return Array.from({ length: n }, (_, k) => maskOf(mask, i => mask.data[i] && ids.data[i] === k + 1))
    .map(group => ({ group, box: boxOf(group) })).sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y).map(one => one.group);
}

/** Every single thing of a layer. Three coins become coin1 to coin3, from left to right. */
/** One of the pieces is far from every other: most likely a neighbour's detail in the wrong colour. */
function strays(groups: Mask[], far: number): boolean {
  const boxes = groups.map(group => boxOf(group));
  return boxes.length > 1 && boxes.some((a, i) => boxes.every((b, j) => i === j || Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h)) > far));
}

export function layerThings(layer: GamePictureLayer, map: Ids, art: Rgb, report: PictureReport): LayerThings {
  const ids: Ids = { w: map.w, h: map.h, data: new Int32Array(map.data.length) }, things: Thing[] = [];
  layer.parts!.forEach((part, k) => {
    const own = maskOf(map, i => map.data[i] === k + 1), box: Box = boxOf(own, 1), groups = box.w ? instances(crop(own, box), part, crop(art, box), report) : [];
    if (!groups.length) report.warn(100, part.id, 'missing. Rewrite "what" to specify the visible location');
    if (!part.count && strays(groups, 0.25 * Math.max(map.w, map.h))) report.warn(88, part.id, 'came out in places far apart. One of them is something else: list that as a part of its own, or set "count" when all are meant');
    groups.forEach((group, j) => {
      things.push({ ...part, name: part.id + (groups.length > 1 ? j + 1 : ''), area: count(group) });
      for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) if (group.data[y * box.w + x]) ids.data[(box.y + y) * ids.w + box.x + x] = things.length;
    });
  });
  return { ids, things };
}
