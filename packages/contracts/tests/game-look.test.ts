import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_LOOKER } from '../src/api/game-look-page.js';
import { GameLookJudge, GameLooker, checkedGameLookReport, gameLookCutSide, gameLookLines, gameLookSeam, isGameLookPicture, parseGameLookNote, type GameLookLine, type GameLookPixels, type GameLookReport } from '../src/api/game-look.js';

const W = 640, H = 360, TILE = 500;
type Colour = [number, number, number, number?];
const paint = (width: number, height: number, channels: 3 | 4, at: (x: number, y: number) => Colour): GameLookPixels => {
  const data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const [r, g, b, a = 255] = at(x, y); data.set(channels === 4 ? [r, g, b, a] : [r, g, b], (y * width + x) * channels); }
  return { width, height, channels, data };
};
/** Soft spots of different sizes, as a painted wood has them. `around` makes the left end go on where the right one stops. */
const wood = (x: number, y: number, around: boolean): Colour => {
  let light = 0;
  for (const [size, much] of [[125, 46], [50, 30], [20, 16], [5, 8]] as const) {
    const count = TILE / size, dot = (cx: number, cy: number) => { const n = Math.sin((around ? (cx + count) % count : cx) * 127.1 + cy * 311.7 + size) * 43758.5453; return n - Math.floor(n); };
    const u = x / size, v = y / size, cx = Math.floor(u), cy = Math.floor(v), fx = u - cx, fy = v - cy;
    light += much * ((dot(cx, cy) * (1 - fx) + dot(cx + 1, cy) * fx) * (1 - fy) + (dot(cx, cy + 1) * (1 - fx) + dot(cx + 1, cy + 1) * fx) * fy);
  }
  // Without `around` it also gets lighter towards one side, as paintings do.
  const by = light + (around ? 0 : x * 0.06); return [30 + by * 0.4, 60 + by, 80 + by * 0.9];
};
/** The window at one moment of a run: the painting has moved by `moved`. */
const seenAt = (moved: number, around: boolean, over: (x: number, y: number) => Colour | null = () => null) => paint(W, H, 3, (x, y) => over(x, y) ?? wood((x + moved) % TILE, y, around));
const seam = (at: number, open: [number, number][] = [[0, H]], name = 'forest-bg'): GameLookLine => ({ kind: 'repeat', name, axis: 'x', at, tile: TILE, open });
const moments = [80, 150, 220, 290, 360, 420];
const judged = (picture: (moved: number) => GameLookPixels, line: (moved: number) => GameLookLine = moved => seam(TILE - moved), copies = new Map<number, GameLookPixels>()) => {
  const judge = new GameLookJudge({ notes: moments.map((moved, i) => ({ atMs: i * 1000, lines: [line(moved)] })), copies: [] }, copies);
  moments.forEach((moved, i) => judge.add(i * 1000, picture(moved), W)); return judge.report();
};

describe('a background that repeats', () => {
  it('is told when its ends do not meet', () => {
    // r2-escape-run, 2026-12-30: a hard line nearly all the time, and the agent called the pictures "super clean".
    const { seams } = judged(moved => seenAt(moved, false));
    expect(seams).toMatchObject([{ name: 'forest-bg', axis: 'x', seen: 6, of: 6 }]);
    expect(moments.map(moved => TILE - moved)).toContain(Math.round(seams[0]!.at / 10) * 10);
  });
  it('is not told when they meet, nor at any other place of the same painting', () => {
    expect(judged(moved => seenAt(moved, true)).seams).toEqual([]);
    const picture = seenAt(80, false);
    expect([60, 100, 140, 180, 220, 260, 300, 340, 480, 520, 560].filter(at => gameLookSeam(picture, seam(at))?.seen)).toEqual([]);
  });
  it('is not told for stone tiles, whose joints are everywhere', () => {
    expect(judged(moved => seenAt(moved, true, (x, y) => (x + moved) % 50 < 2 || y % 50 < 2 ? [20, 20, 24] : null)).seams).toEqual([]);
  });
  it('is not told where other things stand in front of it, or when it showed only once', () => {
    expect(gameLookSeam(seenAt(80, false), seam(420, [[0, 30]]))).toBeNull();
    expect(judged(moved => seenAt(moved, moved !== 80)).seams).toEqual([]);
  });
  it('is found in a picture that is smaller than the window, and from top to bottom as well', () => {
    const judge = new GameLookJudge({ notes: [0, 1, 2].map(atMs => ({ atMs, lines: [{ ...seam(840, [[0, 720]]), tile: 1000 }] })), copies: [] }, new Map());
    for (const atMs of [0, 1, 2]) judge.add(atMs, seenAt(80, false), 1280);
    expect(judge.report().seams[0]!.at).toBeCloseTo(840, -1);
    const turned = paint(H, W, 3, (x, y) => wood((y + 80) % TILE, x, false));
    expect(gameLookSeam(turned, { ...seam(420), axis: 'y' })).toMatchObject({ seen: true });
  });
});

/** A wave: its left side is where the painter's canvas ended, its crest is ragged. */
const crest = (y: number) => 60 + 50 * Math.sin(y / 9) + y * 0.4 + 9 * Math.sin(y * 1.7);
const wave = paint(200, 200, 4, (x, y) => y > 12 && x < crest(y) ? [20 + 60 * Math.abs(Math.sin(y / 7 + x / 30)), 70 + 90 * Math.abs(Math.sin(y / 7 + x / 30)), 140, 255] : [0, 0, 0, 0]);
const board = (left: (y: number) => number, right: (y: number) => number, colour: (x: number, y: number) => Colour) => paint(200, 200, 4, (x, y) => x >= left(y) && x < right(y) ? colour(x, y) : [0, 0, 0, 0]);
const grain = (x: number, y: number): Colour => [90 + 50 * Math.sin(y / 6), 60 + 30 * Math.sin(y / 6 + x / 20), 40];

describe('a picture that was cut off', () => {
  const place: [number, number, number, number] = [206, 406, 100, 300], cut = (): GameLookLine => ({ kind: 'cut', name: 'flood-wave', axis: 'x', at: 209, tile: 200, open: [[112, 300]], copy: 1, side: 'left', place });
  const over = (from = 206) => (x: number, y: number): Colour | null => { const i = ((y - 100) * 200 + x - from) * 4; return x >= from && x < from + 200 && y >= 100 && y < 300 && wave.data[i + 3] ? [wave.data[i]!, wave.data[i + 1]!, wave.data[i + 2]!] : null; };
  it('has one side that is straight while the painting goes on up to it', () => {
    expect(gameLookCutSide(wave, 'left')).toBe(0);
    expect(gameLookCutSide(wave, 'right')).toBeNull();
  });
  it('is no panel, no plank, no pole with an outline and no ragged thing', () => {
    expect(gameLookCutSide(board(() => 10, () => 190, grain), 'left')).toBeNull();
    expect(gameLookCutSide(board(() => 10, y => 100 + 40 * Math.sin(y / 9), (x, y) => x < 14 ? [24, 16, 12] : grain(x, y)), 'left')).toBeNull();
    expect(gameLookCutSide(board(() => 10, y => 100 + 40 * Math.sin(y / 9), () => [120, 90, 60]), 'left')).toBeNull();
    // An outline whose tone changes along it, as a painted one does, and half a ball with one straight side.
    expect(gameLookCutSide(board(() => 10, y => 100 + 40 * Math.sin(y / 9), (x, y) => x < 14 ? grain(x, y).map(value => value! * 0.4) as [number, number, number] : grain(x, y)), 'left')).toBeNull();
    expect(gameLookCutSide(board(() => 10, y => 10 + Math.sqrt(Math.max(0, 9800 - (y - 100) ** 2)), (x, y) => x < 13 ? [30, 24, 24] : grain(x, y)), 'left')).toBeNull();
    expect(gameLookCutSide(board(y => 40 + 20 * Math.sin(y / 5), y => 100 + 40 * Math.sin(y / 9), grain), 'left')).toBeNull();
  });
  it('is told where it stops on the screen, also when the camera shook a little', () => {
    const { cuts } = judged(moved => seenAt(moved, true, over(moved === 80 ? 202 : 206)), cut, new Map([[1, wave]]));
    expect(cuts).toMatchObject([{ name: 'flood-wave', side: 'left', seen: 6, of: 6 }]);
    expect(Math.abs(cuts[0]!.at - 206)).toBeLessThanOrEqual(5);
  });
  it('is not told when the picture on the screen shows no end there', () => {
    expect(judged(moved => seenAt(moved, true), cut, new Map([[1, wave]])).cuts).toEqual([]);
    expect(judged(moved => seenAt(moved, true, over()), cut, new Map()).cuts).toEqual([]);
  });
});

/** What the watcher hands on, with things that are full rectangles. */
const see = (order: object[], covers = (thing: { box: number[] }, x: number, y: number) => x >= thing.box[0]! && x < thing.box[2]! && y >= thing.box[1]! && y < thing.box[3]!): { lines: GameLookLine[] } => {
  const window: Record<string, unknown> = { innerWidth: 1280, innerHeight: 720, __pixoWatch: { drawn: () => ({ order, boxOf: (thing: { box: number[] }) => thing.box, covers, plain: (name: string) => name }) } };
  window.window = window; const context = createContext(window); runInContext(GAME_LOOKER, context);
  return JSON.parse(String(runInContext('window.__pixoLook.see(0)', context)));
};
const full = 'f'.repeat(256), thing = (it: object, box: number[], one: object = {}) => ({ it, box, alpha: 1, group: 0, layer: { id: 1, at: [1, 0, 1, 0] }, at: [box[2]! - box[0]!, 0, 0, box[3]! - box[1]!, box[0], box[1]], one: { name: 'forest-1', kind: 'forest', mask: full, flags: 0, ...one } });
const tiles = (moved: number, frame = { width: 1000, height: 720 }) => thing({ type: 'TileSprite', width: 1280, height: 720, tilePositionX: moved, tilePositionY: 0, tileScaleX: 1, tileScaleY: 1, displayFrame: frame, displayTexture: { key: 'forest-bg' } }, [0, 0, 1280, 720]);

describe('the places a page names', () => {
  it('are where a tiled painting begins again, without what stands in front', () => {
    expect(see([tiles(300)]).lines).toMatchObject([{ kind: 'repeat', name: 'forest-bg', axis: 'x', at: 700, tile: 1000, open: [[0, 720]] }]);
    expect(see([tiles(300), thing({ type: 'Image' }, [600, 400, 800, 720])]).lines).toMatchObject([{ open: [[0, 400]] }]);
  });
  it('are not those of small ground tiles', () => { expect(see([tiles(30, { width: 64, height: 64 })]).lines).toEqual([]); });
  it('are where pictures of one family meet from end to end of the window, not between cards', () => {
    const row = [0, 640].map((x, i) => thing({ type: 'Image' }, [x, 0, x + 640, 720], { name: `hills-${i}`, kind: 'hills' }));
    expect(see(row).lines).toMatchObject([{ kind: 'repeat', name: 'hills-1', at: 640 }]);
    expect(see([200, 500, 800].map(x => thing({ type: 'Image' }, [x, 100, x + 300, 600], { name: 'card', kind: 'card' }))).lines).toEqual([]);
    expect(see([thing({ type: 'Image' }, [0, 0, 1280, 720])]).lines).toEqual([]);
  });
});

describe('what a page says', () => {
  it('is read field by field', () => {
    const line = seam(440);
    expect(parseGameLookNote({ lines: [line, null, { ...line, at: 'x' }, { ...line, open: [[5, 1], 'all'] }, { ...line, kind: 'cut' }, { ...line, name: 'a\nb' }], copies: [[1, 'AAAA'], [2, '<svg>'], 3] }, 7))
      .toEqual({ note: { atMs: 7, lines: [line, { ...line, open: [] }] }, copies: [[1, 'AAAA']], inks: [] });
    expect(parseGameLookNote('nothing', 7)).toEqual({ note: { atMs: 7, lines: [] }, copies: [], inks: [] });
  });
  it('asks for a picture when a line is due, a few times and not at once', () => {
    const looker = new GameLooker(), wanted: string[] = [];
    for (let ms = 0; ms < 60_000; ms += 1000) { const name = looker.wants(looker.add({ lines: [seam(440)] }, ms, false)); if (name) { wanted.push(name); looker.add({ lines: [seam(440)] }, ms, true); } }
    expect(wanted).toEqual(['pixo-look#1', 'pixo-look#2', 'pixo-look#3']); expect(wanted.every(isGameLookPicture)).toBe(true);
    expect(looker.seen()!.notes.map(note => note.atMs)).toEqual([0, 2000, 4000]);
    expect(new GameLooker().seen()).toBeNull();
  });
});

describe('the report', () => {
  const report: GameLookReport = { seams: [{ name: 'forest-bg', axis: 'x', at: 440, atMs: 35_000, seen: 38, of: 40 }], cuts: [{ name: 'flood-wave', side: 'left', at: 206, atMs: 48_200, seen: 5, of: 6 }],
    unplaced: [{ name: 'prop-fall-trunk-a', picture: 'public/assets/props/fall-trunk-a.png', file: 'src/game/assets.ts', line: 52 }], still: [{ burst: 'big-hit', pictures: 12, atMs: 12_300 }] };
  it('says each thing in one plain sentence, with the tool that solves it', () => {
    expect(gameLookLines(report)).toEqual([
      'forest-bg repeats and its ends do not meet: a hard line from top to bottom at x 440 (35.0 s), in 38 of 40 looks. In a side-view place `pixo game map` joins paintings into a loop without a cut ("back").',
      'flood-wave ends in a straight cut inside the screen: its left side, at x 206 (48.2 s), in 5 of 6 looks. A player sees where the painting stops.',
      'Loaded and never shown, because nothing else in the game names it: public/assets/props/fall-trunk-a.png (src/game/assets.ts:52). What does a player see in its place?',
      'Nothing changes in the 12 pictures of the burst big-hit (12.3 s). Was the game paused, or in a menu? They show no such moment.',
    ]);
  });
  it('is copied field by field from a file', () => {
    expect(checkedGameLookReport({ ...report, more: 1, still: [{ ...report.still[0], more: 1 }] })).toEqual(report);
    for (const lie of ['fine', null, {}, { ...report, seams: [{ ...report.seams[0], seen: 41 }] }, { ...report, unplaced: [{ ...report.unplaced[0], picture: '../../secret.png' }] }, { ...report, still: Array(9).fill(report.still[0]) }, { ...report, cuts: [{ ...report.cuts[0], name: 'a\nb' }] }])
      expect(checkedGameLookReport(lie)).toBeNull();
  });
});
