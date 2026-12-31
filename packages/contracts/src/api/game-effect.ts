/**
 * An effect of a game in one file, effects/<name>.json: layers that live in 3D space and each have their own time. A shader
 * draws them from maths, painted parts are possible. `pixo game effect` starts one from a setup, checks it and draws it
 * over a picture of the game. The players in game-sdk/openpixo-effects play it.
 *
 * Agents used to have a whole effect painted as one strip of frames. Light, debris and dust could then only follow each
 * other, so a flash came a fifth of a second after its blow (trial of 2027-01-01).
 */
export const GAME_EFFECT_DIR = 'effects';
/** Where `pixo game effect` draws. The game does not read it. */
export const GAME_EFFECT_WORK_DIR = 'art/effects';
export const GAME_EFFECT_LIMITS = { layers: 40, count: 200 } as const;

const PLACES = ['ground', 'among', 'front'], MESHES = ['card', 'floor', 'wall', 'dome', 'arc', 'beam', 'trail', 'chunk'], NOISES = ['cloud', 'streak', 'cell'];
const SPANS = ['life', 'size', 'high', 'ring', 'angle', 'rise', 'speed', 'turn', 'spin', 'tilt', 'lean'], CURVES = ['grow', 'wide', 'tall', 'open', 'fade', 'erode', 'heat'];
const NUMBERS = ['at', 'over', 'count', 'every', 'light', 'bright', 'drag', 'gravity', 'bounce', 'swirl', 'pull', 'stir', 'stretch', 'flare', 'sweep', 'band', 'points', 'thin', 'split', 'warp', 'edge', 'rim'];
const SWITCHES = ['follows', 'face', 'flip', 'aimed'];
export const GAME_EFFECT_LAYER_KEYS: ReadonlySet<string> = new Set(['name', 'look', 'mesh', 'colour', 'art', 'place', 'from', 'noise', ...SPANS, ...CURVES, ...NUMBERS, ...SWITCHES]);

export interface GameEffectLayer { name?: string; look: string; colour?: string | string[]; art?: string | string[]; every?: number; follows?: boolean; life?: number | [number, number]; [field: string]: unknown }
export interface GameEffect { flat?: number; colours?: Record<string, string[]>; style?: { steps?: number; pixel?: number }; layers: GameEffectLayer[]; cues?: { do: string; at?: number; [field: string]: unknown }[] }
/** The names that the player knows by itself. */
export interface GameEffectNames { looks: readonly string[]; colours: readonly string[] }

/** Also the name of a painted part: it becomes a file name in every engine. */
export const isGameEffectName = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/u.test(name);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPair = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isSpan = (value: unknown) => isNumber(value) || isPair(value);
const isRising = (keys: unknown[]) => keys.length > 0 && keys.every((key, i) => Array.isArray(key) && isNumber(key[0]) && (i === 0 || key[0] > (keys[i - 1] as number[])[0]!));
const isRamp = (value: unknown) => Array.isArray(value) && value.length > 0 && value.length <= 6 && value.every(one => /^#?[0-9a-f]{6}$/iu.test(String(one)));

/** What keeps an effect from playing, one sentence each. */
export function gameEffectFaults(value: unknown, names: GameEffectNames): string[] {
  const effect = value as GameEffect | null;
  if (!effect || typeof effect !== 'object' || !Array.isArray(effect.layers) || !effect.layers.length) return ['It needs "layers", a list with at least one layer'];
  const faults: string[] = [], { flat, colours = {}, style = {} } = effect;
  if (effect.layers.length > GAME_EFFECT_LIMITS.layers) faults.push(`It has ${effect.layers.length} layers. At most ${GAME_EFFECT_LIMITS.layers} are read`);
  if (flat !== undefined && !(isNumber(flat) && flat >= 0 && flat <= 1)) faults.push('"flat" is a number from 0 to 1');
  if (typeof colours !== 'object' || Array.isArray(colours) || !Object.values(colours).every(isRamp)) faults.push('"colours" is { "name": ["1c0502", "f2600c", "fff3cf"] }, one to six colours from dark to bright');
  if (typeof style !== 'object' || Object.entries(style).some(([key, one]) => !['steps', 'pixel'].includes(key) || !isNumber(one) || one < 0)) faults.push('"style" is { "steps": 6, "pixel": 3 }');
  effect.layers.forEach((layer, i) => {
    if (!layer || typeof layer !== 'object') { faults.push(`Layer ${i + 1} is no layer`); return; }
    const who = `Layer ${i + 1}${typeof layer.name === 'string' ? ` (${layer.name})` : ''}`, wrong = (text: string) => faults.push(`${who}: ${text}`);
    if (!names.looks.includes(layer.look)) wrong(`"look" is one of ${names.looks.join(', ')}`);
    if (typeof layer.colour === 'string' ? !(layer.colour in colours) && !names.colours.includes(layer.colour) : layer.colour !== undefined && !isRamp(layer.colour)) wrong(`"colour" is a name of "colours", one of ${names.colours.join(', ')}, or a list of colours from dark to bright`);
    if (layer.look === 'art' ? ![layer.art].flat().every(isGameEffectName) : layer.art !== undefined) wrong('"art" belongs to the look "art" and names pictures of effects/art without .png, in lowercase letters, numbers, - and _');
    for (const field of Object.keys(layer)) if (!GAME_EFFECT_LAYER_KEYS.has(field)) wrong(`"${field}" is not known`);
    for (const field of SPANS) if (layer[field] !== undefined && !isSpan(layer[field])) wrong(`"${field}" is a number or [least, most]`);
    for (const field of NUMBERS) if (layer[field] !== undefined && !isNumber(layer[field])) wrong(`"${field}" is a number`);
    for (const field of SWITCHES) if (layer[field] !== undefined && typeof layer[field] !== 'boolean') wrong(`"${field}" is true or false`);
    for (const field of CURVES) if (layer[field] !== undefined && !isNumber(layer[field]) && !(Array.isArray(layer[field]) && isRising(layer[field]) && layer[field].every(isPair))) wrong(`"${field}" is a number or [[when, value], ...] with "when" rising from 0 to 1`);
    if (layer.place !== undefined && !PLACES.includes(String(layer.place))) wrong(`"place" is one of ${PLACES.join(', ')}`);
    if (layer.mesh !== undefined && !MESHES.includes(String(layer.mesh))) wrong(`"mesh" is one of ${MESHES.join(', ')}`);
    if (layer.from !== undefined && !(Array.isArray(layer.from) && layer.from.length === 3 && layer.from.every(isSpan))) wrong('"from" is [x, y, z], each a number or [least, most]');
    if (layer.noise !== undefined && !isNoise(layer.noise)) wrong(`"noise" is { "kind": one of ${NOISES.join(', ')}, "scale": [x, y], "pan": [x, y], "mix": 0 to 1, "polar": true or false }`);
    if (isNumber(layer.count) && (layer.count < 1 || layer.count > GAME_EFFECT_LIMITS.count)) wrong(`"count" is from 1 to ${GAME_EFFECT_LIMITS.count}`);
    if (layer.every !== undefined && !(isNumber(layer.every) && layer.every >= 0.005)) wrong('"every" is at least 0.005 seconds');
  });
  if (effect.cues !== undefined && !(Array.isArray(effect.cues) && effect.cues.every(cue => cue && typeof cue.do === 'string'))) faults.push('"cues" is a list of { "do": "shake", ... }');
  return faults;
}
function isNoise(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { kind, scale, pan, mix, polar, ...rest } = value as Record<string, unknown>;
  return !Object.keys(rest).length && (kind === undefined || NOISES.includes(String(kind))) && [scale, pan].every(one => one === undefined || isPair(one)) && (mix === undefined || isNumber(mix)) && (polar === undefined || typeof polar === 'boolean');
}

/** The painted parts. Most effects have none. */
export const gameEffectParts = ({ layers }: GameEffect): string[] => [...new Set(layers.flatMap(layer => layer.art ?? []))];
/** It goes on until the game stops it: a trail, a fire, something that flies. */
export const gameEffectGoesOn = ({ layers }: GameEffect): boolean => layers.some(layer => Boolean(layer.every) || (layer.follows === true && layer.life === undefined));

/** GET /api/projects/:id/game/effects/kit: what the command works with. */
export interface GameEffectKitResponse {
  /** Where the game keeps its effects, relative to the project. */
  folder: string;
  /** The code that plays them in this game's engine. Null: there is none for it. */
  player: { file: string; text: string } | null;
  /** A picture that the player of this engine reads its noise from. The others make it themselves. */
  noise: string | null;
  /** The web player as plain JavaScript. The command asks it for its names and its noise. */
  script: string;
  /** The text of every setup. `projectile-hit` belongs to `projectile`, `swing-hit` to `swing`. */
  setups: Record<string, string>;
}
/** POST /api/projects/:id/game/effects/draw. Places are in pixels of the game. */
export interface GameEffectDrawRequest {
  effect: GameEffect;
  at: [x: number, y: number];
  /** It flies from here to `at`, at `speed` pixels a second. */
  from?: [x: number, y: number]; speed: number;
  /** What plays where it arrives. */
  then?: GameEffect;
  size: number;
  /** Radians. */
  aim: number;
  /** A picture of the game, and how large the part of the game is that it shows. */
  over?: { image: string; width: number; height: number };
  /** Painted parts as base64 PNG. One that is missing is shown as a plain disc. */
  art?: Record<string, string>;
}
export interface GameEffectDrawing { /** Base64 JPEG: up to 12 moments. */ image: string; seconds: number; most: number; size: [width: number, height: number] }
/** `drawing` is null where no browser is installed that can draw it. */
export interface GameEffectDrawResponse { drawing: GameEffectDrawing | null }

export interface GameEffectReport {
  name: string; file: string; ok: boolean; faults: string[];
  /** Painted parts without a picture. */
  missing: string[];
  /** The picture to look at, relative to the project. */
  drawing?: string;
  seconds?: number; most?: number; size?: [width: number, height: number];
}
export interface GameEffectResult {
  effects: GameEffectReport[];
  /** Files that this call wrote. */
  written?: string[];
  player?: { file: string; state: 'installed' | 'current' | 'changed' };
  setups?: string[];
  notes?: string[];
}
