import { describe, expect, it } from 'vitest';
import { GAME_PLAYTEST_PRESETS, GAME_VIEWPORT_DEFAULT, GAME_VIEWPORT_PRESETS, gamePlaytestPreset, parseGamePlaytestRequest,
  parseGameViewport, parseGameViewportText, type GamePlaytestPoint, type GamePlaytestStep } from '../src/api/game-project.js';

// 2026-12-02: a portrait Phaser game (1080x1920) needed 540x960 and 1600x900 shots, and the
// capture was fixed at 1280x720, so its agent hand-rolled a headless-Chrome harness for 37 minutes.
describe('game capture viewport', () => {
  it('accepts a width and height from 320 to 3840 pixels and defaults to 1280x720', () => {
    expect(parseGameViewport(undefined)).toEqual({ width: 1280, height: 720 });
    expect(GAME_VIEWPORT_DEFAULT).toEqual({ width: 1280, height: 720 });
    expect(parseGameViewport({ width: 540, height: 960 })).toEqual({ width: 540, height: 960 });
    expect(parseGameViewport({ width: 320, height: 3840 })).toEqual({ width: 320, height: 3840 });
  });
  it.each([
    null, [540, 960], { width: 319, height: 960 }, { width: 540, height: 3841 }, { width: 540.5, height: 960 },
    { width: '540', height: 960 }, { width: 540 }, { width: 540, height: 960, scale: 2 }, { width: Infinity, height: 960 },
  ])('rejects %j', value => {
    expect(() => parseGameViewport(value)).toThrow(/viewport/i);
  });
  it('reads the CLI form WIDTHxHEIGHT', () => {
    expect(parseGameViewportText('540x960')).toEqual({ width: 540, height: 960 });
    expect(parseGameViewportText('1600X900')).toEqual({ width: 1600, height: 900 });
    expect(parseGameViewportText('390×844')).toEqual({ width: 390, height: 844 });
    for (const text of ['540', '540x', 'x960', '540x960x2', '-540x960', '540 x 960', '100x100', '540.5x960']) expect(() => parseGameViewportText(text)).toThrow(/viewport/i);
  });
  it('offers the sizes the UI lists, each one inside the bounds', () => {
    expect(GAME_VIEWPORT_PRESETS.map(size => size.width + 'x' + size.height)).toEqual(['1280x720', '1920x1080', '1600x900', '540x960', '390x844']);
    for (const size of GAME_VIEWPORT_PRESETS) expect(parseGameViewport({ width: size.width, height: size.height })).toEqual({ width: size.width, height: size.height });
  });
});

describe('playtest pointer bounds follow the chosen viewport', () => {
  it('accepts points inside a portrait viewport that are outside 1280x720, and records the viewport', () => {
    const parsed = parseGamePlaytestRequest({ viewport: { width: 540, height: 960 }, script: [{ click: [539, 959] }, { drag: { from: [10, 900], to: [270, 480] } }] });
    expect(parsed.viewport).toEqual({ width: 540, height: 960 });
    expect(parsed.script[0]).toEqual({ click: [539, 959] });
  });
  it.each([
    { viewport: { width: 540, height: 960 }, script: [{ click: [540, 10] }] },
    { viewport: { width: 540, height: 960 }, script: [{ move: [600, 100] }] },
    { viewport: { width: 1920, height: 1080 }, script: [{ click: [10, 1080] }] },
    { viewport: { width: 200, height: 960 } },
    { viewport: '540x960' },
  ])('rejects %j', input => {
    expect(() => parseGamePlaytestRequest(input)).toThrow();
  });
  it('accepts points of a wide viewport beyond 1280x720', () => {
    expect(() => parseGamePlaytestRequest({ viewport: { width: 1920, height: 1080 }, script: [{ click: [1900, 1000] }] })).not.toThrow();
  });
  it('leaves the request unchanged when no viewport is given', () => {
    expect(parseGamePlaytestRequest({ preset: 'observe' })).not.toHaveProperty('viewport');
  });
});

describe('presets scale to the chosen viewport', () => {
  const points = (script: GamePlaytestStep[]): GamePlaytestPoint[] => script.flatMap(step =>
    'click' in step ? [step.click] : 'move' in step ? [step.move] : 'mouseDown' in step ? [step.mouseDown]
      : 'mouseUp' in step ? [step.mouseUp] : 'drag' in step ? [step.drag.from, step.drag.to] : []);
  it.each(GAME_VIEWPORT_PRESETS.map(size => [size.width + 'x' + size.height, size] as const))('every preset parses at %s', (_name, size) => {
    const viewport = { width: size.width, height: size.height };
    for (const info of GAME_PLAYTEST_PRESETS) {
      const request = gamePlaytestPreset(info.id, { ...(info.seeded ? { seed: 99 } : {}), viewport });
      expect(request.viewport).toEqual(viewport);
      expect(parseGamePlaytestRequest(request)).toMatchObject({ viewport, preset: info.id });
    }
  });
  it('keeps the 1280x720 script exactly and stretches it to a phone screen', () => {
    const wide = gamePlaytestPreset('clickGrid'), phone = gamePlaytestPreset('clickGrid', { viewport: { width: 540, height: 960 } });
    expect(wide).not.toHaveProperty('viewport');
    expect(points(gamePlaytestPreset('clickGrid', { viewport: { width: 1280, height: 720 } }).script)).toEqual(points(wide.script));
    expect(points(wide.script)[0]).toEqual([360, 160]);
    expect(points(phone.script)[0]).toEqual([152, 213]);
    const xs = points(phone.script).map(([x]) => x), ys = points(phone.script).map(([, y]) => y);
    expect(Math.max(...xs)).toBeLessThan(540); expect(Math.max(...ys)).toBeLessThan(960);
    expect(Math.max(...ys)).toBeGreaterThan(700);
  });
  it('draws the same seeded sequence at every size', () => {
    const base = gamePlaytestPreset('monkey', { seed: 5 }).script, phone = gamePlaytestPreset('monkey', { seed: 5, viewport: { width: 390, height: 844 } }).script;
    expect(phone.map(step => Object.keys(step)[0])).toEqual(base.map(step => Object.keys(step)[0]));
  });
});
