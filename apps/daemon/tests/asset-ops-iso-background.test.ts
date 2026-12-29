import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoCutDetail, IsoLayoutDetail, IsoLayoutMeta, IsoScene } from '@openpixo/contracts';
import { runAssetOp } from '../src/assets/ops/index.js';
import { hexRgb } from '../src/assets/ops/iso/layout.js';
import { softAlpha } from '../src/assets/ops/iso/raster.js';
import { ISO_FILES, isoRefDir } from '../src/assets/ops/iso/store.js';

type Rgb = [number, number, number];
type Rect = [left: number, top: number, width: number, height: number];
const WOOD: Rgb = [112, 74, 48], MAGENTA = '#ff00ff', GREEN = '#00ff00', DARK = '#212e3b';
const within = ([left, top, width, height]: Rect, x: number, y: number) => x >= left && y >= top && x < left + width && y < top + height;

let root: string, workDir: string, cuts = 0;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'asset-ops-iso-bg-')); await mkdir(path.join(root, 'art'));
  workDir = path.join(root, 'data', 'asset-work', 'project');
});
afterEach(() => rm(root, { recursive: true, force: true }));

interface Picture { rgba: Buffer; width: number; height: number; at(x: number, y: number): number[] }

/**
 * Paints the layout's pieces in one colour as an image model does: soft edges, a background that is a little
 * off. `holes` show the background, `more` is painted outside the shapes too, `spots` are painted in another colour.
 * All in pixels of the canvas.
 */
async function cut(scene: IsoScene, { holes = [], more = [], spots = [], paint = WOOD, off = 0, soft = true, params = {} }: { holes?: Rect[]; more?: Rect[]; spots?: Array<{ rect: Rect; color: Rgb }>; paint?: Rgb; off?: number; soft?: boolean; params?: Record<string, unknown> } = {}) {
  const laid = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(scene) } })).results[0]!.detail as unknown as IsoLayoutDetail;
  const dir = isoRefDir(workDir, laid.ref!), meta = JSON.parse(await readFile(path.join(dir, ISO_FILES.data), 'utf8')) as IsoLayoutMeta;
  const [width, height] = meta.canvas, ids = await sharp(path.join(dir, ISO_FILES.map)).removeAlpha().raw().toBuffer(), back = hexRgb(meta.background).map(v => Math.abs(v - off));
  const mask = new Uint8Array(width * height);
  const inside = (rects: Rect[], i: number) => rects.some(rect => within(rect, i % width, Math.floor(i / width)));
  for (let i = 0; i < mask.length; i++) mask[i] = (ids[i * 3] || inside(more, i)) && !inside(holes, i) ? 1 : 0;
  const cover = soft ? softAlpha(mask, width, height) : mask.map(v => v * 255), rgb = Buffer.alloc(mask.length * 3);
  for (let i = 0; i < mask.length; i++) {
    const color = spots.find(spot => within(spot.rect, i % width, Math.floor(i / width)))?.color ?? paint;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round((color[c]! * cover[i]! + back[c]! * (255 - cover[i]!)) / 255);
  }
  const file = `art/painted-${++cuts}.png`;
  await writeFile(path.join(root, file), await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
  const result = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-cut', inputs: [file], params: { layout: laid.ref!, ...params } })).results[0]!;
  expect(result.error).toBeUndefined();
  const detail = result.detail as unknown as IsoCutDetail, sprites: Record<string, Picture> = {};
  for (const [k, piece] of detail.pieces.entries()) {
    const { data, info } = await sharp(path.join(root, piece.sprite!.file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const left = Math.round(meta.pieces[k]!.anchorPx[0] - piece.sprite!.anchor[0]), top = Math.round(meta.pieces[k]!.anchorPx[1] - piece.sprite!.anchor[1]);
    // `at` takes pixels of the canvas, as the holes do.
    sprites[piece.name] = { rgba: data, width: info.width, height: info.height, at: (x, y) => [...data.subarray(((y - top) * info.width + x - left) * 4, ((y - top) * info.width + x - left) * 4 + 4)] };
  }
  /** Whether a sprite has paint at a pixel of the canvas. */
  const has = (name: string, x: number, y: number) => {
    const piece = detail.pieces.find(one => one.name === name)!.sprite!, [ax, ay] = meta.pieces.find(one => one.name === name)!.anchorPx, left = Math.round(ax - piece.anchor[0]), top = Math.round(ay - piece.anchor[1]);
    return x >= left && y >= top && x < left + piece.w && y < top + piece.h && sprites[name]!.at(x, y)[3]! > 200;
  };
  return { detail, sprites, cover, width, has };
}
const stall = (background: string | undefined, more: Partial<IsoScene> = {}): IsoScene =>
  ({ B: 160, ...(background ? { background } : {}), pieces: [{ name: 'stall', at: [300, 300], parts: [{ box: [0, 1.2, 0, 1.2, 0, 1.2] }] }], ...more });
/** How much more of the background's colour than of any other a pixel has. The wood has none of it. */
const tint = ([r, g, b]: number[], background: string) => background === MAGENTA ? Math.min(r!, b!) - g! : g! - Math.max(r!, b!);
const strongest = (picture: Picture, background: string) => {
  let worst = -255;
  for (let i = 0; i < picture.rgba.length; i += 4) worst = Math.max(worst, tint([...picture.rgba.subarray(i, i + 3)], background));
  return worst;
};
const WINDOW: Rect = [250, 220, 60, 40], SLITS: Rect[] = [0, 1, 2, 3].map(k => [330 + 7 * k, 230, 4, 40]);

describe('cutting pieces off a strong background', () => {
  for (const background of [MAGENTA, GREEN]) it(`opens what one sees through and leaves nothing of ${background}`, async () => {
    const { detail, sprites: { stall: picture }, cover, width } = await cut(stall(background), { holes: [WINDOW, ...SLITS, [272, 270, 2, 20]], off: 6 });
    expect(picture!.at(280, 240)[3]).toBe(0);
    // A gap so narrow that the background never shows purely in it.
    expect(picture!.at(272, 280)[3]).toBeLessThan(140);
    for (const [left, top, wide] of SLITS) expect(picture!.at(left + wide / 2, top + 20)[3], `slit ${left}`).toBeLessThan(20);
    // The bars between them are 3 pixels wide and stay.
    for (const [left] of SLITS.slice(1)) expect(picture!.at(left - 2, 250)[3], `bar ${left}`).toBeGreaterThan(200);
    // Also not in pixels one cannot see: a game that scales the picture mixes them into the edge.
    expect(strongest(picture!, background)).toBeLessThan(8);
    // Every pixel is as solid as it was painted, give or take a ninth in a corner, and the wood is the wood.
    let off = 0;
    for (let y = 200; y < 280; y++) for (let x = 230; x < 370; x++) off = Math.max(off, Math.abs(picture!.at(x, y)[3]! - cover[y * width + x]!));
    expect(off).toBeLessThan(30);
    expect(picture!.at(249, 240).slice(0, 3).every((v, c) => Math.abs(v - WOOD[c]!) < 12)).toBe(true);
    expect(picture!.at(300, 300)).toEqual([...WOOD, 255]);
    // An opening is no drift: the piece is measured by its outline.
    expect(detail.issues).toEqual([]);
    expect(detail.pieces[0]!.iou).toBeGreaterThan(0.95);
  });

  it('opens the pieces of a joined run and keeps them joined', async () => {
    const pieces = [0, 1].map(k => ({ name: `fence_${k}`, run: 'fence', at: [300, 300] as [number, number], parts: [{ box: [k, k + 1, 0, 1, 0, 0.2] as [number, number, number, number, number, number] }] }));
    const { sprites } = await cut({ B: 160, background: MAGENTA, pieces }, { holes: [[320, 270, 16, 30], [400, 310, 16, 30]] });
    expect(sprites.fence_0!.at(328, 285)[3]).toBe(0);
    expect(sprites.fence_1!.at(408, 325)[3]).toBe(0);
    for (const picture of Object.values(sprites)) expect(strongest(picture, MAGENTA)).toBeLessThan(8);
    // Where they join, both are solid.
    expect([sprites.fence_0!.at(363, 330)[3], sprites.fence_1!.at(365, 330)[3]]).toEqual([255, 255]);
  });

  it('keeps violet paint at the edge, and says when paint of the background\'s colour is left', async () => {
    const violet: Rgb = [120, 70, 190];
    const crystal = await cut(stall(MAGENTA), { paint: violet });
    expect(crystal.sprites.stall!.at(300, 300)).toEqual([...violet, 255]);
    expect(crystal.detail.issues).toEqual([]);
    const { rgba } = crystal.sprites.stall!;
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3]! > 230) expect(rgba[i + 2]! - rgba[i + 1]!).toBeGreaterThan(90);
    // A shadow on the background, or a gem of its colour. Only the painter knows, so it stays and is named.
    const { detail, sprites } = await cut(stall(MAGENTA), { spots: [{ rect: [270, 230, 30, 20], color: [150, 10, 150] }] });
    expect(sprites.stall!.at(285, 240)).toEqual([150, 10, 150, 255]);
    expect(detail).toMatchObject({ ok: false, issues: [expect.stringMatching(/^stall: about \d+ px .*colour of the background/)] });
  });
});

describe('cutting dark pieces off the dark default background', () => {
  it('leaves no hole where the paint looks like the background, and says so where it is large', async () => {
    const { detail, sprites: { stall: picture } } = await cut(stall(undefined), { holes: [WINDOW, ...SLITS] });
    for (const [x, y] of [[280, 240], [332, 250], [300, 300]] as const) expect(picture!.at(x, y)[3], `${x}, ${y}`).toBe(255);
    expect(picture!.at(280, 240).slice(0, 3)).toEqual(hexRgb(DARK));
    expect(detail.issues).toEqual([expect.stringMatching(/^stall: a place of 2\d{3} px inside it has the colour of the background \(#212e3b\).*#ff00ff/)]);
    // Dark slates are near that colour, but not it.
    const slates = await cut(stall(undefined), { spots: [{ rect: WINDOW, color: [40, 52, 66] }] });
    expect(slates.detail.issues).toEqual([]);
    // Small dark corners are ordinary shadow.
    expect((await cut(stall(undefined, { B: 161 }), { holes: SLITS }).then(({ detail: { issues } }) => issues))).toEqual([]);
  });

  it('carries the colour of the piece past its edge, not the background\'s', async () => {
    const { sprites: { stall: picture } } = await cut(stall(undefined), { paint: [230, 215, 190], soft: false });
    for (let i = 0; i < picture!.rgba.length; i += 4) if (picture!.rgba[i + 3]) expect([...picture!.rgba.subarray(i, i + 3)]).toEqual([230, 215, 190]);
  });
});

/** The stall's shape spans x 204 to 396 and y 183 to 396 of the canvas. */
const WHEEL: Rect = [286, 380, 28, 60], EAVE: Rect = [380, 230, 90, 30];
describe('paint that sticks out of a piece\'s shape', () => {
  it('stays with the piece off a strong background, and is no drift', async () => {
    const { detail, has } = await cut(stall(MAGENTA), { more: [WHEEL, EAVE] });
    expect([has('stall', 300, 436), has('stall', 466, 245)]).toEqual([true, true]);
    expect(detail.issues).toEqual([]);
    expect(detail.pieces[0]!.iou).toBeGreaterThan(0.85);
    // Whoever wants it trimmed still can.
    const trimmed = await cut(stall(MAGENTA), { more: [WHEEL, EAVE], params: { grow: 16 } });
    expect([trimmed.has('stall', 300, 436), trimmed.has('stall', 466, 245)]).toEqual([false, false]);
    expect(trimmed.detail.issues).toEqual([expect.stringMatching(/^stall: about \d+ px .*without --grow.*if they are a shadow or ground, leave them/)]);
    // Also when it has the background's own hue, such as a pink banner: only the painter knows, so it is kept and named.
    const banner = await cut(stall(MAGENTA), { more: [EAVE], spots: [{ rect: [430, 226, 60, 40], color: [200, 40, 200] }] });
    expect(banner.has('stall', 460, 245)).toBe(true);
    expect(banner.detail.issues).toEqual([expect.stringMatching(/^stall: about \d+ px of it still have the colour of the background/)]);
  });

  it('is shared fairly between pieces that stand close', async () => {
    const box = [{ box: [0, 1, 0, 1, 0, 1] as [number, number, number, number, number, number] }];
    const pair: IsoScene = { B: 160, background: MAGENTA, pieces: [{ name: 'left', at: [300, 300], parts: box }, { name: 'right', at: [510, 300], parts: box }] };
    // Shapes: 220 to 380 and 430 to 590. The left one's sign reaches further than half way.
    const sign: Rect = [370, 280, 42, 12];
    const apart = await cut(pair, { more: [sign] });
    expect([apart.has('left', 409, 286), apart.has('right', 409, 286)]).toEqual([true, false]);
    expect(apart.detail.issues).toEqual([]);
    // Painted together, each has the half that is nearer to it, and nothing of the other's shape.
    const joined = await cut(pair, { more: [[370, 280, 70, 12]] });
    expect([joined.has('left', 395, 286), joined.has('right', 395, 286), joined.has('left', 415, 286), joined.has('right', 415, 286)]).toEqual([true, false, false, true]);
    expect([joined.has('left', 440, 300), joined.has('right', 370, 300)]).toEqual([false, false]);
  });

  it('is not taken from specks, bars at the picture\'s edge or things that stand alone', async () => {
    const block: Rect = [430, 300, 40, 40];
    const { detail, has } = await cut(stall(MAGENTA), { more: [[430, 230, 6, 6], [0, 0, 1536, 12], block] });
    expect([has('stall', 433, 233), has('stall', 300, 6), has('stall', 450, 320)]).toEqual([false, false, false]);
    expect(detail.issues).toEqual([expect.stringMatching(/^stall: about 1[56]\d\d px painted beside it were left out/)]);
  });

  it('stays with a joined run', async () => {
    const pieces = [0, 1].map(k => ({ name: `wall_${k}`, run: 'wall', at: [300, 300] as [number, number], parts: [{ box: [k, k + 1, 0, 1, 0, 0.2] as [number, number, number, number, number, number] }] }));
    const { detail, has } = await cut({ B: 160, background: MAGENTA, pieces }, { more: [[310, 170, 14, 60]] });
    expect([has('wall_0', 317, 175), has('wall_1', 317, 175)]).toEqual([true, false]);
    expect(detail.issues).toEqual([]);
    // Off a dull background a run is cut 22 px out, unless it is asked to reach further.
    const dull = await cut({ B: 160, pieces }, { more: [[310, 170, 14, 60]] });
    expect(dull.has('wall_0', 317, 175)).toBe(false);
    expect(dull.detail.issues).toEqual([expect.stringMatching(/^wall_0: about \d+ px .* further than 22 px .*--grow \d\d/)]);
    const further = await cut({ B: 160, pieces }, { more: [[310, 170, 14, 60]], params: { grow: Number(/--grow (\d+)/.exec(dull.detail.issues[0]!)![1]) } });
    expect(further.has('wall_0', 317, 175)).toBe(true);
  });

  it('is cut off a dull background, where a shadow looks like paint, and the report says how to keep it', async () => {
    const { detail, has } = await cut(stall(undefined), { more: [WHEEL] });
    expect(has('stall', 300, 436)).toBe(false);
    const issue = detail.issues.join();
    expect(issue).toMatch(/^stall: about \d{3} px .* further than 16 px out of its shape and were cut off.*--grow \d\d/);
    const again = await cut(stall(undefined), { more: [WHEEL], params: { grow: Number(/--grow (\d+)/.exec(issue)![1]) } });
    expect(again.has('stall', 300, 436)).toBe(true);
    expect(again.detail.issues).toEqual([]);
  });

  it('is not named when it is a trifle, or when the piece has to be painted again anyway', async () => {
    // A tip of 12 × 14 px past the reach, on a shape of some 30,000.
    expect((await cut(stall(undefined), { more: [[294, 380, 12, 45]] })).detail.issues).toEqual([]);
    // Painted 70 px too far to the right: one advice, not two that contradict each other.
    const drifted = await cut(stall(undefined), { holes: [[200, 180, 70, 220]], more: [[380, 230, 90, 110]] });
    expect(drifted.detail.issues).toEqual([expect.stringMatching(/^stall: its painting overlaps its shape by only 0\.\d+ .*It drifted/)]);
  });

  it('is asked about when it is as large as half the piece', async () => {
    const { detail, has } = await cut(stall(MAGENTA), { more: [[390, 200, 180, 170]] });
    expect(has('stall', 560, 300)).toBe(true);
    expect(detail.issues).toEqual([expect.stringMatching(/^stall: .*--grow 16/)]);
  });
});
