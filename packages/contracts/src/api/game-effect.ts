/**
 * An effect of a game in one file, effects/<name>.json: layers of painted pieces that each have their own time. `pixo game
 * effect` starts one from a setup, checks it and draws it over a picture of the game. The players in game-sdk/openpixo-effects play it.
 *
 * Agents used to have a whole effect painted as one strip of frames. Light, debris and dust could then only follow each
 * other, so a flash came a fifth of a second after its blow (trial of 2027-01-01).
 */
export const GAME_EFFECT_DIR = 'effects';
/** Where `pixo game effect` draws. The game does not read it. */
export const GAME_EFFECT_WORK_DIR = 'art/effects';
/** A soft round light. The command makes it, nobody has to paint it. */
export const GAME_EFFECT_GLOW = 'glow';
export const GAME_EFFECT_LIMITS = { layers: 40, count: 200, pieces: 600 } as const;

const PLACES = ['ground', 'among', 'front'];
const SPANS = ['life', 'size', 'ring', 'angle', 'speed', 'up', 'turn', 'spin'], CURVES = ['grow', 'wide', 'tall', 'fade'];
const NUMBERS = ['at', 'over', 'count', 'every', 'drag', 'gravity', 'bounce', 'stretch'], SWITCHES = ['light', 'follows', 'floor', 'lies', 'face', 'flip', 'aimed'];
export const GAME_EFFECT_LAYER_KEYS: ReadonlySet<string> = new Set(['name', 'art', 'place', 'from', 'tint', 'pivot', ...SPANS, ...CURVES, ...NUMBERS, ...SWITCHES]);

export interface GameEffectLayer { name?: string; art: string | string[]; light?: boolean; every?: number; follows?: boolean; life?: number | [number, number]; [field: string]: unknown }
export interface GameEffect { flat?: number; layers: GameEffectLayer[]; cues?: { do: string; at?: number; [field: string]: unknown }[]; paint?: Record<string, string> }

/** Also the name of a part: it becomes a file name in every engine. */
export const isGameEffectName = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/u.test(name);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPair = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isSpan = (value: unknown) => isNumber(value) || isPair(value);
const isRising = (keys: unknown[]) => keys.length > 0 && keys.every((key, i) => Array.isArray(key) && isNumber(key[0]) && (i === 0 || key[0] > (keys[i - 1] as number[])[0]!));

/** What keeps an effect from playing, one sentence each. */
export function gameEffectFaults(value: unknown): string[] {
  const effect = value as GameEffect | null;
  if (!effect || typeof effect !== 'object' || !Array.isArray(effect.layers) || !effect.layers.length) return ['It needs "layers", a list with at least one layer'];
  const faults: string[] = [];
  if (effect.layers.length > GAME_EFFECT_LIMITS.layers) faults.push(`It has ${effect.layers.length} layers. At most ${GAME_EFFECT_LIMITS.layers} are read`);
  if (effect.flat !== undefined && !(isNumber(effect.flat) && effect.flat >= 0 && effect.flat <= 1)) faults.push('"flat" is a number from 0 to 1');
  effect.layers.forEach((layer, i) => {
    if (!layer || typeof layer !== 'object') { faults.push(`Layer ${i + 1} is no layer`); return; }
    const who = `Layer ${i + 1}${typeof layer.name === 'string' ? ` (${layer.name})` : ''}`, wrong = (text: string) => faults.push(`${who}: ${text}`);
    const arts = Array.isArray(layer.art) ? layer.art : [layer.art];
    if (!arts.length || !arts.every(isGameEffectName)) wrong('"art" names pictures of effects/art without .png, in lowercase letters, numbers, - and _');
    for (const field of Object.keys(layer)) if (!GAME_EFFECT_LAYER_KEYS.has(field)) wrong(`"${field}" is not known`);
    for (const field of SPANS) if (layer[field] !== undefined && !isSpan(layer[field])) wrong(`"${field}" is a number or [least, most]`);
    for (const field of NUMBERS) if (layer[field] !== undefined && !isNumber(layer[field])) wrong(`"${field}" is a number`);
    for (const field of SWITCHES) if (layer[field] !== undefined && typeof layer[field] !== 'boolean') wrong(`"${field}" is true or false`);
    for (const field of CURVES) if (layer[field] !== undefined && !isNumber(layer[field]) && !(Array.isArray(layer[field]) && isRising(layer[field]) && layer[field].every(isPair))) wrong(`"${field}" is a number or [[when, value], ...] with "when" rising from 0 to 1`);
    if (layer.tint !== undefined && !(Array.isArray(layer.tint) && isRising(layer.tint) && layer.tint.every(key => Array.isArray(key) && /^#?[0-9a-f]{6}$/iu.test(String(key[1]))))) wrong('"tint" is [[when, "rrggbb"], ...] with "when" rising from 0 to 1');
    if (layer.place !== undefined && !PLACES.includes(String(layer.place))) wrong(`"place" is one of ${PLACES.join(', ')}`);
    if (layer.from !== undefined && !(Array.isArray(layer.from) && layer.from.length === 2 && layer.from.every(isSpan))) wrong('"from" is [x, y], each a number or [least, most]');
    if (layer.pivot !== undefined && !isPair(layer.pivot)) wrong('"pivot" is [x, y] from 0 to 1');
    if (isNumber(layer.count) && (layer.count < 1 || layer.count > GAME_EFFECT_LIMITS.count)) wrong(`"count" is from 1 to ${GAME_EFFECT_LIMITS.count}`);
    if (layer.every !== undefined && !(isNumber(layer.every) && layer.every >= 0.005)) wrong('"every" is at least 0.005 seconds');
  });
  if (effect.cues !== undefined && !(Array.isArray(effect.cues) && effect.cues.every(cue => cue && typeof cue.do === 'string'))) faults.push('"cues" is a list of { "do": "shake", ... }');
  return faults;
}

export const gameEffectParts = ({ layers }: GameEffect): string[] => [...new Set(layers.flatMap(layer => layer.art))];
/** It goes on until the game stops it: a trail, a fire, something that flies. */
export const gameEffectGoesOn = ({ layers }: GameEffect): boolean => layers.some(layer => Boolean(layer.every) || (layer.follows === true && layer.life === undefined));

/** GET /api/projects/:id/game/effects/kit: what the command works with. */
export interface GameEffectKitResponse {
  /** Where the game keeps its effects, relative to the project. */
  folder: string;
  /** The code that plays them in this game's engine. Null: there is none for it. */
  player: { file: string; text: string } | null;
  /** The web player as plain JavaScript. The command draws with it. */
  script: string;
  /** The text of every setup. `projectile-hit` belongs to `projectile`. */
  setups: Record<string, string>;
}
export interface GameEffectReport {
  name: string; file: string; ok: boolean; faults: string[];
  /** Parts without a picture, and what to paint for them. */
  missing: { part: string; paint?: string }[];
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
