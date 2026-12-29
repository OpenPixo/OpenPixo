import sharp from 'sharp';
import { readBackdrop } from '../../../assets/ops/iso/backdrop.js';
import { clamp, smooth, strip, type Strip } from './pixels.js';

/**
 * The sheet a whole look is painted on once: three blocks of ground with two free ends each, and three ledges.
 * Everything a place shows is cut from it, so all of it has one light, one brush and one scale.
 */
export const SHEET = {
  /** A size every image model paints, the same as for the ground of isometric places. */
  side: 1248,
  /** Left, top, width, height. */
  blocks: [[40, 60, 1168, 265], [40, 390, 1168, 265], [40, 720, 1168, 265]] as ReadonlyArray<readonly [number, number, number, number]>,
  ledges: [[40, 1055, 430, 55], [540, 1055, 300, 55], [910, 1055, 200, 55]] as ReadonlyArray<readonly [number, number, number, number]>,
  empty: '#ff00ff',
  solid: '#464a4e',
  edge: '#82aa6e',
};
/** Blades of grass may stand this far above the ground, and roots hang this far under a ledge. */
const ABOVE = 44, BELOW = 60;
/** A block's own lower outline is no part of the ground. */
const FOOT = 14;
/** How far a painter may have moved the edge that one walks on. */
const MOVED = 40;
/** What is as wide and thick as this is ground. Anything finer is a blade. */
const BODY_WIDE = 21, BODY_HIGH = 9;
/** What lies this near to a free side is edge. */
const RIM = 34;
/** From this much of the empty colour's hue on, of 255, nothing is ground. */
const MIXED = 60;
/** Feet stand this deep in the carpet. */
const SINK = 3;

export interface SheetPiece extends Strip {
  /** The row one walks on. */
  walk: number;
  /** From here to there it is ground, without what sticks out at its sides. */
  solid: [left: number, right: number];
}
export interface Sheet { blocks: SheetPiece[]; ledges: SheetPiece[]; /** What lies deep down, premultiplied and opaque. */ deep: [number, number, number] }

export function drawSheetGuide(): Promise<Buffer> {
  const { side, blocks, ledges, empty, solid, edge } = SHEET;
  const shapes = [
    ...blocks.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${solid}"/><rect x="${x}" y="${y}" width="${w}" height="26" fill="${edge}"/>`),
    ...ledges.map(([x, y, w, h]) => `<path d="M${x} ${y}H${x + w}L${x + w - 30} ${y + h}H${x + 30}Z" fill="${solid}"/><path d="M${x} ${y}H${x + w}L${x + w - 9} ${y + 16}H${x + 9}Z" fill="${edge}"/>`),
  ];
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="${empty}"/>${shapes.join('')}</svg>`)).png().toBuffer();
}

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/** Takes a finished painting apart. What is wrong with one is told so that it can be painted again. */
export async function readSheet(painting: Buffer): Promise<Sheet> {
  const { side, blocks, ledges, empty } = SHEET, { width = 0, height = 0 } = await sharp(painting).metadata();
  if (!width || !height || Math.abs(width / height - 1) > 0.04) throw new Error(`It is ${width}x${height} and must be square, like its guide`);
  const pixels = await sharp(painting).flatten({ background: empty }).toColourspace('srgb').resize(side, side, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  let border = 0, flat = 0;
  for (let i = 0; i < side * side; i++) {
    const x = i % side, y = (i - x) / side;
    if (x >= 16 && y >= 12 && x < side - 16 && y < side - 12) continue;
    border++;
    if (pixels[i * 4]! > 170 && pixels[i * 4 + 1]! < 110 && pixels[i * 4 + 2]! > 170) flat++;
  }
  if (flat < border * 0.9) throw new Error('The empty part around the pieces must stay flat #ff00ff, without scenery, glow or shadow');
  // The empty colour is only taken out of edges. Violet stone has some of it too and stays as it is.
  const { alpha, rgba } = readBackdrop(pixels, side, side, [255, 0, 255], side / width);
  const cut = (box: readonly [number, number, number, number], what: string, past: number, below: number): SheetPiece => {
    const [x0, y0, wide, high] = box, left = x0 - past, right = x0 + wide + past, columns = right - left, solidAt = (x: number, y: number) => { const i = y * side + x; return x >= 0 && x < side && y >= 0 && y < side && alpha[i]! > 200 && Math.min(rgba[i * 4]!, rgba[i * 4 + 2]!) - rgba[i * 4 + 1]! < MIXED; };
    // For each column the first row of ground: a body as wide and thick as ground covers it there.
    const starts = new Int32Array(columns).fill(-1), top = new Float32Array(columns).fill(NaN), from = Math.max(0, y0 - ABOVE), to = y0 + MOVED + BODY_HIGH;
    const whole = new Int32Array(columns);
    for (let y = from; y < to; y++) {
      let run = 0;
      for (let i = 0; i < columns; i++) {
        whole[i] = solidAt(left + i, y) ? whole[i]! + 1 : 0;
        run = whole[i]! >= BODY_HIGH ? run + 1 : 0;
        if (run >= BODY_WIDE) for (let k = i - BODY_WIDE + 1; k <= i; k++) if (starts[k]! < 0) starts[k] = y - BODY_HIGH + 1;
      }
    }
    const there = [...starts.keys()].filter(i => starts[i]! >= 0), first = there[0] ?? 0, last = there.at(-1) ?? 0, line = middle(there.map(i => starts[i]!));
    const lower = [...Array(wide).keys()].filter(i => solidAt(x0 + i, y0 + Math.round(high * 0.6))).length;
    if (there.length < wide * 0.88 || lower < wide * 0.75 || Math.abs(line - y0) > MOVED) throw new Error(`${what} is not where the guide has it: it was moved, cut short or left out. Every piece keeps its place, size and outline`);
    // A painted edge is never quite level. What it strays is taken out, so that feet stand on it everywhere.
    let near = line;
    for (let i = 0; i < columns; i++) { if (starts[i]! >= 0 && Math.abs(starts[i]! - line) < 14) near = starts[i]!; top[i] = near; }
    const level = smooth(top, columns, 1, 12, 'x'), rows = ABOVE + SINK + (below > 0 ? high + below : high - FOOT - 16), out = strip(columns, rows), end = below > 0 ? side - 1 : y0 + high - FOOT;
    for (let i = 0; i < columns; i++) {
      const x = left + i;
      if (x < 0 || x >= side) continue;
      for (let y = 0; y < rows; y++) {
        const at = clamp(y - ABOVE + level[i]!, 0, end), row = Math.floor(at), part = at - row;
        for (let c = 0; c < 4; c++) {
          const value = (r: number) => { const p = (Math.min(end, r) * side + x) * 4, a = alpha[p >> 2]!; return c === 3 ? a : rgba[p + c]! * a / 255; };
          out.data[(y * columns + i) * 4 + c] = value(row) * (1 - part) + value(row + 1) * part;
        }
        if (below > 0 || y < ABOVE + 4 || i < first + RIM || i > last - RIM) unmix(out, (y * columns + i) * 4);
      }
    }
    if (!below) { straighten(out, first, 1); straighten(out, last, -1); }
    return { ...out, walk: ABOVE + SINK, solid: [first, last + 1] };
  };
  const found = { blocks: blocks.map((box, i) => cut(box, `The ground block ${i + 1}`, 0, 0)), ledges: ledges.map((box, i) => cut(box, `The ledge ${i + 1}`, 24, BELOW)) };
  evenOut(found.blocks);
  return { ...found, deep: deepOf(found.blocks) };
}

/**
 * Between fine blades a model mixes the empty colour with dark green, in patches too wide to be the edge of anything.
 * Where nothing but blades, roots and rims can be, whatever has that hue is taken for a mix. A little of it is violet stone.
 */
function unmix({ data }: Strip, i: number): void {
  const alpha = data[i + 3]!;
  if (alpha <= 0) return;
  const share = (Math.min(data[i]!, data[i + 2]!) - data[i + 1]!) / alpha, by = share * clamp((share - 0.1) / 0.12);
  if (by <= 0) return;
  const stays = clamp(1 - by / 0.75);
  for (let c = 0; c < 3; c++) data[i + c] = clamp((data[i + c]! - (c === 1 ? 0 : by * alpha)) / (1 - by), 0, alpha) * stays;
  data[i + 3] = alpha * stays;
}

/** A block often comes back with round lower corners. A cliff goes on down, so there its side is held where it was above them. */
function straighten({ width, height, data }: Strip, side: number, inward: 1 | -1): void {
  const edge = (y: number) => { for (let k = 0; k < RIM * 2; k++) if (data[(y * width + side + k * inward) * 4 + 3]! > 200) return k; return RIM * 2; };
  const rows = [...Array(height).keys()].slice(ABOVE + 60), usual = middle(rows.slice(0, 60).map(edge)), from = rows.find(y => y > ABOVE + 90 && edge(y) > usual + 4);
  if (!from) return;
  const held = from - 3;
  for (let y = held + 1; y < height; y++) for (let k = 0; k < RIM * 2; k++) {
    const x = (side + k * inward) * 4, share = clamp((RIM * 2 - k) / RIM);
    for (let c = 0; c < 4; c++) data[y * width * 4 + x + c] = data[y * width * 4 + x + c]! * (1 - share) + data[held * width * 4 + x + c]! * share;
  }
}

/** Light falls from one side, so one end of a block is brighter. Two places that meet must not differ in that. */
function evenOut(blocks: readonly SheetPiece[]): void {
  const lights = blocks.map(({ width, height, data, walk }) => {
    const light = new Float32Array(width);
    let last = 0;
    for (let x = 0; x < width; x++) {
      let sum = 0, count = 0;
      for (let y = walk + 10; y < height - 30; y += 2) { const i = (y * width + x) * 4; if (data[i + 3]! > 250) { sum += data[i]! + data[i + 1]! + data[i + 2]!; count++; } }
      light[x] = last = count > 20 ? sum / count / 3 : last;
    }
    return smooth(light, width, 1, 110, 'x');
  });
  const wanted = middle(lights.flatMap(light => [...light]));
  blocks.forEach(({ width, height, data }, b) => {
    for (let x = 0; x < width; x++) {
      // One factor for all three colours: only the brightness is brought together, never the hue, and nothing gets brighter than it can.
      const by = clamp(wanted / Math.max(1, lights[b]![x]!), 0.75, 1.3);
      for (let y = 0; y < height; y++) { const i = (y * width + x) * 4, most = Math.min(by, data[i + 3]! / Math.max(1, data[i]!, data[i + 1]!, data[i + 2]!)); for (let c = 0; c < 3; c++) data[i + c] = data[i + c]! * most; }
    }
  });
}

function deepOf(blocks: readonly SheetPiece[]): [number, number, number] {
  const values: [number[], number[], number[]] = [[], [], []];
  for (const { width, height, data } of blocks) for (let y = height - 12; y < height; y += 3) for (let x = 40; x < width - 40; x += 5) { const i = (y * width + x) * 4; if (data[i + 3]! > 250) values.forEach((list, c) => list.push(data[i + c]!)); }
  return values.map(list => middle(list)) as [number, number, number];
}
