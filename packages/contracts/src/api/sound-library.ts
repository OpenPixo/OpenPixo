/**
 * OpenPixo's free sound library: the music tracks and sound effects of the website's Audio page.
 * The cloud's `audio-library` function lists them to a signed-in account, and the files are the
 * site's own MP3s. The daemon keeps a copy of the list, searches it, and adds the files a user or
 * an agent picks to a game's audio folder, beside a small record of where each came from.
 * See docs/sound-library.md.
 */

import { PRODUCT_TERMS_URL } from '../product.js';

export const SOUND_LIBRARY_KINDS = ['music', 'sfx'] as const;
export type SoundLibraryKind = (typeof SOUND_LIBRARY_KINDS)[number];

/** A library id: lowercase words joined by hyphens, as the site names its files. */
export const SOUND_LIBRARY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
export const SOUND_LIBRARY_MAX_ADD = 20;
export const SOUND_LIBRARY_MAX_LIMIT = 200;

/**
 * Said beside every added file and in the picker until the owner publishes usage terms for the
 * library. It promises nothing: the site's terms cover packs and moving characters only.
 */
export const SOUND_LIBRARY_TERMS_NOTE = `OpenPixo has not published usage terms for its sound library yet. Check ${PRODUCT_TERMS_URL} before you release a game that uses these files.`;
export const SOUND_LIBRARY_TERMS_NOTE_ZH = `OpenPixo 还没有发布音效库的使用条款。用这些文件发布游戏前，请先查看 ${PRODUCT_TERMS_URL}。`;

/** One filter value with its labels, in the order the site shows it. */
export interface SoundLibraryLabel {
  key: string;
  en: string;
  zh: string;
}

/** A sound effect group belongs to one category; the same key can appear under two categories. */
export interface SoundLibraryGroupLabel extends SoundLibraryLabel {
  category: string;
}

/** Every filter the library has, for pickers and for agents choosing words to search with. */
export interface SoundLibraryVocabulary {
  music: {
    /** The kind of game a track suits (platformer, horror, menus and visual novels…). */
    styles: SoundLibraryLabel[];
    genres: SoundLibraryLabel[];
    moods: SoundLibraryLabel[];
  };
  sfx: {
    categories: SoundLibraryLabel[];
    groups: SoundLibraryGroupLabel[];
    /** How a sound is made (cartoon, realistic, 8-bit retro…). */
    styles: SoundLibraryLabel[];
    feels: SoundLibraryLabel[];
  };
}

// --- The cloud's answer, as `audio-library` sends it. The daemon rebuilds it field by field.

export interface SoundLibraryCloudTrack {
  id: string;
  /** Relative to `baseUrl`: `assets/music/<id>.mp3`. */
  file: string;
  title: string;
  title_i18n?: { 'zh-CN'?: string };
  style: string;
  genre: string;
  moods: string[];
  bpm: number;
  seconds: number;
}

export interface SoundLibraryCloudSound {
  id: string;
  /** Relative to `baseUrl`: `assets/sfx/<id>.mp3`. */
  file: string;
  title: string;
  title_i18n?: { 'zh-CN'?: string };
  category: string;
  group: string;
  style: string;
  feel: string[];
  seconds: number;
  /** Made to repeat without a gap. */
  loop?: boolean;
}

/** `POST <cloud>/functions/v1/audio-library` with the user's session. */
export interface SoundLibraryCloudCatalog {
  /** Changes whenever the list changes. */
  version: string;
  /** An https address ending in `/`; a file is `${baseUrl}${file}`. */
  baseUrl: string;
  music: SoundLibraryCloudTrack[];
  sounds: SoundLibraryCloudSound[];
  vocabulary: SoundLibraryVocabulary;
}

// --- The daemon's API: `GET /api/sound-library` and `POST /api/sound-library/add`.

/** One track or sound, the same shape for both kinds. */
export interface SoundLibraryItem {
  id: string;
  kind: SoundLibraryKind;
  title: string;
  titleZh: string | null;
  /** Music: the kind of game it suits. Sound effects: how it is made. */
  style: string;
  /** Music only. */
  genre?: string;
  /** Sound effects only. */
  category?: string;
  /** Sound effects only. */
  group?: string;
  /** A track's moods or a sound effect's feel. */
  feel: string[];
  /** Music only. */
  bpm?: number;
  seconds: number;
  /** A sound effect made to repeat without a gap. Music is full length, not cut into loops. */
  loop: boolean;
  /** The public MP3, for listening before adding. */
  url: string;
}

/**
 * Why there is nothing to search or nothing was added. None of these is a failure of the request:
 * `signed-out` asks the user to sign in, `not-configured` is a build without OpenPixo Cloud, and
 * `unavailable` means the list could not be read just now.
 */
export const SOUND_LIBRARY_NOTICES = ['signed-out', 'not-configured', 'unavailable'] as const;
export type SoundLibraryNotice = (typeof SOUND_LIBRARY_NOTICES)[number];

export interface SoundLibrarySearchQuery {
  /** Words matched against the titles (both languages), the id and every filter value. */
  q?: string;
  kind?: SoundLibraryKind;
  style?: string;
  /** Music only. */
  genre?: string;
  /** Sound effects only. */
  category?: string;
  /** Sound effects only. */
  group?: string;
  /** A sound effect's feel or a track's mood. */
  feel?: string;
  minSeconds?: number;
  maxSeconds?: number;
  /** Only sound effects made to loop. */
  loop?: boolean;
  /** Default 50, at most {@link SOUND_LIBRARY_MAX_LIMIT}. */
  limit?: number;
  offset?: number;
}

export interface SoundLibrarySearchResponse {
  signedIn: boolean;
  /** Null when the list was read; otherwise why there is nothing, or why it may be old. */
  notice: SoundLibraryNotice | null;
  /** The same notice in words, for the CLI and agents; null when there is none. */
  message: string | null;
  /** Matches before `limit` and `offset`. */
  total: number;
  items: SoundLibraryItem[];
  /** Null until a list has been read once. */
  vocabulary: SoundLibraryVocabulary | null;
  /** When the list was last read from the cloud; null before the first time. */
  syncedAt: string | null;
}

export interface SoundLibraryAddRequest {
  projectId: string;
  /** Library ids, at most {@link SOUND_LIBRARY_MAX_ADD}. */
  ids: string[];
  /** Project-relative folder for every file; omitted, each kind goes to the engine's usual audio folder. */
  folder?: string;
}

export interface SoundLibraryAddedFile {
  id: string;
  kind: SoundLibraryKind;
  title: string;
  /** Project-relative path of the MP3. */
  path: string;
  /** Project-relative path of the record beside it (`sound-library.json`). */
  record: string;
  /** The file was already there from an earlier add and was left as it was. */
  alreadyPresent: boolean;
  seconds: number;
  loop: boolean;
}

/** A file of a free library that did not arrive, and why. */
export interface FreeLibraryFailedFile {
  id: string;
  title: string;
  message: string;
}

export interface SoundLibraryAddResponse {
  projectId: string;
  signedIn: boolean;
  /** `signed-out` (nothing added) or null. */
  notice: SoundLibraryNotice | null;
  message: string | null;
  added: SoundLibraryAddedFile[];
  /** What did not arrive while the rest did. An `add` that brings nothing answers with an error instead. */
  failed: FreeLibraryFailedFile[];
  /** Say this when the files are used in a release; see {@link SOUND_LIBRARY_TERMS_NOTE}. */
  termsNote: string;
}

/** One entry of a folder's `sound-library.json`, which says where each file came from. */
export interface SoundLibraryRecordEntry {
  id: string;
  kind: SoundLibraryKind;
  title: string;
  titleZh: string | null;
  /** The file's name in this folder. */
  file: string;
  /** Where it was downloaded from. */
  source: string;
  /** Music only: the tempo the library gives. `pixo sound beats` finds where the beats really are. */
  bpm?: number;
  addedAt: string;
}

export interface SoundLibraryRecord {
  schema: 1;
  library: 'OpenPixo sound library';
  terms: string;
  files: SoundLibraryRecordEntry[];
}
