import { mkdir, mkdtemp, readdir, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { IsoCutDetail, IsoLayoutDetail, IsoLayoutMeta, IsoScene, IsoSpritesFile } from '@openpixo/contracts';
import { runAssetOp } from '../src/assets/ops/index.js';
import { resolveProjectImageRefs } from '../src/media/index.js';
import { renderLayout } from '../src/assets/ops/iso/layout.js';
import { ISO_FILES, isoRefDir } from '../src/assets/ops/iso/store.js';
import { findLines, lineStats } from '../src/assets/ops/iso/lines.js';
import { drawLine, fillPolygon } from '../src/assets/ops/iso/raster.js';
import { drawOrder, layOutScene, nearer, project, shade } from '../src/assets/ops/iso/scene.js';

const PROPS: IsoScene = {
  B: 300,
  pieces: [
    { name: 'chest', at: [250, 560], anchor: [0.5, 0, 0.3], parts: [{ box: [0, 1, 0, 0.45, 0, 0.6] }, { arch: { x: [0, 1], at: [0.3, 0.45], r: 0.3 } }] },
    { name: 'barrel', at: [640, 600], parts: [{ cylinder: { at: [0, 0], r: 0.32, y: [0, 0.75] } }] },
  ],
};

describe('isometric layout geometry', () => {
  it('projects with the game camera and places pieces where the prototype did', () => {
    expect(project([1, 0, 0], [0, 0], 300)).toEqual([150, 75]);
    expect(project([0, 0, 1], [0, 0], 300)).toEqual([-150, 75]);
    expect(project([0, 1, 0], [0, 0], 300)[1]).toBeCloseTo(-183);
    const { meta } = layOutScene(PROPS);
    // Rectangles and foot points of the 2026-12-12 Python prototype (props_meta.json, cut_by_id.py).
    expect(meta.pieces[0]).toMatchObject({ name: 'chest', id: 1, cut: 'grown', boxOnly: false, anchorPx: [280, 620], rect: { left: 160, top: 440, width: 240, height: 240 } });
    expect(meta.pieces[1]).toMatchObject({ name: 'barrel', id: 2, anchorPx: [640, 600], rect: { left: 572, top: 428 } });
  });

  it('draws a nearer part over a farther one whatever the list order', () => {
    const back = [-0.39, 0.39, 0.12, 1.68, -0.46, -0.4] as const;
    const board = [-0.39, 0.39, 0.45, 0.49, -0.4, 0.42] as const;
    const top = [-0.46, 0.46, 1.68, 1.8, -0.46, 0.46] as const;
    const post = [-0.46, -0.39, 0, 1.8, -0.46, 0.46] as const;
    expect(nearer([...board], [...back])).toBe(1);
    expect(nearer([...top], [...board])).toBe(1);
    expect(nearer([...post], [...board])).toBe(-1);
    const screen = { left: 0, top: 0, right: 10, bottom: 10 };
    const order = drawOrder([{ id: 'top', bounds: [...top] as never, screen }, { id: 'board', bounds: [...board] as never, screen },
      { id: 'back', bounds: [...back] as never, screen }, { id: 'post', bounds: [...post] as never, screen }]).map(item => item.id);
    expect(order.indexOf('back')).toBeLessThan(order.indexOf('board'));
    expect(order.indexOf('post')).toBeLessThan(order.indexOf('board'));
    expect(order.at(-1)).toBe('top');
  });

  it('lays pieces out apart, keeps marker items farther, and refuses crowded or oversized scenes', () => {
    const { meta } = layOutScene({ B: 200, pieces: [
      { name: 'a', parts: [{ box: [0, 1, 0, 1, 0, 1] }] },
      { name: 'b', parts: [{ box: [0, 1, 0, 1, 0, 1] }] },
      { name: 'lamp', parts: [{ box: [0, 0.2, 0, 0.3, 0, 0.05] }, { cylinder: { at: [0.1, 0.2], r: 0.08, y: [0, 0.2] }, marker: true }] },
    ] });
    const [a, b, lamp] = meta.pieces;
    expect(lamp!.cut).toBe('whole');
    expect(b!.rect.left - (a!.rect.left + a!.rect.width)).toBeGreaterThanOrEqual(40);
    expect(lamp!.rect.left - (b!.rect.left + b!.rect.width)).toBeGreaterThanOrEqual(60);
    // A plain piece after a marker item keeps the marker's 60 px too, across rows as well.
    expect(() => layOutScene({ B: 200, pieces: [
      ...Array.from({ length: 9 }, (_, k) => ({ name: `lamp${k}`, parts: [{ box: [0, 0.4, 0, 0.6, 0, 0.4] as [number, number, number, number, number, number], marker: true }] })),
      ...Array.from({ length: 9 }, (_, k) => ({ name: `crate${k}`, parts: [{ box: [0, 0.4, 0, 0.4, 0, 0.4] as [number, number, number, number, number, number] }] })),
    ] })).not.toThrow();
    expect(() => layOutScene({ B: 300, pieces: [{ name: 'a', at: [300, 500], parts: [{ box: [0, 1, 0, 1, 0, 1] }] }, { name: 'b', at: [520, 500], parts: [{ box: [0, 1, 0, 1, 0, 1] }] }] }))
      .toThrow(/px apart; separate pieces need 40 px/);
    expect(() => layOutScene({ B: 2000, pieces: [{ name: 'huge', parts: [{ box: [0, 1, 0, 1, 0, 1] }] }] })).toThrow(/does not fit/);
    expect(() => layOutScene({ B: 300, pieces: [{ name: 'bad', parts: [{ box: [1, 0, 0, 1, 0, 1] }] }] })).toThrow(/smaller to the larger/);
    expect(() => layOutScene({ B: 300, pieces: [{ name: 'w1', run: 'r', at: [100, 500], parts: [{ box: [0, 1, 0, 1, 0, 0.3] }] },
      { name: 'w2', run: 'r', at: [101, 500], parts: [{ box: [1, 2, 0, 1, 0, 0.3] }] }] })).toThrow(/share one "at"/);
  });

  it('draws an archway as a ring of stones that stays open underneath', () => {
    const laid = layOutScene({ B: 300, pieces: [{ name: 'gate', at: [700, 700], parts: [
      { box: [0, 0.3, 0, 0.6, 0, 0.4] }, { box: [0.9, 1.2, 0, 0.6, 0, 0.4] },
      { archway: { z: [0, 0.4], at: [0.6, 0.6], r: 0.6, inner: 0.3, sides: 7 } },
    ] }] });
    const { ids } = renderLayout(laid);
    const id = (p: [number, number, number]) => { const [x, y] = project(p, [700, 700], 300).map(Math.round); return ids[(y! * 1536 + x!) * 3]; };
    expect(id([0.75, 0.75, 0.4])).toBe(0); // inside the opening, under the round top: the view goes straight through
    expect(id([0.6, 1.05, 0.4])).toBe(1); // a stone at the top of the ring
    // Seven stone fronts, each its own face (so the joints show), counted as round: their joints run any way.
    expect(laid.meta.faces.filter(face => face.facing === 'curved' && !face.round).length).toBe(7);
    expect(laid.meta.faces.filter(face => face.facing === 'left')).toHaveLength(2); // the posts' fronts
    expect(laid.meta.pieces[0]!.boxOnly).toBe(false);
    expect(() => layOutScene({ B: 300, pieces: [{ name: 'bad', parts: [{ archway: { z: [0, 0.4], at: [0, 0], r: 0.3, inner: 0.4 } }] }] })).toThrow(/0 < inner < r/);
  });

  it('marks marker faces so their painting is not judged, and only exact boxes count as box-only', () => {
    const { meta } = layOutScene({ B: 200, pieces: [
      { name: 'rock', parts: [{ box: [0, 0.8, -0.15, 0, 0, 0.8] }, { box: [0.2, 0.6, 0, 0.8, 0.2, 0.6], marker: true }] },
      { name: 'crate', parts: [{ box: [0, 0.6, 0, 0.6, 0, 0.6] }] },
    ] });
    expect(meta.pieces.map(piece => [piece.name, piece.cut, piece.boxOnly])).toEqual([['rock', 'whole', false], ['crate', 'grown', true]]);
    const rockFaces = meta.faces.filter(face => face.piece === 1);
    expect(rockFaces.filter(face => face.marker)).toHaveLength(3);
    expect(rockFaces.filter(face => !face.marker)).toHaveLength(3);
  });

  it('shows a part set into another where it sticks out, whatever the order (depth buffer)', () => {
    // A door slab set into the front of a round tower: the tower's box centre is nearer, but the door's face is.
    const laid = layOutScene({ B: 200, pieces: [{ name: 'tower', at: [700, 800], parts: [
      { box: [0.7, 1.1, 0, 0.8, 1.55, 1.62] }, { cylinder: { at: [0.9, 0.9], r: 0.7, y: [0, 2.6] } },
    ] }] });
    const { grey } = renderLayout(laid);
    const [x, y] = project([0.9, 0.4, 1.62], [700, 800], 200).map(Math.round);
    expect(grey[(y! * 1536 + x!) * 3]).toBe(shade([0, 0, 1]));
  });

  it('draws gable roofs, lying cylinders and cones', () => {
    const { meta } = layOutScene({ B: 200, pieces: [
      { name: 'hut', parts: [{ box: [0, 1, 0, 0.8, 0, 1] }, { roof: { x: [0, 1], z: [0, 1], y: [0.8, 1.3], ridge: 'x' } }] },
      { name: 'wheel', parts: [{ cylinder: { axis: 'z', at: [0.3, 0.3], r: 0.3, z: [0, 0.1] } }] },
      { name: 'spire', parts: [{ cylinder: { at: [0.3, 0.3], r: 0.3, y: [0, 1], top: 0, sides: 6 } }] },
    ] });
    const faces = (id: number) => meta.faces.filter(face => face.piece === id);
    // The hut: its box's top is hidden under the roof only on screen, both still face the camera; the near slope and gable show.
    expect(faces(1).filter(face => face.facing === 'curved')).toHaveLength(1);
    expect(faces(1).some(face => face.facing === 'right' && face.points.length === 3)).toBe(true);
    expect(meta.pieces[0]!.boxOnly).toBe(false);
    // The wheel faces +z: its front disc is one face of 40 corners.
    expect(faces(2).some(face => face.points.length === 40)).toBe(true);
    // A six-sided cone has triangles for sides and no top.
    expect(faces(3).every(face => face.points.length === 3 || face.points.length === 6)).toBe(true);
    expect(faces(3).some(face => face.points.length === 6)).toBe(false);
    expect(() => layOutScene({ B: 200, pieces: [{ name: 'x', parts: [{ cylinder: { axis: 'x', at: [0, 0], r: 0.2, y: [0, 1] } }] }] })).toThrow(/cylinder\.x/);
  });

  it('guides a piece exactly, by one box of its bounds, or by its footprint and axis alone', () => {
    const tower = [{ box: [0, 1, 0, 0.5, 0, 1] }, { cylinder: { at: [0.5, 0.5], r: 0.3, y: [0.5, 2] } }] as IsoScene['pieces'][number]['parts'];
    const laid = layOutScene({ B: 120, guide: 'axis', pieces: [
      { name: 'exact', guide: 'exact', at: [200, 400], parts: tower },
      { name: 'box', guide: 'box', at: [600, 400], parts: tower },
      { name: 'axis', at: [1000, 400], parts: tower },
    ] });
    const { meta } = laid;
    expect(meta.pieces.map(piece => [piece.name, piece.guide, piece.cut, piece.boxOnly])).toEqual([
      ['exact', 'exact', 'grown', false], ['box', 'box', 'whole', false], ['axis', 'axis', 'whole', false]]);
    const faces = (id: number) => meta.faces.filter(face => face.piece === id);
    // Box and axis keep only the space (the bounds box), as a marker the painting replaces.
    expect(faces(2)).toHaveLength(3);
    expect(faces(2).every(face => face.marker)).toBe(true);
    expect(meta.pieces[1]!.rect.height).toBe(meta.pieces[2]!.rect.height);
    const { grey, ids } = renderLayout(laid);
    const at = (p: [number, number]) => (Math.round(p[1]) * 1536 + Math.round(p[0])) * 3;
    // The box is grey and in the ID map; the axis piece is only lines on the background, but its space is in the ID map.
    const inside = (origin: [number, number]) => at(project([0.25, 1.5, 0.75], origin, 120));
    expect(grey[inside([600, 400])]).toBe(grey[inside([600, 400]) + 2]);
    expect([...grey.subarray(inside([1000, 400]), inside([1000, 400]) + 3)]).toEqual([0x21, 0x2e, 0x3b]);
    expect(ids[inside([1000, 400])]).toBe(3);
    // The yellow axis runs up the middle of the footprint.
    expect([...grey.subarray(at(project([0.5, 1, 0.5], [1000, 400], 120)), at(project([0.5, 1, 0.5], [1000, 400], 120)) + 3)]).toEqual([230, 200, 90]);
    expect(() => layOutScene({ B: 120, pieces: [{ name: 'w', run: 'r', guide: 'box', parts: tower }] })).toThrow(/run/);
    expect(() => layOutScene({ B: 120, guide: 'loose' as never, pieces: [{ name: 'w', parts: tower }] })).toThrow(/guide must be/);
  });

  it('writes exact flat ID colours and no anti-aliasing', () => {
    const laid = layOutScene(PROPS);
    const { ids } = renderLayout(laid);
    const seen = new Set<string>();
    for (let i = 0; i < ids.length; i += 3) seen.add(`${ids[i]},${ids[i + 1]},${ids[i + 2]}`);
    expect([...seen].sort()).toEqual(['0,0,0', '1,0,0', '2,0,0']);
  });
});

describe('line measurement', () => {
  const stripes = (slope: number) => {
    const points: Array<[number, number]> = [];
    for (let k = 0; k < 5; k++) for (let x = 0; x < 120; x++) points.push([x, Math.round(20 + k * 25 + slope * x)]);
    for (let y = 0; y < 150; y++) points.push([130, y]);
    return points;
  };
  it('finds straight runs and reports their slope and how much runs at 0.5', () => {
    const good = lineStats(findLines(stripes(0.5), 30));
    expect(good.medianSlope).toBeCloseTo(0.5, 2);
    expect(good.onGrid).toBe(1);
    expect(good.vertical).toBeGreaterThan(0.15);
    const skewed = lineStats(findLines(stripes(0.38), 30));
    expect(skewed.medianSlope).toBeCloseTo(0.38, 2);
    expect(skewed.onGrid).toBe(0);
  });
});

describe('iso-layout and iso-cut ops', () => {
  let root: string, workDir: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'asset-ops-iso-')); await mkdir(path.join(root, 'art'));
    workDir = path.join(root, 'data', 'asset-work', 'project');
  });
  afterEach(async () => {
    if (!root.startsWith(path.join(tmpdir(), 'asset-ops-iso-'))) throw new Error('Unsafe cleanup target');
    await rm(root, { recursive: true, force: true });
  });

  const ctx = () => ({ projectRoot: root, workDir });
  /** Lays out a scene file of the project and returns its handle. */
  async function layout(scene: string): Promise<string> {
    const report = await runAssetOp(ctx(), { op: 'iso-layout', inputs: [scene] });
    expect(report.results[0]).toMatchObject({ status: 'succeeded', output: null });
    return (report.results[0]!.detail as unknown as IsoLayoutDetail).ref!;
  }
  const layoutMeta = async (ref: string) => JSON.parse(await readFile(path.join(isoRefDir(workDir, ref), ISO_FILES.data), 'utf8')) as IsoLayoutMeta;
  const idMapOf = (ref: string) => sharp(path.join(isoRefDir(workDir, ref), ISO_FILES.map)).removeAlpha().raw().toBuffer();
  /** A "painting" made from the layout image itself, optionally with marks drawn on it. */
  async function paintFromLayout(ref: string, out: string, mark?: (rgb: Buffer, meta: IsoLayoutMeta) => void) {
    const meta = await layoutMeta(ref);
    const grey = await sharp(path.join(isoRefDir(workDir, ref), ISO_FILES.image)).removeAlpha().raw().toBuffer();
    mark?.(grey, meta);
    await writeFile(path.join(root, out), await sharp(grey, { raw: { width: meta.canvas[0], height: meta.canvas[1], channels: 3 } }).png().toBuffer());
  }

  it('lays out a scene outside the project, cuts a painting of it into anchored sprites, and never overwrites', async () => {
    const inline = await runAssetOp(ctx(), { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(PROPS) } });
    expect(inline).toMatchObject({ params: {}, counts: { succeeded: 1, failed: 0, skipped: 0 } });
    expect(inline.reportPath).toBeUndefined();
    const layoutDetail = inline.results[0]!.detail as unknown as IsoLayoutDetail;
    expect(layoutDetail.ref).toMatch(/^ref:[0-9a-f]{12}$/);
    expect(layoutDetail.image).toBe(path.join(isoRefDir(workDir, layoutDetail.ref!), ISO_FILES.image));
    expect(layoutDetail.pieces.map(piece => piece.name)).toEqual(['chest', 'barrel']);
    // Nothing of the layout lands in the project.
    expect(await readdir(root)).toEqual(['art', 'data']);
    expect(await readdir(path.join(root, 'art'))).toEqual([]);
    const ref = layoutDetail.ref!;
    await paintFromLayout(ref, 'art/painted.png');
    const cut = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'], params: { layout: ref } });
    const result = cut.results[0]!;
    expect(result.status).toBe('succeeded');
    expect(cut.reportPath).toBeUndefined();
    expect(result.output).toBe('derived/iso-cut/painted/sprites.json');
    expect(result.extraOutputs).toEqual(['derived/iso-cut/painted/chest.png', 'derived/iso-cut/painted/barrel.png']);
    expect((await readdir(path.join(root, 'derived/iso-cut/painted'))).sort()).toEqual(['barrel.png', 'chest.png', 'sprites.json']);
    const detail = result.detail as unknown as IsoCutDetail;
    expect(detail.ok).toBe(true);
    expect(path.dirname(detail.check!)).toBe(isoRefDir(workDir, ref));
    expect((await sharp(detail.check!).metadata()).width).toBe(1536);
    for (const piece of detail.pieces) { expect(piece.iou).toBeGreaterThan(0.97); expect(piece.coverage).toBeGreaterThan(0.97); }
    const sprites = JSON.parse(await readFile(path.join(root, result.output!), 'utf8')) as IsoSpritesFile;
    expect(sprites.B).toBe(300);
    const chest = sprites.sprites.chest!;
    const png = await sharp(path.join(root, 'derived/iso-cut/painted/chest.png')).metadata();
    expect([png.width, png.height]).toEqual([chest.w, chest.h]);
    // The anchor is the foot point (280, 620) minus the crop's corner, a few pixels outside the layout's 160, 440.
    expect(chest.anchor[0]).toBeGreaterThan(118); expect(chest.anchor[0]).toBeLessThan(124);
    expect(chest.anchor[1]).toBeGreaterThan(178); expect(chest.anchor[1]).toBeLessThan(184);
    expect(Object.keys(chest)).toEqual(['file', 'w', 'h', 'anchor']);
    const again = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'], params: { layout: ref } });
    expect(again.results[0]!.status).toBe('skipped');
    // Only the pieces belong in a Godot game, not the painting they were cut from.
    await expect(readFile(path.join(root, 'art/painted.png.import'))).rejects.toThrow();
    await writeFile(path.join(root, 'project.godot'), 'config_version=5\n');
    await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'], out: 'art/props', params: { layout: ref } });
    expect(await readFile(path.join(root, 'art/painted.png.import'), 'utf8')).toContain('importer="skip"');
  });

  it('cuts a connected run by nearest piece, each sprite reaching 2 px into its neighbours', async () => {
    const scene: IsoScene = { B: 200, pieces: [0, 1, 2].map(k => ({ name: `wall_${k}`, run: 'back', parts: [{ box: [k, k + 1, 0, 1.8, 0, 0.35] }] })) };
    await writeFile(path.join(root, 'art/walls.json'), JSON.stringify(scene));
    const ref = await layout('art/walls.json');
    await paintFromLayout(ref, 'art/walls.png');
    const cut = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/walls.png'], params: { layout: ref } });
    const detail = cut.results[0]!.detail as unknown as IsoCutDetail;
    expect(detail.pieces.map(piece => piece.cut)).toEqual(['nearest', 'nearest', 'nearest']);
    expect(detail.pieces.every(piece => piece.coverage > 0.99)).toBe(true);
    expect(detail.issues).toEqual([]);
    // Joined pieces overlap: the middle one starts before the first one ends.
    const meta = await layoutMeta(ref);
    const left = (name: string) => { const piece = meta.pieces.find(p => p.name === name)!; const s = detail.pieces.find(p => p.name === name)!.sprite!; return piece.anchorPx[0] - s.anchor[0]; };
    const first = detail.pieces[0]!.sprite!;
    expect(left('wall_1')).toBeLessThan(left('wall_0') + first.w);
  });

  it('reports a piece whose inside runs off the grid', async () => {
    const scene: IsoScene = { B: 300, pieces: [{ name: 'case', at: [768, 700], parts: [{ box: [-0.45, 0.45, 0, 1.6, -0.45, 0.45] }] }] };
    await writeFile(path.join(root, 'art/case.json'), JSON.stringify(scene));
    const ref = await layout('art/case.json');
    const shelves = (slope: number) => (rgb: Buffer, meta: IsoLayoutMeta) => {
      const [width, height] = meta.canvas;
      const left = meta.faces.find(face => face.facing === 'left')!;
      const inLeft = new Uint8Array(width * height);
      fillPolygon(left.points, width, height, (x, y) => { inLeft[y * width + x] = 1; });
      const xs = left.points.map(p => p[0]);
      const x0 = Math.min(...xs) + 12, x1 = Math.max(...xs) - 12;
      for (let k = 0; k < 6; k++) for (let t = 0; t < 3; t++) {
        const y0 = 330 + k * 50 + t;
        drawLine([x0, y0], [x1, y0 + slope * (x1 - x0)], width, height, (x, y) => {
          if (!inLeft[y * width + x]) return;
          rgb[(y * width + x) * 3] = 30; rgb[(y * width + x) * 3 + 1] = 20; rgb[(y * width + x) * 3 + 2] = 10;
        });
      }
    };
    await paintFromLayout(ref, 'art/straight.png', shelves(0.5));
    await paintFromLayout(ref, 'art/skewed.png', shelves(0.36));
    const straight = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/straight.png'], params: { layout: ref } });
    const skewed = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/skewed.png'], params: { layout: ref } });
    const good = straight.results[0]!.detail as unknown as IsoCutDetail, bad = skewed.results[0]!.detail as unknown as IsoCutDetail;
    expect(good.pieces[0]!.faces.left?.medianSlope).toBeCloseTo(0.5, 1);
    expect(good.issues).toEqual([]);
    expect(bad.pieces[0]!.faces.left?.medianSlope).toBeCloseTo(0.36, 1);
    expect(bad.issues.join(' ')).toMatch(/case: lines inside its left face run at slope 0\.3\d/);
  });

  it('judges box and axis pieces by their size and where they stand, not by overlap', async () => {
    const scene: IsoScene = { B: 120, guide: 'axis', pieces: [
      { name: 'hall', at: [300, 500], parts: [{ box: [0, 2, 0, 1.5, 0, 1.5] }] },
      { name: 'tower', guide: 'box', at: [900, 600], parts: [{ cylinder: { at: [0.5, 0.5], r: 0.5, y: [0, 3] } }] },
    ] };
    await writeFile(path.join(root, 'art/levels.json'), JSON.stringify(scene));
    const ref = await layout('art/levels.json');
    const meta = await layoutMeta(ref);
    const idMap = await idMapOf(ref);
    // A "building" filling each space, moved by `shift` px and scaled by `scale` about its bottom centre.
    const paint = async (out: string, shift: number, scale: number) => {
      const [width, height] = meta.canvas;
      const rgb = Buffer.alloc(width * height * 3);
      for (let i = 0; i < width * height; i++) { rgb[i * 3] = 0x21; rgb[i * 3 + 1] = 0x2e; rgb[i * 3 + 2] = 0x3b; }
      for (const piece of meta.pieces) {
        const cx = piece.rect.left + piece.rect.width / 2, by = piece.rect.top + piece.rect.height;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const sx = Math.round(cx + (x - shift - cx) / scale), sy = Math.round(by + (y - by) / scale);
          if (sx < 0 || sy < 0 || sx >= width || sy >= height || idMap[(sy * width + sx) * 3] !== piece.id) continue;
          rgb[(y * width + x) * 3] = 180; rgb[(y * width + x) * 3 + 1] = 90; rgb[(y * width + x) * 3 + 2] = 60;
        }
      }
      await writeFile(path.join(root, out), await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
    };
    const cut = async (file: string) => (await runAssetOp(ctx(), { op: 'iso-cut', inputs: [file], params: { layout: ref } })).results[0]!.detail as unknown as IsoCutDetail;
    await paint('art/fits.png', 0, 1);
    await paint('art/moved.png', 80, 1);
    await paint('art/big.png', 0, 1.5);
    const fits = await cut('art/fits.png'), moved = await cut('art/moved.png'), big = await cut('art/big.png');
    expect(fits.pieces.map(piece => [piece.name, piece.guide, piece.cut])).toEqual([['hall', 'axis', 'whole'], ['tower', 'box', 'whole']]);
    expect(fits.issues).toEqual([]);
    for (const piece of fits.pieces) { expect(piece.sizeRatio).toBeCloseTo(1, 1); expect(Math.abs(piece.base![0]) + Math.abs(piece.base![1])).toBeLessThan(3); }
    expect(moved.pieces[0]!.base![0]).toBeCloseTo(80, -1);
    expect(moved.issues.join(' ')).toMatch(/hall: it stands [78]\d, 0 px off its footprint/);
    // Its foot anchor moved with it: the same point of the sprite as where it fits.
    expect(moved.pieces[0]!.sprite!.anchor[0]).toBeCloseTo(fits.pieces[0]!.sprite!.anchor[0], 0);
    expect(big.issues.join(' ')).toMatch(/hall: painted 1\.\d+ times the size of the space its footprint and axis mark/);
    expect(big.issues.join(' ')).toMatch(/tower: painted 1\.\d+ times the size of its box/);
    expect(big.issues.join(' ')).not.toMatch(/IoU/);
  });

  it('flags a building whose long edges run off the grid, whatever its guide', async () => {
    const scene: IsoScene = { B: 120, guide: 'axis', pieces: [{ name: 'shop', at: [700, 500], parts: [{ box: [0, 3, 0, 2, 0, 2] }] }] };
    await writeFile(path.join(root, 'art/shop.json'), JSON.stringify(scene));
    const ref = await layout('art/shop.json');
    const meta = await layoutMeta(ref);
    const idMap = await idMapOf(ref);
    // The building's space filled pale, with eaves and floor bands along x drawn at `slope`.
    const paint = async (out: string, slope: number) => {
      const [width, height] = meta.canvas;
      const rgb = Buffer.alloc(width * height * 3);
      for (let i = 0; i < width * height; i++) {
        const inside = idMap[i * 3] === 1;
        rgb[i * 3] = inside ? 210 : 0x21; rgb[i * 3 + 1] = inside ? 190 : 0x2e; rgb[i * 3 + 2] = inside ? 160 : 0x3b;
      }
      const { rect } = meta.pieces[0]!;
      for (let k = 0; k < 10; k++) for (let t = 0; t < 3; t++) {
        const x0 = rect.left + 20, x1 = rect.left + 200, y0 = rect.top + 120 + k * 22 + t;
        drawLine([x0, y0], [x1, y0 + slope * (x1 - x0)], width, height, (x, y) => {
          if (idMap[(y * width + x) * 3] !== 1) return;
          rgb[(y * width + x) * 3] = 60; rgb[(y * width + x) * 3 + 1] = 30; rgb[(y * width + x) * 3 + 2] = 20;
        });
      }
      await writeFile(path.join(root, out), await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
    };
    await paint('art/square.png', 0.5);
    await paint('art/turned.png', 0.38);
    const cut = async (file: string) => (await runAssetOp(ctx(), { op: 'iso-cut', inputs: [file], params: { layout: ref } })).results[0]!.detail as unknown as IsoCutDetail;
    const square = await cut('art/square.png'), turned = await cut('art/turned.png');
    expect(square.pieces[0]!.grid.x.medianSlope).toBeCloseTo(0.5, 1);
    expect(square.issues).toEqual([]);
    expect(turned.pieces[0]!.grid.x.medianSlope).toBeCloseTo(0.38, 1);
    expect(turned.issues.join(' ')).toMatch(/shop: its long edges along x .* run at slope 0\.3\d, not 0\.5: it is turned or drawn flatter than the grid/);
    expect(turned.issues.join(' ')).toMatch(/stricter guide \(box, then exact\)/);
  });

  it('hands a layout image to media generation by its handle, only within its own project', async () => {
    await writeFile(path.join(root, 'art/style.png'), await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ff0000' } }).png().toBuffer());
    const ref = (await runAssetOp(ctx(), { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(PROPS) } })).results[0]!.detail as unknown as IsoLayoutDetail;
    const refs = await resolveProjectImageRefs(ref.ref, ['art/style.png'], root, workDir);
    expect(refs.map(item => [item.path, item.mime])).toEqual([[ref.ref, 'image/png'], ['art/style.png', 'image/png']]);
    expect(Buffer.from(refs[0]!.dataUrl.split(',')[1]!, 'base64').equals(await readFile(ref.image!))).toBe(true);
    await expect(resolveProjectImageRefs(ref.ref, [], root)).rejects.toThrow(/--image not found/);
    await expect(resolveProjectImageRefs(ref.ref, [], root, path.join(root, 'data', 'asset-work', 'other'))).rejects.toThrow(/--image not found/);
    await expect(resolveProjectImageRefs('ref:../../art/style', [], root, workDir)).rejects.toThrow(/--image not found/);
  });

  it('rejects linked layout directories for cuts and media references', async () => {
    const other = path.join(root, 'data', 'asset-work', 'other');
    const report = await runAssetOp({ projectRoot: root, workDir: other }, { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(PROPS) } });
    const { ref, image } = report.results[0]!.detail as unknown as IsoLayoutDetail;
    await mkdir(workDir, { recursive: true });
    await symlink(isoRefDir(other, ref), isoRefDir(workDir, ref), process.platform === 'win32' ? 'junction' : 'dir');
    await writeFile(path.join(root, 'art/painted.png'), await readFile(image!));
    const cut = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'], params: { layout: ref } });
    expect(cut.counts.failed).toBe(1);
    await expect(resolveProjectImageRefs(ref, [], root, workDir)).rejects.toThrow(/--image not found/);
  });

  it('rejects linked project work directories when storing a layout', async () => {
    const other = path.join(root, 'data', 'asset-work', 'other');
    await mkdir(other, { recursive: true });
    await symlink(other, workDir, process.platform === 'win32' ? 'junction' : 'dir');
    const report = await runAssetOp(ctx(), { op: 'iso-layout', inputs: [], params: { scene: JSON.stringify(PROPS) } });
    expect(report.counts.failed).toBe(1);
    expect(await readdir(other)).toEqual([]);
  });

  it('applies the media image size limit to a layout handle', async () => {
    const ref = 'ref:0123456789ab';
    const dir = isoRefDir(workDir, ref);
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, ISO_FILES.image);
    await writeFile(file, '');
    await truncate(file, 16 * 1024 * 1024 + 1);
    await expect(resolveProjectImageRefs(ref, [], root, workDir).then(refs => refs.length)).rejects.toThrow(/--image too large/);
  });

  it('refuses a cut without a layout handle, a handle of another project, and a layout from a non-JSON file', async () => {
    await writeFile(path.join(root, 'art/painted.png'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#212e3b' } }).png().toBuffer());
    const cut = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'] });
    expect(cut.results[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/--layout/) });
    for (const layout of ['art/painted.png', 'ref:../../x', 'ref:0123456789ab']) {
      const wrong = await runAssetOp(ctx(), { op: 'iso-cut', inputs: ['art/painted.png'], params: { layout } });
      expect(wrong.results[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/layout/) });
    }
    const bad = await runAssetOp(ctx(), { op: 'iso-layout', inputs: ['art/painted.png'] });
    expect(bad.results[0]).toMatchObject({ status: 'failed', error: expect.stringMatching(/scene \.json/) });
    await expect(runAssetOp({ projectRoot: root }, { op: 'iso-layout', inputs: [], params: { scene: '{}' } })).rejects.toThrow(/not available/);
  });
});
