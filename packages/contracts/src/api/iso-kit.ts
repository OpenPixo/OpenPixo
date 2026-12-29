// Isometric kit tools for agents: `pixo asset iso layout` and `pixo asset iso cut` (asset ops
// `iso-layout` and `iso-cut`), used as skills/game-art-set/references/isometric-kit.md says. A layout's
// images and data stay in the daemon's data root (`apps/daemon/src/assets/ops/iso/store.ts`), named by an
// opaque `ref:` handle; only the cut sprites and `sprites.json` go into the project.
// Units are floor cells: x and z on the ground, y up; larger x + z is nearer the camera.

/** `[x0, x1, y0, y1, z0, z1]` in cells. */
export type IsoBox = [number, number, number, number, number, number];

interface IsoPartCommon {
  /**
   * The shape only marks where a small detailed item goes and roughly how big it is (a lamp's body,
   * a plant); the painting replaces it. A piece with a marker part is cut as its whole connected painting.
   */
  marker?: boolean;
}
export interface IsoBoxPart extends IsoPartCommon { box: IsoBox }
export interface IsoCylinderPart extends IsoPartCommon {
  /**
   * Cylinder, upright by default: centre `at: [x, z]`, radius `r`, from `y[0]` to `y[1]`. Lying down
   * (`axis: "x"` with `x: [from, to]` and `at: [z, y]`, or `axis: "z"` with `z: [from, to]` and `at: [x, y]`):
   * wheels, logs, pipes. `top` is the radius at the far end (`y[1]`, `x[1]` or `z[1]`), so 0 makes a cone
   * (a tower roof, a tree) and anything else a tapered pot or pillar. `sides` defaults to 40.
   */
  cylinder: { at: [number, number]; r: number; axis?: 'x' | 'y' | 'z'; y?: [number, number]; x?: [number, number]; z?: [number, number];
    top?: number; sides?: number };
}
export interface IsoArchPart extends IsoPartCommon {
  /**
   * Half cylinder lying flat side down (an arched chest lid). Give `x: [from, to]` to run it along x,
   * with `at: [z, y]` the centre of its flat side, or `z: [from, to]` with `at: [x, y]`. `sides` defaults to 24.
   */
  arch: { x?: [number, number]; z?: [number, number]; at: [number, number]; r: number; sides?: number };
}
export interface IsoArchwayPart extends IsoPartCommon {
  /**
   * Hollow half ring standing upright, open underneath: the stone arch over a doorway, a forge or a
   * mine entrance. `z: [from, to]` is its thickness for an opening facing ±z, with `at: [x, y]` the centre
   * of the opening's round top; `x: [from, to]` with `at: [z, y]` faces ±x. `r` is the outer radius and
   * `inner` the opening's; stand it on two boxes for the sides. `sides` (stones) defaults to 9.
   */
  archway: { x?: [number, number]; z?: [number, number]; at: [number, number]; r: number; inner: number; sides?: number };
}
export interface IsoRoofPart extends IsoPartCommon {
  /**
   * Gable roof over the rectangle `x` × `z`, eaves at `y[0]` and the ridge at `y[1]`, the ridge running
   * along `ridge` ("x" or "z"). Its two slopes are judged like round faces: their lines run any way.
   */
  roof: { x: [number, number]; z: [number, number]; y: [number, number]; ridge: 'x' | 'z' };
}
export type IsoPart = IsoBoxPart | IsoCylinderPart | IsoArchPart | IsoArchwayPart | IsoRoofPart;

/** How `iso cut` takes a piece's pixels from the painting. */
export type IsoCutMode =
  /**
   * Painted pixels joined to the piece and not nearer to another one. On a dull background, or with `grow`, only
   * those up to `grow` px outside its ID mask.
   */
  | 'grown'
  /** The whole connected painting at the piece (small items with a marker part); anchored at `anchor`. */
  | 'whole'
  /** Pieces of one connected run: every painted pixel goes to its nearest piece, each reaching 2 px into its neighbours. */
  | 'nearest';

/**
 * How strictly the layout guides the painting of a piece, from tightest to loosest:
 * - `exact`: every part drawn in grey; the model paints each shape in place (cut `grown`, judged by IoU and line slopes).
 * - `box`: one grey box, the bounds of the parts; the model builds the thing inside it (cut `whole`, judged by size and base).
 * - `axis`: no volume, only the floor footprint as a tile grid and a vertical axis to the top of the bounds; the model
 *   builds the thing standing on the footprint, as tall as the axis (cut `whole`, judged by size and base). For trees,
 *   props and round or tall things: wide buildings with long walls often come out turned, so give them `box`.
 *   With a narrow part on the ground and wider ones above it (a trunk and its crown), the footprint is the narrow one's.
 */
export type IsoGuide = 'exact' | 'box' | 'axis';

export interface IsoScenePiece {
  /** Sprite name: letters, digits, `_` and `-`. */
  name: string;
  /** Parts drawn into this piece; nearer parts always cover farther ones, whatever the list order. */
  parts: IsoPart[];
  /** Pieces sharing a run name stand joined, as in the game, and are cut by nearest piece. */
  run?: string;
  /** Canvas pixel of the world origin (0, 0, 0). Omitted: the tool lays pieces out itself, 40 px apart (60 around marker items). */
  at?: [number, number];
  /** The world point the sprite is placed by. Defaults to the centre of the piece's base; for a wall lamp, where its plate meets the wall. */
  anchor?: [number, number, number];
  /** Which face is the piece's front, for the notes and the paint prompt, e.g. "+z (lower left): open side". */
  front?: string;
  /** Overrides the cut mode the scene implies. */
  cut?: IsoCutMode;
  /** How strictly the layout guides this piece; defaults to the scene's `guide`, then `exact`. Not with `run`. */
  guide?: IsoGuide;
}

export interface IsoScene {
  /** Layout tile width in pixels: one value for the whole game. */
  B: number;
  /** Canvas `[width, height]`, 64–4096 px each; defaults to `[1536, 1024]`. */
  canvas?: [number, number];
  /** Flat background colour; defaults to `#212e3b`. Only a strong one (`#ff00ff`, `#00ff00`) lets `iso-cut` open what one sees through. */
  background?: string;
  /** Default `guide` of every piece. */
  guide?: IsoGuide;
  pieces: IsoScenePiece[];
}

/** Which way a box face looks; every face of a round or sloped shape (cylinder, arch, archway, roof slope) is `curved`. */
export type IsoFacing = 'top' | 'left' | 'right' | 'curved' | 'back';

/** A layout's data, kept in the daemon's data root beside its two images; written by `iso layout`, read by `iso cut`. */
export interface IsoLayoutMeta {
  version: 1;
  B: number;
  canvas: [number, number];
  background: string;
  pieces: IsoLayoutPiece[];
  /** Every face turned toward the camera, canvas pixels, with its depth plane; at each pixel the nearest shows (on a tie, the later). */
  faces: Array<{ piece: number; facing: IsoFacing; points: Array<[number, number]>;
    /** Nearness at a canvas pixel centre: `a·x + b·y + c` (larger is nearer); the nearest face shows. */
    plane: [number, number, number];
    /** Part of a marker shape: the painting replaces it, so its lines are not judged. */
    marker?: true;
    /** One of the narrow faces of a round surface: the seams between them are not edges. */
    round?: true }>;
}

export interface IsoLayoutPiece {
  name: string;
  /** ID map colour `rgb(id % 256, floor(id / 256), 0)`. */
  id: number;
  cut: IsoCutMode;
  /** Missing in files written before guide levels: `exact`. */
  guide?: IsoGuide;
  run?: string;
  front?: string;
  /** Every part is an exact box (no marker, nothing round): its outline must run at ±0.5 or straight up. */
  boxOnly: boolean;
  origin: [number, number];
  anchor: [number, number, number];
  anchorPx: [number, number];
  /** The scene gives it a narrow part on the ground and wider ones above: a trunk and its crown, a post and its sign. */
  foot?: 'narrow';
  rect: { left: number; top: number; width: number; height: number };
}

/** `sprites.json`, written by `iso cut`: placement data for the engine (isometric-world.md). */
export interface IsoSpritesFile {
  /** Layout tile width the sprites were painted at; the engine scales every sprite by `W / B`. */
  B: number;
  sprites: Record<string, { file: string; w: number; h: number; anchor: [number, number] }>;
}

/** Straight lines found in one region of the painting. Slopes are screen dy/dx (y down); vertical lines are counted apart. */
export interface IsoLineStats {
  /** Straight lines found (unbroken runs at least about B/10 px long). */
  lines: number;
  /** Their total length in pixels. */
  length: number;
  /** Share of that length running straight up (within 8°). */
  vertical: number;
  /** Length-weighted median |slope| of the lines that are not vertical (0.5 on the grid); null with none. */
  medianSlope: number | null;
  /** Share of the non-vertical lines' length at |slope| 0.44–0.56; null with none. */
  onGrid: number | null;
}

export interface IsoCutPieceReport {
  name: string;
  cut: IsoCutMode;
  guide: IsoGuide;
  /** Painted pixels kept for the piece over its layout shape (intersection over union). */
  iou: number;
  /** Share of the piece's layout area that is painted. */
  coverage: number;
  /** Kept painting's size over the layout shape's size (largest of width and height ratios). */
  sizeRatio: number;
  /**
   * Where the painting stands against its layout: its bottom centre minus the layout shape's bottom
   * centre, in pixels (positive is right and lower). Null when nothing is painted. A box or axis piece's
   * sprite anchor is moved by it, so the painting stands where it was painted to stand.
   */
  base: [number, number] | null;
  /**
   * The narrow foot it stands on, such as a trunk or a post: how far its middle is painted from the marked one, and its
   * width, in pixels. An axis piece's sprite anchor is put there. Null when it stands on its whole base or on legs, for
   * box pieces (buildings) and for what hangs.
   */
  foot: { off: [number, number]; width: number } | null;
  outline: IsoLineStats;
  /**
   * The painting's long straight edges along the two ground directions, whatever the guide: `x` runs down-right
   * on screen (slope +0.5 on the grid), `z` up-right (−0.5). Eaves, floor bands, platform and wall edges; a
   * building turned toward the camera or drawn flatter than the grid shows here even when its base is right.
   */
  grid: { x: IsoLineStats; z: IsoLineStats };
  /** Lines inside the piece, by the facing of the layout face under them; marker shapes are left out. */
  faces: Partial<Record<IsoFacing, IsoLineStats>>;
  sprite: { file: string; w: number; h: number; anchor: [number, number] } | null;
  issues: string[];
}

/** `detail` of an `iso-cut` result. */
export interface IsoCutDetail {
  B: number;
  canvas: [number, number];
  /** The painting was not at the layout's size and was scaled to it. */
  scaledFrom: [number, number] | null;
  pieces: IsoCutPieceReport[];
  /** Every piece's issues, one plain sentence each. */
  issues: string[];
  ok: boolean;
  /** Absolute path of an image of the layout's edges over the painting, in the daemon's data root (null in dry runs). */
  check: string | null;
}

/** `detail` of an `iso-layout` result. */
export interface IsoLayoutDetail {
  /** The layout's handle: pass it to `pixo media generate --image` and to `iso cut --layout`. Null in dry runs. */
  ref: string | null;
  /** Absolute path of the layout image, for an agent that opens images itself (null in dry runs). */
  image: string | null;
  B: number;
  canvas: [number, number];
  pieces: Array<Pick<IsoLayoutPiece, 'name' | 'id' | 'cut' | 'guide' | 'rect' | 'anchorPx'>>;
}
