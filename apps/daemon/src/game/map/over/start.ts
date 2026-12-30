import { gameFlatFaults, type GameFlatMap, type GameMap, type GameMapCell, type GameMapPin, type GameOverPoint } from '@openpixo/contracts';
import { asRows, CLOSED, FLOOR, layOver } from './lay.js';
import type { Cells } from './grid.js';

const NUMBER = String.raw`-?\d+(?:\.\d+)?`, POINT = new RegExp(`^${NUMBER},${NUMBER}$`, 'u');
export interface OverStart { file: string; corners?: string | undefined; cells?: string | undefined }

/**
 * The first file of a place that is painted already. Four corners of a floor seen by an isometric camera make a map of cells,
 * those of a board or a block of tiles a flat one, and no corners a flat one for ways.
 */
export async function startOver(projectDir: string, folder: string, name: string, { file, corners, cells }: OverStart): Promise<GameMap | GameFlatMap> {
  const title = name.replaceAll(/[-_]+/gu, ' ');
  if (corners === undefined) {
    if (cells !== undefined) throw new Error('"--cells" needs "--corners": where the four corners of the floor are in the painting');
    const flat: GameFlatMap = { flat: 1, name: title, over: { file }, ways: [] }, faults = gameFlatFaults(flat);
    if (faults.length) throw new Error(faults[0]);
    return flat;
  }
  const said = corners.trim().split(/[\s;]+/u), size = /^(\d{1,3})x(\d{1,3})$/iu.exec(cells?.trim() ?? '');
  if (said.length !== 4 || !said.every(one => POINT.test(one))) throw new Error('"--corners" takes the four corners of the floor in pixels of the painting: --corners "700,90 1180,330 860,490 380,250"');
  if (!size || !Number(size[1]) || !Number(size[2])) throw new Error('"--cells" says how many tiles lie along the floor: --cells 12x8 for 12 from the far corner down to the right, and 8 down to the left. On a board it is across and down');
  const wide = Number(size[1]), deep = Number(size[2]), { points, diamond } = around(said.map(one => one.split(',').map(Number) as GameOverPoint));
  const pins = points.map((at, i): GameMapPin => ({ cell: ([[0, 0], [wide, 0], [wide, deep], [0, deep]] as GameMapCell[])[i]!, at }));
  if (!diamond) {
    const flat: GameFlatMap = { flat: 1, name: title, over: { file }, grids: [{ id: 'grid', cells: [wide, deep], points: pins }], ways: [] }, laid = await layOver(projectDir, folder, flat);
    if ('faults' in laid) throw new Error(laid.faults[0]);
    return laid.value as GameFlatMap;
  }
  const map = (rows: string[], start: GameMapCell): GameMap => ({ map: 1, name: title, over: { file, points: pins }, ground: { kinds: { [FLOOR]: { name: 'floor', walk: true }, [CLOSED]: { name: 'closed, not sorted yet', walk: false } }, rows }, kinds: {}, objects: [], start, exits: [] } as unknown as GameMap);
  const laid = await layOver(projectDir, folder, map(Array.from({ length: deep }, () => FLOOR.repeat(wide)), [0.5, 0.5]));
  if ('faults' in laid) throw new Error(laid.faults[0]);
  const { floor } = laid.layers[0]!.guess, rows = asRows(floor, { wide, deep });
  return { ...map(rows, first(floor, { wide, deep })) };
}

/** The four corners clockwise from the far one, which is the upper left one on a board. */
export function around(all: GameOverPoint[]): { points: GameOverPoint[]; diamond: boolean } {
  const [mx, my] = [0, 1].map(n => all.reduce((sum, point) => sum + point[n]!, 0) / 4) as [number, number], turned = [...all].sort((a, b) => Math.atan2(a[1] - my, a[0] - mx) - Math.atan2(b[1] - my, b[0] - mx));
  const from = (score: (point: GameOverPoint) => number) => { const i = turned.reduce((best, point, n) => score(point) < score(turned[best]!) ? n : best, 0); return [...turned.slice(i), ...turned.slice(0, i)]; };
  // An isometric floor stands on a corner: its two far edges fall to both sides.
  const points = from(([, y]) => y), slope = (a: GameOverPoint, b: GameOverPoint) => Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])) * 180 / Math.PI;
  const diamond = [[points[0]!, points[1]!], [points[0]!, points[3]!]].every(([a, b]) => { const angle = slope(a!, b!); return angle > 12 && angle < 62; });
  return { points: diamond ? points : from(([x, y]) => x + y), diamond };
}

/** The floor nearest to the middle, for the hero to begin on. */
function first(floor: readonly boolean[], { wide, deep }: Cells): GameMapCell {
  const cells = floor.flatMap((open, n): GameMapCell[] => open ? [[n % wide + 0.5, Math.floor(n / wide) + 0.5]] : []), far = ([x, z]: GameMapCell) => Math.hypot(x - wide / 2, z - deep / 2);
  return cells.length ? cells.reduce((best, one) => far(one) < far(best) ? one : best) : [Math.floor(wide / 2) + 0.5, Math.floor(deep / 2) + 0.5];
}
