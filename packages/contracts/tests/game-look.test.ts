import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_LOOKER } from '../src/api/game-look-page.js';
import { GameLookJudge, GameLooker, checkedGameLookReport, gameLookCutSide, gameLookLines, gameLookSeam, gameLookWrapSide, isGameLookPicture, parseGameLookNote, type GameLookLine, type GameLookPixels, type GameLookReport } from '../src/api/game-look.js';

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
  it('is told for the neighbour it does not meet, however often the painting meets itself', () => {
    // r1-escape-run, 2026-12-30: the third part of the wood was looked at 13 times where it met itself.
    const after = (besides: (string | undefined)[], bad: (string | undefined)[]) => {
      const judge = new GameLookJudge({ notes: besides.map((beside, atMs) => ({ atMs, lines: [{ ...seam(TILE - 80, undefined, 'bg-sec3'), ...(beside ? { beside } : {}) }] })), copies: [] }, new Map());
      besides.forEach((beside, atMs) => judge.add(atMs, seenAt(80, !bad.includes(beside), () => null), W)); return judge.report().seams;
    };
    const often = Array.from({ length: 6 }, () => undefined);
    expect(after([...often, 'bg-sec2', 'bg-sec2', 'bg-sec2'], ['bg-sec2'])).toMatchObject([{ name: 'bg-sec3', beside: 'bg-sec2', seen: 3, of: 3 }]);
    // Two joins of one painting that fail are one thing to repair, told once.
    expect(after(['bg-sec2', 'bg-sec2', undefined, undefined], ['bg-sec2', undefined])).toMatchObject([{ seen: 4, of: 4 }]);
    expect(after([...often, 'bg-sec2'], ['bg-sec2'])).toEqual([]);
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
  it('is found in glittering water, which is full of lines itself', () => {
    // r3-pond-beat, 2026-12-30: a second copy of the pond began with its bright shore, straight across the title.
    const glitter = (x: number, y: number): Colour => { const light = 40 * Math.sin(y * 0.9 + Math.sin(x / 60)) + 30 * Math.sin(y * 0.37 + x / 90); return [70 + light, 90 + light, 80 + light * 0.4]; };
    const pond = (from: number) => paint(W, H, 3, (x, y) => y < from ? glitter(x, y) : y < from + 14 ? [235, 205, 140] : glitter(x, y - from));
    const line = (at: number): GameLookLine => ({ ...seam(at, [[0, W]], 'pond'), axis: 'y' });
    expect(gameLookSeam(pond(200), line(200))).toMatchObject({ seen: true });
    expect([60, 90, 120, 150, 250, 280, 300].filter(at => gameLookSeam(pond(200), line(at))?.seen)).toEqual([]);
    expect(gameLookSeam(pond(H), line(200))).toMatchObject({ seen: false });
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
  it('is told after one look when nothing else can be meant, as with a wave that is only near for a second', () => {
    const looked = (times: number, picture: GameLookPixels) => { const at = Array.from({ length: times }, (_, atMs) => atMs), judge = new GameLookJudge({ notes: at.map(atMs => ({ atMs, lines: [cut()] })), copies: [] }, new Map([[1, wave]])); for (const atMs of at) judge.add(atMs, picture, W); return judge.report().cuts; };
    const calm = (x: number, y: number): Colour => over()(x, y) ?? [30, 120 + y / 12, 130];
    expect(looked(1, paint(W, H, 3, calm))).toMatchObject([{ name: 'flood-wave', side: 'left', seen: 1, of: 1 }]);
    // The same end in front of something busy needs a second look.
    const busy = paint(W, H, 3, (x, y) => over()(x, y) ?? (y % 10 < 4 && x % 8 < 4 ? [30, 60, 60] : [30, 120, 130]));
    expect(looked(1, busy)).toEqual([]); expect(looked(2, busy)).toMatchObject([{ seen: 2, of: 2 }]);
  });
  it('is told just inside the window too, by the few columns that are left beside it', () => {
    const near = (x: number, y: number): Colour | null => over(13)(x, y), line: GameLookLine = { ...cut(), at: 16, place: [13, 213, 100, 300] };
    const once = (behind: (x: number, y: number) => Colour) => { const judge = new GameLookJudge({ notes: [{ atMs: 0, lines: [line] }], copies: [] }, new Map([[1, wave]])); judge.add(0, paint(W, H, 3, (x, y) => near(x, y) ?? behind(x, y)), W); return judge.report().cuts; };
    const [told] = once((_x, y) => [30, 120 + y / 12, 130]); expect(told).toMatchObject({ name: 'flood-wave', seen: 1, of: 1 }); expect(Math.abs(told!.at - 13)).toBeLessThanOrEqual(2);
    // Nothing can be said beside bars that are as hard as the end itself.
    expect(once((x, y) => x % 6 < 3 ? [230, 230, 230] : [30, 120 + y / 12, 130])).toEqual([]);
  });
});

/** A bust: a round head and shoulders whose painter's canvas ended at the chest, so its stripes and folds run into the lower side. */
const shoulder = (y: number) => y < 90 ? Math.sqrt(Math.max(0, 1600 - (y - 50) ** 2)) : 40 + 45 * Math.min(1, (y - 90) / 60) + 4 * Math.sin(y);
const cloth = (x: number, y: number): Colour => [120 + 70 * Math.sin(x / 7), 70 + 40 * Math.sin(x / 11 + y / 40), 60 + 30 * Math.sin(x / 5)];
const bust = paint(200, 200, 4, (x, y) => y >= 10 && Math.abs(x - 100) < shoulder(y) ? [...cloth(x, y), 255] as unknown as Colour : [0, 0, 0, 0]);

describe('a figure painted only down to a straight line', () => {
  // my-game-3, 2026-12-30: the fox at the window lay with her waist on the ledge she should have stood behind.
  const place: [number, number, number, number] = [200, 400, 120, 320], line = (more: Partial<GameLookLine> = {}): GameLookLine => ({ kind: 'cut', name: 'fox-sheet 13', axis: 'y', at: 317, tile: 200, open: [[216, 384]], copy: 1, side: 'bottom', place, ...more });
  const figure = (x: number, y: number): Colour | null => { const i = ((y - 120) * 200 + x - 200) * 4; return x >= 200 && x < 400 && y >= 120 && y < 320 && bust.data[i + 3] ? [bust.data[i]!, bust.data[i + 1]!, bust.data[i + 2]!] : null; };
  const wall = (_x: number, y: number): Colour => y < 300 ? [60, 60, 140] : [230, 180, 120];
  const told = (behind: (x: number, y: number) => Colour, over: (x: number, y: number) => Colour | null = () => null, lines = [line()]) => {
    const judge = new GameLookJudge({ notes: [0, 1, 2].map(atMs => ({ atMs, lines })), copies: [] }, new Map([[1, bust]]));
    for (const atMs of [0, 1, 2]) judge.add(atMs, paint(W, H, 3, (x, y) => over(x, y) ?? figure(x, y) ?? behind(x, y)), W); return judge.report().cuts;
  };
  it('is cut there, unlike one with a drawn lower edge, a crate or a figure on its feet', () => {
    expect(gameLookCutSide(bust, 'bottom')).toBeGreaterThan(0.98); for (const side of ['left', 'right'] as const) expect(gameLookCutSide(bust, side)).toBeNull();
    const but = (change: (x: number, y: number, own: number[]) => number[]) => gameLookCutSide(paint(200, 200, 4, (x, y) => change(x, y, [...bust.data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)]) as unknown as Colour), 'bottom');
    expect(but((_x, y, own) => y > 195 && own[3] ? [40, 24, 16, 255] : own)).toBeNull();
    expect(but((x, y) => [...cloth(x, y), 255] as number[])).toBeNull();
    expect(but((x, y, own) => y > 150 + 45 * Math.abs(Math.sin(x / 13)) ? [0, 0, 0, 0] : own)).toBeNull();
  });
  it('is told when the line lies in the middle of what is behind it', () => {
    const [cut, ...more] = told(wall); expect(more).toEqual([]); expect(cut).toMatchObject({ name: 'fox-sheet 13', side: 'bottom', seen: 3, of: 3, x: 300 }); expect(Math.abs(cut!.at - 320)).toBeLessThanOrEqual(3);
  });
  it('is fine when it ends where a table or a floor begins, for then the line goes on beside it', () => {
    expect(told((_x, y) => y < 320 ? [60, 60, 140] : [230, 180, 120])).toEqual([]);
    expect(told((x, y) => y < 320 ? [60, 60, 140] : (y - 320) % 14 < 2 ? [120, 80, 40] : [230, 180, 120 + x % 9])).toEqual([]);
  });
  it('is fine under a box that nothing tells of, and when something else lies there', () => {
    expect(told(wall, (x, y) => y >= 305 && y < 340 && x > 190 && x < 420 ? [20, 30, 60] : null)).toEqual([]);
    // A name plate over her waist that ends where she does.
    expect(told(wall, (x, y) => y >= 290 && y < 320 && x > 208 && x < 392 ? [20, 30, 60] : null)).toEqual([]);
    expect(told(wall, (x, y) => y >= 316 && y < 350 && x > 120 && x < 520 ? [20, 30, 60] : null)).toEqual([]);
  });
  it('is told of a small portrait that lies across its ring, and not of one on a plain box', () => {
    // r3c-camp-day and r1-boss-duel, 2026-12-30: 48 px over a painted ring, 64 px on the dark bar of the HUD.
    const small = line({ name: 'portrait-aci', at: 247, tile: 48, place: [300, 348, 200, 248], open: [[304, 344]] }), face = (x: number, y: number) => x >= 300 && x < 348 && y >= 200 && y < 248 ? figure(200 + Math.floor((x - 300) * 200 / 48), 120 + Math.floor((y - 200) * 200 / 48)) : null;
    const look = (behind: (x: number, y: number) => Colour) => told(behind, (x, y) => face(x, y) ?? behind(x, y), [small]);
    expect(look((x, y) => Math.abs(Math.hypot(x - 324, y - 222) - 28) < 3 ? [150, 100, 50] : Math.hypot(x - 324, y - 222) < 28 ? [30, 26, 30] : [40, 90, 60])).toMatchObject([{ name: 'portrait-aci' }]);
    expect(look(() => [12, 16, 26])).toEqual([]);
  });
  it('is one line for a whole row of them', () => {
    // r3c-camp-day, 2026-12-30: five followers in five rings, all cut at the chest.
    const side = (by: number, name: string) => line({ name, place: [200 + by, 400 + by, 120, 320], open: [[216 + by, 384 + by]] }), row = (x: number, y: number) => figure(x + 190, y) ?? figure(x, y) ?? figure(x - 190, y);
    expect(told(wall, row, [side(-190, 'portrait-aci'), side(0, 'portrait-adun'), side(190, 'portrait-yepo')])).toMatchObject([{ name: 'portrait-aci', others: ['portrait-adun', 'portrait-yepo'] }]);
  });
});

/** A veil that is dark at its left and fades out before its right side, on a canvas of 256 by 64. */
const veil = paint(256, 64, 4, x => [8, 30, 50, x < 190 ? 245 : Math.max(0, 245 * (1 - (x - 190) / 65))]);

describe('a picture that lets its other side show through', () => {
  // r3-escape-run, 2026-12-30: "a dark line beside the wave". WebGL repeats pictures whose sides are powers of two.
  const line = (): GameLookLine => ({ kind: 'wrap', name: 'flood-body', axis: 'x', at: 400, tile: 512, open: [[0, H]], copy: 1, side: 'right', place: [-112, 400, 0, H], size: [256, 64] });
  const dark = (x: number, y: number, moved: number, thin = true): Colour => { const [r, g, b] = wood((x + moved) % TILE, y, true), much = thin && x === 399 ? 0.55 : 1; return [r * much, g * much, b * much]; };
  it('fades out at one side and is painted at the other', () => {
    expect(gameLookWrapSide(veil, 'right')).toEqual([[0, 1]]);
    for (const side of ['left', 'top', 'bottom'] as const) expect(gameLookWrapSide(veil, side)).toBeNull();
    expect(gameLookWrapSide(wave, 'right')).toMatchObject([[expect.any(Number), 1]]);
    expect(gameLookWrapSide(paint(64, 64, 4, () => [90, 90, 90, 255]), 'right')).toBeNull();
  });
  it('is told with the size that causes it, and not when no thin line is there', () => {
    const { wraps } = judged(moved => paint(W, H, 3, (x, y) => dark(x, y, moved)), line, new Map([[1, veil]]));
    expect(wraps).toMatchObject([{ name: 'flood-body', side: 'right', seen: 6, of: 6, size: [256, 64] }]); expect(Math.abs(wraps![0]!.at - 400)).toBeLessThanOrEqual(2);
    expect(judged(moved => seenAt(moved, true), line, new Map([[1, veil]]))).toEqual({ seams: [], cuts: [] });
    // A step is no thin line, and a line that stands somewhere else belongs to something else.
    expect(judged(moved => seenAt(moved, true, x => x < 400 ? [10, 20, 30] : null), line, new Map([[1, veil]]))).toEqual({ seams: [], cuts: [] });
    expect(judged(moved => paint(W, H, 3, (x, y) => dark(x + 12, y, moved)), line, new Map([[1, veil]]))).toEqual({ seams: [], cuts: [] });
  });
});

/** What the watcher hands on, with things that are full rectangles. */
const paper = { createElement: () => ({ width: 0, height: 0, getContext: () => ({ drawImage: () => {} }), toDataURL: () => 'data:image/png;base64,AAAA' }) };
const see = (order: object[], covers = (thing: { box: number[] }, x: number, y: number) => x >= thing.box[0]! && x < thing.box[2]! && y >= thing.box[1]! && y < thing.box[3]!): { lines: GameLookLine[] } => {
  const window: Record<string, unknown> = { innerWidth: 1280, innerHeight: 720, document: paper, __pixoWatch: { drawn: () => ({ order, boxOf: (thing: { box: number[] }) => thing.box, covers, plain: (name: string) => name }) } };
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
  it('are at the end of the upper one where two backgrounds lie over each other a little, and not between cards that do', () => {
    // r1-escape-run, 2026-12-30: each part of the wood had its own painting, 16 px over the one before.
    const part = (x: number, no: number) => thing({ type: 'Image' }, [x, -26, x + 1296, 746], { name: `bg-sec${no}`, kind: 'bg-sec' });
    expect(see([part(-700, 1), part(580, 2)]).lines).toMatchObject([{ kind: 'repeat', name: 'bg-sec2', beside: 'bg-sec1', axis: 'x', at: 580 }]);
    expect(see([part(580, 2), part(-700, 1)]).lines).toMatchObject([{ at: 596 }]);
    expect(see([part(-700, 1), part(580, 1)]).lines[0]).not.toHaveProperty('beside');
    expect(see([0, 250, 500, 750, 1000].map(x => thing({ type: 'Image' }, [x, 200, x + 290, 600], { name: 'card', kind: 'card' }))).lines).toEqual([]);
  });
  it('are where a cropped copy goes on below the picture', () => {
    // r3-pond-beat, 2026-12-30: the lower part of the same painting, laid under it to fill the window.
    const pond = (top: number, crop: object = {}) => thing({ type: 'Image', frame: { realWidth: 1536, realHeight: 864 }, ...crop }, [0, top, 1280, top + 720], { name: 'bg-afternoon', kind: 'bg-afternoon' });
    const lower = { isCropped: true, _crop: { x: 0, y: 660, width: 1536, height: 204 } };
    expect(see([pond(-154), pond(16, lower)]).lines).toMatchObject([{ kind: 'repeat', name: 'bg-afternoon', axis: 'y', at: 566, open: [[0, 1280]] }]);
    expect(see([pond(-154), pond(16, { ...lower, flipX: true })]).lines).toEqual([]);
  });
  it('are where a figure ends in a straight line below, however small it is, and not below what is as wide at its top', () => {
    const rows = (from: (y: number) => string) => Array.from({ length: 32 }, (_, y) => from(y)).join(''), chest = rows(y => y < 4 ? '00000000' : y < 16 ? '000ff000' : '0ffffff0');
    const ring = thing({ type: 'Image' }, [90, 630, 160, 700], { name: 'ring', kind: 'ring' }), small = (mask: string, more: object = {}) => thing({ type: 'Image', frame: { cutWidth: 256, cutHeight: 256, source: { width: 256, height: 256 } }, ...more }, [100, 640, 148, 688], { name: 'portrait-aci', kind: 'portrait-aci', mask });
    expect(see([ring, small(chest)]).lines).toMatchObject([{ kind: 'cut', name: 'portrait-aci', axis: 'y', side: 'bottom', copy: 1, place: [100, 148, 640, 688], open: [[108, 140]] }]);
    // The face that covers a third of it, and a panel that begins just there.
    expect(see([ring, small(chest), thing({ type: 'Image' }, [132, 670, 160, 700], { name: 'mood', kind: 'mood' })]).lines).toMatchObject([{ open: [[108, 132]] }]);
    expect(see([thing({ type: 'Image' }, [0, 688, 1280, 720], { name: 'bar', kind: 'bar' }), small(chest)]).lines).toMatchObject([{ side: 'bottom' }]);
    expect(see([thing({ type: 'Image' }, [0, 0, 1280, 688], { name: 'wall', kind: 'wall' }), small(chest)]).lines).toEqual([]);
    for (const mask of [full, rows(y => y < 28 ? '0ffffff0' : '000ff000')]) expect(see([ring, small(mask)]).lines).toEqual([]);
    // A crop or a mask cuts on purpose: `behind` of the picture player keeps a figure behind its counter that way.
    for (const more of [{ isCropped: true }, { mask: {} }]) expect(see([ring, small(chest, more)]).lines).toEqual([]);
  });
  it('are where a picture that repeats fades out, only in WebGL and only when its sides are powers of two', () => {
    const half = Array.from({ length: 32 }, () => 'ffff0000').join(''), veiled = (source: object, more: object = {}) => see([thing({ type: 'Image', frame: { cutWidth: 256, cutHeight: 64, source: { width: 256, height: 64, isPowerOf2: true, scaleMode: 0, glTexture: { wrapS: 10497 }, ...source } }, ...more }, [-900, 0, 300, 720], { name: 'flood-body', kind: 'flood-body', mask: half })]).lines;
    expect(veiled({})).toMatchObject([{ kind: 'wrap', name: 'flood-body', axis: 'x', side: 'right', at: 300, copy: 1, place: [-900, 300, 0, 720], size: [256, 64], open: [[0, 720]] }]);
    for (const other of [{ isPowerOf2: false }, { scaleMode: 1 }, { glTexture: null }, { glTexture: { wrapS: 33071 } }, { width: 1024 }]) expect(veiled(other), JSON.stringify(other)).toEqual([]);
    expect(veiled({}, { isCropped: true })).toEqual([]);
  });
});

describe('what a page says', () => {
  it('is read field by field', () => {
    const line = seam(440);
    expect(parseGameLookNote({ lines: [line, null, { ...line, at: 'x' }, { ...line, open: [[5, 1], 'all'] }, { ...line, kind: 'cut' }, { ...line, name: 'a\nb' }], copies: [[1, 'AAAA'], [2, '<svg>'], 3] }, 7))
      .toEqual({ note: { atMs: 7, lines: [line, { ...line, open: [] }] }, copies: [[1, 'AAAA']], inks: [] });
    const wrap = { ...line, kind: 'wrap', copy: 1, side: 'top', place: [0, 5, 0, 5], size: [64, 64] };
    expect(parseGameLookNote({ lines: [wrap, { ...wrap, side: 'back' }, { ...wrap, size: [64] }, { ...wrap, place: 'here' }, { ...wrap, kind: 'cut' }, { ...line, beside: 'hills' }, { ...line, beside: '<b\n>' }] }, 7).note.lines).toEqual([wrap, { ...line, beside: 'hills' }, line]);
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
  const report: GameLookReport = { seams: [{ name: 'forest-bg', axis: 'x', at: 440, atMs: 35_000, seen: 38, of: 40 }], cuts: [{ name: 'flood-wave', side: 'left', at: 206, atMs: 48_200, seen: 5, of: 6 }], wraps: [{ name: 'flood-body', side: 'right', at: 305, atMs: 12_000, seen: 1, of: 1, size: [256, 64] }],
    unplaced: [{ name: 'prop-fall-trunk-a', picture: 'public/assets/props/fall-trunk-a.png', file: 'src/game/assets.ts', line: 52 }], still: [{ burst: 'big-hit', pictures: 12, atMs: 12_300 }] };
  it('says each thing in one plain sentence, with the tool that solves it', () => {
    expect(gameLookLines(report)).toEqual([
      'forest-bg repeats and its ends do not meet: a hard line from top to bottom at x 440 (35.0 s), in 38 of 40 looks. In a side-view place `pixo game map` joins paintings into a loop without a cut ("back").',
      'flood-wave ends in a straight cut inside the screen: its left side, at x 206 (48.2 s), in 5 of 6 looks. A player sees where the painting stops. What helps: paint it on until it leaves the window, let that side fade out, or hide it behind something.',
      'flood-body shows a thin line at its right side, at x 305 (12.0 s), in 1 of 1 looks. It fades out there, but a picture of 256x64 repeats in the browser because both numbers are powers of two, so its other side shows through. One pixel more, 257x64, and the line is gone.',
      'Loaded and never shown, because nothing else in the game names it: public/assets/props/fall-trunk-a.png (src/game/assets.ts:52). What does a player see in its place?',
      'Nothing changes in the 12 pictures of the burst big-hit (12.3 s). Was the game paused, or in a menu? They show no such moment.',
    ]);
  });
  it('says it in the words of the case when two paintings meet, or one lies below the other', () => {
    const told = (more: object) => gameLookLines({ seams: [{ name: 'bg-sec2', axis: 'x', at: 580, atMs: 7100, seen: 5, of: 5, ...more } as GameLookReport['seams'][number]], cuts: [], unplaced: [], still: [] });
    expect(told({ beside: 'bg-sec1' })).toEqual(['bg-sec2 begins where bg-sec1 ends, and the two do not meet: a hard line from top to bottom at x 580 (7.1 s), in 5 of 5 looks. In a side-view place `pixo game map` joins paintings into a loop without a cut ("back").']);
    expect(told({ name: 'bg-afternoon', axis: 'y', at: 566 })).toEqual(['bg-afternoon repeats and its ends do not meet: a hard line from side to side at y 566 (7.1 s), in 5 of 5 looks. What helps: paint it on until it fills the window, or let the upper one fade out at that side.']);
  });
  it('says of a figure that ends in a straight line below where it is and what helps', () => {
    const cuts = (more: object = {}) => gameLookLines({ seams: [], cuts: [{ name: 'fox-sheet 13', side: 'bottom', at: 449, x: 615, atMs: 2200, seen: 3, of: 3, ...more }], unplaced: [], still: [] });
    expect(cuts()).toEqual(['fox-sheet 13 ends in a straight cut that a player sees: its lower side, at x 615, y 449 (2.2 s), in 3 of 3 looks. It is painted only down to there, and what lies behind it goes on below the line. What helps: draw it behind the thing that should hide the cut, let the line lie on an edge of that thing, or paint it on.']);
    expect(cuts({ others: ['portrait-adun', 'portrait-yepo'] })[0]).toMatch(/ The same goes for portrait-adun, portrait-yepo\.$/);
  });
  it('is copied field by field from a file', () => {
    expect(checkedGameLookReport({ ...report, more: 1, still: [{ ...report.still[0], more: 1 }] })).toEqual(report);
    for (const lie of ['fine', null, {}, { ...report, seams: [{ ...report.seams[0], seen: 41 }] }, { ...report, unplaced: [{ ...report.unplaced[0], picture: '../../secret.png' }] }, { ...report, still: Array(9).fill(report.still[0]) }, { ...report, cuts: [{ ...report.cuts[0], name: 'a\nb' }] }, { ...report, cuts: [{ ...report.cuts[0], side: 'top' }] }, { ...report, cuts: [{ ...report.cuts[0], side: 'bottom', x: 'left' }] }, { ...report, cuts: [{ ...report.cuts[0], side: 'bottom', x: 5, others: ['a\nb'] }] }, { ...report, wraps: [{ ...report.wraps![0], size: [256] }] }, { ...report, wraps: [{ ...report.wraps![0], side: 'back' }] }, { ...report, seams: [{ ...report.seams[0], beside: 7 }] }])
      expect(checkedGameLookReport(lie)).toBeNull();
  });
});
