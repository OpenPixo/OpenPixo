import type { MotionActor } from './motion-player';

/**
 * Where the viewer looks at a character. A Pixo Motion character is drawn in its own units, about 1030 wide and 1230
 * tall from the top of its head down; `x` and `y` are the point of it at the middle of the canvas, and `zoom` is
 * relative to the whole character in view. Pure arithmetic, so it is the same in every test.
 */
export interface MotionCamera { zoom: number; x: number; y: number }

/** The part of the character each framing shows, in its own units. */
export const FRAMINGS = {
  // with room above the head for the viewer's toolbars
  full: { width: 1100, height: 1360, x: 513, y: 530 },
  half: { width: 900, height: 860, x: 513, y: 500 },
  face: { width: 640, height: 620, x: 513, y: 410 },
} as const;
export type MotionFraming = keyof typeof FRAMINGS;
export const MOTION_FRAMINGS = Object.keys(FRAMINGS) as MotionFraming[];

/** The whole character in view. */
export const WHOLE: MotionCamera = { zoom: 1, x: FRAMINGS.full.x, y: FRAMINGS.full.y };

export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 5;
const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** Pixels per character unit with the whole character in a canvas of this size. */
export const wholeScale = (width: number, height: number): number => Math.min(width / FRAMINGS.full.width, height / FRAMINGS.full.height);

export function framed(framing: MotionFraming, width: number, height: number): MotionCamera {
  const part = FRAMINGS[framing];
  return { zoom: Math.min(width / part.width, height / part.height) / wholeScale(width, height), x: part.x, y: part.y };
}

/** Zooms by `factor`, keeping the point under (`px`, `py`) in canvas pixels where it is. */
export function zoomAt(camera: MotionCamera, factor: number, px: number, py: number, width: number, height: number): MotionCamera {
  const before = wholeScale(width, height) * camera.zoom, zoom = clampZoom(camera.zoom * factor), after = wholeScale(width, height) * zoom;
  const ux = camera.x + (px - width / 2) / before, uy = camera.y + (py - height / 2) / before;
  return { zoom, x: ux - (px - width / 2) / after, y: uy - (py - height / 2) / after };
}

/** Moves the picture with the pointer by (`dx`, `dy`) canvas pixels. */
export function panBy(camera: MotionCamera, dx: number, dy: number, width: number, height: number): MotionCamera {
  const scale = wholeScale(width, height) * camera.zoom;
  return { ...camera, x: camera.x - dx / scale, y: camera.y - dy / scale };
}

/** Draws the character as the camera sees it. A player without `frame` keeps its own framing. */
export function showCamera(actor: MotionActor, camera: MotionCamera): void {
  const { width, height } = actor.canvas;
  if (!width || !height) return;
  actor.frame?.(wholeScale(width, height) * camera.zoom, camera.y, camera.x);
}
