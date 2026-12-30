import sharp from 'sharp';
import { resolveImageOutputSize, type ImageOutputSize, type MediaDrawnBox } from '@openpixo/contracts';

/**
 * Final shaping of a generated image: exact size and real transparency.
 *
 * Every image provider (Codex image_gen, BYOK APIs, OpenPixo hosted) renders at
 * its own native size and may or may not return alpha. This module is the one
 * place that turns those bytes into what the caller asked for, so size and
 * transparency behave the same whichever provider produced the pixels.
 */
export interface ImageOutputPlan {
  /** Exact final size, or null to keep the provider's size. */
  size: ImageOutputSize | null;
  /** An explicit transparent request: the result must carry alpha. */
  transparent: boolean;
  /** Nearest-neighbour resampling for pixel-art styles. */
  pixelArt: boolean;
  /** The flat color non-native providers were asked to paint behind the subject. */
  keyColor: RgbColor;
  /**
   * The canvas the provider was told it draws on, when it was asked to paint the margins an
   * opaque crop of that canvas cuts as bars in `keyColor` (`letterboxInstruction`), so the crop
   * follows the bars it finds (`requestedBars`). Codex only.
   */
  letterbox?: PixelSize | undefined;
}

export type RgbColor = readonly [number, number, number];

export interface ShapedImage {
  bytes: Buffer;
  /** `.png` when the bytes were re-encoded; undefined when untouched. */
  ext: '.png' | undefined;
  width: number | undefined;
  height: number | undefined;
  /** The provider's own render size, before any resize. */
  sourceWidth: number | undefined;
  sourceHeight: number | undefined;
  transparent: boolean;
  /** How alpha was obtained: provider alpha, a host cutout, or none requested. */
  alpha: 'native' | 'keyed' | 'none';
  /** Painted letterbox bars were found and cut away, instead of a fixed centred crop. */
  letterboxed?: true;
  /** Where the drawing sits in a transparent result, in its own pixels; absent when it is empty. */
  drawn?: MediaDrawnBox;
  warnings: string[];
}

const MAGENTA: RgbColor = [255, 0, 255];
const GREEN: RgbColor = [0, 255, 0];
const PINKISH_SUBJECT = /magenta|fuchsia|pink|purple|violet|lilac|品红|洋红|粉|紫/iu;
/** Color distance (RGB Euclidean) that still counts as background. */
const KEY_TOLERANCE = 64;
/** Beyond the tolerance, this band fades from transparent to opaque. */
const KEY_FEATHER = 48;
const INPUT_PIXEL_LIMIT = 64 * 1024 * 1024;

/** Picks a key color the subject is unlikely to contain. */
export function keyColorForPrompt(prompt: string | undefined): RgbColor {
  return PINKISH_SUBJECT.test(prompt ?? '') ? GREEN : MAGENTA;
}

function hexColor(color: RgbColor): string {
  return `#${color.map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/**
 * Prompt text for a provider without native alpha. Asking for "transparent"
 * alone makes such models paint a fake checkerboard, which cannot be keyed.
 */
export function keyedBackgroundInstruction(color: RgbColor): string {
  return [
    `Background: the host removes it after generation, so paint everything behind the subject as one flat, uniform ${hexColor(color)} color.`,
    'No checkerboard, gradient, texture, floor, cast shadow or scenery behind the subject. Keep the whole subject inside the frame with a small margin.',
  ].join(' ');
}

/** Hint text for the generator about the final pixel size. */
export function finalSizeInstruction(size: ImageOutputSize): string {
  const small = Math.max(size.width, size.height) <= 256;
  return `Final asset size: ${size.width}x${size.height} px (the host resizes it).${small ? ' It is shown small: use bold, readable shapes and few fine details.' : ''}`;
}

export interface PixelSize { width: number; height: number }
export interface CropBox extends PixelSize { left: number; top: number }

/**
 * The part of an opaque render that survives being fitted to a final size of
 * another shape: the largest centred box with the final shape. A provider that
 * draws 9:16 on a 2:3 canvas (1024x1536) keeps the centred 864x1536 and loses
 * 80px at each side. This is the one crop rule: `shapeImageOutput` cuts exactly
 * this box, and `cropSafeAreaInstruction` tells the generator about it in advance.
 */
export function coverCropBox(render: PixelSize, final: PixelSize): CropBox {
  const finalRatio = final.width / final.height;
  if (render.width / render.height > finalRatio) {
    const width = Math.min(render.width, Math.max(1, Math.round(render.height * finalRatio)));
    return { left: Math.floor((render.width - width) / 2), top: 0, width, height: render.height };
  }
  const height = Math.min(render.height, Math.max(1, Math.round(render.width / finalRatio)));
  return { left: 0, top: Math.floor((render.height - height) / 2), width: render.width, height };
}

/** A cut under this share of an edge is rounding, not lost content. */
const NOTABLE_TRIM = 0.01;

/** Which edges an opaque fit cuts, and by how many render pixels each; null when nothing notable is cut. */
export function coverCropTrim(render: PixelSize, final: PixelSize): { edges: 'left and right' | 'top and bottom'; each: number } | null {
  const box = coverCropBox(render, final);
  if (box.left >= Math.max(1, render.width * NOTABLE_TRIM)) return { edges: 'left and right', each: box.left };
  if (box.top >= Math.max(1, render.height * NOTABLE_TRIM)) return { edges: 'top and bottom', each: box.top };
  return null;
}

/**
 * Prompt text for a generator whose canvas is not the final shape, so an opaque
 * image will be cropped afterwards. Without it, game UI drawn to the canvas edge
 * loses its HUD and end buttons to the crop. Undefined when nothing notable is cut.
 */
export function cropSafeAreaInstruction(render: PixelSize, final: PixelSize, canvasName = 'the generator'): string | undefined {
  const trim = coverCropTrim(render, final);
  if (!trim) return undefined;
  const box = coverCropBox(render, final);
  return [
    `Framing: ${canvasName} draws this on a ${render.width}x${render.height} canvas, and the host crops it to the final shape, cutting ${trim.each}px off the ${trim.edges} edges.`,
    `Keep all text, HUD, buttons, panels and the main subject inside the centred ${box.width}x${box.height} area; only background may run into the cut edges.`,
  ].join(' ');
}

/**
 * Prompt text that asks the generator to paint the margins an opaque crop will cut as flat bars
 * in the key colour, like a letterboxed film. Asked only to keep the HUD inside the centred area,
 * Codex still drew landscape top bars at the canvas edge and lost them to the cut (2026-12-11);
 * bars are a framing it knows, and the host can find them (`findPaintedBars`). Undefined when
 * nothing notable is cut.
 */
export function letterboxInstruction(render: PixelSize, final: PixelSize, color: RgbColor, canvasName = 'the generator'): string | undefined {
  const trim = coverCropTrim(render, final);
  if (!trim) return undefined;
  const box = coverCropBox(render, final);
  const bars = trim.edges === 'top and bottom' ? 'letterbox bars across the top and bottom' : 'pillarbox bars down the left and right sides';
  return [
    `Framing: ${canvasName} draws this on a ${render.width}x${render.height} canvas, and the final image is ${final.width}x${final.height}.`,
    `Compose the whole picture inside the centred ${box.width}x${box.height} area, and paint the ${trim.each}px on each of the ${trim.edges} edges as solid flat ${hexColor(color)} ${bars}, with nothing else in them; the host cuts the bars off.`,
    'All text, HUD, buttons, panels and the main subject stay inside the centred area.',
  ].join(' ');
}

/**
 * The bars a provider was asked to paint (`letterboxInstruction(canvas, final)`), measured on the
 * render it returned, or null when none were asked for. A provider does not always draw on the
 * canvas it was told about: with a 16:9 reference image attached, image_gen drew 1672x941 instead
 * of 1536x1024 and still painted the bars inside it (2026-12-16). The render then already had the
 * final shape, so a search keyed to the render's own crop never looked for them. Whenever bars
 * were asked for they are searched for on the edges named, scaled from the canvas to the render.
 */
export function requestedBars(canvas: PixelSize, final: PixelSize, render: PixelSize): { edges: 'left and right' | 'top and bottom'; each: number } | null {
  const trim = coverCropTrim(canvas, final);
  if (!trim) return null;
  const scale = trim.edges === 'top and bottom' ? render.height / canvas.height : render.width / canvas.width;
  return { edges: trim.edges, each: trim.each * scale };
}

/** A line along a cut edge counts as painted bar when this share of its pixels is the bar colour. */
const BAR_LINE_MATCH = 0.97;
/** Bars are believed only when, together, they are at least this share of the cut asked for. */
const BAR_MIN_SHARE = 0.5;
/** Lines just inside a bar that may still carry its blended edge. */
const BAR_EDGE_BLEED = 2;

/**
 * The picture between painted bars on the two edges a crop cuts, or null when the render has no
 * such bars (the generator ignored the request). Bars are counted in from each edge while whole
 * lines are the bar colour, so thicker or thinner bars than asked are followed.
 */
export function findPaintedBars(
  data: Buffer, width: number, height: number, color: RgbColor,
  edges: 'left and right' | 'top and bottom', expectedEach: number,
): CropBox | null {
  const rows = edges === 'top and bottom';
  const lines = rows ? height : width;
  const span = rows ? width : height;
  const isBar = (line: number) => {
    let matching = 0;
    for (let k = 0; k < span; k++) {
      const offset = rows ? (line * width + k) * 4 : (k * width + line) * 4;
      if (distance(data, offset, color) <= KEY_TOLERANCE) matching++;
    }
    return matching >= span * BAR_LINE_MATCH;
  };
  let start = 0;
  while (start < lines / 2 && isBar(start)) start++;
  let end = lines;
  while (end > lines / 2 && isBar(end - 1)) end--;
  if (start + (lines - end) < expectedEach * 2 * BAR_MIN_SHARE) return null;
  if (start > 0) start += BAR_EDGE_BLEED;
  if (end < lines) end -= BAR_EDGE_BLEED;
  if (end - start < lines / 2) return null;
  return rows ? { left: 0, top: start, width, height: end - start } : { left: start, top: 0, width: end - start, height };
}

export function planImageOutput(input: {
  width?: unknown; height?: unknown; aspect?: unknown;
  background?: unknown; pixelArt?: boolean | undefined; prompt?: string | undefined;
}): ImageOutputPlan {
  return {
    size: resolveImageOutputSize(input),
    transparent: input.background === 'transparent',
    pixelArt: input.pixelArt === true,
    keyColor: keyColorForPrompt(input.prompt),
  };
}

export function planNeedsShaping(plan: ImageOutputPlan): boolean {
  return plan.size !== null || plan.transparent;
}

function distance(data: Buffer, offset: number, color: RgbColor): number {
  const dr = data[offset]! - color[0];
  const dg = data[offset + 1]! - color[1];
  const db = data[offset + 2]! - color[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function borderOffsets(width: number, height: number): number[] {
  const offsets: number[] = [];
  for (let x = 0; x < width; x++) {
    offsets.push(x * 4, ((height - 1) * width + x) * 4);
  }
  for (let y = 1; y < height - 1; y++) {
    offsets.push(y * width * 4, (y * width + width - 1) * 4);
  }
  return offsets;
}

/** Provider alpha counts as native when most of the border is see-through. */
function hasNativeAlpha(data: Buffer, width: number, height: number): boolean {
  const border = borderOffsets(width, height);
  const clear = border.filter((offset) => data[offset + 3]! < 16).length;
  return clear >= border.length * 0.5;
}

/** The border's dominant color, quantized so JPEG noise does not split it. */
function dominantBorderColor(data: Buffer, border: number[]): RgbColor {
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  for (const offset of border) {
    const key = ((data[offset]! >> 4) << 8) | ((data[offset + 1]! >> 4) << 4) | (data[offset + 2]! >> 4);
    const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
    bucket.count++; bucket.r += data[offset]!; bucket.g += data[offset + 1]!; bucket.b += data[offset + 2]!;
    buckets.set(key, bucket);
  }
  let best = { count: 0, r: 0, g: 0, b: 0 };
  for (const bucket of buckets.values()) if (bucket.count > best.count) best = bucket;
  return [Math.round(best.r / best.count), Math.round(best.g / best.count), Math.round(best.b / best.count)];
}

/**
 * Keys out the background connected to the image border.
 *
 * A flood fill from the edges, not a global color replace: a subject pixel that
 * happens to match the background survives unless it touches the outside. The
 * pixels just beyond the tolerance fade out, which keeps edges soft.
 */
export function keyOutBorderBackground(data: Buffer, width: number, height: number, hint: RgbColor): { uniform: boolean } {
  const border = borderOffsets(width, height);
  const dominant = dominantBorderColor(data, border);
  // Trust the color we asked for when the border agrees with it; otherwise
  // the provider chose its own flat backdrop, which is just as removable.
  const background = distance(Buffer.from([...dominant, 255]), 0, hint) <= KEY_TOLERANCE ? hint : dominant;
  const matching = border.filter((offset) => distance(data, offset, background) <= KEY_TOLERANCE).length;
  const pixels = width * height;
  const visited = new Uint8Array(pixels);
  const queue = new Int32Array(pixels);
  let head = 0;
  let tail = 0;
  for (const offset of border) {
    const index = offset / 4;
    if (!visited[index] && distance(data, offset, background) <= KEY_TOLERANCE + KEY_FEATHER) {
      visited[index] = 1;
      queue[tail++] = index;
    }
  }
  while (head < tail) {
    const index = queue[head++]!;
    const offset = index * 4;
    const d = distance(data, offset, background);
    if (d <= KEY_TOLERANCE) {
      data[offset + 3] = 0;
    } else {
      // Feather band: partial alpha, and the fill does not continue through it.
      data[offset + 3] = Math.min(data[offset + 3]!, Math.round(((d - KEY_TOLERANCE) / KEY_FEATHER) * 255));
      continue;
    }
    const x = index % width;
    const y = (index - x) / width;
    const neighbours = [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1];
    for (const next of neighbours) {
      if (next < 0 || visited[next]) continue;
      visited[next] = 1;
      if (distance(data, next * 4, background) <= KEY_TOLERANCE + KEY_FEATHER) queue[tail++] = next;
    }
  }
  return { uniform: matching >= border.length * 0.6 };
}

function alphaBounds(data: Buffer, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3]! > 8) {
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function drawnBox(png: Buffer): Promise<MediaDrawnBox | null> {
  const { data, info } = await sharp(png, { limitInputPixels: INPUT_PIXEL_LIMIT }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return alphaBounds(data, info.width, info.height);
}

/**
 * Applies a plan to provider bytes. Bytes pass through untouched when the
 * plan asks for nothing; otherwise the result is always a PNG.
 */
export async function shapeImageOutput(bytes: Buffer, plan: ImageOutputPlan): Promise<ShapedImage> {
  const warnings = [...(plan.size?.warnings ?? [])];
  if (!planNeedsShaping(plan)) {
    const meta = await sharp(bytes, { limitInputPixels: INPUT_PIXEL_LIMIT }).metadata().catch(() => null);
    return { bytes, ext: undefined, width: meta?.width, height: meta?.height, sourceWidth: meta?.width, sourceHeight: meta?.height, transparent: false, alpha: 'none', warnings };
  }
  const hadAlpha = (await sharp(bytes, { limitInputPixels: INPUT_PIXEL_LIMIT }).metadata()).hasAlpha === true;
  const decoded = await sharp(bytes, { limitInputPixels: INPUT_PIXEL_LIMIT }).toColourspace('srgb').ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = decoded.info;
  const data = decoded.data;
  let alpha: ShapedImage['alpha'] = 'none';
  if (plan.transparent) {
    if (hasNativeAlpha(data, width, height)) {
      alpha = 'native';
    } else {
      alpha = 'keyed';
      const { uniform } = keyOutBorderBackground(data, width, height, plan.keyColor);
      if (!uniform) warnings.push('the generated background was not one flat color; parts of it may remain opaque');
    }
  }
  let pipeline = sharp(data, { raw: { width, height, channels: 4 } });
  if (plan.transparent && plan.size) {
    // Fit the subject itself into the requested size, not the empty margin around it.
    const bounds = alphaBounds(data, width, height);
    if (bounds && (bounds.width < width || bounds.height < height)) {
      pipeline = sharp(await pipeline.extract(bounds).png().toBuffer());
    }
  }
  let letterboxed = false;
  if (plan.size && !plan.transparent) {
    // An opaque render loses exactly the margins the generator was told about, or, when it
    // painted them as bars, exactly the bars, and then only what the picture between them has
    // beyond the final shape.
    const render = { width, height };
    let box = coverCropBox(render, plan.size);
    const bars = plan.letterbox ? requestedBars(plan.letterbox, plan.size, render) : null;
    const content = bars ? findPaintedBars(data, width, height, plan.keyColor, bars.edges, bars.each) : null;
    if (content) {
      const inner = coverCropBox(content, plan.size);
      box = { left: content.left + inner.left, top: content.top + inner.top, width: inner.width, height: inner.height };
      letterboxed = true;
    }
    pipeline = pipeline.extract(box);
  }
  if (plan.size) {
    pipeline = pipeline.resize(plan.size.width, plan.size.height, {
      fit: plan.transparent ? 'contain' : 'cover',
      position: 'centre',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
      kernel: plan.pixelArt ? 'nearest' : 'lanczos3',
    });
  }
  // An opaque render stays opaque; only a transparent request adds alpha.
  if (!plan.transparent && !hadAlpha) pipeline = pipeline.removeAlpha();
  const output = await pipeline.png().toBuffer({ resolveWithObject: true });
  const drawn = plan.transparent ? await drawnBox(output.data) : null;
  return {
    bytes: output.data,
    ext: '.png',
    width: output.info.width,
    height: output.info.height,
    sourceWidth: width,
    sourceHeight: height,
    transparent: plan.transparent,
    alpha,
    ...(letterboxed ? { letterboxed: true as const } : {}),
    ...(drawn ? { drawn } : {}),
    warnings,
  };
}
