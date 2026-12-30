import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_LOOKER } from '../src/api/game-look-page.js';
import { GameLooker, checkedGameLookReport, gameLookLines, parseGameLookNote, type GameLookPixels, type GameLookReport } from '../src/api/game-look.js';
import { GameLookTextJudge, gameLookTextLine, parseGameLookInks, parseGameLookWords, type GameLookInk, type GameLookText, type GameLookWords } from '../src/api/game-look-text.js';

const W = 640, H = 360, SIZE = 18;
type Colour = readonly [number, number, number];
type Ground = (x: number, y: number) => Colour;
const CREAM: Colour = [245, 235, 210], INK: Colour = [60, 34, 14], WOOD: Colour = [38, 24, 18], PAPER: Colour = [240, 215, 165];

/** Letters of three strokes up and three across, as wide as they are high, with a little room between them. */
const stroke = (u: number, v: number, letter = Math.floor(u / (SIZE + 3))): boolean => {
  const x = u - letter * (SIZE + 3); if (u < 0 || v < 0 || v >= SIZE || x >= SIZE) return false;
  return x % 8 < 2 || (v + letter % 2) % 8 < 2;
};
const packed = (wide: number, high: number, has: (u: number, v: number) => boolean) => { const bytes = new Uint8Array(Math.ceil(wide * high / 8)); for (let i = 0; i < wide * high; i++) if (has(i % wide, Math.floor(i / wide))) bytes[i >> 3]! |= 128 >> (i & 7); return Buffer.from(bytes).toString('base64'); };
interface Print { words: string; x: number; y: number; colour?: Colour; rim?: number; stood?: number; fixed?: boolean; open?: boolean; /** Drawn after it: the plate of the next text. */ plate?: boolean }
/** Text as a canvas has it: its letters with a rim around them, and four pixels of empty room. */
const printed = ({ words, colour = CREAM, rim = 0 }: Print, id: number): GameLookInk & { is: (u: number, v: number) => 0 | 1 | 2 } => {
  const wide = words.length * (SIZE + 3) + 8, high = SIZE + 8, letter = (u: number, v: number) => u < wide - 8 && stroke(u - 4, v - 4);
  const is = (u: number, v: number): 0 | 1 | 2 => { if (letter(u, v)) return 2; for (let b = -rim; b <= rim; b++) for (let a = -rim; a <= rim; a++) if (letter(u + a, v + b)) return 1; return 0; };
  return { id, wide, high, colour: [...colour], letters: packed(wide, high, (u, v) => is(u, v) === 2), own: packed(wide, high, (u, v) => is(u, v) > 0), is };
};
const picture = (ground: Ground, prints: Print[]): { pixels: GameLookPixels; inks: GameLookInk[] } => {
  const inks = prints.map((print, i) => printed(print, i + 1)), data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let shown = ground(x, y);
    prints.forEach((print, i) => { const u = x - print.x, v = y - print.y, here = u >= 0 && v >= 0 && u < inks[i]!.wide && v < inks[i]!.high ? inks[i]!.is(u, v) : 0; if (print.plate && u >= -6 && v >= -4 && u < inks[i]!.wide + 6 && v < inks[i]!.high + 4) shown = WOOD; if (here) shown = here === 2 ? print.colour ?? CREAM : [20, 12, 8]; });
    data.set(shown, (y * W + x) * 3);
  }
  return { pixels: { width: W, height: H, channels: 3, data }, inks: inks.map(({ is: _is, ...ink }) => ink) };
};
/** The same text as each engine tells it: Phaser its ink, Godot the rows of its letters. */
const told = (engine: 'phaser' | 'godot', { words, x, y, colour = CREAM, rim = 0, stood = 2000, fixed = true, open = true }: Print, ink: number): GameLookWords => engine === 'phaser'
  ? { words, stood, fixed, open, ink, at: [x, y] } : { words, stood, fixed, open, rows: [[x + 4, y + 4, x + 4 + words.length * (SIZE + 3) - 3, y + 4 + SIZE]], colour: [...colour], rim };
const looked = (engine: 'phaser' | 'godot', ground: Ground, ...looks: Print[][]): GameLookText[] => {
  const pictures = looks.map(prints => picture(ground, prints)), inks = pictures.flatMap(({ inks }, look) => inks.map(ink => ({ ...ink, id: look * 100 + ink.id })));
  const judge = new GameLookTextJudge({ notes: looks.map((prints, look) => ({ atMs: look * 1000, texts: prints.map((print, i) => told(engine, print, look * 100 + i + 1)) })), ...(engine === 'phaser' ? { inks } : {}) });
  pictures.forEach(({ pixels }, look) => { if (judge.asks(look * 1000)) judge.add(look * 1000, pixels, W); }); return judge.report();
};
const dark: Ground = () => WOOD;
/** A card with a thin bright frame. */
const card = (left: number, top: number, right: number, bottom: number, frame: Colour = [200, 160, 60]): Ground => (x, y) => x < left || x >= right || y < top || y >= bottom ? [70, 90, 60] : x < left + 2 || x >= right - 2 || y < top + 2 || y >= bottom - 2 ? frame : WOOD;

describe.each(['phaser', 'godot'] as const)('words in a %s game', engine => {
  const kinds = (ground: Ground, ...prints: Print[]) => looked(engine, ground, prints).map(({ kind, side, axis }) => [kind, side ?? axis].filter(Boolean).join(' '));

  it('that the edge of the screen cuts off are told', () => {
    // r2-card-duel, 2026-12-30: "抽 1 张牌" on a card in the hand could not be read.
    expect(looked(engine, dark, [{ words: 'DRAW1CARD', x: 200, y: H - 14 }])).toMatchObject([{ kind: 'edge', side: 'lower', words: 'DRAW1CARD', seen: 1, of: 1 }]);
    expect(kinds(dark, { words: 'SCORE', x: W - 60, y: 100 })).toEqual(['edge right']);
  });
  it('that only slide in, wait outside, or belong to the world are not', () => {
    expect(kinds(dark, { words: 'DRAW1CARD', x: 200, y: H - 14, stood: 40 })).toEqual([]);
    expect(kinds(dark, { words: 'DRAW1CARD', x: 200, y: H - 14, fixed: false })).toEqual([]);
    // The empty room around the letters may be outside.
    expect(kinds(dark, { words: 'DRAW1CARD', x: 200, y: H - SIZE - 5 })).toEqual([]);
  });

  it('that are printed over each other are told', () => {
    expect(looked(engine, dark, [{ words: '40/40', x: 200, y: 100, rim: 1 }, { words: '18/18', x: 230, y: 108, rim: 1 }])).toMatchObject([{ kind: 'over', words: '40/40', other: '18/18' }]);
  });
  it('with a shadow of the same words, next to others, or under a plate are not', () => {
    expect(kinds(dark, { words: 'PAUSE', x: 200, y: 100, colour: [90, 60, 40] }, { words: 'PAUSE', x: 202, y: 102 })).toEqual([]);
    expect(kinds(dark, { words: 'HP', x: 200, y: 100 }, { words: '18/18', x: 250, y: 100 }, { words: 'MP', x: 200, y: 122 })).toEqual([]);
    expect(kinds(dark, { words: '40/40', x: 200, y: 100, open: false }, { words: 'WAVE3', x: 200, y: 104, plate: true })).toEqual([]);
  });
  it('that a number flies past are not, and two numbers that fly on top of each other are', () => {
    expect(kinds(dark, { words: 'BOSS', x: 200, y: 100 }, { words: '-12', x: 210, y: 106, stood: 0 })).toEqual([]);
    expect(kinds(dark, { words: '-4', x: 200, y: 100, stood: 0 }, { words: '-3', x: 206, y: 106, stood: 0 })).toEqual(['over']);
  });

  it('through which the frame of a card runs are told', () => {
    // r2-gear-forge, 2026-12-30: the words under three powers lay on the lower frame of their cards.
    expect(kinds(card(150, 40, 480, 122), { words: 'HARDENED', x: 200, y: 102 })).toEqual(['line y']);
    expect(kinds(card(150, 40, 299, 160), { words: 'HARDENED', x: 200, y: 80 })).toEqual(['line x']);
  });
  it('on a panel, on a bar, on planks, or next to a line that parts them are not', () => {
    expect(kinds(card(150, 40, 480, 160), { words: 'HARDENED', x: 200, y: 80 })).toEqual([]);
    expect(kinds((x, y) => y >= 86 && y < 100 && x > 150 && x < 480 ? x < 300 ? [190, 40, 30] : [20, 20, 20] : WOOD, { words: '57/72', x: 240, y: 80, rim: 1 })).toEqual([]);
    expect(kinds((x, y) => y % 30 < 2 ? [72, 46, 34] : [100, 68, 48], { words: 'HARDENED', x: 200, y: 80 })).toEqual([]);
    expect(kinds((x, y) => x >= 246 && x < 248 && y > 60 && y < 130 ? CREAM : WOOD, { words: 'HP', x: 194, y: 80 }, { words: 'MP', x: 254, y: 80 })).toEqual([]);
  });

  it('that run out of a light scroll onto a dark wood are told, and not when a rim keeps them readable', () => {
    // r1-camp-day, 2026-12-30: half of the wish of a follower was lost, with the key that answers it.
    const scroll: Ground = (x, y) => x > 180 && x < 330 && y > 70 && y < 120 ? PAPER : [44, 40, 24];
    expect(kinds(scroll, { words: 'PRESSGTOGIVE', x: 190, y: 80, colour: INK })).toEqual(['lost']);
    expect(kinds((x, y) => x > 180 && x < 460 && y > 70 && y < 120 ? PAPER : [44, 40, 24], { words: 'PRESSGTOGIVE', x: 190, y: 80, colour: INK })).toEqual([]);
    expect(kinds(scroll, { words: 'PRESSGTOGIVE', x: 190, y: 80, colour: CREAM, rim: 2 })).toEqual([]);
  });

  it('that a page on top hides are not looked at', () => {
    const page: Ground = (x, y) => y > 60 && y < 160 ? WOOD : CREAM;
    const { pixels, inks } = picture(page, []), hidden = [{ words: 'SETTINGS', x: 200, y: 80, open: false }, { words: 'SOUND', x: 210, y: 86, open: false }], own = hidden.map((print, i) => printed(print, i + 1));
    const judge = new GameLookTextJudge({ notes: [{ atMs: 0, texts: hidden.map((print, i) => told(engine, print, i + 1)) }], inks: [...inks, ...own] }); judge.add(0, pixels, W);
    expect(judge.report()).toEqual([]);
    // r1-gear-forge, 2026-12-30: other words in the same colour stood where a label went on under the page.
    if (engine === 'godot') expect(kinds(dark, { words: 'DRAW1CARD', x: 200, y: H - 14, open: false })).toEqual([]);
  });
  it('that only touch each other can both be read', () => {
    // r1-boss-duel, 2026-12-30: "200" right above "BROKEN!".
    expect(kinds(dark, { words: 'BROKEN', x: 200, y: 100 }, { words: '200', x: 210, y: 100 - SIZE + 3, rim: engine === 'godot' ? 2 : 0 })).toEqual([]);
  });
});

describe('several looks', () => {
  const cut = (words: string, more: Partial<Print> = {}): Print => ({ words, x: 200, y: H - 14, ...more }), fine = (words: string): Print => ({ words, x: 200, y: 100 });
  it('tell a fault once, with another number in it as well', () => {
    expect(looked('phaser', dark, [cut('DRAW1')], [cut('DRAW2')], [fine('DRAW3')])).toMatchObject([{ kind: 'edge', words: 'DRAW1', atMs: 0, seen: 2, of: 3 }]);
  });
  it('do not tell what is right most of the time', () => { expect(looked('phaser', dark, [cut('DRAW1')], [fine('DRAW1')], [{ ...fine('DRAW1'), y: 160 }])).toEqual([]); });
  it('name one text for a side of the screen that cuts several', () => {
    expect(looked('phaser', dark, [cut('DRAW', { x: 40 }), cut('BLOCK', { x: 240 }), cut('STRIKE', { x: 440 })])).toMatchObject([{ kind: 'edge', words: 'DRAW', more: 2 }]);
  });
  it('are no more than are needed: words that stand still are looked at three times, and a round has 24 pictures looked at', () => {
    const text = (x: number): GameLookWords => ({ words: 'HP', ink: 1, at: [x, 0], stood: 500, fixed: true, open: true });
    const asked = (x: (i: number) => number) => { const judge = new GameLookTextJudge({ notes: Array.from({ length: 100 }, (_, i) => ({ atMs: i, texts: [text(x(i))] })) }); return Array.from({ length: 100 }, (_, i) => i).filter(i => judge.asks(i)); };
    expect(asked(() => 10)).toEqual([0, 1, 2]);
    const all = asked(i => i * 100); expect(all).toHaveLength(24); expect(all.at(-1)).toBeGreaterThan(95);
  });
});

/** The page part, with a canvas that hands back what was painted on it. */
const page = () => {
  const paint = (wide: number, high: number) => { const { is } = printed({ words: 'HP', x: 0, y: 0, rim: 1 }, 1), data = new Uint8ClampedArray(wide * high * 4); for (let i = 0; i < wide * high; i++) { const here = is(i % wide, Math.floor(i / wide)); if (here) data.set(here === 2 ? [...CREAM, 255] : [0, 0, 0, 255], i * 4); } return data; };
  const document = { createElement: () => { const canvas = { width: 1, height: 1, getContext: () => ({ clearRect() {}, fillRect() {}, drawImage() {}, getImageData: (_x: number, _y: number, wide: number, high: number) => ({ data: wide === 1 ? new Uint8ClampedArray([...CREAM, 255]) : paint(wide, high) }) }) }; return canvas; } };
  let order: object[] = [], now = 0; const window: Record<string, unknown> = { innerWidth: W, innerHeight: H, document, btoa, __pixoWatch: { drawn: () => ({ order, boxOf: (thing: { box: number[] }) => thing.box, covers: () => true, plain: (name: string) => name }) } };
  window.window = window; const context = createContext(window); runInContext(GAME_LOOKER, context);
  return (things: object[], ms = now += 1000, pictured = true) => { order = things; return JSON.parse(String(runInContext(`window.__pixoLook.see(${ms}, ${pictured})`, context))) as { texts?: GameLookWords[]; inks?: unknown[] }; };
};
const text = (more: object = {}, thing: object = {}) => ({ it: { type: 'Text', text: 'HP', canvas: { width: 50, height: 26 }, style: { color: '#f5ebd2', stroke: '#000', strokeThickness: 1, _font: '18px a' }, ...more }, words: 'HP', alpha: 1, since: 0, group: 0, layer: { id: 1, at: [1, 0, 1, 0], moved: 1 }, at: [50, 0, 0, 26, 100, 100], box: [100, 100, 150, 126], one: { name: 'text', kind: 'text', mask: '', flags: 2 }, ...thing });

describe('what a page says about its words', () => {
  it('is which stand where and for how long, with their ink once', () => {
    const see = page(), first = see([text()]);
    expect(parseGameLookWords(first.texts)).toEqual([{ words: 'HP', ink: 1, at: [100, 100], stood: 1000, fixed: true, open: true }]);
    const { id, wide, high, colour, letters, own } = printed({ words: 'HP', x: 0, y: 0, rim: 1 }, 1); expect(parseGameLookInks(first.inks)).toEqual([{ id, wide, high, colour, letters, own }]);
    const shared = text(); see([shared]); expect(see([shared])).toMatchObject({ texts: [{ ink: 2 }], inks: [] });
    expect(see([text()], 5000, false)).not.toHaveProperty('texts');
  });
  it('leaves out what fades, is cut by a mask, or is turned, and marks what is covered', () => {
    const see = page();
    expect(see([text({}, { alpha: 0.5 }), text({ mask: {} }), text({ parentContainer: { mask: {} } }), text({ isCropped: true }), text({ style: { color: {} } }), text({}, { at: [40, 20, -20, 40, 100, 100] }), text({}, { box: [700, 100, 750, 126] })]).texts).toEqual([]);
    expect(see([text(), { ...text({ type: 'Image' }), one: { name: 'panel', kind: 'panel', mask: 'f'.repeat(256), flags: 0 } }]).texts).toMatchObject([{ open: false }]);
  });
  it('is read field by field, for each engine', () => {
    const phaser: GameLookWords = { words: 'HP', ink: 1, at: [1, 2], stood: 3, fixed: true, open: false }, godot: GameLookWords = { words: 'HP', rows: [[0, 0, 9, 9]], colour: [1, 2, 3], rim: 0, stood: 3, fixed: false, open: true };
    expect(parseGameLookWords([{ ...phaser, more: 1 }, godot, null, { ...phaser, words: 'a\nb' }, { ...phaser, at: [1] }, { ...phaser, stood: -1 }, { ...godot, rows: [[9, 0, 0, 9], 'all'] }, { ...godot, colour: [1, 2, 300] }])).toEqual([phaser, godot]);
    expect(parseGameLookInks([[1, 8, 2, [1, 2, 3], 'AAA=', 'AAA='], [2, 8, 2, [1, 2, 3], 'AAAAAAAA', 'AAA='], [3, 9999, 2, [1, 2, 3], '', ''], 'ink'])).toEqual([{ id: 1, wide: 8, high: 2, colour: [1, 2, 3], letters: 'AAA=', own: 'AAA=' }]);
    expect(parseGameLookNote({ lines: [], texts: [phaser] }, 7).note).toEqual({ atMs: 7, lines: [], texts: [phaser] });
  });
  it('is kept apart for a game that was loaded again', () => {
    const looker = new GameLooker(), say = (atMs: number) => looker.add({ texts: [{ words: 'HP', ink: 1, at: [1, 2], stood: 500 }], inks: [[1, 8, 2, [1, 2, 3], 'AAA=', 'AAA=']] }, atMs, true);
    say(0); looker.again(); say(1000);
    expect(looker.seen()).toMatchObject({ notes: [{ texts: [{ ink: 1 }] }, { texts: [{ ink: 1001 }] }], inks: [{ id: 1 }, { id: 1001 }] });
  });
});

describe('the report', () => {
  const texts: GameLookText[] = [
    { kind: 'edge', words: '断筋 造成 4 点伤害', side: 'lower', at: [470, 691], atMs: 12_300, seen: 4, of: 5, more: 1 }, { kind: 'over', words: '40/40', other: '18/18', at: [1055, 42], atMs: 45_000, seen: 1, of: 3 },
    { kind: 'line', words: '套装凑两件就算齐', axis: 'y', at: [463, 619], atMs: 1767, seen: 2, of: 2, more: 2 }, { kind: 'lost', words: '阿刺的愿望：想要一份礼物（按 G 包好，再靠近按 E 送）', at: [1131, 167], atMs: 47_500, seen: 1, of: 1 },
  ];
  const report: GameLookReport = { seams: [], cuts: [], unplaced: [], still: [], texts };
  it('says what a player sees, where and when', () => {
    expect(texts.map(gameLookTextLine)).toEqual([
      '"断筋 造成 4 点伤害" is cut by the lower edge of the screen (12.3 s, in 4 of 5 looks). The same happens to 1 more text.',
      '"18/18" is printed over "40/40" at x 1055, y 42 (45.0 s, in 1 of 3 looks). A player cannot read both.',
      'A line of the picture runs into the letters of "套装凑两件就算齐" from side to side, at x 463, y 619 (1.8 s, in 2 of 2 looks). Move the words off the frame, or make room for them. The same happens to 2 more texts.',
      '"阿刺的愿望：想要一份礼物（按 G 包好，再靠近…" runs onto something of nearly its own colour at x 1131, y 167, so a part of it cannot be read (47.5 s, in 1 of 1 looks). Does it run out of its panel?',
    ]);
    expect(gameLookLines(report)).toEqual(texts.map(gameLookTextLine));
  });
  it('is copied field by field from a file, and an older one without words is still read', () => {
    expect(checkedGameLookReport({ ...report, texts: texts.map(one => ({ ...one, secret: 1 })) })).toEqual(report);
    expect(checkedGameLookReport({ seams: [], cuts: [], unplaced: [], still: [] })).toEqual({ seams: [], cuts: [], unplaced: [], still: [] });
    for (const lie of ['all', [{ ...texts[0], side: 'under' }], [{ ...texts[1], other: undefined }], [{ ...texts[2], seen: 3 }], [{ ...texts[3], words: 'a\nb' }], Array(9).fill(texts[0])]) expect(checkedGameLookReport({ ...report, texts: lie })).toBeNull();
  });
});
