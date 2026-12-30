import { describe, expect, it } from 'vitest';
import { GAME_WALK_LIMITS } from '../src/api/game-walk.js';
import { GAME_BURST, GAME_HIDDEN, GAME_LOOK_LIMITS, GAME_PLAYTEST_LIMITS, gameBurstLabel, gameBurstOf, gamePlaytestHostSteps, parseGamePlaytestRequest } from '../src/index.js';

// 堕天, 2026-12-29: stage 1 passed every check, and its owner found eight faults in three minutes of play. The builder had
// looked at pictures 25 to 60 seconds apart, in which a fighter was 16 pixels tall.
const parse = (script: unknown[], durationMs = 8000) => parseGamePlaytestRequest({ script, durationMs }).script;
const pictures = (script: unknown[], durationMs?: number) => {
  let at = 0;
  const seen: Array<[string, number]> = [], steps = gamePlaytestHostSteps(parse(script, durationMs));
  for (const step of steps) {
    if ('wait' in step) at += step.wait;
    else if ('press' in step) at += step.holdMs ?? 80;
    else if ('drag' in step) at += step.drag.durationMs ?? 300;
    else if ('picture' in step) seen.push([step.picture, at]);
  }
  return { steps, seen, end: at };
};

describe('a burst in a playtest script', () => {
  it('takes a name and, when the script says so, its length, place and cut', () => {
    expect(parse([{ burst: 'swing' }, { click: [5, 5] }])).toEqual([{ burst: 'swing' }, { click: [5, 5] }]);
    expect(parse([{ burst: 'swing', seconds: 2, around: [640, 360], zoom: 3 }])).toEqual([{ burst: 'swing', seconds: 2, around: [640, 360], zoom: 3 }]);
  });

  it.each([
    [[{ burst: 'a swing' }], /letters, digits, _ and -/],
    [[{ burst: 'swing', seconds: 60 }], /"seconds" from 0\.4 to 6/],
    [[{ burst: 'swing', zoom: 0.5 }], /"zoom" from 1 to 8/],
    [[{ burst: 'swing', around: [2000, 5] }], /inside the 1280x720 window/],
    [[{ burst: 'swing', capture: 'swing' }], /use one of/],
    [[{ burst: 'swing' }, { wait: 2000 }, { burst: 'swing' }], /name/],
    [['a', 'b', 'c', 'd'].flatMap(burst => [{ burst }, { wait: 1300 }]), new RegExp(`up to ${GAME_BURST.perPlaytest}`)],
    [[{ wait: 7500 }, { burst: 'late' }], /longer than the playtest/],
  ])('says what is wrong with %j', (script, message) => {
    expect(() => parse(script)).toThrow(message);
  });

  it('films while a held key goes on, from its press to after its release', () => {
    const { steps, seen, end } = pictures([{ wait: 500 }, { burst: 'swing' }, { key: 'd', press: true, holdMs: 600 }, { wait: 1000 }]);
    expect(seen.map(([label]) => label)).toEqual(Array.from({ length: GAME_BURST.pictures }, (_, index) => gameBurstLabel('swing', index)));
    expect(seen[0]![1]).toBe(500);
    expect(seen.at(-1)![1]).toBe(1700);
    const down = steps.findIndex(step => 'down' in step && step.down === true), up = steps.findIndex(step => 'down' in step && step.down === false);
    expect(steps.slice(down, up).filter(step => 'picture' in step).length).toBeGreaterThan(4);
    // Filming takes no time of its own: the script ends when it would have ended without it.
    expect(end).toBe(2100);
  });

  it('films a drag in the middle of its way and keeps its end', () => {
    const { steps, end } = pictures([{ burst: 'pull', seconds: 0.4 }, { drag: { from: [0, 0], to: [300, 0], durationMs: 300 } }, { wait: 500 }]);
    expect(steps.filter(step => 'mouseDown' in step)).toHaveLength(1);
    expect(steps).toContainEqual({ mouseUp: [300, 0] });
    const first = steps.findIndex(step => 'mouseDown' in step), last = steps.findIndex(step => 'mouseUp' in step);
    expect(steps.slice(first, last).some(step => 'picture' in step)).toBe(true);
    expect(end).toBe(800);
  });

  it('leaves a script without one as it was, and keeps the names of its pictures apart from every capture', () => {
    const script = parse([{ key: 'd', press: true, holdMs: 200 }, { capture: 'after' }, { drag: { from: [0, 0], to: [9, 9] } }, { wait: 100 }]);
    expect(gamePlaytestHostSteps(script)).toEqual(script);
    expect(gameBurstOf(gameBurstLabel('swing', 11))).toBe('swing');
    expect(gameBurstOf('swing-12')).toBeNull();
    expect(() => parse([{ capture: 'swing#1' }])).toThrow(/letters, digits/);
    expect(GAME_PLAYTEST_LIMITS.pictures).toBe(GAME_PLAYTEST_LIMITS.frames + GAME_BURST.pictures * GAME_BURST.perPlaytest + GAME_WALK_LIMITS.views + GAME_WALK_LIMITS.hits + GAME_HIDDEN.shots + GAME_LOOK_LIMITS.pictures);
  });
});
