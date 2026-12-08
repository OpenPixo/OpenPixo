import { describe, expect, it } from 'vitest';
import {
  IDENTITY_TRANSFORM,
  MAX_ZOOM,
  MIN_ZOOM,
  applyChannelFilter,
  centeredView,
  channelSvgMatrix,
  clampPan,
  displayToSourcePixel,
  effectiveSize,
  fitScale,
  folderImages,
  formatDistance,
  formatHexColor,
  formatZoom,
  isIdentityTransform,
  measureMetrics,
  nextChannelMode,
  pixelAt,
  rotateTransform,
  siblingImages,
  snapGridPoint,
  snapMeasurementAngle,
  stepZoom,
  zoomAt,
} from '../../../src/components/image-viewer/image-view';

const viewport = { width: 848, height: 648 };

describe('fitScale', () => {
  it('shrinks a large image to fit inside the padded viewport', () => {
    expect(fitScale({ width: 1600, height: 600 }, viewport)).toBeCloseTo(0.5);
  });

  it('enlarges a small sprite by a whole number only', () => {
    // 800 x 600 of room over a 16 x 16 sprite is 37.5x; the fit stays crisp at 37x.
    expect(fitScale({ width: 16, height: 16 }, viewport)).toBe(37);
  });

  it('never leaves the zoom range', () => {
    expect(fitScale({ width: 1, height: 1 }, viewport)).toBe(MAX_ZOOM);
    expect(fitScale({ width: 1_000_000, height: 10 }, viewport)).toBe(MIN_ZOOM);
  });
});

describe('stepZoom', () => {
  it('moves to the neighbouring stop', () => {
    expect(stepZoom(1, 1)).toBe(2);
    expect(stepZoom(1, -1)).toBe(0.75);
  });

  it('snaps an in-between scale to the next stop in that direction', () => {
    expect(stepZoom(37, 1)).toBe(48);
    expect(stepZoom(37, -1)).toBe(32);
  });

  it('stops at both ends', () => {
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });
});

describe('zoomAt', () => {
  it('keeps the image point under the pointer in place', () => {
    const image = { width: 64, height: 64 };
    const view = centeredView(image, viewport, 4);
    const anchor = { x: view.x + 40, y: view.y + 20 };
    const before = pixelAt(view, anchor, image);
    const zoomed = zoomAt(view, 8, anchor, image, viewport);
    expect(zoomed.scale).toBe(8);
    expect(pixelAt(zoomed, anchor, image)).toEqual(before);
  });
});

describe('clampPan', () => {
  it('keeps part of the image on screen after a long drag', () => {
    const image = { width: 100, height: 100 };
    const dragged = clampPan({ scale: 1, x: 5000, y: -5000 }, image, viewport);
    expect(dragged.x).toBe(viewport.width - 32);
    expect(dragged.y).toBe(32 - 100);
  });
});

describe('pixelAt', () => {
  it('maps a viewport point to the source pixel and refuses points off the image', () => {
    const image = { width: 16, height: 8 };
    const view = { scale: 10, x: 100, y: 50 };
    expect(pixelAt(view, { x: 100, y: 50 }, image)).toEqual({ x: 0, y: 0 });
    expect(pixelAt(view, { x: 259, y: 129 }, image)).toEqual({ x: 15, y: 7 });
    expect(pixelAt(view, { x: 260, y: 60 }, image)).toBeNull();
    expect(pixelAt(view, { x: 99, y: 60 }, image)).toBeNull();
  });
});

describe('formatters', () => {
  it('writes opaque colours as six digits and translucent ones with alpha', () => {
    expect(formatHexColor(255, 8, 0)).toBe('#ff0800');
    expect(formatHexColor(255, 8, 0, 128)).toBe('#ff080080');
  });

  it('labels zoom in percent', () => {
    expect(formatZoom(1)).toBe('100%');
    expect(formatZoom(8)).toBe('800%');
    expect(formatZoom(0.05)).toBe('5%');
    expect(formatZoom(0.0625)).toBe('6.3%');
  });
});

describe('siblingImages', () => {
  const names = [
    'sprites/walk_10.png',
    'sprites/walk_2.png',
    'sprites/walk_1.png',
    'sprites/notes.txt',
    'sprites/icon.svg',
    'sprites/deep/other.png',
    'cover.png',
  ];

  it('steps through raster images of the same folder in natural order, wrapping', () => {
    expect(siblingImages(names, 'sprites/walk_2.png')).toEqual({
      index: 1, total: 3, previous: 'sprites/walk_1.png', next: 'sprites/walk_10.png',
    });
    expect(siblingImages(names, 'sprites/walk_10.png').next).toBe('sprites/walk_1.png');
    expect(siblingImages(names, 'sprites/walk_1.png').previous).toBe('sprites/walk_10.png');
  });

  it('offers no stepping when the image is alone in its folder', () => {
    expect(siblingImages(names, 'cover.png')).toEqual({ index: 0, total: 1, previous: null, next: null });
  });

  it('lists sibling raster images in natural order', () => {
    expect(folderImages(names, 'sprites/walk_2.png')).toEqual([
      'sprites/walk_1.png',
      'sprites/walk_2.png',
      'sprites/walk_10.png',
    ]);
  });
});

describe('transforms', () => {
  const natural = { width: 4, height: 2 };

  it('rotates clockwise and counter-clockwise around 360 degrees', () => {
    const cw = rotateTransform(IDENTITY_TRANSFORM, 90);
    expect(cw.rotation).toBe(90);
    expect(isIdentityTransform(cw)).toBe(false);
    expect(rotateTransform(cw, -90)).toEqual(IDENTITY_TRANSFORM);
    expect(rotateTransform(IDENTITY_TRANSFORM, -90).rotation).toBe(270);
    expect(effectiveSize(natural, 0)).toEqual({ width: 4, height: 2 });
    expect(effectiveSize(natural, 90)).toEqual({ width: 2, height: 4 });
    expect(effectiveSize(natural, 180)).toEqual({ width: 4, height: 2 });
    expect(effectiveSize(natural, 270)).toEqual({ width: 2, height: 4 });
  });

  it('maps displayed pixels back to exact source pixels under rotation and flip', () => {
    // 90 deg CW: source top-left (0,0) lands at display top-right (1,0),
    // source bottom-left (0,1) lands at display top-left (0,0).
    expect(displayToSourcePixel({ x: 1, y: 0 }, natural, { rotation: 90, flipH: false, flipV: false })).toEqual({ x: 0, y: 0 });
    expect(displayToSourcePixel({ x: 0, y: 0 }, natural, { rotation: 90, flipH: false, flipV: false })).toEqual({ x: 0, y: 1 });
    expect(displayToSourcePixel({ x: 1, y: 3 }, natural, { rotation: 90, flipH: false, flipV: false })).toEqual({ x: 3, y: 0 });
    // 180 deg: source (0,0) -> display (3,1)
    expect(displayToSourcePixel({ x: 3, y: 1 }, natural, { rotation: 180, flipH: false, flipV: false })).toEqual({ x: 0, y: 0 });
    // 270 deg CW (90 CCW): source (0,0) -> display (0,3)
    expect(displayToSourcePixel({ x: 0, y: 3 }, natural, { rotation: 270, flipH: false, flipV: false })).toEqual({ x: 0, y: 0 });
    // Flip horizontal in screen space mirrors display x before undoing rotation
    expect(displayToSourcePixel({ x: 0, y: 0 }, natural, { rotation: 90, flipH: true, flipV: false })).toEqual({ x: 0, y: 0 });
    expect(displayToSourcePixel({ x: 0, y: 0 }, natural, { rotation: 0, flipH: true, flipV: true })).toEqual({ x: 3, y: 1 });
  });
});

describe('channel filtering', () => {
  const src = new Uint8ClampedArray([
    10, 80, 200, 128,
    255, 0, 50, 0,
  ]);

  it('isolates RGB, R, G, B, and Alpha as opaque output', () => {
    const out = new Uint8ClampedArray(src.length);

    applyChannelFilter(src, out, 'rgb');
    expect([...out]).toEqual([10, 80, 200, 255, 255, 0, 50, 255]);

    applyChannelFilter(src, out, 'r');
    expect([...out]).toEqual([10, 10, 10, 255, 255, 255, 255, 255]);

    applyChannelFilter(src, out, 'g');
    expect([...out]).toEqual([80, 80, 80, 255, 0, 0, 0, 255]);

    applyChannelFilter(src, out, 'b');
    expect([...out]).toEqual([200, 200, 200, 255, 50, 50, 50, 255]);

    applyChannelFilter(src, out, 'a');
    expect([...out]).toEqual([128, 128, 128, 255, 0, 0, 0, 255]);

    applyChannelFilter(src, out, 'rgba');
    expect([...out]).toEqual([...src]);
  });

  it('cycles channel modes and provides SVG matrix fallbacks', () => {
    expect(nextChannelMode('rgba')).toBe('rgb');
    expect(nextChannelMode('a')).toBe('rgba');
    expect(channelSvgMatrix('rgba')).toBeNull();
    expect(channelSvgMatrix('a')).toContain('0 0 0 1 0');
  });
});

describe('ruler measurements', () => {
  it('snaps viewport points to pixel-grid intersections inside image bounds', () => {
    const view = { scale: 4, x: 20, y: 10 };
    const image = { width: 16, height: 16 };
    expect(snapGridPoint(view, { x: 20, y: 10 }, image)).toEqual({ x: 0, y: 0 });
    expect(snapGridPoint(view, { x: 52, y: 26 }, image)).toEqual({ x: 8, y: 4 });
    expect(snapGridPoint(view, { x: 200, y: -20 }, image)).toEqual({ x: 16, y: 0 });
  });

  it('snaps angles to 0, 45, and 90 degrees while respecting bounds', () => {
    const image = { width: 32, height: 32 };
    expect(snapMeasurementAngle({ x: 4, y: 4 }, { x: 20, y: 6 }, image)).toEqual({ x: 20, y: 4 });
    expect(snapMeasurementAngle({ x: 4, y: 4 }, { x: 5, y: 20 }, image)).toEqual({ x: 4, y: 20 });
    expect(snapMeasurementAngle({ x: 4, y: 4 }, { x: 18, y: 16 }, image)).toEqual({ x: 18, y: 18 });
  });

  it('computes width, height, Euclidean distance, and angle', () => {
    expect(measureMetrics({ start: { x: 0, y: 0 }, end: { x: 3, y: 4 } })).toEqual({
      width: 3,
      height: 4,
      distance: 5,
      angle: 53.1,
    });
    expect(formatDistance(16)).toBe('16');
    expect(formatDistance(22.627)).toBe('22.6');
  });
});
