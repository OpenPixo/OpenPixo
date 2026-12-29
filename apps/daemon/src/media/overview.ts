import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { ProjectMediaTaskFile } from '@openpixo/contracts';

/**
 * The finished pictures of one command as small labelled copies, for an agent to look at.
 *
 * A picture an agent opens stays in its conversation and is sent again with every later request, the
 * same as a test frame (`game/frame-store.ts`). In the test round of 2026-12-29 the art workers opened
 * their sheets and pieces at full size. Up to about 15 MB opened, a step took a few seconds on top of
 * its writing; at 50 MB it took two minutes, and a game's code waited 20 to 40 minutes for its art.
 * A sheet is shown by its pieces, because those are what the game loads.
 */
const PAGE = 1536;
const GAP = 12;
const TILE_GAP = 4;
const TITLE = 20;
const LABEL = 17;
/** The side of the square one picture has to fit in: two across, or nearly the whole page when it is alone. */
const BOX = Math.floor((PAGE - 3 * GAP) / 2);
const BOX_ALONE = 1200;
const MAX_ENLARGE = 3;
const MIN_WIDTH = 280;
const QUALITY = 82;
const MAX_PIXELS = 64 * 1024 * 1024;
/** Average width of a letter in the label's font, for shortening a text to its place. */
const LETTER = 6.6;

export interface OverviewPiece { file: string; label: string; faulty: boolean }
export interface OverviewPicture { title: string; columns: number; pieces: OverviewPiece[] }

/** What a finished task's files show: a sheet its pieces, any other picture itself. Sounds, videos and models show nothing. */
export async function overviewPictures(file: ProjectMediaTaskFile, resolveFile: (name: string) => Promise<string | null>): Promise<OverviewPicture[]> {
  const pictures: OverviewPicture[] = [];
  for (const one of file.files?.length ? file.files : [file]) {
    if (!(one.mime?.startsWith('image/') ?? /\.(?:png|jpe?g|webp)$/iu.test(one.name))) continue;
    const pieces = one.pieces ?? [], frames = one.sheet?.frames === true;
    const wanted = pieces.length ? pieces.map((piece) => ({ name: piece.name, faulty: Boolean(piece.empty || piece.touchesEdge),
      label: `${piece.cell}${frames ? '' : ` ${path.posix.basename(piece.name, '.png')}`}${piece.empty ? ' (empty)' : piece.touchesEdge ? ' (cut off)' : ''}` }))
      : [{ name: one.name, label: '', faulty: false }];
    const found: OverviewPiece[] = [];
    for (const { name, label, faulty } of wanted) {
      const located = await resolveFile(name).catch(() => null);
      if (located) found.push({ file: located, label, faulty });
    }
    if (!found.length) continue;
    const sizes = [...new Set(pieces.map((piece) => `${piece.width}x${piece.height}`))].join(' / ');
    pictures.push({
      title: `${one.name}${pieces.length ? ` · ${pieces.length} ${frames ? 'frames' : 'pieces'} of ${sizes}` : one.width && one.height ? ` · ${one.width}x${one.height}` : ''}`,
      columns: one.sheet ? Math.min(one.sheet.columns, found.length) : 1, pieces: found,
    });
  }
  return pictures;
}

interface Tile { file: string; left: number; top: number; width: number; height: number }
interface Block { width: number; height: number; svg: (left: number, top: number) => string; tiles: Tile[] }

const escapeXml = (text: string) => text.replace(/[<>&"']/gu, (ch) => `&#${ch.charCodeAt(0)};`);
/** The end of a path says more than its beginning. */
function fit(text: string, width: number, keepEnd = false): string {
  const room = Math.max(1, Math.floor(width / LETTER));
  return text.length <= room ? text : keepEnd ? `…${text.slice(text.length - room + 1)}` : `${text.slice(0, room - 1)}…`;
}
const writing = (text: string, left: number, baseline: number, size: number, colour: string) =>
  `<text x="${left}" y="${baseline}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" fill="${colour}">${escapeXml(text)}</text>`;

async function blockOf(picture: OverviewPicture, box: number): Promise<Block | null> {
  const sized = (await Promise.all(picture.pieces.map(async (piece) => {
    const size = await sharp(piece.file, { limitInputPixels: MAX_PIXELS }).metadata().catch(() => null);
    return size?.width && size.height ? { ...piece, width: size.width, height: size.height } : null;
  }))).filter((piece) => piece !== null);
  if (!sized.length) return null;
  const columns = Math.min(picture.columns, sized.length), rows = Math.ceil(sized.length / columns);
  const label = sized.some((piece) => piece.label) ? LABEL : 0;
  const width = Math.max(...sized.map((piece) => piece.width)), height = Math.max(...sized.map((piece) => piece.height));
  const scale = Math.min(MAX_ENLARGE, (box - (columns - 1) * TILE_GAP) / columns / width, (box - TITLE - rows * (label + TILE_GAP)) / rows / height);
  const across = Math.max(8, Math.floor(width * scale)), down = Math.max(8, Math.floor(height * scale));
  const place = (index: number) => ({ left: (index % columns) * (across + TILE_GAP), top: TITLE + Math.floor(index / columns) * (down + label + TILE_GAP) });
  const whole = Math.max(MIN_WIDTH, columns * (across + TILE_GAP) - TILE_GAP);
  return {
    width: whole, height: TITLE + rows * (down + label + TILE_GAP) - TILE_GAP,
    tiles: sized.map((piece, index) => ({ file: piece.file, ...place(index), width: across, height: down })),
    svg: (left, top) => writing(fit(picture.title, whole, true), left, top + 14, 13, '#ffffff') + sized.map((piece, index) => {
      const at = place(index), x = left + at.left, y = top + at.top;
      return `<rect x="${x}" y="${y}" width="${across}" height="${down}" fill="url(#clear)"/>`
        + (piece.faulty ? `<rect x="${x - 2}" y="${y - 2}" width="${across + 4}" height="${down + 4}" fill="none" stroke="#ff3b30" stroke-width="4"/>` : '')
        + (label ? writing(fit(piece.label, across), x + 1, y + down + 13, 12, piece.faulty ? '#ff8a80' : '#c9c9d4') : '');
    }).join(''),
  };
}

/** Writes the pictures onto as few pages as they need and returns the pages' absolute paths, in order. */
export async function saveMediaOverview(dir: string, pictures: readonly OverviewPicture[]): Promise<string[]> {
  const blocks = (await Promise.all(pictures.map((picture) => blockOf(picture, pictures.length === 1 ? BOX_ALONE : BOX)))).filter((block) => block !== null);
  const pages: { width: number; height: number; placed: { block: Block; left: number; top: number }[] }[] = [];
  let left = GAP, top = GAP, row = 0;
  for (const block of blocks) {
    if (left > GAP && left + block.width + GAP > PAGE) { left = GAP; top += row + GAP; row = 0; }
    if (!pages.length || (top > GAP && top + block.height + GAP > PAGE)) { pages.push({ width: 0, height: 0, placed: [] }); left = GAP; top = GAP; row = 0; }
    const page = pages.at(-1)!;
    page.placed.push({ block, left, top });
    page.width = Math.max(page.width, left + block.width + GAP);
    page.height = Math.max(page.height, top + block.height + GAP);
    left += block.width + GAP;
    row = Math.max(row, block.height);
  }
  if (pages.length) await mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (const { width, height, placed } of pages) {
    const ground = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><pattern id="clear" width="16" height="16" patternUnits="userSpaceOnUse">`
      + '<rect width="16" height="16" fill="#75757f"/><rect width="8" height="8" fill="#85858f"/><rect x="8" y="8" width="8" height="8" fill="#85858f"/></pattern></defs>'
      + `<rect width="${width}" height="${height}" fill="#1b1b22"/>${placed.map(({ block, left: x, top: y }) => block.svg(x, y)).join('')}</svg>`;
    const drawings = await Promise.all(placed.flatMap(({ block, left: x, top: y }) => block.tiles.map(async (tile) => {
      const input = await sharp(tile.file, { limitInputPixels: MAX_PIXELS })
        .resize(tile.width, tile.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer().catch(() => null);
      return input ? [{ input, left: x + tile.left, top: y + tile.top }] : [];
    })));
    const file = path.resolve(dir, `${randomUUID()}.jpg`);
    await writeFile(file, await sharp(Buffer.from(ground)).composite(drawings.flat()).jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer());
    files.push(file);
  }
  return files;
}
