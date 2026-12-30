import { describe, expect, it } from 'vitest';
import { checkedGameWalkReport, gameOpenFaultLines, gameWalkReport, sortGameOpenFindings, type GameOpenFault, type GameOpenFinding, type GameWalkReport, type GameWalkTrace } from '../src/index.js';

const now = Date.UTC(2026, 11, 30), minutes = (n: number) => now - n * 60_000;
const fault = (kind: GameOpenFault['kind'], count = 1, names: string[] = [], since = minutes(5)): GameOpenFault => ({ kind, count, names, since });
const finding = (file: string, faults: GameOpenFault[], place?: string): GameOpenFinding => ({ file, faults, again: '`look`', ...(place ? { place } : {}) });
const line = (faults: GameOpenFault[], place?: string) => gameOpenFaultLines([finding('concept/bag.png', faults, place)], now)[0];

describe('what is open from earlier checks', () => {
  it('says nothing when nothing is open', () => expect(gameOpenFaultLines([])).toEqual([]));

  it('says what a player would notice, since when, and what looks again', () => {
    expect(line([fault('hero-through')], 'garden')).toBe('Found 5 minutes ago and not seen repaired since: in garden the hero walks through what the map calls solid. Look again with `look`. Tell the user what you leave as it is.');
    expect(line([fault('off-road'), fault('stopped'), fault('others-through')], 'garden')).toContain(': in garden others walk through what the map calls solid, something stops the hero where the map is open, and others leave their road. Look');
    expect(line([fault('missing-part', 5, ['jar', 'lamp', 'gate']), fault('small-text', 2, ['Buy', 'Sell'])])).toContain(': beside concept/bag.png 5 painted parts are missing or changed (jar, lamp, gate and 2 more), and 2 texts are too small to read. Look');
    expect(line([fault('font', 2, ['Round', 'Tall'])])).toContain('the game does not load the font Round, Tall.');
    expect(line([fault('enlarged', 2, ['jar', 'lamp'])])).toContain('jar, lamp are enlarged and look blurred.');
    expect(line([fault('stretched', 1, ['jar'])])).toContain('jar is squeezed out of shape.');
  });

  it.each([[0, 'a minute ago'], [2, '2 minutes ago'], [59, '59 minutes ago'], [70, 'an hour ago'], [180, '3 hours ago'], [60 * 72, '3 days ago']])('names its age (%i minutes)', (age, words) => {
    // The oldest of a place counts.
    expect(line([fault('stopped', 1, [], minutes(0)), fault('off-road', 1, [], minutes(age))], 'garden')).toContain(`Found ${words} and`);
  });

  it('never says more than two lines, places first, then what a screen lacks', () => {
    const all = [finding('a.png', [fault('small-text', 1, ['Buy'], minutes(90))]), finding('b.png', [fault('missing-part', 1, ['jar'])]), finding('maps/garden.json', [fault('stopped')], 'garden'),
      finding('c.png', [fault('enlarged', 1, ['jar'], minutes(40))]), finding('d.png', [fault('font', 1, ['Round'], minutes(30))])];
    expect(sortGameOpenFindings(all).map(({ file }) => file)).toEqual(['maps/garden.json', 'b.png', 'a.png', 'c.png', 'd.png']);
    const lines = gameOpenFaultLines(all, now);
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain('Tell the user');
    expect(lines[1]).toBe('Not seen repaired either: b.png, a.png, c.png, d.png. `--report <file>` writes down what is wrong there and what looks again. Tell the user what you leave as it is.');
    expect(gameOpenFaultLines(all.slice(0, 2), now)).toEqual([expect.stringContaining(': beside b.png jar'), expect.stringContaining(': beside a.png a text')]);
  });
});

describe('the place of a walk', () => {
  const trace: GameWalkTrace = { ended: 'time', unseen: 0, crossed: [], stoppedBy: [], touched: [], lostApart: 0, lost: [], hits: [], trail: [[0, 0], [1, 1]], stops: [], views: [] };
  const walked = (place?: object) => gameWalkReport(trace, {}, [], ['garden'], place as GameWalkReport['place']);
  it('is kept, also when the walk and the map agree', () => {
    expect(checkedGameWalkReport(walked({ name: 'garden', file: 'maps/garden.json', wrong: [] }))?.place).toEqual({ name: 'garden', file: 'maps/garden.json', wrong: [] });
    // A walk of version 1.1.4 has none.
    expect(checkedGameWalkReport(walked())).not.toHaveProperty('place');
  });
  it.each([['/etc/a.json', []], ['../a.json', []], ['maps/../../a.json', []], ['C:/a.json', []], ['maps/a.png', []], ['maps/a.json', ['else']], [7, []]])('is refused when it cannot be one (%s)', (file, wrong) => {
    expect(checkedGameWalkReport(walked({ name: 'garden', file, wrong }))).toBeNull();
  });
});
