// SPDX-License-Identifier: Apache-2.0
/** What a cut picture's scene.json holds. Every number is in the coordinates of the painting. */
import type Phaser from 'phaser';

export type Pt = [number, number];
export type XY = { x: number; y: number };
export type Box = XY & { w: number; h: number };
export type Image = Phaser.GameObjects.Image;
export type Body = MatterJS.BodyType;

/** `shapes` are convex polygons, `outline` is used without them. Both are measured from the cut's top left. */
export interface Cut extends Box { outline?: Pt[]; shapes?: Pt[][] }

export interface Part extends Cut {
  id: string;
  kind: string;
  z: number;
  does?: string;
  with?: string; // the part it is fixed to
  bits?: Cut[]; // the shards it breaks into
  poses?: number; // walking pictures, id#1 and up
  pad?: number; // the room left for them on both sides
  frame?: string; // its name in the atlas, set by place() on a copy that goes by another name
}

export interface Light extends Box { id: string; behind?: boolean; blend?: 'normal' }
export interface Writing extends Box { size?: number; color?: string; edge?: string }

export interface SceneData {
  name?: string; // the picture's name in the project
  width: number;
  height: number;
  parts: Part[];
  beyond?: Box; // what lies past the picture's edges, painted once
  lights?: Light[];
  restBlend?: 'normal';
  shaded?: boolean; // painted shadows are part of the cuts
  writing?: Writing[];
}

export interface SolidRule { health: number; density?: number; bounce?: number; hangs?: boolean }

export interface Solid {
  id: string; kind: string; image: Image; body: Body; health: number; tough: number;
  from: Part; near: Solid[]; broken: boolean; bit: boolean; dx: number; dy: number;
}

export const frameOf = (part: Part): string => part.frame ?? part.id;
/**
 * The whole of a texture. Without a frame's name Phaser shows the first piece that was ever cut out of it, and textures outlive
 * `scene.restart()`: in the second round a wall was one stretched beam.
 */
export const WHOLE = '__BASE';
