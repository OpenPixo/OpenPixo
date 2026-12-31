import { describe, expect, it } from 'vitest';
import { checkedGameLookReport, gameLookLines, parseGameLookNote, type GameLookReport } from '../src/api/game-look.js';

describe('what a player sees at first sight', () => {
  const report: GameLookReport = { still: [{ burst: 'big-hit', pictures: 12, atMs: 12_300 }] };
  it('is read field by field from what the page says', () => {
    expect(parseGameLookNote({ copies: [[1, 'AAAA'], [2, '<svg>'], 3], texts: 'all' }, 7)).toEqual({ note: { atMs: 7, texts: [] }, copies: [[1, 'AAAA']], inks: [] });
    expect(parseGameLookNote('nothing', 7)).toEqual({ note: { atMs: 7, texts: [] }, copies: [], inks: [] });
  });
  it('says of a burst that nothing changes in it', () => {
    expect(gameLookLines(report)).toEqual(['Nothing changes in the 12 pictures of the burst big-hit (12.3 s). Was the game paused, or in a menu? They show no such moment.']);
  });
  it('is copied field by field from a file', () => {
    expect(checkedGameLookReport({ ...report, more: 1, still: [{ ...report.still[0], more: 1 }] })).toEqual(report);
    for (const lie of ['fine', null, {}, { still: Array(9).fill(report.still[0]) }, { still: [{ ...report.still[0], burst: 'a b' }] }, { still: [{ ...report.still[0], pictures: -1 }] }]) expect(checkedGameLookReport(lie)).toBeNull();
  });
  it('opens one that was stored with findings of an older build', () => {
    expect(checkedGameLookReport({ ...report, seams: [{ name: 'hills', axis: 'x', at: 440, atMs: 35_000, seen: 38, of: 40 }], cuts: [{ name: 'wave', side: 'left', at: 206, atMs: 48_200, seen: 5, of: 6 }], wraps: [{ name: 'veil', side: 'right', at: 305, atMs: 12_000, seen: 1, of: 1, size: [256, 64] }],
      unplaced: [{ name: 'gate', picture: 'public/assets/gate.png', file: 'src/assets.ts', line: 52 }] })).toEqual(report);
  });
});
