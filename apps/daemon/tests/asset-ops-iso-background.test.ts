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
 * off. `holes` show the background, `spots` are painted in another colour. All in pixels of the canvas.
 */
async function cut(scene: IsoScene, { holes = [], spots = [], paint = WOOD, off = 0, soft = true }: { holes?: Rect[]; spots?: Array<{ rect: Rect; color: Rgb }>; paint?: Rgb; off?: number; soft?: boolean } = {}) {
  const laid = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(scene) } })).results[0]!.detail as unknown as IsoLayoutDetail;
  const dir = isoRefDir(workDir, laid.ref!), meta = JSON.parse(await readFile(path.join(dir, ISO_FILES.data), 'utf8')) as IsoLayoutMeta;
  const [width, height] = meta.canvas, ids = await sharp(path.join(dir, ISO_FILES.map)).removeAlpha().raw().toBuffer(), back = hexRgb(meta.background).map(v => Math.abs(v - off));
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = ids[i * 3] && !holes.some(hole => within(hole, i % width, Math.floor(i / width))) ? 1 : 0;
  const cover = soft ? softAlpha(mask, width, height) : mask.map(v => v * 255), rgb = Buffer.alloc(mask.length * 3);
  for (let i = 0; i < mask.length; i++) {
    const color = spots.find(spot => within(spot.rect, i % width, Math.floor(i / width)))?.color ?? paint;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round((color[c]! * cover[i]! + back[c]! * (255 - cover[i]!)) / 255);
  }
  const file = `art/painted-${++cuts}.png`;
  await writeFile(path.join(root, file), await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
  const result = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-cut', inputs: [file], params: { layout: laid.ref! } })).results[0]!;
  expect(result.error).toBeUndefined();
  const detail = result.detail as unknown as IsoCutDetail, sprites: Record<string, Picture> = {};
  for (const [k, piece] of detail.pieces.entries()) {
    const { data, info } = await sharp(path.join(root, piece.sprite!.file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const left = Math.round(meta.pieces[k]!.anchorPx[0] - piece.sprite!.anchor[0]), top = Math.round(meta.pieces[k]!.anchorPx[1] - piece.sprite!.anchor[1]);
    // `at` takes pixels of the canvas, as the holes do.
    sprites[piece.name] = { rgba: data, width: info.width, height: info.height, at: (x, y) => [...data.subarray(((y - top) * info.width + x - left) * 4, ((y - top) * info.width + x - left) * 4 + 4)] };
  }
  return { detail, sprites, cover, width };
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
    // Small dark corners are ordinary shadow.
    expect((await cut(stall(undefined, { B: 161 }), { holes: SLITS }).then(({ detail: { issues } }) => issues))).toEqual([]);
  });

  it('carries the colour of the piece past its edge, not the background\'s', async () => {
    const { sprites: { stall: picture } } = await cut(stall(undefined), { paint: [230, 215, 190], soft: false });
    for (let i = 0; i < picture!.rgba.length; i += 4) if (picture!.rgba[i + 3]) expect([...picture!.rgba.subarray(i, i + 3)]).toEqual([230, 215, 190]);
  });
});
