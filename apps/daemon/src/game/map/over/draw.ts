import sharp from 'sharp';
import { gameMapPlace, type GameMapCell, type GameOverPoint } from '@openpixo/contracts';
import type { Laid, Layer } from './lay.js';

const WIDEST = 2048, ZOOMED = 1500, MOST_PARTS = 6;
/** In a smaller tile its number hides what is painted there. In pixels of the drawing. */
const READABLE = 64;
const LINE = '#35e6ff', CLOSED = '#ff3b4a', DOUBT = '#ff4df0', WORD = '#fff36b', WAY = '#3d7bff', THING = '#ffffff', PLACE = '#7dff6b';
const escape = (text: string) => text.replace(/[&<>"]/gu, one => `&#${one.charCodeAt(0)};`);
interface Window { left: number; top: number; width: number; height: number; scale: number }

/** The whole painting with the place over it. */
export async function drawOver(laid: Laid): Promise<Buffer> {
  const { width, height } = laid.painting, scale = Math.min(1, WIDEST / Math.max(width, height));
  return cut(laid, { left: 0, top: 0, width, height, scale });
}

/** Closer looks: at the grids whose numbers would be too small to read, and at every part of a way that wants one. */
export async function drawCloser(laid: Laid): Promise<Array<{ what: string; image: Buffer }>> {
  const { painting: { width, height }, layers, ways } = laid, windows: Array<Window & { what: string }> = [], base = Math.min(1, WIDEST / Math.max(width, height));
  for (const { grid: { nodes }, cells, id } of layers) {
    const all = nodes.flat(), xs = all.map(([x]) => x), ys = all.map(([, y]) => y), tile = tileWidth(nodes);
    if (tile * base >= READABLE) continue;
    const pad = tile, left = Math.max(0, Math.min(...xs) - pad), top = Math.max(0, Math.min(...ys) - pad), wide = Math.min(width, Math.max(...xs) + pad) - left, tall = Math.min(height, Math.max(...ys) + pad) - top;
    let scale = 88 / tile, across = 1, down = 1;
    for (;; scale *= 0.9) { across = Math.ceil(wide * scale / ZOOMED); down = Math.ceil(tall * scale / ZOOMED); if (across * down <= MOST_PARTS) break; }
    for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) windows.push({ left: left + wide * i / across, top: top + tall * j / down, width: wide / across, height: tall / down, scale, what: `${id ?? 'grid'}, ${cells.wide} by ${cells.deep}` });
  }
  for (const { way: { id, width: broad, points }, stretches, asides } of ways) {
    const spots = [...stretches.map(({ from, to, span }) => [from, to, ...inside(points, span)]), ...asides.filter(({ off }) => off > broad * 0.35).map(({ at, middle }) => [at, middle])];
    for (const spot of spots) {
      const pad = broad * 2.2, left = Math.max(0, Math.min(...spot.map(([x]) => x)) - pad), top = Math.max(0, Math.min(...spot.map(([, y]) => y)) - pad), right = Math.min(width, Math.max(...spot.map(([x]) => x)) + pad), bottom = Math.min(height, Math.max(...spot.map(([, y]) => y)) + pad);
      if (right - left < 8 || bottom - top < 8 || windows.some(one => one.what === id && one.left <= left + pad / 2 && one.top <= top + pad / 2 && one.left + one.width >= right - pad / 2 && one.top + one.height >= bottom - pad / 2)) continue;
      windows.push({ left, top, width: right - left, height: bottom - top, scale: Math.min(4, 900 / Math.max(right - left, bottom - top)), what: id });
    }
  }
  return Promise.all(windows.slice(0, MOST_PARTS * 2).map(async one => ({ what: one.what, image: await cut(laid, one) })));
}
const inside = (points: GameOverPoint[], [from, to]: [number, number]): GameOverPoint[] => {
  const far = points.map((_, i) => points.slice(1, i + 1).reduce((sum, point, n) => sum + Math.hypot(point[0] - points[n]![0], point[1] - points[n]![1]), 0)), whole = far.at(-1)! || 1;
  return points.filter((_, i) => far[i]! / whole >= from && far[i]! / whole <= to);
};
const tileWidth = (nodes: GameOverPoint[][]): number => { const z = nodes.length >> 1, x = nodes[0]!.length >> 1, a = nodes[z]![Math.max(0, x - 1)]!, b = nodes[z]![Math.max(1, x)]!, c = nodes[Math.max(0, z - 1)]![x]!, d = nodes[Math.max(1, z)]![x]!; return Math.abs(b[0] - a[0]) + Math.abs(d[0] - c[0]); };

async function cut(laid: Laid, { left, top, width, height, scale }: Window): Promise<Buffer> {
  const { painting } = laid, box = { left: Math.floor(left), top: Math.floor(top), width: 0, height: 0 };
  box.width = Math.min(painting.width - box.left, Math.max(1, Math.round(width))); box.height = Math.min(painting.height - box.top, Math.max(1, Math.round(height)));
  const wide = Math.max(1, Math.round(box.width * scale)), high = Math.max(1, Math.round(box.height * scale)), at = ([x, y]: readonly number[]): GameOverPoint => [Math.round((x! - box.left) * scale * 10) / 10, Math.round((y! - box.top) * scale * 10) / 10];
  const marks = [...(laid.layers.length ? [] : ruler(box, at, scale)), ...laid.layers.flatMap(layer => gridMarks(layer, at, scale)), ...thingMarks(laid, at), ...laid.ways.flatMap(way => wayMarks(way, at, scale))];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${high}" font-family="Arial, sans-serif" font-weight="700">${marks.join('')}</svg>`;
  return sharp(painting.data).flatten({ background: '#000000' }).extract(box).resize(wide, high, { fit: 'fill', kernel: 'lanczos3' }).toColourspace('srgb').composite([{ input: Buffer.from(svg) }]).png({ compressionLevel: 7 }).toBuffer();
}

const word = ([x, y]: readonly number[], text: string, size: number, color: string) => `<text x="${x}" y="${Math.round((y! + size * 0.36) * 10) / 10}" font-size="${Math.round(size * 10) / 10}" fill="${color}" stroke="#0a0d12" stroke-width="${Math.max(2, size / 5)}" paint-order="stroke" text-anchor="middle">${escape(text)}</text>`;
const shape = (points: GameOverPoint[], more: string) => `<polygon points="${points.map(point => point.join()).join(' ')}" ${more}/>`;

function gridMarks({ grid, cells: { wide, deep }, rows, walk, high, doubted }: Layer, at: (point: readonly number[]) => GameOverPoint, scale: number): string[] {
  const tile = tileWidth(grid.nodes) * scale, size = Math.min(17, tile * 0.2), out: string[] = [], late: string[] = [], corner = (x: number, z: number, up: number) => at(gameMapPlace(grid, [x, z], up));
  for (let z = 0; z < deep; z++) for (let x = 0; x < wide; x++) {
    const key = rows[z]![x]!, up = high(key), four = [corner(x, z, up), corner(x + 1, z, up), corner(x + 1, z + 1, up), corner(x, z + 1, up)], odd = doubted.has(z * wide + x), open = walk(key);
    (odd ? late : out).push(shape(four, `fill="${open ? 'none' : CLOSED}" fill-opacity="0.26" stroke="${odd ? DOUBT : LINE}" stroke-width="${odd ? 3 : 1.4}" stroke-opacity="0.9"`));
    if (tile >= READABLE) late.push(word(corner(x + 0.5, z + 0.5, up), `${x},${z}`, size, odd ? DOUBT : WORD));
  }
  // The numbers of its columns and rows stand around it, so that a cell can be named even where it is small.
  const edge = Math.max(12, Math.min(20, size * 1.2)), each = Math.max(1, Math.ceil(edge * 2.2 / Math.max(1, tile)));
  for (let x = 0; x < wide; x += each) for (const z of [-0.45, deep + 0.45]) late.push(word(corner(x + 0.5, z, 0), `x${x}`, edge, LINE));
  for (let z = 0; z < deep; z += each) for (const x of [-0.45, wide + 0.45]) late.push(word(corner(x, z + 0.5, 0), `z${z}`, edge, LINE));
  return [...out, ...late];
}

/** Boxes of the things that stand in the place, and rings where somebody or something is. */
function thingMarks({ things, places, layers: [layer] }: Laid, at: (point: readonly number[]) => GameOverPoint): string[] {
  if (!layer) return [];
  const { grid, rows, high } = layer, up = ([x, z]: GameMapCell) => high(rows[Math.floor(z)]?.[Math.floor(x)] ?? ''), spot = (x: number, z: number, more: number) => at(gameMapPlace(grid, [x, z], more));
  return [
    ...things.flatMap(({ id, covers, height, solid, at: foot }) => covers.flatMap(([x0, z0, x1, z1], n) => {
      const low = up(foot), ring = (more: number) => [spot(x0, z0, more), spot(x1, z0, more), spot(x1, z1, more), spot(x0, z1, more)], [bottom, top] = [ring(low), ring(low + height)], look = `fill="none" stroke="${THING}" stroke-width="2"${solid ? '' : ' stroke-dasharray="5 4"'}`;
      return [shape(bottom, `fill="${THING}" fill-opacity="0.22" stroke="${THING}" stroke-width="2.5"`), ...(height > 0.1 ? [shape(top, look), ...bottom.map((point, i) => `<path d="M${point.join(' ')}L${top[i]!.join(' ')}" ${look}/>`)] : []), ...(n ? [] : [word(spot((x0 + x1) / 2, (z0 + z1) / 2, low + height), id, 14, THING)])];
    })),
    ...places.flatMap(({ id, at: cell }) => { const [x, y] = spot(cell[0], cell[1], up(cell)); return [`<ellipse cx="${x}" cy="${y}" rx="9" ry="5" fill="none" stroke="${PLACE}" stroke-width="3"/>`, word([x, y - 14], id, 14, PLACE)]; }),
  ];
}

function wayMarks({ way: { points, width }, stretches, asides }: Laid['ways'][number], at: (point: readonly number[]) => GameOverPoint, scale: number): string[] {
  const line = (all: GameOverPoint[], color: string, broad: number, more = '') => `<polyline points="${all.map(point => at(point).join()).join(' ')}" fill="none" stroke="${color}" stroke-width="${broad}" stroke-linejoin="round" ${more}/>`, size = Math.max(13, Math.min(20, width * scale * 0.35));
  return [
    line(points, WAY, width * scale, 'stroke-opacity="0.32"'), line(points, WAY, 3),
    ...stretches.flatMap(({ from, to, span }) => { const part: GameOverPoint[] = [from, ...inside(points, span), to]; return [line(part, CLOSED, width * scale, 'stroke-opacity="0.3"'), line(part, CLOSED, 3)]; }),
    ...asides.map(({ at: from, middle }) => line([from, middle], DOUBT, 4)),
    ...points.flatMap((point, i) => { const [x, y] = at(point); return [`<circle cx="${x}" cy="${y}" r="${size * 0.68}" fill="#0a0d12" stroke="${WORD}" stroke-width="2"/>`, word([x, y], String(i + 1), size * 0.85, WORD)]; }),
  ];
}

/** Without a grid, the painting's own pixels say where something is. */
function ruler({ left, top, width, height }: { left: number; top: number; width: number; height: number }, at: (point: readonly number[]) => GameOverPoint, scale: number): string[] {
  const step = [20, 50, 100, 200, 500].find(one => one * scale >= 70) ?? 500, out: string[] = [], faint = 'stroke="#ffffff" stroke-opacity="0.35" stroke-width="1"';
  for (let x = Math.ceil((left + 1) / step) * step; x < left + width; x += step) { const [px, end] = at([x, top + height]); out.push(`<path d="M${px} 0V${end}" ${faint}/>`, word([px, 12], String(x), 13, WORD), word([px, end - 12], String(x), 13, WORD)); }
  for (let y = Math.ceil((top + 1) / step) * step; y < top + height; y += step) { const [end, py] = at([left + width, y]); out.push(`<path d="M0 ${py}H${end}" ${faint}/>`, word([20, py], String(y), 13, WORD), word([end - 20, py], String(y), 13, WORD)); }
  return out;
}
