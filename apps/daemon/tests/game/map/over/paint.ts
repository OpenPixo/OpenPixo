import sharp from 'sharp';
import type { GameOverPoint } from '@openpixo/contracts';

/** Pictures as a painter makes them: tiles that differ a little in size, joints, shade, a pool, a wall. The same ones every time. */
export function dice(seed: number): () => number { let state = seed; return () => (state = state * 16807 % 2147483647) / 2147483647; }

export interface PaintedFloor { image: Buffer; width: number; height: number; /** Where the corners of the tiles really are. */ nodes: GameOverPoint[][] }
export interface FloorPlan {
  width: number; height: number; wide: number; deep: number; origin: GameOverPoint; x: GameOverPoint; z: GameOverPoint;
  /** How far a corner is from where an even grid has it, in pixels. */
  loose?: number;
  /** What is painted on each tile: `.` paving, `~` water, `#` a wall that stands up, `s` paving in shade. */
  rows?: string[];
  /** No joints: a meadow. */
  plain?: boolean;
}

export async function paintFloor({ width, height, wide, deep, origin, x, z, loose = 0, rows, plain }: FloorPlan): Promise<PaintedFloor> {
  const roll = dice(11), off = () => (roll() * 2 - 1) * loose;
  const nodes = Array.from({ length: deep + 1 }, (_, j) => Array.from({ length: wide + 1 }, (_, i): GameOverPoint => [origin[0] + x[0] * i + z[0] * j + off(), origin[1] + x[1] * i + z[1] * j + off() / 2]));
  const marks: string[] = [];
  for (let j = 0; j < deep; j++) for (let i = 0; i < wide; i++) {
    const four = [nodes[j]![i]!, nodes[j]![i + 1]!, nodes[j + 1]![i + 1]!, nodes[j + 1]![i]!], what = rows?.[j]?.[i] ?? '.', light = plain ? 172 : 168 + Math.round(roll() * 14), points = four.map(point => point.join()).join(' ');
    const middle = four.reduce((sum, [px, py]) => [sum[0] + px / 4, sum[1] + py / 4], [0, 0] as [number, number]);
    if (what === '~') marks.push(`<polygon points="${points}" fill="#1c5a78" stroke="#1c5a78" stroke-width="1.5"/>`);
    else marks.push(`<polygon points="${points}" fill="rgb(${what === 's' ? '70,56,44' : `${light},${light - 40},${light - 84}`})" stroke="${plain ? `rgb(${light},${light - 40},${light - 84})` : what === 's' ? '#2c2018' : '#5b3c26'}" stroke-width="2.4"/>`);
    if (what === '#') { const w = Math.abs(x[0]) * 0.8, h = Math.abs(x[0]) * 1.5; for (let n = 0; n < 6; n++) marks.push(`<rect x="${middle[0] - w / 2 + n * w / 6}" y="${middle[1] - h}" width="${w / 6}" height="${h + 8}" fill="${n % 2 ? '#c9a37a' : '#4a3222'}"/>`); }
  }
  const noise = Buffer.alloc(width * height * 3), grain = dice(5);
  for (let n = 0; n < noise.length; n += 3) { const v = Math.round(grain() * 22); noise[n] = v; noise[n + 1] = v; noise[n + 2] = v; }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#14202c"/>${marks.join('')}</svg>`;
  return { width, height, nodes, image: await sharp(Buffer.from(svg)).composite([{ input: noise, raw: { width, height, channels: 3 }, blend: 'add' }]).removeAlpha().png().toBuffer() };
}

/** A meadow with a road through it. `parts` are pieces of it that are painted in another colour, such as a bridge or water. */
export async function paintRoad(size: [number, number], road: GameOverPoint[], width: number, parts: Array<{ points: GameOverPoint[]; color: string }> = []): Promise<Buffer> {
  const line = (points: GameOverPoint[], color: string) => `<polyline points="${points.map(point => point.join()).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"/>`;
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size[0]}" height="${size[1]}"><rect width="100%" height="100%" fill="#5aa832"/>${line(road, '#e9b872')}${parts.map(({ points, color }) => line(points, color)).join('')}</svg>`)).removeAlpha().png().toBuffer();
}

/** How far the found corners are from the painted ones, in tiles: usually and at the worst one. */
export function offBy(found: GameOverPoint[][], painted: GameOverPoint[][], step: number): { usual: number; worst: number } {
  const all = painted.flatMap((row, z) => row.map(([x, y], i) => Math.hypot(found[z]![i]![0] - x, found[z]![i]![1] - y) / step)).sort((a, b) => a - b);
  return { usual: all[all.length >> 1]!, worst: all.at(-1)! };
}
