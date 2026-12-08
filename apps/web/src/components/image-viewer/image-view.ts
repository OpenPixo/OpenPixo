/**
 * Pure geometry for the file viewer's image view: zoom levels, panning,
 * the pixel under the pointer, and stepping through sibling images.
 *
 * A view is the image's on-screen scale plus the viewport position of its
 * top-left corner. Everything here is in CSS pixels of the viewport.
 */

export interface Size { width: number; height: number }
export interface Point { x: number; y: number }
export interface ImageView { scale: number; x: number; y: number }

/**
 * Zoom stops. Above 100% every stop is a whole number so each source pixel
 * covers the same number of screen pixels and pixel art stays even.
 */
export const ZOOM_STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64] as const;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 64;
/** The pixel grid is drawn from this scale up; below it the lines would bury the image. */
export const PIXEL_GRID_MIN_SCALE = 8;
/** Space kept around a fitted image. */
export const FIT_PADDING = 24;
/** How much of the image must stay inside the viewport while panning. */
const PAN_KEEP_VISIBLE = 32;

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
}

/**
 * The largest scale that shows the whole image inside the viewport. A small
 * image is enlarged to fill it, but only by a whole number, so a 16 px sprite
 * fits at a crisp 30x rather than a smeared 31.4x.
 */
export function fitScale(image: Size, viewport: Size, padding = FIT_PADDING): number {
  if (image.width <= 0 || image.height <= 0) return 1;
  const room = {
    width: Math.max(1, viewport.width - padding * 2),
    height: Math.max(1, viewport.height - padding * 2),
  };
  const raw = Math.min(room.width / image.width, room.height / image.height);
  return clampZoom(raw >= 1 ? Math.floor(raw) : raw);
}

/** The next zoom stop above (`1`) or below (`-1`) the current scale. */
export function stepZoom(scale: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > scale + 1e-6) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < scale - 1e-6) ?? MIN_ZOOM;
}

/** A view of the image at `scale`, centred in the viewport and snapped to whole pixels. */
export function centeredView(image: Size, viewport: Size, scale: number): ImageView {
  return {
    scale,
    x: Math.round((viewport.width - image.width * scale) / 2),
    y: Math.round((viewport.height - image.height * scale) / 2),
  };
}

/** Change the scale while keeping the image point under `anchor` where it is. */
export function zoomAt(view: ImageView, scale: number, anchor: Point, image: Size, viewport: Size): ImageView {
  const next = clampZoom(scale);
  const ratio = next / view.scale;
  return clampPan({
    scale: next,
    x: Math.round(anchor.x - (anchor.x - view.x) * ratio),
    y: Math.round(anchor.y - (anchor.y - view.y) * ratio),
  }, image, viewport);
}

/** Keep part of the image on screen so a drag can never lose it. */
export function clampPan(view: ImageView, image: Size, viewport: Size): ImageView {
  const width = image.width * view.scale;
  const height = image.height * view.scale;
  const keepX = Math.min(PAN_KEEP_VISIBLE, width);
  const keepY = Math.min(PAN_KEEP_VISIBLE, height);
  return {
    scale: view.scale,
    x: Math.min(viewport.width - keepX, Math.max(keepX - width, view.x)),
    y: Math.min(viewport.height - keepY, Math.max(keepY - height, view.y)),
  };
}

/** The source pixel under a viewport point, or null when the point is off the image. */
export function pixelAt(view: ImageView, point: Point, image: Size): Point | null {
  const x = Math.floor((point.x - view.x) / view.scale);
  const y = Math.floor((point.y - view.y) / view.scale);
  if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
  return { x, y };
}

/** `#rrggbb`, or `#rrggbbaa` when the pixel is not fully opaque. */
export function formatHexColor(r: number, g: number, b: number, a = 255): string {
  const hex = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}${a >= 255 ? '' : hex(a)}`;
}

/** The scale as the label a person reads, e.g. `25%`, `100%`, `800%`. */
export function formatZoom(scale: number): string {
  const percent = scale * 100;
  return `${percent >= 10 ? Math.round(percent) : Math.round(percent * 10) / 10}%`;
}

/** Non-destructive inspection transform applied only inside the viewer. */
export type Rotation = 0 | 90 | 180 | 270;
export interface ImageTransform {
  rotation: Rotation;
  flipH: boolean;
  flipV: boolean;
}
export const IDENTITY_TRANSFORM: ImageTransform = { rotation: 0, flipH: false, flipV: false };

export function isIdentityTransform(transform: ImageTransform): boolean {
  return transform.rotation === 0 && !transform.flipH && !transform.flipV;
}

export function rotateTransform(transform: ImageTransform, delta: 90 | -90): ImageTransform {
  const rotation = ((((transform.rotation + delta) % 360) + 360) % 360) as Rotation;
  return { ...transform, rotation };
}

/** Displayed bounding size after rotating the source image by `rotation`. */
export function effectiveSize(natural: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: natural.height, height: natural.width }
    : natural;
}

/**
 * Maps a pixel coordinate in the transformed (rotated, then screen-flipped) display
 * back to the corresponding source pixel coordinate in `natural`.
 */
export function displayToSourcePixel(pixel: Point, natural: Size, transform: ImageTransform): Point {
  const eff = effectiveSize(natural, transform.rotation);
  const ux = transform.flipH ? eff.width - 1 - pixel.x : pixel.x;
  const uy = transform.flipV ? eff.height - 1 - pixel.y : pixel.y;
  switch (transform.rotation) {
    case 0:
      return { x: ux, y: uy };
    case 90:
      return { x: uy, y: natural.height - 1 - ux };
    case 180:
      return { x: natural.width - 1 - ux, y: natural.height - 1 - uy };
    case 270:
      return { x: natural.width - 1 - uy, y: ux };
  }
}

/** Channel inspection modes: full RGBA, opaque RGB (exposes fringe), isolated R/G/B, or Alpha matte. */
export type ChannelMode = 'rgba' | 'rgb' | 'r' | 'g' | 'b' | 'a';
export const CHANNEL_MODES: readonly ChannelMode[] = ['rgba', 'rgb', 'r', 'g', 'b', 'a'] as const;

export function nextChannelMode(current: ChannelMode): ChannelMode {
  const index = CHANNEL_MODES.indexOf(current);
  return CHANNEL_MODES[(index + 1) % CHANNEL_MODES.length]!;
}

/**
 * Writes a channel-isolated RGBA buffer for crisp canvas rendering.
 * Isolated channels (R, G, B, A) render as opaque grayscale so values and
 * semi-transparent halos are immediately legible on any backdrop.
 */
export function applyChannelFilter(source: Uint8ClampedArray, target: Uint8ClampedArray, mode: ChannelMode): void {
  if (mode === 'rgba') {
    target.set(source);
    return;
  }
  const len = source.length;
  if (mode === 'rgb') {
    for (let i = 0; i < len; i += 4) {
      target[i] = source[i]!;
      target[i + 1] = source[i + 1]!;
      target[i + 2] = source[i + 2]!;
      target[i + 3] = 255;
    }
    return;
  }
  const offset = mode === 'r' ? 0 : mode === 'g' ? 1 : mode === 'b' ? 2 : 3;
  for (let i = 0; i < len; i += 4) {
    const value = source[i + offset]!;
    target[i] = value;
    target[i + 1] = value;
    target[i + 2] = value;
    target[i + 3] = 255;
  }
}

/** Fallback SVG feColorMatrix values when canvas pixel readback is skipped (e.g. >40 MP). */
export function channelSvgMatrix(mode: ChannelMode): string | null {
  switch (mode) {
    case 'rgba': return null;
    case 'rgb': return '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1';
    case 'r': return '1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1';
    case 'g': return '0 1 0 0 0  0 1 0 0 0  0 1 0 0 0  0 0 0 0 1';
    case 'b': return '0 0 1 0 0  0 0 1 0 0  0 0 1 0 0  0 0 0 0 1';
    case 'a': return '0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 0 1';
  }
}

/** A ruler measurement between two pixel-grid intersections in displayed image coordinates. */
export interface Measurement {
  start: Point;
  end: Point;
}

export interface MeasurementMetrics {
  width: number;
  height: number;
  distance: number;
  /** Inclination from horizontal in degrees (`0`–`90`). */
  angle: number;
}

/** Snaps a viewport point to the nearest pixel-grid intersection inside `[0, width] × [0, height]`. */
export function snapGridPoint(view: ImageView, point: Point, image: Size): Point {
  const x = Math.round((point.x - view.x) / view.scale);
  const y = Math.round((point.y - view.y) / view.scale);
  return {
    x: Math.max(0, Math.min(image.width, x)),
    y: Math.max(0, Math.min(image.height, y)),
  };
}

/** Constrain a ruler endpoint to 0°, 45°, or 90° relative to `start` while staying inside `image`. */
export function snapMeasurementAngle(start: Point, end: Point, image: Size): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return end;
  const octant = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  const angle = octant * (Math.PI / 4);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  if (Math.abs(sin) < 0.01) return { x: end.x, y: start.y };
  if (Math.abs(cos) < 0.01) return { x: start.x, y: end.y };
  const sx = cos > 0 ? 1 : -1;
  const sy = sin > 0 ? 1 : -1;
  const step = Math.min(
    Math.round(Math.max(Math.abs(dx), Math.abs(dy))),
    sx > 0 ? image.width - start.x : start.x,
    sy > 0 ? image.height - start.y : start.y,
  );
  return { x: start.x + sx * step, y: start.y + sy * step };
}

export function measureMetrics(measurement: Measurement): MeasurementMetrics {
  const width = Math.abs(measurement.end.x - measurement.start.x);
  const height = Math.abs(measurement.end.y - measurement.start.y);
  const distance = Math.hypot(width, height);
  const angle = distance === 0 ? 0 : Math.round(((Math.atan2(height, width) * 180) / Math.PI) * 10) / 10;
  return { width, height, distance, angle };
}

/** Formats pixel distance cleanly (`32` for exact integers, `22.6` otherwise). */
export function formatDistance(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const RASTER_EXTENSIONS = /\.(png|jpe?g|gif|webp|bmp|avif|ico|tga)$/i;

function folderOf(name: string): string {
  const slash = name.lastIndexOf('/');
  return slash < 0 ? '' : name.slice(0, slash);
}

export interface SiblingImages { index: number; total: number; previous: string | null; next: string | null }

/** Ordered raster images in the same folder as `current`. */
export function folderImages(names: readonly string[], current: string): string[] {
  const folder = folderOf(current);
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return names
    .filter((name) => folderOf(name) === folder && RASTER_EXTENSIONS.test(name))
    .sort(collator.compare);
}

/**
 * The raster images in the same folder as `current`, in the order a file
 * browser lists them (numbers compared as numbers, so `walk_2` precedes
 * `walk_10`). Stepping wraps at both ends. Folders deeper or shallower than
 * the current one are not included.
 */
export function siblingImages(names: readonly string[], current: string): SiblingImages {
  const siblings = folderImages(names, current);
  const index = siblings.indexOf(current);
  if (index < 0 || siblings.length < 2) {
    return { index: Math.max(0, index), total: Math.max(1, siblings.length), previous: null, next: null };
  }
  return {
    index,
    total: siblings.length,
    previous: siblings[(index - 1 + siblings.length) % siblings.length]!,
    next: siblings[(index + 1) % siblings.length]!,
  };
}
