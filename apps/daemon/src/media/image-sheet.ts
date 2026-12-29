import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ImageOutputSize, MediaSheetPiece, MediaSheetResult, ProjectMetadata } from '@openpixo/contracts';
import { resolveProjectWritePath } from '../projects.js';
import { alignFrames, cropRgba, cutDrawings, encodePng, fitPiece, measureFrame, readRgba, sheetCells, type FrameMatch, type Rgba } from '../assets/ops/frames.js';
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
}

export interface CutSheet {
  sheet: MediaSheetResult;
  pieces: { cell: number; name: string; bytes: Buffer; width: number; height: number; empty: boolean; touchesEdge: boolean }[];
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
    pieces.push({ cell: index + 1, name: plan.names[index]!, bytes: await encodePng(shaped[index]!), width: shaped[index]!.width, height: shaped[index]!.height, empty, touchesEdge });
  }
  return {
    sheet: { columns: plan.columns, rows: plan.rows, frames: plan.frames, cellWidth: cells[0]?.width ?? 0, cellHeight: cells[0]?.height ?? 0, ...(matched ? { matched } : {}) },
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
    pieces.push({ cell: piece.cell, name, width: piece.width, height: piece.height, ...(piece.empty ? { empty: true } : {}), ...(piece.touchesEdge ? { touchesEdge: true } : {}) });
  }
  // From here on the game shows the pieces.
  const projectRoot = path.resolve(source, ...input.sheetName.split('/').map(() => '..'));
  const leftOut = await leaveOutOfGodotGame(projectRoot, source);
  return { sheet: leftOut ? { ...cut.sheet, leftOut } : cut.sheet, pieces, warnings: cut.warnings };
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
  letterboxed?: boolean | undefined;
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
    return `${parts.join(', ')}.${size}${sheet}`;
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
  return `${parts.join(', ')}${small ? '; small images in one style cost less made together as one sheet (--sheet)' : ''}.`;
}
