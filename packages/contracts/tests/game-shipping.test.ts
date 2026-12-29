import { describe, expect, it } from 'vitest';
import { checkedGameShippingNotes, gameShippingNoteText, type GameShippingNote } from '../src/api/game-shipping.js';
import { checkedGameFreezes, gameFreezeText, gamePlaytestFreezes } from '../src/api/game-freeze.js';

const window: GameShippingNote = { kind: 'window', setting: 'integer', cutOff: { screen: [1366, 768], percent: 49 }, small: { screen: [2560, 1440], percent: 56 } };
const sheets: GameShippingNote = { kind: 'uncut-sheets', count: 403, megabytes: 803, example: 'art/actors/archer/attack-1.png', pieces: 16 };
const files: GameShippingNote = { kind: 'working-files', count: 7, examples: [{ file: 'game/town.gd', line: 12, path: 'references/town.png' }] };

describe('what a finished game takes along to its players', () => {
  it('says what a player gets, and where it comes from', () => {
    expect(gameShippingNoteText(window)).toMatch(/1366x768.*49%.*cut off.*2560x1440.*56%/s);
    expect(gameShippingNoteText(window)).toContain('window/stretch/scale_mode');
    expect(gameShippingNoteText({ kind: 'window', setting: 'off', small: { screen: [2560, 1440], percent: 45 } })).toMatch(/window\/stretch\/mode.*2560x1440.*45%/s);
    expect(gameShippingNoteText(sheets)).toMatch(/403 .*803 MB.*art\/actors\/archer\/attack-1\.png.*16/s);
    expect(gameShippingNoteText(files)).toMatch(/game\/town\.gd:12 \(references\/town\.png\).*6 more/s);
  });

  it('takes only notes it knows from a stored result', () => {
    expect(checkedGameShippingNotes([window, sheets, files])).toEqual([window, sheets, files]);
    expect(checkedGameShippingNotes([{ ...sheets, extra: 1 }])).toEqual([sheets]);
    for (const wrong of [{}, [{ kind: 'other' }], [{ ...sheets, count: 'many' }], [{ ...window, small: { screen: [1], percent: 1 } }], [{ ...files, examples: [{ file: 1 }] }], Array(20).fill(sheets)]) {
      expect(checkedGameShippingNotes(wrong)).toBeNull();
    }
  });
});

describe('moments in which a game stands still', () => {
  it('leaves out the start and short hitches, and keeps the longest in the order they came', () => {
    expect(gamePlaytestFreezes([{ atMs: 400, ms: 900 }, { atMs: 5000, ms: 120 }, { atMs: 9000, ms: 260.4 }, { atMs: 7000, ms: 751.6 }], 1000))
      .toEqual([{ atMs: 7000, ms: 752 }, { atMs: 9000, ms: 260 }]);
    const many = Array.from({ length: 30 }, (_, i) => ({ atMs: 2000 + i * 1000, ms: 200 + i }));
    expect(gamePlaytestFreezes(many, 1000).map(freeze => freeze.ms)).toEqual([218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 229]);
  });

  it('says how long, when, and what the player should feel instead', () => {
    const text = gameFreezeText([{ atMs: 192_000, ms: 780 }, { atMs: 400_000, ms: 260 }]);
    expect(text).toMatch(/0\.8 s at 3:12, 0\.3 s at 6:40/);
    expect(gameFreezeText([])).toBe('');
  });

  it('checks a stored report', () => {
    expect(checkedGameFreezes([{ atMs: 7000, ms: 752, extra: 1 }])).toEqual([{ atMs: 7000, ms: 752 }]);
    for (const wrong of ['', [{ atMs: -1, ms: 5 }], [{ atMs: 1 }], Array(13).fill({ atMs: 1, ms: 300 })]) expect(checkedGameFreezes(wrong)).toBeNull();
  });
});
