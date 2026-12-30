import { createHash } from 'node:crypto';
import path from 'node:path';
import { gameFlatFaults, gameMapCellAt, gameMapFaults, gameMapPlace, gameMapThings, isGameFlatMap, type GameFlatGrid, type GameFlatMap, type GameMap, type GameMapCell, type GameMapGrid, type GameMapOverReport,
  type GameMapThing, type GameOverPoint } from '@openpixo/contracts';
import { corners, gridFromPoints, heightOf, layGrid, seenAt, stepOf, between, type Cells } from './grid.js';
import { readPainting, type Painting } from './painting.js';
import { guessFloor, isFloor, lookOf, readTiles, type FloorGuess, type Look, type Tile } from './tiles.js';
import { lookAtWay, type WayLook } from './way.js';

/** A grid as it lies over its painting, with what is painted on each of its cells. */
export interface Layer { id?: string; grid: GameMapGrid & { nodes: GameOverPoint[][]; up: number }; cells: Cells; rows: string[]; walk: (key: string) => boolean; high: (key: string) => number; tiles: Tile[]; doubted: Set<number>; painted: boolean; guess: FloorGuess }
/** A place laid over its painting: what goes into its file, what to say, and what to draw. */
export interface Laid<T = GameMap | GameFlatMap> { value: T; painting: Painting; report: GameMapOverReport; layers: Layer[]; ways: WayLook[]; things: GameMapThing[]; places: Array<{ id: string; at: GameMapCell }> }

/** Less than this of the edges beyond chance is no sign of painted tiles. */
const SURE = 0.3, SOME = 0.15;
/** So far beside its tile, in cells or as a part of the picture's width, somebody sees that a figure stands wrong. */
const OFF = 0.2, OFF_SEEN = 0.006;
const MOST_TILES = 24, MOST_PINS = 4, MOST_ASIDES = 6;
const round = (v: number, by = 10) => Math.round(v * by) / by;
const pixels = ([x, y]: readonly number[]) => `${Math.round(x!)},${Math.round(y!)}`;

/** Lays a place over its painting as its file says. The faults of a file that does not say it, or the place. Changes no file. */
export async function layOver(projectDir: string, folder: string, value: unknown): Promise<{ faults: string[] } | Laid> {
  if (isGameFlatMap(value)) {
    const faults = gameFlatFaults(value);
    return faults.length ? { faults } : layFlat(await readPainting(projectDir, value.over.file), value);
  }
  const map = value as GameMap, faults = gameMapFaults({ ...map, tile: map.tile ?? 64 });
  return faults.length ? { faults } : layIso(await readPainting(projectDir, map.over!.file), map, folder);
}

function layFlat(painting: Painting, map: GameFlatMap): Laid<GameFlatMap> {
  const report: GameMapOverReport = { file: map.over.file, grids: [], lines: [] }, layers: Layer[] = [], grids: GameFlatGrid[] = [];
  for (const grid of map.grids ?? []) {
    const cells: Cells = { wide: grid.cells[0], deep: grid.cells[1] }, { grid: laid, tiles, painted } = lay(painting, grid, cells, false, grid.id, () => 0, report);
    const guess = guessFloor(tiles, painted), rows = grid.rows ?? asRows(guess.floor, cells);
    const layer: Layer = { id: grid.id, grid: laid, cells, rows, walk: key => key !== CLOSED, high: () => 0, tiles, doubted: new Set(), painted, guess };
    if (grid.rows) judgeTiles(layer, [], report);
    layers.push(layer);
    const { points, exact, nodes: _nodes, up: _up, of: _of, id, cells: _cells, rows: _rows, ...own } = grid;
    grids.push({ id, cells: grid.cells, ...own, points, ...(exact ? { exact } : {}), rows, up: laid.up, of: laid.of!, nodes: laid.nodes });
  }
  const ways = (map.ways ?? []).map(({ id, points, width }) => lookAtWay(painting, { id, points, width }));
  for (const way of ways) judgeWay(way, pixels, 1, 'pixels', report);
  return { value: { ...map, ...(map.grids ? { grids } : {}) }, painting, report, layers, ways, things: [], places: [] };
}

function layIso(painting: Painting, map: GameMap, folder: string): Laid<GameMap> {
  const over = map.over!, { kinds, rows } = map.ground, cells: Cells = { wide: rows[0]!.length, deep: rows.length }, high = (key: string) => kinds[key]?.up ?? 0;
  const report: GameMapOverReport = { file: over.file, grids: [], lines: [] }, { grid, tiles, painted } = lay(painting, over, cells, true, undefined, (x, z) => high(rows[z]![x]!), report);
  const things = gameMapThings(map), layer: Layer = { grid, cells, rows, walk: key => kinds[key]!.walk, high, tiles, doubted: new Set(), painted, guess: guessFloor(tiles, painted) };
  judgeTiles(layer, things, report);
  const scale = stepOf(between(grid.nodes), cells), ways = (map.ways ?? []).map(({ id, points, width }) => lookAtWay(painting, { id, width: width * scale, points: points.map(point => gameMapPlace(grid, point)) }));
  for (const way of ways) judgeWay(way, at => gameMapCellAt(grid, at as GameOverPoint).map(v => round(v)).join(','), scale, 'cells', report);

  // The game's reader knows the even diamonds of a true isometric camera. A painting that keeps to them is only put in its place.
  const even = evenly(grid.nodes), file = loaded(over.file, folder), straight = even.off <= OFF && even.off * scale <= OFF_SEEN * painting.width && Math.abs(even.tall - 1) <= 0.04;
  const pictures = straight && file ? [{ file: map.pictures?.[0]?.file ?? file, left: round(even.left, 100), top: round(even.top, 100), width: painting.width, height: round(painting.height * even.tall, 100) }] : undefined;
  if (!straight) report.lines.push(`The tiles of this painting are not the even diamonds that toScreen (to_screen) of the map reader counts with: it would be ${Math.abs(even.tall - 1) > 0.04 ? `${Math.round(Math.abs(even.tall - 1) * 100)}% too ${even.tall > 1 ? 'tall' : 'flat'}` : `up to ${round(even.most)} cells off`}. Show the painting as it is and put everything where "over" has it: "nodes"[z][x] is the corner of cell x,z in pixels of the painting`);
  else if (!file) report.lines.push(`${over.file} lies outside of the folder the game loads from. Name the painting that the game itself shows`);
  const { points, exact, nodes, up, of, file: from, ...own } = { ...over, ...grid }, { pictures: _old, tile: _tile, map: version, name, ...rest } = map;
  return { painting, report, layers: [layer], ways, things, places: [{ id: 'start', at: map.start }, ...map.exits ?? [], ...map.spawns ?? [], ...(map.people ?? []).flatMap(({ id, at, walk }) => at ? [{ id, at }] : walk?.[0] ? [{ id, at: walk[0] }] : [])],
    value: { map: version, name, tile: round(even.tile, 1000), ...rest, over: { file: from, ...own, points, ...(exact ? { exact } : {}), up, of: of!, nodes }, ...(pictures ? { pictures } : {}) } };
}

/** Where the game finds a file of the project, next to its folder of maps. */
function loaded(file: string, folder: string): string | null {
  const from = path.posix.relative(path.posix.dirname(folder), file);
  return from.startsWith('..') ? null : from;
}

/** The even grid of a true isometric camera that lies nearest, and how far it is off, usually and at the worst corner, in cells. */
function evenly(nodes: GameOverPoint[][]): { tile: number; tall: number; left: number; top: number; off: number; most: number } {
  const all = nodes.flatMap((row, z) => row.map(([x, y], i) => ({ a: (i - z) / 2, b: (i + z) / 4, x, y })));
  const line = (of: 'a' | 'b', to: 'x' | 'y') => { const ma = all.reduce((sum, one) => sum + one[of], 0) / all.length, mt = all.reduce((sum, one) => sum + one[to], 0) / all.length, by = all.reduce((sum, one) => sum + (one[of] - ma) * (one[to] - mt), 0) / all.reduce((sum, one) => sum + (one[of] - ma) ** 2, 0); return { by, from: mt - by * ma }; };
  const across = line('a', 'x'), down = line('b', 'y'), tile = across.by, tall = tile / down.by;
  const far = all.map(({ a, b, x, y }) => { const da = (x - across.from) / (tile / 2) - a * 2, db = (y - down.from) / (down.by / 4) - b * 4; return Math.hypot(da + db, db - da) / 2; });
  return { tile, tall, left: -across.from, top: -down.from * tall, off: Math.sqrt(far.reduce((sum, one) => sum + one ** 2, 0) / far.length), most: Math.max(...far) };
}

/** Finds the painted tiles, or keeps what was found while nothing it came from has changed. */
function lay(painting: Painting, grid: GameMapGrid, cells: Cells, diamond: boolean, id: string | undefined, high: (x: number, z: number) => number, report: GameMapOverReport): { grid: Layer['grid']; tiles: Tile[]; painted: boolean } {
  const { wide, deep } = cells, { points } = grid, heights = Array.from({ length: wide * deep }, (_, n) => high(n % wide, Math.floor(n / wide)));
  const of = createHash('sha256').update(JSON.stringify([painting.hash, points, grid.exact === true, wide, deep, diamond, heights.some(Boolean) ? heights : 0])).digest('hex').slice(0, 12);
  const start = gridFromPoints(points, diamond), named = corners(start, cells), up = heightOf(named), kept = grid.of === of && grid.nodes?.length === deep + 1 && grid.nodes.every(row => row.length === wide + 1) && grid.up !== undefined;
  if (stepOf(start, cells) < 6) throw new Error(`${id ? `${id}: t` : 'T'}he cells would be only ${round(stepOf(start, cells))} pixels wide in the painting. Check the points and how many cells there are`);
  const astray = points.map(({ cell, at }) => { const [x, y] = start(...cell); return { cell, off: Math.hypot(x - at[0], y - at[1]) / stepOf(start, cells) }; }).reduce((most, one) => one.off > most.off ? one : most);
  const [o, a, b] = [start(0, 0), start(wide, 0), start(0, deep)], [ux, uy, vx, vy] = [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1]];
  if (Math.abs(ux * vy - vx * uy) < 0.2 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) throw new Error(`${id ? `${id}: t` : 'T'}hese points make a narrow strip, not a floor somebody looks down on. Read them off the picture again`);
  if (astray.off > 1.5) throw new Error(`${id ? `${id}: t` : 'T'}hese points are not on one even grid: ${astray.cell.join(',')} is ${round(astray.off)} cells beside the others. Read them off the picture again`);
  const lift = (by: number) => (x: number, z: number) => heights[z * wide + x]! * by;
  let nodes = kept ? grid.nodes! : named, seen = kept ? seenAt(painting, nodes, cells, lift(grid.up!)) : null;
  if (!seen) {
    const found = grid.exact ? null : layGrid(painting, start, cells, lift(up));
    if (found && found.seen - found.chance >= SOME) { nodes = found.nodes; seen = found; } else seen = seenAt(painting, nodes, cells, lift(up));
  }
  const over = seen.seen - seen.chance, sure = grid.exact || over < SOME ? 'points' : over < SURE ? 'weak' : 'painted';
  nodes = nodes.map(row => row.map(([x, y]): GameOverPoint => [round(x), round(y)]));
  const laid = { points, ...(grid.exact ? { exact: true } : {}), of, up: kept ? grid.up! : round(heightOf(nodes)), nodes }, what = id ? `${id}: c` : 'C';

  const spots = points.map(pin => { const there = gameMapCellAt(laid, pin.at); return { pin, there, off: Math.hypot(there[0] - pin.cell[0], there[1] - pin.cell[1]) }; });
  report.grids.push({ ...(id ? { id } : {}), cells: [wide, deep], seen: grid.exact ? null : Math.round(seen.seen * 100), sure, moved: round(Math.max(...spots.map(({ off }) => off)), 100) });
  // The painting has the last word on where a tile is. How many there are is for whoever wrote the file.
  const count = ([0, 1] as const).map(n => { const at = spots.map(({ pin }) => pin.cell[n]), [low, high] = [Math.min(...at), Math.max(...at)], mean = (side: number) => { const some = spots.filter(({ pin }) => pin.cell[n] === side); return some.reduce((sum, { there }) => sum + there[n], 0) / some.length; }; return { said: high - low, found: mean(high) - mean(low) }; });
  if (sure === 'painted' && count.some(({ said, found }) => said >= 3 && Math.abs(said - found) > 0.6)) {
    report.lines.push(`${what}ount the tiles again: about ${count.map(({ found }) => round(found)).join(' by ')} painted ones lie between its points, and the file says ${count.map(({ said }) => said).join(' by ')}. Either there are more or fewer, or a point is not on the corner you meant`);
  } else if (sure === 'painted') for (const { pin, off } of spots.filter(({ off }) => off > 0.3).sort((a, b) => b.off - a.off).slice(0, MOST_PINS)) {
    report.lines.push(`${what}orner ${pin.cell.join(',')} was named at ${pixels(pin.at)}, and the painted one is at ${pixels(gameMapPlace(laid, pin.cell))}, ${round(off)} cells away. Look whether it is the one you meant`);
  }
  return { grid: laid, tiles: readTiles(painting, { nodes, lines: seen.lines }, cells, lift(laid.up)), painted: sure === 'painted' };
}

export const FLOOR = '.', CLOSED = 'x';
export const asRows = (floor: readonly boolean[], { wide, deep }: Cells): string[] => Array.from({ length: deep }, (_, z) => floor.slice(z * wide, (z + 1) * wide).map(open => open ? FLOOR : CLOSED).join(''));

/** Holds what the file says of each cell against what is painted on it. */
function judgeTiles(layer: Layer, things: readonly GameMapThing[], report: GameMapOverReport): void {
  const { tiles, rows, cells: { wide }, walk, painted, doubted, id } = layer, keys = rows.join(''), before = id ? `${id}: ` : '';
  const calm = (key: string) => tiles.filter((tile, n) => keys[n] === key && tile.inside > 0.9 && tile.upright < 0.12 && (!painted || !(tile.joints < 0.5)));
  const looks = new Map<string, Look>(), names = new Set(keys);
  for (const key of names) { const some = calm(key); if (some.length >= 3) looks.set(key, lookOf(some.map(tile => tile.lab))); }
  const floors = [...names].filter(key => walk(key) && looks.has(key)), list = (all: number[]) => { all.forEach(n => doubted.add(n)); return `${all.slice(0, MOST_TILES).map(n => `${n % wide},${Math.floor(n / wide)}`).join(' ')}${all.length > MOST_TILES ? ` and ${all.length - MOST_TILES} more` : ''}`; };
  const covered = (n: number) => things.find(({ solid, covers }) => solid && covers.some(([x0, z0, x1, z1]) => Math.max(0, Math.min(x1, n % wide + 1) - Math.max(x0, n % wide)) * Math.max(0, Math.min(z1, Math.floor(n / wide) + 1) - Math.max(z0, Math.floor(n / wide))) >= 0.5));
  // One kind alone can be uneven as a whole, such as a meadow. Then no tile of it stands out.
  const strange: number[] = [], open: number[] = [], bare = new Map<string, number[]>();
  tiles.forEach((tile, n) => {
    const key = keys[n]!, look = looks.get(key), by = covered(n), free = floors.some(floor => isFloor(tile, looks.get(floor)!, painted));
    if (by) { if (free) bare.set(by.id, [...bare.get(by.id) ?? [], n]); return; }
    if (walk(key) ? look ? !isFloor(tile, look, painted) : tile.upright >= 0.12 : false) strange.push(n);
    else if (!walk(key) && !look && free) open.push(n);
    else if (!walk(key) && look && free && !floors.some(floor => isFloor({ ...tile, lab: look.lab, joints: NaN }, looks.get(floor)!, painted))) open.push(n);
  });
  const usual = keys.split('').filter(walk).length;
  if (strange.length && strange.length <= usual / 2) report.lines.push(`${before}These cells count as floor, and something else is painted there than on the rest of it: ${list(strange)}`);
  if (open.length) report.lines.push(`${before}These cells are closed, and open floor is painted there: ${list(open)}`);
  const alone = [...bare].filter(([thing, all]) => all.length >= tiles.filter((_, n) => covered(n)?.id === thing).length);
  if (alone.length) report.lines.push(`Open floor is painted where these stand: ${alone.map(([thing, all]) => `${thing} on ${list(all)}`).join(', ')}. That is right only if the game itself draws them there`);
}

/** What lies under a way, in the units of its file. */
function judgeWay({ way: { id, width }, painted, stretches, asides, outside }: WayLook, spot: (at: readonly number[]) => string, scale: number, unit: string, report: GameMapOverReport): void {
  const long = (v: number) => scale === 1 ? Math.round(v) : round(v / scale);
  if (outside > 0.02) report.lines.push(`${id}: ${Math.round(outside * 100)}% of it lies outside of the picture`);
  for (const { from, to, looks, span } of stretches) report.lines.push(`${id}: from ${spot(from)} to ${spot(to)} (${Math.round(span[0] * 100)}% to ${Math.round(span[1] * 100)}% of the way) something else is painted under it than under the rest: ${looks.join(', then ')}. Whoever follows it has to be able to go there: along a bridge from end to end, and not over its side, over water or up a wall`);
  const worst = [...asides].sort((a, b) => b.off - a.off).slice(0, MOST_ASIDES).sort((a, b) => a.near - b.near);
  if (worst.length) report.lines.push(`${id}: it runs beside the middle of the painted road ${worst.map(({ at, middle, off, near }) => `near point ${near + 1} (at ${spot(at)} the middle is at ${spot(middle)}, ${long(off)} ${unit} away)`).join(', ')}`);
  if (painted !== null && (painted < width * 0.75)) report.lines.push(`${id}: it is ${long(width)} ${unit} wide, and the road is painted about ${long(painted)} wide`);
}
