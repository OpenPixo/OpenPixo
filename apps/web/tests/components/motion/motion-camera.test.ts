import { describe, expect, it } from 'vitest';
import { EYES, FRAMINGS, framed, gazeAt, MAX_ZOOM, panBy, WHOLE, wholeScale, zoomAt, type MotionCamera } from '../../../src/components/motion/motion-camera';

describe('the viewer camera', () => {
  it('fits the whole character, and frames a part of it by how much of it shows', () => {
    const { width, height } = FRAMINGS.full;
    expect(wholeScale(width, height)).toBeCloseTo(1);
    expect(wholeScale(width / 2, height)).toBeCloseTo(0.5);
    expect(framed('full', 900, 1200)).toEqual({ ...WHOLE, zoom: 1 });
    const face = framed('face', width, height);
    expect(face.zoom).toBeCloseTo(Math.min(width / FRAMINGS.face.width, height / FRAMINGS.face.height));
    expect(face).toMatchObject({ x: FRAMINGS.face.x, y: FRAMINGS.face.y });
  });

  it('keeps the point under the pointer still while zooming, and stops at its limits', () => {
    const start: MotionCamera = { zoom: 1, x: 513, y: 560 }, width = 1080, height = 1260;
    const under = (c: MotionCamera, px: number, py: number): [number, number] => {
      const scale = wholeScale(width, height) * c.zoom;
      return [c.x + (px - width / 2) / scale, c.y + (py - height / 2) / scale];
    };
    const next = zoomAt(start, 2, 200, 300, width, height);
    expect(next.zoom).toBe(2);
    expect(under(next, 200, 300)[0]).toBeCloseTo(under(start, 200, 300)[0]);
    expect(under(next, 200, 300)[1]).toBeCloseTo(under(start, 200, 300)[1]);
    expect(zoomAt(start, 100, 0, 0, width, height).zoom).toBe(MAX_ZOOM);
  });

  it('aims the eyes at the pointer: right is positive x, below is positive y, at any zoom', () => {
    const { width, height } = FRAMINGS.full;
    // canvas pixel of a point of the character, for a camera
    const at = (c: MotionCamera, ux: number, uy: number): [number, number] => {
      const scale = wholeScale(width, height) * c.zoom;
      return [width / 2 + (ux - c.x) * scale, height / 2 + (uy - c.y) * scale];
    };
    for (const camera of [WHOLE, framed('face', width, height), { zoom: 3, x: 300, y: 900 }]) {
      const [ex, ey] = at(camera, EYES.x, EYES.y);
      expect(gazeAt(camera, ex, ey, width, height).map(v => Math.abs(v))).toEqual([0, 0]);
      const [rx, ry] = at(camera, EYES.x + 200, EYES.y);
      expect(gazeAt(camera, rx, ry, width, height)[0]).toBeGreaterThan(0);
      const [ax, ay] = at(camera, EYES.x, EYES.y - 200);
      expect(gazeAt(camera, ax, ay, width, height)[1]).toBeLessThan(0);
    }
    expect(gazeAt(WHOLE, width / 2, height, width, height)[1]).toBe(1);
    expect(gazeAt(WHOLE, 0, height / 2, width, height)[0]).toBe(-1);
  });

  it('moves with the pointer', () => {
    // whole character at one pixel per unit, zoomed twice: a pixel is half a unit
    const { width, height } = FRAMINGS.full;
    expect(panBy({ zoom: 2, x: 500, y: 500 }, 100, -50, width, height)).toEqual({ zoom: 2, x: 450, y: 525 });
  });
});
