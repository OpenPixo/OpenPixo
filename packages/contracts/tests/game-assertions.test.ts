import { expect, it } from 'vitest';
import {
  GAME_ASSERTION_GENRES, GAME_ASSERTION_LIMITS, evaluateGameAssertions, gameAssertionsFor, gameStarterPlaytest, isGameAssertion,
  isGameSnapshot, type GameAssertion, type GameSnapshot,
} from '../src/api/game-assertions.js';
import { GAME_GENRE_VALUES } from '../src/api/game-setup.js';
import { parseGamePlaytestRequest } from '../src/api/game-project.js';

const action = {
  move: { distance: 1 }, cast: { casts: 1 }, collect: { kills: 1, collected: 1, power: 4 },
  equip: { equipped: 1, power: 6, room: 1 }, exit: { room: 2 },
};

const sold = { day: 3, coins: 8, harvested: 1, inventory: [{ id: 'herb', harvest: 1 }, { id: 'berry', harvest: 0 }], fields: [] };
const recordings: Record<(typeof GAME_ASSERTION_GENRES)[number], Record<string, GameSnapshot['state']>> = {
  'survival-craft': {
    gather: { wood: 3 }, craft: { wood: 1, kits: 1 }, build: { kits: 0, shelters: 1 },
    forage: { food: 2, satiety: 3 }, eat: { food: 1, satiety: 6 }, sleep: { nights: 1, hp: 10, shelters: 1 },
  },
  platformer: {
    strike: { hits: 1, enemyHp: 2 }, combo: { hits: 2, enemyHp: 0, kills: 1 },
    jump: { jumps: 1, grounded: false, x: 158 }, move: { x: 230 },
  },
  'life-sim': {
    plant: { day: 2, planted: 1 }, sleep: { day: 3 }, harvest: { harvested: 2, coins: 3 },
    sell: { ...sold, saves: 0 }, save: { ...sold, saves: 1, loads: 0 }, reset: { day: 1, loads: 0 },
    reload: { ...structuredClone(sold), loads: 1 },
  },
  deckbuilder: {
    draw: { hand: 4 }, play: { hand: 3 }, discard: { discarded: 1, coins: 6 },
    purchase: { coins: 0, round: 1 }, 'next-round': { round: 2 },
  },
  'tower-defense': { build: { towers: 1, wave: 0 }, target: { targets: 2 }, clear: { kills: 2, wave: 1 } },
  survivors: { start: { level: 1, wave: 1 }, kill: { kills: 3 }, upgrade: { level: 2 }, 'next-wave': { wave: 2 } },
  'turn-based-rpg': { encounter: { enemyHp: 20 }, ability: { enemyHp: 5 }, victory: { enemyHp: 0 } },
  'action-rpg': action,
  roguelike: {
    ...action, equip: { ...action.equip, meta: 0 }, exit: { ...action.exit, meta: 1, phase: 'upgrade', power: 6 },
    upgrade: { phase: 'playing', power: 7 },
  },
  tactics: { start: { turn: 1 }, move: { distance: 4 }, 'enemy-turn': { turn: 2 }, resolve: { actions: 1 } },
  management: { produce: { stock: 8, coins: 0 }, sell: { stock: 2, coins: 12 }, reinvest: { coins: 6, capacity: 2 } },
  'visual-novel': { choose: { choice: 1 }, branch: { branch: 2 }, save: { branch: 2, reloads: 0 }, reload: { branch: 2, reloads: 1 }, ending: { ended: true } },
  'city-builder': { build: { buildings: 1 }, connect: { connected: true, population: 0 }, simulate: { population: 4 }, inspect: { population: 4 } },
  rhythm: { play: { notes: 15 }, measure: { accuracy: 0.8, latencyMs: 100 } },
  multiplayer: { join: { connected: true }, synchronize: { synced: true }, disconnect: { connected: false }, recover: { connected: true, synced: true } },
  exploration: { move: { distance: 1.2 }, interact: { interactions: 1 } },
  racing: { start: { lap: 0 }, checkpoint: { checkpoints: 2 }, finish: { lap: 1 } },
};

function snapshots(recording: Record<string, GameSnapshot['state']>): GameSnapshot[] {
  return Object.entries(recording).map(([step, state]) => ({ step, state }));
}

it.each(GAME_ASSERTION_GENRES)('checks the complete %s loop in order and requires every field', genre => {
  const checks = gameAssertionsFor(genre);
  const steps = snapshots(recordings[genre]);
  expect(checks.length).toBeGreaterThan(0);
  expect(evaluateGameAssertions(steps, checks).ok).toBe(true);
  expect(evaluateGameAssertions([...steps].reverse(), checks).ok).toBe(false);
  for (const current of steps) {
    expect(evaluateGameAssertions(steps.filter(step => step !== current), checks).ok).toBe(false);
    for (const field of Object.keys(current.state)) {
      const missing = steps.map(snapshot => snapshot === current ? { ...current, state: { ...current.state, [field]: undefined } } : snapshot);
      expect(evaluateGameAssertions(missing, checks).ok, current.step + '.' + field).toBe(false);
    }
  }
});

it('recognizes stored settings and returns independent copies for editing', () => {
  for (const [id, stored] of Object.entries(GAME_GENRE_VALUES)) {
    expect(gameAssertionsFor(stored)).toEqual(gameAssertionsFor(id));
  }
  const original = gameAssertionsFor('life-sim');
  const draft = gameAssertionsFor('farming');
  expect(draft).toEqual(original);
  draft[0]!.path = 'seeds';
  expect(gameAssertionsFor('life-sim')).toEqual(original);
  expect(gameAssertionsFor('online-coop')).toEqual(gameAssertionsFor('multiplayer'));
  expect(gameAssertionsFor('hack-slash')).toEqual(gameAssertionsFor('action-rpg'));
  expect(evaluateGameAssertions(snapshots(recordings['turn-based-rpg']), gameAssertionsFor('action-rpg')).ok).toBe(false);
  expect(evaluateGameAssertions(snapshots(action), gameAssertionsFor('roguelike')).ok).toBe(false);
  expect(gameAssertionsFor('first-person-3d')).toEqual(gameAssertionsFor('exploration'));
  for (const genre of [undefined, ' ', 'constructor', 'my custom farming game']) {
    expect(gameAssertionsFor(genre)).toEqual([]);
    expect(evaluateGameAssertions([], gameAssertionsFor(genre)).ok).toBe(false);
  }
});

it.each([
  ['life-sim', 'reload', 'coins', 3], ['deckbuilder', 'purchase', 'coins', 6],
  ['life-sim', 'save', 'saves', 0], ['life-sim', 'reset', 'day', 3],
  ['life-sim', 'reload', 'loads', 0], ['life-sim', 'reload', 'day', 99],
  ['life-sim', 'reload', 'fields', [{ id: 'herb', daysLeft: 1 }]],
  ['life-sim', 'reload', 'inventory', [{ id: 'herb', harvest: 1 }, { id: 'root', harvest: 0 }]],
  ['visual-novel', 'reload', 'reloads', 0],
  ['tower-defense', 'clear', 'kills', 0], ['survivors', 'upgrade', 'level', 1],
  ['turn-based-rpg', 'ability', 'enemyHp', 20], ['tactics', 'enemy-turn', 'turn', 1],
  ['action-rpg', 'collect', 'collected', 0], ['action-rpg', 'equip', 'power', 4],
  ['action-rpg', 'exit', 'room', 1], ['roguelike', 'exit', 'meta', 0], ['roguelike', 'exit', 'phase', 'playing'],
  ['roguelike', 'upgrade', 'power', 6], ['roguelike', 'upgrade', 'phase', 'upgrade'],
  ['management', 'sell', 'stock', 8], ['visual-novel', 'reload', 'branch', 1],
  ['city-builder', 'simulate', 'population', 0], ['rhythm', 'measure', 'accuracy', 80],
  ['rhythm', 'measure', 'latencyMs', -5], ['rhythm', 'measure', 'latencyMs', 101],
  ['multiplayer', 'recover', 'synced', false], ['exploration', 'move', 'distance', 0],
  ['racing', 'finish', 'lap', 0],
] as const)('identifies a wrong %s outcome at %s.%s (%s)', (genre, step, path, actual) => {
  const steps = snapshots(recordings[genre]).map(s => s.step === step ? { step, state: { ...s.state, [path]: actual } } : s);
  const report = evaluateGameAssertions(steps, gameAssertionsFor(genre));
  expect(report.ok).toBe(false);
  expect(report.checks).toContainEqual({ step, path, ok: false, message: expect.any(String) });
});

it.each([
  'life-sim', 'deckbuilder', 'tower-defense', 'turn-based-rpg', 'tactics', 'management', 'action-rpg', 'roguelike',
  'survival-craft', 'platformer',
] as const)('replays the %s starter with one input per ordered capture within the request limits', genre => {
  const example = gameStarterPlaytest(genre);
  expect(example).toBeDefined();
  const parsed = parseGamePlaytestRequest({ ...example, assertGenre: genre });
  const labels = Object.keys(recordings[genre]);
  expect(parsed.script.filter(s => 'capture' in s)).toEqual(labels.map(capture => ({ capture })));
  expect(parsed.script.filter(s => 'key' in s)).toHaveLength(labels.length);
  const keys = genre === 'life-sim' ? ['Enter', 'Enter', 'Enter', 'Enter', 's', 'r', 'l']
    : genre === 'platformer' ? ['j', 'j', 'Space', 'd'] : labels.map(() => 'Enter');
  expect(parsed.script.filter(s => 'key' in s)).toMatchObject(keys.map(key => ({ key, press: true })));
  example!.script.length = 0;
  expect(gameStarterPlaytest(genre)!.script.length).toBeGreaterThan(0);
});

it('resolves familiar starter names and leaves custom controls up to the project', () => {
  expect(gameStarterPlaytest('hack and slash')).toEqual(gameStarterPlaytest('action-rpg'));
  expect(gameStarterPlaytest('farming simulator')).toEqual(gameStarterPlaytest('life-sim'));
  for (const genre of ['survivors', 'visual-novel', 'rhythm', 'exploration', 'custom', 'constructor']) {
    expect(gameStarterPlaytest(genre)).toBeUndefined();
  }
});

it('supports custom nested paths and comparisons without emitting project state', () => {
  const steps = snapshots({
    before: { inventory: [{ gems: 1 }], name: 'private player name' }, extra: {},
    after: { inventory: [{ gems: 2 }], name: 'private player name', error: null, mode: 'playing' },
  });
  const report = evaluateGameAssertions(steps, [
    { step: 'after', path: 'inventory.0.gems', op: 'increased', from: 'before' },
    { step: 'after', path: 'inventory.0.gems', op: 'lt', value: 3 },
    { step: 'after', path: 'name', op: 'same', from: 'before' },
    { step: 'after', path: 'error', op: 'eq', value: null },
    { step: 'after', path: 'mode', op: 'eq', value: 'playing' },
  ]);
  expect(report.ok).toBe(true);
  expect(JSON.stringify(report)).not.toContain('private player name');
});

it('fails closed for absent anchors, malformed traces, duplicate or future observations', () => {
  const changes: GameAssertion[] = [{ step: 'after', path: 'count', op: 'increased', from: 'before' }];
  const before = { step: 'before', state: { count: 1 } };
  const after = { step: 'after', state: { count: 3 } };
  for (const steps of [[], [after], [after, before], [before, before, after], [before, { step: 'after', state: null }]]) {
    expect(evaluateGameAssertions(steps as GameSnapshot[], changes).ok).toBe(false);
  }
  expect(evaluateGameAssertions([before, after], changes).ok).toBe(true);
  expect(evaluateGameAssertions([before, after], Array(GAME_ASSERTION_LIMITS.assertions + 1).fill(changes[0])).ok).toBe(false);
  expect(evaluateGameAssertions(Array(GAME_ASSERTION_LIMITS.snapshots + 1).fill(after), changes).ok).toBe(false);
  expect(isGameSnapshot({ step: 'test', state: [] })).toBe(false);
});

it('compares nested JSON by value and fails closed for getters and cycles', () => {
  const check = (a: unknown, b: unknown) => evaluateGameAssertions(snapshots({ a: { a }, b: { a: b } }),
    [{ step: 'b', path: 'a', op: 'same', from: 'a' }]).ok;
  expect(check([{ x: 1, y: 2 }], [{ y: 2, x: 1 }])).toBe(true);
  expect(check([], {})).toBe(false);
  const unsafe = { get item() { throw new Error('do not read'); } };
  expect(check(unsafe, unsafe)).toBe(false);
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  expect(check(cyclic, cyclic)).toBe(false);
});

it('rejects invalid operands, inherited fields and accessor paths without running code', () => {
  const check = { step: 'a', path: 'score', op: 'gte', value: 1 } as const;
  for (const assertion of [
    null, {}, { ...check, path: 'a..b' }, { ...check, path: 'a.__proto__' }, { ...check, path: 'constructor.name' },
    { ...check, step: ' ' }, { ...check, value: Infinity }, { ...check, value: '1' }, { ...check, op: 'arbitrary' },
    { ...check, from: 'x' }, { step: 'a', path: 'score', op: 'same', from: 'a' },
  ]) {
    expect(isGameAssertion(assertion)).toBe(false);
    expect(evaluateGameAssertions([], [assertion as GameAssertion]).ok).toBe(false);
  }
  for (const state of [
    { score: '2' }, { score: true }, { score: Infinity }, { score: NaN }, Object.create({ score: 10 }),
    { get score() { throw new Error('accessor should never run'); } },
  ]) {
    expect(evaluateGameAssertions([{ step: 'a', state }], [check]).ok).toBe(false);
  }
});
