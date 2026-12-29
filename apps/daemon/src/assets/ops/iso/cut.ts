import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { IsoLayoutMeta, IsoLayoutPiece, IsoCutDetail, IsoCutPieceReport, IsoFacing, IsoGuide, IsoLineStats, IsoSpritesFile } from '@openpixo/contracts';
import { integerParam, writeNew } from '../files.js';
import { imagePath, type OpPlan } from '../images.js';
import { hexRgb } from './layout.js';
import { ISO_FILES, isoRefFile } from './store.js';
import { readBackdrop, spritePixels, type Backdrop } from './backdrop.js';
import { paintedFoot } from './foot.js';
import { findLines, lineStats, thinEdges } from './lines.js';
import { boundsOf, cityDistance, close, count, fillHoles, fillPolygonDepth, grow, keepTouching, nearestLabel, partsOf, shrink, softAlpha, spreadLabels, windowAround, type Window } from './raster.js';

/** A place inside a piece that looks like a dull background is named from this many tiles (B) squared on. */
const DARK_PLACE = 1 / 64;
/**
 * And only when this much of it is the background's own flat colour. Measured 2026-12-29 on 35 such places in old
 * paintings: real openings had 36–91 %, dark roof tiles and stones 0–19 %.
 */
const DARK_PLAIN = 0.3;
/**
 * How far a painting may reach past its shape, in pixels. On a strong background the colour tells what is paint, so
 * all that is joined to the piece stays with it. On a dull one a shadow looks like paint, so it is cut here unless
 * `--grow` says otherwise. The fit (IoU, outline, grid) is always measured within this reach: a wheel or an eave
 * that sticks out is no drift.
 */
const REACH = 16;
const MOST_REACH = 64;
/** Below this overlap (IoU) with its exact shape a piece drifted. */
const DRIFTED = 0.8;
/** Lost paint counts in patches from this many tiles (B) squared on, and is named from this share of the shape on. */
const LOST_PATCH = 1 / 128;
const LOST = 0.01;
/** Joined paint past the reach is asked about from this share of the shape on. */
const MUCH = 0.5;
/** Pixels a run's painting may reach past its shape, and how far each run piece reaches into its neighbours. */
const RUN_REACH = 22;
const RUN_OVERLAP = 2;
/** Paint parted by a gap of up to twice this many pixels is one thing. */
const GAP = 2;
/** Outline width kept out of the inner-line measurement. */
const INNER_INSET = 4;
const CHECK_EDGE: [number, number, number] = [0, 255, 120];
const FACINGS: readonly IsoFacing[] = ['top', 'left', 'right', 'curved', 'back'];

interface Canvas { width: number; height: number }

function readMeta(text: string): IsoLayoutMeta {
  let meta: IsoLayoutMeta;
  try { meta = JSON.parse(text) as IsoLayoutMeta; } catch { throw new Error('The layout is damaged; run iso layout again'); }
  const ok = meta && meta.version === 1 && typeof meta.B === 'number' && Array.isArray(meta.canvas) && meta.canvas.length === 2
    && meta.canvas.every(v => Number.isInteger(v) && v > 0 && v <= 4096) && typeof meta.background === 'string'
    && Array.isArray(meta.pieces) && meta.pieces.length > 0 && Array.isArray(meta.faces)
    && meta.faces.every(face => face && Array.isArray(face.points) && Array.isArray(face.plane) && face.plane.length === 3)
    && meta.pieces.every(piece => piece && typeof piece.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(piece.name) && Number.isInteger(piece.id)
      && ['grown', 'whole', 'nearest'].includes(piece.cut) && (piece.guide === undefined || ['exact', 'box', 'axis'].includes(piece.guide)) && Array.isArray(piece.anchorPx) && piece.rect && typeof piece.rect.left === 'number');
  if (!ok) throw new Error('The layout is damaged; run iso layout again');
  return meta;
}

/** Copies a window of a whole-canvas array. */
function sub<T extends Uint8Array | Uint16Array>(values: T, canvas: Canvas, w: Window, make: (n: number) => T): T {
  const out = make(w.width * w.height);
  for (let y = 0; y < w.height; y++) out.set(values.subarray((w.top + y) * canvas.width + w.left, (w.top + y) * canvas.width + w.left + w.width), y * w.width);
  return out;
}
const and = (a: Uint8Array, b: Uint8Array) => a.map((v, i) => v & b[i]!);
/**
 * A loose guide (box, axis) is judged by size and where the painting stands. LOOSE_SIZE: painted size over
 * the guide's space; LOOSE_BASE: how far its bottom centre may sit from the space's, in tiles (B). Measured
 * 2026-12-12 over 27 axis- and box-guided pieces (buildings, trees, props): sizes 0.88–1.26; buildings stood
 * within 0.2 B, small props up to 0.27 B low (the model lines them up with the axis top and lets the bottom
 * run long), so a loose piece's sprite anchor follows its painted base and only a larger miss is reported.
 */
const LOOSE_SIZE: [number, number] = [0.7, 1.3];
/**
 * The ground-direction check: straight edges at least GRID_LINE · B long with |slope| 0.2–0.8 (roof hips and
 * stair strings near 1, verticals and flat signs left out), judged per direction once they add up to
 * GRID_EVIDENCE · B px, their median wanted within GRID_TOLERANCE of 0.5. Measured 2026-12-12 on 76 painted
 * pieces: correct buildings, walls and props 0.46–0.56; buildings the model turned or drew flat 0.37–0.43
 * (2,000–7,500 px of such edges), words-only gates and walls 0.25–0.33. Windmill sails, pine branches and hex
 * roofs run at other angles legitimately but carry under 8 B of such edges.
 */
const GRID_LINE = 0.3;
const GRID_EVIDENCE = 8;
const GRID_TOLERANCE = 0.06;
const LOOSE_BASE = 0.5;
/** A narrow foot this far from the marked one is named, in tiles (B). A foot moves less than a whole base may, because it is small. */
const FOOT_OFF = 0.25;
const round = (v: number, places = 3) => Math.round(v * 10 ** places) / 10 ** places;
const percent = (share: number | null) => `${Math.round((share ?? 0) * 100)}%`;
/**
 * Slanted lines that stray from 0.5: a median off by more than 0.05, or less than 35% of their length
 * on the grid. Judged only with at least three lines' worth of slanted length. Measured 2026-12-12:
 * bookcases painted over plain boxes had 17–29% on the grid; well-aligned chunky, bevelled stones
 * 42–57%, a clean bookcase 85–96%. Painted content that is meant to run another way (a crate's
 * diagonal braces, rough rock) also trips it, so the issue asks for a look at the check image.
 */
function offGrid(stats: IsoLineStats, minLength: number): boolean {
  if (stats.medianSlope === null || stats.onGrid === null || stats.length * (1 - stats.vertical) < 3 * minLength) return false;
  return Math.abs(stats.medianSlope - 0.5) > 0.05 || stats.onGrid < 0.35;
}

/**
 * `iso-cut`: a painting made over an `iso-layout` image → one sprite per piece, cut by the layout's
 * ID map (the paint joined to its shape, whole for marker items, nearest piece for runs), `sprites.json` with
 * each sprite's foot anchor and `B` (the project outputs), a check image with every layout edge drawn
 * over the painting (`check`, stored beside the layout by the caller), and per piece the fit.
 */
export async function planIsoCut(source: string, file: string, params: Record<string, unknown>, out: string, workDir: string): Promise<OpPlan & { check: Buffer }> {
  if (typeof params.layout !== 'string' || !params.layout) throw new Error('iso cut needs --layout <the ref: handle iso layout printed>');
  const meta = readMeta(await readFile(await isoRefFile(workDir, params.layout, ISO_FILES.data), 'utf8'));
  const growBy = integerParam(params, 'grow', REACH, 0, MOST_REACH);
  const background = params.background === undefined ? meta.background : String(params.background);
  if (!/^#?[0-9a-fA-F]{6}$/.test(background)) throw new Error('background must be a colour like #212e3b');
  const [width, height] = meta.canvas;
  const canvas: Canvas = { width, height };
  const n = width * height;

  const idFile = await isoRefFile(workDir, params.layout, ISO_FILES.map);
  const idRaw = await sharp(imagePath(idFile)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (idRaw.info.width !== width || idRaw.info.height !== height) throw new Error('The layout is damaged; run iso layout again');
  const ids = new Uint16Array(n);
  for (let i = 0; i < n; i++) ids[i] = idRaw.data[i * 3]! + 256 * idRaw.data[i * 3 + 1]!;

  const painted = sharp(imagePath(file), { limitInputPixels: 64 * 1024 * 1024 }).toColourspace('srgb');
  const info = await painted.metadata();
  if (!info.width || !info.height) throw new Error('The painting cannot be read');
  const scaledFrom: [number, number] | null = info.width === width && info.height === height ? null : [info.width, info.height];
  const paint = await (scaledFrom ? painted.resize(width, height, { fit: 'fill', kernel: 'lanczos3' }) : painted).ensureAlpha().raw().toBuffer();
  const backdrop = readBackdrop(paint, width, height, hexRgb(background), width / info.width), fg = backdrop.painted;
  // Without --grow, paint on a strong background is followed as far as it goes.
  const follow = backdrop.strong && params.grow === undefined;
  const runReach = params.grow === undefined ? RUN_REACH : Math.max(RUN_REACH, growBy);
  // Whose paint each pixel is: joined to a piece's shape, and to the nearer one where two are painted together. Then
  // what only a gap of a few pixels parts from it.
  const owner = spreadLabels(spreadLabels(ids.map((id, i) => fg[i] ? id : 0), fg, width), close(fg, width, height, GAP), width);
  // A marker item or a loose guide has its whole joined painting on any background.
  const whole = (piece: IsoLayoutPiece) => follow || piece.cut === 'whole', bounds = boundsByLabel(owner, width);
  const owned = new Map(meta.pieces.map(piece => [piece.id, whole(piece) ? around(piece.rect, bounds.get(piece.id) ?? piece.rect) : piece.rect]));
  /** Pixels a piece (or a run) may have: near its shape as before, further out only its own paint, and never another's. */
  const areaOf = (mine: Set<number>, shape: Uint8Array, window: Window, reach: number, far: boolean): Uint8Array => {
    const near = grow(shape, window.width, window.height, reach), out = new Uint8Array(near.length);
    for (let i = 0; i < out.length; i++) {
      const c = (window.top + Math.floor(i / window.width)) * width + window.left + i % window.width, id = ids[c]!, whose = owner[c]!;
      if (id ? !mine.has(id) : whose && !mine.has(whose)) continue;
      out[i] = near[i] || (far && (whose || !fg[c])) ? 1 : 0;
    }
    return out;
  };
  const used = new Uint8Array(n);
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.299 * paint[i * 4]! + 0.587 * paint[i * 4 + 1]! + 0.114 * paint[i * 4 + 2]!;
  // Which layout face shows at each pixel (nearer faces drawn last), and which way it looks.
  const facing = new Uint8Array(n);
  const shown = new Uint32Array(n);
  const depth = new Float32Array(n).fill(Number.NEGATIVE_INFINITY);
  meta.faces.forEach((face, index) => {
    // Marker shapes are replaced by whatever the model paints there: no direction to judge.
    const code = face.marker ? 0 : FACINGS.indexOf(face.facing) + 1;
    fillPolygonDepth(face.points, face.plane, width, height, depth, (x, y) => { facing[y * width + x] = code; shown[y * width + x] = index + 1; });
  });
  const edges = thinEdges(lum, width, height);
  const minLength = Math.max(16, Math.round(meta.B / 10));

  const issues: string[] = [];
  if (scaledFrom && Math.abs(scaledFrom[0] / scaledFrom[1] - width / height) > 0.02 * (width / height)) {
    issues.push(`The painting is ${scaledFrom[0]}×${scaledFrom[1]}, not the layout's ${width}×${height} shape; paint at the layout's size.`);
  }
  const runCache = new Map<string, { window: Window; fgRun: Uint8Array; nearest: Uint16Array; alpha: Uint8Array }>();
  /**
   * How solid each pixel of a piece is. `kept` is its outline with everything inside. Off a strong background only
   * the paint in it shows, as solid as it was painted, and softly cut where `area`, the pixels it may have, ends.
   */
  const solidity = (kept: Uint8Array, area: Uint8Array, window: Window): Uint8Array => {
    if (!backdrop.strong) return softAlpha(kept, window.width, window.height);
    const cutOff = softAlpha(area, window.width, window.height), own = sub(backdrop.alpha, canvas, window, size => new Uint8Array(size));
    return own.map((v, i) => kept[i] && area[i] ? Math.min(v, cutOff[i]!) : 0);
  };
  const reports: IsoCutPieceReport[] = [];
  const sprites: Array<{ name: string; png: Promise<Buffer> }> = [];
  const spriteFile: IsoSpritesFile = { B: meta.B, sprites: {} };
  const stem = path.posix.basename(source, path.posix.extname(source));
  const dir = path.posix.join(out, stem);

  for (const piece of meta.pieces) {
    let w: Window;
    let kept: Uint8Array;
    let alpha: Uint8Array;
    if (piece.cut === 'nearest') {
      const members = meta.pieces.filter(other => piece.run ? other.run === piece.run : other.id === piece.id);
      const key = piece.run ?? `#${piece.id}`;
      let run = runCache.get(key);
      if (!run) {
        const window = windowAround(members.map(m => owned.get(m.id)!).reduce(around), runReach + 8, width, height);
        const mine = new Set(members.map(m => m.id));
        const wIds = sub(ids, canvas, window, size => new Uint16Array(size));
        const runIds = wIds.map(id => mine.has(id) ? id : 0);
        const unionMask = Uint8Array.from(runIds, id => id ? 1 : 0);
        const area = areaOf(mine, unionMask, window, runReach, follow);
        let fgRun: Uint8Array = and(area, sub(fg, canvas, window, size => new Uint8Array(size)));
        fgRun = fillHoles(close(fgRun, window.width, window.height, GAP), window.width, window.height);
        fgRun = keepTouching(fgRun, unionMask, window.width);
        run = { window, fgRun, nearest: nearestLabel(runIds, window.width, window.height), alpha: solidity(fgRun, area, window) };
        runCache.set(key, run);
      }
      w = run.window;
      const own = Uint8Array.from(run.nearest, id => id === piece.id ? 1 : 0);
      const reach = grow(own, w.width, w.height, RUN_OVERLAP);
      kept = and(run.fgRun, reach);
      const runAlpha = run.alpha;
      alpha = kept.map((v, i) => v ? runAlpha[i]! : 0);
    } else {
      w = windowAround(owned.get(piece.id)!, growBy + 8, width, height);
      const wIds = sub(ids, canvas, w, size => new Uint16Array(size));
      const m = Uint8Array.from(wIds, id => id === piece.id ? 1 : 0);
      const wFg = sub(fg, canvas, w, size => new Uint8Array(size));
      const area = areaOf(new Set([piece.id]), m, w, growBy, whole(piece));
      kept = fillHoles(close(and(area, wFg), w.width, w.height, GAP), w.width, w.height);
      kept = keepTouching(kept, and(kept, m), w.width);
      alpha = solidity(kept, area, w);
    }
    for (let i = 0; i < kept.length; i++) if (kept[i]) used[(w.top + Math.floor(i / w.width)) * width + w.left + i % w.width] = 1;
    reports.push(measurePiece(piece, w, kept, alpha, { B: meta.B, ids, fg, backdrop, background, facing, edges, minLength, canvas, follow, faces: meta.faces }, dir, spriteFile, sprites));
  }
  const lost = lostPaint(meta, { ids, owner, used, backdrop, canvas });
  for (const [k, report] of reports.entries()) {
    const { joined, beside, reach } = lost.get(meta.pieces[k]!.id)!, { name } = report;
    // It has to be painted again anyway, and how to keep more of this painting would contradict that.
    if (!report.sprite || (report.cut === 'grown' && report.guide === 'exact' && report.iou < DRIFTED)) continue;
    if (joined) report.issues.push(`${name}: about ${joined} px of paint joined to it lie further than ${report.cut === 'nearest' ? runReach : growBy} px out of its shape and were cut off. If they are part of it, such as a wheel or an eave, cut the same painting again ${backdrop.strong ? 'without --grow' : `with --grow ${Math.min(MOST_REACH, Math.ceil(reach / 4) * 4)}`}; if they are a shadow or ground, leave them.`);
    if (beside) report.issues.push(`${name}: about ${beside} px painted beside it were left out, because they are not joined to it. If they belong to it, paint it again in one piece.`);
  }
  for (const report of reports) issues.push(...report.issues);

  // Every layout edge, inner ones included, over the painting.
  const overlay = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) { overlay[i * 3] = paint[i * 4]!; overlay[i * 3 + 1] = paint[i * 4 + 1]!; overlay[i * 3 + 2] = paint[i * 4 + 2]!; }
  const mark = (x: number, y: number) => { const i = (y * width + x) * 3; overlay[i] = CHECK_EDGE[0]; overlay[i + 1] = CHECK_EDGE[1]; overlay[i + 2] = CHECK_EDGE[2]; };
  // Only the edges that show: where one visible face meets another or the background. The narrow
  // faces of one round surface are one surface, so the seams between them are left out.
  const seam = (a: number, b: number) => {
    if (a === b) return false;
    if (!a || !b) return true;
    const fa = meta.faces[a - 1]!, fb = meta.faces[b - 1]!;
    return !(fa.round && fb.round && fa.piece === fb.piece);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if ((x + 1 < width && seam(shown[i]!, shown[i + 1]!)) || (y + 1 < height && seam(shown[i]!, shown[i + width]!))) mark(x, y);
  }
  const overlayPng = sharp(overlay, { raw: { width, height, channels: 3 } }).png().toBuffer();

  const detail: IsoCutDetail = { B: meta.B, canvas: meta.canvas, scaledFrom, pieces: reports, issues, ok: issues.length === 0, check: null };
  const spritePngs = await Promise.all(sprites.map(sprite => sprite.png));
  const outputs = [path.posix.join(dir, 'sprites.json'), ...sprites.map(sprite => path.posix.join(dir, `${sprite.name}.png`))];
  return {
    outputs,
    detail: detail as unknown as Record<string, unknown>,
    check: await overlayPng,
    produce: async ([jsonFile, ...spriteFiles]) => {
      await writeNew(jsonFile!, `${JSON.stringify(spriteFile, null, 1)}\n`);
      for (let i = 0; i < spriteFiles.length; i++) await writeNew(spriteFiles[i]!, spritePngs[i]!);
    },
  };
}

/** The smallest rectangle around two. */
const around = (a: Window, b: Window): Window => {
  const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top);
  return { left, top, width: Math.max(a.left + a.width, b.left + b.width) - left, height: Math.max(a.top + a.height, b.top + b.height) - top };
};

/** The rectangle around the pixels of each label. */
function boundsByLabel(labels: Uint16Array, width: number): Map<number, Window> {
  const found = new Map<number, Window>();
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    if (!label) continue;
    const x = i % width, y = (i - x) / width, box = found.get(label);
    if (!box) found.set(label, { left: x, top: y, width: 1, height: 1 });
    else if (x < box.left || x >= box.left + box.width || y >= box.top + box.height) found.set(label, around(box, { left: x, top: y, width: 1, height: 1 }));
  }
  return found;
}

/**
 * Paint that no sprite has, by piece and in solid pixels: `joined` to it, reaching `reach` px out of its shape, and
 * parts that stand alone `beside` it. Specks, and what runs along the picture's edge, are nobody's.
 */
function lostPaint(meta: IsoLayoutMeta, all: { ids: Uint16Array; owner: Uint16Array; used: Uint8Array; backdrop: Backdrop; canvas: Canvas }) {
  const { ids, owner, used, backdrop: { alpha }, canvas: { width, height } } = all, least = LOST_PATCH * meta.B ** 2;
  const lost = new Map(meta.pieces.map(piece => [piece.id, { joined: 0, beside: 0, reach: 0 }]));
  const solid = alpha.map((v, i) => v >= 128 && !used[i] ? 1 : 0), nearest = nearestLabel(ids, width, height);
  for (const part of partsOf(solid, width)) {
    if (part.length < least) continue;
    const rim = part.some(i => i < width || i >= solid.length - width || i % width === 0 || i % width === width - 1);
    for (const i of part) {
      const piece = lost.get(owner[i] || nearest[i]!);
      if (!piece || (!owner[i] && rim)) continue;
      piece[owner[i] ? 'joined' : 'beside']++;
    }
  }
  const sizes = new Map<number, number>();
  for (const id of ids) if (id) sizes.set(id, (sizes.get(id) ?? 0) + 1);
  for (const piece of meta.pieces) {
    const found = lost.get(piece.id)!;
    for (const kind of ['joined', 'beside'] as const) if (found[kind] < LOST * (sizes.get(piece.id) ?? 0)) found[kind] = 0;
    if (!found.joined) continue;
    const window = windowAround(piece.rect, MOST_REACH, width, height), shape = Uint8Array.from(sub(ids, all.canvas, window, size => new Uint16Array(size)), id => id === piece.id ? 1 : 0);
    const away = cityDistance(shape, window.width, window.height);
    for (let i = 0; i < away.length; i++) {
      const c = (window.top + Math.floor(i / window.width)) * width + window.left + i % window.width;
      if (solid[c] && owner[c] === piece.id) found.reach = Math.max(found.reach, away[i]!);
    }
  }
  return lost;
}

/** The middle of the ground a piece is marked on: with a narrow foot its anchor, otherwise half way between the outer corners of its base. */
function groundCentre(piece: IsoLayoutPiece, faces: IsoLayoutMeta['faces']): [number, number] {
  if (piece.foot) return piece.anchorPx;
  let left: [number, number] = [Infinity, 0], right: [number, number] = [-Infinity, 0];
  for (const face of faces) if (face.piece === piece.id) for (const [x, y] of face.points) {
    if (x < left[0] - 0.5 || (x < left[0] + 0.5 && y > left[1])) left = [x, y];
    if (x > right[0] + 0.5 || (x > right[0] - 0.5 && y > right[1])) right = [x, y];
  }
  return [(left[0] + right[0]) / 2, (left[1] + right[1]) / 2];
}

interface Whole { B: number; ids: Uint16Array; fg: Uint8Array; backdrop: Backdrop; background: string; facing: Uint8Array; edges: Uint8Array; minLength: number; canvas: Canvas; follow: boolean; faces: IsoLayoutMeta['faces'] }

function measurePiece(piece: IsoLayoutPiece, w: Window, kept: Uint8Array, alpha: Uint8Array, whole: Whole, dir: string,
  spriteFile: IsoSpritesFile, sprites: Array<{ name: string; png: Promise<Buffer> }>): IsoCutPieceReport {
  const { canvas } = whole;
  const m = Uint8Array.from(sub(whole.ids, canvas, w, size => new Uint16Array(size)), id => id === piece.id ? 1 : 0);
  const wFg = sub(whole.fg, canvas, w, size => new Uint8Array(size));
  const area = count(m);
  // The fit is judged near the shape. What sticks out further is kept, but says nothing of a drift.
  const body = piece.cut === 'whole' ? kept : and(kept, grow(m, w.width, w.height, piece.cut === 'nearest' ? RUN_REACH : REACH));
  const inter = count(and(body, m));
  const union = count(body.map((v, i) => v | m[i]!));
  const iou = union ? inter / union : 0;
  const coverage = area ? count(and(wFg, m)) / area : 0;
  const keptBox = boundsOf(kept, w.width), shapeBox = boundsOf(m, w.width);
  const sizeRatio = keptBox && shapeBox ? Math.max(keptBox.width / shapeBox.width, keptBox.height / shapeBox.height) : 0;
  const base: [number, number] | null = keptBox && shapeBox
    ? [round(keptBox.left + keptBox.width / 2 - (shapeBox.left + shapeBox.width / 2), 1), keptBox.top + keptBox.height - (shapeBox.top + shapeBox.height)]
    : null;
  const guide: IsoGuide = piece.guide ?? 'exact';
  // A trunk or a post under something wide: that is where it stands, not in the middle of all it covers. Not looked for
  // under a building (`box`), a joined run or a thing placed by another point than its ground.
  const marked = groundCentre(piece, whole.faces), stands = Math.hypot(piece.anchorPx[0] - marked[0], piece.anchorPx[1] - marked[1]) <= FOOT_OFF * whole.B;
  const found = guide !== 'box' && piece.cut !== 'nearest' && stands ? paintedFoot(alpha.map((v, i) => v >= 128 && kept[i] ? 1 : 0), w.width, whole.B) : null;
  const foot: IsoCutPieceReport['foot'] = found && (found.narrow || piece.foot) ? { off: [round(found.x + 0.5 + w.left - marked[0], 1), round(found.y + w.top - marked[1], 1)], width: found.width } : null;

  // The outline: straight runs along the kept painting's own edge.
  const core = shrink(body, w.width, w.height, 1);
  const rim: Array<[number, number]> = [];
  for (let i = 0; i < body.length; i++) if (body[i] && !core[i]) rim.push([i % w.width, Math.floor(i / w.width)]);
  const outline = lineStats(findLines(rim, whole.minLength));
  // Inside: the painting's straight lines over the layout shape, away from its outline, by face direction.
  const inside = and(shrink(m, w.width, w.height, INNER_INSET), kept);
  const byFacing = new Map<number, Array<[number, number]>>();
  for (let i = 0; i < inside.length; i++) {
    if (!inside[i]) continue;
    const x = i % w.width, y = Math.floor(i / w.width), c = (w.top + y) * canvas.width + w.left + x;
    if (!whole.edges[c]) continue;
    const code = whole.facing[c]!;
    if (!code) continue;
    let list = byFacing.get(code);
    if (!list) byFacing.set(code, list = []);
    list.push([x, y]);
  }
  const faces: Partial<Record<IsoFacing, IsoLineStats>> = {};
  for (const [code, points] of [...byFacing].sort((a, b) => a[0] - b[0])) {
    const found = findLines(points, whole.minLength);
    const stats = lineStats(found);
    if (stats.lines) faces[FACINGS[code - 1]!] = stats;
  }

  // The ground directions: long edges anywhere in the painting, away from its cut edge.
  const keptCore = shrink(body, w.width, w.height, 3);
  const corePoints: Array<[number, number]> = [];
  for (let i = 0; i < keptCore.length; i++) {
    if (!keptCore[i]) continue;
    const x = i % w.width, y = Math.floor(i / w.width);
    if (whole.edges[(w.top + y) * canvas.width + w.left + x]) corePoints.push([x, y]);
  }
  const long = findLines(corePoints, Math.max(16, Math.round(GRID_LINE * whole.B)))
    .filter(line => Number.isFinite(line.slope) && Math.abs(line.slope) > 0.2 && Math.abs(line.slope) < 0.8);
  const grid = { x: lineStats(long.filter(line => line.slope > 0)), z: lineStats(long.filter(line => line.slope < 0)) };

  let sprite: IsoCutPieceReport['sprite'] = null;
  const issues: string[] = [];
  const box = boundsOf(alpha.map(v => v > 4 ? 1 : 0), w.width);
  if (!box || !keptBox) {
    issues.push(`${piece.name}: nothing is painted on it; paint it in place.`);
  } else {
    const { strong, left: leftOver } = whole.backdrop, rgba = spritePixels(whole.backdrop.rgba, canvas.width, w, box, alpha, strong ? and(kept, wFg) : kept);
    const left = w.left + box.left, top = w.top + box.top;
    // A loose piece's shape is the model's own: its foot moves with where its painting stands.
    const shift = guide === 'exact' ? [0, 0] : foot?.off ?? base ?? [0, 0];
    const anchor: [number, number] = [round(piece.anchorPx[0] + shift[0]! - left, 2), round(piece.anchorPx[1] + shift[1]! - top, 2)];
    sprite = { file: path.posix.join(dir, `${piece.name}.png`), w: box.width, h: box.height, anchor };
    spriteFile.sprites[piece.name] = { file: `${piece.name}.png`, w: box.width, h: box.height, anchor };
    sprites.push({ name: piece.name, png: sharp(rgba, { raw: { width: box.width, height: box.height, channels: 4 } }).png().toBuffer() });
    if (strong) {
      const pixels = count(and(kept, sub(leftOver, canvas, w, size => new Uint8Array(size))));
      if (pixels) issues.push(`${piece.name}: about ${pixels} px of it still have the colour of the background, such as a shadow painted on it or paint of that colour. Look at them in the sprite. If they are wrong, paint it again without a shadow, or on a background with a colour it does not use.`);
    } else {
      const plain = sub(whole.backdrop.plain, canvas, w, size => new Uint8Array(size));
      const largest = partsOf(kept.map((v, i) => v & (wFg[i]! ^ 1)), w.width).filter(part => part.length >= DARK_PLACE * whole.B ** 2 && part.filter(i => plain[i]).length >= DARK_PLAIN * part.length)
        .reduce((a, b) => b.length > a.length ? b : a, []);
      if (largest.length) issues.push(`${piece.name}: a place of ${largest.length} px inside it has the colour of the background (#${whole.background.replace('#', '').toLowerCase()}) and stays painted, because paint can look the same. If the player should see through there, lay the scene out with a strong "background" (#ff00ff, or #00ff00 for pink and violet things) and paint it again.`);
    }
    const further = count(kept) - count(body);
    if (whole.follow && further >= MUCH * area) issues.push(`${piece.name}: about ${further} px of paint joined to it lie outside its shape, ${percent(further / area)} of the shape's size. Look at the sprite. If they are not part of it, such as ground or a shadow painted under it, cut the same painting again with --grow ${REACH}, or paint it again without them.`);
    if (guide === 'exact' && piece.cut === 'grown' && iou < DRIFTED) issues.push(`${piece.name}: its painting overlaps its shape by only ${round(iou, 2)} (IoU; want 0.85–0.95). It drifted: remake it, do not crop it to fit.`);
    if (piece.cut === 'nearest' && coverage < 0.99) issues.push(`${piece.name}: ${round(coverage * 100, 1)}% of its area is painted (want at least 99% in a run).`);
    if (guide !== 'exact') {
      const space = guide === 'box' ? 'its box' : 'the space its footprint and axis mark';
      if (sizeRatio > LOOSE_SIZE[1]) issues.push(`${piece.name}: painted ${round(sizeRatio, 2)} times the size of ${space} (want ${LOOSE_SIZE[0]}–${LOOSE_SIZE[1]}); remake it to fit, do not scale it down.`);
      if (sizeRatio < LOOSE_SIZE[0]) issues.push(`${piece.name}: painted only ${round(sizeRatio, 2)} times the size of ${space} (want ${LOOSE_SIZE[0]}–${LOOSE_SIZE[1]}); remake it to fill it.`);
      const off = piece.foot ? foot?.off ?? null : foot ? null : base, most = (piece.foot ? FOOT_OFF : LOOSE_BASE) * whole.B;
      if (off && Math.hypot(off[0], off[1]) > most) {
        issues.push(`${piece.name}: it stands ${Math.round(off[0])}, ${Math.round(off[1])} px off its footprint (${piece.foot ? 'middle of its foot' : 'bottom centre'}, want within ${Math.round(most)} px); its sprite anchor follows the painting, but check it stands on its cell in the game, or remake it on its spot.`);
      }
    } else if (piece.cut === 'whole' && sizeRatio > 1.5) {
      issues.push(`${piece.name}: painted ${round(sizeRatio, 2)} times the size of its shape (the prompt asks for at most 1.5); check it next to its wall in the game before keeping it.`);
    }
    // An exact piece that fills its shape stands where it is marked, whatever hangs below it.
    if (foot && !piece.foot && (guide !== 'exact' || iou < DRIFTED) && Math.hypot(foot.off[0], foot.off[1]) > FOOT_OFF * whole.B) {
      issues.push(`${piece.name}: it stands on a narrow foot, ${foot.width} px wide and painted ${Math.round(foot.off[0])}, ${Math.round(foot.off[1])} px off the middle of the ground the scene marks. ${guide === 'exact'
        ? 'Its sprite anchor is still the marked one: check in the game that it stands on its cell.' : 'Its sprite anchor is at the painted foot, so this alone needs no new painting.'} In the next scene, describe such a thing with "guide": "axis" and two parts, its foot on the ground and its wide top above.`);
    }
    if (piece.boxOnly && offGrid(outline, whole.minLength)) {
      issues.push(`${piece.name}: its outline runs at slope ${outline.medianSlope} (${percent(outline.onGrid)} at 0.5); it was painted at another angle.`);
    }
    for (const axis of ['x', 'z'] as const) {
      const stats = grid[axis];
      if (stats.medianSlope === null || stats.length < GRID_EVIDENCE * whole.B || Math.abs(stats.medianSlope - 0.5) <= GRID_TOLERANCE) continue;
      issues.push(`${piece.name}: its long edges along ${axis} (eaves, floors, walls) run at slope ${stats.medianSlope}, not 0.5: it is turned or drawn ${stats.medianSlope < 0.5 ? 'flatter' : 'steeper'} than the grid even if its base fits. Paint it again${guide === 'exact' ? ', with its walls, floors and roofs as parts' : ' with a stricter guide (box, then exact)'}.`);
    }
    // Box side faces only. Round shapes and markers have no grid direction, and a top face often carries
    // ground (grass, cobbles, flowers) that has none either: its numbers are reported, not judged.
    for (const [name, stats] of Object.entries(faces)) {
      if ((name !== 'left' && name !== 'right') || !stats || !offGrid(stats, whole.minLength)) continue;
      issues.push(`${piece.name}: lines inside its ${name} face run at slope ${stats.medianSlope} (${percent(stats.onGrid)} at 0.5). Check it on the check image: if its inside looks skewed, add the inner parts (boards, doors, drawers) to the scene and paint it again.`);
    }
  }
  return { name: piece.name, cut: piece.cut, guide, iou: round(iou), coverage: round(coverage), sizeRatio: round(sizeRatio), base, foot, outline, grid, faces, sprite, issues };
}
