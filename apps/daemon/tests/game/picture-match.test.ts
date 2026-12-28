import type { GameDrawing, GameDrawnItem } from '@openpixo/contracts';
import sharp from 'sharp';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { gamePictureDifferences } from '../../src/game/picture-match.js';

let dir = '';
beforeAll(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-picture-match-')); });
afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

/** A valley of bricks behind, two stone tiles and a green button in front. */
interface Look { blur?: number; tile?: number; button?: string; words?: string; width?: number; height?: number }
const TILE = 144, BUTTON = { x: 900, y: 560, w: 300, h: 100 };
const svg = (inside: string, width: number, height: number) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${inside}</svg>`);
async function screen({ blur = 0, tile = TILE, button = '#48b406', words = '3-1', width = 1280, height = 720 }: Look = {}): Promise<Buffer> {
  let bricks = `<rect width="${width}" height="${height}" fill="#7fb6e8"/>`;
  for (let y = 0; y < height; y += 46) for (let x = (y / 46 % 2) * 30; x < width; x += 64) bricks += `<rect x="${x}" y="${y}" width="56" height="38" fill="${(x + y) % 3 ? '#74639c' : '#4d7f4c'}" stroke="#1d1430" stroke-width="3"/>`;
  let backdrop = sharp(svg(bricks, width, height));
  if (blur) backdrop = sharp(await backdrop.png().toBuffer()).blur(blur);
  const stone = (cx: number, cy: number) => { const x = cx - tile / 2, y = cy - tile / 2, k = tile / TILE;
    return `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="${26 * k}" fill="#7a76c4" stroke="#1b1230" stroke-width="${5 * k}"/><rect x="${x + 10 * k}" y="${y + 10 * k}" width="${tile - 20 * k}" height="${tile - 26 * k}" rx="${20 * k}" fill="#8f8be0"/>`
      + `<path d="M${x + 30 * k} ${y + 4 * k} l${8 * k} ${18 * k} l${-6 * k} ${14 * k}" stroke="#4a4690" stroke-width="${3 * k}" fill="none"/><text x="${cx}" y="${cy + 12}" font-size="44" font-weight="bold" text-anchor="middle" fill="#fff7d0" font-family="Arial">${words}</text>`; };
  const front = stone(300, 220) + stone(480, 220) + `<rect x="${BUTTON.x}" y="${BUTTON.y}" width="${BUTTON.w}" height="${BUTTON.h}" rx="40" fill="${button}" stroke="#12300a" stroke-width="6"/>`
    + `<text x="${BUTTON.x + 150}" y="${BUTTON.y + 74}" font-size="76" font-weight="bold" text-anchor="middle" fill="#fef7c8" font-family="Arial">${words}</text>`;
  return sharp(await backdrop.png().toBuffer()).composite([{ input: svg(front, width, height) }]).png().toBuffer();
}

function drawing(tile = TILE): GameDrawing {
  const item = (name: string, x: number, y: number, w: number, h: number): GameDrawnItem => ({ kind: 'picture', name, box: [x / 1280, y / 720, w / 1280, h / 720], scale: [1, 1], source: [w, h] });
  const pieces = [item('tile', 300 - tile / 2, 220 - tile / 2, tile, tile), item('tile', 480 - tile / 2, 220 - tile / 2, tile, tile), item('button', BUTTON.x, BUTTON.y, BUTTON.w, BUTTON.h)];
  const covered = Array.from({ length: 18 * 32 }, (_, i) => { const x = i % 32 * 40, y = Math.floor(i / 32) * 40;
    return pieces.some(({ box }) => x + 46 > box[0] * 1280 && x - 6 < (box[0] + box[2]) * 1280 && y + 46 > box[1] * 720 && y - 6 < (box[1] + box[3]) * 720) ? '1' : '0'; }).join('');
  return { width: 1920, height: 1080, items: [item('castle', 0, 0, 1280, 720), ...pieces], covered };
}
async function picture(look: Look = {}): Promise<string> {
  const file = path.join(dir, `${JSON.stringify(look).replace(/\W+/gu, '-')}.jpg`);
  await writeFile(file, await sharp(await screen(look)).jpeg({ quality: 90 }).toBuffer());
  return file;
}

// 弹弓小巫师 run, 2026-12-26: the user saw at once what the comparison had passed.
it('names a backdrop that lost its depth of field, and one that is blurred where the picture is not', async () => {
  const far = await picture({ blur: 4 });
  expect(await gamePictureDifferences(far, await screen(), drawing())).toEqual([{ kind: 'too-sharp', name: 'castle', share: expect.any(Number) }]);
  expect(await gamePictureDifferences(await picture(), await screen({ blur: 4 }), drawing())).toEqual([{ kind: 'too-soft', name: 'castle', share: expect.any(Number) }]);
});

it('names a piece of another size with the size it has in the picture, in canvas pixels', async () => {
  const [fault, ...others] = await gamePictureDifferences(await picture(), await screen({ tile: 126 }), drawing(126));
  expect(others).toEqual([]);
  expect(fault).toMatchObject({ kind: 'size', name: 'tile', shown: [189, 189] });
  // 144 px of 1280 are 216 of the game's 1920.
  expect(Math.abs((fault as { wanted: [number, number] }).wanted[0] - 216)).toBeLessThanOrEqual(7);
});

it('names a piece of another colour, and does not take its lettering for its colour', async () => {
  expect(await gamePictureDifferences(await picture(), await screen({ button: '#2a7fd0' }), drawing()))
    .toEqual([{ kind: 'colour', name: 'button', shown: expect.stringMatching(/^#2[0-9a-f]7[0-9a-f]d/u), wanted: expect.stringMatching(/^#4[0-9a-f]b[0-9a-f]0/u) }]);
});

it('says nothing about a screen that matches, with other words on it or another JPEG quality', async () => {
  expect(await gamePictureDifferences(await picture({ blur: 4 }), await screen({ blur: 4, words: '1-1' }), drawing())).toEqual([]);
  expect(await gamePictureDifferences(await picture(), await screen({ words: 'GO' }), drawing())).toEqual([]);
});

it('judges nothing without a measured drawing, or beside a picture of another shape', async () => {
  expect(await gamePictureDifferences(await picture({ blur: 4 }), await screen(), null)).toEqual([]);
  expect(await gamePictureDifferences(await picture({ blur: 4, height: 853 }), await screen(), drawing())).toEqual([]);
});

// 堕天, 2026-12-29: the hero of a Godot game may be far from the size in the design, and it is no tile with a rim.
const FIGURE = 'M60 296 L48 190 L10 206 L20 120 L70 96 L64 44 L104 8 L150 30 L158 92 L214 60 L232 74 L176 150 L190 296 Z';
/** Which cells of a 16×16 grid the figure fills, as the game writes it down. */
async function figureShape(): Promise<string> {
  const { data, info } = await sharp(svg(`<path d="${FIGURE}" fill="#fff"/>`, 240, 300)).extract({ left: 10, top: 8, width: 222, height: 288 }).resize(16, 16, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  return Array.from({ length: 16 }, (_, y) => Array.from({ length: 16 }, (_, x) => data[(y * 16 + x) * info.channels + 3]! > 127 ? '1' : '0').join('')).map(row => parseInt(row, 2).toString(16).padStart(4, '0')).join('');
}
async function camp(scale: number, look: Look = {}, stones: number[] = []): Promise<Buffer> {
  const figure = (cx: number, cy: number, size: number) => `<g transform="translate(${cx} ${cy}) scale(${size}) translate(-121 -152)"><path d="${FIGURE}" fill="#3d5a8c" stroke="#0e1420" stroke-width="7"/>
    <circle cx="108" cy="58" r="30" fill="#e8b48a"/><path d="M72 120 L166 112 L172 176 L66 184 Z" fill="#b33a2e"/><path d="M78 200 L112 290 M150 196 L146 290" stroke="#e6d27a" stroke-width="9"/></g>`;
  return sharp(await screen(look)).composite([{ input: svg((scale ? figure(700, 330, scale) : '') + stones.map((size, i) => figure(120 + i * 60, 600, size)).join(''), 1280, 720) }]).png().toBuffer();
}
const figureAt = (cx: number, cy: number, scale: number, over: Partial<GameDrawnItem> = {}): GameDrawnItem => ({ kind: 'picture', name: 'hero', source: [240, 300], scale: [scale, scale],
  box: [(cx - 111 * scale) / 1280, (cy - 144 * scale) / 720, 222 * scale / 1280, 288 * scale / 720], ...over });
const campFaults = async (target: Buffer, game: Buffer, ...items: GameDrawnItem[]) => {
  const file = path.join(dir, 'camp.png');
  await writeFile(file, target);
  return gamePictureDifferences(file, game, { width: 1280, height: 720, items });
};

it('names a figure at two thirds or one and a half times of its size, and leaves one alone that matches', async () => {
  const shape = await figureShape();
  for (const [shown, wanted] of [[0.667, 1], [1, 0.667]] as const) {
    const [fault, ...others] = await campFaults(await camp(wanted), await camp(shown), figureAt(700, 330, shown, { shape }));
    expect(others).toEqual([]);
    expect(fault).toMatchObject({ kind: 'size', name: 'hero' });
    const size = fault as { shown: [number, number]; wanted: [number, number] };
    expect(size.wanted[0] / size.shown[0] / (wanted / shown)).toBeCloseTo(1, 1);
  }
  expect(await campFaults(await camp(1), await camp(1, { words: '9' }), figureAt(700, 330, 1, { shape }))).toEqual([]);
});

it('says nothing about a figure the picture does not have, one that is partly hidden, or one the game shows at that size elsewhere', async () => {
  const shape = await figureShape();
  expect(await campFaults(await camp(0), await camp(0.667), figureAt(700, 330, 0.667, { shape }))).toEqual([]);
  expect(await campFaults(await camp(1), await camp(0.667), figureAt(700, 330, 0.667, { cut: true }))).toEqual([]);
  expect(await campFaults(await camp(1, {}, [0.4, 1]), await camp(0.667, {}, [0.4, 1]), figureAt(700, 330, 0.667, { shape }), figureAt(120, 600, 0.4, { cut: true }), figureAt(180, 600, 1, { cut: true }))).toEqual([]);
});

// The shop of 堕天: its grey tab stood nearly where the picture has the gold one, which the game shows beside it.
it('does not take the next tab in another state for a tab of another colour', async () => {
  const [grey, gold, dark] = [['#0c1626', '#5c6672'], ['#352814', '#f0b040'], ['#1a1510', '#f0b040']] as const;
  const tabs = (...drawn: Array<readonly [number, readonly [string, string]]>) => sharp(svg(`<rect width="1280" height="720" fill="#05080f"/>` + drawn.map(([x, [face, rim]]) =>
    `<path d="M${x + 14} 80 H${x + 162} L${x + 174} 92 V122 H${x + 2} V92 Z" fill="${face}" stroke="${rim}" stroke-width="4"/>`).join(''), 1280, 720)).png().toBuffer();
  const tab = (name: string, x: number): GameDrawnItem => ({ kind: 'picture', name, source: [176, 44], scale: [1, 1], shape: 'f'.repeat(64), box: [x / 1280, 78 / 720, 176 / 1280, 46 / 720] });
  const wanted = await tabs([114, gold]);
  expect(await campFaults(wanted, await tabs([83, grey], [267, gold]), tab('tabs-1', 83), tab('tabs-2', 267))).toEqual([]);
  // The game's own gold is darker inside, but still the nearer one.
  expect(await campFaults(wanted, await tabs([83, grey], [267, dark]), tab('tabs-1', 83), tab('tabs-2', 267))).toEqual([]);
  // With no such tab in the game the colour is the news.
  expect(await campFaults(wanted, await tabs([83, grey]), tab('tabs-1', 83))).toMatchObject([{ kind: 'colour', name: 'tabs-1', shown: '#0c1626', wanted: '#352814' }]);
});

// The experience bar of 堕天, 770×32 on a 1920 screen, "fitted" its picture at two thirds, and a lamp fitted another lantern.
it('says nothing about the size of a strip or a pole, which fits along itself anywhere', async () => {
  // A frame with rivets of three colours around it.
  const part = (width: number, height: number, size = 1) => sharp(svg(`<rect width="1280" height="720" fill="#131a26"/><g transform="translate(640 360) scale(${size}) translate(${-width / 2} ${-height / 2})">
    <rect width="${width}" height="${height}" fill="#10182a" stroke="#d8b45a" stroke-width="6"/>${Array.from({ length: 13 }, (_, i) => [0.1, 0.9].map((y, row) =>
    `<rect x="${width * (0.02 + i * 0.075) + (i * 7 % 5) * width / 200}" y="${height * y - height * 0.07}" width="${width * (0.03 + (i * 5 + row) % 3 * 0.01)}" height="${height * 0.14}" fill="${['#b33a2e', '#4d9f4c', '#e6e2d0'][(i * 2 + row) % 3]}"/>`).join('')).join('')}</g>`, 1280, 720)).png().toBuffer();
  const item = (width: number, height: number): GameDrawnItem => ({ kind: 'picture', name: 'part', source: [width, height], scale: [1, 1], shape: 'f'.repeat(64),
    box: [(640 - width / 2) / 1280, (360 - height / 2) / 720, width / 1280, height / 720] });
  for (const [width, height] of [[513, 21], [600, 60]] as const) expect(await campFaults(await part(width, height, 2 / 3), await part(width, height), item(width, height))).toEqual([]);
  const pole = (size: number) => sharp(svg(`<rect width="1280" height="720" fill="#131a26"/><rect x="${640 - 15 * size}" y="${360 - 55 * size}" width="${30 * size}" height="${110 * size}" fill="#05080f" stroke="#8a93a0" stroke-width="3"/>`, 1280, 720)).png().toBuffer();
  expect(await campFaults(await pole(2 / 3), await pole(1), item(30, 110))).toEqual([]);
  expect(await campFaults(await part(300, 150, 2 / 3), await part(300, 150), item(300, 150))).toMatchObject([{ kind: 'size', name: 'part' }]);
});
