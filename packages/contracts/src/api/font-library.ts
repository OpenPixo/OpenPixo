/**
 * OpenPixo's free font library: Chinese and English fonts a game may ship. The cloud's `font-library` function
 * lists them to a signed-in account, and the website serves the files. The daemon keeps a copy of the
 * list, and adds the font a user or an agent picks to a game, beside its licence and a record of where
 * it came from. See docs/font-library.md.
 */

import type { FreeLibraryFailedFile, SoundLibraryNotice } from './sound-library.js';

/** A font's id: lowercase words joined by hyphens, as the site names its files. */
export const FONT_LIBRARY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const FONT_LIBRARY_MAX_ADD = 10;
/** The text `add` checks against a font: a whole string table fits. */
export const FONT_LIBRARY_MAX_TEXT = 200_000;
/** Missing characters named in an answer; `missingCount` has them all. */
export const FONT_LIBRARY_MAX_MISSING = 100;
export const FONT_LIBRARY_FORMATS = ['ttf', 'otf'] as const;
export type FontLibraryFormat = (typeof FONT_LIBRARY_FORMATS)[number];

/** Every font is under the SIL Open Font License 1.1: it may be sold inside a game, with its licence. */
export const FONT_LIBRARY_LICENSE = 'OFL-1.1';
export const FONT_LIBRARY_LICENSE_NOTE = 'Open licence (SIL OFL 1.1): the font may ship in a free or sold game as long as its licence file goes with it, and it may not be sold on its own.';

/** What a font draws: `zh` Simplified Chinese and Latin letters, `en` Latin letters only. */
export const FONT_LIBRARY_LANGUAGES = ['zh', 'en'] as const;
export type FontLibraryLanguage = (typeof FONT_LIBRARY_LANGUAGES)[number];

/** The kind of lettering, in the order the library shows it. */
export interface FontLibraryStyle {
  key: string;
  en: string;
  zh: string;
}

// --- The cloud's answer, as `font-library` sends it. The daemon rebuilds it field by field.

export interface FontLibraryCloudFont {
  id: string;
  /** Relative to `baseUrl`: `assets/fonts/<id>.ttf` or `.otf`. */
  file: string;
  /** Relative to `baseUrl`: `assets/fonts/<id>-LICENSE.txt`, the font's own licence and copyright. */
  licenseFile: string;
  license: typeof FONT_LIBRARY_LICENSE;
  title: string;
  title_i18n?: { 'zh-CN'?: string };
  /** The family name inside the file. */
  family: string;
  style: string;
  language: FontLibraryLanguage;
  /** 100 to 900; 400 is regular, 700 bold. */
  weight: number;
  /** Readable in long text at small sizes, not only in titles. */
  body: boolean;
  /** Pixel fonts only: the size in pixels it is drawn for. Use whole multiples of it. */
  pixelSize?: number;
  bytes: number;
  /** Lowercase hex of the font file. */
  sha256: string;
  /** Lowercase hex of the licence file. */
  licenseSha256: string;
}

/** `POST <cloud>/functions/v1/font-library` with the user's session. */
export interface FontLibraryCloudCatalog {
  /** Changes whenever the list changes. */
  version: string;
  /** An https address ending in `/`; a file is `${baseUrl}${file}`. */
  baseUrl: string;
  fonts: FontLibraryCloudFont[];
  styles: FontLibraryStyle[];
}

// --- The daemon's API: `GET /api/font-library` and `POST /api/font-library/add`.

export interface FontLibraryItem {
  id: string;
  title: string;
  titleZh: string | null;
  family: string;
  style: string;
  language: FontLibraryLanguage;
  weight: number;
  body: boolean;
  pixelSize?: number;
  format: FontLibraryFormat;
  bytes: number;
  license: typeof FONT_LIBRARY_LICENSE;
}

/** Why there is nothing to list or nothing was added, as in the sound library. */
export type FontLibraryNotice = SoundLibraryNotice;

export interface FontLibrarySearchQuery {
  /** Words matched against the titles (both languages), the family, the id, the language and the style's labels. */
  q?: string;
  style?: string;
  language?: FontLibraryLanguage;
}

export interface FontLibrarySearchResponse {
  signedIn: boolean;
  /** Null when the list was read; otherwise why there is nothing, or why it may be old. */
  notice: FontLibraryNotice | null;
  /** The same notice in words, for the CLI and agents; null when there is none. */
  message: string | null;
  fonts: FontLibraryItem[];
  /** Empty until a list has been read once. */
  styles: FontLibraryStyle[];
  /** When the list was last read from the cloud; null before the first time. */
  syncedAt: string | null;
}

export interface FontLibraryAddRequest {
  projectId: string;
  /**
   * Font ids, or a style key for the first font of that style that suits `text`: a Chinese one when the
   * text has Chinese, an English one when it has none. At most {@link FONT_LIBRARY_MAX_ADD}.
   */
  fonts: string[];
  /** Project-relative folder; omitted, the engine's usual font folder. */
  folder?: string;
  /** What the game writes with the font. It decides which font a style stands for, and the answer names the characters it lacks. */
  text?: string;
}

export interface FontLibraryAddedFont {
  id: string;
  title: string;
  /** The family name inside the file. */
  family: string;
  style: string;
  language: FontLibraryLanguage;
  weight: number;
  body: boolean;
  pixelSize?: number;
  /** Project-relative path of the font. */
  path: string;
  /** Project-relative path of its licence, which has to ship with the game. */
  license: string;
  /** Project-relative path of the record beside it (`font-library.json`). */
  record: string;
  /** The font was already there from an earlier add and was left as it was. */
  alreadyPresent: boolean;
  bytes: number;
  /**
   * Characters of the request's `text` that the font cannot draw, up to {@link FONT_LIBRARY_MAX_MISSING};
   * null when no text was given.
   */
  missing: string | null;
  missingCount: number;
}

export interface FontLibraryAddResponse {
  projectId: string;
  signedIn: boolean;
  /** `signed-out` (nothing added) or null. */
  notice: FontLibraryNotice | null;
  message: string | null;
  added: FontLibraryAddedFont[];
  /** What did not arrive while the rest did. An `add` that brings nothing answers with an error instead. */
  failed: FreeLibraryFailedFile[];
  licenseNote: string;
}

/** One entry of a folder's `font-library.json`, which says where each font came from. */
export interface FontLibraryRecordEntry {
  id: string;
  title: string;
  titleZh: string | null;
  family: string;
  /** The font's name in this folder. */
  file: string;
  /** Its licence's name in this folder. */
  licenseFile: string;
  license: typeof FONT_LIBRARY_LICENSE;
  /** Where it was downloaded from. */
  source: string;
  sha256: string;
  addedAt: string;
}

export interface FontLibraryRecord {
  schema: 1;
  library: 'OpenPixo font library';
  license: string;
  files: FontLibraryRecordEntry[];
}
