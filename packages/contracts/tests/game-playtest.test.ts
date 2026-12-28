import { describe, expect, it } from 'vitest';
import { parseGamePlaytestRequest, gamePlaytestFps } from '../src/api/game-project.js';
import { GAME_ASSERTION_GENRES, GAME_ASSERTION_LIMITS, gameAssertionsFor } from '../src/api/game-assertions.js';

describe('bounded game playtest input', () => {
  it('accepts the documented script and normalizes defaults', () => {
    expect(parseGamePlaytestRequest({ script: [{ wait: 500 }, { key: 'ArrowRight', down: true },
      { key: 'Space', press: true, holdMs: 120 }, { click: [20, 40] }, { capture: 'after-jump' }] }))
      .toMatchObject({ durationMs: 5000, captureIntervalMs: 1000, script: expect.any(Array) });
  });
  // A 30-second playtest used to take a periodic frame every second, up to the 24-frame cap.
  it('spreads about six periodic frames over a longer playtest unless an interval is given', () => {
    expect(parseGamePlaytestRequest({ durationMs: 30_000 }).captureIntervalMs).toBe(5000);
    expect(parseGamePlaytestRequest({ durationMs: 8000 }).captureIntervalMs).toBe(1334);
    expect(parseGamePlaytestRequest({ durationMs: 2000 }).captureIntervalMs).toBe(1000);
    expect(parseGamePlaytestRequest({ durationMs: 30_000, captureIntervalMs: 500 }).captureIntervalMs).toBe(500);
  });
  it.each([
    { durationMs: 30_001 }, { durationMs: -1 }, { durationMs: Infinity },
    { captureIntervalMs: 0 }, { script: [{ wait: 5001 }], durationMs: 5000 },
    { script: [{ key: 'Space', down: true, press: true }] },
    { script: [{ key: 'Space', press: true, holdMs: -1 }] },
    { script: [{ click: [-1, 20] }] }, { script: [{ click: [1280, 20] }] },
    { script: [{ wait: 1, capture: 'mixed' }] }, { script: [{ capture: '../outside' }] },
    { script: Array.from({ length: 129 }, () => ({ wait: 0 })) }, { script: [{ key: 'unknown', down: true }] },
  ])('rejects unsafe or ambiguous input %j', input => {
    expect(() => parseGamePlaytestRequest(input)).toThrow();
  });
  // A builder copied the key codes from its own game and got "Invalid game playtest input script or limits".
  it('takes the key codes a web game uses in its own code', () => {
    expect(parseGamePlaytestRequest({ script: [{ key: 'KeyD', press: true, holdMs: 180 }, { key: 'Digit1', down: true }, { key: 'Digit1', down: false }] }).script)
      .toEqual([{ key: 'd', press: true, holdMs: 180 }, { key: '1', down: true }, { key: '1', down: false }]);
  });
  it.each([
    [{ script: [{ wait: 10 }, { key: 'F5', press: true }] }, /^Step 2 of the playtest script, \{"key":"F5","press":true\}: .*a letter, a digit, ArrowLeft/],
    [{ script: [{ press: 'Space' }] }, /^Step 1 .*: use one of \{"wait":500\}.*"capture":"name"/],
    [{ script: [{ key: 'Space' }] }, /^Step 1 .*: use one of /],
    [{ script: [{ click: [1300, 20] }] }, /^Step 1 .*: .* inside the 1280x720 window/],
    [{ script: [{ click: [500, 20] }], viewport: { width: 400, height: 800 } }, /inside the 400x800 window/],
    [{ script: [{ mouseUp: [1, 1] }] }, /^Step 1 .*: .*no mouseDown before it/],
    [{ script: [{ mouseDown: [1, 1] }, { click: [2, 2] }] }, /^Step 2 .*: .*still down/],
    [{ script: [{ key: 'Space', press: true, holdMs: 6000 }], durationMs: 9000 }, /^Step 1 .*: .*0 to 5000/],
    [{ script: [{ capture: 'after jump' }] }, /^Step 1 .*: .*letters, digits, _ and -/],
    [{ script: [{ wait: 4000 }, { wait: 1500 }], durationMs: 5000 }, /waits and holds add up to 5\.5 s, longer than the playtest \(5 s\)/],
    [{ script: Array.from({ length: 24 }, (_, i) => ({ capture: 'c' + i })) }, /up to 23 named captures/],
    [{ script: Array.from({ length: 129 }, () => ({ wait: 0 })) }, /up to 128 steps/],
    [{ script: { wait: 5 } }, /script is a list of steps/],
    [{ scrip: [] }, /does not know "scrip"/],
  ])('says which part of %j is wrong and what to write instead', (input, message) => {
    expect(() => parseGamePlaytestRequest(input)).toThrow(message);
  });
  it('quotes a long step only in part', () => {
    expect(() => parseGamePlaytestRequest({ script: [{ key: 'x'.repeat(5000), press: true }] })).toThrow(/^Step 1 .{1,400}$/);
  });
  it('accepts mouse move, hold and drag steps and normalizes the drag duration', () => {
    const parsed = parseGamePlaytestRequest({ script: [{ move: [10, 20] }, { mouseDown: [10, 20] }, { move: [30, 40] }, { mouseUp: [30, 40] },
      { drag: { from: [0, 0], to: [1279, 719] } }, { drag: { from: [5, 5], to: [6, 6], durationMs: 0 } }] });
    expect(parsed.script).toEqual([{ move: [10, 20] }, { mouseDown: [10, 20] }, { move: [30, 40] }, { mouseUp: [30, 40] },
      { drag: { from: [0, 0], to: [1279, 719], durationMs: 300 } }, { drag: { from: [5, 5], to: [6, 6], durationMs: 0 } }]);
  });
  // 堕天, 2026-12-29: a game that attacks with the right button could not be played by a replay.
  it('takes the right mouse button for a click and a hold, beside a held left one', () => {
    const script = [{ mouseDown: [1, 1] }, { click: [2, 2], button: 'right' }, { mouseUp: [1, 1] }, { mouseDown: [3, 3], button: 'right' }];
    expect(parseGamePlaytestRequest({ script: [...script, { mouseUp: [3, 3] }, { click: [4, 4], button: 'left' }] }).script)
      .toEqual([...script, { mouseUp: [3, 3], button: 'right' }, { click: [4, 4] }]);
    expect(() => parseGamePlaytestRequest({ script: [...script, { click: [2, 2], button: 'right' }] })).toThrow(/right button is still down/);
    expect(() => parseGamePlaytestRequest({ script: [{ mouseDown: [1, 1] }, { mouseUp: [1, 1], button: 'right' }] })).toThrow(/no mouseDown before it/);
    for (const step of [{ move: [1, 1], button: 'right' }, { click: [1, 1], button: 'middle' }, { key: 'A', press: true, button: 'right' }]) {
      expect(() => parseGamePlaytestRequest({ script: [step] })).toThrow(/goes with click, mouseDown or mouseUp/);
    }
  });
  // 堕天, 2026-12-29: 14 screens were compared by editing which one the game opens on, all of them empty.
  it('lets a named picture say which picture of the project it is compared with', () => {
    const script = [{ capture: 'bag', compare: 'concept/screen-bag.png' }, { capture: 'after' }];
    expect(parseGamePlaytestRequest({ script }).script).toEqual(script);
    for (const compare of ['../secret.png', 'notes.txt', '', 4]) {
      expect(() => parseGamePlaytestRequest({ script: [{ capture: 'bag', compare }] })).toThrow(/Step 1 .*"compare" is the path of a PNG, JPEG or WebP picture/);
    }
    expect(() => parseGamePlaytestRequest({ script: [{ wait: 1, compare: 'concept/screen-bag.png' }] })).toThrow(/use one of/);
  });
  it('counts drag durations against the playtest duration', () => {
    expect(() => parseGamePlaytestRequest({ durationMs: 1000, script: [{ drag: { from: [0, 0], to: [9, 9], durationMs: 600 } }, { wait: 400 }] })).not.toThrow();
    expect(() => parseGamePlaytestRequest({ durationMs: 1000, script: [{ drag: { from: [0, 0], to: [9, 9], durationMs: 600 } }, { wait: 401 }] })).toThrow();
  });
  it.each([
    { script: [{ move: [1280, 0] }] }, { script: [{ move: [0, 720] }] }, { script: [{ move: [Number.NaN, 0] }] }, { script: [{ move: [1] }] },
    { script: [{ mouseUp: [1, 1] }] }, { script: [{ mouseDown: [1, 1] }, { mouseDown: [2, 2] }] },
    { script: [{ mouseDown: [1, 1] }, { click: [2, 2] }] }, { script: [{ mouseDown: [1, 1] }, { drag: { from: [1, 1], to: [2, 2] } }] },
    { script: [{ drag: { from: [0, 0] } }] }, { script: [{ drag: { from: [0, 0], to: [-1, 0] } }] },
    { script: [{ drag: { from: [0, 0], to: [1, 1], durationMs: 5001 } }] }, { script: [{ drag: { from: [0, 0], to: [1, 1], durationMs: 1.5 } }] },
    { script: [{ drag: { from: [0, 0], to: [1, 1], button: 'right' } }] }, { script: [{ drag: [[0, 0], [1, 1]] }] },
    { script: [{ move: [1, 1], click: [1, 1] }] },
  ])('rejects malformed or ambiguous pointer input %j', input => {
    expect(() => parseGamePlaytestRequest(input)).toThrow();
  });
  it('carries preset provenance and requires a seed exactly for seeded presets', () => {
    expect(parseGamePlaytestRequest({ preset: 'monkey', seed: 7 })).toMatchObject({ preset: 'monkey', seed: 7 });
    expect(parseGamePlaytestRequest({ preset: 'observe' })).toEqual({ durationMs: 5000, captureIntervalMs: 1000, script: [], preset: 'observe' });
    for (const input of [{ preset: 'monkey' }, { preset: 'random', seed: -1 }, { preset: 'random', seed: 2 ** 32 }, { preset: 'random', seed: '7' },
      { preset: 'observe', seed: 1 }, { seed: 1 }, { preset: 'nope' }]) expect(() => parseGamePlaytestRequest(input)).toThrow();
  });
  it('computes measured fps and refuses invented or empty samples', () => {
    expect(gamePlaytestFps([0, 10, 30, 50])).toEqual({ min: 50, avg: 60, samples: 3 });
    expect(gamePlaytestFps([])).toBeNull();
    expect(gamePlaytestFps([0, NaN, -2])).toBeNull();
  });
});

describe('state assertions in playtest requests', () => {
  const captures = (...steps: string[]) => steps.map(capture => ({ capture }));
  const check = { step: 'buy', path: 'wallet.coins', op: 'decreased', from: 'start' };
  const script = captures('start', 'buy');

  it.each([...GAME_ASSERTION_GENRES, 'farming', 'farming and life sim', 'online-coop'])('preserves %s and checks all its capture labels', assertGenre => {
    const names = [...new Set(gameAssertionsFor(assertGenre).map(rule => rule.step))];
    const request = { assertGenre, script: captures(...names) };
    const parsed = parseGamePlaytestRequest(request);
    expect(parsed).toMatchObject(request);
    expect(parsed).not.toHaveProperty('assertions');
    expect(parseGamePlaytestRequest(parsed)).toEqual(parsed);
    expect(() => parseGamePlaytestRequest({ ...request, script: request.script.slice(1) })).toThrow(/Missing playtest capture/);
    expect(() => parseGamePlaytestRequest({ ...request, script: [...request.script].reverse() })).toThrow();
  });

  it('preserves custom checks across host validation, including multiple assertions per capture', () => {
    const assertions = [check, { step: 'buy', path: 'inventory.0.id', op: 'eq', value: 'key' }];
    const request = { script: [{ capture: 'start' }, { click: [10, 20] }, { capture: 'buy' }], assertions };
    const parsed = parseGamePlaytestRequest(request);
    expect(parsed).toMatchObject(request);
    expect(parsed).not.toHaveProperty('assertGenre');
    expect(parseGamePlaytestRequest(parsed)).toEqual(parsed);
    expect(parseGamePlaytestRequest({ script, assertions: Array(GAME_ASSERTION_LIMITS.assertions).fill(check) }).assertions)
      .toHaveLength(GAME_ASSERTION_LIMITS.assertions);
  });

  it('leaves ordinary scripts alone and rejects ambiguous requests and unobservable assertions', () => {
    const repeated = captures('start', 'buy', 'buy');
    expect(parseGamePlaytestRequest({ script: repeated }).script).toEqual(repeated);
    for (const input of [
      { assertGenre: 'farming' }, { assertGenre: '' }, { assertGenre: 'unknown', script }, { assertGenre: 42, script },
      { assertGenre: 'racing', assertions: [check], script }, { assertions: [check] }, { assertions: null, script },
      { assertions: [], script }, { assertions: [null], script }, { assertions: [check], script: repeated },
      { assertions: [check], script: captures('buy') }, { assertions: [check], script: captures('buy', 'start') },
      { assertions: [{ ...check, extra: true }], script }, { assertions: [{ ...check, op: 'anything' }], script },
      { assertions: Array(GAME_ASSERTION_LIMITS.assertions + 1).fill(check), script },
      { snapshots: [], script }, { assertions: [check], script, snapshots: [] },
    ]) expect(() => parseGamePlaytestRequest(input)).toThrow();
  });
});
