import {
  FONT_LIBRARY_ID, FONT_LIBRARY_LANGUAGES, FONT_LIBRARY_LICENSE, type FontLibraryFormat, type FontLibraryItem, type FontLibraryStyle,
} from '@openpixo/contracts';
import { FreeLibraryWireError } from '../free-library/list.js';
import { wireBaseUrl, wireChineseTitle, wireKey, wireLabels, wireObject, wireText } from '../free-library/wire.js';

/**
 * Reads the cloud's `font-library` answer field by field. An entry that fails a check is left out and
 * the rest are kept; an answer that is not a library at all is refused. A font without a licence file,
 * or under another licence, is one the app must not put into a game, so it fails too.
 */

/** A font with what only the daemon needs: where its files are and what they must hash to. */
export interface FontLibraryEntry extends FontLibraryItem {
  url: string;
  sha256: string;
  licenseUrl: string;
  licenseSha256: string;
}

export interface ParsedFontLibrary {
  version: string;
  fonts: FontLibraryEntry[];
  styles: FontLibraryStyle[];
}

const MAX_FONTS = 500;
/** The website serves files up to 25 MiB. */
export const FONT_LIBRARY_MAX_BYTES = 25 * 1024 * 1024;
const SHA256 = /^[0-9a-f]{64}$/u;

function whole(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function font(value: unknown, base: string): FontLibraryEntry | null {
  const entry = wireObject(value);
  if (!entry) return null;
  const id = typeof entry.id === 'string' && entry.id.length <= 100 && FONT_LIBRARY_ID.test(entry.id) ? entry.id : null;
  // Both files are named after the id in one folder, so an entry cannot point anywhere else.
  const format: FontLibraryFormat | null = entry.file === `assets/fonts/${id}.ttf` ? 'ttf' : entry.file === `assets/fonts/${id}.otf` ? 'otf' : null;
  if (!id || !format || entry.licenseFile !== `assets/fonts/${id}-LICENSE.txt` || entry.license !== FONT_LIBRARY_LICENSE) return null;
  const title = wireText(entry.title);
  const family = wireText(entry.family);
  const style = wireKey(entry.style);
  const language = FONT_LIBRARY_LANGUAGES.find(known => known === entry.language);
  const weight = whole(entry.weight, 1, 1000);
  const bytes = whole(entry.bytes, 1, FONT_LIBRARY_MAX_BYTES);
  const pixelSize = entry.pixelSize === undefined ? undefined : whole(entry.pixelSize, 4, 64);
  if (!title || !family || !style || !language || weight === null || bytes === null || pixelSize === null || typeof entry.body !== 'boolean') return null;
  if (typeof entry.sha256 !== 'string' || !SHA256.test(entry.sha256)) return null;
  if (typeof entry.licenseSha256 !== 'string' || !SHA256.test(entry.licenseSha256)) return null;
  return {
    id, title, titleZh: wireChineseTitle(entry.title_i18n), family, style, language, weight, body: entry.body,
    ...(pixelSize === undefined ? {} : { pixelSize }), format, bytes, license: FONT_LIBRARY_LICENSE,
    url: new URL(`assets/fonts/${id}.${format}`, base).href, sha256: entry.sha256,
    licenseUrl: new URL(`assets/fonts/${id}-LICENSE.txt`, base).href, licenseSha256: entry.licenseSha256,
  };
}

export function parseFontLibraryCatalog(value: unknown): ParsedFontLibrary {
  const answer = wireObject(value);
  if (!answer || !Array.isArray(answer.fonts)) throw new FreeLibraryWireError('The font library answered with something that is not a list of fonts.');
  const version = wireText(answer.version, 100);
  if (!version) throw new FreeLibraryWireError('The font library answered without a version.');
  const base = wireBaseUrl(answer.baseUrl, 'font library');
  const fonts = new Map<string, FontLibraryEntry>();
  for (const entry of answer.fonts.slice(0, MAX_FONTS)) {
    const parsed = font(entry, base);
    if (parsed && !fonts.has(parsed.id)) fonts.set(parsed.id, parsed);
  }
  return { version, fonts: [...fonts.values()], styles: wireLabels(answer.styles) };
}
