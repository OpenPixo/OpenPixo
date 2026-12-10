import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  closeMask,
  components,
  decodePicture,
  dilate,
  encodePicturePng,
  erode,
  keyGreen,
  maxChamferDistance,
  outerContours,
  polygonArea,
  principalAxis,
  resizeArea,
  roundHalfEven,
  simplifyClosed,
  type Mask,
  type Picture,
} from '../../../src/character/rig/image.js';
import { pieces } from '../../../src/character/rig/read.js';

function picture(w: number, h: number, paint: (x: number, y: number) => [number, number, number]): Picture {
  const data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 3);
  return { width: w, height: h, data };
}

function mask(w: number, h: number, on: (x: number, y: number) => boolean): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = on(x, y) ? 1 : 0;
  return { width: w, height: h, data };
}

describe('decodePicture', () => {
  it('lays a transparent picture over the key green, so its clear pixels key out', async () => {
    // 8x8, fully clear (stored as black), with an opaque red 4x4 square in the middle
    const w = 8, h = 8, rgba = new Uint8Array(w * h * 4);
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) rgba.set([220, 30, 20, 255], (y * w + x) * 4);
    const png = await sharp(Buffer.from(rgba), { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
    const k = keyGreen(await decodePicture(png));
    const alpha = (x: number, y: number) => k.data[(y * w + x) * 4 + 3];
    expect(alpha(0, 0)).toBe(0);
    expect(alpha(7, 7)).toBe(0);
    expect(alpha(3, 3)).toBe(1);
    let opaque = 0;
    for (let i = 0; i < w * h; i++) if (k.data[i * 4 + 3]! > 0.5) opaque++;
    expect(opaque).toBe(16);
  });

  it('keys out the clear pixels of a grey picture with transparency too', async () => {
    const ga = Buffer.from([200, 255, 0, 0, 90, 255, 255, 0]);
    const png = await sharp(ga, { raw: { width: 4, height: 1, channels: 2 } }).png().toBuffer();
    const k = keyGreen(await decodePicture(png));
    expect([3, 7, 11, 15].map((i) => k.data[i])).toEqual([1, 0, 1, 0]);
    expect(k.data[0]).toBeCloseTo(200 / 255, 6);
  });
});

describe('keyGreen', () => {
  it('clears pure green, keeps other colours opaque and unchanged', () => {
    const pic = picture(3, 1, (x) => ([[0, 255, 0], [200, 40, 30], [10, 20, 250]] as [number, number, number][])[x]!);
    const k = keyGreen(pic);
    expect(k.data[3]).toBe(0);
    expect(k.data[7]).toBe(1);
    expect(k.data[4]).toBeCloseTo(200 / 255, 6);
    expect(k.data[5]).toBeCloseTo(40 / 255, 6);
    expect(k.data[11]).toBe(1);
  });

  it('un-mixes a half-green edge and caps the green spill', () => {
    // a greenish mix keys partially
    const pic = picture(1, 1, () => [150, 200, 150]);
    const k = keyGreen(pic);
    const a = k.data[3]!;
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(1);
    // green never stays far above red/blue on a soft edge
    expect(k.data[1]!).toBeLessThanOrEqual(Math.max(k.data[0]!, k.data[2]!) + 0.0401);
  });
});

describe('morphology and components', () => {
  it('dilate and erode a square with the image edge ignored', () => {
    const m = mask(20, 20, (x, y) => x >= 5 && x < 10 && y >= 5 && y < 10);
    const d = dilate(m, 5);
    expect(d.data.reduce((s, v) => s + v, 0)).toBe(81);
    expect(erode(d, 5).data.reduce((s, v) => s + v, 0)).toBe(25);
    // touching the edge: erosion does not eat from outside the picture
    const full = mask(10, 10, () => true);
    expect(erode(full, 5).data.every((v) => v === 1)).toBe(true);
  });

  it('labels 8-connected pieces with area and centroid, closing hairline gaps first', () => {
    const m = mask(40, 20, (x, y) => (x >= 4 && x < 14 && y >= 4 && y < 14 && x !== 9) || (x >= 25 && x < 35 && y >= 5 && y < 9));
    const raw = components(m);
    expect(raw.count).toBe(4); // the 1 px gap splits the first square
    const closed = components(closeMask(m, 5));
    expect(closed.count).toBe(3);
    expect(closed.area[1]).toBe(100);
    expect(closed.centroid[1]![0]).toBeCloseTo(8.5);
    // near the picture edge a close grows the piece outwards (OpenCV ignores the outside on both passes)
    const edge = mask(20, 20, (x, y) => x >= 2 && x < 12 && y >= 2 && y < 12);
    expect(components(closeMask(edge, 5)).area[1]).toBe(144);
    expect(closed.area[2]).toBe(40);
    expect(closed.centroid[2]).toEqual([29.5, 6.5]);
    // diagonal neighbours join
    const diag = mask(4, 4, (x, y) => x === y);
    expect(components(diag).count).toBe(2);
  });

  it('cuts a keyed picture into pieces above the size floor', () => {
    const pic = picture(120, 60, (x, y) =>
      (x - 30) ** 2 + (y - 30) ** 2 < 400 ? [200, 50, 50] : x > 80 && x < 84 && y > 10 && y < 14 ? [0, 0, 0] : [0, 255, 0],
    );
    const ps = pieces(keyGreen(pic), 100);
    expect(ps).toHaveLength(1);
    expect(ps[0]!.c[0]).toBeCloseTo(30, 0);
    expect(ps[0]!.c[1]).toBeCloseTo(30, 0);
  });
});

describe('contours, simplification, measures', () => {
  it('traces the outer border of a rectangle and simplifies it to its corners', () => {
    const m = mask(30, 20, (x, y) => x >= 5 && x <= 24 && y >= 4 && y <= 13);
    const cs = outerContours(m);
    expect(cs).toHaveLength(1);
    expect(cs[0]!.length).toBe(2 * (20 + 10) - 4);
    expect(polygonArea(cs[0]!)).toBe(19 * 9);
    const poly = simplifyClosed(cs[0]!, 1);
    expect(poly).toHaveLength(4);
    expect(new Set(poly.map((p) => p.join(',')))).toEqual(new Set(['5,4', '24,4', '24,13', '5,13']));
  });

  it('skips a piece inside another piece hole (external borders only)', () => {
    const m = mask(30, 30, (x, y) => {
      const ring = x >= 2 && x <= 27 && y >= 2 && y <= 27 && !(x >= 6 && x <= 23 && y >= 6 && y <= 23);
      const island = x >= 12 && x <= 16 && y >= 12 && y <= 16;
      return ring || island;
    });
    expect(outerContours(m)).toHaveLength(1);
  });

  it('finds the long axis and the half width', () => {
    const pts: number[] = [];
    for (let i = 0; i < 50; i++) pts.push(i, i + (i % 2));
    const { axis } = principalAxis(Float64Array.from(pts));
    expect(Math.abs(axis[0])).toBeCloseTo(Math.SQRT1_2, 2);
    expect(Math.abs(axis[1])).toBeCloseTo(Math.SQRT1_2, 2);
    const bar = mask(40, 20, (x, y) => x >= 5 && x < 35 && y >= 5 && y < 14);
    expect(maxChamferDistance(bar)).toBe(5);
  });

  it('area-resizes by averaging', () => {
    const img = { width: 4, height: 2, data: Float32Array.from([1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]) };
    const s = resizeArea(img, 2, 1);
    expect(Array.from(s.data)).toEqual([0.5, 0.5, 0.5, 0.5, 1, 1, 1, 1]);
    // odd width: 3 -> 2 uses fractional cover (OpenCV INTER_AREA)
    const odd = resizeArea({ width: 3, height: 1, data: Float32Array.from([0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]) }, 2, 1);
    expect(odd.data[0]).toBeCloseTo(1 / 3, 5);
    expect(odd.data[4]).toBeCloseTo(1, 5);
  });

  it('rounds halves to even like Python', () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, -0, -2, 2, 3]);
  });

  it('round-trips a picture through PNG', async () => {
    const pic = picture(5, 4, (x, y) => [x * 40, y * 50, 7]);
    const back = await decodePicture(await encodePicturePng(pic));
    expect(back.width).toBe(5);
    expect(Array.from(back.data)).toEqual(Array.from(pic.data));
  });
});
