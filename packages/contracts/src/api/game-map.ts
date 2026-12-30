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
import { gameSideFindingText, isGameSideFinding, type GameSideFinding, type GameSidePictures } from './game-side-map.js';
import { gameMapOverFaults, gameMapWayFaults, isGameMapPainted, type GameMapOver, type GameMapOverReport, type GameMapWay } from './game-map-over.js';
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
  /** What stands behind the floor of a room: its walls grow along every cell of floor that meets this ground. */
  wall?: GameMapWall;
  /** Meant to lie open: an abyss, the night sky, a plain. The floor may end here with nothing to stop the eye. */
  open?: boolean;
  /** How high it lies, in cells: a platform, or with a minus a sunken pool. Read over a painting. */
  up?: number;
}

/**
 * The walls of a room, by the kinds they are built from. Each piece is one cell long and is given for the side whose wall
 * runs along x. The other side is its mirror image. Their foot is the corner of the cell the piece begins at.
 */
export interface GameMapWall {
  /** Along the far sides, tall. Several kinds take turns. They stand behind the floor: `covers` is [[0, -0.5, 1, 0]]. */
  far: string | string[];
  /** Along the sides towards the player, low: the top of a wall, rock, a kerb. `covers` is [[0, 0, 1, 0.3]]. */
  near?: string | string[];
  /** Where the far wall turns or ends, and beside its doorways. `covers` is [[-0.5, -0.5, 0, 0]]. */
  corner?: string;
  /** Where the edge towards the player turns or ends, like `corner` for the tall wall. `covers` is [[0, 0, 0.3, 0.3]]. */
  nearCorner?: string;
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
  /** Belongs to the wall of a room, with its foot on the line where wall and floor meet. `in`: stands in place of the wall, like a window or a gate. `on`: hangs on it, like a candle or a banner. */
  wall?: 'in' | 'on';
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
  /** The map laid out from the picture of this place. This one is held against it: how high its walls are and how full it is. */
  like?: string;
  /** In a trip through a wild area: the pieces it was joined from, in order. `enter` is where the way comes in, `start` the piece's own start. */
  joined?: Array<{ map: string; at: GameMapCell; enter?: GameMapCell; start: GameMapCell }>;
  /** The finished painting this place is read from. Cells then lie where `over` says, and nothing is painted for it. */
  over?: GameMapOver;
  /** Roads and rounds that somebody follows, in cells. */
  ways?: GameMapWay[];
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
/** Cells of floor that may meet a wall. A room of a hundred by a hundred cells has four hundred. */
const MAX_WALLS = 12_000;
/** An exit this near to the edge of the floor leads out through it, and the wall opens there. */
const EXIT_REACH = 1;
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
  /** A piece the room built for itself (`far`, `near`, `corner`), or a thing that belongs `in` or `on` its wall. */
  wall?: 'far' | 'near' | 'corner' | 'in' | 'on';
}

export function gameMapThing(map: Pick<GameMap, 'kinds'>, object: GameMapObject): GameMapThing {
  const { covers, height, solid, flat, door, use, parts, group, wall, flip: mirrored } = { ...map.kinds[object.kind]!, ...object } as GameMapKind;
  const [x, z] = object.at, flip = mirrored === true;
  const point = ([px, pz]: GameMapCell): GameMapCell => flip ? [x + pz, z + px] : [x + px, z + pz];
  return {
    id: object.id, kind: object.kind, at: object.at, flip, height, solid: wall === 'on' ? solid === true : solid !== false && flat !== true, flat: flat === true, door: door === true,
    covers: covers.map(([x0, z0, x1, z1]) => [...point([x0, z0]), ...point([x1, z1])] as unknown as GameMapBox),
    ...(use ? { use: point(use) } : {}), ...(group ? { group } : {}), ...(object.shuts ? { shuts: object.shuts } : {}), ...(parts ? { parts } : {}), ...(wall ? { wall } : {}),
  };
}

/** One cell long, where the floor meets something else. It begins at `at` and runs `along` x or z. */
export interface GameMapEdge { at: GameMapCell; along: 'x' | 'z'; side: 'far' | 'near'; /** The ground on the other side. Empty where the map ends. */ behind: string }

/** The edges between ground of a room and what `outside` accepts: the far ones first, each side from the far corner on. */
export function gameMapEdges({ ground: { kinds, rows } }: Pick<GameMap, 'ground'>, outside: (key: string) => boolean): GameMapEdge[] {
  const wide = rows[0]!.length, deep = rows.length, out = new Map([...Object.keys(kinds), ''].map(key => [key, outside(key)])), key = (x: number, z: number) => rows[z]?.[x] ?? '';
  const inside = (x: number, z: number) => { const kind = kinds[key(x, z)]; return kind !== undefined && !kind.wall && !out.get(key(x, z)) && Boolean(kind.walk || kind.color || kind.open); };
  const found: GameMapEdge[] = [];
  for (const side of ['far', 'near'] as const) {
    const past = side === 'far' ? -1 : 1, line = side === 'far' ? 0 : 1;
    const look = (x: number, z: number, along: 'x' | 'z') => {
      const behind = along === 'x' ? key(x, z + past) : key(x + past, z);
      if (inside(x, z) && out.get(behind)) found.push({ at: along === 'x' ? [x, z + line] : [x + line, z], along, side, behind });
    };
    for (let z = 0; z < deep; z++) for (let x = 0; x < wide; x++) look(x, z, 'x');
    for (let x = 0; x < wide; x++) for (let z = 0; z < deep; z++) look(x, z, 'z');
  }
  return found;
}
export const gameMapEdgeKey = ({ at: [x, z], along, side }: Pick<GameMapEdge, 'at' | 'along' | 'side'>): string => `${side} ${along} ${x},${z}`;

/** The edges an exit leads out through: the nearest one within a cell that somebody walks straight at, and as many beside it as the exit is wide. */
export function gameMapOpenings({ ground: { kinds, rows }, exits = [] }: Pick<GameMap, 'ground' | 'exits'>, edges: readonly GameMapEdge[]): Set<string> {
  const known = new Set(edges.map(gameMapEdgeKey)), opened = new Set<string>();
  const floor = (x: number, z: number) => kinds[rows[z]?.[x] ?? '']?.walk === true;
  // An exit with a "side" opens the edge of the map, where there is no wall.
  for (const { at: [x, z], side: joined, width = GAME_MAP_EXIT_WIDTH } of exits) if (!joined) {
    let best: GameMapEdge | undefined, least = Infinity;
    for (const edge of edges) {
      const [ex, ez] = edge.at, alongX = edge.along === 'x', far = Math.abs(alongX ? z - ez : x - ex), beside = alongX ? x - ex : z - ez;
      if (far > EXIT_REACH || beside < 0 || beside >= 1) continue;
      // At the end of a passage its two sides are as near as its end. The end is where one walks straight on.
      const back = edge.side === 'far' ? 1 : -2, straight = alongX ? floor(ex, ez + back) : floor(ex + back, ez), score = far + (straight ? 0 : 10);
      if (score < least - 1e-9) { best = edge; least = score; }
    }
    if (!best) continue;
    const { along, side } = best, first = Math.round((along === 'x' ? x : z) - width / 2);
    for (let i = first; i < first + width; i++) {
      const key = gameMapEdgeKey({ along, side, at: along === 'x' ? [i, best.at[1]] : [best.at[0], i] });
      if (known.has(key)) opened.add(key);
    }
  }
  return opened;
}

/** How much of an edge a thing in the wall takes up, from where it begins: [from, to], or null. */
export function gameMapInWall({ wall, flip, at, covers }: GameMapThing, { at: [x, z], along }: GameMapEdge): [number, number] | null {
  if (wall !== 'in' || flip !== (along === 'z') || Math.abs(flip ? at[0] - x : at[1] - z) > 0.25) return null;
  const from = Math.max(0, Math.min(...covers.map(box => flip ? box[1] - z : box[0] - x))), to = Math.min(1, Math.max(...covers.map(box => flip ? box[3] - z : box[2] - x)));
  return to > from ? [from, to] : null;
}

type Rooms = Pick<GameMap, 'kinds' | 'objects' | 'ground' | 'exits'>;
/** Everything that stands on a map: the things in its file, and the walls its rooms build from the shape of their floor. */
export const gameMapThings = (map: Rooms): GameMapThing[] => buildRooms(map).things;
/** Where a wall turns or ends and its ground names nothing that closes it there. */
export const gameMapBareEnds = (map: Rooms): Record<'corner' | 'nearCorner', GameMapCell[]> => buildRooms(map).bare;

function buildRooms(map: Rooms): { things: GameMapThing[]; bare: Record<'corner' | 'nearCorner', GameMapCell[]> } {
  const things = map.objects.map(object => gameMapThing(map, object)), { kinds, rows } = map.ground, bare = { corner: [] as GameMapCell[], nearCorner: [] as GameMapCell[] };
  if (!Object.values(kinds).some(kind => kind.wall)) return { things, bare };
  const edges = gameMapEdges(map, key => Boolean(kinds[key]?.wall)), opened = gameMapOpenings(map, edges), built = things.filter(thing => thing.wall === 'in' && !thing.shuts);
  const build = (name: string, wall: 'far' | 'near' | 'corner', kind: string, at: GameMapCell, flip: boolean) => { things.push({ ...gameMapThing(map, { id: `${name}:${at.join()}${flip ? ':z' : ''}`, kind, at, flip }), wall }); };
  // What closes each edge: a piece of wall, something built into it, or nothing, because an exit leads out or no piece is named.
  const closed = new Map<string, 'wall' | 'in' | 'open' | 'none'>(), steps = new Map<string, number>();
  const beside = ({ at: [x, z], along, side }: GameMapEdge, by: number) => gameMapEdgeKey({ along, side, at: along === 'x' ? [x + by, z] : [x, z + by] });
  for (const edge of edges) {
    const wall = kinds[edge.behind]!.wall!, of = edge.side === 'far' ? wall.far : wall.near, key = gameMapEdgeKey(edge), step = (steps.get(beside(edge, -1)) ?? -1) + 1;
    steps.set(key, step);
    const state = built.some(thing => { const part = gameMapInWall(thing, edge); return part && part[1] - part[0] >= 0.5; }) ? 'in' : opened.has(key) ? 'open' : of?.length ? 'wall' : 'none';
    closed.set(key, state);
    if (state !== 'wall') continue;
    const list = Array.isArray(of) ? of : [of!];
    build(edge.side === 'far' ? 'wall' : 'edge', edge.side, list[step % list.length]!, edge.at, edge.along === 'z');
  }
  const posts = new Set<string>();
  for (const edge of edges) {
    const { corner, nearCorner } = kinds[edge.behind]!.wall!, { at: [x, z], along, side } = edge, state = closed.get(gameMapEdgeKey(edge)), before = closed.get(beside(edge, -1)), after = closed.get(beside(edge, 1));
    const close = (name: string, part: 'corner' | 'nearCorner', kind: string | undefined, at: GameMapCell) => {
      const spot = `${name} ${at.join()}`;
      if (posts.has(spot)) return;
      posts.add(spot);
      if (kind) build(name, part === 'corner' ? 'corner' : 'near', kind, at, false); else bare[part].push(at);
    };
    if (side === 'near') {
      if (state !== 'wall') continue;
      const alongX = along === 'x', spot = (by: number): GameMapCell => alongX ? [x + by, z] : [x, z + by], joins = (next: string | undefined) => next === 'wall' || next === 'in';
      const across = (by: number, back: number, which: 'far' | 'near') => closed.get(gameMapEdgeKey({ at: alongX ? [x + by, z + back] : [x + back, z + by], along: alongX ? 'z' : 'x', side: which }));
      // Two low walls that meet share one piece, in the corner of the rock or past the corner of the floor. One that runs into a tall wall needs none.
      const first = across(0, 0, 'near'), last = across(1, -1, 'near');
      if (before === 'open' || !(joins(before) || first === 'in' || joins(across(0, -1, 'far')))) close(before !== 'open' && first === 'wall' ? 'turn' : 'stop', 'nearCorner', nearCorner, spot(0));
      if (after !== 'open' && (joins(after) || last === 'in' || joins(across(1, 0, 'far')))) continue;
      const [px, pz] = spot(1);
      if (after === 'open' || last !== 'wall') {
        // An end keeps to its own wall, so that the way out stays as wide as it is.
        close('end', 'nearCorner', nearCorner, spot(Math.round((1 - Math.max(0, ...(nearCorner ? map.kinds[nearCorner]!.covers : []).map(box => box[alongX ? 2 : 3]))) * 100) / 100));
      } else if (kinds[rows[pz]?.[px] ?? '']?.wall) close('turn', 'nearCorner', nearCorner, [px, pz]);
      continue;
    }
    if (state === 'open') continue;
    const post = (px: number, pz: number) => close('post', 'corner', corner, [px, pz]);
    // Two far walls that begin at one point leave the corner behind them open.
    if (before === undefined && closed.has(gameMapEdgeKey({ at: [x, z], along: along === 'x' ? 'z' : 'x', side })) && kinds[rows[z - 1]?.[x - 1] ?? '']?.wall) post(x, z);
    else if (state === 'wall' && (before === undefined || before === 'open')) post(along === 'x' ? x + 0.5 : x, along === 'z' ? z + 0.5 : z);
    if (state === 'wall' && (after === undefined || after === 'open')) post(along === 'x' ? x + 1 : x, along === 'z' ? z + 1 : z);
  }
  return { things, bare };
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
  const painted = isGameMapPainted(map);
  if (painted) for (const text of gameMapOverFaults(map.over)) say(text);
  // Over a painting the width of a cell is measured, not chosen.
  if (painted && map.tile === undefined) say('This place was not laid over its painting yet. Run pixo game map with its name');
  else if (!isNumber(map.tile) || map.tile < 16 || map.tile > 1024) say('"tile" must be the width of a cell on screen, 16 to 1024 pixels');
  if (painted && map.ways !== undefined) for (const text of gameMapWayFaults(map.ways)) say(text);
  if (map.body !== undefined && !(isNumber(map.body) && map.body > 0 && map.body <= 2)) say('"body" must be half the width of the widest body, in cells');

  const grounds = isObject(map.ground) && isObject(map.ground.kinds) ? map.ground.kinds : {};
  const rows = isObject(map.ground) && Array.isArray(map.ground.rows) ? map.ground.rows : [];
  if (!Object.keys(grounds).length) say('"ground.kinds" must name each kind of ground by one character');
  for (const [key, kind] of Object.entries(grounds)) {
    if ([...key].length !== 1 || key.length !== 1) say(`ground.kinds "${key}": the key is one plain character`);
    if (!isObject(kind) || typeof kind.walk !== 'boolean' || typeof kind.name !== 'string') say(`ground.kinds "${key}" needs a "name" and "walk"`);
    else {
      if (painted && kind.up !== undefined && !(isNumber(kind.up) && Math.abs(kind.up) <= 40)) say(`ground.kinds "${key}": "up" must be how many cells it lies above the floor, or below it with a minus`);
      if (kind.color !== undefined && !COLOR.test(kind.color)) say(`ground.kinds "${key}": "color" must look like #3b4658`);
      if (kind.wall !== undefined) for (const text of wallFaults(kind, isObject(map.kinds) ? map.kinds : {})) say(`ground.kinds "${key}": ${text}`);
    }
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
    if (kind.wall !== undefined && kind.wall !== 'in' && kind.wall !== 'on') say(`${what}: "wall" can be "in" or "on": built into the wall of a room, or hung on it`);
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
  if (map.like !== undefined && !(typeof map.like === 'string' && isGameMapName(map.like))) say('"like" must name the map that was laid out from the picture of this place');
  if (!isCell(map.start)) say('"start" must be the cell [x, z] where the hero begins');
  if (map.pictures !== undefined && !(Array.isArray(map.pictures) && map.pictures.every(one => isObject(one) && typeof one.file === 'string' && [one.left, one.top, one.width, one.height].every(isNumber)))) say('"pictures" must hold { file, left, top, width, height }');
  if (!faults.length && Object.values(grounds).some(kind => kind.wall)) {
    const long = gameMapEdges(value as unknown as GameMap, key => Boolean(grounds[key]?.wall)).length;
    if (long > MAX_WALLS) say(`The walls of this map would be ${long} cells long, because its floor has so many edges. Lay the floor out in whole rooms, or divide the map at its exits`);
  }
  if (!faults.length && !fits(value as unknown as GameMap)) say('The things of this map cover far more floor than a place has. Give in "covers" only what touches the ground, in few boxes');
  return faults;
}

/** Every field something here reads, by the part of the file it belongs to. A game adds its own beside them. */
const KIND_FIELDS = ['covers', 'height', 'solid', 'flat', 'door', 'flip', 'group', 'use', 'wall', 'parts', 'color'];
const FIELDS = {
  map: ['map', 'name', 'tile', 'ground', 'pictures', 'camera', 'kinds', 'objects', 'people', 'start', 'spawns', 'exits', 'body', 'like', 'joined'],
  ground: ['name', 'walk', 'color', 'straight', 'wall', 'open'],
  kinds: KIND_FIELDS,
  objects: ['id', 'kind', 'at', 'shuts', ...KIND_FIELDS],
};
/** What is read besides where a map lies over a painting. Anywhere else these names belong to the game. */
const PAINTED_FIELDS: Partial<Record<keyof typeof FIELDS, string[]>> = { map: ['over', 'ways'], ground: ['up'] };
/** Words of somebody who wants walls and does not know that the ground builds them. */
const WALL_WORDS = new Set(['wall', 'walls', 'indoor', 'indoors']);
/** After so many the rest is a file of another kind. */
const MOST_FIELDS = 40;

/** Fields nobody here reads: the ones that look like a slip, each told once, and the names of the others, which belong to the game. */
export function gameMapOwnFields(map: GameMap): { strays: Array<Extract<GameMapFinding, { kind: 'stray-field' }>>; own: string[] } {
  const strays = new Map<string, Extract<GameMapFinding, { kind: 'stray-field' }>>(), own = new Set<string>(), walled = Object.values(map.ground.kinds).some(kind => kind.wall), painted = isGameMapPainted(map);
  const look = (part: keyof typeof FIELDS, where: string, at: GameMapCell, value: object) => {
    const read = painted ? [...FIELDS[part], ...PAINTED_FIELDS[part] ?? []] : FIELDS[part];
    for (const field of Object.keys(value)) {
      if (read.includes(field) || strays.has(`${part} ${field}`) || own.has(field)) continue;
      const words = field.replace(/([a-z])([A-Z])/gu, '$1 $2').toLowerCase().split(/[^a-z]+/u);
      const like = read.find(known => (value as Record<string, unknown>)[known] === undefined && isSlip(field.toLowerCase(), known)) ?? (!walled && words.some(word => WALL_WORDS.has(word)) ? 'wall' : undefined);
      if (!like) own.add(field);
      else strays.set(`${part} ${field}`, { level: 'note', kind: 'stray-field', field, where, like, at });
    }
  };
  look('map', 'map', map.start, map);
  for (const [key, kind] of Object.entries(map.ground.kinds)) look('ground', `ground.kinds "${key}"`, map.start, kind);
  const stands = new Map(map.objects.map(({ kind, at }) => [kind, at]));
  for (const [key, kind] of Object.entries(map.kinds)) look('kinds', `kinds.${key}`, stands.get(key) ?? map.start, kind);
  for (const object of map.objects) look('objects', object.id, object.at, object);
  return { strays: [...strays.values()].slice(0, MOST_FIELDS), own: [...own].slice(0, MOST_FIELDS) };
}

/** One of something instead of several, or one letter that is missing, wrong, too many or in its neighbour's place. */
function isSlip(field: string, known: string): boolean {
  if (field === `${known}s` || known === `${field}s`) return true;
  if (Math.min(field.length, known.length) < 5 || Math.abs(field.length - known.length) > 1) return false;
  let same = 0;
  while (same < field.length && field[same] === known[same]) same++;
  const [a, b] = [field.slice(same), known.slice(same)];
  return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1) || (a.slice(2) === b.slice(2) && a[0] === b[1] && a[1] === b[0]);
}

/** What is wrong with the walls a ground builds. A piece that is not one cell long would leave gaps or stand in the next one. */
function wallFaults({ walk, wall }: GameMapGround, kinds: Record<string, unknown>): string[] {
  if (!isObject(wall)) return ['"wall" must say what its walls are built from: { "far": <kind>, "near": <kind>, "corner": <kind> }'];
  const faults: string[] = [];
  if (walk) faults.push('"wall" belongs to ground nobody walks on: the walls stand between it and the floor');
  const check = (part: 'far' | 'near' | 'corner' | 'nearCorner', value: unknown, shape: GameMapBox, what: string, holds: (boxes: GameMapBox[]) => boolean) => {
    const names = Array.isArray(value) ? value : [value];
    if (!names.length || names.length > MAX_SHAPES || !names.every(name => typeof name === 'string')) { faults.push(`"${part}" in "wall" must name a kind${part === 'far' || part === 'near' ? ', or several that take turns' : ''}`); return; }
    for (const name of new Set(names as string[])) {
      const kind = Object.hasOwn(kinds, name) ? kinds[name] : undefined;
      if (!isObject(kind)) faults.push(`"kinds" does not describe "${name}", which "${part}" in "wall" names`);
      else if (Array.isArray(kind.covers) && kind.covers.length && kind.covers.every(isBox) && !holds(kind.covers)) faults.push(`${name} ${what}, so its "covers" must be like [[${shape.join(', ')}]]`);
    }
  };
  const long = (boxes: GameMapBox[]) => Math.min(...boxes.map(box => box[0])) === 0 && Math.max(...boxes.map(box => box[2])) === 1;
  check('far', wall.far, [0, -0.5, 1, 0], 'is one cell of a far wall, behind the floor', boxes => long(boxes) && boxes.every(box => box[1] >= -1 && box[3] <= 0));
  if (wall.near !== undefined) check('near', wall.near, [0, 0, 1, 0.3], 'is one cell of the edge towards the player, past the floor', boxes => long(boxes) && boxes.every(box => box[1] >= 0 && box[3] <= 1));
  if (wall.corner !== undefined) check('corner', Array.isArray(wall.corner) ? null : wall.corner, [-0.5, -0.5, 0, 0], 'fills the corner of a wall, behind the floor', boxes => boxes.every(box => box[0] >= -1 && box[1] >= -1 && box[2] <= 0 && box[3] <= 0));
  if (wall.nearCorner !== undefined) check('nearCorner', Array.isArray(wall.nearCorner) ? null : wall.nearCorner, [0, 0, 0.3, 0.3], 'fills the corner towards the player, past the floor', boxes => boxes.every(box => box[0] >= 0 && box[1] >= 0 && box[2] <= 1 && box[3] <= 1));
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
export type GameMapFinding = GameIsoFinding | GameSideFinding;
/** In a place of cells. `at` is a cell. */
export type GameIsoFinding = { level: 'problem' | 'note'; at: GameMapCell } & (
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
  /** The floor of a room ends in nothing: so many of the `of` cells along its far sides have no wall, and so many towards the player end in the dark. `walls`: the map says what its walls are. `ground`: what lies there is not dark, only flat and bare. */
  | { kind: 'open-room'; far: number; of: number; near: number; walls: boolean; ground?: string }
  /** The far wall turns so often that no stretch of it reads as a wall. */
  | { kind: 'jagged-wall'; turns: number; cells: number }
  /** A wall turns or ends in so many places, and its ground names no `corner` for the tall one or no `nearCorner` for the low one. */
  | { kind: 'bare-ends'; part: 'corner' | 'nearCorner'; count: number }
  /** It belongs to a wall, and there is none behind it. */
  | { kind: 'off-wall'; id: string }
  /** This many percent of what the camera ever shows are empty. */
  | { kind: 'empty-view'; share: number }
  /** Not like the map that was laid out from the picture. `height`: its walls, in cells. `full`: percent of the floor that something stands on. `bare`: things on ten cells of far wall. */
  | { kind: 'unlike'; than: string; what: 'height' | 'full' | 'bare'; is: number; wanted: number }
  /** Nobody reads this field of the `map`, a kind or an object, and it looks like one that is read. */
  | { kind: 'stray-field'; field: string; where: string; like: string }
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
  /** In cells, or in pixels where `side` is set. */
  size?: GameMapCell;
  /** A place seen from the side. */
  side?: true;
  /** A painted place that is no isometric room, measured in pixels of its painting. */
  flat?: true;
  /** A place that is laid over its painting: how surely it lies there, and what does not fit. */
  over?: GameMapOverReport;
  /** Cells somebody can walk on, and the longest way there is from the start. */
  walkable?: number;
  longest?: number;
  exits?: Array<{ id: string; to?: string }>;
  /** Names of fields that only the game itself reads. */
  own?: string[];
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
export interface GameMapResult extends Omit<GameMapReport, 'findings'> {
  /** Each with what it means and what to do about it. */
  findings: Array<GameMapFinding & { text: string }>;
  /** The drawing of the place, or of the first trips, relative to the project. */
  drawing?: string[];
  /** The code that reads maps in this engine, and whether it was changed by hand. */
  reader?: { file: string; state: 'installed' | 'current' | 'changed' };
  /** `--ground`: what to paint next, or the finished ground. */
  ground?: GameMapGroundWork;
  /** No code of the game names this map, so nothing it says counts in the game. */
  unused?: string;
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
  /** The same for a place seen from the side. */
  side?: GameSidePictures;
}

const WHAT = { exit: 'the exit', person: 'the person', spawn: 'the spawn point', use: 'the place to use', piece: 'the piece', start: 'the start' } as const;
const spot = ([x, z]: GameMapCell) => `${Math.round(x * 10) / 10}, ${Math.round(z * 10) / 10}`;
export function gameMapFindingText(found: GameMapFinding): string {
  if (isGameSideFinding(found)) return gameSideFindingText(found);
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
    case 'open-room': {
      const { far, of, near, walls, ground } = found, open = [...(far ? [`${far} of the ${of} cells along its far sides have no wall${ground ? `, only "${ground}", which is flat and has nothing on it` : ''}`] : []), ...(near ? [`${near} cells towards the player end in nothing`] : [])].join(', and ');
      return `The floor ends in nothing ${where}: ${open}. ${walls && !ground ? `Close it${far ? ' with what is built "in" the wall set on whole cells' : ''}${near ? `${far ? ', and' : ''} with "near" in "wall", a "color" for the ground behind it, or floor that stops before the edge of the map` : ''}`
        : `Say what its walls are: "wall": { "far", "near", "corner" } in the ground behind the floor. Each names a kind one cell long, "far" one that "covers" [[0, -0.5, 1, 0]] and is as high as the wall${ground ? '. Outdoors, put there what stops the player: trees, rocks, a fence' : ''}`}. Where it is meant to ${ground ? 'lie open' : 'be empty'}, that ground gets "open": true`;
    }
    case 'jagged-wall': return `The far wall turns ${found.turns} times in ${found.cells} cells ${where}. It reads as a wall when it runs straight for four cells or more`;
    case 'bare-ends': return `The ${found.part === 'corner' ? 'tall' : 'low'} wall turns or stops in ${found.count} ${found.count === 1 ? 'place' : 'places'}, the first ${where}, and nothing closes it there. Painted masonry shows a cut in such a place. Name a "${found.part}" beside "${found.part === 'corner' ? 'far' : 'near'}": a post, a wall head, a door frame. Trees and rocks need none`;
    case 'off-wall': return `${found.id} ${where} belongs to a wall, and there is none behind it. Its foot stands on the line where wall and floor meet, and "flip": true turns it to the wall that runs along z`;
    case 'empty-view': return `${found.share} percent of what the camera shows is empty. Make the room larger, or the "camera" smaller`;
    case 'unlike': return found.what === 'height' ? `The walls are ${found.is} cells high. In ${found.than}, which was laid out from the picture, they are ${found.wanted}`
      : found.what === 'full' ? `Things stand on ${found.is} percent of the floor. In ${found.than}, which was laid out from the picture, it is ${found.wanted} percent`
        : `Ten cells of far wall hold ${found.is} things. In ${found.than}, which was laid out from the picture, they hold ${found.wanted}`;
    case 'stray-field': {
      const { field, where, like } = found, told = `"${field}" ${where === 'map' ? 'in the map' : `of ${where}`} is a field that nothing reads but your own code`;
      return like === 'wall' && (where === 'map' || !isSlip(field.toLowerCase(), like)) ? `${told}. The walls of a room are the "wall" of the ground behind its floor. The drawing, the check, what is solid and the game's reader all build them from it, also when the game paints them in its own way` : `${told}. Did you mean "${like}"?`;
    }
    case 'few-trips': return `These pieces make ${found.found} different trips, not ${found.wanted}. Add a piece or a side exit, or set "trips" to ${found.found}, so that the game never picks a trip that is not there`;
  }
}
