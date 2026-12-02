// SPDX-License-Identifier: Apache-2.0
// Types for pixo-motion.min.js, for TypeScript games. The player itself is plain JavaScript.

export interface PixoMotionOptions {
  /** Size the character is drawn at, in pixels. Defaults to 512 by 640 for standing rigs, or natural aspect for Living CGs. */
  width?: number;
  height?: number;
  /** Draw into this canvas instead of a new one. */
  canvas?: HTMLCanvasElement;
  /** Called when a line started with `talk` ends. */
  onLineEnd?: () => void;
}

/** One moving character or Living CG, drawn into its canvas. */
export interface PixoMotion {
  /** Where it is drawn. Put it in the page, or use it as a texture. */
  readonly canvas: HTMLCanvasElement;
  /** `'standing'` for a bust or full-body character rig, `'living-cg'` for a pose-preserving dynamic illustration. */
  readonly kind?: 'standing' | 'living-cg';
  /** True when this standing rig includes full-body legs and skirt/clothing physics. */
  readonly fullBody?: boolean;
  /** The moods `mood` takes. Empty for Living CGs. */
  readonly moods: string[];
  /** Outfit keys available on this character (`body1`, `body2`, ...). */
  readonly outfits?: string[];
  /** Moves it on by this many seconds and draws it. Call it every frame. */
  update(seconds: number): void;
  /** Changes its mood and returns the mood it now has (the old one when the name is not one of `moods`). */
  mood(name: string): string;
  /** Moves its mouth as if talking, for this many seconds (2.5 when left out). */
  talk(seconds?: number): void;
  /** Triggers a natural blink immediately. */
  blink?(): void;
  /** Switches to the outfit at `index` and returns the active outfit index. */
  outfit?(index: number): number;
  /** Toggles static comparison mode (pauses deformation and shows the still base illustration on Living CGs). */
  setStatic?(staticMode: boolean): void;
  /** Turns it to look at a point, x and y from -1 to 1: x grows to the right of the screen, y downwards (0, 0 is straight at you). */
  lookAt(x: number, y: number): void;
  /** Lets it look where it likes again. */
  lookAway(): void;
  /** Places it in the canvas again after the canvas changed size. */
  fit(): void;
  /**
   * Shows it at `scale` canvas pixels per unit of the character, with its point (`centerX`, `centerY`) at the middle of
   * the canvas. The character is about 1030 units wide and 1230 tall, from the top of its head (y 0) down; x 513 is its middle.
   */
  frame(scale: number, centerY: number, centerX?: number): void;
  /** Each setting `set` takes, with its lowest and highest value. */
  readonly params: Readonly<Record<string, readonly [number, number]>>;
  /** Holds these settings (head turn, eyes, mouth and so on, named in `params`) at these values until they are let go. */
  set(values: Record<string, number>): void;
  /** Lets these settings go, or all of them when none is named. */
  release(...names: string[]): void;
  /** Releases GPU textures, buffers, framebuffers and the WebGL context. */
  destroy(): void;
}

/** Reads a .pxmo file and makes the character or Living CG. */
export function createPixoMotion(file: ArrayBuffer, options?: PixoMotionOptions): Promise<PixoMotion>;

/** Reads a .pxmo file without making a character; `createPixoMotion` also takes what it returns. */
export function loadPxmo(file: ArrayBuffer): Promise<unknown>;
