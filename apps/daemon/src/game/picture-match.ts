import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { GAME_DRAWING_COVER, isGameBackdrop, type GameDrawing, type GameDrawingFault, type GameDrawnItem } from '@openpixo/contracts';

/**
 * How a captured screen differs from its picture where the pieces themselves are sound: a backdrop
 * painted crisp where the picture has it out of focus, a piece of another size or another colour.
 * An agent repainted a level select "to match" and called it done; the user saw at once that the
 * tiles, tabs and buttons were others and that the castle behind had lost its depth of field
 * (弹弓小巫师 run, 2026-12-26). The limits come from that game's screens: a matching one stays well below.
 */

/** Pixels of the long side both images are compared at. */
const LONG_SIDE = 1280;
/** Part of the open backdrop that must differ. Matching screens reached 0.05, or 0.11 where the scene was another one. */
const DEPTH_SHARE = 0.2;
/** An edge this many times wider than the other is out of focus beside it. */
const DEPTH_TIMES = 1.7;
/** How well a piece's outline is found in the picture before anything is said about it. A bar matches itself at any length. */
const FOUND = 0.55, FOUND_LONG = 0.62;
const SIZE_LEAST = 0.08, SIZE_GAIN = 0.05;
/** CIE76 distance between two faces. Matching pieces stayed under 7, a locked tile painted as an open one had 13.6. */
const COLOUR_LEAST = 11;
const MAX_PIECES = 14;

interface Pixels { width: number; height: number; data: Buffer }
type Box = [number, number, number, number];

const load = async (image: Buffer, width: number, height: number, blur = 0): Promise<Pixels> => {
  let picture = sharp(image, { limitInputPixels: 64_000_000 }).flatten({ background: '#000' }).removeAlpha().toColourspace('srgb').resize(width, height, { fit: 'fill' });
  if (blur) picture = picture.blur(blur);
  return { width, height, data: await picture.raw().toBuffer() };
};

/** How strongly each pixel differs from its right and lower neighbour, in the channel where it shows most. */
function edges({ width, height, data }: Pixels, cap: number): Float32Array {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height - 1; y++) for (let x = 0; x < width - 1; x++) {
    const i = (y * width + x) * 3;
    let most = 0;
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(data[i + c]! - data[i + 3 + c]!), Math.abs(data[i + c]! - data[i + width * 3 + c]!));
    out[y * width + x] = Math.min(most, cap);
  }
  return out;
}

const at = (sorted: number[], part: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))]!;
const median = (values: number[]) => at([...values].sort((a, b) => a - b), 0.5);

/** The width in pixels of the hardest edge in one cell, or null in a flat one. Independent of contrast, so haze is not taken for blur. */
function edgeWidth({ width, data }: Pixels, left: number, top: number, w: number, h: number): number | null {
  const light: number[] = [], steps: number[] = [];
  const value = (x: number, y: number) => { const i = (y * width + x) * 3; return 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!; };
  for (let y = top; y < top + h; y++) for (let x = left; x < left + w; x++) {
    const here = value(x, y);
    light.push(here);
    if (x < left + w - 1 && y < top + h - 1) steps.push(Math.max(Math.abs(here - value(x + 1, y)), Math.abs(here - value(x, y + 1))));
  }
  light.sort((a, b) => a - b); steps.sort((a, b) => a - b);
  const range = at(light, 0.98) - at(light, 0.02);
  return range < 24 ? null : range / Math.max(1, at(steps, 0.99));
}

/** Whether the open part of the backdrop is in focus where the picture's is not, or the other way round. */
function depthFault(target: Pixels, game: Pixels, drawing: GameDrawing): GameDrawingFault | null {
  const backdrop = drawing.items.find(isGameBackdrop);
  if (!backdrop || !drawing.covered) return null;
  const upright = target.height > target.width, columns = upright ? GAME_DRAWING_COVER.short : GAME_DRAWING_COVER.long, rows = upright ? GAME_DRAWING_COVER.long : GAME_DRAWING_COVER.short;
  const w = Math.floor(target.width / columns), h = Math.floor(target.height / rows);
  const cells = new Map<number, [number | null, number | null]>();
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    if (drawing.covered[y * columns + x] === '0') cells.set(y * columns + x, [edgeWidth(target, x * w, y * h, w, h), edgeWidth(game, x * w, y * h, w, h)]);
  }
  let judged = 0, sharper = 0, softer = 0;
  for (const [index, own] of cells) {
    if (!own[0] || !own[1]) continue;
    // With its neighbours, so a tower a few pixels further left is still compared with a tower.
    const x = index % columns, near: Array<[number | null, number | null]> = [];
    for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) { const cell = x + dx < 0 || x + dx >= columns ? undefined : cells.get(index + dy * columns + dx); if (cell) near.push(cell); }
    const wanted = near.flatMap(cell => cell[0] ?? []), shown = near.flatMap(cell => cell[1] ?? []);
    if (wanted.length < 3 || shown.length < 3) continue;
    judged++;
    const ratio = median(wanted) / median(shown);
    if (ratio > DEPTH_TIMES) sharper++; else if (ratio < 1 / DEPTH_TIMES) softer++;
  }
  const most = Math.max(sharper, softer);
  if (judged < 12 || most / judged <= DEPTH_SHARE) return null;
  return { kind: sharper >= softer ? 'too-sharp' : 'too-soft', name: backdrop.name, share: Math.round(most / judged * 100) / 100 };
}

/** The same piece in the picture: its outline, looked for around its own place at every size from 0.76 to 1.36. */
function findPiece(target: Float32Array, game: Float32Array, width: number, height: number, [left, top, w, h]: Box): { score: number; scale: number; box: Box } | null {
  // Only the rim: numbers, words and stars on a tile are rarely the same ones.
  const step = Math.max(1, Math.sqrt(w * h * 0.64 / 2500)), points: Array<[number, number, number]> = [];
  for (let y = 0.5; y < h; y += step) for (let x = 0.5; x < w; x += step) {
    const u = x / w, v = y / h, gx = Math.round(left + x), gy = Math.round(top + y);
    if (Math.min(u, 1 - u, v, 1 - v) < 0.2 && gx >= 0 && gy >= 0 && gx < width && gy < height) points.push([u - 0.5, v - 0.5, game[gy * width + gx]!]);
  }
  if (points.length < 60) return null;
  const mean = points.reduce((sum, point) => sum + point[2], 0) / points.length;
  const spread = Math.sqrt(points.reduce((sum, point) => sum + (point[2] - mean) ** 2, 0));
  if (!spread) return null;
  const score = (scale: number, x: number, y: number) => {
    let sum = 0, squares = 0, both = 0;
    for (const [u, v, value] of points) {
      const tx = Math.round(x + u * w * scale), ty = Math.round(y + v * h * scale);
      const there = tx < 0 || ty < 0 || tx >= width || ty >= height ? 0 : target[ty * width + tx]!;
      sum += there; squares += there * there; both += (value - mean) * there;
    }
    return both / (spread * Math.sqrt(Math.max(1e-6, squares - sum * sum / points.length)));
  };
  const cx = left + w / 2, cy = top + h / 2;
  let best = { score: -1, scale: 1, x: cx, y: cy }, same = -1;
  const look = (scales: number[], x0: number, y0: number, reach: number, stride: number) => {
    for (const scale of scales) for (let y = y0 - reach; y <= y0 + reach; y += stride) for (let x = x0 - reach; x <= x0 + reach; x += stride) {
      const value = score(scale, x, y);
      if (Math.abs(scale - 1) < 0.03) same = Math.max(same, value);
      if (value > best.score) best = { score: value, scale, x, y };
    }
  };
  look(Array.from({ length: 16 }, (_, i) => 0.76 + i * 0.04), cx, cy, 24, 2);
  look([-0.03, -0.02, -0.01, 0, 0.01, 0.02, 0.03].map(d => best.scale + d), best.x, best.y, 2, 1);
  look([0.98, 1, 1.02], best.x, best.y, 3, 1);
  // Best at the end of the range is no size: the search ran into an inner line or a neighbour.
  if (best.scale < 0.78 || best.scale > 1.34) return null;
  // Nearly as good at its own size: nothing to say about it.
  const scale = best.score - same < SIZE_GAIN ? 1 : best.scale;
  return { score: best.score, scale, box: [best.x - w * scale / 2, best.y - h * scale / 2, w * scale, h * scale] };
}

const linear = (value: number) => { const v = value / 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
function lab([r, g, b]: number[]): [number, number, number] {
  const [x, y, z] = [[0.4124, 0.3576, 0.1805, 0.9505], [0.2126, 0.7152, 0.0722, 1], [0.0193, 0.1192, 0.9505, 1.089]]
    .map(([p, q, s, white]) => (p! * linear(r!) + q! * linear(g!) + s! * linear(b!)) / white!).map(v => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116) as [number, number, number];
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The middle colour of a piece between its rim and its lettering, so that neither a highlight nor a crack decides, or null when no colour stands out there (a figure, a scene). */
function faceColour({ width, height, data }: Pixels, [left, top, w, h]: Box): number[] | null {
  const bins = new Map<number, number>();
  let total = 0;
  const counts = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  for (let y = Math.max(0, Math.round(top)); y < Math.min(height, top + h); y++) for (let x = Math.max(0, Math.round(left)); x < Math.min(width, left + w); x++) {
    const u = (x - left) / w, v = (y - top) / h, inside = Math.min(u, 1 - u, v, 1 - v);
    if (inside < 0.12 || inside > 0.28) continue;
    const i = (y * width + x) * 3, key = (data[i]! >> 4) << 8 | (data[i + 1]! >> 4) << 4 | data[i + 2]! >> 4;
    bins.set(key, (bins.get(key) ?? 0) + 1); total++;
    for (let c = 0; c < 3; c++) counts[c]![data[i + c]!]!++;
  }
  if (!total || Math.max(...bins.values()) / total < 0.12) return null;
  return counts.map(channel => { let seen = 0; return channel.findIndex(count => (seen += count) >= total / 2); });
}
const hex = (colour: number[]) => `#${colour.map(value => value.toString(16).padStart(2, '0')).join('')}`;

/** Everything of the above, the backdrop first. Empty when the picture has another shape than the screen, which then cannot be laid over it. */
export async function gamePictureDifferences(targetFile: string, capture: Buffer, drawing: GameDrawing | null): Promise<GameDrawingFault[]> {
  if (!drawing) return [];
  // Read here: sharp keeps a file it opened by path locked on Windows.
  const wanted = await readFile(targetFile);
  const page = await sharp(capture).metadata(), picture = await sharp(wanted, { limitInputPixels: 64_000_000 }).metadata();
  if (!page.width || !page.height || !picture.width || !picture.height || Math.abs(page.width / page.height / (picture.width / picture.height) - 1) > 0.03) return [];
  const scale = LONG_SIDE / Math.max(page.width, page.height), width = Math.round(page.width * scale), height = Math.round(page.height * scale);
  const halfWidth = Math.round(width / 2), halfHeight = Math.round(height / 2);
  const [target, game, smallTarget, smallGame] = await Promise.all([load(wanted, width, height), load(capture, width, height),
    load(wanted, halfWidth, halfHeight, 0.8), load(capture, halfWidth, halfHeight, 0.8)]);
  const faults: GameDrawingFault[] = [], depth = depthFault(target, game, drawing);
  if (depth) faults.push(depth);
  const targetEdges = edges(smallTarget, 90), gameEdges = edges(smallGame, 90);
  const area = (item: GameDrawnItem) => item.box[2] * item.box[3];
  const pieces = drawing.items.filter(item => item.kind === 'picture' && !item.soft && !item.missing && area(item) >= 0.004 && area(item) < 0.5).slice(0, MAX_PIECES);
  const said = new Set<string>();
  for (const item of pieces) {
    if (said.has(item.name)) continue;
    const box = item.box.map((part, i) => part * (i % 2 ? halfHeight : halfWidth)) as Box;
    const found = findPiece(targetEdges, gameEdges, halfWidth, halfHeight, box);
    if (!found || found.score < (Math.max(box[2] / box[3], box[3] / box[2]) > 2.5 ? FOUND_LONG : FOUND)) continue;
    const onCanvas = (times: number): [number, number] => [Math.round(item.box[2] * drawing.width * times), Math.round(item.box[3] * drawing.height * times)];
    if (Math.abs(found.scale - 1) >= SIZE_LEAST) { faults.push({ kind: 'size', name: item.name, shown: onCanvas(1), wanted: onCanvas(found.scale) }); said.add(item.name); }
    const full = (value: Box) => value.map(part => part * 2) as Box;
    const there = faceColour(target, full(found.box)), shown = faceColour(game, full(box));
    if (!there || !shown) continue;
    const a = lab(there), b = lab(shown);
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) >= COLOUR_LEAST) { faults.push({ kind: 'colour', name: item.name, shown: hex(shown), wanted: hex(there) }); said.add(item.name); }
  }
  return faults;
}
