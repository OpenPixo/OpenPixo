import type { GamePlaytestStep } from './game-project.js';
import { gameGenreId } from './game-setup.js';

/** A named observation of actual gameplay. Names are unique within a recording. */
export interface GameSnapshot {
  step: string;
  state: Record<string, unknown>;
}

type Scalar = number | string | boolean | null;

export interface GameAssertion {
  step: string;
  /** Dot-separated own fields of state, including numeric array indices. */
  path: string;
  op: 'eq' | 'gt' | 'gte' | 'lt' | 'lte' | 'increased' | 'decreased' | 'same';
  /** Literal operand for eq, gt, gte, lt and lte. */
  value?: Scalar;
  /** Earlier snapshot for the same path. 'same' also compares arrays and plain JSON objects. */
  from?: string;
}

export interface GameAssertionReport {
  ok: boolean;
  checks: { step: string; path: string; ok: boolean; message: string }[];
}

export const GAME_ASSERTION_LIMITS = {
  snapshots: 256, assertions: 128, step: 64, path: 160, text: 512,
  /** Runtime capture hosts bound each serialized snapshot before retaining its state. */
  snapshotBytes: 16_384,
} as const;

const positive = (step: string, path: string): GameAssertion => ({ step, path, op: 'gt', value: 0 });
const nonnegative = (step: string, path: string): GameAssertion => ({ step, path, op: 'gte', value: 0 });
const equal = (step: string, path: string, value: Scalar): GameAssertion => ({ step, path, op: 'eq', value });
const increased = (step: string, path: string, from: string): GameAssertion => ({ step, path, op: 'increased', from });
const decreased = (step: string, path: string, from: string): GameAssertion => ({ step, path, op: 'decreased', from });
const same = (step: string, path: string, from: string): GameAssertion => ({ step, path, op: 'same', from });

const actionLoop = [
  positive('move', 'distance'), positive('cast', 'casts'), positive('collect', 'kills'), positive('collect', 'collected'),
  positive('equip', 'equipped'), increased('equip', 'power', 'collect'), increased('exit', 'room', 'equip'),
];

/** The steps and state fields a project should record for each built-in loop. */
const farmFields = ['day', 'coins', 'harvested', 'inventory', 'fields'];
const farmControls = new Map([['save', 's'], ['reset', 'r'], ['reload', 'l']]);
const presets = {
  'survival-craft': [
    positive('gather', 'wood'), decreased('craft', 'wood', 'gather'), positive('craft', 'kits'),
    decreased('build', 'kits', 'craft'), positive('build', 'shelters'), positive('forage', 'food'),
    decreased('eat', 'food', 'forage'), increased('eat', 'satiety', 'forage'),
    positive('sleep', 'nights'), positive('sleep', 'hp'), positive('sleep', 'shelters'),
  ],
  platformer: [
    positive('strike', 'hits'), positive('strike', 'enemyHp'), increased('combo', 'hits', 'strike'),
    equal('combo', 'enemyHp', 0), positive('combo', 'kills'), positive('jump', 'jumps'),
    equal('jump', 'grounded', false), increased('move', 'x', 'jump'),
  ],
  'life-sim': [
    positive('plant', 'planted'), nonnegative('plant', 'day'), increased('sleep', 'day', 'plant'),
    positive('harvest', 'harvested'), nonnegative('harvest', 'coins'), increased('sell', 'coins', 'harvest'),
    same('sell', 'day', 'sleep'), decreased('sell', 'harvested', 'harvest'), nonnegative('sell', 'harvested'),
    nonnegative('sell', 'inventory.0.harvest'), nonnegative('sell', 'fields.length'), nonnegative('sell', 'saves'),
    increased('save', 'saves', 'sell'), nonnegative('save', 'loads'),
    ...farmFields.map(path => same('save', path, 'sell')),
    // A sale checkpoint is an undo, not a storage read. Restart must disturb the saved game.
    decreased('reset', 'day', 'save'), same('reset', 'loads', 'save'), increased('reload', 'loads', 'reset'),
    ...farmFields.map(path => same('reload', path, 'save')),
  ],
  deckbuilder: [
    positive('draw', 'hand'), nonnegative('play', 'hand'), decreased('play', 'hand', 'draw'),
    positive('discard', 'discarded'), positive('discard', 'coins'),
    nonnegative('purchase', 'coins'), decreased('purchase', 'coins', 'discard'),
    nonnegative('purchase', 'round'), increased('next-round', 'round', 'purchase'),
  ],
  'tower-defense': [
    positive('build', 'towers'), nonnegative('build', 'wave'), positive('target', 'targets'),
    positive('clear', 'kills'), increased('clear', 'wave', 'build'),
  ],
  survivors: [
    nonnegative('start', 'level'), nonnegative('start', 'wave'), positive('kill', 'kills'),
    increased('upgrade', 'level', 'start'), increased('next-wave', 'wave', 'start'),
  ],
  'turn-based-rpg': [
    positive('encounter', 'enemyHp'), nonnegative('ability', 'enemyHp'), decreased('ability', 'enemyHp', 'encounter'),
    equal('victory', 'enemyHp', 0),
  ],
  'action-rpg': actionLoop,
  roguelike: [
    ...actionLoop, increased('exit', 'meta', 'equip'), equal('exit', 'phase', 'upgrade'),
    increased('upgrade', 'power', 'exit'), equal('upgrade', 'phase', 'playing'),
  ],
  tactics: [
    nonnegative('start', 'turn'), positive('move', 'distance'), increased('enemy-turn', 'turn', 'start'),
    positive('resolve', 'actions'),
  ],
  management: [
    positive('produce', 'stock'), nonnegative('produce', 'coins'), nonnegative('sell', 'stock'),
    decreased('sell', 'stock', 'produce'), increased('sell', 'coins', 'produce'),
    nonnegative('reinvest', 'coins'), decreased('reinvest', 'coins', 'sell'), positive('reinvest', 'capacity'),
  ],
  'visual-novel': [
    positive('choose', 'choice'), positive('branch', 'branch'), same('save', 'branch', 'branch'),
    same('reload', 'branch', 'save'), increased('reload', 'reloads', 'save'), equal('ending', 'ended', true),
  ],
  'city-builder': [
    positive('build', 'buildings'), equal('connect', 'connected', true), nonnegative('connect', 'population'),
    increased('simulate', 'population', 'connect'), same('inspect', 'population', 'simulate'),
  ],
  rhythm: [
    positive('play', 'notes'), { step: 'measure', path: 'accuracy', op: 'gte', value: 0.8 },
    { step: 'measure', path: 'accuracy', op: 'lte', value: 1 }, nonnegative('measure', 'latencyMs'),
    { step: 'measure', path: 'latencyMs', op: 'lte', value: 100 },
  ],
  multiplayer: [
    equal('join', 'connected', true), equal('synchronize', 'synced', true), equal('disconnect', 'connected', false),
    equal('recover', 'connected', true), equal('recover', 'synced', true),
  ],
  exploration: [positive('move', 'distance'), positive('interact', 'interactions')],
  racing: [nonnegative('start', 'lap'), positive('checkpoint', 'checkpoints'), increased('finish', 'lap', 'start')],
} satisfies Record<string, GameAssertion[]>;

export const GAME_ASSERTION_GENRES = Object.keys(presets) as readonly (keyof typeof presets)[];

const aliases = new Map<string, keyof typeof presets>([
  ['farming', 'life-sim'], ['rpg', 'turn-based-rpg'], ['hack-slash', 'action-rpg'],
  ['tactical-rpg', 'tactics'], ['horror', 'exploration'], ['first-person-3d', 'exploration'],
  ['third-person-3d', 'exploration'], ['online-coop', 'multiplayer'], ['online-pvp', 'multiplayer'],
]);

function assertionGenre(genre?: string): keyof typeof presets | undefined {
  if (typeof genre !== 'string') return undefined;
  const id = gameGenreId(genre) ?? genre.trim().toLowerCase();
  return aliases.get(id) ?? GAME_ASSERTION_GENRES.find(name => name === id);
}

/** Returns independent editable checks. A custom genre needs explicit assertions. */
export function gameAssertionsFor(genre?: string): GameAssertion[] {
  const key = assertionGenre(genre);
  return key ? presets[key].map(check => ({ ...check })) : [];
}

const playableStarters = new Set<keyof typeof presets>([
  'survival-craft', 'platformer',
  'life-sim', 'deckbuilder', 'tower-defense', 'turn-based-rpg', 'tactics', 'management', 'action-rpg', 'roguelike',
]);

/** Optional input example for a fresh Phaser starter with its default rules and bindings. */
export function gameStarterPlaytest(genre: string): { script: GamePlaytestStep[]; durationMs: number } | undefined {
  const key = assertionGenre(genre);
  if (!key || !playableStarters.has(key)) return undefined;
  if (key === 'platformer') {
    return { durationMs: 5000, script: [
      { wait: 900 }, { key: 'j', press: true }, { wait: 180 }, { capture: 'strike' },
      { key: 'j', press: true }, { wait: 120 }, { capture: 'combo' },
      { key: 'Space', press: true }, { wait: 100 }, { capture: 'jump' },
      { key: 'd', press: true, holdMs: 320 }, { capture: 'move' },
    ] };
  }
  const realtime = key === 'action-rpg' || key === 'roguelike';
  const script: GamePlaytestStep[] = [{ wait: realtime ? 1000 : 650 }];
  for (const capture of new Set(presets[key].map(check => check.step))) {
    // Allow real-time movement to finish before issuing the next action.
    const wait = realtime ? (capture === 'move' ? 500 : 250) : 140;
    const control = key === 'life-sim' ? farmControls.get(capture) : undefined;
    script.push({ key: control ?? 'Enter', press: true }, { wait }, { capture });
  }
  return { script, durationMs: 5000 };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validName(name: unknown, limit: number = GAME_ASSERTION_LIMITS.step): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= limit && name.trim() === name
    && !/[\x00-\x1f\x7f]/u.test(name);
}

function scalar(value: unknown): value is Scalar {
  return value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    || (typeof value === 'string' && value.length <= GAME_ASSERTION_LIMITS.text);
}

export function isGameSnapshot(value: unknown): value is GameSnapshot {
  return record(value) && validName(value.step) && record(value.state);
}

export function isGameAssertion(value: unknown): value is GameAssertion {
  if (!record(value) || !validName(value.step) || !validName(value.path, GAME_ASSERTION_LIMITS.path)) return false;
  if (Object.keys(value).some(key => !['step', 'path', 'op', 'value', 'from'].includes(key))) return false;
  if (value.path.split('.').some(key => !key || ['__proto__', 'constructor', 'prototype'].includes(key))) return false;
  switch (value.op) {
    case 'increased': case 'decreased': case 'same':
      return validName(value.from) && value.from !== value.step && !Object.hasOwn(value, 'value');
    case 'eq':
      return scalar(value.value) && !Object.hasOwn(value, 'from');
    case 'gt': case 'gte': case 'lt': case 'lte':
      return typeof value.value === 'number' && Number.isFinite(value.value) && !Object.hasOwn(value, 'from');
    default:
      return false;
  }
}

/** Only read data fields. Never evaluate project expressions or follow inherited properties. */
export function gameStateValue(state: GameSnapshot['state'], path: string): unknown {
  let current: unknown = state;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = Object.getOwnPropertyDescriptor(current, key)?.value;
  }
  return current;
}

// Compare bounded JSON data without invoking getters or toJSON on game objects.
function sameData(actual: unknown, expected: unknown): boolean {
  let remaining: number = GAME_ASSERTION_LIMITS.snapshotBytes;
  function equalData(a: unknown, b: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 32) return false;
    if (scalar(a)) return a === b;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length > remaining) return false;
      if (Object.keys(a).length !== a.length || Object.keys(b).length !== b.length) return false;
    } else if (![a, b].every(item => [null, Object.prototype].includes(Object.getPrototypeOf(item)))) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key =>
      equalData(Object.getOwnPropertyDescriptor(a, key)?.value, Object.getOwnPropertyDescriptor(b, key)?.value, depth + 1));
  }
  return equalData(actual, expected, 0);
}

function compare(actual: unknown, op: GameAssertion['op'], expected: unknown): boolean {
  if (op === 'same') return sameData(actual, expected);
  if (!scalar(actual) || !scalar(expected)) return false;
  if (op === 'eq') return actual === expected;
  if (typeof actual !== 'number' || typeof expected !== 'number') return false;
  switch (op) {
    case 'increased': case 'gt': return actual > expected;
    case 'decreased': case 'lt': return actual < expected;
    case 'gte': return actual >= expected;
    case 'lte': return actual <= expected;
  }
}

function invalid(message: string): GameAssertionReport {
  return { ok: false, checks: [{ step: '', path: '', ok: false, message }] };
}

/**
 * The assertions specify the expected order. Multiple checks can share one step.
 * A recording can have extra steps, but cannot repeat a name or skip a required step.
 * The report contains no raw project state.
 */
export function evaluateGameAssertions(snapshots: readonly GameSnapshot[], assertions: readonly GameAssertion[]): GameAssertionReport {
  if (!Array.isArray(assertions) || !assertions.length || assertions.length > GAME_ASSERTION_LIMITS.assertions) {
    return invalid('Supply between 1 and ' + GAME_ASSERTION_LIMITS.assertions + ' assertions.');
  }
  if (!Array.isArray(snapshots) || snapshots.length > GAME_ASSERTION_LIMITS.snapshots) {
    return invalid('Supply up to ' + GAME_ASSERTION_LIMITS.snapshots + ' snapshots.');
  }
  const byStep = new Map<string, { index: number; state: GameSnapshot['state'] }>();
  for (const [index, snapshot] of snapshots.entries()) {
    if (!isGameSnapshot(snapshot)) return invalid('Invalid snapshot at index ' + index + '.');
    if (byStep.has(snapshot.step)) return invalid('Duplicate snapshot for step ' + snapshot.step + '.');
    byStep.set(snapshot.step, { index, state: snapshot.state });
  }

  let lastIndex = -1;
  const checks: GameAssertionReport['checks'] = [];
  for (const [index, assertion] of assertions.entries()) {
    if (!isGameAssertion(assertion)) return invalid('Invalid assertion at index ' + index + '.');
    const { step, path, op, value, from } = assertion;
    const observed = byStep.get(step);
    let message: string;
    if (!observed) message = 'Missing snapshot.';
    else if (observed.index < lastIndex) message = 'Snapshot is out of order.';
    else {
      lastIndex = observed.index;
      const actual = gameStateValue(observed.state, path);
      const earlier = from ? byStep.get(from) : undefined;
      const operand = earlier ? gameStateValue(earlier.state, path) : value;
      if (actual === undefined) message = 'Missing or invalid state field.';
      else if (from && (!earlier || earlier.index >= observed.index)) message = 'Expected an earlier snapshot for ' + from + '.';
      else if (operand === undefined) message = 'Missing or invalid state field at ' + from + '.';
      else if (!compare(actual, op, operand)) message = 'Expected ' + op + ' ' + (from ?? JSON.stringify(value)) + '.';
      else message = '';
    }
    checks.push({ step, path, ok: !message, message });
  }
  return { ok: checks.every(check => check.ok), checks };
}
