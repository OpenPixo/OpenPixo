/**
 * PNG chunks that say who made a file or carry free text rather than the picture: Content
 * Credentials (`caBX`, C2PA), text (`tEXt`, `zTXt`, `iTXt`), EXIF (`eXIf`) and the edit time
 * (`tIME`). A hosted cutout arrives signed by our vendor, whose name the user must not see
 * (AGENTS.md "Hosted media provider names"), so these go before the file is saved.
 */
const MAKER_CHUNKS: ReadonlySet<string> = new Set(['caBX', 'tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The same PNG without `MAKER_CHUNKS`. Every other chunk, the picture data and its colour
 * information included, is copied byte for byte, so the pixels are exactly the ones delivered.
 * Null when the bytes are not a well-formed PNG (a cut-off file, a chunk running past the end).
 */
export function withoutPngMakerChunks(bytes: Buffer): Buffer | null {
  if (bytes.length < SIGNATURE.length || !bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) return null;
  const kept: Buffer[] = [SIGNATURE];
  let offset = SIGNATURE.length;
  let ended = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return null;
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) return null;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (!MAKER_CHUNKS.has(type)) kept.push(bytes.subarray(offset, end));
    offset = end;
    if (type === 'IEND') { ended = true; break; }
  }
  return ended ? Buffer.concat(kept) : null;
}
