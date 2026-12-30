import {
  SOUND_LIBRARY_MAX_LIMIT, SOUND_LIBRARY_TERMS_NOTE, type EngineProfile, type SoundLibraryAddedFile, type SoundLibraryItem,
  type SoundLibraryKind, type SoundLibraryNotice, type SoundLibraryRecord, type SoundLibraryRecordEntry, type SoundLibrarySearchQuery,
  type SoundLibrarySearchResponse, type SoundLibraryVocabulary, type FreeLibraryFailedFile,
} from '@openpixo/contracts';
import { downloadFile, fileExists, LibraryFileError, loadEach, mergedRecordEntries, nothingArrived, sourceFolder, writeAtomic, type FreeLibraryFetch } from '../free-library/files.js';
import { FreeLibraryList, type FreeLibraryAccount } from '../free-library/list.js';
import { soundLibraryFolder } from './folders.js';
import { parseSoundLibraryCatalog, type ParsedSoundLibrary } from './wire.js';

/**
 * OpenPixo's free sound library in the daemon (docs/sound-library.md). The list comes from the cloud
 * to a signed-in account and is kept in `<data>/sound-library/catalog.json`, so a later daemon can
 * search it at once and a signed-out user still sees what is there. Adding a file needs a session,
 * as on the website. Files are downloaded from the address the list gives, checked, and written to
 * the game's audio folder beside `sound-library.json`, which says where each one came from.
 */

export interface SoundLibraryAccount extends FreeLibraryAccount {
  /** The cloud's `audio-library` answer, unparsed. Throws `AccountError` like every cloud call. */
  audioLibrary(): Promise<unknown>;
}

export class SoundLibraryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const DEFAULT_LIMIT = 50;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const SOUND_LIBRARY_RECORD = 'sound-library.json';

export const SOUND_LIBRARY_MESSAGES: Record<SoundLibraryNotice, string> = {
  'signed-out': 'Sign in to OpenPixo to use the free sound library: Settings → Account in the app, or `pixo account login`. Nothing was downloaded.',
  'not-configured': 'This build of OpenPixo has no cloud account, so the sound library is not available.',
  unavailable: 'The sound library could not be reached just now. Try again in a few minutes.',
};

/** Lowercase words, so "Rain  ROOF" and "rain roof" search alike. */
function words(value: string): string[] {
  return value.toLowerCase().split(/[\s,，、]+/u).filter(Boolean);
}

function isMp3(bytes: Uint8Array): boolean {
  // An ID3 tag, or an MPEG audio frame sync (eleven set bits).
  return (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33)
    || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0);
}

/** A project-relative folder for added files: inside the game, and not build output. */
export function soundLibraryTargetFolder(raw: string): string {
  const target = sourceFolder(raw);
  if ('folder' in target) return target.folder;
  throw new SoundLibraryError(400, target.refused === 'outside' ? `"${raw}" is not a folder inside the game.`
    : `"${raw}" is build output or an engine cache; choose the folder the game's source audio lives in.`);
}

/**
 * Refuses a filter value the library does not have, and names the ones it does. An empty list would read
 * as "the library has nothing like this", and a game would ship without music.
 */
function requireKnownFilters(vocabulary: SoundLibraryVocabulary, query: SoundLibrarySearchQuery): void {
  const { music, sfx } = vocabulary;
  const known = {
    style: { music: music.styles, sfx: sfx.styles },
    genre: { music: music.genres, sfx: [] },
    category: { music: [], sfx: sfx.categories },
    group: { music: [], sfx: sfx.groups },
    feel: { music: music.moods, sfx: sfx.feels },
  } satisfies Record<string, Record<SoundLibraryKind, { key: string }[]>>;
  for (const name of ['style', 'genre', 'category', 'group', 'feel'] as const) {
    const value = query[name];
    if (!value) continue;
    const lists = known[name];
    const keys = [...new Set((query.kind ? lists[query.kind] : [...lists.music, ...lists.sfx]).map(label => label.key))];
    if (keys.includes(value)) continue;
    const flag = name === 'feel' && query.kind === 'music' ? 'mood' : name;
    throw new SoundLibraryError(400, keys.length
      ? `The library has no ${query.kind ? `${query.kind} ` : ''}${flag} "${value}". Choose from: ${keys.join(', ')}. Or search by words, without filters.`
      : `${query.kind === 'music' ? 'Music' : 'Sound effects'} cannot be filtered by ${flag}. \`pixo sound filters\` lists what can.`);
  }
}

export class SoundLibraryService {
  private readonly list: FreeLibraryList<ParsedSoundLibrary>;

  constructor(private readonly options: {
    dir: string;
    account: SoundLibraryAccount;
    fetch?: FreeLibraryFetch;
    now?: () => Date;
    /** Waits between two tries of a download. */
    pause?: (ms: number) => Promise<void>;
  }) {
    this.list = new FreeLibraryList({
      dir: options.dir, account: options.account, now: () => this.now(),
      read: async () => parseSoundLibraryCatalog(await options.account.audioLibrary()),
      usable: kept => Array.isArray(kept.items) && Boolean(kept.vocabulary),
    });
  }

  private now(): Date { return this.options.now?.() ?? new Date(); }

  async search(query: SoundLibrarySearchQuery): Promise<SoundLibrarySearchResponse> {
    const notice = await this.list.fresh();
    const signedIn = notice !== 'signed-out' && notice !== 'not-configured';
    const cache = notice === 'not-configured' ? null : this.list.current;
    if (cache) requireKnownFilters(cache.vocabulary, query);
    const matches = cache ? this.match(cache, query) : [];
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.min(SOUND_LIBRARY_MAX_LIMIT, Math.max(1, query.limit ?? DEFAULT_LIMIT));
    return {
      signedIn,
      notice,
      message: notice ? SOUND_LIBRARY_MESSAGES[notice] : null,
      total: matches.length,
      items: matches.slice(offset, offset + limit),
      vocabulary: cache?.vocabulary ?? null,
      syncedAt: cache?.syncedAt ?? null,
    };
  }

  private match(cache: ParsedSoundLibrary, query: SoundLibrarySearchQuery): SoundLibraryItem[] {
    const labelText = this.labelIndex(cache.vocabulary);
    const terms = query.q ? words(query.q) : [];
    return cache.items.filter(item => {
      if (query.kind && item.kind !== query.kind) return false;
      if (query.style && item.style !== query.style) return false;
      if (query.genre && item.genre !== query.genre) return false;
      if (query.category && item.category !== query.category) return false;
      if (query.group && item.group !== query.group) return false;
      if (query.feel && !item.feel.includes(query.feel)) return false;
      if (query.minSeconds !== undefined && item.seconds < query.minSeconds) return false;
      if (query.maxSeconds !== undefined && item.seconds > query.maxSeconds) return false;
      if (query.loop && !item.loop) return false;
      if (!terms.length) return true;
      const haystack = [
        item.id, item.title, item.titleZh ?? '', item.kind,
        ...[`style:${item.kind}:${item.style}`, item.genre && `genre:${item.genre}`, item.category && `category:${item.category}`,
          item.group && item.category && `group:${item.category}/${item.group}`, ...item.feel.map(feel => `feel:${item.kind}:${feel}`)]
          .filter((entry): entry is string => Boolean(entry)).map(entry => labelText.get(entry) ?? entry.slice(entry.lastIndexOf(':') + 1)),
      ].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }

  /** Every filter value with both of its labels, so a search in either language finds it. */
  private labelIndex(vocabulary: SoundLibraryVocabulary): Map<string, string> {
    const index = new Map<string, string>();
    const put = (id: string, label: { key: string; en: string; zh: string }) => index.set(id, `${label.key} ${label.en} ${label.zh}`);
    for (const label of vocabulary.music.styles) put(`style:music:${label.key}`, label);
    for (const label of vocabulary.music.genres) put(`genre:${label.key}`, label);
    for (const label of vocabulary.music.moods) put(`feel:music:${label.key}`, label);
    for (const label of vocabulary.sfx.styles) put(`style:sfx:${label.key}`, label);
    for (const label of vocabulary.sfx.categories) put(`category:${label.key}`, label);
    for (const label of vocabulary.sfx.groups) put(`group:${label.category}/${label.key}`, label);
    for (const label of vocabulary.sfx.feels) put(`feel:sfx:${label.key}`, label);
    return index;
  }

  /**
   * Adds library files to a game. `resolvePath` turns a project-relative path into the absolute path to
   * write, through the project's own boundary checks. A sound that does not arrive is named in `failed`
   * and the others are added. When none arrives, it throws and the game stays as it was.
   */
  async add(input: {
    ids: readonly string[];
    folder?: string | undefined;
    engine: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined;
    resolvePath: (projectRelative: string) => Promise<string>;
  }): Promise<{ signedIn: boolean; notice: SoundLibraryNotice | null; message: string | null; added: SoundLibraryAddedFile[]; failed: FreeLibraryFailedFile[] }> {
    const folder = input.folder === undefined ? undefined : soundLibraryTargetFolder(input.folder);
    const notice = await this.list.fresh();
    if (notice === 'signed-out' || notice === 'not-configured') {
      return { signedIn: false, notice, message: SOUND_LIBRARY_MESSAGES[notice], added: [], failed: [] };
    }
    const cache = this.list.current;
    if (!cache) throw new SoundLibraryError(503, SOUND_LIBRARY_MESSAGES.unavailable);
    const byId = new Map(cache.items.map(item => [item.id, item]));
    const items = [...new Set(input.ids)].map(id => {
      const item = byId.get(id);
      if (!item) throw new SoundLibraryError(404, `No sound with the id ${id} in the library. Search with \`pixo sound search\` for ids.`);
      return item;
    });

    const planned = await Promise.all(items.map(async item => {
      const target = folder ?? soundLibraryFolder(input.engine, item.kind);
      const relative = `${target}/${item.id}.mp3`;
      const file = await input.resolvePath(relative).catch(() => { throw new SoundLibraryError(400, `${target} is not a folder inside the game.`); });
      const record = await input.resolvePath(`${target}/${SOUND_LIBRARY_RECORD}`).catch(() => { throw new SoundLibraryError(400, `${target} is not a folder inside the game.`); });
      return { item, target, relative, file, record, present: await fileExists(file) };
    }));
    const { loaded: bodies, failed } = await loadEach(planned.filter(entry => !entry.present).map(entry => entry.item), item => this.download(item));
    if (failed.length === planned.length) throw new SoundLibraryError(502, nothingArrived(failed));

    const addedAt = this.now().toISOString();
    const records = new Map<string, { path: string; entries: SoundLibraryRecordEntry[] }>();
    const added: SoundLibraryAddedFile[] = [];
    for (const entry of planned) {
      const body = bodies.get(entry.item.id);
      if (!body && !entry.present) continue;
      if (body) await writeAtomic(entry.file, body);
      const record = records.get(entry.record) ?? { path: `${entry.target}/${SOUND_LIBRARY_RECORD}`, entries: [] };
      record.entries.push({ id: entry.item.id, kind: entry.item.kind, title: entry.item.title, titleZh: entry.item.titleZh,
        file: `${entry.item.id}.mp3`, source: entry.item.url, ...(entry.item.bpm ? { bpm: entry.item.bpm } : {}), addedAt });
      records.set(entry.record, record);
      added.push({ id: entry.item.id, kind: entry.item.kind, title: entry.item.title, path: entry.relative, record: record.path,
        alreadyPresent: entry.present, seconds: entry.item.seconds, loop: entry.item.loop });
    }
    for (const [file, { entries }] of records) await this.writeRecord(file, entries);
    return { signedIn: true, notice: null, message: null, added, failed };
  }

  private async download(item: SoundLibraryItem): Promise<Uint8Array> {
    const bytes = await downloadFile(item.url, { fetch: this.options.fetch, pause: this.options.pause, accept: 'audio/mpeg', maxBytes: MAX_FILE_BYTES });
    if (bytes.byteLength < 4 || !isMp3(bytes)) throw new LibraryFileError('the answer was not an MP3 file.');
    return bytes;
  }

  /** Merges into the folder's record: one entry per id, the newest kept, others left as they were. */
  private async writeRecord(file: string, entries: SoundLibraryRecordEntry[]): Promise<void> {
    const files = await mergedRecordEntries(file, entries);
    const record: SoundLibraryRecord = { schema: 1, library: 'OpenPixo sound library', terms: SOUND_LIBRARY_TERMS_NOTE, files };
    await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`);
  }
}
