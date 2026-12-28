/**
 * Which characters a TrueType or OpenType font can draw, read from its `cmap` table (formats 4 and 12,
 * the two every current font uses). Enough to tell an agent that a title font lacks a character of the
 * game's text before the player sees an empty box.
 */

const TRUETYPE = 0x00010000;
const OPENTYPE_CFF = 0x4f54544f; // 'OTTO'
const CMAP = 0x636d6170;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function isFontFile(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const signature = view(bytes).getUint32(0);
  return signature === TRUETYPE || signature === OPENTYPE_CFF;
}

function format4(data: DataView, start: number): (code: number) => boolean {
  const segments = data.getUint16(start + 6) / 2;
  const ends = start + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const offsets = deltas + segments * 2;
  return code => {
    if (code > 0xffff) return false;
    for (let index = 0; index < segments; index += 1) {
      if (code > data.getUint16(ends + index * 2)) continue;
      const first = data.getUint16(starts + index * 2);
      if (code < first) return false;
      const offsetAt = offsets + index * 2;
      const offset = data.getUint16(offsetAt);
      const delta = data.getUint16(deltas + index * 2);
      if (offset === 0) return ((code + delta) & 0xffff) !== 0;
      const glyph = data.getUint16(offsetAt + offset + (code - first) * 2);
      return glyph !== 0 && ((glyph + delta) & 0xffff) !== 0;
    }
    return false;
  };
}

function format12(data: DataView, start: number): (code: number) => boolean {
  const groups = data.getUint32(start + 12);
  return code => {
    let low = 0;
    let high = groups - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const at = start + 16 + middle * 12;
      if (code < data.getUint32(at)) high = middle - 1;
      else if (code > data.getUint32(at + 4)) low = middle + 1;
      else return data.getUint32(at + 8) + (code - data.getUint32(at)) !== 0;
    }
    return false;
  };
}

/** A test for one code point, or null when the file is not a font this can read. */
function characterTest(bytes: Uint8Array): ((code: number) => boolean) | null {
  if (!isFontFile(bytes)) return null;
  const data = view(bytes);
  const tables = data.getUint16(4);
  for (let index = 0; index < tables; index += 1) {
    const record = 12 + index * 16;
    if (data.getUint32(record) !== CMAP) continue;
    const cmap = data.getUint32(record + 8);
    const encodings = data.getUint16(cmap + 2);
    const found = new Map<number, number>();
    for (let entry = 0; entry < encodings; entry += 1) {
      const at = cmap + 4 + entry * 8;
      const platform = data.getUint16(at);
      const encoding = data.getUint16(at + 2);
      // Unicode only: the Unicode platform, or Windows with a Unicode encoding.
      if (platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) continue;
      const start = cmap + data.getUint32(at + 4);
      found.set(data.getUint16(start), start);
    }
    // Format 12 holds everything format 4 does and the characters beyond it.
    if (found.has(12)) return format12(data, found.get(12)!);
    if (found.has(4)) return format4(data, found.get(4)!);
    return null;
  }
  return null;
}

/**
 * The distinct visible characters of `text` the font cannot draw, in the order they first appear.
 * Null when the file is not a font that can be read.
 */
export function missingCharacters(bytes: Uint8Array, text: string): string[] | null {
  try {
    const has = characterTest(bytes);
    if (!has) return null;
    // Spaces, line breaks, control and joining characters draw nothing.
    return [...new Set(text)].filter(character => !/^[\p{C}\p{Z}\u{fe00}-\u{fe0f}]$/u.test(character) && !has(character.codePointAt(0)!));
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
