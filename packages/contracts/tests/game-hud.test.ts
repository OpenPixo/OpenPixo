import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  checkedGameHudManifest, gameHudEvidence, gameHudEvidenceLines, gameHudStyleFaults, parseGameHudApplyRequest, parseGameHudPreviewRequest, parseGameHudUndoRequest,
  type GamePlaytestReport, type GameWatchReport,
} from '../src/index.js';

const manifest = JSON.parse(readFileSync(new URL('../../../game-sdk/openpixo-hud/presets.json', import.meta.url), 'utf8'));
const frame = { ref: 'f.jpg', atMs: 0 } as GamePlaytestReport['frames'][number];
const quiet: GameWatchReport = { looks: 90, blows: [], clicks: [], presses: [], numbers: [], stiff: [], late: [] };
const health = (...points: [number, number][]) => points.map(([atMs, hp]) => ({ atMs, state: { 'guard.hp': hp } }));
const played = (more: Partial<GamePlaytestReport> = {}): GamePlaytestReport => ({ completed: true, inputSupported: true, durationMs: 3000, frames: [frame], console: [], pageErrors: [], ...more }) as GamePlaytestReport;
const film = [{ name: 'hit', atMs: 500, durationMs: 1000, pictures: 8, image: { ref: 'film-1' } }] as NonNullable<GamePlaytestReport['bursts']>;

describe('the presets that ship', () => {
  it('are complete and within their limits', () => {
    expect(checkedGameHudManifest(manifest).presets.map(one => one.id)).toEqual(['duel', 'crowd', 'trail', 'crisp', 'hearts']);
  });
  it('are refused when one of them is broken, and it says which', () => {
    const [duel, ...others] = manifest.presets;
    for (const [broken, why] of [[{ ...duel, style: { ...duel.style, mergeMs: -1 } }, 'mergeMs must be a number from 0 to 1000'], [{ ...duel, name: { en: 'Duel' } }, 'duel is not complete'], [{ ...duel, scenario: 'x' }, 'duel is not complete'], [{ ...duel, id: 'crowd' }, 'crowd is not complete']] as const)
      expect(() => checkedGameHudManifest({ ...manifest, presets: [broken, ...others] })).toThrow(why);
    expect(() => checkedGameHudManifest(null)).toThrow('cannot be read');
  });
  it('may be changed in a game, and keep what the game adds', () => {
    const { style } = manifest.presets[0];
    expect(gameHudStyleFaults('damage-numbers', { preset: 'duel', version: 1, ...style, risePx: 30, font: 'my-font' })).toEqual([]);
    expect(gameHudStyleFaults('damage-numbers', { ...style, shows: 'raw-damage', lifetimeMs: '700' })).toEqual(['shows must be one of hp-lost, raw, shield-lost.', 'lifetimeMs must be a number from 200 to 5000.']);
    expect(gameHudStyleFaults('hearts', [])).toEqual(['The settings are not a JSON object.']);
  });
});

it('takes only requests that it knows', () => {
  expect(parseGameHudPreviewRequest({ presets: ['duel', 'current'], scenario: 'flurry', language: 'zh', picture: true, path: '../x' })).toEqual({ presets: ['duel', 'current'], scenario: 'flurry', language: 'zh', picture: true });
  for (const wrong of [null, {}, { presets: [] }, { presets: ['duel', 'duel'] }, { presets: ['a', 'b', 'c', 'd'] }, { presets: ['../x'] }, { presets: ['duel'], scenario: '..' }, { presets: ['duel'], language: 'de' }, { presets: ['duel'], picture: 1 }]) expect(() => parseGameHudPreviewRequest(wrong)).toThrow();
  expect(parseGameHudApplyRequest({ preset: 'duel', dryRun: true, replaceStyle: false })).toEqual({ preset: 'duel', dryRun: true });
  for (const wrong of [null, {}, { preset: 'current' }, { preset: 'Duel' }, { preset: 'duel', dryRun: 'yes' }]) expect(() => parseGameHudApplyRequest(wrong)).toThrow();
  expect([undefined, {}, { id: 'a', more: 1 }].map(parseGameHudUndoRequest)).toEqual([{}, {}, { id: 'a' }]);
  for (const wrong of [{ id: '' }, { id: 3 }, { id: 'x'.repeat(101) }]) expect(() => parseGameHudUndoRequest(wrong)).toThrow();
});

describe('what a playtest showed of the numbers', () => {
  const states = health([0, 100], [600, 93]);
  it('keeps a broken label, a right label and nothing seen apart', () => {
    const broken = gameHudEvidence(played({ bursts: film, states, watch: { ...quiet, told: { times: 3, fits: 0, off: { field: 'guard.hp', shown: 12, took: 7, atMs: 620 } }, numbers: [{ field: 'guard.hp', times: 3, wrong: 3, shown: 12, took: 7, atMs: 620 }] } }));
    expect(broken).toEqual({ outcome: 'mismatch', missing: [], observed: [{ kind: 'health', field: 'guard.hp', from: 100, to: 93, atMs: 600 }, { kind: 'film', name: 'hit', pictures: 8, ref: 'film-1' }], suspected: [{ kind: 'wrong-number', field: 'guard.hp', shown: 12, took: 7, atMs: 620, wrong: 3, times: 3 }] });
    const right = gameHudEvidence(played({ bursts: film, states, watch: { ...quiet, told: { times: 1, fits: 1 } } }));
    expect(right).toMatchObject({ outcome: 'agrees', suspected: [], missing: [] });
    const missed = gameHudEvidence(played({ bursts: film, watch: quiet, states: health([0, 100], [1000, 100]) }));
    expect(missed).toMatchObject({ outcome: 'unobserved', suspected: [], missing: ['no-hit', 'no-numbers'] });
    expect(gameHudEvidenceLines(missed)[0]).toBe('Whether the numbers are right was not seen.');
  });
  it('does not take a quiet watcher, a picture called "hit" or a missing host for a hit', () => {
    expect(gameHudEvidence(played({ bursts: film, states, watch: quiet }))).toMatchObject({ outcome: 'unobserved', missing: ['no-numbers'] });
    expect(gameHudEvidence(played({ bursts: film, states: [{ atMs: 0, state: { score: 3 } }], watch: quiet }))).toMatchObject({ outcome: 'unobserved', missing: ['no-health', 'no-numbers'] });
    // Nobody reads the state in real time, so the game is not to blame.
    expect(gameHudEvidence(played({ bursts: film }))).toMatchObject({ outcome: 'unobserved', missing: ['no-watch'] });
    for (const none of [null, undefined, played({ reasonCode: 'SCREENSHOT_HOST_UNAVAILABLE', frames: [] })]) expect(gameHudEvidence(none)).toEqual({ outcome: 'unobserved', observed: [], suspected: [], missing: ['no-playtest'] });
    expect(gameHudEvidence(played({ frames: [] })).missing).toContain('no-pictures');
  });
  it('reads the short form without empty lists', () => {
    const { numbers, blows, clicks, presses, stiff, late, ...short } = quiet;
    expect(gameHudEvidence({ completed: true, overview: frame, watch: { ...short, told: { times: 2, fits: 2 } } as GameWatchReport })).toMatchObject({ outcome: 'agrees', missing: ['no-film'] });
  });
  it('only wonders about one number that did not fit', () => {
    const once = gameHudEvidence(played({ bursts: film, states, watch: { ...quiet, told: { times: 1, fits: 0, off: { field: 'guard.hp', shown: 12, took: 7, atMs: 620 } } } }));
    expect(once).toMatchObject({ outcome: 'unobserved', suspected: [{ kind: 'odd-number', shown: 12, took: 7 }] });
    expect(gameHudEvidenceLines(once)).toContain('Suspected: One number at 0.6 s showed 12 while guard.hp lost 7. Hit the same target again to be sure.');
  });
  it('does not call a number wrong that means something else on purpose', () => {
    const raw = { bursts: film, states, watch: { ...quiet, told: { times: 3, fits: 0 }, numbers: [{ field: 'guard.hp', times: 3, wrong: 3, shown: 12, took: 7, atMs: 620 }] } };
    expect(gameHudEvidence(played(raw), 'hp-lost').outcome).toBe('mismatch');
    expect(gameHudEvidence(played(raw), 'raw')).toMatchObject({ outcome: 'unobserved', suspected: [], missing: ['other-amount'], observed: [{ kind: 'health', from: 100, to: 93 }, { kind: 'film' }] });
  });
  it('reads what the labels say about themselves', () => {
    const states = [{ atMs: 0, state: { hp: 50 } }, { atMs: 1000, state: { hp: 43, numbers: 'active 2/24 peak 24 dropped 3 moved 1 lost 7 healed 0' } }];
    expect(gameHudEvidence(played({ states, watch: { ...quiet, told: { times: 1, fits: 1 } } }))).toEqual({
      outcome: 'agrees', missing: ['no-film'],
      observed: [{ kind: 'health', field: 'hp', from: 50, to: 43, atMs: 1000 }, { kind: 'numbers-fit', fits: 1, times: 1 }, { kind: 'labels', text: 'active 2/24 peak 24 dropped 3 moved 1 lost 7 healed 0' }],
      suspected: [{ kind: 'labels-dropped', dropped: 3 }, { kind: 'labels-moved', moved: 1 }],
    });
  });
});
