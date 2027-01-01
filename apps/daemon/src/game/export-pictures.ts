/**
 * The pictures of an exported web game, packed smaller without changing how it looks.
 *
 * Games hold their art as PNG, which was 513 MB of a 536 MB game (2027-01-02). The same pixels
 * take about half of that as lossless WebP. Only the copy that leaves is packed: the project
 * keeps its PNG files.
 *
 * A packed picture keeps its `.png` name, so nothing in the game's code has to change. Browsers
 * tell a picture by its first bytes, not by its name or by the type a web host gives it.
 */
import sharp from 'sharp';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The blocks of a PNG that only describe its pixels, the size it prints at, or its colours. */
const PIXEL_BLOCKS = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'pHYs', 'sRGB', 'gAMA', 'cHRM']);
/** The gamma of ordinary pictures, which looks the same as none. */
const USUAL_GAMMA = 45455;
/** The art of OpenPixo's effects player, which draws with its own shader in any engine. */
const EFFECT_ART = /(?:^|\/)effects\/art\//iu;
/** One less than Node's worker threads, so that the app still reads files while it packs. */
const AT_ONCE = 3;

/**
 * Whether a PNG is nothing but ordinary pixels. Moving frames, finer or special colours, notes and
 * the record of where a picture comes from would be lost without a word, so such a picture stays.
 */
function onlyPixels(png: Buffer): boolean {
  if (!png.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return false;
  let usualColours = false, ownColours = false;
  for (let at = SIGNATURE.length; at + 12 <= png.length;) {
    const size = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8);
    if (!PIXEL_BLOCKS.has(type)) return false;
    if (type === 'IHDR' && png[at + 16] === 16) return false;
    if (type === 'sRGB') usualColours = true;
    if (type === 'cHRM' || (type === 'gAMA' && png.readUInt32BE(at + 8) !== USUAL_GAMMA)) ownColours = true;
    at += 12 + size;
    if (type === 'IEND') return at === png.length && (usualColours || !ownColours);
  }
  return false;
}

/** Whether clear pixels have a colour of their own. */
async function coloursClearPixels(png: Buffer): Promise<boolean> {
  const { data, info: { channels } } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  if (channels !== 2 && channels !== 4) return false;
  for (let at = 0; at < data.length; at += channels) {
    if (!data[at + channels - 1] && (data[at] || (channels === 4 && (data[at + 1] || data[at + 2])))) return true;
  }
  return false;
}

/**
 * The same picture in fewer bytes, or the bytes it was given when there is no such picture.
 *
 * Colours under clear pixels are kept, but Safari's engine gives black for them in a WebP (2027-01-02).
 * Phaser never shows them. Anything that blends such a colour into the edge of a picture, as three.js
 * does, would get a dark rim there, so without `clearStaysClear` a picture that has them stays a PNG.
 */
export async function packedPicture(png: Buffer, clearStaysClear: boolean): Promise<Buffer> {
  if (!onlyPixels(png)) return png;
  try {
    if (!clearStaysClear && await coloursClearPixels(png)) return png;
    // In lossless WebP `quality` is only how long it searches: 50 was as small as 80 in two thirds of the time.
    const packed = await sharp(png).webp({ lossless: true, exact: true, quality: 50 }).toBuffer();
    return packed.length < png.length ? packed : png;
  } catch {
    // Broken, or larger than WebP can be.
    return png;
  }
}

export interface PackedFiles {
  files: Map<string, Buffer>;
  /** How much smaller the pictures became. */
  savedBytes: number;
}

/** Reads the files of a built game and packs its pictures (see `packedPicture`). Null as soon as they pass `limit` bytes even so. */
export async function readPackedFiles<T extends { path: string; size: number }>(list: readonly T[], read: (file: T) => Promise<Buffer>,
  { limit, clearStaysClear }: { limit: number; clearStaysClear: boolean }): Promise<PackedFiles | null> {
  const isPicture = (file: T) => /\.png$/iu.test(file.path);
  let total = list.reduce((sum, file) => isPicture(file) ? sum : sum + file.size, 0);
  let savedBytes = 0, next = 0;
  const contents = new Array<Buffer>(list.length);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (next < list.length && total <= limit) {
      const index = next++, file = list[index]!;
      try {
        const bytes = await read(file);
        contents[index] = isPicture(file) ? await packedPicture(bytes, clearStaysClear && !EFFECT_ART.test(file.path)) : bytes;
      } catch (error) {
        next = list.length;
        throw error;
      }
      if (!isPicture(file)) continue;
      total += contents[index]!.length;
      savedBytes += file.size - contents[index]!.length;
    }
  }));
  return total > limit ? null : { files: new Map(list.map((file, index) => [file.path, contents[index]!])), savedBytes };
}
