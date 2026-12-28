import { GAME_MAP_EXIT_WIDTH, GAME_MAP_TRIPS, type GameMap, type GameMapArea, type GameMapBox, type GameMapCell, type GameMapExit, type GameMapSide } from '@openpixo/contracts';

const MEETS: Record<GameMapSide, GameMapSide> = { '-x': '+x', '+x': '-x', '-z': '+z', '+z': '-z' };
/** So many begun trips in a row without a new one: there are no more. And never more than this in all, which is about a second. */
const DRY = 6000, MOST_BEGUN = 40_000;

interface Laid { name: string; map: GameMap; at: GameMapCell; box: GameMapBox; used: Set<string>; into?: Side }
type Side = GameMapExit & { side: GameMapSide };
const sides = (map: GameMap): Side[] => (map.exits ?? []).filter((exit): exit is Side => Boolean(exit.side));

/** The same trip for the same number, on every machine. */
function dice(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

/** Lays the trips of a wild area: from its start to its end, over pieces whose exits meet. Two trips never go the same way. */
export function layTrips(area: GameMapArea, pieces: ReadonlyMap<string, GameMap>): GameMap[] {
  for (const name of [area.start, area.end, ...area.pieces]) {
    const piece = pieces.get(name);
    if (!piece) throw new Error(`There is no map called ${name}`);
    if (!sides(piece).length) throw new Error(`${name} has no exit with a "side", so nothing can be joined to it`);
  }
  oneMeaning(area, pieces);
  const wanted = area.trips ?? GAME_MAP_TRIPS, trips: GameMap[] = [], known = new Set<string>();
  for (let seed = 1, dry = 0; seed <= MOST_BEGUN && dry < DRY && trips.length < wanted; seed++) {
    const laid = layOne(area, pieces, dice(seed * 7919));
    dry++;
    const way = laid?.map(piece => `${piece.name}@${piece.at.join()}`).join(' ');
    if (!laid || known.has(way!)) continue;
    known.add(way!);
    dry = 0;
    for (const { name, map, used } of laid) for (const exit of sides(map)) if (!used.has(exit.id) && !map.objects.some(object => object.shuts === exit.id)) {
      throw new Error(`${name}: a trip can leave its exit ${exit.id} unused, which is a road into nothing. Put something across it with "shuts": "${exit.id}"`);
    }
    trips.push(joinPieces(area.name, laid));
  }
  if (!trips.length) throw new Error('These pieces cannot be joined from start to end. An exit meets one on the opposite side ("+x" meets "-x", "+z" meets "-z") of the same "width", and pieces must not lie on each other');
  return trips;
}

function layOne(area: GameMapArea, pieces: ReadonlyMap<string, GameMap>, roll: () => number): Laid[] | null {
  const lay = (name: string, at: GameMapCell): Laid => {
    const map = pieces.get(name)!;
    return { name, map, at, box: [at[0], at[1], at[0] + map.ground.rows[0]!.length, at[1] + map.ground.rows.length], used: new Set() };
  };
  const shuffled = <T>(list: readonly T[]): T[] => list.map(item => ({ item, by: roll() })).sort((a, b) => a.by - b.by).map(({ item }) => item);
  const between = area.length[0] + Math.floor(roll() * (area.length[1] - area.length[0] + 1)), laid = [lay(area.start, [0, 0])];
  while (laid.length < between + 2) {
    const last = laid[laid.length - 1]!, ending = laid.length === between + 1;
    // A piece comes back only when every other one was there as often.
    const count = (name: string) => laid.filter(piece => piece.name === name).length;
    const names = ending ? [area.end] : shuffled(area.pieces).sort((a, b) => count(a) + Number(a === last.name) - count(b) - Number(b === last.name));
    const next = names.flatMap(name => shuffled(sides(last.map)).flatMap(out => last.used.has(out.id) ? [] : shuffled(sides(pieces.get(name)!)).flatMap(into => {
      const piece = meet(last, out, into, at => lay(name, at));
      return piece && !laid.some(other => crosses(other.box, piece.box)) ? [{ piece, out, into }] : [];
    })))[0];
    if (!next) return null;
    last.used.add(next.out.id);
    next.piece.used.add(next.into.id);
    laid.push({ ...next.piece, into: next.into });
  }
  return laid;
}

function meet(last: Laid, out: Side, into: Side, lay: (at: GameMapCell) => Laid): Laid | null {
  if (into.side !== MEETS[out.side] || (into.width ?? GAME_MAP_EXIT_WIDTH) !== (out.width ?? GAME_MAP_EXIT_WIDTH)) return null;
  const [x0, z0, x1, z1] = last.box, first = lay([0, 0]).box, wide = (exit: Side, along: number) => Math.round(along - (exit.width ?? GAME_MAP_EXIT_WIDTH) / 2);
  if (out.side.endsWith('x')) return lay([out.side === '+x' ? x1 : x0 - first[2], z0 + wide(out, out.at[1]) - wide(into, into.at[1])]);
  return lay([x0 + wide(out, out.at[0]) - wide(into, into.at[0]), out.side === '+z' ? z1 : z0 - first[3]]);
}
const crosses = (a: GameMapBox, b: GameMapBox) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** The same text for the same content, whatever the order of its keys. */
const sorted = (value: unknown): string => JSON.stringify(value, (_key, inner: unknown) => inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a < b ? -1 : 1)) : inner);

/** Pieces of one area share their words: a kind of thing or ground means the same in each of them. */
function oneMeaning(area: GameMapArea, pieces: ReadonlyMap<string, GameMap>): void {
  const known = new Map<string, { text: string; from: string }>();
  const names = [...new Set([area.start, ...area.pieces, area.end])], tile = pieces.get(area.start)!.tile;
  for (const name of names) {
    const map = pieces.get(name)!;
    if (map.tile !== tile) throw new Error(`${name} has a "tile" of ${map.tile}, ${area.start} of ${tile}. One area needs one size`);
    for (const [what, entries] of [['ground', map.ground.kinds], ['kind', map.kinds]] as const) for (const [key, value] of Object.entries(entries)) {
      const text = sorted(value), before = known.get(`${what} ${key}`);
      if (before && before.text !== text) throw new Error(`The ${what} "${key}" is one thing in ${before.from} and another in ${name}. Pieces of one area share the same ones`);
      known.set(`${what} ${key}`, { text, from: name });
    }
  }
}

function joinPieces(name: string, laid: Laid[]): GameMap {
  const left = Math.min(...laid.map(piece => piece.box[0])), top = Math.min(...laid.map(piece => piece.box[1]));
  const width = Math.max(...laid.map(piece => piece.box[2])) - left, depth = Math.max(...laid.map(piece => piece.box[3])) - top;
  const { tile } = laid[0]!.map, grounds = Object.assign({}, ...laid.map(piece => piece.map.ground.kinds)) as GameMap['ground']['kinds'];
  const nothing = [...' _~^`|'].find(key => !(key in grounds)) ?? '\u00b7', rows = Array.from({ length: depth }, () => Array<string>(width).fill(nothing));
  const trip: GameMap = { map: 1, name, tile, start: [0, 0],
    ground: { kinds: { ...grounds, [nothing]: { name: 'nothing', walk: false } }, rows: [] }, pictures: [], kinds: Object.assign({}, ...laid.map(piece => piece.map.kinds)),
    objects: [], people: [], spawns: [], exits: [], joined: [] };
  const body = Math.max(...laid.map(piece => piece.map.body ?? 0));
  if (body) trip.body = body;
  laid.forEach(({ name: from, map, at, used, into }, number) => {
    const dx = at[0] - left, dz = at[1] - top, id = (one: string) => `${number + 1}-${one}`;
    const move = ([x, z]: GameMapCell): GameMapCell => [round(x + dx), round(z + dz)];
    map.ground.rows.forEach((row, z) => [...row].forEach((key, x) => { rows[z + dz]![x + dx] = key; }));
    for (const { shuts, ...object } of map.objects) if (!shuts || !used.has(shuts)) trip.objects.push({ ...object, id: id(object.id), at: move(object.at), ...(object.group ? { group: id(object.group) } : {}) });
    for (const person of map.people ?? []) trip.people!.push({ ...person, id: id(person.id), ...(person.at ? { at: move(person.at) } : {}), ...(person.walk ? { walk: person.walk.map(move) } : {}) });
    for (const spawn of map.spawns ?? []) trip.spawns!.push({ ...spawn, id: id(spawn.id), at: move(spawn.at) });
    // Exits inside the area are gone: they either meet a piece or are shut. A cave keeps its name, unless its piece comes twice.
    for (const exit of map.exits ?? []) if (!exit.side) trip.exits!.push({ ...exit, id: trip.exits!.some(({ id: other }) => other === exit.id) ? id(exit.id) : exit.id, at: move(exit.at), ...(exit.arrive ? { arrive: move(exit.arrive) } : {}) });
    for (const picture of map.pictures ?? []) trip.pictures!.push({ ...picture, left: Math.round(picture.left + (dx - dz) * tile / 2), top: Math.round(picture.top + (dx + dz) * tile / 4) });
    trip.joined!.push({ map: from, at: [dx, dz], ...(into ? { enter: move(into.at) } : {}), start: move(map.start) });
    if (number === 0) trip.start = move(map.start);
  });
  trip.ground.rows = rows.map(row => row.join(''));
  return trip;
}
const round = (value: number) => Math.round(value * 1000) / 1000;
