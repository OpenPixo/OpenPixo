import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  gameComparisonLines,
  checkedGameDrawingFaults, GAME_CLOSEUP_COUNT, GAME_CLOSEUP_SIZE, GAME_DRAWING_HOOK, GAME_DRAWING_MAX_CHARS, GAME_DRAWING_PROBE, gameCloseups, gameDrawingFaults, gameDrawingFaultLines, gameDrawingFaultText,
  parseGameDrawing, type GameDrawing, type GameDrawingFault, type GameDrawnItem,
} from '../src/index.js';

const picture = (name: string, box: GameDrawnItem['box'], scale: [number, number], over: Partial<GameDrawnItem> = {}): GameDrawnItem => ({ kind: 'picture', name, box, scale, source: [260, 181], ...over });
const text = (name: string, size: number, over: Partial<GameDrawnItem> = {}): GameDrawnItem => ({ kind: 'text', name, size, box: [0.4, 0.4, 0.1, 0.05], scale: [1, 1], font: 'Round', fontLoaded: true, ...over });
const drawing = (...items: GameDrawnItem[]): GameDrawing => ({ width: 1920, height: 1080, items });
const kinds = (...items: GameDrawnItem[]) => gameDrawingFaults(drawing(...items)).map(fault => `${fault.kind} ${fault.name}`);

// 弹弓小巫师 run, 2026-12-26: every screen had the layout of its picture, drawn from small pieces pulled large.
describe('what a player would see as wrong', () => {
  it('names a small frame that was pulled large, with both sizes', () => {
    const [fault] = gameDrawingFaults(drawing(picture('panel-purple-gold', [0.65, 0.12, 0.29, 0.78], [2.18, 4.64])));
    expect(fault).toEqual({ kind: 'enlarged', name: 'panel-purple-gold', source: [260, 181], shown: [567, 840], scale: [2.18, 4.64] });
    expect(gameDrawingFaultText(fault!)).toMatch(/^panel-purple-gold \(260×181 px\) is enlarged to 567×840: 2\.2× wide, 4\.6× tall/);
  });

  it('names a picture squeezed out of proportion, and leaves breathing animations alone', () => {
    expect(kinds(picture('preview', [0.7, 0.2, 0.25, 0.15], [0.31, 0.19]), picture('hero', [0.1, 0.5, 0.1, 0.2], [1.05, 0.95]))).toEqual(['stretched preview']);
  });

  // 堕天, 2026-12-29: the wings on every panel, 190×30 on a 1920×1080 screen, were pulled to 2.7 times their width.
  it('judges a small picture of the interface, but no stone or plank of a level, and no ground laid flat in a small map', () => {
    const wings = picture('wings', [0.4, 0.1, 0.1, 0.028], [0.81, 0.3]);
    expect(kinds({ ...wings, control: true })).toEqual(['stretched wings']);
    expect(kinds(wings)).toEqual([]);
    expect(kinds({ ...wings, box: [0.4, 0.1, 0.02, 0.03], control: true })).toEqual([]);
    expect(kinds(picture('soil', [0.8, 0.1, 0.13, 0.11], [0.24, 0.115], { ground: true, control: true }))).toEqual([]);
    expect(kinds(picture('soil', [0.3, 0.1, 0.4, 0.4], [3, 3], { ground: true, control: true }))).toEqual(['enlarged soil']);
  });

  it('names a picture again where it is pulled to quite another size', () => {
    const map = picture('panel', [0.82, 0.02, 0.16, 0.19], [0.61, 0.32], { source: [493, 640] });
    expect(gameDrawingFaults(drawing(map, { ...map, scale: [0.63, 0.32] }, picture('panel', [0.1, 0.1, 0.46, 0.77], [1.8, 1.3], { source: [493, 640], pixelated: true }))))
      .toMatchObject([{ kind: 'stretched', shown: [311, 205] }, { kind: 'stretched', shown: [887, 832] }]);
  });

  it('allows a painted backdrop a little more, and glows, pixel art and tiny parts any size', () => {
    expect(kinds(
      picture('backdrop', [0, 0, 1, 1], [1.5, 1.5]),
      picture('glow', [0.2, 0.2, 0.4, 0.4], [6, 6], { soft: true }),
      picture('pixel-hero', [0.2, 0.2, 0.2, 0.3], [4, 4], { pixelated: true }),
      picture('plank', [0.5, 0.5, 0.05, 0.02], [1.6, 0.4]),
    )).toEqual([]);
    expect(kinds(picture('backdrop', [0, 0, 1, 1], [1.8, 1.8]))).toEqual(['enlarged backdrop']);
  });

  it('measures text for a phone, larger for Chinese, whatever size the game draws at', () => {
    expect(gameDrawingFaults(drawing(text('需 18 星', 21), text('Best 1200', 25), text('最高分', 27)))).toEqual([{ kind: 'small-text', name: '需 18 星', size: 14, least: 18, by: 1.5 }]);
    // The same letters on an upright game of 720 px.
    expect(gameDrawingFaults({ ...drawing(text('最高分', 18)), width: 720, height: 1280 })).toEqual([]);
  });

  it('says in words and in the game\'s own pixels which letters are too small, all in one line', () => {
    const day = gameDrawingFaults(drawing(text('需 18 星', 21), text('最高分', 24), text('Best 1200', 30))), evening = gameDrawingFaults(drawing(text('需 18 星', 21), picture('sign', [0.3, 0.6, 0.15, 0.15], [1, 0.6])));
    const lines = gameComparisonLines([{ drawing: day }, { drawing: evening }, {}]);
    expect(lines[0]).toMatch(/^2 texts are too small to read, such as "需 18 星": letters of 21 px, where 27 px is the least\./u);
    expect(lines).toHaveLength(2); expect(lines[1]).toMatch(/^sign .*squeezed/u);
    expect(gameComparisonLines([{ drawing: [{ kind: 'size', name: 'owl', shown: [40, 40], wanted: [50, 50] }] }])).toEqual([]);
  });

  it('keeps art that is drawn larger than painted in the report and out of what the agent is told', () => {
    const faults = gameDrawingFaults(drawing(picture('backdrop', [0, 0, 1, 1], [1.8, 1.8]), picture('sign', [0.3, 0.6, 0.15, 0.15], [1, 0.6])));
    expect(faults.map(({ kind }) => kind)).toEqual(['enlarged', 'stretched']);
    for (const lines of [gameComparisonLines([{ drawing: faults }]), gameDrawingFaultLines(faults)]) expect(lines).toEqual([expect.stringMatching(/^sign .*squeezed/u)]);
    // Of many alike the first five are enough.
    expect(gameComparisonLines([{ drawing: Array.from({ length: 7 }, (_, i) => ({ ...faults[1]!, name: `sign-${i}` })) }])).toHaveLength(5);
  });

  it('names a font the game never loaded and a missing picture, each once and the worst first', () => {
    expect(kinds(text('Start', 40, { font: 'Marker', fontLoaded: false }), text('Stop', 40, { font: 'Marker', fontLoaded: false }),
      picture('__MISSING', [0.1, 0.1, 0.1, 0.1], [1, 1], { missing: true }))).toEqual(['missing-picture __MISSING', 'font Start']);
    expect(kinds(text('Go', 40, { font: 'sans-serif', fontLoaded: false }), text('Up', 40, { font: 'Arial', fontLoaded: false }))).toEqual([]);
  });
});

describe('what comes from a page or an agent process', () => {
  it('reads the probe and drops what it could not have written', () => {
    const good = drawing(picture('panel', [0, 0, 0.5, 0.5], [1, 1]), text('Go', 40));
    expect(parseGameDrawing(JSON.stringify(good))).toEqual(good);
    expect(parseGameDrawing(JSON.stringify({ ...good, items: [{ kind: 'picture', name: 'x' }, { kind: 'script' }, null] }))?.items).toEqual([]);
    for (const bad of [undefined, null, 5, '', '{', '[]', '{"width":0,"height":1,"items":[]}', ' '.repeat(GAME_DRAWING_MAX_CHARS + 1)]) expect(parseGameDrawing(bad)).toBeNull();
  });

  it('keeps the figure a Godot game describes, and drops one it could not have written', () => {
    const shape = '07e0'.repeat(16), item = picture('hero', [0.3, 0.3, 0.1, 0.3], [1, 1], { shape });
    const good = drawing(item, picture('half', [0.3, 0.3, 0.1, 0.3], [1, 1], { cut: true }));
    expect(parseGameDrawing(JSON.stringify(good))).toEqual(good);
    for (const bad of ['', 'f'.repeat(63), 'g'.repeat(64), 5]) expect(parseGameDrawing(JSON.stringify(drawing({ ...item, shape: bad as string })))?.items).toEqual([]);
  });

  it('accepts only faults of a known shape', () => {
    const faults = gameDrawingFaults(drawing(picture('panel', [0, 0, 0.5, 0.5], [3, 3]), text('小', 10), text('Go', 40, { fontLoaded: false })));
    expect(checkedGameDrawingFaults(JSON.parse(JSON.stringify(faults)))).toEqual(faults);
    for (const bad of [null, {}, [{ kind: 'enlarged', name: 'x' }], [{ kind: 'other', name: 'x' }], Array(21).fill(faults[0])]) expect(checkedGameDrawingFaults(bad)).toBeNull();
  });

  it('sees every game a page starts and leaves its objects as they were', () => {
    const page = runInNewContext(`${GAME_DRAWING_HOOK.replaceAll('window', 'globalThis')};
      class Game { constructor() { this.isBooted = false; } } const game = new Game(); game.isBooted = true;
      ({ seen: globalThis.__pixoPhaserGames.length, same: globalThis.__pixoPhaserGames[0] === game, own: Object.keys(game).join(), booted: game.isBooted, plain: Object.keys({}).length })`) as unknown;
    expect(page).toEqual({ seen: 1, same: true, own: 'isBooted', booted: true, plain: 0 });
  });

  it('answers null on a page without a Phaser game', () => {
    expect(runInNewContext(GAME_DRAWING_PROBE, { window: {} })).toBeNull();
    expect(runInNewContext(GAME_DRAWING_PROBE, {})).toBeNull();
  });
});

describe('the spots looked at up close', () => {
  const page = { width: 1600, height: 900 };
  const [w, h] = [GAME_CLOSEUP_SIZE.width / page.width, GAME_CLOSEUP_SIZE.height / page.height];

  it('takes the corner of the panel, the main button, the texts and what was measured as wrong', () => {
    const spots = gameCloseups(drawing(
      picture('backdrop', [0, 0, 1, 1], [1, 1]), picture('panel', [0.62, 0.12, 0.3, 0.78], [2.2, 4.6]), picture('start', [0.66, 0.75, 0.22, 0.12], [1, 1], { pressable: true }),
      text('骷髅城堡', 80, { box: [0.3, 0.05, 0.3, 0.1] }), text('需 18 星', 21, { box: [0.02, 0.5, 0.05, 0.03] }), picture('sign', [0.3, 0.6, 0.15, 0.15], [1, 0.6]),
    ), page);
    expect(spots.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['panel panel', 'button start', 'large-text 骷髅城堡', 'small-text 需 18 星', 'picture panel', 'picture sign']);
    // Every cut-out lies inside the page.
    for (const { at } of spots) {
      expect(at[0] - w / 2).toBeGreaterThanOrEqual(-1e-9); expect(at[0] + w / 2).toBeLessThanOrEqual(1 + 1e-9);
      expect(at[1] - h / 2).toBeGreaterThanOrEqual(-1e-9); expect(at[1] + h / 2).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('covers the screen evenly when nothing was measured', () => {
    expect(gameCloseups(null, page)).toHaveLength(GAME_CLOSEUP_COUNT);
    expect(new Set(gameCloseups(null, page).map(spot => spot.kind))).toEqual(new Set(['place']));
  });

  it('keeps the grid of covered cells, and drops one of another size', () => {
    const page = { width: 1920, height: 1080, items: [] };
    expect(parseGameDrawing(JSON.stringify({ ...page, covered: '01'.repeat(288) }))?.covered).toHaveLength(576);
    for (const covered of ['01', 'x'.repeat(576), 5]) expect(parseGameDrawing(JSON.stringify({ ...page, covered }))).toEqual(page);
  });

  it('says how a screen differs from its picture, and accepts only what the comparison can produce', () => {
    const faults: GameDrawingFault[] = [{ kind: 'too-sharp', name: 'castle', share: 0.7 }, { kind: 'too-soft', name: 'castle', share: 0.4 },
      { kind: 'size', name: 'tile', shown: [213, 214], wanted: [241, 242] }, { kind: 'colour', name: 'button', shown: '#63249c', wanted: '#653388' },
      { kind: 'missing-part', name: 'coin2', share: 0.98 }];
    expect(checkedGameDrawingFaults(faults)).toEqual(faults);
    expect(faults.map(gameDrawingFaultText)).toEqual([expect.stringMatching(/^castle is in focus where the picture is not \(70% /u), expect.stringMatching(/^castle is blurred where the picture is crisp \(40% /u),
      "tile is shown at 213×214, but about 241×242 in the picture. Show it at the picture's size.", expect.stringMatching(/^button is mostly #63249c, but #653388 in the picture\./u),
      expect.stringMatching(/^coin2 is in the picture, but missing or changed on the screen \(98% /u)]);
    for (const wrong of [{ ...faults[0], share: 2 }, { ...faults[4], share: '1' }, { ...faults[2], wanted: [1] }, { ...faults[3], shown: 'red;' }]) expect(checkedGameDrawingFaults([wrong])).toBeNull();
  });
});
