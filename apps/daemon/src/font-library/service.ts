import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  FONT_LIBRARY_LICENSE_NOTE, FONT_LIBRARY_MAX_MISSING, type EngineProfile, type FontLibraryAddedFont, type FontLibraryItem,
  type FontLibraryNotice, type FontLibraryRecord, type FontLibraryRecordEntry, type FontLibrarySearchQuery, type FontLibrarySearchResponse, type FreeLibraryFailedFile,
} from '@openpixo/contracts';
import { downloadFile, fileExists, LibraryFileError, loadEach, mergedRecordEntries, nothingArrived, sourceFolder, writeAtomic, type FreeLibraryFetch } from '../free-library/files.js';
import { FreeLibraryList, type FreeLibraryAccount } from '../free-library/list.js';
import { isFontFile, missingCharacters } from './characters.js';
import { fontLibraryFolder } from './folders.js';
import { FONT_LIBRARY_MAX_BYTES, parseFontLibraryCatalog, type FontLibraryEntry, type ParsedFontLibrary } from './wire.js';

/**
 * OpenPixo's free font library in the daemon (docs/font-library.md). It works like the sound library:
 * the list comes from the cloud to a signed-in account, and a font is downloaded from the address the
 * list gives, checked and written to the game's font folder. Its licence always goes with it, because
 * the licence is what lets the game ship the font.
 */

export interface FontLibraryAccount extends FreeLibraryAccount {
  /** The cloud's `font-library` answer, unparsed. Throws `AccountError` like every cloud call. */
  fontLibrary(): Promise<unknown>;
}

export class FontLibraryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const MAX_LICENSE_BYTES = 256 * 1024;
export const FONT_LIBRARY_RECORD = 'font-library.json';

export const FONT_LIBRARY_MESSAGES: Record<FontLibraryNotice, string> = {
  'signed-out': 'Sign in to OpenPixo to use its free fonts: Settings → Account in the app, or `pixo account login`. Nothing was downloaded.',
  'not-configured': 'This build of OpenPixo has no cloud account, so its free fonts are not available.',
  unavailable: 'The free fonts could not be reached just now. Try again in a few minutes.',
};

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function item({ url: _url, sha256: _sha256, licenseUrl: _licenseUrl, licenseSha256: _licenseSha256, ...shown }: FontLibraryEntry): FontLibraryItem {
  return shown;
}

function targetFolder(raw: string): string {
  const target = sourceFolder(raw);
  if ('folder' in target) return target.folder;
  throw new FontLibraryError(400, target.refused === 'outside' ? `"${raw}" is not a folder inside the game.`
    : `"${raw}" is build output or an engine cache; choose the folder the game's fonts live in.`);
}

const LANGUAGE_WORDS = { zh: 'zh chinese 中文', en: 'en english latin 英文' } as const;

/**
 * The font a caller named: by id, or by style, which stands for its first font that suits the text. An
 * English text gets an English font where the style has one: a Chinese font can draw it too, but is
 * fifty times the size and its Latin letters are an extra. A miss lists the library.
 */
function pick(library: ParsedFontLibrary, name: string, text: string | undefined): FontLibraryEntry {
  const byId = library.fonts.find(font => font.id === name);
  if (byId) return byId;
  const ofStyle = library.fonts.filter(font => font.style === name);
  const chinese = text?.trim() ? /\p{Script=Han}/u.test(text) : undefined;
  if (chinese && ofStyle.length && !ofStyle.some(font => font.language === 'zh')) {
    const styles = [...new Set(library.fonts.filter(font => font.language === 'zh').map(font => font.style))];
    throw new FontLibraryError(404, `The ${name} fonts draw no Chinese, and the text has some. Styles with Chinese: ${styles.join(', ')}. For the English words alone, give only those as the text.`);
  }
  const found = (chinese === undefined ? undefined : ofStyle.find(font => font.language === (chinese ? 'zh' : 'en'))) ?? ofStyle[0];
  if (found) return found;
  throw new FontLibraryError(404, `No font or style named "${name}" in the library. It has: ${
    library.fonts.map(font => `${font.id} (${font.style}${font.language === 'en' ? ', English only' : ''})`).join(', ')}.`);
}

export class FontLibraryService {
  private readonly list: FreeLibraryList<ParsedFontLibrary>;

  constructor(private readonly options: {
    dir: string;
    account: FontLibraryAccount;
    fetch?: FreeLibraryFetch;
    now?: () => Date;
    /** Waits between two tries of a download. */
    pause?: (ms: number) => Promise<void>;
  }) {
    this.list = new FreeLibraryList({
      dir: options.dir, account: options.account, now: () => this.now(),
      read: async () => parseFontLibraryCatalog(await options.account.fontLibrary()),
      usable: kept => Array.isArray(kept.fonts) && Array.isArray(kept.styles),
    });
  }

  private now(): Date { return this.options.now?.() ?? new Date(); }

  async search(query: FontLibrarySearchQuery): Promise<FontLibrarySearchResponse> {
    const notice = await this.list.fresh();
    const library = notice === 'not-configured' ? null : this.list.current;
    if (library && query.style && !library.styles.some(style => style.key === query.style)) {
      throw new FontLibraryError(400, `The library has no style "${query.style}". Choose from: ${library.styles.map(style => style.key).join(', ')}.`);
    }
    const terms = (query.q ?? '').toLowerCase().split(/[\s,，、]+/u).filter(Boolean);
    const labels = new Map(library?.styles.map(style => [style.key, `${style.key} ${style.en} ${style.zh}`]));
    const fonts = (library?.fonts ?? []).filter(font => {
      if (query.style && font.style !== query.style) return false;
      if (query.language && font.language !== query.language) return false;
      const haystack = [font.id, font.title, font.titleZh ?? '', font.family, LANGUAGE_WORDS[font.language], labels.get(font.style) ?? font.style].join(' ').toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
    return {
      signedIn: notice !== 'signed-out' && notice !== 'not-configured',
      notice,
      message: notice ? FONT_LIBRARY_MESSAGES[notice] : null,
      fonts: fonts.map(item),
      styles: library?.styles ?? [],
      syncedAt: library ? this.list.current!.syncedAt : null,
    };
  }

  /**
   * Adds fonts to a game. `resolvePath` turns a project-relative path into the absolute path to write,
   * through the project's own boundary checks. A font whose file or licence does not arrive is named in
   * `failed` and the others are added. When none arrives, it throws and the game stays as it was.
   */
  async add(input: {
    fonts: readonly string[];
    folder?: string | undefined;
    text?: string | undefined;
    engine: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined;
    resolvePath: (projectRelative: string) => Promise<string>;
  }): Promise<{ signedIn: boolean; notice: FontLibraryNotice | null; message: string | null; added: FontLibraryAddedFont[]; failed: FreeLibraryFailedFile[] }> {
    const target = input.folder === undefined ? fontLibraryFolder(input.engine) : targetFolder(input.folder);
    const notice = await this.list.fresh();
    if (notice === 'signed-out' || notice === 'not-configured') {
      return { signedIn: false, notice, message: FONT_LIBRARY_MESSAGES[notice], added: [], failed: [] };
    }
    const library = this.list.current;
    if (!library) throw new FontLibraryError(503, FONT_LIBRARY_MESSAGES.unavailable);
    const chosen = [...new Set(input.fonts.map(name => pick(library, name, input.text)))];
    const inGame = (relative: string) => input.resolvePath(relative)
      .catch(() => { throw new FontLibraryError(400, `${target} is not a folder inside the game.`); });

    const { loaded, failed } = await loadEach(chosen, async font => {
      const path = `${target}/${font.id}.${font.format}`;
      const license = `${target}/${font.id}-LICENSE.txt`;
      const file = await inGame(path);
      const licenseFile = await inGame(license);
      const present = await fileExists(file);
      const bytes = present ? await readFile(file) : await this.download(font, 'font');
      const missing = input.text === undefined ? null : missingCharacters(bytes, input.text);
      if (input.text !== undefined && !missing) throw new FontLibraryError(present ? 400 : 502, `${path} is not a font file that can be checked.`);
      return { font, path, license, file, licenseFile, present, bytes, missing,
        licenseBytes: await fileExists(licenseFile) ? null : await this.download(font, 'licence') };
    });
    if (!loaded.size) throw new FontLibraryError(502, nothingArrived(failed));
    const recordPath = `${target}/${FONT_LIBRARY_RECORD}`;
    const recordFile = await inGame(recordPath);

    const addedAt = this.now().toISOString();
    const entries: FontLibraryRecordEntry[] = [];
    const added: FontLibraryAddedFont[] = [];
    for (const { font, missing, ...entry } of loaded.values()) {
      // The licence first: a font never stands in a game without it.
      if (entry.licenseBytes) await writeAtomic(entry.licenseFile, entry.licenseBytes);
      if (!entry.present) await writeAtomic(entry.file, entry.bytes);
      entries.push({ id: font.id, title: font.title, titleZh: font.titleZh, family: font.family, file: `${font.id}.${font.format}`,
        licenseFile: `${font.id}-LICENSE.txt`, license: font.license, source: font.url, sha256: font.sha256, addedAt });
      added.push({ id: font.id, title: font.title, family: font.family, style: font.style, language: font.language, weight: font.weight, body: font.body,
        ...(font.pixelSize === undefined ? {} : { pixelSize: font.pixelSize }), path: entry.path, license: entry.license, record: recordPath,
        alreadyPresent: entry.present, bytes: entry.bytes.byteLength,
        missing: missing && missing.slice(0, FONT_LIBRARY_MAX_MISSING).join(''), missingCount: missing?.length ?? 0 });
    }
    const record: FontLibraryRecord = { schema: 1, library: 'OpenPixo font library', license: FONT_LIBRARY_LICENSE_NOTE,
      files: await mergedRecordEntries(recordFile, entries) };
    await writeAtomic(recordFile, `${JSON.stringify(record, null, 2)}\n`);
    return { signedIn: true, notice: null, message: null, added, failed };
  }

  private async download(font: FontLibraryEntry, what: 'font' | 'licence'): Promise<Uint8Array> {
    const isFont = what === 'font';
    const bytes = await downloadFile(isFont ? font.url : font.licenseUrl, { fetch: this.options.fetch, pause: this.options.pause,
      accept: isFont ? 'font/ttf, font/otf, application/octet-stream' : 'text/plain', maxBytes: isFont ? FONT_LIBRARY_MAX_BYTES : MAX_LICENSE_BYTES });
    if (sha256(bytes) !== (isFont ? font.sha256 : font.licenseSha256)) throw new LibraryFileError('the file is not the one the library lists.');
    if (isFont && !isFontFile(bytes)) throw new LibraryFileError('the answer was not a font file.');
    return bytes;
  }
}
