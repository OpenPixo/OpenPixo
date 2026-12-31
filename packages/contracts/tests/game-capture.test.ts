import { describe, expect, it } from 'vitest';
import {
  GAME_CAPTURE_WAIT_MAX_MS,
  gameCaptureConditionMet,
  gameCaptureWaitFailure,
  gameLoadFailure,
  gamePageErrorText,
  gameStartUrl,
  gameUrlWithQuery,
  opensLater,
  parseGameCaptureCondition,
  parseGameCaptureConditionText,
  parseGameCaptureDelayText,
  parseGameCaptureSettings,
  parseGameUrlQuery,
  waitForGameCaptureCondition,
} from '../src/api/game-capture.js';
import { parseGamePlaytestRequest } from '../src/api/game-project.js';
import { renderFirstScreenProofTurnNote } from '../src/prompts/openpixo-game.js';

describe('starting at a moment', () => {
  it('has an address of its own for every start, on this computer', () => {
    expect(gameStartUrl('http://127.0.0.1:5199/?lang=en', 'at=storm&seed=7', 3)).toBe('http://start-3.localhost:5199/?lang=en&at=storm&seed=7');
    expect(opensLater('at=storm&seed=7')).toBe(true);
    for (const query of [undefined, '', 'seed=7']) expect(opensLater(query)).toBe(false);
  });
});

describe('capturing after an intro', () => {
  it('reads --wait-for as a state field and an optional value that keeps its JSON type', () => {
    expect(parseGameCaptureConditionText('phaseName=prepare')).toEqual({ path: 'phaseName', equals: 'prepare' });
    expect(parseGameCaptureConditionText('wave.index=2')).toEqual({ path: 'wave.index', equals: 2 });
    expect(parseGameCaptureConditionText('ready')).toEqual({ path: 'ready' });
    expect(parseGameCaptureConditionText('done=true')).toEqual({ path: 'done', equals: true });
    expect(parseGameCaptureConditionText('label="1"')).toEqual({ path: 'label', equals: '1' });
    for (const bad of ['', '=x', 'a..b', '__proto__.x', 'a b=1', 'x'.repeat(200)]) {
      expect(() => parseGameCaptureConditionText(bad), bad).toThrow(/wait-for/);
    }
    expect(() => parseGameCaptureCondition({ path: 'a', equals: { nested: 1 } })).toThrow();
    expect(() => parseGameCaptureCondition({ path: 'a', other: 1 })).toThrow();
  });

  it('matches the game state as text, or any truthy value, without reading inherited fields', () => {
    const state = JSON.stringify({ phaseName: 'prepare', wave: { index: '2' }, ready: 0, list: [{ id: 'a' }] });
    expect(gameCaptureConditionMet(state, { path: 'phaseName', equals: 'prepare' })).toBe(true);
    expect(gameCaptureConditionMet(state, { path: 'phaseName', equals: 'tide' })).toBe(false);
    expect(gameCaptureConditionMet(state, { path: 'wave.index', equals: 2 })).toBe(true);
    expect(gameCaptureConditionMet(state, { path: 'list.0.id', equals: 'a' })).toBe(true);
    expect(gameCaptureConditionMet(state, { path: 'ready' })).toBe(false);
    expect(gameCaptureConditionMet(state, { path: 'phaseName' })).toBe(true);
    expect(gameCaptureConditionMet(state, { path: 'phaseName.constructor' })).toBe(false);
    expect(gameCaptureConditionMet(null, { path: 'phaseName' })).toBe(false);
    expect(gameCaptureConditionMet('not json', { path: 'phaseName' })).toBe(false);
  });

  it('says what the game last reported when the wait runs out', async () => {
    expect(gameCaptureWaitFailure({ path: 'phaseName', equals: 'prepare' }, '{"phaseName":"tide"}', 4200))
      .toBe('Waited 4.2 s for openpixoState() phaseName = "prepare"; the game last reported "tide".');
    expect(gameCaptureWaitFailure({ path: 'phase' }, null, 0)).toMatch(/exposes no window\.openpixoState\(\)/);
    let clock = 0;
    const reads = ['{"phaseName":"tide"}', '{"phaseName":"tide"}', '{"phaseName":"prepare"}'];
    await waitForGameCaptureCondition(async () => reads.shift(), { path: 'phaseName', equals: 'prepare' }, 10_000, () => clock += 50);
    expect(reads).toEqual([]);
    clock = 0;
    await expect(waitForGameCaptureCondition(async () => '{"phaseName":"tide"}', { path: 'phaseName', equals: 'prepare' }, 300, () => clock += 100))
      .rejects.toThrow(/last reported "tide"/);
  });

  it('takes --delay in seconds up to the limit', () => {
    expect(parseGameCaptureDelayText('2.5')).toBe(2500);
    expect(parseGameCaptureDelayText('0')).toBe(0);
    expect(parseGameCaptureDelayText(String(GAME_CAPTURE_WAIT_MAX_MS / 1000))).toBe(GAME_CAPTURE_WAIT_MAX_MS);
    for (const bad of ['31', '-1', 'two', '1e3', '']) expect(() => parseGameCaptureDelayText(bad), bad).toThrow(/delay/);
  });
});

describe('errors behind a screenshot', () => {
  it('names a file that did not load and blames the game only for its own', () => {
    const missing = 'Failed to load resource: the server responded with a status of 404 (Not Found)';
    expect(gameLoadFailure(missing, 'http://127.0.0.1:20123/assets/hero.png?v=2')).toEqual({ level: 'error', text: `${missing} /assets/hero.png` });
    expect(gameLoadFailure(missing, 'http://localhost:5199/favicon.ico')).toMatchObject({ level: 'warning' });
    const offline = 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED', font = 'https://fonts.example.com/css2';
    expect(gameLoadFailure(offline, `${font}?family=Noto`)).toEqual({ level: 'warning', text: `${offline} ${font}` });
    expect(gameLoadFailure(offline, 'http://localhost.example.com/a.js')).toMatchObject({ level: 'warning' });
    expect(gameLoadFailure('Failed to load resource: net::ERR_FILE_NOT_FOUND', 'blob:http://localhost:5199/1')).toMatchObject({ level: 'error' });
    expect(gameLoadFailure('Failed to load hero', 'http://localhost:5199/')).toBeNull();
  });
  it('names uncaught exceptions first, then console errors, once each and bounded', () => {
    const error = (text: string) => ({ level: 'error' as const, text, atMs: 0 });
    expect(gamePageErrorText({ pageErrors: [], console: [{ level: 'warning', text: 'slow', atMs: 0 }] })).toBe('');
    expect(gamePageErrorText({ pageErrors: ['TypeError: hero is undefined'], console: [error('Failed to load model'), error('Failed to load model')] }))
      .toBe('The game reported errors:\nTypeError: hero is undefined\nFailed to load model');
    const many = gamePageErrorText({ pageErrors: ['a', 'b', 'c', 'd', 'e'].map(name => name.repeat(9000)), console: [] });
    expect(many).toMatch(/and 2 more$/);
    expect(many.length).toBeLessThan(1700);
  });
});

describe('URL parameters for a test layout', () => {
  it('normalizes --query and adds it after any parameters the game URL has', () => {
    expect(parseGameUrlQuery('?layout=example&seed=7')).toBe('layout=example&seed=7');
    expect(parseGameUrlQuery('name=合兵 守堤')).toBe('name=%E5%90%88%E5%85%B5+%E5%AE%88%E5%A0%A4');
    for (const bad of ['', '?', '=x', 'a=1#frag', 'a=\u0001', 'a='.repeat(600)]) expect(() => parseGameUrlQuery(bad), bad).toThrow(/--query/);
    expect(gameUrlWithQuery('http://localhost:5199/', 'layout=example')).toBe('http://localhost:5199/?layout=example');
    expect(gameUrlWithQuery('http://localhost:5199/?debug=1', 'layout=example')).toBe('http://localhost:5199/?debug=1&layout=example');
    expect(gameUrlWithQuery('http://localhost:5199/', undefined)).toBe('http://localhost:5199/');
  });

  it('is part of a playtest request and of recorded capture settings', () => {
    expect(parseGamePlaytestRequest({ script: [{ click: [1, 1] }], query: '?layout=example' })).toMatchObject({ query: 'layout=example' });
    expect(() => parseGamePlaytestRequest({ query: 'a=1#x' })).toThrow(/--query/);
    expect(parseGameCaptureSettings({ waitMs: 2500, waitFor: { path: 'phaseName', equals: 'prepare' }, query: 'layout=example' }))
      .toEqual({ waitMs: 2500, waitFor: { path: 'phaseName', equals: 'prepare' }, query: 'layout=example' });
    expect(parseGameCaptureSettings({})).toBeUndefined();
    expect(parseGameCaptureSettings(undefined)).toBeUndefined();
    expect(() => parseGameCaptureSettings({ waitMs: 60_000 })).toThrow();
    expect(() => parseGameCaptureSettings({ script: [] })).toThrow();
  });
});

describe('telling the building agent its first-screen proof went stale', () => {
  it('names the screen, what changed and how to capture it again, and says nothing otherwise', () => {
    const note = renderFirstScreenProofTurnNote('art/references/02-combat-hud.png', { status: 'stale', screen: 'prepare', changed: ['inventory', 'images'] });
    expect(note).toContain('the comparison of the first screen (prepare) with art/references/02-combat-hud.png was taken before its entry in src/visuals.json, its pieces\' images changed');
    expect(note).toContain('game verify --steps run --screenshot --compare art/references/02-combat-hud.png --json');
    expect(note).toContain('--wait-for <openpixoState field>=<value>');
    expect(renderFirstScreenProofTurnNote('concept/a.png', { status: 'stale' })).toContain('before its inventory, target or images changed');
    for (const status of ['pending', 'needs-replay', 'reviewed'] as const) expect(renderFirstScreenProofTurnNote('concept/a.png', { status })).toBe('');
  });
});
