import { describe, expect, it } from 'vitest';
import { checkedGameCourse, checkedGameWatchReport, GAME_COURSE, gameCourseGap, gameCourseText, GameWatcher } from '../src/index.js';

/** A round as its notes come in: `state` every tenth of a second, `presses` at these seconds. */
function round(seconds: number, state: (second: number) => Record<string, unknown>, presses: number[], held: [number, number][] = []) {
  const watcher = new GameWatcher({ width: 1280, height: 720 }), last = new Map<string, unknown>(); let next = 0;
  for (let tick = 0; tick <= seconds * 10; tick++) {
    const news = Object.fromEntries(Object.entries(state(tick / 10)).filter(([key, value]) => last.get(key) !== value));
    for (const [key, value] of Object.entries(news)) last.set(key, value);
    watcher.add([['s', tick * 100, [], []], ...(Object.keys(news).length ? [['f', news]] : [])]);
    while (next < presses.length && presses[next]! * 1000 <= tick * 100) { watcher.add([['i', presses[next]! * 1000, 'press', 'KeyJ', []]]); next++; }
  }
  for (const [from, to] of held) { watcher.add([['hands', from * 1000, true]]); watcher.add([['hands', to * 1000, false]]); }
  return watcher.report().course!;
}

// 2026-12-31: every test round had passed, and nobody saw that a player waits for seventeen seconds and is never in danger.
describe('how a round went', () => {
  const duel = round(40, second => ({ phase: second < 5 ? 'title' : second < 35 ? 'fight' : 'won', elapsed: second, hp: second < 20 ? 70 : 66, max_hp: 70, foe_hp: Math.max(0, 60 - Math.floor(second / 5) * 10),
    x: second * 3, music: second < 1 ? 0 : 0.5, dug: Math.floor(second), target: 3 }), [6, 7, 9, 26, 27, 34]);

  it('keeps what the game did, every press and the numbers that say most, health first', () => {
    expect(duel.phases).toEqual([{ atMs: 0, name: 'title' }, { atMs: 5000, name: 'fight' }, { atMs: 35_000, name: 'won' }]);
    expect(duel.presses).toEqual([6000, 7000, 9000, 26_000, 27_000, 34_000]);
    // Not the clock that runs along with it, not where somebody stands, no setting and nothing that never changes.
    expect(new Set(duel.numbers.slice(0, 2).map(({ field }) => field))).toEqual(new Set(['hp', 'foe_hp']));
    expect(duel.numbers.map(({ field }) => field).slice(2)).toEqual(['dug']);
    expect(duel.numbers.find(({ field }) => field === 'hp')!.points).toEqual([[0, 70], [20_000, 66]]);
  });

  it('says the longest time in which nobody did anything, and how low a number went', () => {
    expect(gameCourseGap(duel)).toEqual({ atMs: 9000, ms: 17_000 });
    expect(gameCourseText(duel)).toContain('longest time with nothing pressed or held 17.0 s, from 9.0 s on');
    expect(gameCourseText(duel)).toContain('hp 70 at first, 66 at its lowest, 66 at the end');
    expect(gameCourseText(duel)).toContain('dug 0 at first, 40 at its highest');
    expect(gameCourseText(duel, { blind: true })).not.toContain('pressed');
  });

  it('takes walking for doing something, and so a pointer that steers', () => {
    expect(gameCourseGap(round(40, () => ({}), [6, 7, 30], [[8, 21]]))).toEqual({ atMs: 21_000, ms: 9000 });
    // Still down at the end of the round.
    const watcher = new GameWatcher({ width: 1280, height: 720 }); watcher.add([['s', 0, [], []]]);
    for (let ms = 1000; ms < 5000; ms += 100) watcher.moved(ms);
    watcher.hand(9000, true); watcher.hand(9500, true); watcher.input(20_000, 'press', 'KeyJ'); watcher.input(20_100, 'press', 'KeyJ'); watcher.add([['s', 30_000, [], []]]);
    expect(watcher.report().course!.holds).toEqual([[1000, 5050], [9000, 30_000]]);
  });

  // The game is looked at thirty times a second, and a key goes down between two looks. One round of 2026-12-31 was lost by it.
  it('lasts as long as what was done in it', () => {
    const watcher = new GameWatcher({ width: 1280, height: 720 });
    watcher.add([['s', 0, [], []]]); watcher.input(500, 'press', 'KeyJ'); watcher.hand(900.4, true); watcher.hand(980, false); watcher.input(1010, 'press', 'KeyK'); watcher.hand(1020.6, true);
    const { course } = watcher.report();
    expect(course).toMatchObject({ ms: 1021, presses: [500, 1010], holds: [[900, 1021]] });
    expect(checkedGameCourse(course)).toEqual(course);
  });

  it('leaves out a clock that only starts again, and which way somebody looks', () => {
    const { numbers } = round(30, second => ({ elapsed: second < 2 ? second : second - 2, 'player.facing': second % 6 < 3 ? 1 : -1, gold: Math.floor(second / 5) }), [1, 2]);
    expect(numbers.map(({ field }) => field)).toEqual(['gold']);
  });

  it('takes a clock that runs down for a danger, and a list of somebodies as one', () => {
    const { numbers } = round(20, second => ({ time_left: Math.max(0, 15 - Math.floor(second)) + (second > 8 ? 4 : 0), 'team.0.hp': second < 4 ? 30 : 10, 'team.1.hp': second < 9 ? 20 : 0 }), [1, 2]);
    expect(numbers.map(({ field }) => field)).toEqual(['team.*.hp', 'time_left']);
    expect(numbers[0]!.points).toEqual([[0, 50], [4000, 30], [9000, 10]]);
  });

  it('keeps friends and foes with their numbers apart, and shows what runs alike once', () => {
    const { numbers } = round(20, second => ({ 'units.4.hp': 50, 'units.12.hp': second < 9 ? 20 : 5, 'units.-1.hp': second < 5 ? 30 : 0, 'units.-20.hp': second < 9 ? 40 : 0, tipped: Math.floor(second / 5), count: Math.floor(second / 5) }), [1, 2]);
    expect(numbers.map(({ field }) => field)).toEqual(['units.-*.hp', 'units.*.hp', 'tipped']);
    expect(numbers.map(({ points }) => points)).toEqual([[[0, 70], [5000, 40], [9000, 0]], [[0, 70], [9000, 55]], expect.any(Array)]);
  });

  // The sounds of a round come in the same stream, and their notes have letters of their own.
  it('hears no sound as a hand that lets go', () => {
    const watcher = new GameWatcher({ width: 1280, height: 720 });
    watcher.add([['s', 0, [], []]]); watcher.input(100, 'press', 'KeyJ'); watcher.hand(2000, true);
    watcher.add([['k', 5, 'step.ogg', 0], ['a', 2400, 5, 1, 1], ['d', 2500]]); watcher.hand(2600, false); watcher.input(2700, 'press', 'KeyJ');
    expect(watcher.report().course!.holds).toEqual([[2000, 2600]]);
  });

  it('is short whatever the game tells, and loses no fall', () => {
    const long = round(600, second => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`stat_${'abcdefghijkl'[i]}`, second === 300 && i === 0 ? -5 : Math.round(Math.sin(second + i) * 100)])), Array.from({ length: 5000 }, (_, i) => i / 10));
    expect(long.numbers).toHaveLength(GAME_COURSE.numbers);
    for (const { points } of long.numbers) expect(points.length).toBeLessThanOrEqual(GAME_COURSE.points);
    for (const { points } of long.numbers) expect(Math.min(...points.map(([, value]) => value))).toBeLessThanOrEqual(-99);
    expect(checkedGameCourse(JSON.parse(JSON.stringify(long)))).toEqual(long);
  });

  it('is nothing in a game that tells nothing and is not played', () => {
    const watcher = new GameWatcher({ width: 1280, height: 720 }); watcher.add([['s', 0, [], []], ['s', 5000, [], []]]);
    expect(watcher.report().course).toBeUndefined();
  });

  it('is taken from an agent\'s process only as what it is', () => {
    expect(checkedGameCourse(duel)).toEqual(duel);
    for (const wrong of [null, {}, { ...duel, ms: -1 }, { ...duel, presses: ['1'] }, { ...duel, holds: [[5, 2]] }, { ...duel, phases: [{ atMs: 0, name: 'a\nb' }] }, { ...duel, numbers: [{ field: 'hp', points: [[0, 'x']] }] }, { ...duel, numbers: [{ field: 'hp', points: [] }] }]) expect(checkedGameCourse(wrong)).toBeNull();
    const report = { looks: 1, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] };
    expect(checkedGameWatchReport({ ...report, course: duel })).toEqual({ ...report, course: duel });
    expect(checkedGameWatchReport({ ...report, course: { ...duel, ms: 'long' } })).toEqual(report);
  });
});
