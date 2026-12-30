/**
 * Places that are painted already. The usual way of `pixo game map` is to lay a place out and paint it afterwards. When the
 * user's picture shows the place, it goes the other way round: a grid or a way is laid over the painting.
 *
 * Agents used to work the tiles out by hand from the feet of a few figures. The grid of a bridge ended up half a tile off
 * on one side, and a pillar, a wall and water counted as floor (tactics, 2026-12-30). Orcs ran down the front of a painted
 * bridge, because nobody had laid their way over the picture (tower-path).
 *
 * Everything that is laid over a painting is measured in pixels of the painting, from its upper left corner.
 */
import type { GameMap, GameMapCell } from './game-map.js';

export type GameOverPoint = [x: number, y: number];
/** The corner of a cell, or any place in one, and where it is in the painting. */
export interface GameMapPin { cell: GameMapCell; at: GameOverPoint }

/** A grid over a painting: where somebody saw a few of its corners, and what was measured from there. */
export interface GameMapGrid {
  points: GameMapPin[];
  /** The painting shows no tiles, or not the ones that count. The grid lies as the points say. */
  exact?: boolean;
  /** Written by the command. The corner of every cell in the painting: `nodes[z][x]`, one more each way than there are cells. */
  nodes?: GameOverPoint[][];
  /** Written by the command. How far up in the painting one cell of height is. */
  up?: number;
  /** What `nodes` was measured from. Another one means that something was changed since. */
  of?: string;
}
/** The painting an isometric place is read from. */
export interface GameMapOver extends GameMapGrid { /** Relative to the project. */ file: string }

/** A road, a racing line, the round of a guard. In a flat place its points are pixels, in an isometric one cells, and `width` is measured like them. */
export interface GameMapWay { id: string; points: Array<[number, number]>; width: number; [own: string]: unknown }

/** A block of tiles in a flat place. `rows` says what each tile is, one text for each row. */
export interface GameFlatGrid extends GameMapGrid { id: string; cells: [across: number, down: number]; rows?: string[]; [own: string]: unknown }
/** A painted place that is no isometric room: a field with a road, a board, a race track. Seen from above, from the front or at an angle. */
export interface GameFlatMap {
  /** Says what this file is, and its version. */
  flat: 1;
  name: string;
  over: { file: string };
  grids?: GameFlatGrid[];
  ways?: GameMapWay[];
  [own: string]: unknown;
}

/** What laying a grid or a way over a painting showed. In words for the agent, which then looks at the drawing. */
export interface GameMapOverReport {
  /** The painting, relative to the project. */
  file: string;
  grids: Array<{
    id?: string;
    cells: [number, number];
    /** Percent of the edges between tiles that are painted where the grid has them. Null: `exact`, so nobody looked. */
    seen: number | null;
    /** `painted`: the grid lies on painted tiles. `weak`: some are there. `points`: none were found, so it lies as the points say. */
    sure: 'painted' | 'weak' | 'points';
    /** How far a point of the file was from what is painted there, in cells. The largest one. */
    moved: number;
  }>;
  /** What does not fit, and what to look at, one line each. */
  lines: string[];
}

const MOST_PINS = 60, MOST_CELLS = 400, MOST_LISTS = 40, MOST_POINTS = 500, FAR = 40_000;
const FILE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\:*?"<>|]+\.(?:png|webp|jpe?g)$/iu;
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isPoint = (value: unknown): value is GameOverPoint => Array.isArray(value) && value.length === 2 && value.every(one => typeof one === 'number' && Math.abs(one) <= FAR);

export const isGamePictureFile = (value: unknown): value is string => typeof value === 'string' && FILE.test(value);
export const isGameFlatMap = (value: unknown): value is GameFlatMap => isObject(value) && 'flat' in value && !('map' in value) && !('side' in value);

/** Does this isometric map lie over a painting? A game may have a field `over` of its own, and `ways` and `up` with it, which older maps do. */
export const isGameMapPainted = (map: unknown): map is GameMap & { over: GameMapOver } => isObject(map) && 'map' in map && (isGamePictureFile(map.over) || (isObject(map.over) && ('file' in map.over || 'points' in map.over)));

/** What is wrong with the points of a grid. Two are enough where the grid stands straight, three or more anywhere. */
export function gameMapGridFaults(grid: Record<string, unknown>, what: string): string[] {
  const { points } = grid, faults: string[] = [];
  const pins = Array.isArray(points) ? points as GameMapPin[] : [];
  if (pins.length < 2 || pins.length > MOST_PINS || !pins.every(pin => isObject(pin) && isPoint(pin.cell) && isPoint(pin.at))) {
    return [`${what}: "points" must say where some corners of cells are in the painting: { "cell": [x, z], "at": [x, y] }, at least two, better four that lie far apart`];
  }
  const cells = pins.map(({ cell }) => cell), line = (list: Array<[number, number]>) => list.every(([x, z]) => Math.abs((x - list[0]![0]) * (list.at(-1)![1] - list[0]![1]) - (z - list[0]![1]) * (list.at(-1)![0] - list[0]![0])) < 1e-6);
  if (new Set(cells.map(String)).size < cells.length) faults.push(`${what}: two "points" name the same cell`);
  else if (pins.length > 2 && line(cells)) faults.push(`${what}: its "points" lie on one line. Add a corner that lies beside it`);
  if (grid.exact !== undefined && typeof grid.exact !== 'boolean') faults.push(`${what}: "exact" must be true or false`);
  return faults;
}

export function gameMapOverFaults(over: unknown): string[] {
  if (!isObject(over) || !isGamePictureFile(over.file)) return ['"over" must name the painting this place is read from: { "file": "art/garden.png", "points": [...] }, relative to the project'];
  return gameMapGridFaults(over, '"over"');
}

export function gameMapWayFaults(ways: unknown): string[] {
  if (!Array.isArray(ways) || ways.length > MOST_LISTS) return ['"ways" must be a list'];
  const faults: string[] = [], seen = new Set<string>();
  ways.forEach((way: unknown, i) => {
    if (!isObject(way) || typeof way.id !== 'string' || !way.id) { faults.push(`ways[${i}] needs an "id"`); return; }
    if (seen.has(way.id)) faults.push(`Two ways are called ${way.id}`);
    seen.add(way.id);
    if (!Array.isArray(way.points) || way.points.length < 2 || way.points.length > MOST_POINTS || !way.points.every(isPoint)) faults.push(`${way.id}: "points" must hold two or more points [x, y]`);
    if (typeof way.width !== 'number' || !(way.width > 0) || way.width > FAR) faults.push(`${way.id}: "width" must be how wide the way is`);
  });
  return faults;
}

/** Everything that is wrong with a flat place, in words an agent can act on. Empty: it is one. */
export function gameFlatFaults(value: unknown): string[] {
  if (!isObject(value)) return ['A place is a JSON object'];
  const map = value as Partial<GameFlatMap>, faults: string[] = [];
  if (map.flat !== 1) faults.push('"flat" must be 1');
  if (typeof map.name !== 'string' || !map.name.trim()) faults.push('"name" must be what the player calls this place');
  if (!isObject(map.over) || !isGamePictureFile(map.over.file)) faults.push('"over" must name the painting: { "file": "public/assets/field.png" }, relative to the project');
  if (map.grids !== undefined) {
    if (!Array.isArray(map.grids) || map.grids.length > MOST_LISTS) faults.push('"grids" must be a list');
    else {
      const seen = new Set<string>();
      (map.grids as unknown[]).forEach((grid, i) => {
        if (!isObject(grid) || typeof grid.id !== 'string' || !grid.id) { faults.push(`grids[${i}] needs an "id"`); return; }
        if (seen.has(grid.id)) faults.push(`Two grids are called ${grid.id}`);
        seen.add(grid.id);
        const cells = grid.cells;
        if (!isPoint(cells) || !cells.every(side => Number.isInteger(side) && side > 0 && side <= MOST_CELLS)) { faults.push(`${grid.id}: "cells" must say how many tiles it has: [across, down]`); return; }
        if (grid.rows !== undefined && !(Array.isArray(grid.rows) && grid.rows.length === cells[1] && grid.rows.every(row => typeof row === 'string' && row.length === cells[0]))) faults.push(`${grid.id}: "rows" must hold ${cells[1]} texts of ${cells[0]} characters, one for each tile`);
        faults.push(...gameMapGridFaults(grid, grid.id));
      });
    }
  }
  if (map.ways !== undefined) faults.push(...gameMapWayFaults(map.ways));
  return faults;
}

/** Where a place in a grid is in the painting. `up` is a height in cells. Past the edge the grid goes on as it is there. */
export function gameMapPlace({ nodes, up = 0 }: Pick<GameMapGrid, 'nodes' | 'up'>, [x, z]: GameMapCell, high = 0): GameOverPoint {
  const all = nodes!, i = Math.min(Math.max(Math.floor(x), 0), all[0]!.length - 2), j = Math.min(Math.max(Math.floor(z), 0), all.length - 2), fx = x - i, fz = z - j;
  const [a, b, c, d] = [all[j]![i]!, all[j]![i + 1]!, all[j + 1]![i]!, all[j + 1]![i + 1]!];
  const mix = (n: 0 | 1) => (a[n] * (1 - fx) + b[n] * fx) * (1 - fz) + (c[n] * (1 - fx) + d[n] * fx) * fz;
  return [mix(0), mix(1) - high * up];
}

/** The place in a grid that a point of the painting shows, `high` cells above its floor. */
export function gameMapCellAt(grid: Pick<GameMapGrid, 'nodes' | 'up'>, [px, py]: GameOverPoint, high = 0): GameMapCell {
  const all = grid.nodes!, wide = all[0]!.length - 1, deep = all.length - 1, y = py + high * (grid.up ?? 0);
  let x = wide / 2, z = deep / 2;
  // The cells differ a little in size, so each step is taken with those of the last place.
  for (let turn = 0; turn < 12; turn++) {
    const [ax, ay] = gameMapPlace(grid, [x, z]), i = Math.min(Math.max(Math.floor(x), 0), wide - 1), j = Math.min(Math.max(Math.floor(z), 0), deep - 1);
    const o = all[j]![i]!, a = all[j]![i + 1]!, b = all[j + 1]![i]!, [ux, uy, vx, vy] = [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1]], det = ux * vy - vx * uy || 1e-9;
    const dx = ((px - ax) * vy - vx * (y - ay)) / det, dz = (ux * (y - ay) - (px - ax) * uy) / det;
    x = Math.min(Math.max(x + dx, -wide * 4), wide * 5); z = Math.min(Math.max(z + dz, -deep * 4), deep * 5);
    if (Math.abs(dx) + Math.abs(dz) < 1e-4) break;
  }
  return [x, z];
}
