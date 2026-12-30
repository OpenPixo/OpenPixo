import { between, edgesSeen, stepOf, type Cells, type LaidGrid } from './grid.js';
import { median, sample, type Painting } from './painting.js';

export type Lab = [light: number, a: number, b: number];
/** What the painting shows on one cell. */
export interface Tile {
  lab: Lab;
  /** How much of its four edges is painted, 0 to 1. NaN where nobody looked. */
  joints: number;
  /** How much of it is crossed by upright lines, 0 to 1. A floor has none: a wall, a pillar, a table has. */
  upright: number;
  /** How much of it lies in the painting. */
  inside: number;
}

const POINTS = 16;
export function readTiles(painting: Painting, { nodes, lines }: Pick<LaidGrid, 'nodes' | 'lines'>, cells: Cells, lift: (x: number, z: number) => number): Tile[] {
  const { wide, deep } = cells, { width, height, lab } = painting, place = between(nodes), edges = edgesSeen(lines, cells), steep = uprights(painting, stepOf(place, cells));
  return Array.from({ length: wide * deep }, (_, n): Tile => {
    const x = n % wide, z = Math.floor(n / wide), up = lift(x, z), seen: [number[], number[], number[]] = [[], [], []];
    let crossed = 0;
    for (let j = 0; j < POINTS; j++) for (let i = 0; i < POINTS; i++) {
      const [px, py] = place(x + 0.1 + 0.8 * (i + 0.5) / POINTS, z + 0.1 + 0.8 * (j + 0.5) / POINTS), light = sample(lab, width, height, px, py - up, 3, 0);
      if (light !== light) continue;
      seen[0].push(light); seen[1].push(sample(lab, width, height, px, py - up, 3, 1)); seen[2].push(sample(lab, width, height, px, py - up, 3, 2));
      if (steep[Math.floor(py - up) * width + Math.floor(px)]) crossed++;
    }
    const known = edges[n]!.filter(v => v === v), count = seen[0].length;
    return { lab: seen.map(median) as Lab, joints: known.length ? known.reduce((sum, v) => sum + v, 0) / known.length : NaN, upright: count ? crossed / count : 0, inside: count / POINTS ** 2 };
  });
}

/** Pixels on an upright line: brighter on one side than on the other, all along a stretch of it. */
function uprights({ gray, width, height }: Painting, step: number): Uint8Array {
  const out = new Uint8Array(gray.length), reach = Math.max(3, Math.round(step * 0.13)), change = new Float32Array(gray.length);
  for (let y = 0; y < height; y++) for (let x = 2; x < width - 2; x++) { const i = y * width + x; change[i] = gray[i + 1]! + gray[i + 2]! - gray[i - 1]! - gray[i - 2]!; }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -reach; y < height; y++) {
      if (y + reach < height) sum += change[(y + reach) * width + x]!;
      if (y - reach - 1 >= 0) sum -= change[(y - reach - 1) * width + x]!;
      if (y >= 0 && Math.abs(sum) > (2 * reach + 1) * 24) out[y * width + x] = 1;
    }
  }
  return out;
}

/** How different two colours look. A shadow makes a floor darker, which says less than another colour. */
export const unlike = (a: Lab, b: Lab): number => Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2]);
export const middleLab = (all: readonly Lab[]): Lab => [0, 1, 2].map(n => median(all.map(lab => lab[n]!))) as Lab;

/** What most of a place looks like, and how far its tiles differ among each other. */
export interface Look { lab: Lab; far: number }
export function lookOf(all: readonly Lab[]): Look {
  const lab = middleLab(all), far = all.map(one => unlike(one, lab));
  return { lab, far: Math.max(11, median(far) * 4) };
}

export interface FloorGuess { floor: boolean[]; look: Look | null }
/** Which cells look like the open floor of this place: its colour or its painted joints say so, and nothing upright crosses them. */
export function guessFloor(tiles: readonly Tile[], painted: boolean): FloorGuess {
  const calm = (tile: Tile) => tile.inside > 0.9 && tile.upright < UPRIGHT && (!painted || !(tile.joints < 0.5)), sure = tiles.filter(calm);
  if (sure.length < 3) return { floor: tiles.map(() => false), look: null };
  // The largest group of one colour. A pool or a carpet is calm as well.
  const best = sure.map(one => sure.filter(other => unlike(one.lab, other.lab) < 14)).reduce((most, group) => group.length > most.length ? group : most), look = lookOf(best.map(tile => tile.lab));
  return { floor: tiles.map(tile => isFloor(tile, look, painted)), look };
}
/** Above this something that stands up is painted on a tile. */
const UPRIGHT = 0.12;
export function isFloor(tile: Tile, look: Look, painted: boolean): boolean {
  if (tile.inside < 0.75) return false;
  const far = unlike(tile.lab, look.lab), joined = painted && tile.joints >= 0.7;
  // A floor in shadow or in the light of a fire keeps its joints. Water, a carpet and a wall have none, or lines of their own.
  if (joined && tile.upright < UPRIGHT * 0.7) return true;
  if (far > look.far) return false;
  return tile.upright < UPRIGHT ? !painted || !(tile.joints < 0.5) || far < 5 : joined && tile.joints >= 0.95 && tile.upright < 0.3;
}
