import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mediaSheetStem, type ImageOutputSize, type MediaDrawnBox, type MediaSheetClips, type MediaSheetPiece, type MediaSheetResult, type ProjectMetadata } from '@openpixo/contracts';
import { resolveProjectWritePath } from '../projects.js';
import { alignFrames, cropRgba, cutDrawings, encodePng, fitPiece, measureFrame, readRgba, sheetCells, summarizeFrames, type FrameMatch, type Rgba } from '../assets/ops/frames.js';
import { planSpritesheet } from '../assets/ops/export-spritesheet.js';
import { detectEngineProfile } from '../game/engine-detect.js';
import { coverCropTrim } from './image-output.js';
import { leaveOutOfGodotGame } from '../game/godot-leave-out.js';

/** What the route resolved for a sheet before generation; the render itself carries no size. */
export interface ImageSheetPlan {
  columns: number;
  rows: number;
  frames: boolean;
  /** One per used cell, in cell order. */
  names: string[];
  /** Each piece's final size, or null to keep the cut cells as they are. */
  pieceSize: ImageOutputSize | null;
  transparent: boolean;
  pixelArt: boolean;
  /** Finished frames whose size these take over, read before generation. */
  match?: FrameMatch;
  /** Join the frames into the engine's sheet, one clip per equal run of them. */
  clips?: { names: string[]; fps: number; loop: boolean };
}

export interface CutSheet {
  sheet: MediaSheetResult;
  pieces: { cell: number; name: string; bytes: Buffer; width: number; height: number; empty: boolean; touchesEdge: boolean; drawn?: MediaDrawnBox }[];
  warnings: string[];
}

/**
 * Cuts a rendered sheet into its pieces. The grid comes from the size the provider
 * actually returned, so an aspect it replaced only changes the cells' shape. A drawing
 * that pokes over the line of its cell stays whole (`cutDrawings`). Pieces
 * are fitted each on their own, the way one generated image is; animation frames
 * instead share one canvas, one scale and one baseline (`alignFrames`).
 */
export async function cutImageSheet(bytes: Buffer, plan: ImageSheetPlan): Promise<CutSheet> {
  const sheetImage = await readRgba(bytes);
  const cells = sheetCells(sheetImage.width, sheetImage.height, plan.columns, plan.rows).slice(0, plan.names.length);
  const drawings = plan.transparent ? cutDrawings(sheetImage, cells) : null;
  const cut: Rgba[] = drawings?.frames ?? cells.map((cell) => cropRgba(sheetImage, cell));
  const measures = cut.map(measureFrame);
  let shaped: Rgba[], matched: MediaSheetResult['matched'];
  if (plan.frames) {
    const aligned = await alignFrames(cut, { canvas: plan.pieceSize ? { width: plan.pieceSize.width, height: plan.pieceSize.height } : undefined, match: plan.match, pixelArt: plan.pixelArt });
    shaped = aligned.frames;
    if (plan.match) matched = { frames: plan.match.areas.length, grown: aligned.grown };
  } else {
    shaped = [];
    for (const cell of cut) shaped.push(await fitPiece(cell, plan.pieceSize, plan.transparent, plan.pixelArt));
  }
  const warnings: string[] = [];
  const pieces: CutSheet['pieces'] = [];
  for (let index = 0; index < shaped.length; index++) {
    const measure = measures[index]!;
    // Only alpha shows what was drawn; an opaque cell always counts as drawn.
    const empty = plan.transparent && measure.empty;
    const touchesEdge = drawings?.cut[index] === true;
    if (empty) warnings.push(`cell ${index + 1} (${plan.names[index]}) came out empty`);
    if (touchesEdge) warnings.push(`cell ${index + 1} (${plan.names[index]}) runs into the drawing next to it or off the sheet, so part of it is missing or not its own`);
    const drawn = plan.transparent && !plan.frames ? measureFrame(shaped[index]!).bounds : null;
    pieces.push({ cell: index + 1, name: plan.names[index]!, ...(drawn ? { drawn } : {}), bytes: await encodePng(shaped[index]!), width: shaped[index]!.width, height: shaped[index]!.height, empty, touchesEdge });
  }
  if (plan.frames) warnings.push(...summarizeFrames(shaped.map(measureFrame), plan.match, { faulty: false }).issues);
  return {
    sheet: { columns: plan.columns, rows: plan.rows, frames: plan.frames, cellWidth: cells[0]?.width ?? 0, cellHeight: cells[0]?.height ?? 0, ...(matched ? { matched } : {}),
      ...(plan.frames ? { steady: warnings.length === 0 } : {}) },
    pieces,
    warnings,
  };
}

/**
 * Cuts the sheet a generation just wrote and writes each piece next to it, under its
 * own name. The sheet file stays, so it can be cut again or shown as the one image
 * that was paid for.
 */
export async function writeImageSheetPieces(input: {
  projectsRoot: string; projectId: string; metadata?: ProjectMetadata | undefined;
  sheetName: string; plan: ImageSheetPlan;
  /** Called once the pieces are cut, which takes a moment. Throws when nobody wants them any more. */
  beforeWrite?: () => void;
}): Promise<{ sheet: MediaSheetResult; pieces: MediaSheetPiece[]; warnings: string[] }> {
  const source = await resolveProjectWritePath(input.projectsRoot, input.projectId, input.sheetName, input.metadata);
  const cut = await cutImageSheet(await readFile(source), input.plan);
  input.beforeWrite?.();
  const folder = path.posix.dirname(input.sheetName);
  const pieces: MediaSheetPiece[] = [];
  for (const piece of cut.pieces) {
    const name = folder === '.' ? `${piece.name}.png` : `${folder}/${piece.name}.png`;
    if (name === input.sheetName) throw new Error(`piece "${piece.name}" would overwrite the sheet; give the sheet or the piece another name`);
    const target = await resolveProjectWritePath(input.projectsRoot, input.projectId, name, input.metadata);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, piece.bytes);
    await stat(target);
    pieces.push({ cell: piece.cell, name, width: piece.width, height: piece.height, ...(piece.empty ? { empty: true } : {}), ...(piece.touchesEdge ? { touchesEdge: true } : {}), ...(piece.drawn ? { drawn: piece.drawn } : {}) });
  }
  // From here on the game shows the pieces.
  const projectRoot = path.resolve(source, ...input.sheetName.split('/').map(() => '..'));
  const leftOut = await leaveOutOfGodotGame(projectRoot, source);
  const warnings = [...cut.warnings];
  let clips: MediaSheetClips | undefined;
  if (input.plan.clips) {
    try { clips = await joinClips(input, projectRoot, pieces, input.plan.clips); }
    // The frames are there and paid for; only the joining is missing.
    catch (error) { warnings.push(`the frames were not joined into clips: ${error instanceof Error ? error.message : String(error)}`); }
  }
  return { sheet: { ...cut.sheet, ...(leftOut ? { leftOut } : {}), ...(clips ? { clips } : {}) }, pieces, warnings };
}

/**
 * What `pixo asset export-spritesheet` makes of the same frames, in the one command that ordered them. A
 * sheet made again replaces its clips, as it replaces its frames.
 */
async function joinClips(input: { projectsRoot: string; projectId: string; metadata?: ProjectMetadata | undefined; sheetName: string }, projectRoot: string,
  pieces: readonly MediaSheetPiece[], { names, fps, loop }: NonNullable<ImageSheetPlan['clips']>): Promise<MediaSheetClips> {
  const located = (name: string) => resolveProjectWritePath(input.projectsRoot, input.projectId, name, input.metadata);
  const frames = await Promise.all(pieces.map(async ({ name, width, height }) => ({ source: name, file: await located(name), width, height })));
  const framesEach = frames.length / names.length;
  const plan = planSpritesheet(frames, { columns: framesEach, fps, loop, animations: names, name: `${mediaSheetStem(input.sheetName)}-clips` },
    path.posix.dirname(input.sheetName), detectEngineProfile(projectRoot, { resolveOnPath: () => null }).engine);
  const targets = await Promise.all(plan.outputs.map(located));
  const made = targets.map((target) => `${target}.pixo-${randomUUID()}.tmp${path.extname(target)}`);
  try {
    await plan.produce(made);
    for (let index = 0; index < targets.length; index++) await rename(made[index]!, targets[index]!);
  } finally { await Promise.all(made.map((file) => rm(file, { force: true }))); }
  return { files: plan.outputs, names, framesEach, fps, loop };
}

/** Below this share of its height the empty strip under a drawing does not show in a game. */
const NOTABLE_GAP = 0.04;

/**
 * Where the feet are. Two poses of one figure come out with other strips under them: a card game set
 * both on the floor by the picture's height, and its figures hung 50 pixels over their shadows
 * (2026-12-30). A picture small enough to be an icon stands on nothing.
 */
function feetNote(pictures: readonly { name?: string | undefined; height?: number | undefined; drawn?: MediaDrawnBox | undefined }[]): string {
  const gaps = pictures.flatMap(({ name, height, drawn }) => {
    const gap = height && height > 128 && drawn ? height - drawn.top - drawn.height : 0;
    return height && drawn && gap >= height * NOTABLE_GAP ? [{ name, height, gap, drawn }] : [];
  });
  if (!gaps.length) return '';
  if (pictures.length === 1) {
    const { height, gap, drawn } = gaps[0]!;
    return ` The drawing is ${drawn.width}x${drawn.height} of that, with ${gap}px (${Math.round(gap / height * 100)}%) empty under it: what stands on the ground stands on row ${drawn.top + drawn.height}, not on the picture's lower edge.`;
  }
  return ` Empty rows under the drawing, so what stands on the ground stands that much higher: ${gaps.map(({ name, gap }) => `${name?.split('/').pop() ?? 'a piece'} ${gap}px`).join(', ')}.`;
}

/**
 * The tool facts an agent otherwise learns too late: what the service rendered, what
 * the file became, and what it cost. Sizes and credits only; never a vendor or a link.
 */
export function imageGenerationNote(file: {
  /** Where the image was written, relative to the project. */
  name?: string | undefined;
  width?: number | undefined; height?: number | undefined; renderedWidth?: number | undefined; renderedHeight?: number | undefined;
  transparent?: boolean | undefined; creditsCharged?: number | undefined; pieces?: readonly MediaSheetPiece[] | undefined; sheet?: MediaSheetResult | undefined;
  letterboxed?: boolean | undefined; drawn?: MediaDrawnBox | undefined;
}): string | undefined {
  const rendered = file.renderedWidth && file.renderedHeight ? `${file.renderedWidth}x${file.renderedHeight}` : null;
  const final = file.width && file.height ? `${file.width}x${file.height}` : null;
  const cost = typeof file.creditsCharged === 'number' ? `${file.creditsCharged} credit${file.creditsCharged === 1 ? '' : 's'}` : null;
  if (file.pieces?.length && file.sheet) {
    const sizes = [...new Set(file.pieces.map((piece) => `${piece.width}x${piece.height}`))];
    const parts = [
      rendered ? `rendered ${rendered} as one sheet` : 'made as one sheet',
      `cut into ${file.pieces.length} ${file.sheet.frames ? 'frames' : 'pieces'} of ${sizes.join(' / ')}`,
      ...(cost ? [`${cost} for all ${file.pieces.length}`] : []),
    ];
    const size = !file.sheet.frames ? ''
      : !file.sheet.matched ? ' Another sheet of this character comes out at another size unless it is made with --match and these frames.'
      : ` The character is as large as in the ${file.sheet.matched.frames} matched frames.${file.sheet.matched.grown ? ' These frames are larger than asked, because the pose needs more room at that size: show them at their own size, with the feet (bottom centre) on the same spot.' : ''}`;
    const sheet = file.sheet.leftOut ? ` Godot leaves the uncut ${file.name} out of the game. To show the sheet itself, delete ${file.name}.import.`
      : file.name?.startsWith('public/') ? ` The uncut ${file.name} ships with the game as long as it is there. Keep it in a folder outside public/ once the ${file.sheet.frames ? 'frames' : 'pieces'} are right.` : '';
    const { clips } = file.sheet;
    const joined = clips ? ` Joined for the engine as ${clips.files.join(', ')}: ${clips.names.length === 1 ? `clip ${clips.names[0]}` : `clips ${clips.names.join(', ')}`} of ${clips.framesEach} frames at ${clips.fps} a second${clips.loop ? '' : ', played once'}.` : '';
    return `${parts.join(', ')}.${file.sheet.steady ? ' Measured: every frame is there, whole and steady.' : ''}${feetNote(file.pieces)}${joined}${size}${sheet}`;
  }
  if (!rendered && !cost) return undefined;
  // An opaque image of another shape lost edges to the crop; the agent should know which.
  const trim = final && rendered && !file.transparent && !file.letterboxed
    ? coverCropTrim({ width: file.renderedWidth!, height: file.renderedHeight! }, { width: file.width!, height: file.height! })
    : null;
  const parts = [
    ...(rendered ? [`rendered ${rendered}`] : []),
    ...(final && rendered && file.letterboxed ? [`letterbox bars removed to fit ${final}`]
      : trim ? [`${trim.edges} edges trimmed ${trim.each}px each to fit ${final}`]
      : final && rendered && final !== rendered ? [`resized to ${final}`] : []),
    ...(cost ? [cost] : []),
  ];
  const small = file.width && file.height && Math.max(file.width, file.height) <= 256 && rendered && final !== rendered;
  return `${parts.join(', ')}${small ? '; small images in one style cost less made together as one sheet (--sheet)' : ''}.${feetNote([file])}`;
}
