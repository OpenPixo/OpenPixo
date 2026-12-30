import { gameMapThings, type GameMap, type GameMapCell } from './game-map.js';
import { gameMapCellAt, isGameFlatMap, isGameMapPainted, type GameFlatMap, type GameMapGrid } from './game-map-over.js';
import type { GameWalkTrace } from './game-walk.js';

/**
 * Holds what a hero did in the running game against what the map says. A map can be without one mistake while the game
 * counts something else: the shop's guests stood in its tables, and the check of the map file saw nothing (night-shop, 2026-12-30).
 */

/** So far inside of something, in cells, the feet are in it and not beside it. */
const DEEP = 0.22;
/** What a body needs before it, in cells, to walk on. */
const AHEAD = [0.45, 0.7, 0.95], BESIDE = [-0.35, 0, 0.35];
const MOST_CELLS = 12;

interface Place { width: number; depth: number; cellAt(point: [number, number]): GameMapCell; /** What closes a spot, or null where the map is open. `deep` takes something off its edges. */ closed(cell: GameMapCell, deep: number): string | null; name?: string }

/**
 * `at` says where a place of the walk's world is on the map, `x * at[0] + at[1]` across and `y * at[2] + at[3]` down: in pixels of the
 * painting where the map lies over one, else in pixels from the corner of cell 0,0. Lines in words, none where both agree.
 */
export function gameMapWalkLines(map: GameMap | GameFlatMap, { trail, stops }: Pick<GameWalkTrace, 'trail' | 'stops'>, at: [number, number, number, number]): string[] {
  const onMap = ([x, y]: readonly [number, number]): [number, number] => [x * at[0] + at[1], y * at[2] + at[3]], steps = trail.filter(step => step !== null).map(onMap);
  return placesOf(map).flatMap(place => linesOf(place, steps, stops.map(([x, y, dx, dy]) => ({ from: onMap([x, y]), to: onMap([x + dx, y + dy]) }))));
}

function linesOf(place: Place, steps: ReadonlyArray<[number, number]>, stops: ReadonlyArray<{ from: [number, number]; to: [number, number] }>): string[] {
  const inside = ([x, z]: GameMapCell) => x >= 0 && z >= 0 && x < place.width && z < place.depth, cells = steps.map(place.cellAt), here = cells.filter(inside), about = place.name ? `${place.name}: ` : '';
  // A board in a corner of the picture is no floor for the hero.
  if (here.length < 8) return [];
  const lines: string[] = [], through = new Map<string, Map<string, number>>();
  for (const cell of here) {
    const what = place.closed(cell, DEEP);
    if (!what) continue;
    const all = through.get(what) ?? new Map<string, number>(), key = cell.map(Math.floor).join(',');
    through.set(what, all.set(key, (all.get(key) ?? 0) + 1));
  }
  const crossed = [...through].map(([what, all]) => [what, [...all].filter(([, count]) => count > 1).map(([key]) => key)] as const).filter(([, all]) => all.length);
  if (crossed.length) lines.push(`${about}The hero walked through what the map calls solid: ${crossed.map(([what, all]) => `${what} at ${list(all)}`).join(', ')}. The game counts something else than its map`);
  const held = new Map<string, number>();
  for (const { from, to } of stops) {
    const cell = place.cellAt(from), next = place.cellAt(to), way: GameMapCell = [next[0] - cell[0], next[1] - cell[1]], long = Math.hypot(...way);
    if (!inside(cell) || !long || place.closed(cell, 0)) continue;
    const [dx, dz] = [way[0] / long, way[1] / long], free = AHEAD.every(far => BESIDE.every(side => { const spot: GameMapCell = [cell[0] + dx * far - dz * side, cell[1] + dz * far + dx * side]; return inside(spot) && !place.closed(spot, 0); }));
    if (free) { const key = cell.map(Math.floor).join(','); held.set(key, (held.get(key) ?? 0) + 1); }
  }
  if (held.size > 1) lines.push(`${about}Something stopped the hero where the map is open, at ${list([...held.keys()])}. The game has an edge there that its map does not have`);
  return lines;
}
const list = (all: readonly string[], cells = [...all].sort((a, b) => { const [ax, az] = a.split(','), [bx, bz] = b.split(','); return Number(az) - Number(bz) || Number(ax) - Number(bx); })) => `${cells.slice(0, MOST_CELLS).join(' ')}${cells.length > MOST_CELLS ? ` and ${cells.length - MOST_CELLS} more` : ''}`;

function placesOf(map: GameMap | GameFlatMap): Place[] {
  if (isGameFlatMap(map)) return (map.grids ?? []).flatMap(({ id, nodes, rows, cells: [width, depth] }): Place[] => !nodes || !rows ? [] : [{ name: id, width, depth, cellAt: point => gameMapCellAt({ nodes }, point), closed: rowsClosed(rows, key => key === 'x' ? 'closed ground' : null) }]);
  // Over a painting that was not laid yet, nobody knows where a cell is.
  const over = isGameMapPainted(map) ? map.over : undefined;
  if (over && !over.nodes) return [];
  const { ground: { rows, kinds }, tile } = map, things = gameMapThings(map).filter(thing => thing.solid), ground = rowsClosed(rows, key => kinds[key]?.walk ? null : kinds[key]?.name ?? 'the end of the ground');
  return [{ width: rows[0]!.length, depth: rows.length,
    cellAt: point => over?.nodes ? gameMapCellAt(over as GameMapGrid, point) : [point[0] / tile + 2 * point[1] / tile, 2 * point[1] / tile - point[0] / tile],
    closed: (cell, deep) => things.find(({ covers }) => covers.some(([x0, z0, x1, z1]) => cell[0] > x0 + deep && cell[0] < x1 - deep && cell[1] > z0 + deep && cell[1] < z1 - deep))?.id ?? ground(cell, deep) }];
}
/** Closed ground, counted only where all of the spot's surroundings are closed as well. */
const rowsClosed = (rows: readonly string[], name: (key: string) => string | null) => ([x, z]: GameMapCell, deep: number): string | null => {
  const at = (px: number, pz: number) => { const key = rows[Math.floor(pz)]?.[Math.floor(px)]; return key === undefined ? 'the end of the ground' : name(key); };
  const here = at(x, z);
  return here && deep && [[-deep, 0], [deep, 0], [0, -deep], [0, deep]].some(([dx, dz]) => !at(x + dx!, z + dz!)) ? null : here;
};
