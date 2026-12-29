/**
 * A place of a side-view game in one file, for `pixo game map`: the line of its ground, ledges, what stands on
 * them, where it leads and what lies far behind. The picture is laid out from this file and the game reads what is
 * solid from it, so the two never part.
 *
 * Side-view places used to be small tiles set side by side, or paintings shown again and again. The repeat
 * shows, slopes and cliffs do not fit, and the hero floats in front of it all (compared 2026-12-30).
 *
 * Units are pixels of the game's world: x runs right, y runs down, as in the engines.
 */
import type { GameMapPicture } from './game-map.js';

export type GameSidePoint = [x: number, y: number];

/** A platform one jumps onto from below. */
export interface GameSideLedge {
  id: string;
  /** The left end of its top. */
  at: GameSidePoint;
  width: number;
  /**
   * It does not stay where it is, so it gets a picture of its own. The game moves it. When this is the list of
   * points its left end goes through, the check follows it there.
   */
  moves?: unknown;
  [own: string]: unknown;
}

/** A prop. It gets a shadow on the ground it stands on. The game draws its picture. */
export interface GameSideThing {
  id: string;
  /** The middle of its foot. */
  at: GameSidePoint;
  /** Width and height of its picture in the game. */
  size: [width: number, height: number];
  /** Not on the ground: a sign on a chain, a lantern in a tree. */
  hangs?: boolean;
  [own: string]: unknown;
}

export interface GameSideSpawn { id: string; at: GameSidePoint; [own: string]: unknown }
export interface GameSideExit { id: string; at: GameSidePoint; to?: string; [own: string]: unknown }

/** Light that falls on the ground, on things and on whoever passes. */
export interface GameSideLamp { at: GameSidePoint; /** How far it is seen, in pixels. */ reach: number; color?: string }

/** One layer behind the place, from paintings that are joined and go round without a cut. The farthest comes first. */
export interface GameSideBack {
  /** Files in the project. One is enough. With several it takes longer until anything comes back. */
  paintings: string[];
  /** How far it moves while the ground moves by one: 0 stands still, 1 is the ground. */
  speed: number;
  /** The colour of the air in front of it, and how much of it, 0 to 1. */
  haze?: string;
  fade?: number;
}

/** What `--ground` made. `width` and `height` are pixels of the world. An image may be finer than that. */
export interface GameSidePictures {
  /** What they were laid out from. Another one means that the place was changed since. */
  of: string;
  ground: GameMapPicture[];
  /** Blades and stones in front of the feet. They lie over whoever walks here. */
  front: GameMapPicture[];
  /** In front of the back layers, and once more over everything. */
  mist?: GameMapPicture[];
  /** Ledges that move, from the left end of their top. */
  ledges?: Record<string, GameMapPicture>;
  /** Each starts again after `width`. */
  back?: Array<{ speed: number; width: number; parts: GameMapPicture[] }>;
}

export interface GameSideMap {
  /** Says what this file is, and its version. */
  side: 1;
  name: string;
  /** The whole place. */
  size: [width: number, height: number];
  /** What the camera shows at once. */
  view: [width: number, height: number];
  /** Lines from left to right. All below a line is solid, two points with the same x are a wall, and between two lines there is a gap. */
  ground: GameSidePoint[][];
  ledges?: GameSideLedge[];
  things?: GameSideThing[];
  /** Where the hero's feet are at first. */
  start: GameSidePoint;
  spawns?: GameSideSpawn[];
  exits?: GameSideExit[];
  /** The hero's size, and how far and how high one jump goes. */
  hero?: { size: [width: number, height: number]; jump: [far: number, up: number] };
  lamps?: GameSideLamp[];
  /** The colour of mist that stands in gaps and at the foot of the place. */
  mist?: string;
  back?: GameSideBack[];
  /** The painted sheet its ground comes from. Places with the same one share it. Without it, the file's own name. */
  look?: string;
  pictures?: GameSidePictures;
  [own: string]: unknown;
}

/** Below this the ground has no room for its two ends, for a view 720 pixels high. */
export const GAME_SIDE_LEAST_GROUND = 120;
/** A painting is bent along the ground up to this rise for each pixel along. */
export const GAME_SIDE_STEEPEST = 1;
/** Pixels of the world for one pixel of a view 720 high. */
export const gameSideScale = ({ view }: Pick<GameSideMap, 'view'>): number => Math.min(...view) / 720;

const LONGEST = 60_000, HIGHEST = 8192, MOST = 2000, MOST_BACK = 6, MOST_PAINTINGS = 8, FAR = 200_000;
const COLOR = /^#[0-9a-f]{6}$/iu;
const NAME = /^[a-z0-9][a-z0-9_-]{0,59}$/iu;
/** A file inside the project, written the same way on every system. */
const FILE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\:*?"<>|]+\.(?:png|webp|jpe?g)$/iu;

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) <= FAR;
const isPoint = (value: unknown): value is GameSidePoint => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isPair = (value: unknown, least: number, most: number): boolean => isPoint(value) && value.every(one => one >= least && one <= most);

export const isGameSideMap = (value: unknown): value is GameSideMap => isObject(value) && 'side' in value && !('map' in value);

/** Everything that is wrong with the file, in words an agent can act on. Empty: it is a place. */
export function gameSideFaults(value: unknown): string[] {
  const faults: string[] = [], say = (text: string) => { faults.push(text); };
  if (!isObject(value)) return ['A place is a JSON object'];
  const map = value as Partial<GameSideMap>;
  if (map.side !== 1) say('"side" must be 1');
  if (typeof map.name !== 'string' || !map.name.trim()) say('"name" must be what the player calls this place');
  const sized = isPair(map.size, 64, LONGEST) && map.size![1] <= HIGHEST, viewed = isPair(map.view, 64, 8192);
  if (!sized) say(`"size" must be the [width, height] of the whole place in pixels, at most ${LONGEST} by ${HIGHEST}. Divide a longer one at its exits`);
  if (!viewed) say('"view" must be the [width, height] in pixels that the camera shows at once');
  if (sized && viewed && map.view!.some((side, i) => side > map.size![i]!)) say('"size" must be at least as large as "view"');

  if (!Array.isArray(map.ground) || !map.ground.length || map.ground.length > MOST) say('"ground" must hold one or more lines of points [x, y], from left to right');
  else {
    let end = -Infinity;
    map.ground.forEach((line, i) => {
      if (!Array.isArray(line) || line.length < 2 || line.length > MOST || !line.every(isPoint)) { say(`ground[${i}] must hold two or more points [x, y]`); return; }
      if (line.some(([x], n) => n > 0 && x < line[n - 1]![0])) say(`ground[${i}] must run from left to right`);
      if (line.some(([x], n) => n > 1 && x === line[n - 1]![0] && x === line[n - 2]![0])) say(`ground[${i}] has three points with the same x. A wall needs two`);
      if (line.length > 1 && (line[0]![0] === line[1]![0] || line.at(-1)![0] === line.at(-2)![0])) say(`ground[${i}] begins or ends with a wall. Leave that point out: where a line ends, its side is a wall by itself`);
      if (line[0]![0] <= end) say(`ground[${i}] must begin to the right of the line before it. Between them is a gap`);
      end = line.at(-1)![0];
      if (sized && line.some(([x, y]) => x < 0 || x > map.size![0] || y < 0 || y > map.size![1])) say(`ground[${i}] leaves the place, which is ${map.size!.join(' by ')} pixels`);
    });
  }

  const list = (name: 'ledges' | 'things' | 'spawns' | 'exits'): Array<Record<string, unknown> & { id: string }> => {
    const items: unknown = map[name];
    if (items === undefined) return [];
    if (!Array.isArray(items) || items.length > MOST) { say(`"${name}" must be a list`); return []; }
    const seen = new Set<string>();
    return items.filter((item, i): item is Record<string, unknown> & { id: string } => {
      if (!isObject(item) || typeof item.id !== 'string' || !NAME.test(item.id)) { say(`${name}[${i}] needs an "id" of letters, digits, _ and -`); return false; }
      if (seen.has(item.id)) say(`Two ${name} are called ${item.id}`);
      seen.add(item.id);
      if (!isPoint(item.at)) say(`${item.id}: "at" must be [x, y]`);
      return true;
    });
  };
  for (const ledge of list('ledges')) if (!isNumber(ledge.width) || ledge.width < 16 || ledge.width > 8192) say(`${ledge.id}: "width" must be its width in pixels`);
  for (const thing of list('things')) if (!isPair(thing.size, 1, 8192)) say(`${thing.id}: "size" must be the [width, height] of its picture in the game`);
  list('spawns');
  list('exits');
  if (!isPoint(map.start)) say('"start" must be the point [x, y] where the hero stands at first');
  if (map.hero !== undefined && !(isObject(map.hero) && isPair(map.hero.size, 1, 8192) && isPair(map.hero.jump, 1, 8192))) say('"hero" must be { "size": [width, height], "jump": [far, up] }: how far and how high one jump goes, measured in the game');

  if (map.lamps !== undefined && !(Array.isArray(map.lamps) && map.lamps.length <= MOST && map.lamps.every(lamp => isObject(lamp) && isPoint(lamp.at) && isNumber(lamp.reach) && lamp.reach > 0 && (lamp.color === undefined || COLOR.test(String(lamp.color)))))) say('"lamps" must hold { "at": [x, y], "reach": pixels, "color": "#ffb060" }');
  if (map.mist !== undefined && !COLOR.test(String(map.mist))) say('"mist" must be a colour like #3e8c9e');
  if (map.look !== undefined && !(typeof map.look === 'string' && NAME.test(map.look))) say('"look" must be a name of letters, digits, _ and -');
  if (map.back !== undefined) {
    if (!Array.isArray(map.back) || map.back.length > MOST_BACK) say(`"back" must be a list of ${MOST_BACK} layers at most`);
    else map.back.forEach((layer, i) => {
      if (!isObject(layer) || !Array.isArray(layer.paintings) || !layer.paintings.length || layer.paintings.length > MOST_PAINTINGS || !layer.paintings.every(file => typeof file === 'string' && FILE.test(file))) say(`back[${i}]: "paintings" must name one to ${MOST_PAINTINGS} pictures of the project, like "art/hills.png"`);
      else if (!isNumber(layer.speed) || layer.speed < 0 || layer.speed > 1) say(`back[${i}]: "speed" must be 0 to 1. 0 stands still, 1 moves with the ground`);
      else if (layer.haze !== undefined && !COLOR.test(String(layer.haze))) say(`back[${i}]: "haze" must be a colour like #3e8c9e`);
      else if (layer.fade !== undefined && !(isNumber(layer.fade) && layer.fade >= 0 && layer.fade <= 1)) say(`back[${i}]: "fade" must be 0 to 1`);
      else if (layer.fade && !layer.haze) say(`back[${i}]: "fade" needs a "haze", the colour it fades into`);
    });
  }
  if (map.pictures !== undefined && !isObject(map.pictures)) say('"pictures" is written by --ground. Take it out');
  return faults;
}

/** How high the ground is at x, or null over a gap. At a wall it is the upper end. */
export function gameSideGround({ ground }: Pick<GameSideMap, 'ground'>, x: number): number | null {
  for (const line of ground) {
    if (x < line[0]![0] || x > line.at(-1)![0]) continue;
    let y = Infinity;
    for (let i = 1; i < line.length; i++) {
      const [a, b] = line[i - 1]!, [c, d] = line[i]!;
      if (x >= a && x <= c) y = Math.min(y, a === c ? Math.min(b, d) : b + (d - b) * (x - a) / (c - a));
    }
    return y;
  }
  return null;
}

/** Where a thing with its foot at x, y stands: on the ground or on a ledge, whichever is nearer. */
export function gameSideFloor(map: Pick<GameSideMap, 'ground' | 'ledges'>, [x, y]: GameSidePoint): number | null {
  const floors = [gameSideGround(map, x), ...(map.ledges ?? []).filter(({ at, width }) => x >= at[0] && x <= at[0] + width).map(({ at }) => at[1])].filter(one => one !== null);
  return floors.length ? floors.reduce((best, one) => Math.abs(one - y) < Math.abs(best - y) ? one : best) : null;
}

const LAMP = '#ffb060';
/**
 * How bright each colour is at a point, 1 for as painted. Wide, slow changes along the way make a long place look
 * like one that was painted whole, and lamps add theirs. Ground, things and whoever passes take the same light.
 * It is 1 at both ends of a place, so that places of one look can follow each other.
 */
export function gameSideLight(map: Pick<GameSideMap, 'size' | 'view' | 'lamps'>, x: number, y: number): [red: number, green: number, blue: number] {
  const u = x / gameSideScale(map), ends = Math.min(1, Math.max(0, Math.min(x, map.size[0] - x) / (map.view[0] / 4)));
  const base = 1 + ends * (0.13 * Math.sin(u / 310 + 0.6) + 0.07 * Math.sin(u / 143 + 2) - 0.06), light: [number, number, number] = [base, base, base];
  for (const { at, reach, color = LAMP } of map.lamps ?? []) {
    const glow = Math.exp(-(((x - at[0]) ** 2 + (y - at[1]) ** 2) / (reach / 2) ** 2));
    for (const c of [0, 1, 2] as const) light[c] *= 1 + 0.95 * glow * parseInt(color.slice(1 + c * 2, 3 + c * 2), 16) / 255;
  }
  return light;
}

/** What is wrong with a side-view place, or worth knowing. The app says it in the user's language. */
export type GameSideFinding = { level: 'problem' | 'note'; at: GameSidePoint } & (
  /** A thing or the start is not on the ground or a ledge: so many pixels above it, or below it when negative. Null: there is nothing under it. */
  | { kind: 'off-floor'; id: string; gap: number | null }
  /** So steep that the painted ground would smear. */
  | { kind: 'steep'; degrees: number }
  /** A piece of ground too narrow for its two ends. */
  | { kind: 'thin-ground'; width: number; least: number }
  /** The underside of a ledge runs into what is below it. */
  | { kind: 'low-ledge'; id: string; room: number; least: number }
  /** The hero's jumps do not lead there. */
  | { kind: 'too-far'; what: 'exit' | 'spawn' | 'ledge'; id: string }
  /** The ground was moved after its pictures were made. */
  | { kind: 'old-pictures' }
);

const KINDS: readonly string[] = ['off-floor', 'steep', 'thin-ground', 'low-ledge', 'too-far', 'old-pictures'] satisfies Array<GameSideFinding['kind']>;
export const isGameSideFinding = <T extends { kind: string }>(found: T): found is Extract<T, GameSideFinding> => KINDS.includes(found.kind);

export function gameSideFindingText(found: GameSideFinding): string {
  const where = `(${found.at.map(Math.round).join(', ')})`;
  switch (found.kind) {
    case 'off-floor': return found.gap === null ? `${found.id} ${where} has no ground under it. Move it, or give it "hangs": true if it hangs`
      : `${found.id} ${where} ${found.gap > 0 ? `floats ${found.gap} pixels above` : `is sunk ${-found.gap} pixels into`} the ground. Its "at" is the middle of its foot, at y ${Math.round(found.at[1] + found.gap)}`;
    case 'steep': return `The ground ${where} rises at ${found.degrees} degrees. Painted ground smears past 45: make the slope longer, or a wall of two points with the same x`;
    case 'thin-ground': return `The ground ${where} is ${found.width} pixels wide. Its painted ends need ${found.least}: make it wider, or a ledge`;
    case 'low-ledge': return `The ledge ${found.id} ${where} has ${found.room} pixels under it. Its painted underside needs ${found.least}`;
    case 'too-far': return `The hero cannot get to ${{ exit: 'the exit', spawn: 'the spawn point', ledge: 'the ledge' }[found.what]} ${found.id} ${where} with the jump that "hero" gives`;
    case 'old-pictures': return 'The place was changed after its pictures were made, so what one sees and what the file says no longer agree. Run this with --ground again. It costs nothing while the painting is there';
  }
}
