// Several small images, or the frames of one animation, made in one render and cut by
// the daemon (`pixo media generate --sheet <C>x<R>`). An image model renders at about
// 1024 px or more and charges for that render whatever size the file ends at, so a set
// of 64 px icons made one call each costs one full image per icon (owner report,
// 2026-11-11). One sheet costs one image and the pieces match.

/** At most this many cells in one sheet; more pieces take more sheets. */
export const MEDIA_SHEET_MAX_CELLS = 16;
/**
 * When several movements share a sheet, each keeps at least this many pictures. A boss of 2026-12-30 had idle,
 * walk and jump on six cells and every blow in two: good pictures that jumped from still to still, although
 * sixteen cells cost the same.
 */
export const MEDIA_SHEET_MIN_CLIP_FRAMES = 4;
/** At most this many columns or rows. */
export const MEDIA_SHEET_MAX_SIDE = 8;

/** `MediaGenerationRequest.sheet`. `width`/`height` on the request are each piece's size. */
export interface MediaImageSheetRequest {
  columns: number;
  rows: number;
  /**
   * One file name per cell, read left to right, then top to bottom: no folder, no
   * extension (each piece is a PNG next to the sheet). Fewer names than cells leaves
   * the rest spare. Absent: `<sheet name>-1`, `-2`, … for every cell.
   */
  names?: string[];
  /**
   * The cells are frames of one animation: every frame gets the same scale and the
   * subject's feet land on one line at the bottom centre, instead of each piece being
   * fitted on its own. Implies a transparent background.
   */
  frames?: boolean;
  /**
   * With `frames`: project-relative files of finished frames of the same character, in the same
   * cell order (the same directions). The new frames are drawn at that size instead of filling
   * theirs, because a model draws the character at another size in every render. The files are
   * read before anything is generated.
   */
  match?: string[];
  /**
   * With `frames`: also join the frames into the sheet the game's engine loads, one named clip per
   * equal run of frames. One name is one clip of all of them.
   */
  clips?: string[];
  /** With `clips`: frames a second, 8 when absent. */
  fps?: number;
  /** With `clips`: false for a clip that plays once. */
  loop?: boolean;
}

/** The engine sheet the daemon joined from a frame sheet's frames. */
export interface MediaSheetClips {
  /** Project-relative: the picture first, then what the engine reads beside it. */
  files: string[];
  names: string[];
  framesEach: number;
  fps: number;
  loop: boolean;
}

/**
 * Small copies of the finished pictures of one command, for an agent to look at. A picture an agent
 * opens is sent again with each of its later requests. An art worker of 2026-12-29 had opened 45
 * generated files at full size, over 50 MB, and from then on each of its steps took two minutes.
 */
export interface MediaOverviewResponse {
  /** Absolute paths, in the order the pictures were asked for. */
  pictures: string[];
}

/** Tasks one overview can be asked for. */
export const MEDIA_OVERVIEW_MAX_TASKS = 64;

/** The box around everything visible in a transparent picture, in its own pixels. */
export interface MediaDrawnBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One piece the daemon cut from a sheet, on the task file (`file.pieces`). */
export interface MediaSheetPiece {
  /** 1-based cell number, read left to right, then top to bottom. */
  cell: number;
  /** Project-relative path of the written piece. */
  name: string;
  width: number;
  height: number;
  /** Nothing visible was drawn in this cell. */
  empty?: boolean;
  /** The drawing runs into its neighbour or off the sheet, so part of it is missing or not its own. */
  touchesEdge?: boolean;
  /** Where the drawing sits in a transparent piece. Absent for frames, which all stand on the bottom edge. */
  drawn?: MediaDrawnBox;
}

/** Facts about the cut on the task file (`file.sheet`). */
export interface MediaSheetResult {
  columns: number;
  rows: number;
  frames: boolean;
  /** Size of one cell in the render. */
  cellWidth: number;
  cellHeight: number;
  /** The frames were drawn at the size of other frames. `grown`: their canvas had to be larger than asked. */
  matched?: { frames: number; grown: boolean };
  /** The uncut sheet was marked so that Godot leaves it out of the game. */
  leftOut?: true;
  /** Frames only: measured after the cut, and none is empty, cut off or of another height. What is wrong is in the file's `warnings`. */
  steady?: boolean;
  clips?: MediaSheetClips;
}

const SAFE_PIECE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const SAFE_CLIP_NAME = /^[A-Za-z0-9_-]{1,80}$/u;
const MAX_CLIP_FPS = 60;

/** `4x2` → `{ columns: 4, rows: 2 }`, or null when it is not a grid. */
export function parseMediaSheetGrid(value: string): { columns: number; rows: number } | null {
  const match = /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/iu.exec(value);
  return match ? { columns: Number(match[1]), rows: Number(match[2]) } : null;
}

export type MediaSheetValidation =
  | { ok: true; sheet: { columns: number; rows: number; names: string[] | undefined; frames: boolean; match?: string[]; clips?: { names: string[]; fps: number; loop: boolean } } }
  | { ok: false; message: string };

/** The one validation rule for a sheet, shared by the CLI and the daemon. */
export function validateMediaImageSheet(sheet: unknown): MediaSheetValidation {
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) return { ok: false, message: 'sheet must be an object with columns and rows' };
  const { columns, rows, names, frames, match: matchFiles, clips: clipNames, fps, loop } = sheet as Record<string, unknown>;
  for (const [key, value] of [['columns', columns], ['rows', rows]] as const) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MEDIA_SHEET_MAX_SIDE) {
      return { ok: false, message: `sheet ${key} must be a whole number from 1 to ${MEDIA_SHEET_MAX_SIDE}` };
    }
  }
  const cells = (columns as number) * (rows as number);
  if (cells < 2 || cells > MEDIA_SHEET_MAX_CELLS) {
    return { ok: false, message: `a sheet has 2 to ${MEDIA_SHEET_MAX_CELLS} cells; use more sheets for more pieces` };
  }
  if (frames !== undefined && typeof frames !== 'boolean') return { ok: false, message: 'sheet frames must be true or false' };
  if (matchFiles !== undefined && (!Array.isArray(matchFiles) || matchFiles.length < 1 || matchFiles.length > MEDIA_SHEET_MAX_CELLS
    || matchFiles.some((file) => typeof file !== 'string' || !file.trim()))) {
    return { ok: false, message: `sheet match must list 1 to ${MEDIA_SHEET_MAX_CELLS} frame files` };
  }
  if (matchFiles !== undefined && frames !== true) return { ok: false, message: 'match goes with frames: it keeps a character the same size in every state' };
  if (clipNames === undefined && (fps !== undefined || loop !== undefined)) return { ok: false, message: 'fps and loop go with clips: they say how the joined clips play' };
  if (clipNames !== undefined) {
    if (frames !== true) return { ok: false, message: 'clips goes with frames: it joins the frames into the sheet the engine loads' };
    if (!Array.isArray(clipNames) || !clipNames.length || clipNames.some((name) => typeof name !== 'string' || !SAFE_CLIP_NAME.test(name.trim()))) {
      return { ok: false, message: 'sheet clips must be names of letters, digits, "_" or "-"' };
    }
    if (new Set(clipNames.map((name) => (name as string).trim())).size !== clipNames.length) return { ok: false, message: 'clip names must be different' };
    const used = Array.isArray(names) ? names.length : cells;
    if (used % clipNames.length) return { ok: false, message: `${used} frames cannot be split evenly into ${clipNames.length} clips` };
    if (clipNames.length > 1 && used / clipNames.length < MEDIA_SHEET_MIN_CLIP_FRAMES) {
      return { ok: false, message: `${used / clipNames.length} pictures each is too few for ${clipNames.length} movements: on screen they jump from still to still. A sheet of ${MEDIA_SHEET_MAX_CELLS} cells costs the same, so --sheet 4x4 gives two movements eight each. Single poses that are no movement take --names instead of --clips` };
    }
    if (fps !== undefined && (typeof fps !== 'number' || !Number.isFinite(fps) || fps < 1 || fps > MAX_CLIP_FPS)) return { ok: false, message: `sheet fps must be 1 to ${MAX_CLIP_FPS}` };
    if (loop !== undefined && typeof loop !== 'boolean') return { ok: false, message: 'sheet loop must be true or false' };
  }
  const extra = {
    ...(matchFiles === undefined ? {} : { match: (matchFiles as string[]).map((file) => file.trim()) }),
    ...(clipNames === undefined ? {} : { clips: { names: (clipNames as string[]).map((name) => name.trim()), fps: (fps as number | undefined) ?? 8, loop: loop !== false } }),
  };
  if (names !== undefined) {
    if (!Array.isArray(names) || names.length < 1 || names.some((name) => typeof name !== 'string')) {
      return { ok: false, message: 'sheet names must be a list of file names' };
    }
    const trimmed = names.map((name) => (name as string).trim().replace(/\.png$/iu, ''));
    if (trimmed.length > cells) return { ok: false, message: `${trimmed.length} names for ${cells} cells; use a bigger grid or another sheet` };
    const bad = trimmed.find((name) => !SAFE_PIECE_NAME.test(name));
    if (bad !== undefined) return { ok: false, message: `piece name "${bad}" must be a plain file name: letters, digits, ".", "_" or "-", no folder` };
    if (new Set(trimmed.map((name) => name.toLowerCase())).size !== trimmed.length) return { ok: false, message: 'piece names must be different' };
    return { ok: true, sheet: { columns: columns as number, rows: rows as number, names: trimmed, frames: frames === true, ...extra } };
  }
  return { ok: true, sheet: { columns: columns as number, rows: rows as number, names: undefined, frames: frames === true, ...extra } };
}

/** `hero-run-sheet.png` is the sheet of `hero-run`. */
export function mediaSheetStem(sheetOutput: string): string {
  const base = sheetOutput.split('/').pop() ?? 'sheet';
  return base.replace(/\.[^.]+$/u, '').replace(/[-_]?sheet$/iu, '') || 'piece';
}

/** Piece names for every used cell: the given names, or the sheet's name numbered. */
export function mediaSheetPieceNames(sheet: { columns: number; rows: number; names?: readonly string[] | undefined }, sheetOutput: string): string[] {
  if (sheet.names?.length) return [...sheet.names];
  const stem = mediaSheetStem(sheetOutput);
  return Array.from({ length: sheet.columns * sheet.rows }, (_, index) => `${stem}-${index + 1}`);
}

/** Shapes every image path can render: OpenPixo hosted and Codex offer only these. */
export const MEDIA_SHEET_COMMON_ASPECTS = ['1:1', '3:2', '2:3'] as const;

function ratio(aspect: string): number {
  const [width, height] = aspect.split(':').map(Number);
  return width! / height!;
}

/**
 * The offered shape closest to the grid, so cells come out as square as the model
 * allows. The daemon cuts from the size the provider actually returns, so a shape
 * the provider replaces only makes the cells less square, never misaligned.
 */
export function mediaSheetAspect(columns: number, rows: number, offered: readonly string[] = MEDIA_SHEET_COMMON_ASPECTS): string {
  const target = Math.log(columns / rows);
  return offered.reduce((best, aspect) =>
    Math.abs(Math.log(ratio(aspect)) - target) < Math.abs(Math.log(ratio(best)) - target) ? aspect : best, offered[0] ?? '1:1');
}

/** Which cells are which movement, so that a sheet of two blows is drawn as two movements and not as sixteen poses. */
function movementCells(clips: { names: readonly string[]; loop: boolean } | undefined, frames: number): string {
  if (!clips) return 'Each cell is the next frame of one animation of the same character';
  const each = frames / clips.names.length;
  const runs = clips.names.map((name, index) => `cells ${index * each + 1} to ${(index + 1) * each} ${name.replace(/[-_]+/gu, ' ')}`).join(', ');
  return `The cells show ${clips.names.length === 1 ? 'one movement' : `${clips.names.length} movements`} of the same character: ${runs}. Within a movement each cell is the moment right after the cell before it, so that played quickly they are one continuous motion${clips.loop ? ' whose last moment leads back into its first' : ''}`;
}

/**
 * The layout the provider is asked for, after the caller's own prompt. The same text
 * goes to the price quote and the render, so the quoted request is the one sent.
 */
export function mediaSheetPrompt(prompt: string, sheet: { columns: number; rows: number; frames: boolean; clips?: { names: readonly string[]; loop: boolean } | undefined }, names: readonly string[]): string {
  const cells = sheet.columns * sheet.rows;
  const grid = `Layout: one image split into an even grid of ${sheet.columns} columns and ${sheet.rows} rows (${cells} equal cells), read left to right, then top to bottom.`;
  const content = sheet.frames
    ? `${movementCells(sheet.clips, names.length)}: the same design, size and lighting in every cell, the whole body inside its cell, feet on one shared baseline near the bottom of the cell.`
    : `Each cell holds one separate object, centred, at the same scale and lighting as the others, with clear empty space around it. Cells in order: ${names.map((name, index) => `${index + 1} ${name.replace(/[-_.]+/gu, ' ')}`).join(', ')}${names.length < cells ? `; the remaining ${cells - names.length} cell${cells - names.length === 1 ? '' : 's'} empty` : ''}.`;
  return [prompt.trim(), [grid, content, 'Nothing crosses into a neighbouring cell. No text, labels, numbers, borders, frames or grid lines.'].join(' ')]
    .filter(Boolean).join('\n\n');
}
