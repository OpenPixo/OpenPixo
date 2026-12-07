/**
 * Data shapes of a rigged character, made locally from painted part pictures.
 *
 * The shapes mirror the prototype this engine was ported from (`char.json` and `out/rig-data.js` of the
 * bone-rig prototype), so the port can be compared with it point by point. Coordinates are drawing pixels
 * (x right, y down) of the working frame unless a field says otherwise.
 */

export type Point = [number, number];
/** x, y, width, height */
export type Box = [number, number, number, number];

/** A bone end: a joint name from `RigSpec.joints`, or a point. */
export type JointRef = string | Point;

/** One mesh part: which bones move it and how its vertices are weighted. */
export interface PartSpec {
  name: string;
  /** Hard bones by name; `{ b, reach }` is a soft bone (a hair lock) that pulls vertices within `reach` px. */
  bones: (string | { b: string; reach: number })[];
  /** Chain weights: blend widths (px) at each joint along `bones`, so a limb bends only near its joints. */
  chain?: number[];
  /** Mesh grid step in px (default 34). */
  step?: number;
  /** Drawn on the near side: moved to the front in some motion windows. */
  near?: boolean;
  /** Where the part is expected in its picture, when the bones do not say (a joint name). */
  at?: string;
  /** The slot this part fills when it is an alternate (an attack face fills `head`). */
  slot?: string;
  /**
   * An overlay: this part is cut again from another part's picture (`from`), only the pixels inside `outline`
   * (drawing pixels), and moves exactly as that part does. The palm hold's fist (`fistN`) is the near arm's own fist,
   * drawn over the weapon while the rest of the arm is drawn under it.
   */
  cut?: { from: string; outline: Point[] };
}

export interface WeaponSpec {
  kind: string;
  /** The hand on the handle (palm hold: the palm joint). */
  guard: Point;
  tip: Point;
  /** Unit vector along the handle, towards the head, as the design's fist holds it. */
  handle?: Point;
  /** Unit vector from the hand to the head in the design. */
  holdDir?: Point;
  /** Palm hold: where the tip points at rest (the weapon hangs beside the body). */
  holdTip?: Point;
}

export interface FinishSpec {
  /** Outline colour, alpha and width, chosen per art style. */
  color?: string;
  alpha?: number;
  width?: number;
  /** The prototype's spelling of the same three (`char.json` `finish`): RGB 0..1, alpha, width. */
  outlineColor?: [number, number, number];
  outlineAlpha?: number;
  outlineWidth?: number;
  [key: string]: unknown;
}

export interface DesignSpec {
  desc: string;
  weapon: string;
  back?: string;
  body?: string;
  style?: string;
}

/** A character's build description (the prototype's `chars/<c>-auto/char.json`). */
export interface RigSpec {
  label: string;
  design: DesignSpec;
  /** Picture stem -> the part names cut from it. A name starting with `-` is a piece to find and drop. */
  images: Record<string, string[]>;
  anim?: Record<string, unknown>;
  finish?: FinishSpec;
  /** `palm`: the weapon is its own picture held in the arm's own fist. Absent: hand and weapon are one picture. */
  hold?: 'palm';
  joints: Record<string, Point>;
  /** name, parent, from, to */
  extraBones: [string, string, JointRef, JointRef][];
  chains: Record<string, string[]>;
  parts: PartSpec[];
  weapon: WeaponSpec;
  /** Pieces to drop, by where they are. */
  ignore?: Record<string, Point>;
}

/** The face on a head picture: an ellipse over its skin, drawing pixels. */
export interface FaceEllipse {
  at: Point;
  /** Semi-axes: along `angle`, and across it. */
  radii: [number, number];
  /** Radians, of the first axis, in the picture (y down). */
  angle: number;
}

/** One built mesh part: a cut picture in the atlas plus its triangle mesh in drawing pixels. */
export interface BuiltPart {
  /** A part filling the head slot: where its face is, so the features can slide inside the head. */
  face?: FaceEllipse;
  name: string;
  box: Box;
  /** Where the part sits in the atlas (pixels of the atlas, already scaled by `RigData.scale`). */
  atlas: Box;
  /** x0, y0, x1, y1, ... in drawing pixels. */
  verts: number[];
  /** Vertex indices, three per triangle. */
  tris: number[];
}

/** name, parent (or null), from point, to point (or null for a point bone), and for IK targets the foot it copies. */
export type BoneRow = [string, string | null, Point, Point | null] | [string, string | null, Point, Point | null, string];

/** A built character: what a player needs (the prototype's `out/rig-data.js`, with the atlas as a separate PNG). */
export interface RigData {
  name: string;
  label: string;
  /** Atlas pixels per drawing pixel. */
  scale: number;
  /** Atlas width and height. */
  atlasSize: [number, number];
  /** Fixed atlas regions: `white`, `shadow`, `glow`. */
  extras: Record<string, Box>;
  joints: Record<string, Point>;
  bones: BoneRow[];
  /** Parts in draw order (back to front), with their weighting. */
  slots: PartSpec[];
  weapon: WeaponSpec;
  anim: Record<string, unknown>;
  finish: FinishSpec;
  chains: Record<string, string[]>;
  parts: BuiltPart[];
}
