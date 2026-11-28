import { describe, expect, it } from 'vitest';
import { FRAMINGS, framed, MAX_ZOOM, panBy, WHOLE, wholeScale, zoomAt, type MotionCamera } from '../../../src/components/motion/motion-camera';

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

  it('moves with the pointer', () => {
    // whole character at one pixel per unit, zoomed twice: a pixel is half a unit
    const { width, height } = FRAMINGS.full;
    expect(panBy({ zoom: 2, x: 500, y: 500 }, 100, -50, width, height)).toEqual({ zoom: 2, x: 450, y: 525 });
  });
});
