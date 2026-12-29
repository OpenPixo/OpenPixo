import sharp from 'sharp';
import { imagePath } from './images.js';

/**
 * Deterministic geometry for sprite frames and sheet pieces: what is drawn where,
 * and how to put every frame of an animation on one canvas with one scale and the
 * feet on one line. No model calls. A model that cannot see images judges frames
 * from `measureFrame` and `summarizeFrames`, so their numbers and sentences are the
 * contract; the cut in `pixo media generate --sheet` and `pixo asset frames` share it.
 */

/** Straight (not premultiplied) RGBA pixels. */
export interface Rgba { data: Buffer; width: number; height: number }

export interface FrameRect { left: number; top: number; width: number; height: number }

export interface FrameMeasure {
  width: number;
  height: number;
  /** Nothing visible: fewer opaque pixels than a speck. */
  empty: boolean;
  /** The drawn subject's box, or null when empty. */
  bounds: FrameRect | null;
  /** Rows of transparent space under the subject (0 = feet on the bottom edge). */
  bottomGap: number | null;
  /** Horizontal centre of the subject's lowest rows. A weapon or one toe on the ground moves it, so frames are lined up with `steadyX`. */
  feetX: number | null;
  /** The subject touches any edge of the frame, the bottom included. */
  touchesEdge: boolean;
  /** Solid pixels of the subject; a see-through glow or trail is left out. */
  area: number;
  /** The subject's shape inside its bounds, for comparing where the body is in two poses. Null when empty. */
  silhouette: Silhouette | null;
}

/** A small black and white copy of a drawing: 1 where it is solid. One cell is `step` source pixels. */
interface Silhouette { width: number; height: number; step: number; solid: Uint8Array }

/** Alpha above this counts as drawn; below it is keyed-out fringe. */
const ALPHA_DRAWN = 8;
/** Alpha above this is the body itself, for comparing how large two drawings are. */
const ALPHA_SOLID = 128;
/** The bottom share of the subject that counts as its feet. */
const FEET_SHARE = 0.15;
/** Rows of a silhouette. Two hundred find the body to about a pixel at the size games show it. */
const SILHOUETTE_ROWS = 200;
/** The feet stay where they are while the bodies cover each other at least this well against the best place. */
const PLANTED_SHARE = 0.98;
/** Against the drawing of its cell, a piece smaller than this is a crumb of the keying. */
const CRUMB_SHARE = 0.01;

export async function readRgba(input: Buffer | string): Promise<Rgba> {
  const { data, info } = await sharp(imagePath(input), { limitInputPixels: 64 * 1024 * 1024 }).toColourspace('srgb').ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export function encodePng(image: Rgba): Promise<Buffer> {
  return sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } }).png().toBuffer();
}

export function blankRgba(width: number, height: number): Rgba {
  return { data: Buffer.alloc(width * height * 4), width, height };
}

export function cropRgba(image: Rgba, rect: FrameRect): Rgba {
  const out = blankRgba(rect.width, rect.height);
  for (let y = 0; y < rect.height; y++) {
    const from = ((rect.top + y) * image.width + rect.left) * 4;
    image.data.copy(out.data, y * rect.width * 4, from, from + rect.width * 4);
  }
  return out;
}

/** Copies `source` onto `target` at (left, top), clipping whatever falls outside. */
export function blitRgba(target: Rgba, source: Rgba, left: number, top: number): void {
  for (let y = 0; y < source.height; y++) {
    const ty = top + y;
    if (ty < 0 || ty >= target.height) continue;
    const x0 = Math.max(0, -left), x1 = Math.min(source.width, target.width - left);
    if (x1 <= x0) continue;
    const from = (y * source.width + x0) * 4;
    source.data.copy(target.data, (ty * target.width + left + x0) * 4, from, (y * source.width + x1) * 4);
  }
}

export async function resizeRgba(image: Rgba, width: number, height: number, pixelArt: boolean): Promise<Rgba> {
  if (width === image.width && height === image.height) return image;
  const data = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
    .resize(width, height, { fit: 'fill', kernel: pixelArt ? 'nearest' : 'lanczos3' }).raw().toBuffer();
  return { data, width, height };
}

export function measureFrame(image: Rgba): FrameMeasure {
  const { data, width, height } = image;
  let left = width, top = height, right = -1, bottom = -1, drawn = 0, area = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const alpha = data[(y * width + x) * 4 + 3]!;
    if (alpha > ALPHA_DRAWN) {
      drawn++;
      if (alpha > ALPHA_SOLID) area++;
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
    }
  }
  if (right < 0 || drawn < Math.max(4, width * height * 0.0005)) {
    return { width, height, empty: true, bounds: null, bottomGap: null, feetX: null, touchesEdge: false, area: 0, silhouette: null };
  }
  const bounds = { left, top, width: right - left + 1, height: bottom - top + 1 };
  const feetTop = bottom - Math.max(0, Math.ceil(bounds.height * FEET_SHARE) - 1);
  let sum = 0, count = 0;
  for (let y = feetTop; y <= bottom; y++) for (let x = left; x <= right; x++) {
    if (data[(y * width + x) * 4 + 3]! > ALPHA_DRAWN) { sum += x + 0.5; count++; }
  }
  return {
    width, height, empty: false, bounds, bottomGap: height - 1 - bottom,
    feetX: Math.round((count ? sum / count : left + bounds.width / 2) * 10) / 10,
    touchesEdge: left === 0 || top === 0 || right === width - 1 || bottom === height - 1,
    area,
    silhouette: silhouetteOf(image, bounds),
  };
}

function silhouetteOf(image: Rgba, bounds: FrameRect): Silhouette {
  const step = Math.max(1, bounds.height / SILHOUETTE_ROWS);
  const width = Math.ceil(bounds.width / step), height = Math.ceil(bounds.height / step), solid = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const px = Math.min(bounds.width - 1, Math.floor((x + 0.5) * step)), py = Math.min(bounds.height - 1, Math.floor((y + 0.5) * step));
    if (image.data[((bounds.top + py) * image.width + bounds.left + px) * 4 + 3]! > ALPHA_SOLID) solid[y * width + x] = 1;
  }
  return { width, height, step, solid };
}

/**
 * For each frame the column, in its own pixels, that belongs on the canvas's centre line for the
 * body to hold still. The feet alone do not say it: in a run one toe touches the ground, now in front
 * and now behind, and a sword that hits the floor counts as a foot. So every pose, standing on one
 * line, is moved sideways to where it covers the poses before it best. The feet stay planted while
 * that costs next to nothing, and the set as a whole stands on its feet. `scales` is what each
 * frame's drawing is multiplied by. Null for an empty frame.
 */
export function steadyX(measures: FrameMeasure[], scales: number[] = measures.map(() => 1)): (number | null)[] {
  const tallest = Math.max(1, ...measures.map((measure, index) => (measure.bounds ? measure.bounds.height * scales[index]! : 0)));
  const unit = Math.max(1, tallest / SILHOUETTE_ROWS), rows = Math.ceil(tallest / unit) + 1;
  const poses = measures.map((measure, index) => {
    const { bounds, silhouette } = measure;
    if (!bounds || !silhouette) return null;
    // Solid cells per row, as columns away from the feet and rows above the ground.
    const k = scales[index]! / unit, cells: number[] = [], feet = measure.feetX! - bounds.left;
    const width = Math.ceil(bounds.width * k), height = Math.ceil(bounds.height * k);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sx = Math.min(silhouette.width - 1, Math.floor((x + 0.5) / k / silhouette.step));
      const sy = Math.min(silhouette.height - 1, Math.floor((y + 0.5) / k / silhouette.step));
      if (silhouette.solid[(silhouette.height - 1 - sy) * silhouette.width + sx]) cells.push(Math.round(x + 0.5 - feet * k), y);
    }
    return cells;
  });
  const reach = Math.max(1, ...poses.map((cells) => (cells ? cells.reduce((far, value, at) => (at % 2 ? far : Math.max(far, Math.abs(value))), 0) : 0)));
  const range = 2 * reach, half = reach + range * 2 + 1, across = half * 2 + 1;
  const seen = new Float32Array(across * (rows + 1));
  const add = (cells: number[], shift: number) => {
    for (let at = 0; at < cells.length; at += 2) {
      const column = cells[at]! + shift + half;
      if (column >= 0 && column < across) seen[cells[at + 1]! * across + column]! += 1;
    }
  };
  let started = false;
  const shifts = poses.map((cells) => {
    if (!cells) return null;
    let shift = 0;
    if (started) {
      const cover = new Float64Array(range * 2 + 1);
      let best = 0;
      for (let move = -range; move <= range; move++) {
        let sum = 0;
        for (let at = 0; at < cells.length; at += 2) sum += seen[cells[at + 1]! * across + cells[at]! + move + half]!;
        cover[move + range] = sum;
        if (sum > best) best = sum;
      }
      const good = (move: number) => cover[move + range]! >= best * PLANTED_SHARE;
      while (shift <= range && !good(shift) && !good(-shift)) shift++;
      if (!good(shift)) shift = -shift;
    }
    started = true;
    add(cells, shift);
    return shift;
  });
  const middle = median(shifts.some((shift) => shift !== null) ? shifts.filter((shift) => shift !== null) : [0]);
  return measures.map((measure, index) => {
    const shift = shifts[index];
    return shift === null || shift === undefined ? null : measure.feetX! - ((shift - middle) * unit) / scales[index]!;
  });
}

/** The finished frames of the same character that a new set has to be the same size as. */
export interface FrameMatch {
  /** Solid pixels of each frame, in order; 0 for an empty one. */
  areas: number[];
  canvas: { width: number; height: number };
}

export function frameMatch(measures: FrameMeasure[]): FrameMatch {
  if (!measures.some((measure) => measure.area > 0)) throw new Error('the frames to match are empty');
  return { areas: measures.map((measure) => measure.area), canvas: { width: Math.max(...measures.map((measure) => measure.width)), height: Math.max(...measures.map((measure) => measure.height)) } };
}

/**
 * How much larger the matched frames' character is than the one in `measures`. An image model
 * draws the same person at another size in every render, and the height of a pose says little about
 * it: a stride is lower than a stand and a raised axe is taller. The painted surface stays close to
 * the same, so its square root is compared, pose by pose when both sets have the same number of
 * frames (the same directions), and the middle of those is the answer.
 */
export function matchScale(measures: FrameMeasure[], match: FrameMatch): number {
  const size = (area: number) => Math.sqrt(area);
  if (measures.length === match.areas.length) {
    const pairs = measures.flatMap((measure, index) => (measure.area > 0 && match.areas[index]! > 0 ? [size(match.areas[index]!) / size(measure.area)] : []));
    if (pairs.length) return median(pairs);
  }
  const own = measures.filter((measure) => measure.area > 0).map((measure) => size(measure.area));
  return own.length ? median(match.areas.filter((area) => area > 0).map(size)) / median(own) : 1;
}

/**
 * One piece of a sheet fitted on its own: its drawing cropped and fitted, centred,
 * into the final size, the way a single generated image is. Without a size the cell
 * is kept as cut. An opaque piece is filled to the size instead.
 */
export async function fitPiece(cell: Rgba, size: { width: number; height: number } | null, transparent: boolean, pixelArt: boolean): Promise<Rgba> {
  if (!size) return cell;
  const kernel = pixelArt ? 'nearest' : 'lanczos3';
  if (!transparent) {
    const data = await sharp(cell.data, { raw: { width: cell.width, height: cell.height, channels: 4 } })
      .resize(size.width, size.height, { fit: 'cover', position: 'centre', kernel }).raw().toBuffer();
    return { data, width: size.width, height: size.height };
  }
  const bounds = measureFrame(cell).bounds;
  if (!bounds) return blankRgba(size.width, size.height);
  const data = await sharp(cropRgba(cell, bounds).data, { raw: { width: bounds.width, height: bounds.height, channels: 4 } })
    .resize(size.width, size.height, { fit: 'contain', position: 'centre', background: { r: 0, g: 0, b: 0, alpha: 0 }, kernel }).raw().toBuffer();
  return { data, width: size.width, height: size.height };
}

export interface AlignFramesOptions {
  /** Final canvas for every frame. Absent: the smallest canvas that holds them all at their own scale. */
  canvas?: { width: number; height: number } | undefined;
  /** Transparent pixels kept around the drawing on each side; the feet sit this far above the bottom. */
  padding?: number | undefined;
  /** Scale each frame's drawing to the frames' median height first, for a sheet whose character grows and shrinks. */
  matchHeight?: boolean | undefined;
  /**
   * Draw the character as large as in these frames instead of filling the canvas. The canvas then
   * defaults to theirs and grows, never the character shrinks, when a pose does not fit in it.
   */
  match?: FrameMatch | undefined;
  pixelArt?: boolean | undefined;
}

export interface AlignedFrames {
  frames: Rgba[];
  canvas: { width: number; height: number };
  /** The one scale applied to every frame to fit the canvas (1 when no canvas was given) or to match other frames. */
  scale: number;
  /** The canvas is larger than asked, because a matched pose did not fit in it. */
  grown: boolean;
  measures: FrameMeasure[];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/**
 * Puts every frame on the same canvas with one scale, standing on one line at the
 * bottom centre: each drawing's lowest row is `padding` above the bottom, and the body
 * holds still on the canvas's centre line (`steadyX`). The same scale for all
 * keeps a crouch shorter than a stand; `matchHeight` evens out a model's drift first.
 */
export async function alignFrames(frames: Rgba[], options: AlignFramesOptions = {}): Promise<AlignedFrames> {
  const padding = options.padding ?? 0;
  const pixelArt = options.pixelArt === true;
  const measures = frames.map(measureFrame);
  const drawn = measures.filter((measure) => !measure.empty);
  const heightTarget = options.matchHeight && drawn.length ? median(drawn.map((measure) => measure.bounds!.height)) : null;
  const matched = options.match ? matchScale(measures, options.match) : 1;
  const own = measures.map((measure) => matched * (heightTarget && measure.bounds ? heightTarget / measure.bounds.height : 1));
  const centre = steadyX(measures, own);
  let halfWidth = 0, subjectHeight = 0;
  measures.forEach((measure, index) => {
    if (!measure.bounds) return;
    const k = own[index]!;
    halfWidth = Math.max(halfWidth, k * (centre[index]! - measure.bounds.left), k * (measure.bounds.left + measure.bounds.width - centre[index]!));
    subjectHeight = Math.max(subjectHeight, k * measure.bounds.height);
  });
  const asked = options.canvas ?? options.match?.canvas;
  // A drawing that ends on the canvas edge looks cut off to every later check, so a whole one stays a pixel clear of it.
  const clear = asked && !pixelArt ? Math.max(1, padding) : padding;
  const needed = {
    width: Math.max(1, Math.ceil(2 * halfWidth) + 2 * clear),
    height: Math.max(1, Math.ceil(subjectHeight) + padding + clear),
  };
  const canvas = options.match && asked
    // The same number of pixels added on both sides keeps the feet on the centre line.
    ? { width: Math.max(asked.width, needed.width + ((needed.width - asked.width) & 1)), height: Math.max(asked.height, needed.height) }
    : asked ?? needed;
  const scale = options.canvas && !options.match && drawn.length
    ? Math.min((canvas.width - 2 * clear) / Math.max(1, 2 * halfWidth), (canvas.height - padding - clear) / Math.max(1, subjectHeight))
    : 1;
  if (!(scale > 0)) throw new Error('padding leaves no room for the frames on this canvas');
  const out: Rgba[] = [];
  for (let index = 0; index < frames.length; index++) {
    const measure = measures[index]!;
    const target = blankRgba(canvas.width, canvas.height);
    if (measure.bounds) {
      const k = own[index]! * scale;
      const piece = await resizeRgba(cropRgba(frames[index]!, measure.bounds),
        Math.max(1, Math.round(measure.bounds.width * k)), Math.max(1, Math.round(measure.bounds.height * k)), pixelArt);
      blitRgba(target, piece, Math.round(canvas.width / 2 - (centre[index]! - measure.bounds.left) * k), canvas.height - padding - piece.height);
    }
    out.push(target);
  }
  return { frames: out, canvas, scale: Math.round(scale * matched * 10000) / 10000, measures,
    grown: Boolean(options.match && asked && (canvas.width > asked.width || canvas.height > asked.height)) };
}

export interface FramesSummary {
  frames: number;
  /** Every frame has the same pixel size. */
  sameCanvas: boolean;
  /** 1-based frame numbers. */
  emptyFrames: number[];
  /** Frames whose drawing touches the top or a side; the bottom is where the feet stand. */
  edgeFrames: number[];
  /** How far the feet move up and down between frames, in pixels. */
  baselineSpreadPx: number;
  /** How far the body moves sideways between frames, in pixels (`steadyX`). */
  feetXSpreadPx: number;
  /** Tallest drawing against the shortest, as a percentage of the median height. */
  heightDriftPercent: number;
  widthDriftPercent: number;
  /** With frames to match: how much larger (or, below zero, smaller) this character is drawn than in them. */
  sizeAgainstMatchPercent?: number;
  /** Plain sentences, one per problem found; empty when the frames hold steady. */
  issues: string[];
  ok: boolean;
}

function spread(values: { frame: number; value: number }[]): { size: number; low: number; high: number } {
  let low = values[0]!, high = values[0]!;
  for (const entry of values) { if (entry.value < low.value) low = entry; if (entry.value > high.value) high = entry; }
  return { size: Math.round((high.value - low.value) * 10) / 10, low: low.frame, high: high.frame };
}

/** Two poses of one drawing differ by a few percent in surface; from here on the eye sees a jump. */
const MATCH_TOLERANCE_PERCENT = 6;

/**
 * Whether a set of frames will play as one steady animation, in numbers and in sentences. `faulty: false`
 * leaves the empty and cut-off frames out of the sentences, for a caller that names those itself.
 */
export function summarizeFrames(measures: FrameMeasure[], match?: FrameMatch, { faulty = true }: { faulty?: boolean } = {}): FramesSummary {
  const issues: string[] = [];
  const sizes = [...new Set(measures.map((measure) => `${measure.width}x${measure.height}`))];
  const sameCanvas = sizes.length === 1;
  if (!sameCanvas) issues.push(`The frames are different sizes (${sizes.join(', ')}); align them so they share one canvas.`);
  const emptyFrames = measures.flatMap((measure, index) => (measure.empty ? [index + 1] : []));
  if (faulty) for (const frame of emptyFrames) issues.push(`Frame ${frame} is empty.`);
  // Feet on the bottom edge are where an aligned sprite stands; the other three edges cut it off.
  const edgeFrames = measures.flatMap((measure, index) => (measure.bounds && (measure.bounds.left === 0 || measure.bounds.top === 0
    || measure.bounds.left + measure.bounds.width === measure.width) ? [index + 1] : []));
  if (faulty) for (const frame of edgeFrames) issues.push(`Frame ${frame} touches its top or side edge, so part of the drawing may be cut off.`);
  const drawn = measures.map((measure, index) => ({ measure, frame: index + 1 })).filter((entry) => entry.measure.bounds);
  const canvasHeight = Math.max(...measures.map((measure) => measure.height));
  const canvasWidth = Math.max(...measures.map((measure) => measure.width));
  let baselineSpreadPx = 0, feetXSpreadPx = 0, heightDriftPercent = 0, widthDriftPercent = 0;
  if (drawn.length >= 2) {
    // Measured against each frame's own canvas, so differently sized frames still compare by where the feet stand.
    const baseline = spread(drawn.map(({ measure, frame }) => ({ frame, value: measure.bottomGap! })));
    const centre = steadyX(measures);
    const feet = spread(drawn.map(({ measure, frame }) => ({ frame, value: centre[frame - 1]! - measure.width / 2 })));
    const heights = spread(drawn.map(({ measure, frame }) => ({ frame, value: measure.bounds!.height })));
    const widths = spread(drawn.map(({ measure, frame }) => ({ frame, value: measure.bounds!.width })));
    const mid = median(drawn.map(({ measure }) => measure.bounds!.height));
    const midWidth = median(drawn.map(({ measure }) => measure.bounds!.width));
    baselineSpreadPx = baseline.size;
    feetXSpreadPx = feet.size;
    heightDriftPercent = Math.round((heights.size / mid) * 1000) / 10;
    widthDriftPercent = Math.round((widths.size / midWidth) * 1000) / 10;
    if (baseline.size > Math.max(2, canvasHeight * 0.03)) {
      issues.push(`The feet move up and down by ${baseline.size} px (frame ${baseline.low} lowest, frame ${baseline.high} highest); align the frames to put them on one line.`);
    }
    if (feet.size > Math.max(2, canvasWidth * 0.05)) {
      issues.push(`The character slides sideways by ${feet.size} px (frames ${feet.low} and ${feet.high}); align the frames to centre them.`);
    }
    if (heightDriftPercent > 15) {
      issues.push(`The drawing's height changes by ${heightDriftPercent}% (frame ${heights.low} shortest, frame ${heights.high} tallest). Fine for a crouch, squash or jump; otherwise the model drifted: remake the sheet, or align with match-height.`);
    }
  }
  const sizeAgainstMatchPercent = match && drawn.length ? Math.round((1 / matchScale(measures, match) - 1) * 1000) / 10 : null;
  if (sizeAgainstMatchPercent !== null && Math.abs(sizeAgainstMatchPercent) > MATCH_TOLERANCE_PERCENT) {
    issues.push(`The character is drawn ${Math.abs(sizeAgainstMatchPercent)}% ${sizeAgainstMatchPercent > 0 ? 'larger' : 'smaller'} than in the frames to match, so it changes size when the game switches between them; align these frames with --match.`);
  }
  return { ...(sizeAgainstMatchPercent === null ? {} : { sizeAgainstMatchPercent }), frames: measures.length, sameCanvas, emptyFrames, edgeFrames, baselineSpreadPx, feetXSpreadPx, heightDriftPercent, widthDriftPercent, issues, ok: issues.length === 0 };
}

/** Even cell boundaries for a grid over a render of any size. */
export function sheetCells(width: number, height: number, columns: number, rows: number): FrameRect[] {
  const cells: FrameRect[] = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const left = Math.round((column * width) / columns), top = Math.round((row * height) / rows);
    cells.push({ left, top, width: Math.round(((column + 1) * width) / columns) - left, height: Math.round(((row + 1) * height) / rows) - top });
  }
  return cells;
}

/**
 * The drawing of each cell, whole. A pose often pokes over the line of its cell: cut there, a sword
 * loses its tip, and the tip stays in the next cell as a speck that counts as that pose's feet. So a
 * piece that reaches over the line and is not the cell's own drawing goes back to the drawing it is
 * part of, and the frame grows to hold it. `cut` says which drawings still lost something: they run
 * into the drawing next to them or off the sheet. Needs a transparent sheet.
 */
export function cutDrawings(sheet: Rgba, cells: FrameRect[]): { frames: Rgba[]; cut: boolean[] } {
  const { data, width, height } = sheet;
  const cellOf = new Int16Array(width * height).fill(-1), pieceOf = new Int32Array(width * height);
  cells.forEach((cell, index) => { for (let y = cell.top; y < cell.top + cell.height; y++) cellOf.fill(index, y * width + cell.left, y * width + cell.left + cell.width); });
  const pieces: { cell: number; size: number; owner: number }[] = [{ cell: -1, size: 0, owner: -1 }], stack: number[] = [];
  const near = (at: number, visit: (other: number) => void) => {
    const x = at % width, y = (at - x) / width;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((dx || dy) && x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) visit(at + dy * width + dx);
    }
  };
  for (let start = 0; start < pieceOf.length; start++) {
    const cell = cellOf[start]!;
    if (cell < 0 || pieceOf[start] || data[start * 4 + 3]! <= ALPHA_DRAWN) continue;
    const id = pieces.length, piece = { cell, size: 0, owner: cell };
    pieces.push(piece);
    pieceOf[start] = id;
    stack.push(start);
    while (stack.length) {
      piece.size++;
      near(stack.pop()!, (other) => {
        if (cellOf[other] !== cell || pieceOf[other] || data[other * 4 + 3]! <= ALPHA_DRAWN) return;
        pieceOf[other] = id;
        stack.push(other);
      });
    }
  }
  const main = cells.map((_cell, index) => pieces.reduce((best, piece, id) => (piece.cell === index && piece.size > (pieces[best]?.size ?? 0) ? id : best), 0));
  const cut = cells.map(() => false);
  /** Every place where drawings on two sides of a cell line touch. */
  const across = (visit: (piece: number, other: number) => void) => {
    for (const cell of cells) for (let y = cell.top; y < cell.top + cell.height; y++) {
      const wholeRow = y === cell.top || y === cell.top + cell.height - 1 || cell.width < 2;
      for (let x = cell.left; x < cell.left + cell.width; x += wholeRow ? 1 : cell.width - 1) {
        const at = y * width + x, piece = pieceOf[at]!;
        if (piece) near(at, (other) => { if (pieceOf[other] && cellOf[other] !== cellOf[at]) visit(piece, pieceOf[other]!); });
      }
    }
  };
  across((piece, other) => { if (main[pieces[piece]!.cell] !== piece && main[pieces[other]!.cell] === other) pieces[piece]!.owner = pieces[other]!.cell; });
  // A crumb that lies across the line belongs to neither drawing.
  const crumbs = new Set<number>();
  across((piece, other) => {
    const { cell, owner, size } = pieces[piece]!;
    if (owner === cell && owner !== pieces[other]!.owner && size < pieces[main[cell]!]!.size * CRUMB_SHARE) crumbs.add(piece);
  });
  for (const crumb of crumbs) pieces[crumb]!.owner = -1;
  across((piece, other) => { if (pieces[piece]!.owner >= 0 && pieces[other]!.owner >= 0 && pieces[piece]!.owner !== pieces[other]!.owner) cut[pieces[piece]!.owner] = cut[pieces[other]!.owner] = true; });
  const boxes = cells.map((cell) => ({ left: cell.left, top: cell.top, right: cell.left + cell.width - 1, bottom: cell.top + cell.height - 1 }));
  for (let at = 0; at < pieceOf.length; at++) {
    if (!pieceOf[at]) continue;
    const { owner } = pieces[pieceOf[at]!]!, box = boxes[owner], x = at % width, y = (at - x) / width;
    if (!box) continue;
    if (x < box.left) box.left = x; if (x > box.right) box.right = x; if (y < box.top) box.top = y; if (y > box.bottom) box.bottom = y;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) cut[owner] = true;
  }
  const frames = boxes.map(({ left, top, right, bottom }, index) => {
    const frame = cropRgba(sheet, { left, top, width: right - left + 1, height: bottom - top + 1 });
    for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
      const at = (top + y) * width + left + x, piece = pieceOf[at]!;
      if (piece ? pieces[piece]!.owner !== index : cellOf[at] !== index) frame.data.fill(0, (y * frame.width + x) * 4, (y * frame.width + x) * 4 + 4);
    }
    return frame;
  });
  return { frames, cut };
}
