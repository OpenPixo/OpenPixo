import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GAME_MAP_WORK_DIR, gameMapCameraBox, type GameMap, type GameMapCell, type GameMapGroundWork, type GameMapPicture } from '@openpixo/contracts';
import { hexRgb } from '../../assets/ops/iso/layout.js';
import { renameHeld } from '../../held-rename.js';
import { groundShown } from './rooms.js';

/** One painting, in pixels a side: a size every image model paints. */
const SIDE = 1248;
/** What two neighbouring paintings have in common, so that the second goes on from the first. */
const SHARED = 312;
/** Painted pixels for the width of one cell. Finer than this, a section shows too little ground to look like one place. */
const DETAIL = 124;
const MOST = 40;
/** Pieces of a wild area are painted this far past their edge and fade out there, over their neighbour. */
const PAST = 0.5;
/** The largest texture that every phone takes. */
const PART = 2048;
const EMPTY: [number, number, number] = [16, 20, 26];
const PAINTED = '-painted.png';

/** Where the paintings lie: the left and top edges of their columns and rows, in painted pixels from the corner of cell 0, 0. */
interface Layout { scale: number; columns: number[]; rows: number[] }
interface Box { left: number; top: number; right: number; bottom: number }
/** `x` and `y` are measured inside the canvas. */
interface Section { x: number; y: number; name: string; guide: Buffer }

const isPiece = (map: GameMap) => (map.exits ?? []).some(exit => exit.side);

/**
 * The ground is painted as one picture, over a flat guide in the game's own camera, because loose tiles
 * show their repeat. A place wider than one painting is painted in sections: each guide already holds the
 * edge of the paintings beside it, and the finished ones are joined where the difference is smallest.
 */
export async function groundWork(projectDir: string, name: string, map: GameMap, assets: string): Promise<GameMapGroundWork> {
  const folder = `${GAME_MAP_WORK_DIR}/${name}`, dir = path.join(projectDir, ...folder.split('/')), box = groundBox(map);
  await mkdir(dir, { recursive: true });
  const files = new Set(await readdir(dir)), layout = laidOut(map, box), sections = sectionsOf(map, layout), canvas = new Canvas(layout);
  const missing = sections.filter(section => !files.has(section.name + PAINTED));
  const colors = Object.values(map.ground.kinds).filter(kind => kind.color && map.ground.rows.some(row => [...row].some(key => map.ground.kinds[key] === kind))).map(({ color, name: what }) => ({ color: color!, name: what }));
  for (const section of sections) if (!missing.includes(section)) {
    const painting = `${section.name}${PAINTED}`;
    const image = await readFile(path.join(dir, painting)), { width = 0, height = 0 } = await sharp(image).metadata();
    if (!width || !height || Math.abs(width / height - 1) > 0.04) throw new Error(`${folder}/${painting} is ${width}x${height}. It must be square, like its guide`);
    canvas.lay(section, await sharp(image).removeAlpha().toColourspace('srgb').resize(SIDE, SIDE, { fit: 'fill' }).raw().toBuffer());
  }
  const [next] = missing;
  if (next) {
    // Whatever is painted around it is in the guide by now, on every side.
    await sharp(await canvas.continued(next), { raw: { width: SIDE, height: SIDE, channels: 3 } }).png().toFile(path.join(dir, `${next.name}.png`));
    return { status: 'paint', guide: `${folder}/${next.name}.png`, painting: `${folder}/${next.name}${PAINTED}`, size: [SIDE, SIDE], colors, sections: { done: sections.length - missing.length, total: sections.length },
      ...(map.camera || isPiece(map) || sections.length < 3 ? {} : { hint: 'Without a "camera" in the map all of its ground is painted. Say what the camera ever shows, and nothing past it is' }) };
  }
  return { status: 'ready', colors, sections: { done: sections.length, total: sections.length }, pictures: await finish(projectDir, name, map, layout, box, canvas, assets) };
}

const screen = ([x, z]: GameMapCell, tile: number): [number, number] => [(x - z) * tile / 2, (x + z) * tile / 4];

/** What the camera ever shows, or else all the ground that has a colour. In screen pixels. */
function groundBox(map: GameMap): Box {
  const shown = gameMapCameraBox(map);
  if (shown) return { left: shown.left, top: shown.top, right: shown.left + shown.width, bottom: shown.top + shown.height };
  const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }, past = isPiece(map) ? PAST : 0, seen = groundShown(map);
  map.ground.rows.forEach((row, z) => [...row].forEach((key, x) => {
    if (!map.ground.kinds[key]!.color || !seen(x, z)) return;
    for (const corner of [[x - past, z - past], [x + 1 + past, z - past], [x + 1 + past, z + 1 + past], [x - past, z + 1 + past]] as GameMapCell[]) {
      const [sx, sy] = screen(corner, map.tile);
      box.left = Math.min(box.left, sx); box.right = Math.max(box.right, sx); box.top = Math.min(box.top, sy); box.bottom = Math.max(box.bottom, sy);
    }
  }));
  if (box.right < box.left) throw new Error('No kind of ground has a "color", so there is nothing to paint');
  return box;
}

/** As few paintings as the place needs. */
function laidOut({ tile }: GameMap, box: Box): Layout {
  // A place just over the edge of a painting is painted a little smaller instead of in one more row.
  const count = (scale: number) => starts((box.right - box.left) * scale).length * starts((box.bottom - box.top) * scale).length;
  const scale = [1, 0.95, 0.9, 0.85].map(part => part * DETAIL / tile).reduce((best, next) => count(next) < count(best) ? next : best);
  // At least one whole painting, with the place in its middle.
  const along = (from: number, to: number) => { const length = Math.max(to - from, SIDE), first = Math.floor((from + to - length) / 2); return starts(length).map(start => first + start); };
  return { scale, columns: along(Math.floor(box.left * scale), Math.ceil(box.right * scale)), rows: along(Math.floor(box.top * scale), Math.ceil(box.bottom * scale)) };
}

/** Where the paintings along one side of the ground begin. */
function starts(length: number): number[] {
  const count = Math.max(1, Math.ceil((length - SHARED) / (SIDE - SHARED)));
  return Array.from({ length: count }, (_, i) => count === 1 ? 0 : Math.round(i * (length - SIDE) / (count - 1)));
}

function sectionsOf(map: GameMap, { scale, columns, rows }: Layout): Section[] {
  if (columns.length * rows.length > MOST * 2) throw new Error('This ground takes too many paintings. Divide the place at its exits, or leave out the "color" of ground no camera ever shows');
  const found: Section[] = [];
  for (const y of rows) for (const x of columns) {
    const { guide, used } = drawGuide(map, scale, x, y);
    // A corner of the picture that holds no ground needs no painting.
    if (used) found.push({ x: x - columns[0]!, y: y - rows[0]!, guide, name: `ground-${createHash('sha256').update(`${x} ${y} `).update(guide).digest('hex').slice(0, 10)}` });
  }
  if (found.length > MOST) throw new Error(`This ground takes ${found.length} paintings. Divide the place at its exits, or leave out the "color" of ground no camera ever shows`);
  return found;
}

/** Flat colours by kind of ground: straight along the cells where it was laid by hand, wandering where it grew. */
function drawGuide(map: GameMap, scale: number, x0: number, y0: number): { guide: Buffer; used: boolean } {
  const { kinds } = map.ground, seen = groundShown(map), rows = map.ground.rows.map((row, z) => [...row].map((key, x) => seen(x, z) ? key : '')), guide = Buffer.alloc(SIDE * SIDE * 3), past = map.camera ? Infinity : isPiece(map) ? PAST : 0, wide = rows[0]!.length, deep = rows.length;
  const colors = new Map(Object.entries(kinds).map(([key, kind]) => [key, kind.color ? hexRgb(kind.color) : EMPTY]));
  // Where the camera sees past the last cell, the ground goes on as it is there.
  const at = (x: number, z: number): string => x < -past || z < -past || x >= wide + past || z >= deep + past ? '' : rows[Math.min(deep - 1, Math.max(0, Math.floor(z)))]![Math.min(wide - 1, Math.max(0, Math.floor(x)))]!;
  // Only where two kinds meet does an edge wander.
  const mixed = rows.map((row, z) => [...row].map((key, x) => [-1, 0, 1].some(dz => [-1, 0, 1].some(dx => (rows[z + dz]?.[x + dx] ?? key) !== key))));
  const near = (x: number, z: number) => mixed[Math.min(deep - 1, Math.max(0, Math.floor(z)))]![Math.min(wide - 1, Math.max(0, Math.floor(x)))]!;
  // The foot of a wall runs along the cells, so the ground does too.
  const straight = (key: string) => Boolean(kinds[key]!.straight || kinds[key]!.wall);
  let used = false;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) {
    const a = (x0 + x + 0.5) / scale / (map.tile / 2), b = (y0 + y + 0.5) / scale / (map.tile / 4), cx = (a + b) / 2, cz = (b - a) / 2;
    const exact = at(cx, cz);
    let key = exact;
    if (key && !straight(key) && near(cx, cz)) {
      const loose = at(cx + wander(cx, cz, 1), cz + wander(cx, cz, 2));
      if (loose && !straight(loose)) key = loose;
    }
    const color = key ? colors.get(key)! : EMPTY;
    if (key && kinds[key]!.color) used = true;
    // Faint cell lines hold the painter to the camera.
    const line = key && kinds[key]!.color && Math.min(Math.abs(cx - Math.round(cx)), Math.abs(cz - Math.round(cz))) < 0.012 ? 0.8 : 1;
    for (let c = 0; c < 3; c++) guide[(y * SIDE + x) * 3 + c] = Math.round(color[c]! * line);
  }
  return { guide, used };
}

/** Smooth noise by place, so that it is the same in every section. In cells. */
function wander(x: number, z: number, seed: number): number {
  const spot = (i: number, j: number) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1442695041); h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 2147483648 - 1; };
  const smooth = (u: number, v: number) => {
    const i = Math.floor(u), j = Math.floor(v), a = (u - i) ** 2 * (3 - 2 * (u - i)), b = (v - j) ** 2 * (3 - 2 * (v - j));
    return (spot(i, j) * (1 - a) + spot(i + 1, j) * a) * (1 - b) + (spot(i, j + 1) * (1 - a) + spot(i + 1, j + 1) * a) * b;
  };
  return smooth(x / 0.9, z / 0.9) * 0.34 + smooth(x / 0.27 + 40, z / 0.27) * 0.09;
}

/** The whole ground at paint size, filled section by section. */
class Canvas {
  readonly width: number;
  readonly height: number;
  readonly pixels: Buffer;
  private readonly filled: Uint8Array;
  constructor({ columns, rows }: Layout) {
    this.width = columns[columns.length - 1]! + SIDE - columns[0]!;
    this.height = rows[rows.length - 1]! + SIDE - rows[0]!;
    this.pixels = Buffer.alloc(this.width * this.height * 3);
    this.filled = new Uint8Array(this.width * this.height);
  }

  /** A section's guide with the finished paintings beside it laid over their share. */
  async continued({ x, y, guide }: Section): Promise<Buffer> {
    const out = Buffer.from(guide);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const from = (y + j) * this.width + x + i;
      if (this.filled[from]) this.pixels.copy(out, (j * SIDE + i) * 3, from * 3, from * 3 + 3);
    }
    return out;
  }

  /** Joins a painting along the line where it differs least from what is there. */
  lay({ x, y }: Section, painted: Buffer): void {
    const has = (i: number, j: number) => i >= 0 && j >= 0 && i < SIDE && j < SIDE && this.filled[(y + j) * this.width + x + i] === 1, half = SIDE >> 1;
    const reach = (isThere: (n: number) => boolean) => { let n = 0; while (n < SIDE - 1 && isThere(n)) n++; return n; };
    // The other neighbours lie across a corner, so the middle of each side says how much is shared there.
    const beside = reach(i => has(i, half)), above = reach(j => has(half, j));
    const gain = this.gain(x, y, painted), differs = (i: number, j: number) => {
      const p = (j * SIDE + i) * 3, q = ((y + j) * this.width + x + i) * 3;
      return Math.abs(painted[p]! - this.pixels[q]!) + Math.abs(painted[p + 1]! - this.pixels[q + 1]!) + Math.abs(painted[p + 2]! - this.pixels[q + 2]!);
    };
    const cut = beside > 16 ? seam(beside, SIDE, differs) : null, over = above > 16 ? seam(above, SIDE, (j, i) => differs(i, j)) : null;
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      const to = (y + j) * this.width + x + i, p = (j * SIDE + i) * 3;
      const share = this.filled[to] ? Math.min(cut ? ramp(i - cut[j]!) : 1, over ? ramp(j - over[i]!) : 1) : 1;
      for (let c = 0; c < 3; c++) this.pixels[to * 3 + c] = Math.round(this.pixels[to * 3 + c]! * (1 - share) + Math.min(255, painted[p + c]! * gain[c]!) * share);
      this.filled[to] = 1;
    }
  }

  /** A painting comes back a little lighter or warmer than its neighbour. The shared strip says by how much. */
  private gain(x: number, y: number, painted: Buffer): number[] {
    const there = [0, 0, 0], here = [0, 0, 0];
    for (let j = 0; j < SIDE; j += 3) for (let i = 0; i < SIDE; i += 3) {
      const to = (y + j) * this.width + x + i;
      if (this.filled[to]) for (let c = 0; c < 3; c++) { there[c]! += this.pixels[to * 3 + c]!; here[c]! += painted[(j * SIDE + i) * 3 + c]!; }
    }
    return there.map((sum, c) => here[c] ? Math.min(1.18, Math.max(0.85, sum / here[c]!)) : 1);
  }
}
const ramp = (past: number) => Math.min(1, Math.max(0, 0.5 + past / 8));

/** For each line of a shared strip, where to change over: one connected path of least difference. */
function seam(across: number, along: number, differs: (across: number, along: number) => number): Int32Array {
  const cost = new Float64Array(across * along), edge = Math.min(12, across >> 2);
  for (let n = 0; n < along; n++) for (let i = 0; i < across; i++) {
    const before = n ? Math.min(cost[(n - 1) * across + i]!, i ? cost[(n - 1) * across + i - 1]! : Infinity, i < across - 1 ? cost[(n - 1) * across + i + 1]! : Infinity) : 0;
    cost[n * across + i] = before + differs(i, n) + (i < edge || i >= across - edge ? 400 : 0);
  }
  const path = new Int32Array(along);
  for (let n = along - 1; n >= 0; n--) {
    const from = n === along - 1 ? 0 : Math.max(0, path[n + 1]! - 1), to = n === along - 1 ? across - 1 : Math.min(across - 1, path[n + 1]! + 1);
    let best = from;
    for (let i = from; i <= to; i++) if (cost[n * across + i]! < cost[n * across + best]!) best = i;
    path[n] = best;
  }
  return path;
}

/** The finished ground at the game's own size, in parts a phone can load. */
async function finish(projectDir: string, name: string, map: GameMap, { scale, columns, rows }: Layout, box: Box, canvas: Canvas, assets: string): Promise<GameMapPicture[]> {
  const width = Math.round(canvas.width / scale), height = Math.round(canvas.height / scale), left = Math.round(columns[0]! / scale), top = Math.round(rows[0]! / scale), wide = map.ground.rows[0]!.length, deep = map.ground.rows.length;
  let whole = sharp(await sharp(canvas.pixels, { raw: { width: canvas.width, height: canvas.height, channels: 3 } }).resize(width, height, { kernel: 'lanczos3', fit: 'fill' }).raw().toBuffer(), { raw: { width, height, channels: 3 } });
  if (isPiece(map)) {
    const alpha = Buffer.alloc(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const a = (x + 0.5 + left) / (map.tile / 2), b = (y + 0.5 + top) / (map.tile / 4), cx = (a + b) / 2, cz = (b - a) / 2;
      alpha[y * width + x] = Math.round(255 * Math.min(1, Math.max(0, 1 - Math.max(-cx, -cz, cx - wide, cz - deep) / PAST)));
    }
    whole = sharp(await whole.joinChannel(alpha, { raw: { width, height, channels: 1 } }).raw().toBuffer(), { raw: { width, height, channels: 4 } });
  }
  const dir = path.join(projectDir, ...assets.split('/')), pictures: GameMapPicture[] = [];
  await mkdir(dir, { recursive: true });
  // Only the place itself, without the empty margin of its paintings.
  const x0 = Math.max(0, Math.floor(box.left) - left), y0 = Math.max(0, Math.floor(box.top) - top), x1 = Math.min(width, Math.ceil(box.right) - left), y1 = Math.min(height, Math.ceil(box.bottom) - top);
  for (let y = y0; y < y1; y += PART) for (let x = x0; x < x1; x += PART) {
    const part = { left: x, top: y, width: Math.min(PART, x1 - x), height: Math.min(PART, y1 - y) }, file = `${name}-ground-${pictures.length + 1}.webp`, target = path.join(dir, file);
    await writeFile(`${target}.tmp`, await whole.clone().extract(part).webp({ quality: 92 }).toBuffer());
    await renameHeld(`${target}.tmp`, target);
    pictures.push({ file: `maps/${file}`, left: left + x, top: top + y, width: part.width, height: part.height });
  }
  return pictures;
}
