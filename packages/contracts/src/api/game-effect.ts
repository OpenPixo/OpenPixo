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
export const GAME_EFFECT_LIMITS = { layers: 40, /** With those of the effects it uses. */ whole: 120, count: 200, /** Characters of one look. */ look: 6000 } as const;

const PLACES = ['ground', 'among', 'front'], MESHES = ['card', 'floor', 'wall', 'dome', 'arc', 'beam', 'trail', 'chunk'], NOISES = ['cloud', 'streak', 'cell'], MOMENTS = ['born', 'lands', 'ends'];
const SPANS = ['life', 'size', 'high', 'ring', 'angle', 'rise', 'speed', 'turn', 'spin', 'tilt', 'lean'], CURVES = ['grow', 'wide', 'tall', 'open', 'fade', 'erode', 'heat'];
const NUMBERS = ['at', 'over', 'count', 'every', 'light', 'bright', 'drag', 'gravity', 'bounce', 'swirl', 'pull', 'stir', 'stretch', 'flare', 'sweep', 'band', 'sag', 'points', 'thin', 'split', 'warp', 'edge', 'rim', 'carry', 'keep'];
const SWITCHES = ['follows', 'face', 'flip', 'aimed', 'there', 'breaks'];
/** What a dial can multiply. */
const DIALLED = [...SPANS.filter(key => key !== 'angle'), ...CURVES, ...NUMBERS.filter(key => !['at', 'bounce', 'carry', 'keep'].includes(key))];
/** What a layer may say that takes over another effect. */
const USING = ['name', 'use', 'scale', 'at', 'from', 'of', 'when', 'place'];
export const GAME_EFFECT_LAYER_KEYS: ReadonlySet<string> = new Set(['name', 'look', 'mesh', 'colour', 'art', 'place', 'from', 'noise', 'use', 'scale', 'of', 'when', 'along', 'by', ...SPANS, ...CURVES, ...NUMBERS, ...SWITCHES]);

export type GameEffectMoment = 'born' | 'lands' | 'ends';
export interface GameEffectLayer { name?: string; look?: string; /** Another effect whose layers come in here. */ use?: string; /** The layer whose pieces its own begin at. */ of?: string; when?: GameEffectMoment; along?: string | [number, number, number][]; colour?: string | string[]; art?: string | string[]; every?: number; follows?: boolean; life?: number | [number, number]; [field: string]: unknown }
export interface GameEffect { flat?: number; colours?: Record<string, string[]>; style?: { steps?: number; pixel?: number }; /** What the game may turn while it runs. */ dials?: Record<string, number>; /** Looks of its own, as lines of shader code. */ looks?: Record<string, string | string[]>; layers: GameEffectLayer[]; cues?: { do: string; at?: number; of?: string; when?: GameEffectMoment; [field: string]: unknown }[] }
/** The names that the player knows by itself. */
export interface GameEffectNames { looks: readonly string[]; colours: readonly string[] }

/** Also the name of a painted part: it becomes a file name in every engine. */
export const isGameEffectName = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,47}$/u.test(name);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPair = (value: unknown) => Array.isArray(value) && value.length === 2 && value.every(isNumber);
const isSpan = (value: unknown) => isNumber(value) || isPair(value);
const isRising = (keys: unknown[]) => keys.length > 0 && keys.every((key, i) => Array.isArray(key) && isNumber(key[0]) && (i === 0 || key[0] > (keys[i - 1] as number[])[0]!));
const isRamp = (value: unknown) => Array.isArray(value) && value.length > 0 && value.length <= 6 && value.every(one => /^#?[0-9a-f]{6}$/iu.test(String(one)));

/** What keeps an effect from playing, one sentence each. `whole`: the layers of the effects it uses are in their place. */
export function gameEffectFaults(value: unknown, names: GameEffectNames, whole = false): string[] {
  const effect = value as GameEffect | null;
  if (!effect || typeof effect !== 'object' || !Array.isArray(effect.layers) || !effect.layers.length) return ['It needs "layers", a list with at least one layer'];
  const faults: string[] = [], { flat, colours = {}, style = {}, dials = {}, looks = {} } = effect, named = new Map(effect.layers.flatMap(layer => typeof layer?.name === 'string' && layer.use === undefined ? [[layer.name, layer] as const] : []).reverse());
  const most = whole ? GAME_EFFECT_LIMITS.whole : GAME_EFFECT_LIMITS.layers;
  if (effect.layers.length > most) faults.push(`It has ${effect.layers.length} layers${whole ? ' together with the effects it uses' : ''}. At most ${most} are read`);
  if (flat !== undefined && !(isNumber(flat) && flat >= 0 && flat <= 1)) faults.push('"flat" is a number from 0 to 1');
  if (typeof colours !== 'object' || Array.isArray(colours) || !Object.values(colours).every(isRamp)) faults.push('"colours" is { "name": ["1c0502", "f2600c", "fff3cf"] }, one to six colours from dark to bright');
  if (typeof style !== 'object' || Object.entries(style).some(([key, one]) => !['steps', 'pixel'].includes(key) || !isNumber(one) || one < 0)) faults.push('"style" is { "steps": 6, "pixel": 3 }');
  if (typeof dials !== 'object' || Array.isArray(dials) || !Object.values(dials).every(isNumber)) faults.push('"dials" is { "charge": 0 }: names, and what they are at first');
  if (typeof looks !== 'object' || Array.isArray(looks)) faults.push('"looks" is { "name": ["a line of shader code", ...] }');
  else for (const [name, text] of Object.entries(looks)) { const fault = names.looks.includes(name) ? 'is a look that is there already. Give it another name' : lookFault(text); if (fault) faults.push(`The look "${name}" ${fault}`); }
  const isLook = (name: unknown) => typeof name === 'string' && (names.looks.includes(name) || Object.hasOwn(looks, name)), isDial = (name: string) => Object.hasOwn(dials, name);
  /** What is wrong with where its pieces begin. */
  const beginning = (of: unknown, when: unknown): string | null => {
    if (of === undefined) return when === undefined ? null : '"when" belongs to "of"';
    const from = named.get(String(of));
    if (!from) return `"of" is the "name" of another layer with a look, and there is no "${String(of)}"`;
    if (when !== undefined && !MOMENTS.includes(String(when))) return `"when" is one of ${MOMENTS.join(', ')}`;
    return when === 'lands' && from.bounce === undefined && !from.breaks ? `"${String(of)}" never lands: it needs "bounce" or "breaks"` : null;
  };
  effect.layers.forEach((layer, i) => {
    if (!layer || typeof layer !== 'object') { faults.push(`Layer ${i + 1} is no layer`); return; }
    const who = `Layer ${i + 1}${typeof layer.name === 'string' ? ` (${layer.name})` : ''}`, wrong = (text: string) => faults.push(`${who}: ${text}`);
    const begins = beginning(layer.of, layer.when);
    if (begins) wrong(begins);
    if (layer.use !== undefined) {
      if (!isGameEffectName(layer.use)) wrong('"use" is the name of another effect of this game');
      for (const field of Object.keys(layer)) if (!USING.includes(field)) wrong(`"${field}" does not go with "use". What does: ${USING.slice(2).join(', ')}`);
      if (layer.scale !== undefined && !(isNumber(layer.scale) && layer.scale > 0)) wrong('"scale" is a number above 0');
      if (layer.at !== undefined && !isNumber(layer.at)) wrong('"at" is a number');
      if (layer.from !== undefined && !isPoint(layer.from)) wrong('"from" beside "use" is [x, y, z], three numbers');
      if (layer.place !== undefined && !PLACES.includes(String(layer.place))) wrong(`"place" is one of ${PLACES.join(', ')}`);
      return;
    }
    // A chain of layers that comes back to where it began would never end.
    for (let from = named.get(String(layer.of)), steps = 0; from; from = named.get(String(from.of))) if (from === layer || ++steps > effect.layers.length) { wrong('It begins at its own pieces by way of "of"'); break; }
    if (layer.of !== undefined && layer.when !== undefined && layer.when !== 'born') for (const field of ['every', 'follows']) if (layer[field]) wrong(`"${field}" goes with "when": "born". To begin it there, let it begin at a layer with the look "none", a "life" and "when": "${String(layer.when)}"`);
    if (layer.scale !== undefined) wrong('"scale" belongs to "use"');
    if (layer.along !== undefined && !(typeof layer.along === 'string' ? layer.along : Array.isArray(layer.along) && layer.along.length > 1 && layer.along.every(isPoint))) wrong('"along" is the name of a shape that the game gives, or a line of at least two points [[x, y, z], ...]');
    if (layer.by !== undefined && !isTurned(layer.by, isDial)) wrong(`"by" is { "a name of dials": { "size": [[0, 0.2], [1, 1]] } }, and a dial multiplies ${DIALLED.join(', ')}`);
    if (!isLook(layer.look)) wrong(`"look" is one of ${[...names.looks, ...Object.keys(looks)].join(', ')}`);
    if (typeof layer.colour === 'string' ? !(layer.colour in colours) && !names.colours.includes(layer.colour) : layer.colour !== undefined && !isRamp(layer.colour)) wrong(`"colour" is a name of "colours", one of ${names.colours.join(', ')}, or a list of colours from dark to bright`);
    if (layer.look === 'art' ? ![layer.art].flat().every(isGameEffectName) : layer.art !== undefined) wrong('"art" belongs to the look "art" and names pictures of effects/art without .png, in lowercase letters, numbers, - and _');
    for (const field of Object.keys(layer)) if (!GAME_EFFECT_LAYER_KEYS.has(field)) wrong(`"${field}" is not known`);
    for (const field of SPANS) if (layer[field] !== undefined && !isSpan(layer[field])) wrong(`"${field}" is a number or [least, most]`);
    for (const field of NUMBERS) if (layer[field] !== undefined && !isNumber(layer[field])) wrong(`"${field}" is a number`);
    for (const field of SWITCHES) if (layer[field] !== undefined && typeof layer[field] !== 'boolean') wrong(`"${field}" is true or false`);
    for (const field of CURVES) if (layer[field] !== undefined && !isCurve(layer[field])) wrong(`"${field}" is a number or [[when, value], ...] with "when" rising from 0 to 1`);
    if (layer.place !== undefined && !PLACES.includes(String(layer.place))) wrong(`"place" is one of ${PLACES.join(', ')}`);
    if (layer.mesh !== undefined && !MESHES.includes(String(layer.mesh))) wrong(`"mesh" is one of ${MESHES.join(', ')}`);
    if (layer.from !== undefined && !(Array.isArray(layer.from) && layer.from.length === 3 && layer.from.every(isSpan))) wrong('"from" is [x, y, z], each a number or [least, most]');
    if (layer.noise !== undefined && !isNoise(layer.noise)) wrong(`"noise" is { "kind": one of ${NOISES.join(', ')}, "scale": [x, y], "pan": [x, y], "mix": 0 to 1, "polar": true or false }`);
    if (isNumber(layer.count) && (layer.count < 1 || layer.count > GAME_EFFECT_LIMITS.count)) wrong(`"count" is from 1 to ${GAME_EFFECT_LIMITS.count}`);
    if (layer.every !== undefined && !(isNumber(layer.every) && layer.every >= 0.005)) wrong('"every" is at least 0.005 seconds');
  });
  if (effect.cues !== undefined && !(Array.isArray(effect.cues) && effect.cues.every(cue => cue && typeof cue.do === 'string'))) faults.push('"cues" is a list of { "do": "shake", ... }');
  else for (const cue of effect.cues ?? []) { const begins = beginning(cue.of, cue.when); if (begins) faults.push(`Cue ${cue.do}: ${begins}`); }
  return faults;
}
/** What the text alone shows. Whether it compiles, only a browser can say. */
function lookFault(text: unknown): string | null {
  const lines = [text].flat();
  if (!lines.length || !lines.every(line => typeof line === 'string')) return 'is a list of lines of shader code';
  const code = lines.join('\n').replace(/\/\*[\s\S]*?\*\/|\/\/.*/gu, '');
  if (code.length > GAME_EFFECT_LIMITS.look) return `is longer than ${GAME_EFFECT_LIMITS.look} characters`;
  // It is put into a function of the player, for WebGL and for Godot.
  const bad = /#|\b(?:texture\w*|sampler\w*|uniform|varying|attribute|discard|gl_\w+|COLOR|ALBEDO|void)\b/u.exec(code);
  if (bad) return `uses ${bad[0]}. It is the inside of one function, and noise comes from noise_cloud(), noise_streak() and noise_cell()`;
  let depth = 0;
  for (const sign of code) { if (sign === '{') depth++; else if (sign === '}' && --depth < 0) break; }
  if (depth) return 'has a bracket { or } too many';
  return /\bm\s*[+*/-]?=[^=]/u.test(code) ? null : 'never sets m, how much of it is there';
}
const isPoint = (value: unknown) => Array.isArray(value) && value.length === 3 && value.every(isNumber);
const isCurve = (value: unknown) => isNumber(value) || (Array.isArray(value) && isRising(value) && value.every(isPair));
function isTurned(value: unknown, isDial: (name: string) => boolean): boolean {
  return typeof value === 'object' && value !== null && Object.entries(value).every(([dial, keys]) => isDial(dial) && typeof keys === 'object' && keys !== null && Object.entries(keys).every(([key, one]) => DIALLED.includes(key) && isCurve(one)));
}
function isNoise(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { kind, scale, pan, mix, polar, ...rest } = value as Record<string, unknown>;
  return !Object.keys(rest).length && (kind === undefined || NOISES.includes(String(kind))) && [scale, pan].every(one => one === undefined || isPair(one)) && (mix === undefined || isNumber(mix)) && (polar === undefined || typeof polar === 'boolean');
}

/** The painted parts. Most effects have none. */
export const gameEffectParts = ({ layers }: GameEffect): string[] => [...new Set(layers.flatMap(layer => layer.art ?? []))];
/** The effects whose layers it takes over. */
export const gameEffectUses = ({ layers }: GameEffect): string[] => [...new Set(layers.flatMap(layer => layer.use ?? []))];
/** The shapes that the game has to give it, and which of them are blades with a trail. */
export const gameEffectShapes = ({ layers }: GameEffect): { name: string; trail: boolean }[] => [...new Set(layers.flatMap(layer => typeof layer.along === 'string' ? layer.along : []))].map(name => ({ name, trail: layers.some(layer => layer.along === name && layer.mesh === 'trail') }));
/** It goes on until the game stops it: a trail, a fire, something that flies. */
export const gameEffectGoesOn = ({ layers }: GameEffect): boolean => layers.some(layer => layer.of === undefined && (Boolean(layer.every) || (layer.follows === true && layer.life === undefined)));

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
  /** What it points at. */
  to?: [x: number, y: number];
  /** From where to where each dial is turned, one after the other. */
  dials?: Record<string, [from: number, to: number]>;
}
export interface GameEffectDrawing { /** Base64 JPEG: up to 12 moments. */ image: string; seconds: number; most: number; size: [width: number, height: number] }
/** `drawing` is null where no browser is installed that can draw it, and where a look of the effect has `faults`. */
export interface GameEffectDrawResponse { drawing: GameEffectDrawing | null; faults: string[] }

export interface GameEffectReport {
  name: string; file: string; ok: boolean; faults: string[];
  /** Painted parts without a picture. */
  missing: string[];
  /** The picture to look at, relative to the project. */
  drawing?: string;
  seconds?: number; most?: number; size?: [width: number, height: number];
  /** How its dials were turned in the drawing. */
  dials?: Record<string, [from: number, to: number]>;
  /** What the game has to give it, and what stood in for it in the drawing. */
  shapes?: { name: string; trail: boolean }[];
}
export interface GameEffectResult {
  effects: GameEffectReport[];
  /** Files that this call wrote. */
  written?: string[];
  player?: { file: string; state: 'installed' | 'current' | 'changed' };
  setups?: string[];
  notes?: string[];
}
