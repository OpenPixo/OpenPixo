import sharp from 'sharp';
import { gameMapCameraBox, type GameMap, type GameMapCell, type GameMapFinding } from '@openpixo/contracts';
import { hexRgb } from '../../assets/ops/iso/layout.js';
import { project } from '../../assets/ops/iso/scene.js';
import { nearness, type MapView } from './view.js';
import type { Floor } from './walk.js';

const MARGIN = 24, WIDEST = 2048, NIGHT: [number, number, number] = [16, 20, 26];
const MARK = { start: '#ffffff', exit: '#40e0ff', person: '#ffd84a', spawn: '#ff8a5c', problem: '#ff2f3f' };
const escape = (text: string) => text.replace(/[&<>"]/gu, one => `&#${one.charCodeAt(0)};`);
/** A calm colour for each kind of thing, so that repeats show. */
function tint(kind: string): [number, number, number] {
  let hash = 0;
  for (const letter of kind) hash = (hash * 31 + letter.codePointAt(0)!) >>> 0;
  const turn = hash % 360 * Math.PI / 180;
  return [1 + 0.13 * Math.cos(turn), 1 + 0.13 * Math.cos(turn - 2.1), 1 + 0.13 * Math.cos(turn + 2.1)];
}

/**
 * The place as the game's camera sees it, in flat colours and plain shapes: enough to judge how it is laid
 * out before anything is painted. Problems are numbered in the order of the findings.
 */
export async function drawMap(map: GameMap, floor: Floor, view: MapView, findings: readonly GameMapFinding[] = []): Promise<Buffer> {
  const { width, height, tile, origin } = view, pixels = Buffer.alloc(width * height * 3);
  const colors = new Map(Object.entries(map.ground.kinds).map(([key, kind]) => [key, kind.color ? hexRgb(kind.color) : null]));
  const tints = floor.things.map(thing => tint(thing.kind));
  const wrong = new Set(findings.filter(found => found.level === 'problem').flatMap(found => 'ids' in found ? found.ids : 'by' in found && found.by ? [found.by] : []));
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, who = view.who[i]!;
    // The floor under this pixel, and whether a thing's box starts below it.
    const a = (x + 0.5 - origin[0]) / (tile / 2), b = (y + 0.5 - origin[1]) / (tile / 4), cx = (a + b) / 2, cz = (b - a) / 2;
    let rgb: readonly number[] = NIGHT, there = false;
    if (who >= 0 && view.depth[i]! >= nearness([cx, 0, cz]) - 0.05) {
      const light = view.light[i]!;
      rgb = wrong.has(floor.things[who]!.id) ? [light * 1.1 + 30, light * 0.35, light * 0.35] : tints[who]!.map(part => light * part * 0.95);
      there = true;
    } else {
      const color = colors.get(floor.ground([cx, cz]));
      if (color) {
        const edge = Math.min(cx - Math.floor(cx), Math.ceil(cx) - cx, cz - Math.floor(cz), Math.ceil(cz) - cz) * tile < 1.1;
        rgb = edge ? color.map(part => part * 0.78) : color;
        there = true;
      }
    }
    if (there) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    for (let c = 0; c < 3; c++) pixels[i * 3 + c] = Math.min(255, Math.round(rgb[c]!));
  }
  if (right < left) { left = 0; top = 0; right = width - 1; bottom = height - 1; }

  const size = Math.max(13, Math.round(tile * 0.26)), at = ([x, z]: GameMapCell, up = 0) => project([x, up, z], origin, tile).map(v => Math.round(v * 10) / 10) as [number, number];
  const word = (x: number, y: number, text: string, color: string) => `<text x="${x}" y="${y}" fill="${color}" stroke="#0a0d12" stroke-width="3" paint-order="stroke" text-anchor="middle">${escape(text)}</text>`;
  const ring = (cell: GameMapCell, text: string, color: string) => { const [x, y] = at(cell); return `<ellipse cx="${x}" cy="${y}" rx="${tile * 0.3}" ry="${tile * 0.15}" fill="none" stroke="${color}" stroke-width="2.5"/>${word(x, y + tile * 0.15 + size, text, color)}`; };
  const figure = (cell: GameMapCell, text: string, color: string) => { const [x, y] = at(cell), [, head] = at(cell, 1); return `<path d="M${x} ${y}V${head}" stroke="${color}" stroke-width="${tile * 0.07}" stroke-linecap="round"/><ellipse cx="${x}" cy="${y}" rx="${tile * 0.14}" ry="${tile * 0.07}" fill="${color}"/>${word(x, head - 5, text, color)}`; };
  const shown = gameMapCameraBox(map), small = tile / map.tile;
  const marks = [
    ...(shown ? [`<rect x="${shown.left * small + origin[0]}" y="${shown.top * small + origin[1]}" width="${shown.width * small}" height="${shown.height * small}" fill="none" stroke="#ffffff" stroke-width="2" stroke-dasharray="14 8"/>`] : []),
    ...(map.exits ?? []).map(exit => ring(exit.at, exit.id, MARK.exit)),
    ...(map.spawns ?? []).map(spawn => ring(spawn.at, spawn.id, MARK.spawn)),
    ...(map.people ?? []).map(person => [
      ...(person.walk?.length ? [`<polyline points="${person.walk.map(cell => at(cell).join()).join(' ')}" fill="none" stroke="${MARK.person}" stroke-width="2" stroke-dasharray="5 5"/>`] : []),
      figure(person.at ?? person.walk![0]!, person.id, MARK.person),
    ].join('')),
    figure(map.start, 'start', MARK.start),
    ...findings.map((found, i) => {
      if (found.level !== 'problem') return '';
      const [x, y] = at(found.at), r = size * 0.85;
      return `<circle cx="${x}" cy="${y}" r="${r}" fill="${MARK.problem}" stroke="#fff" stroke-width="2"/><text x="${x}" y="${y + size * 0.35}" fill="#fff" text-anchor="middle">${i + 1}</text>`;
    }),
  ];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="Segoe UI, Microsoft YaHei, Noto Sans CJK SC, sans-serif" font-weight="600" font-size="${size}">${marks.join('')}</svg>`;
  const flat = await sharp(pixels, { raw: { width, height, channels: 3 } }).composite([{ input: Buffer.from(svg) }]).png().toBuffer();
  const x0 = Math.max(0, left - MARGIN), y0 = Math.max(0, top - MARGIN), wide = Math.min(width, right + MARGIN + 1) - x0;
  return sharp(flat).extract({ left: x0, top: y0, width: wide, height: Math.min(height, bottom + MARGIN + 1) - y0 })
    .resize({ width: Math.min(WIDEST, wide) }).png({ compressionLevel: 9 }).toBuffer();
}
