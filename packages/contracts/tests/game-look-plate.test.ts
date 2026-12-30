import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_LOOKER } from '../src/api/game-look-page.js';
import { GameLooker, checkedGameLookReport, type GameLookPixels, type GameLookReport } from '../src/api/game-look.js';
import { GameLookTextJudge, gameLookTextLine, parseGameLookWords, type GameLookInk, type GameLookText, type GameLookWords } from '../src/api/game-look-text.js';
import type { GameLookPlate } from '../src/api/game-look-plate.js';

type Colour = readonly [number, number, number];
type Four = [number, number, number, number];
const W = 640, H = 360, CREAM: Colour = [245, 235, 210], GRASS: Colour = [60, 120, 50], WOOD: Colour = [70, 40, 25], GOLD: Colour = [240, 170, 50], DARK: Colour = [30, 15, 8];

/** How deep a pixel lies in a box with round corners. */
const depth = (x: number, y: number, w: number, h: number, round: number): number => {
  const dx = Math.max(round - x, x - (w - 1 - round), 0), dy = Math.max(round - y, y - (h - 1 - round), 0);
  return dx && dy ? round - Math.hypot(dx, dy) : Math.min(x, y, w - 1 - x, h - 1 - y) + (round ? 0 : 1);
};
interface Art { wide: number; high: number; at: (x: number, y: number) => Colour | null }
const framed = (wide: number, high: number, round: number, inside: (x: number, y: number) => Colour = () => WOOD): Art => ({ wide, high, at: (x, y) => { const deep = depth(x, y, wide, high, round); return deep < 0 ? null : deep < 4 ? DARK : deep < 9 ? GOLD : inside(x, y); } });
/** The HUD pill of r2-camp-day: a dark rim, a golden line, wood, and round ends. */
const PILL = framed(200, 60, 29);
const copyOf = ({ wide, high, at }: Art): GameLookPixels => { const data = new Uint8Array(wide * high * 4); for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) { const c = at(x, y); if (c) data.set([...c, 255], (y * wide + x) * 4); } return { width: wide, height: high, channels: 4, data }; };

interface Plate { art: Art; /** Where it is drawn. */ box: Four; /** How far its corners reach, in its own pixels. They keep their size. */ corner?: number; grows?: boolean; name?: string; /** Something lies on top of it. */ hidden?: boolean; tint?: number; /** The game draws a line across it. */ ruled?: boolean }
interface Print { words: string; x: number; y: number; /** How high the letters are. The code calls that letter size 1.25 times as much. */ size?: number; plate?: Plate; stood?: number; pin?: number; wraps?: boolean }
/** From a place in the window to one in the picture, as an engine draws nine pieces. */
const source = (at: number, from: number, to: number, own: number, corner: number): number => at - from < corner ? at - from : to - at <= corner ? own - (to - at) : corner + (at - from - corner) * (own - corner * 2) / (to - from - corner * 2);
/** Letters of three strokes up and three across, as wide as they are high. */
const letterAt = (u: number, v: number, size: number): boolean => { const step = size + 3, x = u % step, line = Math.max(2, Math.round(size / 8)), gap = Math.floor((size - line) / 2); return u >= 0 && v >= 0 && v < size && x < size && (x % gap < line || v % gap < line); };
const wideOf = ({ words, size = 16 }: Print): number => words.length * (size + 3) - 3;
const pictured = (prints: Print[]): GameLookPixels => {
  const data = new Uint8Array(W * H * 3), plates = [...new Set(prints.map(print => print.plate))].filter(plate => plate !== undefined);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let shown: Colour = GRASS;
    for (const { art, box: [l, t, r, b], corner = 0, hidden, tint = 1, ruled } of plates) if (x >= l && x < r && y >= t && y < b) { const c = hidden ? WOOD : ruled && y >= (t + b) / 2 - 5 && y < (t + b) / 2 - 3 && x > l + 20 && x < r - 8 ? GOLD : art.at(Math.floor(source(x + 0.5, l, r, art.wide, corner)), Math.floor(source(y + 0.5, t, b, art.high, corner))); if (c) shown = [c[0] * tint, c[1] * tint, c[2] * tint]; }
    for (const print of prints) if (x < print.x + wideOf(print) && letterAt(x - print.x, y - print.y, print.size ?? 16)) shown = CREAM;
    data.set(shown, (y * W + x) * 3);
  }
  return { width: W, height: H, channels: 3, data };
};
const UNIT = 0.5;
const plateOf = ({ size = 16, pin = 0.5, wraps = false }: Print, { art, box: [l, t, r, b], corner = 0, grows = false, name = 'hud_pill' }: Plate, copy: number): GameLookPlate =>
  ({ name, copy, x: [l, l + corner, r - corner, r], y: [t, t + corner, b - corner, b], slice: [corner / art.wide, 1 - corner / art.wide, corner / art.high, 1 - corner / art.high], unit: UNIT, grows: [grows, grows], font: [size * 1.25 / UNIT, UNIT], pin: [pin, 0.5], wraps });
const packed = (wide: number, high: number, has: (u: number, v: number) => boolean) => { const bytes = new Uint8Array(Math.ceil(wide * high / 8)); for (let i = 0; i < wide * high; i++) if (has(i % wide, Math.floor(i / wide))) bytes[i >> 3]! |= 128 >> (i & 7); return Buffer.from(bytes).toString('base64'); };
/** The same picture as each engine tells it: Phaser the ink of a text, Godot the rows of its letters. */
const judged = (engine: 'phaser' | 'godot', ...looks: Print[][]): GameLookText[] => {
  const arts: Art[] = [], inks: GameLookInk[] = [], notes = looks.map((prints, look) => ({ atMs: look * 1000, texts: prints.map((print): GameLookWords => {
    const { words, x, y, size = 16, plate, stood = 2000 } = print, wide = wideOf(print); if (plate && !arts.includes(plate.art)) arts.push(plate.art);
    const text = { words, stood, fixed: true, open: true, ...(plate ? { plate: plateOf(print, plate, arts.indexOf(plate.art) + 1) } : {}) };
    if (engine === 'godot') return { ...text, rows: [[x, y, x + wide, y + size]], colour: [...CREAM], rim: 0 };
    const bits = packed(wide, size, (u, v) => letterAt(u, v, size)); inks.push({ id: inks.length + 1, wide, high: size, colour: [...CREAM], letters: bits, own: bits }); return { ...text, ink: inks.length, at: [x, y] };
  }) }));
  const judge = new GameLookTextJudge({ notes, ...(inks.length ? { inks } : {}) }, new Map(arts.map((art, i) => [i + 1, copyOf(art)])));
  looks.forEach((prints, look) => { if (judge.asks(look * 1000)) judge.add(look * 1000, pictured(prints), W); }); return judge.report();
};
/** Words in the middle of a plate, or `by` pixels beside it. */
const on = (plate: Plate, words: string, { by = 0, down = 0, ...more }: Partial<Print> & { by?: number; down?: number } = {}): Print => { const print = { words, x: 0, y: 0, plate, ...more }, [l, t, r, b] = plate.box; return { ...print, x: Math.round((l + r - wideOf(print)) / 2) + by, y: Math.round((t + b - (print.size ?? 16)) / 2) + down }; };

describe.each(['phaser', 'godot'] as const)('words on a painted plate in a %s game', engine => {
  const say = (...prints: Print[]) => judged(engine, prints), pill = (more: Partial<Plate> = {}): Plate => ({ art: PILL, box: [200, 100, 400, 160], corner: 28, ...more });

  it('that stay in its free middle are fine', () => {
    expect(say(on(pill(), 'BUILD'))).toEqual([]);
    expect(say(on(pill({ box: [100, 100, 500, 160] }), 'BUILDSOMETHING'))).toEqual([]);
    expect(say(on(pill({ box: [200, 100, 300, 160] }), 'YES'))).toEqual([]);
  });

  it('that are too wide are told with the letter size at which they fit, and then they do', () => {
    // 离天黑 1:10 on the plaque of r2-camp-day, 2026-12-30.
    const wide = on(pill(), 'BUILDCAMPS'), [found, ...more] = say(wide); expect(more).toEqual([]);
    expect(found).toMatchObject({ kind: 'plate', words: 'BUILDCAMPS', seen: 1, of: 1, plate: { name: 'hud_pill', font: 40, off: [{ side: 'wide' }] } });
    const { fit } = found!.plate!; expect(fit).toBeGreaterThanOrEqual(30); expect(fit).toBeLessThan(40);
    expect(say(on(pill(), 'BUILDCAMPS', { size: Math.floor(fit! * UNIT / 1.25) }))).toEqual([]);
  });

  it('that stand too far to one side are told how far to move, and then they are fine', () => {
    const [found] = say(on(pill(), 'BUILD', { by: 50 })), { off, fit } = found!.plate!;
    expect(off).toMatchObject([{ side: 'right' }]); expect(fit).toBeUndefined();
    expect(say(on(pill(), 'BUILD', { by: Math.floor(50 - off[0]!.by * UNIT) }))).toEqual([]);
    expect(say(on(pill(), 'BUILD', { down: -16 }))).toMatchObject([{ plate: { off: [{ side: 'upper' }] } }]);
  });

  it('are told from where the frame begins, also when it shows between two letters', () => {
    // The last letter of 'BUILD' lies wholly outside of the plate, and the one before it wholly inside: the frame fills the gap.
    const wide = pill({ art: framed(200, 60, 0), corner: 9 }), at = 400 - 9 - (19 * 4 - 3), [found] = say({ words: 'BUILD', x: at, y: 122, plate: wide }), { off } = found!.plate!;
    expect(off).toMatchObject([{ side: 'right' }]); expect(say({ words: 'BUILD', x: at - off[0]!.by * UNIT, y: 122, plate: wide })).toEqual([]); expect(off[0]!.by * UNIT).toBeGreaterThanOrEqual(19);
  });

  it('in a plate that shrinks with them are told the size at which they fit the plate as it is now', () => {
    // 修建 behind its key in r2-camp-day, 2026-12-30. The key and the word lie around the middle of the plate and get smaller around it.
    const [found] = say(on(pill({ grows: true }), 'BUILD', { by: 50 })), { off, fit, grows } = found!.plate!;
    expect(off).toMatchObject([{ side: 'right' }]); expect(grows).toBe(true); expect(fit).toBeGreaterThanOrEqual(28); expect(fit).toBeLessThan(40);
    const part = fit! / 40; expect(say(on(pill(), 'BUILD', { by: Math.floor(50 * part), size: Math.floor(16 * part) }))).toEqual([]);
  });

  it('that nearly touch both sides of a growing plate and lie on its lower frame are told for both', () => {
    // 离天黑 1:09 in r2-camp-day, 2026-12-30: one pixel from the frame at both sides, three over it at the bottom.
    const words = 'BUILDCAMP', wide = wideOf(on(pill(), words)), left = Math.round(300 - wide / 2) - 9, [found] = say(on(pill({ grows: true, box: [left, 100, left + wide + 18, 160], corner: 0, art: framed(wide + 18, 60, 0) }), words, { down: 15 }));
    expect(found!.plate).toMatchObject({ grows: true, off: [{ side: 'wide' }, { side: 'lower' }] });
  });

  it('that would have to become too small to read have to get shorter', () => {
    const [found] = say(on(pill(), 'B'.repeat(28), { size: 8 })); expect(found!.plate).toMatchObject({ off: [{ side: 'wide' }], small: 'words' }); expect(found!.plate!.fit).toBeLessThan(14);
  });

  it('that are too tall for the thick frame of a low plate are told to draw its picture smaller, for fewer words do not help', () => {
    const [found] = say(on(pill({ box: [200, 100, 400, 126], corner: 10, art: framed(200, 60, 9) }), 'SELL', { size: 12 })); expect(found!.plate).toMatchObject({ off: [{ side: 'high' }], small: 'frame' });
  });

  it('are told by their letters, so the last number of a strip is told and those before it are not', () => {
    // The strip of wood, stone, seeds and radishes in r2-camp-day, 2026-12-30.
    const strip = pill({ box: [100, 100, 400, 160] }), number = (words: string, x: number): Print => ({ words, x, y: 122, plate: strip });
    expect(say(number('4', 130), number('2', 200), number('8', 280), number('0', 380))).toMatchObject([{ kind: 'plate', words: '0', plate: { off: [{ side: 'right' }] } }]);
  });

  it('between the painted curls of a frame, on planks, and on the light side of a plate are not', () => {
    const curls = framed(300, 120, 12, (x, y) => y > 84 && (x < 70 || x > 230) && (x + y) % 9 < 5 ? GOLD : y % 36 < 3 ? DARK : WOOD);
    expect(say(on({ art: curls, box: [150, 100, 450, 220] }, 'MOOD', { down: 34 }))).toEqual([]);
  });

  it('over the painted curls in the corners are told, although they lie inside of the frame', () => {
    // The last line of a card in r3d-camp-day, 2026-12-30.
    const curl = (x: number, y: number): boolean => { const at = Math.hypot(Math.min(x, 299 - x) - 30, Math.min(y, 199 - y) - 30); return at > 9 && at < 14; };
    const card: Plate = { art: framed(300, 200, 12, (x, y) => (curl(x, y) ? GOLD : WOOD)), box: [150, 60, 450, 260] }, long = 'BUILDSOMEMORE';
    const [found, ...more] = say(on(card, long, { down: 68 })); expect(more).toEqual([]); expect(found).toMatchObject({ words: long, plate: { off: [{ side: 'wide' }] } });
    expect(say(on(card, long, { down: 68, size: Math.floor(found!.plate!.fit! * UNIT / 1.25) }))).toEqual([]);
    expect(say(on(card, long))).toEqual([]); expect(say(on(card, 'BUILD', { down: 68 }))).toEqual([]);
  });

  it('over thin curls are told in a small window too, and never sent from the one onto the other', () => {
    // The same card in a window of 1280 x 720: only 8 and 9 pixels of the letters lay on a curl, the others in the gaps between its lines.
    const curl = (x: number, y: number): boolean => { const at = Math.hypot(Math.min(x, 299 - x) - 30, Math.min(y, 199 - y) - 30); return at > 11.5 && at < 13; };
    const card: Plate = { art: framed(300, 200, 12, (x, y) => (curl(x, y) ? GOLD : WOOD)), box: [150, 60, 360, 200] }, at = (size: number, by: number) => say(on(card, 'SOMETHING', { size, by, down: 46 }));
    expect(at(14, 0)).toEqual([]); for (const by of [-4, -6]) expect(at(14, by)).toMatchObject([{ plate: { off: [{ side: 'left' }] } }]);
    // Too wide for the place between two curls, wherever it stands.
    for (const by of [-13, 0, 13]) expect(at(16, by)).toMatchObject([{ plate: { off: [{ side: 'wide' }], fit: expect.any(Number) } }]);
  });

  it('on the rim of a round end are told how far that rim is, and no more', () => {
    // 60/100 on the pill of r2-camp-day, 2026-12-30: the rim in its corners passed for curls, so 4 px to the left became 15 and 24 px became 20.
    const at = (by: number) => say(on(pill(), 'BUILD', { by, down: 9 })), [found] = at(46), { off } = found!.plate!; expect(off).toMatchObject([{ side: 'right' }]);
    expect(at(Math.floor(46 - off[0]!.by * UNIT))).toEqual([]); expect(off[0]!.by * UNIT).toBeLessThan(10);
  });

  it('that move, whose plate is covered, or that lie on a picture of something are not', () => {
    expect(say(on(pill(), 'BUILDCAMPS', { stood: 40 }))).toEqual([]);
    expect(say(on(pill({ hidden: true }), 'BUILDCAMPS'))).toEqual([]);
    const badge: Art = { wide: 120, high: 120, at: (x, y) => { const deep = depth(x, y, 120, 120, 60); return deep < 0 ? null : deep < 8 ? GOLD : Math.abs(x - 60) > 10 && Math.abs(x - 60) < 26 && Math.abs(y - 60) < 30 ? [80, 120, 220] : WOOD; } };
    expect(say(on({ art: badge, box: [200, 100, 320, 220] }, 'BUILDCAMPS'))).toEqual([]);
    // A painting as large as the window has no frame.
    expect(say(on({ art: framed(320, 180, 0), box: [0, 0, W, H] }, 'BUILD', { by: -250 }))).toEqual([]);
  });

  it('that reach far beyond the picture under their middle are not', () => { expect(say(on(pill({ box: [290, 115, 350, 145], corner: 0 }), 'BUILDSOMECAMPS')).filter(({ kind }) => kind === 'plate')).toEqual([]); });

  it('are told in one line for all plates of one picture, and with one fault only', () => {
    const first = pill({ box: [40, 40, 240, 100] }), second = pill({ box: [340, 40, 540, 100] }), third = pill({ box: [40, 200, 240, 260] });
    const [found, ...more] = say(on(first, 'BUILDCAMPS'), on(second, 'EVENING', { by: 40 }), on(third, 'YES', { by: 70 })); expect(more).toEqual([]);
    expect(found!.plate!.others).toHaveLength(2); expect([found!.words, ...found!.plate!.others!.map(({ words }) => words)].sort()).toEqual(['BUILDCAMPS', 'EVENING', 'YES']);
  });

  it('that share a line with others never name a size that is hard to read', () => {
    const low = pill({ box: [40, 40, 240, 66], corner: 10, art: framed(200, 60, 9) }), [found] = say(on(low, 'BUY', { size: 12 }), on({ ...low, box: [340, 40, 540, 66] }, 'SELL', { size: 12 }));
    expect(found!.plate!.others).toHaveLength(1); expect(found!.plate!.others![0]).not.toHaveProperty('fit');
  });

  it('are told as they were at their widest, for a number changes', () => {
    const time = (words: string) => [on(pill(), words)], [found] = judged(engine, time('EVENING1:0'), time('EVENING1:0000'), time('EVENING1:00'));
    expect(found).toMatchObject({ words: 'EVENING1:0000', seen: 3, of: 3, atMs: 1000 });
  });

  it('with a line of another kind through them are told for both', () => {
    expect(say(on(pill({ ruled: true }), 'BUILD', { by: 50 })).map(({ kind, axis }) => [kind, axis])).toEqual([['plate', undefined], ['line', 'y']]);
  });

  it('that nearly fill a plate have to move when they stand on one side of its frame', () => {
    // 100 on the price tag of r2-night-shop, 2026-12-30: 13 px high in a room of 14, and 6 of them over the frame.
    const [found] = say(on(pill({ box: [200, 100, 400, 137], corner: 9, art: framed(200, 60, 9) }), '100', { size: 18, down: 6 })); expect(found!.plate!.off).toMatchObject([{ side: 'lower' }]);
  });

  it('are not when they are the one sign on a key cap', () => { expect(say(on(pill({ box: [200, 100, 236, 136], corner: 9, art: framed(60, 60, 9) }), 'W', { size: 22 }))).toEqual([]); });

  it('on a plate that is painted darker while the game runs are still told', () => { expect(say(on(pill({ tint: 0.8 }), 'BUILDCAMPS'))).toMatchObject([{ kind: 'plate' }]); });
});

describe('a frame that is squeezed', () => {
  // The strip of r2-camp-day, 2026-12-30: 45 px high, with corners of 24 px each from a picture for 85. Its round ends got pointed.
  const strip = (high: number, more: Partial<Plate> = {}): Plate => ({ art: PILL, box: [100, 100, 400, 100 + high], corner: 24, ...more }), say = (...prints: Print[]) => judged('godot', prints).filter(({ kind }) => kind === 'squeezed');
  it('is told once for its picture, with the size it was painted for', () => {
    const [found, ...more] = say(on(strip(40), 'HP', { size: 8 }), on(strip(40, { box: [100, 200, 400, 240] }), 'MP', { size: 8 })); expect(more).toEqual([]);
    expect(found).toMatchObject({ kind: 'squeezed', words: 'HP', squeeze: { name: 'hud_pill', axis: 'y', painted: 120, drawn: 80 }, seen: 1, of: 1 });
    expect(gameLookTextLine(found!)).toBe('The frame of the plate under "HP" (hud_pill) is painted for a plate 120 px high and squeezed to 80 at x 251, y 120 (0.0 s, in 1 of 1 looks): its corners run into each other, so its ends get pointed and its rim fat. Show the whole picture smaller instead (PaintedFrame.around and plate() do it).');
    const report = { seams: [], cuts: [], unplaced: [], still: [], texts: [found!] }; expect(checkedGameLookReport({ ...report, texts: [{ ...found, squeeze: { ...found!.squeeze, more: 1 } }] })).toEqual(report);
    for (const lie of [undefined, 'y', { ...found!.squeeze, axis: 'z' }, { ...found!.squeeze, painted: 0 }]) expect(checkedGameLookReport({ ...report, texts: [{ ...found, squeeze: lie }] })).toBeNull();
  });
  it('is none as long as its corners have room, when the whole picture is drawn smaller, or on a picture that is no plate', () => {
    expect(say(on(strip(48), 'HP', { size: 8 }))).toEqual([]); expect(say(on(strip(30, { corner: 0 }), 'HP', { size: 8 }))).toEqual([]);
    expect(say(on(strip(40, { art: { wide: 200, high: 60, at: (x, y) => (x * 7 + y * 13) % 40 < 20 ? GOLD : [40, 90, 200] } }), 'HP', { size: 8 }))).toEqual([]);
  });
});

describe('what a page says about the plate under its words', () => {
  const page = () => {
    const paint = (wide: number, high: number) => new Uint8ClampedArray(wide * high * 4).fill(255);
    const document = { createElement: () => ({ width: 1, height: 1, toDataURL: () => 'data:image/png;base64,AAAA', getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, getImageData: (_x: number, _y: number, wide: number, high: number) => ({ data: paint(wide, high) }) }) }) };
    let order: object[] = [], now = 0;
    const window: Record<string, unknown> = { innerWidth: W, innerHeight: H, document, btoa, __pixoWatch: { drawn: () => ({ order, boxOf: (thing: { box: number[] }) => thing.box, covers: ({ box }: { box: Four }, x: number, y: number) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3], plain: (name: string) => name }) } };
    window.window = window; const context = createContext(window); runInContext(GAME_LOOKER, context);
    return (...things: object[]) => { order = things; return JSON.parse(String(runInContext(`window.__pixoLook.see(${now += 1000}, true)`, context))) as { texts: GameLookWords[]; copies: unknown[] }; };
  };
  const layer = { id: 1, at: [0.5, 10, 0.5, 20], moved: 1 };
  const text = { it: { type: 'Text', text: 'HP', width: 100, height: 52, originX: 0.5, originY: 0.5, canvas: { width: 100, height: 52 }, style: { color: '#fff', fontSize: '28px', _font: '28px a' } }, words: 'HP', alpha: 1, since: 0, layer, at: [100, 0, 0, 52, 200, 200], box: [110, 120, 160, 146], one: { name: 'text', mask: '', flags: 2 } };
  const thing = (it: object, at: number[], more: object = {}) => ({ it: { width: at[0], height: at[3], texture: { key: 'pill' }, frame: { cutWidth: 200, cutHeight: 60, cutX: 0, cutY: 0, source: { image: {} } }, ...it }, words: '', alpha: 1, since: 0, layer, at, box: [at[4]! * 0.5 + 10, at[5]! * 0.5 + 20, (at[4]! + at[0]!) * 0.5 + 10, (at[5]! + at[3]!) * 0.5 + 20], one: { name: 'pill', kind: 'pill', mask: 'f'.repeat(256), flags: 0 }, ...more });
  it('is how its nine pieces lie, with a copy of its picture once', () => {
    const see = page(), nine = thing({ type: 'NineSlice', leftWidth: 40, rightWidth: 60, topHeight: 20, bottomHeight: 10 }, [300, 0, 0, 100, 100, 180]), first = see(nine, text), [words] = parseGameLookWords(first.texts);
    expect(words!.plate).toEqual({ name: 'pill', copy: 1, x: [60, 80, 180, 210], y: [110, 120, 155, 160], slice: [0.2, 0.7, 0.3333, 0.8333], unit: 0.5, grows: [false, false], font: [28, 0.5], pin: [0.5, 0.5], wraps: false });
    expect(first.copies).toHaveLength(1); expect(see(nine, text).copies).toEqual([]);
  });
  it('is the nearest picture below them, and none when a plain box lies between', () => {
    const see = page(), far = thing({ type: 'Image' }, [400, 0, 0, 200, 80, 120], { one: { name: 'far', kind: 'far', mask: 'f'.repeat(256), flags: 0 } }), near = thing({ type: 'Image' }, [300, 0, 0, 100, 100, 180]);
    expect(see(far, near, text).texts[0]!.plate).toMatchObject({ name: 'pill', slice: [0, 1, 0, 1], x: [60, 60, 210, 210] });
    // `plate()` of the starter draws its picture for one size, under a name of its own.
    expect(see(thing({ type: 'Image' }, [300, 0, 0, 100, 100, 180], { one: { name: 'pill@150x50', kind: 'pill@150x50', mask: 'f'.repeat(256), flags: 0 } }), text).texts[0]!.plate).toMatchObject({ name: 'pill' });
    expect(see(near, thing({ type: 'Rectangle', isFilled: true, fillAlpha: 1 }, [300, 0, 0, 100, 100, 180], { one: { name: 'rectangle', mask: '', flags: 4 } }), text).texts[0]).not.toHaveProperty('plate');
    expect(see(thing({ type: 'Image' }, [30, 0, 0, 10, 0, 0]), text).texts[0]).not.toHaveProperty('plate');
    expect(see({ ...near, alpha: 0.3 }, text).texts[0]).not.toHaveProperty('plate');
    // r3-escape-run, 2026-12-30: the clock stood on a piece of the forest as tall as the window. A bar from side to side still is a plate.
    const from = (left: number, top: number, right: number, bottom: number) => thing({ type: 'Image' }, [(right - left) * 2, 0, 0, (bottom - top) * 2, (left - 10) * 2, (top - 20) * 2]);
    expect(see(from(-0.4 * W, 0, 0.35 * W, H), text).texts[0]).not.toHaveProperty('plate'); expect(see(from(0, -0.2 * H, W, 0.6 * H), text).texts[0]).not.toHaveProperty('plate');
    expect(see(from(0, 100, W, 180), text).texts[0]).toHaveProperty('plate');
    // A box the game draws itself is not in the list of what it draws, so the words may lie on that.
    const box = { type: 'Graphics', visible: true, commandBuffer: [1] }, own = { ...text, it: { ...text.it, parentContainer: { list: [] as object[] } } }; own.it.parentContainer.list.push(near.it, box, own.it); expect(see(near, own).texts[0]).not.toHaveProperty('plate');
    own.it.parentContainer.list.splice(0, 3, box, near.it, own.it); expect(see(near, own).texts[0]).toHaveProperty('plate');
    // One that is turned round is drawn from its right end to its left one.
    expect(see(thing({ type: 'Image', width: 300 }, [-300, 0, 0, 100, 400, 180], { box: [60, 110, 210, 160] }), text).texts[0]!.plate).toMatchObject({ x: [210, 210, 60, 60] });
  });
  it('is read field by field, and its copy is found again in a game that was loaded anew', () => {
    const plate: GameLookPlate = { name: 'pill', copy: 1, x: [0, 1, 2, 3], y: [0, 1, 2, 3], slice: [0, 1, 0, 1], unit: 1, grows: [true, false], font: [28, 1], pin: [0, 1], wraps: false }, text = { words: 'HP', ink: 1, at: [1, 2] as [number, number], stood: 3, fixed: true, open: true };
    expect(parseGameLookWords([{ ...text, plate: { ...plate, more: 1 } }])).toEqual([{ ...text, plate }]);
    for (const lie of ['pill', { ...plate, copy: 0 }, { ...plate, x: [0, 1, 2] }, { ...plate, slice: [0, 1, 0, 7] }, { ...plate, unit: 0 }, { ...plate, font: ['28px', 1] }, { ...plate, grows: true }, { ...plate, name: 'a\nb' }]) expect(parseGameLookWords([{ ...text, plate: lie }])).toEqual([text]);
    // A picture made while the game runs has no name.
    expect(parseGameLookWords([{ ...text, plate: { ...plate, name: '' } }])[0]!.plate!.name).toBe('');
    const looker = new GameLooker(), add = (atMs: number) => looker.add({ texts: [{ ...text, plate }], copies: [[1, 'AAAA']] }, atMs, true);
    add(0); looker.again(); add(1000); expect(looker.seen()).toMatchObject({ copies: [[1, 'AAAA'], [1001, 'AAAA']], notes: [{ texts: [{ plate: { copy: 1 } }] }, { texts: [{ plate: { copy: 1001 } }] }] });
  });
});

describe('the sentence', () => {
  const at = { at: [657, 690] as [number, number], atMs: 2633, seen: 5, of: 5 }, found = (words: string, plate: NonNullable<GameLookText['plate']>, more: Partial<GameLookText> = {}): GameLookText => ({ kind: 'plate', words, ...at, plate, ...more });
  const texts = [
    found('修建', { name: 'hud_pill', font: 28, fit: 22, off: [{ side: 'wide', by: 9 }] }),
    found('修建', { font: 28, fit: 22, grows: true, off: [{ side: 'right', by: 9 }, { side: 'lower', by: 3 }], others: [{ words: '0', font: 24, fit: 23, off: [{ side: 'right', by: 3 }] }, { words: '离天黑 1:10', font: 28, off: [{ side: 'lower', by: 7 }] }] }, { more: 2 }),
    found('卖 600 金币', { name: 'button', font: 27, fit: 11, small: 'words', off: [{ side: 'wide', by: 80 }, { side: 'high', by: 4 }] }),
    found('卖 80 金币', { font: 27, small: 'frame', off: [{ side: 'high', by: 9 }] }),
    found('245', { name: 'slot', font: 24, off: [{ side: 'right', by: 9 }, { side: 'lower', by: 8 }] }),
    found('每人早起心情 +5', { name: 'card', font: 27, wraps: true, off: [{ side: 'wide', by: 6 }] }),
    found('Sell', { name: 'button', font: 28, fit: 24, centred: true, off: [{ side: 'high', by: 4 }] }),
  ];
  it('never asks for a larger plate or other margins: a plate keeps the size of the design', () => { for (const line of texts.map(gameLookTextLine)) expect(line).not.toMatch(/margin|room|larger|wider plate/); });
  it('says how much is missing and what helps, in the numbers the code uses', () => {
    expect(texts.map(gameLookTextLine)).toEqual([
      '"修建" lies on the frame of its plate (hud_pill) at x 657, y 690 (2.6 s, in 5 of 5 looks): 9 px too wide. At 22 px instead of 28 it fits.',
      '"修建" lies on the frame of its plate at x 657, y 690 (2.6 s, in 5 of 5 looks): 9 px too far right and 3 px too low. At 22 px instead of 28 it fits. The plate shrinks with what is on it, so let it keep the size it has now and make all that is on it as much smaller (PaintedFrame.around does both). The same happens on plates of the same picture to "0" (3 px too far right, 23 px instead of 24 fits), "离天黑 1:10" (7 px too low) and 2 more texts.',
      '"卖 600 金币" lies on the frame of its plate (button) at x 657, y 690 (2.6 s, in 5 of 5 looks): 80 px too wide and 4 px too tall. Only at 11 px instead of 27 it fits, and that is hard to read: use fewer words.',
      '"卖 80 金币" lies on the frame of its plate at x 657, y 690 (2.6 s, in 5 of 5 looks): 9 px too tall. What would fit is hard to read: draw the whole picture of the plate smaller, so that its frame gets thinner.',
      '"245" lies on the frame of its plate (slot) at x 657, y 690 (2.6 s, in 5 of 5 looks): 9 px too far right and 8 px too low. Move it 9 px to the left and 8 px up.',
      '"每人早起心情 +5" lies on the frame of its plate (card) at x 657, y 690 (2.6 s, in 5 of 5 looks): 6 px too wide. Break its lines 6 px earlier, with smaller letters or fewer words when they get too many.',
      '"Sell" lies on the frame of its plate (button) at x 657, y 690 (2.6 s, in 5 of 5 looks): 4 px too tall. At 24 px instead of 28 and in the middle of the plate it fits.',
    ]);
  });
  it('is copied field by field from a file', () => {
    const report: GameLookReport = { seams: [], cuts: [], unplaced: [], still: [], texts: texts.slice(0, 5) }, first = texts[0]!, off = first.plate!.off;
    expect(checkedGameLookReport({ ...report, texts: texts.slice(0, 5).map(one => ({ ...one, secret: 1, plate: { ...one.plate, secret: 1 } })) })).toEqual(report);
    for (const lie of [undefined, 'pill', { ...first.plate, off: [] }, { ...first.plate, off: [...off, ...off, ...off] }, { ...first.plate, off: [{ side: 'under', by: 1 }] }, { ...first.plate, off: [{ side: 'wide', by: 0 }] }, { ...first.plate, name: 'a\nb' }, { ...first.plate, fit: -1 }, { ...first.plate, small: 'much' }, { ...first.plate, others: [{ words: '' }] }]) expect(checkedGameLookReport({ ...report, texts: [{ ...first, plate: lie }] })).toBeNull();
  });
});
