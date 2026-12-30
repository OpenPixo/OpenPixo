import { GAME_MAP_EXIT_WIDTH, gameMapThings, type GameMap, type GameMapCell } from './game-map.js';
import { gameMapCellAt, isGameFlatMap, isGameMapPainted, type GameFlatMap, type GameMapGrid, type GameMapWay } from './game-map-over.js';
import type { GameWalkTrace } from './game-walk.js';

/**
 * Holds what a hero and everybody else did in the running game against what the map says. A map can be without one mistake while the game
 * counts something else: the shop's guests stood in its tables, and the check of the map file saw nothing (night-shop, 2026-12-30).
 */

/** So far inside of something, in cells, the feet are in it and not beside it. */
const DEEP = 0.22;
/** What a body needs before it, in cells, to walk on. */
const AHEAD = [0.45, 0.7, 0.95], BESIDE = [-0.35, 0, 0.35];
const MOST_CELLS = 12;
/** Parts of somebody's way. Less than this inside of something is a step on its edge, and beside a road a bend cut short. */
const THROUGH = 0.03, BESIDE_WAY = 0.1;
/** So far beside its edge, in widths of the road, somebody has left it. */
const LEFT = 0.15;

/** What is wrong between a walk and its map: who went through something solid, where the hero was held up, who left a road. */
export const GAME_MAP_WALK_FAULTS = ['hero-through', 'others-through', 'stopped', 'off-road'] as const;
export type GameMapWalkFaultKind = (typeof GAME_MAP_WALK_FAULTS)[number];
export interface GameMapWalkFault { kind: GameMapWalkFaultKind; text: string }

interface Place { width: number; depth: number; cellAt(point: [number, number]): GameMapCell; /** What closes a spot, or null where the map is open. `deep` takes something off its edges. */ closed(cell: GameMapCell, deep: number): string | null; name?: string;
  /** Where people come in and go out, through what is a wall otherwise. */
  doors?: Array<{ at: GameMapCell; far: number }> }

/**
 * `at` says where a place of the walk's world is on the map, `x * at[0] + at[1]` across and `y * at[2] + at[3]` down: in pixels of the
 * painting where the map lies over one, else in pixels from the corner of cell 0,0. Each in words, none where both agree.
 */
export function gameMapWalkFaults(map: GameMap | GameFlatMap, { trail, stops, others = [] }: Pick<GameWalkTrace, 'trail' | 'stops' | 'others'>, at: [number, number, number, number]): GameMapWalkFault[] {
  const onMap = ([x, y]: readonly [number, number]): [number, number] => [x * at[0] + at[1], y * at[2] + at[3]], steps = trail.filter(step => step !== null).map(onMap);
  const folk = others.map(({ name, count, ways }) => ({ name: count > 1 ? `${name} (${count})` : name, ways: ways.map(way => way.map(onMap)) }));
  return [...placesOf(map).flatMap(place => [...linesOf(place, steps, stops.map(([x, y, dx, dy]) => ({ from: onMap([x, y]), to: onMap([x + dx, y + dy]) }))), ...solidLines(place, folk)]), ...roadLines(map, folk)];
}

interface Folk { name: string; ways: Array<Array<[number, number]>> }
const ELSE = 'The game sends them by something else than its map';
/** How much of their ways lies where `what` names something, and what it named. */
function partOf<T extends [number, number]>(ways: readonly T[][], what: (step: T) => string | null): { part: number; names: string[] } {
  let all = 0, there = 0; const names = new Map<string, number>();
  for (const way of ways) way.forEach((step, i) => {
    if (!i) return;
    const long = Math.hypot(step[0] - way[i - 1]![0], step[1] - way[i - 1]![1]), name = what(step); all += long;
    if (name) { there += long; names.set(name, (names.get(name) ?? 0) + long); }
  });
  return { part: all ? there / all : 0, names: [...names].sort((a, b) => b[1] - a[1]).map(([name]) => name) };
}
/** Who it was, the worst first and no more than fit into a sentence. */
const worst = (went: { name: string; part: number; what?: string }[]) => went.sort((a, b) => b.part - a.part).slice(0, 4).map(({ name, part, what }) => `${name} for ${Math.round(part * 100)}% of their way${what ? ` (${what})` : ''}`).join(', ');

function solidLines(place: Place, folk: readonly Folk[]): GameMapWalkFault[] {
  const inside = ([x, z]: GameMapCell) => x >= 0 && z >= 0 && x < place.width && z < place.depth, atDoor = ([x, z]: GameMapCell) => place.doors?.some(({ at, far }) => Math.hypot(x - at[0], z - at[1]) < far);
  const went = folk.flatMap(({ name, ways }) => {
    const { part, names } = partOf(ways.map(way => way.map(place.cellAt)), cell => inside(cell) && !atDoor(cell) ? place.closed(cell, DEEP) : null);
    return part >= THROUGH ? [{ name, part, what: names.slice(0, 3).join(', ') }] : [];
  });
  return went.length ? [{ kind: 'others-through', text: `${place.name ? `${place.name}: ` : ''}Others walked through what the map calls solid: ${worst(went)}. ${ELSE}` }] : [];
}

/** Roads are for those who follow them. Somebody who only crosses one has not left it. */
function roadLines(map: GameMap | GameFlatMap, folk: readonly Folk[]): GameMapWalkFault[] {
  const flat = isGameFlatMap(map);
  if (!flat && !(isGameMapPainted(map) && map.over.nodes)) return [];
  const onto = flat ? (step: [number, number]) => step : placesOf(map)[0]!.cellAt;
  return ((map.ways ?? []) as GameMapWay[]).flatMap(({ id, points, width }) => {
    const long = besideWay(points, points.at(-1)!).along, left = folk.flatMap(({ name, ways }) => {
      const follow = ways.map(way => way.map(onto)).filter(way => { const near = way.map(step => besideWay(points, step)).filter(({ off }) => off < width * 1.5).map(({ along }) => along); return near.length > 1 && Math.max(...near) - Math.min(...near) > long / 2; });
      const { part } = partOf(follow, step => besideWay(points, step).off > width * (0.5 + LEFT) ? id : null);
      return part >= BESIDE_WAY ? [{ name, part }] : [];
    });
    return left.length ? [{ kind: 'off-road', text: `Others went beside the way "${id}": ${worst(left)}. ${ELSE}` }] : [];
  });
}
/** How far along a road a place is, and how far off its middle. */
function besideWay(points: GameMapWay['points'], [x, y]: [number, number]): { along: number; off: number } {
  let best = { along: 0, off: Infinity }, before = 0;
  points.slice(1).forEach(([bx, by], i) => {
    const [ax, ay] = points[i]!, long = Math.hypot(bx - ax, by - ay) || 1e-9, part = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / long ** 2)), off = Math.hypot(ax + (bx - ax) * part - x, ay + (by - ay) * part - y);
    if (off <= best.off) best = { along: before + long * part, off };
    before += long;
  });
  return best;
}

function linesOf(place: Place, steps: ReadonlyArray<[number, number]>, stops: ReadonlyArray<{ from: [number, number]; to: [number, number] }>): GameMapWalkFault[] {
  const inside = ([x, z]: GameMapCell) => x >= 0 && z >= 0 && x < place.width && z < place.depth, cells = steps.map(place.cellAt), here = cells.filter(inside), about = place.name ? `${place.name}: ` : '';
  // A board in a corner of the picture is no floor for the hero.
  if (here.length < 8) return [];
  const lines: GameMapWalkFault[] = [], through = new Map<string, Map<string, number>>();
  for (const cell of here) {
    const what = place.closed(cell, DEEP);
    if (!what) continue;
    const all = through.get(what) ?? new Map<string, number>(), key = cell.map(Math.floor).join(',');
    through.set(what, all.set(key, (all.get(key) ?? 0) + 1));
  }
  const crossed = [...through].map(([what, all]) => [what, [...all].filter(([, count]) => count > 1).map(([key]) => key)] as const).filter(([, all]) => all.length);
  if (crossed.length) lines.push({ kind: 'hero-through', text: `${about}The hero walked through what the map calls solid: ${crossed.map(([what, all]) => `${what} at ${list(all)}`).join(', ')}. The game counts something else than its map` });
  const held = new Map<string, number>();
  for (const { from, to } of stops) {
    const cell = place.cellAt(from), next = place.cellAt(to), way: GameMapCell = [next[0] - cell[0], next[1] - cell[1]], long = Math.hypot(...way);
    if (!inside(cell) || !long || place.closed(cell, 0)) continue;
    const [dx, dz] = [way[0] / long, way[1] / long], free = AHEAD.every(far => BESIDE.every(side => { const spot: GameMapCell = [cell[0] + dx * far - dz * side, cell[1] + dz * far + dx * side]; return inside(spot) && !place.closed(spot, 0); }));
    if (free) { const key = cell.map(Math.floor).join(','); held.set(key, (held.get(key) ?? 0) + 1); }
  }
  if (held.size > 1) lines.push({ kind: 'stopped', text: `${about}Something stopped the hero where the map is open, at ${list([...held.keys()])}. The game has an edge there that its map does not have` });
  return lines;
}
const list = (all: readonly string[], cells = [...all].sort((a, b) => { const [ax, az] = a.split(','), [bx, bz] = b.split(','); return Number(az) - Number(bz) || Number(ax) - Number(bx); })) => `${cells.slice(0, MOST_CELLS).join(' ')}${cells.length > MOST_CELLS ? ` and ${cells.length - MOST_CELLS} more` : ''}`;

function placesOf(map: GameMap | GameFlatMap): Place[] {
  if (isGameFlatMap(map)) return (map.grids ?? []).flatMap(({ id, nodes, rows, cells: [width, depth] }): Place[] => !nodes || !rows ? [] : [{ name: id, width, depth, cellAt: point => gameMapCellAt({ nodes }, point), closed: rowsClosed(rows, key => key === 'x' ? 'closed ground' : null) }]);
  // Over a painting that was not laid yet, nobody knows where a cell is.
  const over = isGameMapPainted(map) ? map.over : undefined;
  if (over && !over.nodes) return [];
  const { ground: { rows, kinds }, tile } = map, things = gameMapThings(map).filter(thing => thing.solid), ground = rowsClosed(rows, key => kinds[key]?.walk ? null : kinds[key]?.name ?? 'the end of the ground');
  return [{ width: rows[0]!.length, depth: rows.length, doors: (map.exits ?? []).map(({ at, width = GAME_MAP_EXIT_WIDTH }) => ({ at, far: width / 2 + 1 })),
    cellAt: point => over?.nodes ? gameMapCellAt(over as GameMapGrid, point) : [point[0] / tile + 2 * point[1] / tile, 2 * point[1] / tile - point[0] / tile],
    closed: (cell, deep) => things.find(({ covers }) => covers.some(([x0, z0, x1, z1]) => cell[0] > x0 + deep && cell[0] < x1 - deep && cell[1] > z0 + deep && cell[1] < z1 - deep))?.id ?? ground(cell, deep) }];
}
/** Closed ground, counted only where all of the spot's surroundings are closed as well. */
const rowsClosed = (rows: readonly string[], name: (key: string) => string | null) => ([x, z]: GameMapCell, deep: number): string | null => {
  const at = (px: number, pz: number) => { const key = rows[Math.floor(pz)]?.[Math.floor(px)]; return key === undefined ? 'the end of the ground' : name(key); };
  const here = at(x, z);
  return here && deep && [[-deep, 0], [deep, 0], [0, -deep], [0, deep]].some(([dx, dz]) => !at(x + dx!, z + dz!)) ? null : here;
};
