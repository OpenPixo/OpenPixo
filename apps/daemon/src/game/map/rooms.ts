import { gameMapBareEnds, gameMapCameraBox, gameMapEdgeKey, gameMapEdges, gameMapInWall, gameMapOpenings, type GameMap, type GameMapBox, type GameMapCell, type GameMapEdge, type GameMapFinding, type GameMapGround, type GameMapThing } from '@openpixo/contracts';
import { hexRgb } from '../../assets/ops/iso/layout.js';
import { nearness, type MapView } from './view.js';
import { exitCells, type Floor } from './walk.js';

/** Ground of a wall is seen this many cells past the floor of its room. What lies deeper is neither drawn nor painted. */
export const BEHIND_WALL = 2;
/** Darker than this, ground looks like nothing at all. */
const DARK = 32;
/** A gap this short is the seam between two pieces. */
const SEAM = 0.2;
/** So many turns, and fewer cells than this between them, make steps out of a wall. */
const TURNS = 8, STRAIGHT = 3;
/** After so many the rest is the same mistake. */
const MOST_OFF = 40;
/** More of the camera's view than this is empty. */
const EMPTY_VIEW = 0.5;
/** Something shows why the floor ends when it stands so near, for half of the edge or more. Lower things are litter. */
const SHOWS = 0.4, ENOUGH = 0.5;
/** Water says by itself that nobody walks on. */
const WATER = /\b(?:water|sea|ocean|lake|river|pond|canal|moat|swamp|lava)\b|[水海湖河江溪池潭沼]|熔岩|岩浆/iu;
const CALLED_WALL = /\bwalls?\b|masonry|[墙壁]/iu;

/** Ground that shows nothing: without a colour, or as good as black. */
export const isEmpty = (kind: GameMapGround | undefined): boolean => {
  if (!kind || kind.walk || kind.wall || kind.open) return false;
  const [r, g, b] = kind.color ? hexRgb(kind.color) : [0, 0, 0];
  return 0.299 * r + 0.587 * g + 0.114 * b < DARK;
};

/** One cell of edge and the parts of it that nothing closes, from 0 to 1 along it. */
export interface OpenEdge { edge: GameMapEdge; gaps: Array<[number, number]> }
interface Room { walls: boolean; far: number; open: OpenEdge[]; /** Ground around the floor that has a colour and nothing else. */ bare: Set<string> }

/** Where the floor of a place ends in nothing. A place whose floor ends at trees, rocks or water has no such edge. */
export function roomOf(map: GameMap, things: readonly GameMapThing[]): Room {
  const { kinds, rows } = map.ground, used = new Set(rows.join('')), walls = [...used].some(key => kinds[key]!.wall), wide = rows[0]!.length, deep = rows.length;
  // The pieces of a trip were checked before they were joined, and what shuts an exit stands before nothing.
  if (map.joined) return { walls, far: 0, open: [], bare: new Set() };
  const past = surrounding(map), at = (x: number, z: number) => past[z * wide + x] === 1, near = nearby(things, wide, deep), seen = camera(map);
  const outside = ({ at: [x, z], along, side, behind }: GameMapEdge) => { const step = side === 'far' ? -1 : 0; return behind !== '' && (along === 'x' ? at(x, z + step) : at(x + step, z)); };
  const inView = ({ at: [x, z], along }: GameMapEdge) => seen(along === 'x' ? [x + 0.5, z] : [x, z + 0.5]);
  const ends = gameMapEdges(map, key => key !== '' && !kinds[key]!.walk && !kinds[key]!.open).filter(edge => edge.side === 'far' && outside(edge) && inView(edge));
  const shows = dressed(map, things), bare = new Set([...used].filter(key => {
    const { name, walk, wall, open } = kinds[key]!, along = ends.filter(({ behind }) => behind === key);
    // A piece of a wild area goes on into the next one, so its bare woods are only a margin.
    if (walk || wall || open || isEmpty(kinds[key]) || WATER.test(name) || !along.length || ((map.exits ?? []).some(exit => exit.side) && !CALLED_WALL.test(name))) return false;
    return along.filter(edge => shows(edge) || !gapsIn(edge, near(edge)).length).length < along.length * ENOUGH;
  }));
  if (!walls && !bare.size && ![...used].some(key => isEmpty(kinds[key]))) return { walls, far: 0, open: [], bare };
  const joins = new Set((map.exits ?? []).flatMap(({ side, ...exit }) => side ? exitCells({ ...exit, side }, wide, deep).map(cell => `${side} ${cell.join()}`) : []));
  const shown = gameMapEdges(map, key => key === '' ? walls : Boolean(kinds[key]!.wall) || isEmpty(kinds[key]) || bare.has(key)).filter(edge => {
    const { at: [x, z], along, side, behind } = edge;
    // A hole in the middle of the floor is a pit, not the end of the room.
    if (behind && !kinds[behind]!.wall && !outside(edge)) return false;
    if (!behind && joins.has(`${side === 'far' ? '-' : '+'}${along === 'x' ? 'z' : 'x'} ${along === 'x' ? [x, z - (side === 'far' ? 0 : 1)] : [x - (side === 'far' ? 0 : 1), z]}`)) return false;
    return inView(edge);
  });
  const opened = gameMapOpenings(map, shown), open: OpenEdge[] = [];
  for (const edge of shown) {
    if (opened.has(gameMapEdgeKey(edge)) || (edge.side === 'near' && edge.behind && !isEmpty(kinds[edge.behind]) && kinds[edge.behind]!.color) || (bare.has(edge.behind) && shows(edge))) continue;
    const gaps = gapsIn(edge, near(edge));
    if (gaps.length) open.push({ edge, gaps });
  }
  // Next to a town full of houses a bare slope is a detail. Next to nothing else it is all there is.
  return { walls, far: Math.max(bare.size ? ends.length : 0, shown.filter(({ side }) => side === 'far').length), open, bare };
}

/** Whether something stands behind an edge or a cell beside it, up to two cells deep: a tree, a rock, a house. */
function dressed({ ground: { rows } }: GameMap, things: readonly GameMapThing[]): (edge: GameMapEdge) => boolean {
  const wide = rows[0]!.length, deep = rows.length, stood = new Uint8Array(wide * deep);
  for (const { flat, height, covers } of things) if (!flat && height >= SHOWS) for (const [x0, z0, x1, z1] of covers) {
    for (let z = Math.max(0, Math.floor(z0)); z < Math.min(deep, z1); z++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(wide, x1); x++) stood[z * wide + x] = 1;
  }
  return ({ at: [x, z], along }) => [-2, -1].some(back => [-1, 0, 1].some(by => { const [cx, cz] = along === 'x' ? [x + by, z + back] : [x + back, z + by]; return cx >= 0 && cz >= 0 && cx < wide && cz < deep && stood[cz * wide + cx] === 1; }));
}

/** What is wrong with a place as a room: open to nothing, walls in steps, things that hang in the air, a view of nothing. */
export function roomFindings(map: GameMap, { things }: Floor, view: MapView, { walls, far: of, open, bare }: Room): GameMapFinding[] {
  const found: GameMapFinding[] = [], tenth = (value: number) => Math.round(value * 10) / 10;
  const long = (side: 'far' | 'near') => tenth(open.filter(({ edge }) => edge.side === side).reduce((sum, { gaps }) => sum + gaps.reduce((all, [from, to]) => all + to - from, 0), 0));
  const far = long('far'), near = long('near');
  // Behind the houses of a town the ground may well have no colour. Nobody said that this is a room, and most of it is closed.
  const level = walls || far > of / 3 ? 'problem' : 'note';
  const flat = [...bare].map(key => ({ name: map.ground.kinds[key]!.name, cells: open.filter(({ edge }) => edge.behind === key).length })).sort((a, b) => b.cells - a.cells)[0];
  const ground = flat && flat.cells > open.filter(({ edge }) => edge.side === 'far').length / 2 ? { ground: flat.name } : {};
  if (far || near) found.push({ level, kind: 'open-room', at: longest(open.filter(({ edge }) => edge.side === (far ? 'far' : 'near'))), far, of, near, walls, ...ground });
  if (map.joined) return found;
  if (walls) {
    const edges = gameMapEdges(map, key => Boolean(map.ground.kinds[key]?.wall));
    const lines = stretches(edges.filter(({ side }) => side === 'far')), cells = lines.reduce((sum, line) => sum + line.length, 0);
    // Where it turns most, not where it happens to begin.
    if (lines.length >= TURNS && cells / lines.length < STRAIGHT) found.push({ level: 'note', kind: 'jagged-wall', turns: lines.length, cells, at: lines.sort((a, b) => a.length - b.length)[0]![0]!.at });
    for (const [part, ends] of Object.entries(gameMapBareEnds(map)) as Array<['corner' | 'nearCorner', GameMapCell[]]>) if (ends.length) found.push({ level: 'note', kind: 'bare-ends', part, count: ends.length, at: ends[0]! });
    let off = 0;
    for (const thing of things) {
      if (!((thing.wall === 'on' && !hangs(thing, things)) || (thing.wall === 'in' && !edges.some(edge => gameMapInWall(thing, edge))))) continue;
      found.push({ level: 'problem', kind: 'off-wall', id: thing.id, at: thing.at });
      if (++off >= MOST_OFF) break;
    }
  }
  const share = emptyView(map, view, bare);
  if (share > EMPTY_VIEW && (walls || of)) found.push({ level: 'note', kind: 'empty-view', share: Math.round(share * 100), at: map.camera!.at });
  return found;
}

/** Whether something solid stands right behind it: a piece of wall, or the front of a house. */
function hangs({ at: [x, z], flip, id }: GameMapThing, things: readonly GameMapThing[]): boolean {
  // A little to both sides, because it may hang where two pieces meet.
  return [-0.05, 0.05].every(by => { const [px, pz] = flip ? [x - 0.1, z + by] : [x + by, z - 0.1];
    return things.some(thing => thing.id !== id && thing.solid && thing.wall !== 'near' && thing.height >= 1 && thing.covers.some(([x0, z0, x1, z1]) => px > x0 && px < x1 && pz > z0 && pz < z1)); });
}

/** Ground nobody walks on that goes on to the edge of the map as what it is there, by cell. */
function surrounding({ ground: { kinds, rows } }: GameMap): Uint8Array {
  const wide = rows[0]!.length, deep = rows.length, past = new Uint8Array(wide * deep), queue: number[] = [];
  // Whatever shows nothing is the same nothing.
  const what = new Map(Object.entries(kinds).map(([key, kind]) => [key, isEmpty(kind) ? '' : kind.walk ? null : key])), of = (x: number, z: number) => what.get(rows[z]![x]!)!;
  const reach = (x: number, z: number, from?: string) => { if (x >= 0 && z >= 0 && x < wide && z < deep && !past[z * wide + x] && of(x, z) !== null && (from === undefined || of(x, z) === from)) { past[z * wide + x] = 1; queue.push(z * wide + x); } };
  for (let x = 0; x < wide; x++) { reach(x, 0); reach(x, deep - 1); }
  for (let z = 0; z < deep; z++) { reach(0, z); reach(wide - 1, z); }
  for (let i = 0; i < queue.length; i++) { const x = queue[i]! % wide, z = Math.floor(queue[i]! / wide), from = of(x, z); reach(x - 1, z, from); reach(x + 1, z, from); reach(x, z - 1, from); reach(x, z + 1, from); }
  return past;
}

function camera(map: GameMap): (cell: GameMapCell) => boolean {
  const box = gameMapCameraBox(map);
  return ([x, z]) => { if (!box) return true; const sx = (x - z) * map.tile / 2 - box.left, sy = (x + z) * map.tile / 4 - box.top; return sx >= 0 && sy >= 0 && sx <= box.width && sy <= box.height; };
}

/** The things that can close an edge, by the cells they lie on. */
function nearby(things: readonly GameMapThing[], wide: number, deep: number): (edge: GameMapEdge) => Array<{ thing: GameMapThing; box: GameMapBox }> {
  const cells = new Map<number, Array<{ thing: GameMapThing; box: GameMapBox }>>();
  for (const thing of things) if (thing.solid) for (const box of thing.covers) {
    for (let z = Math.max(-1, Math.floor(box[1]) - 1); z <= Math.min(deep, Math.ceil(box[3])); z++) for (let x = Math.max(-1, Math.floor(box[0]) - 1); x <= Math.min(wide, Math.ceil(box[2])); x++) {
      const key = z * (wide + 4) + x;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push({ thing, box });
    }
  }
  return ({ at: [x, z] }) => cells.get(z * (wide + 4) + x) ?? [];
}

/** How far before the edge and behind it a thing still closes it. */
const BEFORE = 0.3, AFTER = 1;
function gapsIn(edge: GameMapEdge, near: Array<{ thing: GameMapThing; box: GameMapBox }>): Array<[number, number]> {
  const { at: [x, z], along, side } = edge;
  const line = along === 'x' ? z : x, from = along === 'x' ? x : z, [low, high] = side === 'far' ? [line - AFTER, line + BEFORE] : [line - BEFORE, line + AFTER], parts: Array<[number, number]> = [];
  for (const { thing, box: [x0, z0, x1, z1] } of near) {
    // The way through a gate is part of the gate.
    const whole = gameMapInWall(thing, edge);
    if (whole) { parts.push(whole); continue; }
    const [a, b, across, over] = along === 'x' ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
    // Nobody takes a chest for a wall. Towards the player it is enough that something lies there.
    if (over <= low || across >= high || (side === 'far' && thing.height < 1)) continue;
    if (b > from && a < from + 1) parts.push([Math.max(0, a - from), Math.min(1, b - from)]);
  }
  parts.sort((a, b) => a[0] - b[0]);
  const gaps: Array<[number, number]> = [];
  let end = 0;
  for (const [a, b] of [...parts, [1, 1] as [number, number]]) { if (a - end > SEAM) gaps.push([end, a]); end = Math.max(end, b); }
  return gaps;
}

/** Edges that go on in one line, in the order they came. */
function stretches(edges: readonly GameMapEdge[]): GameMapEdge[][] {
  const lines: GameMapEdge[][] = [];
  for (const edge of edges) {
    const line = lines.at(-1), last = line?.at(-1), [x, z] = edge.at;
    if (last && last.side === edge.side && last.along === edge.along && (edge.along === 'x' ? last.at[0] + 1 === x && last.at[1] === z : last.at[1] + 1 === z && last.at[0] === x)) line!.push(edge); else lines.push([edge]);
  }
  return lines;
}

/** The middle of the longest gap. */
function longest(open: readonly OpenEdge[]): GameMapCell {
  const line = stretches(open.map(({ edge }) => edge)).reduce((best, next) => next.length > best.length ? next : best), { at: [x, z], along } = line[0]!, half = line.length / 2;
  return along === 'x' ? [x + half, z] : [x, z + half];
}

/** The share of the camera's view that shows neither ground nor a thing. */
function emptyView(map: GameMap, view: MapView, bare: ReadonlySet<string>): number {
  const box = gameMapCameraBox(map);
  if (!box) return 0;
  const { rows, kinds } = map.ground, small = view.tile / map.tile, ground = groundShown(map);
  let empty = 0, all = 0;
  for (let j = 0.5; j < 60; j++) for (let i = 0.5; i < 100; i++) {
    const sx = box.left + box.width * i / 100, sy = box.top + box.height * j / 60, a = sx / (map.tile / 2), b = sy / (map.tile / 4), x = (a + b) / 2, z = (b - a) / 2;
    const px = Math.floor(sx * small + view.origin[0]), py = Math.floor(sy * small + view.origin[1]);
    all++;
    if (px >= 0 && py >= 0 && px < view.width && py < view.height && view.who[py * view.width + px]! >= 0 && view.depth[py * view.width + px]! >= nearness([x, 0, z]) - 0.05) continue;
    const key = ground(Math.floor(x), Math.floor(z)) ? rows[Math.floor(z)]![Math.floor(x)]! : '', kind = kinds[key];
    if (!kind || bare.has(key) || (!kind.walk && !kind.open && (!kind.color || isEmpty(kind)))) empty++;
  }
  return empty / all;
}

/** Whether the ground of a cell is ever seen. The rock deep behind a wall is not. */
export function groundShown({ ground: { kinds, rows } }: Pick<GameMap, 'ground'>): (x: number, z: number) => boolean {
  const wide = rows[0]!.length, deep = rows.length, shown = new Uint8Array(wide * deep), far = new Uint8Array(wide * deep).fill(255), queue: number[] = [];
  rows.forEach((row, z) => [...row].forEach((key, x) => { const kind = kinds[key]!; if (!kind.wall && (kind.walk || kind.color)) { far[z * wide + x] = 0; queue.push(z * wide + x); } }));
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i]!, x = from % wide, z = Math.floor(from / wide);
    if (far[from]! >= BEHIND_WALL) continue;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const next = (z + dz) * wide + x + dx;
      if (x + dx < 0 || z + dz < 0 || x + dx >= wide || z + dz >= deep || far[next] !== 255 || !kinds[rows[z + dz]![x + dx]!]!.wall) continue;
      far[next] = far[from]! + 1;
      queue.push(next);
    }
  }
  rows.forEach((row, z) => [...row].forEach((key, x) => { shown[z * wide + x] = kinds[key]!.wall && far[z * wide + x] === 255 ? 0 : 1; }));
  return (x, z) => x >= 0 && z >= 0 && x < wide && z < deep && shown[z * wide + x] === 1;
}

/** How high its walls are, how much of its floor something stands on, and what ten cells of its far wall hold. */
function measure(map: GameMap, things: readonly GameMapThing[]): Record<'height' | 'full' | 'bare', number> {
  const { kinds, rows } = map.ground, wide = rows[0]!.length, walled = things.filter(({ wall }) => wall === 'far' || wall === 'in'), full = new Set<number>();
  let floor = 0;
  rows.forEach((row, z) => [...row].forEach((key, x) => { const kind = kinds[key]!; if (kind.wall || isEmpty(kind)) return; floor++; if (!kind.walk) full.add(z * wide + x); }));
  for (const { solid, wall, covers } of things) if (solid && !wall) for (const [x0, z0, x1, z1] of covers) {
    for (let z = Math.floor(z0); z < z1; z++) for (let x = Math.floor(x0); x < x1; x++) if (x >= 0 && z >= 0 && x < wide && z < rows.length && x + 0.5 > x0 && x + 0.5 < x1 && z + 0.5 > z0 && z + 0.5 < z1) full.add(z * wide + x);
  }
  const long = gameMapEdges(map, key => Boolean(kinds[key]?.wall)).filter(({ side }) => side === 'far').length, held = things.filter(({ wall }) => wall === 'on' || wall === 'in').length;
  return { height: Math.max(0, ...walled.map(({ height }) => height)), full: floor ? Math.round(full.size / floor * 100) : 0, bare: long ? Math.round(held / long * 100) / 10 : 0 };
}

/** Holds a room against the one that was laid out from the picture. Another size or shape is fine, another kind of place is not. */
export function unlike(than: string, map: GameMap, things: readonly GameMapThing[], model: GameMap, modelThings: readonly GameMapThing[]): GameMapFinding[] {
  const is = measure(map, things), wanted = measure(model, modelThings);
  const tell = (what: 'height' | 'full' | 'bare', off: boolean): GameMapFinding[] => off ? [{ level: 'note', kind: 'unlike', than, what, is: is[what], wanted: wanted[what], at: map.start }] : [];
  return [...tell('height', wanted.height > 0 && Math.abs(is.height - wanted.height) > wanted.height * 0.2), ...tell('full', is.full < wanted.full / 2), ...tell('bare', is.bare < wanted.bare / 2)];
}
