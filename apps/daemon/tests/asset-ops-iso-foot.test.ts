import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoCutDetail, IsoLayoutDetail, IsoLayoutMeta, IsoPart, IsoScenePiece } from '@openpixo/contracts';
import { runAssetOp } from '../src/assets/ops/index.js';
import { fillPolygon } from '../src/assets/ops/iso/raster.js';
import { layOutScene } from '../src/assets/ops/iso/scene.js';
import { ISO_FILES, isoRefDir } from '../src/assets/ops/iso/store.js';

const B = 160, AT: [number, number] = [500, 600], CANVAS: [number, number] = [1000, 900];
let root: string, workDir: string, cuts = 0;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'asset-ops-iso-foot-')); await mkdir(path.join(root, 'art'));
  workDir = path.join(root, 'data', 'asset-work', 'project');
});
afterEach(() => rm(root, { recursive: true, force: true }));

/**
 * Lays one thing out and paints another on it, moved by `off` px: `described` is what the scene says, `painted`
 * what the image model made of it. Answers where the sprite stands: its anchor in pixels from the world origin.
 */
async function stand(described: Omit<IsoScenePiece, 'name' | 'at'>, painted: IsoPart[], off: [number, number] = [0, 0]) {
  const scene = { B, canvas: CANVAS, background: '#ff00ff', pieces: [{ guide: 'axis' as const, ...described, name: 'thing', at: AT }] };
  const laid = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(scene) } })).results[0]!;
  expect(laid.error).toBeUndefined();
  const ref = (laid.detail as unknown as IsoLayoutDetail).ref!, dir = isoRefDir(workDir, ref);
  const [width, height] = CANVAS, rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) { rgb[i * 3] = 255; rgb[i * 3 + 2] = 255; }
  for (const { points } of layOutScene({ B, canvas: CANVAS, pieces: [{ name: 'paint', at: AT, parts: painted }] }).polygons) {
    fillPolygon(points.map(([x, y]) => [x + off[0], y + off[1]]), width, height, (x, y) => { rgb.set([70, 96, 60], (y * width + x) * 3); });
  }
  const file = `art/thing-${++cuts}.png`;
  await writeFile(path.join(root, file), await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
  const cut = (await runAssetOp({ projectRoot: root, workDir }, { op: 'iso-cut', inputs: [file], params: { layout: ref } })).results[0]!;
  expect(cut.error).toBeUndefined();
  const detail = cut.detail as unknown as IsoCutDetail, { sprite, foot, base, issues } = detail.pieces[0]!;
  // Where the sprite's first paint is on the canvas tells where its anchor is.
  let left = width, top = height;
  for (let i = 0; i < width * height; i++) if (rgb[i * 3] === 70) { left = Math.min(left, i % width); top = Math.min(top, Math.floor(i / width)); }
  return { at: [sprite!.anchor[0] + left - AT[0], sprite!.anchor[1] + top - AT[1]], foot, base: base!, issues, layout: JSON.parse(await readFile(path.join(dir, ISO_FILES.data), 'utf8')) as IsoLayoutMeta };
}
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): IsoPart => ({ box: [x0, x1, y0, y1, z0, z1] });
const round = (r: number, y: [number, number], top = r, at: [number, number] = [0, 0]): IsoPart => ({ cylinder: { at, r, y, top } });
/** How far the sprite stands from where it should. */
const miss = ({ at }: { at: number[] }, [x, y]: [number, number] = [0, 0]) => Math.hypot(at[0]! - x, at[1]! - y);

/** A space as wide as the crown and standing on the ground: how agents describe a tree at first. */
const wide = (height: number, half = 1) => ({ parts: [box(-half, half, 0, height, -half, half)] });

describe('the foot of a thing with a wide top', () => {
  const things: Array<[string, IsoPart[], ReturnType<typeof wide>]> = [
    ['a tree with a clear trunk', [round(0.1, [0, 0.8]), round(0.95, [0.8, 2.9], 0.04)], wide(3, 0.8)],
    // Its lowest branches reach down to the ground's own line on the screen.
    ['a fir with drooping branches', [round(0.1, [0, 0.7]), round(0.95, [0.7, 2.9], 0.04)], wide(3, 0.8)],
    ['a narrow fir', [round(0.09, [0, 0.5]), round(0.6, [0.5, 3], 0.04)], wide(3, 0.6)],
    ['a mushroom', [round(0.22, [0, 0.9]), round(0.9, [0.9, 1.5], 0.3)], wide(1.5, 0.75)],
    ['a lamp post with its lamp on one side', [box(-0.07, 0.07, 0, 2.6, -0.07, 0.07), box(-0.07, 0.9, 2.45, 2.6, -0.07, 0.07), box(0.7, 0.95, 1.9, 2.45, -0.12, 0.12)], wide(2.6, 0.5)],
    ['a sign', [box(-0.06, 0.06, 0, 1.2, -0.06, 0.06), box(-0.8, 0.8, 1.2, 2, -0.05, 0.05)], wide(2, 0.6)],
  ];
  for (const [name, painted, described] of things) it(`is where ${name} touches the ground`, async () => {
    expect(miss(await stand(described, painted))).toBeLessThan(5);
    // Image models like to put a trunk at the near corner of the marked ground. The anchor follows it there.
    const low = await stand(described, painted, [3, 74]);
    expect(miss(low, [3, 74])).toBeLessThan(5);
    expect(low.foot).toMatchObject({ off: [expect.closeTo(3, -1), expect.closeTo(74, -1)] });
    expect(low.issues).toEqual([expect.stringMatching(/^thing: .*foot.*7\d px.*needs no new painting.*parts/)]);
  });

  it('is where it was for things that stand on their whole base, on legs or on wheels', async () => {
    const legs = (x: number, z: number, y: number, r = 0.07) => [[-x, -z], [x, -z], [-x, z], [x, z]].map(([a, b]) => box(a! - r, a! + r, 0, y, b! - r, b! + r));
    const solid: Array<[string, IsoPart[], IsoPart[]?]> = [
      ['house', [box(-0.95, 0.95, 0, 1.5, -0.95, 0.95), { roof: { x: [-1, 1], z: [-1, 1], y: [1.5, 2.4], ridge: 'x' } }]],
      ['table', [...legs(0.88, 0.88, 0.6), box(-0.95, 0.95, 0.6, 0.75, -0.95, 0.95)]],
      ['bench', [...legs(1.3, 0.3, 0.4), box(-1.4, 1.4, 0.4, 0.6, -0.4, 0.4)], [box(-1.4, 1.4, 0, 0.7, -0.4, 0.4)]],
      ['cart', [...[-0.7, 0.7].map((x): IsoPart => ({ cylinder: { axis: 'z', at: [x, 0.3], r: 0.3, z: [0.5, 0.6] } })), box(-1, 1, 0.3, 1.1, -0.5, 0.5)], [box(-1, 1, 0, 1.1, -0.6, 0.6)]],
      ['hedge', [box(-1, 1, 0, 0.8, -1, -0.3), box(-1, -0.3, 0, 0.8, -1, 1)]],
      ['barrel', [round(0.9, [0, 1.5])]],
      ['burner whose belly is wider than its legs stand', [...legs(0.42, 0.42, 0.6), round(0.95, [0.5, 1.4])]],
      ['chest on short feet', [...legs(0.88, 0.88, 0.12), box(-0.95, 0.95, 0.12, 1.4, -0.95, 0.95)]],
      ['low table', [...legs(0.88, 0.88, 0.12), box(-0.95, 0.95, 0.12, 0.3, -0.95, 0.95)], [box(-1, 1, 0, 0.3, -1, 1)]],
    ];
    for (const [name, painted, parts] of solid) {
      const there = await stand(parts ? { parts } : wide(2), painted);
      expect(there.foot, name).toBeNull();
      expect(miss(there, there.base), name).toBeLessThan(2);
    }
    // A building's guide is a box: whatever is painted there stands on all of it.
    const gate = await stand({ guide: 'box', ...wide(3, 0.8) }, things[0]![1]);
    expect(gate.foot).toBeNull();
    expect(miss(gate, gate.base)).toBeLessThan(2);
  });

  it('is its own part in the scene, and the guide marks only that', async () => {
    const described = { parts: [round(0.12, [0, 0.6]), round(1, [0.5, 3], 0.05)] }, tree = [round(0.1, [0, 0.8]), round(0.95, [0.8, 2.9], 0.04)];
    const there = await stand(described, tree);
    expect(there.layout.pieces[0]).toMatchObject({ anchor: [0, 0, 0], foot: 'narrow' });
    expect(miss(there)).toBeLessThan(5);
    expect(there.issues).toEqual([]);
    const { lines } = layOutScene({ B, canvas: CANVAS, pieces: [{ guide: 'axis', ...described, name: 'thing', at: AT }] });
    const flat = lines.filter(({ rgb }) => rgb[0] === 200).flatMap(({ from, to }) => [from[0], to[0]]);
    expect(Math.max(...flat) - Math.min(...flat)).toBeCloseTo(0.24 * B, 0);
    // The crown still has its room beside other pieces.
    expect(there.layout.pieces[0]!.rect.width).toBeGreaterThan(1.3 * B);
    // Painted with a patch of grass round its trunk, it stands in the middle of the patch.
    expect(miss(await stand(described, [round(0.7, [0, 0.06]), ...tree]))).toBeLessThan(5);
    // And painted off its mark, it is named.
    const off = await stand(described, tree, [10, 90]);
    expect(miss(off, [10, 90])).toBeLessThan(5);
    expect(off.issues).toEqual([expect.stringMatching(/^thing: it stands 1\d, 9\d px off/)]);
    // A crown so low that its underside is the ground's own line hides where the trunk stands: say so.
    const skirt = await stand(described, [round(0.1, [0, 0.6]), round(0.95, [0.6, 2.9], 0.04)]);
    expect(skirt.issues).toEqual([expect.stringMatching(/^thing: it stands -?\d, -4\d px off its footprint \(middle of its foot.*check/)]);
  });

  it('leaves the anchor of an exactly painted piece alone, but notices a foot far from it', async () => {
    const painted = [round(0.1, [0, 0.8]), round(0.95, [0.8, 2.9], 0.04)], exact = { guide: 'exact' as const, parts: [round(1, [0, 3], 0.05)] };
    const off = await stand(exact, painted, [0, 60]);
    expect(miss(off)).toBeLessThan(2);
    expect(off.issues.join(' ')).toMatch(/thing: .*foot.*[56]\d px.*parts/);
  });

  it('is not looked for when the piece hangs, such as on a wall', async () => {
    const hung = { parts: [box(-0.5, 0.5, 0, 1.5, -0.1, 0.1)], anchor: [0, 1.4, 0] as [number, number, number] };
    const lamp = await stand(hung, [box(-0.05, 0.05, 0, 0.5, -0.05, 0.05), box(-0.5, 0.5, 0.5, 1.5, -0.1, 0.1)]);
    expect(lamp.foot).toBeNull();
    // Its lower part is narrow in the scene too, but the thing is placed by the wall.
    const parts = [box(-0.05, 0.05, 0, 0.5, -0.05, 0.05), box(-0.5, 0.5, 0.5, 1.5, -0.1, 0.1)], drawn = await stand({ parts, anchor: hung.anchor }, parts);
    expect(drawn.layout.pieces[0]!.foot).toBeUndefined();
    expect(miss(drawn, [drawn.base[0], drawn.base[1] - 1.4 * 0.61 * B])).toBeLessThan(2);
  });
});
