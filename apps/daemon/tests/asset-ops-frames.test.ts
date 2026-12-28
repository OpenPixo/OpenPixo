import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runAssetOp } from '../src/assets/ops/index.js';
import { alignFrames, blankRgba, blitRgba, cutDrawings, frameMatch, matchScale, measureFrame, readRgba, sheetCells, summarizeFrames, type Rgba } from '../src/assets/ops/frames.js';

/** A transparent frame with an opaque "character": a body box standing on its feet at `bottom`. */
function figure(width: number, height: number, box: { left: number; top: number; width: number; height: number }): Rgba {
  const frame = blankRgba(width, height);
  for (let y = box.top; y < box.top + box.height; y++) for (let x = box.left; x < box.left + box.width; x++) {
    const offset = (y * width + x) * 4;
    frame.data[offset] = 200; frame.data[offset + 1] = 40; frame.data[offset + 2] = 40; frame.data[offset + 3] = 255;
  }
  return frame;
}

const png = (frame: Rgba) => sharp(frame.data, { raw: { width: frame.width, height: frame.height, channels: 4 } }).png().toBuffer();

describe('frame geometry', () => {
  it('measures the drawn box, the feet line and centre, and empty frames', () => {
    const measure = measureFrame(figure(64, 64, { left: 20, top: 10, width: 10, height: 40 }));
    expect(measure).toMatchObject({ empty: false, bounds: { left: 20, top: 10, width: 10, height: 40 }, bottomGap: 14, feetX: 25, touchesEdge: false });
    expect(measureFrame(blankRgba(32, 32))).toMatchObject({ empty: true, bounds: null });
    expect(measureFrame(figure(32, 32, { left: 0, top: 4, width: 8, height: 8 })).touchesEdge).toBe(true);
  });

  it('says in numbers and sentences when the feet bob, the character slides or a frame is empty', () => {
    const steady = [0, 1, 2].map(() => measureFrame(figure(64, 64, { left: 20, top: 10, width: 12, height: 50 })));
    expect(summarizeFrames(steady)).toMatchObject({ ok: true, issues: [], baselineSpreadPx: 0, feetXSpreadPx: 0, heightDriftPercent: 0 });
    const drifting = [
      figure(64, 64, { left: 20, top: 10, width: 12, height: 50 }),
      figure(64, 64, { left: 30, top: 2, width: 12, height: 50 }),
      figure(64, 64, { left: 20, top: 20, width: 12, height: 30 }),
      blankRgba(64, 64),
    ].map(measureFrame);
    const summary = summarizeFrames(drifting);
    expect(summary.ok).toBe(false);
    expect(summary.emptyFrames).toEqual([4]);
    expect(summary.baselineSpreadPx).toBe(10);
    expect(summary.feetXSpreadPx).toBe(10);
    expect(summary.heightDriftPercent).toBe(40);
    expect(summary.issues.join('\n')).toMatch(/Frame 4 is empty/);
    expect(summary.issues.join('\n')).toMatch(/feet move up and down by 10 px \(frame 1 lowest, frame 3 highest\)/);
    expect(summary.issues.join('\n')).toMatch(/slides sideways by 10 px/);
    expect(summary.issues.join('\n')).toMatch(/height changes by 40%/);
  });

  it('puts frames on one canvas with one scale, feet on the bottom line and on the centre', async () => {
    const frames = [
      figure(100, 100, { left: 10, top: 10, width: 20, height: 60 }),
      figure(100, 100, { left: 60, top: 30, width: 20, height: 60 }),
    ];
    const aligned = await alignFrames(frames, { canvas: { width: 40, height: 64 }, padding: 2 });
    expect(aligned.canvas).toEqual({ width: 40, height: 64 });
    expect(aligned.scale).toBe(1);
    const measures = aligned.frames.map(measureFrame);
    expect(measures.map((measure) => measure.bottomGap)).toEqual([2, 2]);
    expect(measures.map((measure) => measure.feetX)).toEqual([20, 20]);
    expect(summarizeFrames(measures).ok).toBe(true);
    // One scale for every frame: a crouch stays shorter than a stand.
    const crouch = await alignFrames([
      figure(100, 100, { left: 10, top: 0, width: 20, height: 100 }),
      figure(100, 100, { left: 10, top: 50, width: 20, height: 50 }),
    ], { canvas: { width: 24, height: 51 } });
    expect(crouch.scale).toBe(0.5);
    expect(crouch.frames.map((frame) => measureFrame(frame).bounds!.height)).toEqual([50, 25]);
    // match-height evens the drift out instead.
    const matched = await alignFrames([
      figure(100, 100, { left: 10, top: 0, width: 20, height: 100 }),
      figure(100, 100, { left: 10, top: 50, width: 20, height: 50 }),
    ], { canvas: { width: 40, height: 50 }, matchHeight: true });
    expect(matched.frames.map((frame) => measureFrame(frame).bounds!.height)).toEqual([49, 49]);
  });

  it('cuts an even grid whatever the render size', () => {
    expect(sheetCells(1536, 1024, 3, 2)).toEqual([
      { left: 0, top: 0, width: 512, height: 512 }, { left: 512, top: 0, width: 512, height: 512 }, { left: 1024, top: 0, width: 512, height: 512 },
      { left: 0, top: 512, width: 512, height: 512 }, { left: 512, top: 512, width: 512, height: 512 }, { left: 1024, top: 512, width: 512, height: 512 },
    ]);
    const odd = sheetCells(1000, 1000, 3, 3);
    expect(odd.reduce((sum, cell) => sum + (cell.top === 0 ? cell.width : 0), 0)).toBe(1000);
  });
});

// 长夜, 2026-12-28: every state came from its own sheet, each scaled to fill its canvas, so the hero
// stood 83 px tall, walked at 65 and swung an axe at 57.
describe('a character drawn at another size in every sheet', () => {
  // The same person standing, and striding: wider and lower, with as much painted.
  const stand = [0, 1].map(() => figure(80, 80, { left: 30, top: 20, width: 20, height: 50 }));
  const stride = [0, 1].map(() => figure(400, 400, { left: 100, top: 100, width: 100, height: 160 }));

  it('comes out as large as in the frames it is matched with, whatever the pose', async () => {
    const match = frameMatch(stand.map(measureFrame));
    const apart = (await alignFrames(stride, { canvas: { width: 80, height: 60 } })).frames.map(measureFrame);
    expect(summarizeFrames(apart, match).issues.join()).toMatch(/drawn 4\d(\.\d)?% larger than in the frames to match/);
    const aligned = await alignFrames(stride, { match });
    expect(aligned).toMatchObject({ canvas: { width: 80, height: 80 }, grown: false, scale: 0.25 });
    expect(aligned.frames.map((frame) => measureFrame(frame).bounds)).toEqual([0, 1].map(() => ({ left: 28, top: 40, width: 25, height: 40 })));
    expect(summarizeFrames(aligned.frames.map(measureFrame), match)).toMatchObject({ ok: true, sizeAgainstMatchPercent: 0 });
  });

  it('goes by the middle of the poses, and leaves a see-through trail out', () => {
    const match = frameMatch([...stand, ...stand, stand[0]!].map(measureFrame));
    const glowing = figure(400, 400, { left: 100, top: 100, width: 100, height: 160 });
    for (let pixel = 0; pixel < 400 * 90; pixel++) glowing.data[pixel * 4 + 3] = 90;
    const armed = figure(400, 400, { left: 50, top: 50, width: 200, height: 210 });
    expect(matchScale([...stride, ...stride, armed].map(measureFrame), match)).toBeCloseTo(0.25, 3);
    expect(matchScale([glowing].map(measureFrame), match)).toBeCloseTo(0.25, 3);
  });

  it('gets a larger canvas when a pose does not fit, on the same feet, and never shrinks', async () => {
    const match = frameMatch(stand.map(measureFrame));
    const aligned = await alignFrames([figure(400, 400, { left: 20, top: 260, width: 360, height: 45 })], { canvas: { width: 80, height: 80 }, match });
    expect(aligned).toMatchObject({ grown: true, canvas: { width: 92, height: 80 } });
    // A pixel stays clear on each side, so a whole drawing is not reported as cut off.
    expect(measureFrame(aligned.frames[0]!)).toMatchObject({ bottomGap: 0, feetX: 45.5, bounds: { left: 1, width: 89 } });
    expect(summarizeFrames(aligned.frames.map(measureFrame)).edgeFrames).toEqual([]);
  });
});

// 龙骨城, 2026-12-28: frames stood on the middle of their lowest rows. In the run that was one toe, now
// behind and now in front, so the body jumped 100 px from frame to frame; a sword on the floor did the same.
describe('a body that holds still while its feet and weapon move', () => {
  type Box = { left: number; top: number; width: number; height: number };
  const pose = (...boxes: Box[]) => {
    const frame = blankRgba(200, 200);
    for (const { left, top, width, height } of boxes) blitRgba(frame, figure(width, height, { left: 0, top: 0, width, height }), left, top);
    return frame;
  };
  const body = { left: 80, top: 40, width: 40, height: 100 };
  /** Where the body is in an aligned frame: the middle of the rows only the body has. */
  const bodyX = (frame: Rgba) => {
    const top = measureFrame(frame).bounds!.top + 20, row = [];
    for (let x = 0; x < frame.width; x++) if (frame.data[(top * frame.width + x) * 4 + 3]! > 128) row.push(x);
    return (row[0]! + row.at(-1)!) / 2;
  };

  it('does not swing with the one toe that touches the ground in a run', async () => {
    const back = pose(body, { left: 40, top: 130, width: 45, height: 10 }, { left: 40, top: 140, width: 10, height: 20 });
    const front = pose(body, { left: 115, top: 130, width: 45, height: 10 }, { left: 150, top: 140, width: 10, height: 20 });
    const aligned = await alignFrames([back, front, back, front]);
    const at = aligned.frames.map(bodyX);
    expect(Math.max(...at) - Math.min(...at)).toBeLessThanOrEqual(2);
    expect(summarizeFrames(aligned.frames.map(measureFrame)).issues.join()).not.toMatch(/slides sideways/);
    expect(summarizeFrames([back, pose({ ...body, left: 40 }), back].map(measureFrame)).issues.join()).toMatch(/slides sideways by 40 px/);
  });

  it('does not step back when the sword hits the floor, and keeps planted feet planted', async () => {
    const chest = { ...body, height: 60 }, legs = { left: 40, top: 100, width: 120, height: 60 };
    const aligned = await alignFrames([pose(chest, legs), pose(chest, legs, { left: 160, top: 152, width: 40, height: 8 }), pose({ ...chest, left: 88 }, legs)]);
    const [stand, strike, lean] = aligned.frames.map(bodyX);
    expect(Math.abs(strike! - stand!)).toBeLessThanOrEqual(2);
    expect(lean! - stand!).toBe(8);
  });

  it('keeps a pose that pokes over the line of its cell whole, and its tip out of the next one', () => {
    const sheet = blankRgba(400, 200);
    // The left pose's sword reaches 12 px into the right cell, where a hairline of the keying lies across the line too.
    blitRgba(sheet, pose(body, { left: 120, top: 60, width: 80, height: 6 }), 0, 0);
    blitRgba(sheet, pose(body), 200, 0);
    blitRgba(sheet, figure(12, 6, { left: 0, top: 0, width: 12, height: 6 }), 200, 60);
    blitRgba(sheet, figure(4, 1, { left: 0, top: 0, width: 4, height: 1 }), 198, 190);
    const { frames, cut } = cutDrawings(sheet, sheetCells(400, 200, 2, 1));
    expect(cut).toEqual([false, false]);
    expect(measureFrame(frames[0]!).bounds).toEqual({ left: 80, top: 40, width: 132, height: 100 });
    expect(measureFrame(frames[1]!).bounds).toEqual(body);
    // Two drawings that run into each other cannot be told apart.
    blitRgba(sheet, figure(90, 6, { left: 0, top: 0, width: 90, height: 6 }), 200, 60);
    expect(cutDrawings(sheet, sheetCells(400, 200, 2, 1)).cut).toEqual([true, true]);
  });
});

describe('pixo asset frames check | align', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'asset-frames-'));
    await mkdir(path.join(root, 'hero'));
    await writeFile(path.join(root, 'hero/run-1.png'), await png(figure(64, 64, { left: 20, top: 10, width: 12, height: 50 })));
    await writeFile(path.join(root, 'hero/run-2.png'), await png(figure(64, 64, { left: 34, top: 2, width: 12, height: 50 })));
  });
  afterEach(async () => {
    if (!path.resolve(root).startsWith(path.join(tmpdir(), 'asset-frames-'))) throw new Error('Unsafe cleanup target');
    await rm(root, { recursive: true, force: true });
  });

  it('checks frames without writing images and reports per-frame numbers', async () => {
    const report = await runAssetOp({ projectRoot: root }, { op: 'frames-check', inputs: ['hero/run-1.png', 'hero/run-2.png'] });
    expect(report.counts).toEqual({ succeeded: 2, failed: 0, skipped: 0 });
    expect(report.results.map((result) => result.output)).toEqual([null, null]);
    expect(report.results[1]!.detail).toMatchObject({ frame: 2, bottomGap: 12, feetX: 40, empty: false });
    expect(report.summary).toMatchObject({ frames: 2, ok: false, baselineSpreadPx: 8, feetXSpreadPx: 14 });
    expect(report.originalsPreserved).toBe(true);
    // The written report carries the summary too, for a caller that reads the file.
    expect(JSON.parse(await readFile(path.join(root, report.reportPath!), 'utf8')).summary.frames).toBe(2);
  });

  it('compares and copies the size of finished frames, and names one it cannot read', async () => {
    await writeFile(path.join(root, 'hero/idle-1.png'), await png(figure(64, 64, { left: 26, top: 34, width: 6, height: 25 })));
    const inputs = ['hero/run-1.png', 'hero/run-2.png'], params = { match: 'hero/idle-1.png' };
    const check = await runAssetOp({ projectRoot: root }, { op: 'frames-check', inputs, params });
    expect(check.summary).toMatchObject({ ok: false, sizeAgainstMatchPercent: 100 });
    const aligned = await runAssetOp({ projectRoot: root }, { op: 'frames-align', inputs, params, out: 'sized' });
    expect(aligned.summary).toMatchObject({ ok: true, sizeAgainstMatchPercent: 0 });
    expect(measureFrame(await readRgba(path.join(root, 'sized/hero/run-1.png')))).toMatchObject({ width: 64, height: 64, bounds: { width: 6, height: 25 } });
    const missing = await runAssetOp({ projectRoot: root }, { op: 'frames-align', inputs, params: { match: 'hero/idle-1.png,../idle-2.png' }, out: 'never' });
    expect(missing.results.map((result) => result.error)).toEqual([0, 1].map(() => 'match: "../idle-2.png" is not a readable image in the project'));
  });

  it('aligns frames into new files and leaves the originals alone', async () => {
    const before = await readFile(path.join(root, 'hero/run-1.png'));
    const report = await runAssetOp({ projectRoot: root }, { op: 'frames-align', inputs: ['hero/run-1.png', 'hero/run-2.png'], out: 'aligned', params: { canvas: '14x52', padding: 1 } });
    expect(report.counts).toEqual({ succeeded: 2, failed: 0, skipped: 0 });
    expect(report.results.map((result) => result.output)).toEqual(['aligned/hero/run-1.png', 'aligned/hero/run-2.png']);
    expect(report.summary).toMatchObject({ ok: true, sameCanvas: true, baselineSpreadPx: 0, feetXSpreadPx: 0 });
    const aligned = await readRgba(path.join(root, 'aligned/hero/run-2.png'));
    expect(measureFrame(aligned)).toMatchObject({ width: 14, height: 52, bottomGap: 1, feetX: 7 });
    expect(await readFile(path.join(root, 'hero/run-1.png'))).toEqual(before);
    const again = await runAssetOp({ projectRoot: root }, { op: 'frames-align', inputs: ['hero/run-1.png', 'hero/run-2.png'], out: 'aligned' });
    expect(again.counts.skipped).toBe(2);
    await expect(runAssetOp({ projectRoot: root }, { op: 'frames-align', inputs: ['hero/run-1.png'], params: { canvas: 'big' } }))
      .resolves.toMatchObject({ counts: { failed: 1 } });
  });
});
