/**
 * A screen's picture taken apart: what the agent lists, and what the cutter hands to the game.
 *
 * Agents that repaint a screen from its picture end up below it (弹弓小巫师 run, 2026-12-26). So the
 * picture itself becomes the first frame: the agent only names what is in it, the image model paints
 * outlines and what lies behind, a tool cuts, and the game moves the original pixels.
 */

export const GAME_PICTURE_ROLES = ['player', 'actor', 'solid', 'scenery', 'pickup', 'button', 'panel', 'plant', 'cloth', 'light', 'glitter', 'effect'] as const;
export type GamePictureRole = typeof GAME_PICTURE_ROLES[number];
export const GAME_PICTURE_LEGS = ['two legs', 'four legs'] as const;
export const GAME_PICTURE_MATERIALS = ['wood', 'stone'] as const;

/** One thing in the picture, or several alike. */
export interface GamePicturePart {
  id: string;
  /** Where and what it is, in words an image model can find it by. */
  what: string;
  does?: GamePictureRole;
  count?: number;
  /** Filled to its rim. An arch is not. */
  solid?: boolean;
  breaks?: typeof GAME_PICTURE_MATERIALS[number];
  walks?: typeof GAME_PICTURE_LEGS[number];
  /** The light it throws and where that falls. */
  light?: string;
  /** The part it moves with, when it does not simply fill an opening there. */
  with?: string;
  /** Loose pieces up to this far apart are one thing, in thousandths of the picture's short side. */
  join?: number;
  /** Smaller specks are dropped, in the same units squared. */
  least?: number;
}
/** Things side by side at one depth. A layer without parts holds the live writing to take out. */
export interface GamePictureLayer { name: string; note?: string; remove?: string; parts?: GamePicturePart[] }
export interface GamePictureList {
  /** The picture, relative to the project. */
  picture: string;
  /**
   * What lies past the picture's edges is painted too, because players open a game on phones, tablets and PCs.
   * False leaves that edit out, for a moment that opens over another screen and never shows its own backdrop.
   */
  beyond?: boolean;
  /** The nearest first. */
  layers: GamePictureLayer[];
}

export interface GamePictureBox { x: number; y: number; w: number; h: number }
export type GamePicturePoint = [number, number];
export interface GamePictureCut extends GamePictureBox { outline?: GamePicturePoint[]; shapes?: GamePicturePoint[][] }
export interface GamePictureScenePart extends GamePictureCut {
  id: string;
  /** The id in the list. Three coins are coin1 to coin3 of kind coin. */
  kind: string;
  layer: string;
  /** Higher is nearer. */
  z: number;
  does?: GamePictureRole;
  with?: string;
  /** Walking pictures id#1 to id#4, and the room left for them on both sides. */
  poses?: number;
  pad?: number;
  bits?: GamePictureCut[];
}
export interface GamePictureWriting extends GamePictureBox { size: number; color: string; edge?: string }
export interface GamePictureLight extends GamePictureBox { id: string; behind: boolean; blend: 'normal' | 'add' }
/** `scene.json` beside the atlas. Positions are pixels of the picture. */
export interface GamePictureScene {
  /** The name of its list and its folder. */
  name: string;
  /** The picture this was cut from, relative to the project. */
  source: string;
  width: number;
  height: number;
  /** Painted shadows are part of the cuts. */
  shaded: true;
  parts: GamePictureScenePart[];
  writing: GamePictureWriting[];
  lights: GamePictureLight[];
  restBlend?: 'normal';
  beyond?: GamePictureBox;
  /** In a Godot game: sha256 of the scene as it was written, so that one somebody changed is left alone, and the pictures that came with it. */
  godot?: { scene: string; files: string[] };
}

export const GAME_PICTURE_LIST_DIR = 'art/picture';
export const GAME_PICTURE_ASSET_DIR = 'public/assets/picture';
/** Where the cut lies in a Godot game: every part as its own picture, and a scene that opens as the picture. */
export const GAME_PICTURE_GODOT_DIR = 'art/cut';
export const gamePictureAssetDir = (engine: string): string => engine === 'godot' ? GAME_PICTURE_GODOT_DIR : GAME_PICTURE_ASSET_DIR;
/** One flat colour each in the outline map, far enough apart to tell. */
export const GAME_PICTURE_MAX_PARTS = 16;
const MAX_LAYERS = 8;
/** Also the id of its screen in `src/visuals.json`. */
const NAME = /^[a-z][a-z0-9_-]{0,39}$/iu;

/** Whether the scenery is painted on past the picture's edges. */
export const goesBeyond = (list: Pick<GamePictureList, 'beyond'>): boolean => list.beyond !== false;
export const isGamePictureName = (value: string): boolean => NAME.test(value);

/** The agent's list, or what is wrong with it in words the agent can act on. */
export function parseGamePictureList(value: unknown): GamePictureList {
  const list = value as GamePictureList;
  const fail = (text: string): never => { throw new Error(text); };
  if (!list || typeof list !== 'object' || typeof list.picture !== 'string' || !list.picture.trim()) fail('"picture" must name the picture, relative to the project');
  if (!Array.isArray(list.layers) || !list.layers.length || list.layers.length > MAX_LAYERS) fail(`"layers" must hold 1 to ${MAX_LAYERS} layers, the nearest first`);
  const seen = new Set<string>();
  for (const layer of list.layers) {
    if (!layer || typeof layer.name !== 'string' || !layer.name) fail('Every layer needs a "name"');
    if (!layer.parts?.length) {
      if (!layer.remove?.trim()) fail(`${layer.name}: give "parts", or in "remove" the live words and numbers to take out`);
      continue;
    }
    if (layer.parts.length > GAME_PICTURE_MAX_PARTS) fail(`${layer.name}: at most ${GAME_PICTURE_MAX_PARTS} names. Split it into two layers`);
    for (const part of layer.parts) {
      const id = typeof part?.id === 'string' ? part.id : '';
      if (!NAME.test(id)) fail(`${layer.name}: "id" takes letters, digits, - and _, a letter first`);
      if (seen.has(id)) fail(`${id}: use each id once and give repeats a "count"`);
      seen.add(id);
      if (typeof part.what !== 'string' || part.what.trim().length < 3) fail(`${id}: say in "what" what it is and where`);
      const pick = (name: 'does' | 'walks' | 'breaks', allowed: readonly string[]) => {
        if (part[name] !== undefined && !allowed.includes(part[name])) fail(`${id}: "${name}" can be ${allowed.join(', ')}`);
      };
      pick('does', GAME_PICTURE_ROLES); pick('walks', GAME_PICTURE_LEGS); pick('breaks', GAME_PICTURE_MATERIALS);
      if (part.count !== undefined && !(Number.isInteger(part.count) && part.count >= 1 && part.count <= 200)) fail(`${id}: "count" must be a whole number`);
    }
  }
  for (const part of list.layers.flatMap(layer => layer.parts ?? [])) {
    if (part.with && !seen.has(part.with)) fail(`${part.id}: "with" names ${part.with}, which is not on the list`);
  }
  if (!seen.size) fail('List at least one part');
  return list;
}

/** Where the player of a cut picture lives in a Phaser game. */
export const GAME_PICTURE_PLAYER_DIR = 'src/openpixo/picture';
/** GET /api/projects/:id/game/picture/player: the player's source, which the command writes into the game. `?engine=godot` gives Godot's. */
export interface GamePicturePlayerResponse { files: Array<{ name: string; text: string }> }

/** What `pixo game picture <name> --json` prints. */
export interface GamePictureResult {
  name: string;
  /** `painting`: some edits are still on their way, run the same command again. */
  status: 'listed' | 'painting' | 'ready';
  edits: { done: number; total: number };
  /** The folder the game loads, relative to the project. */
  folder?: string;
  parts?: Array<Pick<GamePictureScenePart, 'id' | 'kind' | 'does' | 'x' | 'y' | 'w' | 'h'>>;
  writing?: GamePictureWriting[];
  /** What to change in the list, the most important first. */
  improve?: string[];
  /** Pictures to look at before building on the cut. */
  look?: string[];
  /** The Godot scene that opens as the picture, relative to the project. */
  scene?: string;
  /** Said when the player or the scene in the game was changed by hand and stays as it is. */
  player?: string;
}
