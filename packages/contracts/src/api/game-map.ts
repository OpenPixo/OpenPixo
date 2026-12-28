/**
 * A place of an isometric game in one file: its ground by cell, what stands on it, who is there and
 * where it leads. The game reads it to draw, to sort, to keep bodies out of walls, to find ways and to
 * draw the small map, and `pixo game map` checks it and draws it before anything is painted.
 *
 * Agents used to write all this as code with random positions. Nothing was solid then, the small map was
 * a line and buildings stood in a grid (堕天, 2026-12-28).
 *
 * Units are floor cells, as in the isometric kit: x runs down-right on screen, z down-left, heights up.
 */
import type { IsoPart } from './iso-kit.js';

export type GameMapCell = [x: number, z: number];
/** A rectangle on the floor. */
export type GameMapBox = [x0: number, z0: number, x1: number, z1: number];

export interface GameMapGround {
  name: string;
  walk: boolean;
  /** Its flat colour in the drawing, in the guide the ground is painted over and on the small map. Without one there is nothing here. */
  color?: string;
  /** Laid by hand along the cells, like paving. Everything else gets a natural, wandering edge when it is painted. */
  straight?: boolean;
}

/** What every thing of one kind has in common. Boxes and points are measured from its foot, `at`. */
export interface GameMapKind {
  /** The floor it stands on. A round or curved thing takes several boxes. */
  covers: GameMapBox[];
  height: number;
  /** False for what a body walks through: a bush, a banner overhead. */
  solid?: boolean;
  /** Lies on the ground, so nothing is ever behind it. */
  flat?: boolean;
  /** Solid until the game opens it: a gate, a barrel to break. What lies behind it still counts as reached. */
  door?: boolean;
  /** Mirrored on screen, so its x and z change places. */
  flip?: boolean;
  /** Things of one group are built joined and may cut into each other, like the pieces of a wall. */
  group?: string;
  /** Where the player stands to open, enter, buy or read: a door, a chest, a counter. */
  use?: GameMapCell;
  /** Its shape for the drawing, in the parts of the isometric kit. Without it, a box over `covers`. */
  parts?: IsoPart[];
  [own: string]: unknown;
}

/** One thing at its place. Whatever it says itself goes before its kind, and a game may add its own keys. */
export interface GameMapObject extends Partial<GameMapKind> {
  id: string;
  kind: string;
  at: GameMapCell;
  /** In a piece of a wild area: stands only where this exit leads nowhere. */
  shuts?: string;
}

/** Stands `at` a cell or goes round the cells of `walk`. */
export interface GameMapPerson { id: string; at?: GameMapCell; walk?: GameMapCell[]; solid?: boolean; [own: string]: unknown }
/** Where something appears: enemies, treasure, the hero after a loss. */
export interface GameMapSpawn { id: string; at: GameMapCell; [own: string]: unknown }

export const GAME_MAP_SIDES = ['-x', '+x', '-z', '+z'] as const;
export type GameMapSide = typeof GAME_MAP_SIDES[number];
export interface GameMapExit {
  id: string;
  at: GameMapCell;
  /** The map it leads to. */
  to?: string;
  /** Where somebody who comes in this way stands. */
  arrive?: GameMapCell;
  /** The edge of the map it opens. Pieces of a wild area are joined where such exits meet. */
  side?: GameMapSide;
  /** How many cells wide it opens that edge, around `at`. */
  width?: number;
  [own: string]: unknown;
}

/** Painted ground: an image, and where it lies in screen pixels from the corner of cell 0, 0. */
export interface GameMapPicture { file: string; left: number; top: number; width: number; height: number }

/** What the camera ever shows of a place: around the cell `at`, as wide and high as `size` in pixels. */
export interface GameMapCamera { at: GameMapCell; size: [width: number, height: number] }

export interface GameMap {
  /** Says what this file is, and its version. */
  map: 1;
  name: string;
  /** How wide one cell is on screen, in pixels. The same for the whole game. */
  tile: number;
  ground: { kinds: Record<string, GameMapGround>; rows: string[] };
  pictures?: GameMapPicture[];
  /** The camera stops at this edge, so nothing past it is painted. Without one, all the ground is. */
  camera?: GameMapCamera;
  kinds: Record<string, GameMapKind>;
  objects: GameMapObject[];
  people?: GameMapPerson[];
  /** Where the hero starts. Everything is reached from here. */
  start: GameMapCell;
  spawns?: GameMapSpawn[];
  exits?: GameMapExit[];
  /** Half the width of the widest body that walks here, in cells. */
  body?: number;
  /** In a trip through a wild area: the pieces it was joined from, in order. `enter` is where the way comes in, `start` the piece's own start. */
  joined?: Array<{ map: string; at: GameMapCell; enter?: GameMapCell; start: GameMapCell }>;
  [own: string]: unknown;
}

/** A wild area: pieces laid by hand, joined anew for every trip where their exits meet. */
export interface GameMapArea {
  map: 1;
  name: string;
  /** Names of the maps that lie in between. */
  pieces: string[];
  start: string;
  end: string;
  /** How many pieces lie between the two, from and to. */
  length: [number, number];
  /** How many trips to lay. The game picks one each time. */
  trips?: number;
}

/** One pixel of height is this share of the tile: a true 2:1 camera. */
export const GAME_MAP_RISE = 0.61;
export const GAME_MAP_BODY = 0.28;
export const GAME_MAP_EXIT_WIDTH = 3;
export const GAME_MAP_TRIPS = 12;
/** Where a game keeps its maps, inside the folder its engine loads files from. */
export const GAME_MAP_DIR = 'maps';
export const GAME_MAP_WORK_DIR = 'art/maps';
const MAX_SIDE = 400, MAX_THINGS = 5000, MAX_SHAPES = 100, MAX_STOPS = 500;
/** Boxes of all things together, and the cells they lie on. Far more than any place needs, and few enough to check in a moment. */
const MAX_BOXES = 20_000, MAX_COVERED = 3_000_000;
/** No point of a map is farther out than this. */
const FAR = 10_000;
const NAME = /^[a-z0-9][a-z0-9_-]{0,59}$/iu;
const COLOR = /^#[0-9a-f]{6}$/iu;

export const isGameMapName = (value: string): boolean => NAME.test(value);
export const isGameMapArea = (value: unknown): value is GameMapArea => Boolean(value) && typeof value === 'object' && 'pieces' in (value as object);

/** A thing with everything its kind says, in cells of the map. */
export interface GameMapThing {
  id: string; kind: string; at: GameMapCell; flip: boolean;
  covers: GameMapBox[]; height: number; solid: boolean; flat: boolean; door: boolean;
  use?: GameMapCell; group?: string; shuts?: string; parts?: IsoPart[];
}

export function gameMapThing(map: Pick<GameMap, 'kinds'>, object: GameMapObject): GameMapThing {
  const { covers, height, solid, flat, door, use, parts, group, flip: mirrored } = { ...map.kinds[object.kind]!, ...object } as GameMapKind;
  const [x, z] = object.at, flip = mirrored === true;
  const point = ([px, pz]: GameMapCell): GameMapCell => flip ? [x + pz, z + px] : [x + px, z + pz];
  return {
    id: object.id, kind: object.kind, at: object.at, flip, height, solid: solid !== false && flat !== true, flat: flat === true, door: door === true,
    covers: covers.map(([x0, z0, x1, z1]) => [...point([x0, z0]), ...point([x1, z1])] as unknown as GameMapBox),
    ...(use ? { use: point(use) } : {}), ...(group ? { group } : {}), ...(object.shuts ? { shuts: object.shuts } : {}), ...(parts ? { parts } : {}),
  };
}

/** The same in screen pixels from the corner of cell 0, 0, like a picture. */
export function gameMapCameraBox({ camera, tile }: Pick<GameMap, 'camera' | 'tile'>): Omit<GameMapPicture, 'file'> | null {
  if (!camera) return null;
  const { at: [x, z], size: [width, height] } = camera;
  return { left: Math.round((x - z) * tile / 2 - width / 2), top: Math.round((x + z) * tile / 4 - height / 2), width, height };
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) <= FAR;
const isCell = (value: unknown): value is GameMapCell => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isBox = (value: unknown): value is GameMapBox => Array.isArray(value) && value.length === 4 && value.every(isNumber) && value[2]! > value[0]! && value[3]! > value[1]!;

/** Everything that is wrong with the file, in words an agent can act on. Empty: it is a map. */
export function gameMapFaults(value: unknown): string[] {
  const faults: string[] = [], say = (text: string) => { faults.push(text); };
  if (!isObject(value)) return ['A map is a JSON object'];
  const map = value as Partial<GameMap>;
  if (map.map !== 1) say('"map" must be 1');
  if (typeof map.name !== 'string' || !map.name.trim()) say('"name" must be what the player calls this place');
  if (!isNumber(map.tile) || map.tile < 16 || map.tile > 1024) say('"tile" must be the width of a cell on screen, 16 to 1024 pixels');
  if (map.body !== undefined && !(isNumber(map.body) && map.body > 0 && map.body <= 2)) say('"body" must be half the width of the widest body, in cells');

  const grounds = isObject(map.ground) && isObject(map.ground.kinds) ? map.ground.kinds : {};
  const rows = isObject(map.ground) && Array.isArray(map.ground.rows) ? map.ground.rows : [];
  if (!Object.keys(grounds).length) say('"ground.kinds" must name each kind of ground by one character');
  for (const [key, kind] of Object.entries(grounds)) {
    if ([...key].length !== 1 || key.length !== 1) say(`ground.kinds "${key}": the key is one plain character`);
    if (!isObject(kind) || typeof kind.walk !== 'boolean' || typeof kind.name !== 'string') say(`ground.kinds "${key}" needs a "name" and "walk"`);
    else if (kind.color !== undefined && !COLOR.test(kind.color)) say(`ground.kinds "${key}": "color" must look like #3b4658`);
  }
  if (!rows.length || rows.some(row => typeof row !== 'string' || !row)) say('"ground.rows" must hold one text for each z, one character for each x');
  else {
    if (rows.some(row => row.length !== rows[0]!.length)) say(`Every row of the ground needs the same length: ${rows.map((row, z) => row.length === rows[0]!.length ? '' : `row ${z} has ${row.length}, not ${rows[0]!.length}`).filter(Boolean).slice(0, 4).join(', ')}`);
    if (rows.length > MAX_SIDE || rows[0]!.length > MAX_SIDE) say(`A map is at most ${MAX_SIDE} cells long and wide. Divide a bigger one at its exits`);
    const unknown = [...new Set(rows.join(''))].filter(key => !(key in grounds));
    if (unknown.length) say(`The ground uses ${unknown.map(key => `"${key}"`).join(', ')}, which ground.kinds does not name`);
  }

  const shape = (what: string, kind: Partial<GameMapKind>, whole: boolean) => {
    if (whole || kind.covers !== undefined) if (!Array.isArray(kind.covers) || !kind.covers.length || !kind.covers.every(isBox)) say(`${what}: "covers" must hold boxes [x0, z0, x1, z1], the smaller number first`);
    if (whole || kind.height !== undefined) if (!isNumber(kind.height) || kind.height < 0 || kind.height > 100) say(`${what}: "height" must be a number of cells`);
    if (kind.use !== undefined && !isCell(kind.use)) say(`${what}: "use" must be [x, z] from its foot`);
    if (kind.parts !== undefined && !(Array.isArray(kind.parts) && kind.parts.every(isObject))) say(`${what}: "parts" must be a list of shapes`);
    for (const list of ['covers', 'parts'] as const) if (Array.isArray(kind[list]) && kind[list].length > MAX_SHAPES) say(`${what}: "${list}" can hold ${MAX_SHAPES} at most`);
    for (const key of ['solid', 'flat', 'door', 'flip'] as const) if (kind[key] !== undefined && typeof kind[key] !== 'boolean') say(`${what}: "${key}" must be true or false`);
    if (kind.group !== undefined && typeof kind.group !== 'string') say(`${what}: "group" must be a name`);
  };
  const kinds = isObject(map.kinds) ? map.kinds : {};
  if (!isObject(map.kinds)) say('"kinds" must describe each kind of thing once');
  for (const [key, kind] of Object.entries(kinds)) {
    if (!isObject(kind)) { say(`kinds.${key} must be an object`); continue; }
    shape(`kinds.${key}`, kind, true);
    if ('shuts' in kind) say(`kinds.${key}: "shuts" belongs to one object, not to its kind`);
  }

  const list = <T extends { id: string }>(name: 'objects' | 'people' | 'spawns' | 'exits', needed = false): T[] => {
    const items: unknown = map[name];
    if (items === undefined && !needed) return [];
    if (!Array.isArray(items) || items.length > MAX_THINGS) { say(`"${name}" must be a list`); return []; }
    const seen = new Set<string>();
    return items.filter((item, i): item is T => {
      if (!isObject(item) || typeof item.id !== 'string' || !item.id) { say(`${name}[${i}] needs an "id"`); return false; }
      if (seen.has(item.id)) say(`Two ${name} are called ${item.id}`);
      seen.add(item.id);
      return true;
    });
  };
  const exits = list<GameMapExit>('exits');
  for (const object of list<GameMapObject>('objects', true)) {
    if (!isCell(object.at)) say(`${object.id}: "at" must be [x, z], where its foot stands`);
    if (typeof object.kind !== 'string' || !Object.hasOwn(kinds, object.kind)) say(`${object.id}: "kinds" does not describe ${JSON.stringify(object.kind)}`);
    if (object.shuts !== undefined && !exits.some(exit => exit.id === object.shuts && exit.side)) say(`${object.id}: "shuts" must name an exit that has a "side"`);
    shape(object.id, object, false);
  }
  for (const person of list<GameMapPerson>('people')) {
    if (person.at === undefined && person.walk === undefined) say(`${person.id} needs "at": [x, z], or "walk" with two or more cells`);
    if (person.at !== undefined && !isCell(person.at)) say(`${person.id}: "at" must be [x, z]`);
    if (person.walk !== undefined && !(Array.isArray(person.walk) && person.walk.length > 1 && person.walk.length <= MAX_STOPS && person.walk.every(isCell))) say(`${person.id}: "walk" must hold two or more cells [x, z]`);
  }
  for (const spawn of list<GameMapSpawn>('spawns')) if (!isCell(spawn.at)) say(`${spawn.id}: "at" must be [x, z]`);
  for (const exit of exits) {
    if (!isCell(exit.at)) say(`${exit.id}: "at" must be [x, z]`);
    if (exit.arrive !== undefined && !isCell(exit.arrive)) say(`${exit.id}: "arrive" must be [x, z]`);
    if (exit.side !== undefined && !GAME_MAP_SIDES.includes(exit.side)) say(`${exit.id}: "side" can be ${GAME_MAP_SIDES.join(', ')}`);
    if (exit.width !== undefined && !(Number.isInteger(exit.width) && exit.width > 0 && exit.width <= MAX_SIDE)) say(`${exit.id}: "width" must be a whole number of cells`);
  }
  if (map.camera !== undefined) {
    const { at, size } = isObject(map.camera) ? map.camera : {};
    if (!isCell(at) || !Array.isArray(size) || size.length !== 2 || !size.every(side => Number.isInteger(side) && side >= 100 && side <= 40_000)) say('"camera" must be { "at": [x, z], "size": [width, height] }: the cell in the middle of what the camera ever shows, and how many pixels that is, at least one screen');
    else if (exits.some(exit => exit.side)) say('"camera" is for a place that stands alone. The pieces of a wild area are joined, so the camera goes on into the next one');
  }
  if (!isCell(map.start)) say('"start" must be the cell [x, z] where the hero begins');
  if (map.pictures !== undefined && !(Array.isArray(map.pictures) && map.pictures.every(one => isObject(one) && typeof one.file === 'string' && [one.left, one.top, one.width, one.height].every(isNumber)))) say('"pictures" must hold { file, left, top, width, height }');
  if (!faults.length && !fits(value as unknown as GameMap)) say('The things of this map cover far more floor than a place has. Give in "covers" only what touches the ground, in few boxes');
  return faults;
}

/** A slip of the pen, like a box of a thousand cells, must not keep the app busy for minutes. */
function fits(map: GameMap): boolean {
  const wide = map.ground.rows[0]!.length, deep = map.ground.rows.length;
  let boxes = 0, covered = 0;
  for (const object of map.objects) for (const [x0, z0, x1, z1] of object.covers ?? map.kinds[object.kind]!.covers) {
    boxes++;
    covered += Math.min(x1 - x0 + 5, wide) * Math.min(z1 - z0 + 5, deep);
  }
  return boxes <= MAX_BOXES && covered <= MAX_COVERED;
}

export function gameMapAreaFaults(value: GameMapArea): string[] {
  const faults: string[] = [];
  if (value.map !== 1) faults.push('"map" must be 1');
  if (typeof value.name !== 'string' || !value.name.trim()) faults.push('"name" must be what the player calls this area');
  if (!Array.isArray(value.pieces) || !value.pieces.length || !value.pieces.every(one => typeof one === 'string' && isGameMapName(one))) faults.push('"pieces" must name the maps this area is joined from');
  for (const end of ['start', 'end'] as const) if (typeof value[end] !== 'string' || !isGameMapName(value[end])) faults.push(`"${end}" must name the map a trip ${end === 'start' ? 'starts' : 'ends'} in`);
  const [from, to] = Array.isArray(value.length) ? value.length : [];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from! < 0 || to! < from! || to! > 40) faults.push('"length" must say how many pieces lie between, from and to: [3, 5]');
  if (value.trips !== undefined && !(Number.isInteger(value.trips) && value.trips > 0 && value.trips <= 100)) faults.push('"trips" must be 1 to 100');
  return faults;
}

export type GameMapWhat = 'exit' | 'person' | 'spawn' | 'use' | 'piece';
/** What is wrong with a place, or worth knowing. The app says it in the user's language. */
export type GameMapFinding = { level: 'problem' | 'note'; at: GameMapCell } & (
  /** No way leads there from the start. */
  | { kind: 'unreachable'; what: GameMapWhat; id: string }
  /** It lies inside something solid, or where nobody can walk. */
  | { kind: 'blocked'; what: GameMapWhat | 'start'; id: string; by?: string }
  | { kind: 'overlap'; ids: [string, string] }
  /** Open ground that nobody can walk to. */
  | { kind: 'closed-off'; cells: number }
  /** The player cannot see it, because a tall thing stands before it, or because the camera never gets there. */
  | { kind: 'hidden'; what: GameMapWhat | 'start'; id: string; by?: string }
  | { kind: 'hidden-ground'; cells: number; by: string }
  /** The only way there is narrower than a cell. */
  | { kind: 'narrow'; ids: string[] }
  /** The ground of a piece runs off the map where there is no exit, or an exit is not open. */
  | { kind: 'open-edge'; side: GameMapSide }
  | { kind: 'closed-exit'; id: string }
  /** A wild area whose pieces make fewer different trips than it asks for. */
  | { kind: 'few-trips'; found: number; wanted: number }
);

export interface GameMapReport {
  /** Its file name without `.json`. */
  id: string;
  /** Relative to the project. */
  file: string;
  name: string;
  /** No problem was found. Notes do not count. */
  ok: boolean;
  /** Why the file is no map. Then nothing else was checked. */
  faults: string[];
  findings: GameMapFinding[];
  size?: GameMapCell;
  /** Cells somebody can walk on, and the longest way there is from the start. */
  walkable?: number;
  longest?: number;
  exits?: Array<{ id: string; to?: string }>;
  /** An area: how many trips are laid. */
  trips?: number;
  /** Another one as soon as the drawing may look different. Only the app's list has it. */
  version?: string;
}

/** GET /api/projects/:id/game/maps */
export interface GameMapsResponse { maps: GameMapReport[] }
/** GET /api/projects/:id/game/maps/reader: the code that reads maps in this game's engine, and where it goes. Null: there is none for it. */
export interface GameMapReaderResponse { reader: { file: string; text: string } | null }

/** What `pixo game map <name> --json` prints. */
export interface GameMapResult extends GameMapReport {
  /** The drawing of the place, or of the first trips, relative to the project. */
  drawing?: string[];
  /** The code that reads maps in this engine, and whether it was changed by hand. */
  reader?: { file: string; state: 'installed' | 'current' | 'changed' };
  /** `--ground`: what to paint next, or the finished ground. */
  ground?: GameMapGroundWork;
}

export interface GameMapGroundWork {
  status: 'paint' | 'ready';
  /** The guide to paint over, where the painting goes, and its size. */
  guide?: string;
  painting?: string;
  size?: [number, number];
  /** What each flat colour in the guide is. */
  colors?: Array<{ color: string; name: string }>;
  /** How many sections there are, and how many are painted. */
  sections: { done: number; total: number };
  /** How to need fewer paintings. */
  hint?: string;
  /** Written into the map once every section is painted. */
  pictures?: GameMapPicture[];
}

const WHAT = { exit: 'the exit', person: 'the person', spawn: 'the spawn point', use: 'the place to use', piece: 'the piece', start: 'the start' } as const;
const spot = ([x, z]: GameMapCell) => `${Math.round(x * 10) / 10}, ${Math.round(z * 10) / 10}`;
export function gameMapFindingText(found: GameMapFinding): string {
  const where = `(${spot(found.at)})`;
  switch (found.kind) {
    case 'unreachable': return `Nobody can get to ${WHAT[found.what]} ${found.id} ${where}`;
    case 'blocked': return `${found.what === 'start' ? 'The start' : `${WHAT[found.what][0]!.toUpperCase()}${WHAT[found.what].slice(1)} ${found.id}`} ${where} ${found.by ? `is blocked by ${found.by}` : 'lies where nobody can walk'}`;
    case 'overlap': return `${found.ids[0]} and ${found.ids[1]} stand in each other ${where}. Move one, or give both the same "group" if they are built as one`;
    case 'closed-off': return `${found.cells} cells of open ground ${where} cannot be reached. Open a way, or make it ground nobody walks on`;
    case 'hidden': return `The player cannot see ${WHAT[found.what]}${found.what === 'start' ? '' : ` ${found.id}`} ${where}: ${found.by ? `${found.by} stands before it` : 'it lies outside the "camera" of this map'}`;
    case 'hidden-ground': return `${found.by} hides ${found.cells} cells the player can walk on ${where}`;
    case 'narrow': return `The only way to ${found.ids.join(', ')} is narrower than a cell ${where}`;
    case 'open-edge': return `The ground runs off the ${found.side} edge ${where} and there is no exit`;
    case 'closed-exit': return `The exit ${found.id} ${where} is not open over its whole width at the edge of the map`;
    case 'few-trips': return `These pieces make ${found.found} different trips, not ${found.wanted}. Add a piece or a side exit, or set "trips" to ${found.found}, so that the game never picks a trip that is not there`;
  }
}
