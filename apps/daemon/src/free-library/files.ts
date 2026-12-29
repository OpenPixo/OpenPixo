import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { FreeLibraryFailedFile } from '@openpixo/contracts';
import { validateProjectPath } from '../projects.js';

/** Downloads from a free library, and the files and records it leaves in a game. */

export type FreeLibraryFetch = (url: string, init: RequestInit) => Promise<Response>;

const DOWNLOAD_TIMEOUT_MS = 60_000;
/** The waits before the second and the third try: a hiccup of the network is over by then. */
const TRY_AGAIN_AFTER_MS = [1_000, 4_000];
const AT_ONCE = 4;
/** Build output and engine caches: never a place for source assets. */
const BUILD_FOLDERS = new Set(['node_modules', 'dist', 'build', '.godot', 'library', 'temp', 'obj', 'intermediate', 'saved', 'binaries', '.git']);

export async function fileExists(file: string): Promise<boolean> {
  return stat(file).then(info => info.isFile(), () => false);
}

export async function writeAtomic(file: string, body: string | Uint8Array): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temp, body);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** A project-relative folder for added files, or why the named one cannot take them. */
export function sourceFolder(raw: string): { folder: string } | { refused: 'outside' | 'build' } {
  let folder: string;
  try { folder = validateProjectPath(raw.replace(/[\\/]+$/u, '')); } catch { return { refused: 'outside' }; }
  return folder.split('/').some(segment => BUILD_FOLDERS.has(segment.toLowerCase()) || segment === '..')
    ? { refused: 'build' } : { folder };
}

interface DownloadOptions {
  fetch?: FreeLibraryFetch | undefined;
  /** Waits between two tries. Tests pass one that does not. */
  pause?: ((ms: number) => Promise<void>) | undefined;
  accept: string;
  maxBytes: number;
}

/** One file of a library did not arrive, or is not what it should be. The message says why, for the caller to put a name to. */
export class LibraryFileError extends Error {
  constructor(message: string, readonly mayPass = false) { super(message); }
}

/**
 * The file at `url`, tried again after a failure that may pass. A server that kept us waiting for the
 * whole time limit is not asked again. Throws a {@link LibraryFileError}.
 */
export async function downloadFile(url: string, options: DownloadOptions): Promise<Uint8Array> {
  const pause = options.pause ?? (ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }));
  for (const wait of TRY_AGAIN_AFTER_MS) {
    try { return await downloadOnce(url, options); }
    catch (error) { if (!(error instanceof LibraryFileError) || !error.mayPass) throw error; }
    await pause(wait);
  }
  return downloadOnce(url, options);
}

const timedOut = (error: unknown) => error instanceof Error && error.name === 'TimeoutError';

async function downloadOnce(url: string, options: DownloadOptions): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), headers: { Accept: options.accept },
    });
  } catch (error) { throw new LibraryFileError('the library did not answer.', !timedOut(error)); }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new LibraryFileError(`the library answered ${response.status}.`, response.status >= 500 || response.status === 429 || response.status === 408); }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > options.maxBytes) { await response.body?.cancel().catch(() => {}); throw new LibraryFileError('the file is too large.'); }
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await response.arrayBuffer()); } catch (error) { throw new LibraryFileError('the download stopped before the end.', !timedOut(error)); }
  if (bytes.byteLength > options.maxBytes) throw new LibraryFileError('the file is too large.');
  return bytes;
}

/** Runs `load` for every item, a few at a time. A file that does not arrive is named instead of ending the others. */
export async function loadEach<T extends { id: string; title: string }, R>(items: readonly T[], load: (item: T) => Promise<R>): Promise<{ loaded: Map<string, R>; failed: FreeLibraryFailedFile[] }> {
  const results: Array<{ value: R } | { message: string }> = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      results[at] = await load(items[at]!).then(value => ({ value }), error => {
        if (error instanceof LibraryFileError) return { message: error.message };
        throw error;
      });
    }
  }));
  const loaded = new Map<string, R>(), failed: FreeLibraryFailedFile[] = [];
  items.forEach(({ id, title }, at) => {
    const result = results[at]!;
    if ('value' in result) loaded.set(id, result.value); else failed.push({ id, title, message: result.message });
  });
  return { loaded, failed };
}

/** Why an `add` that brought nothing failed. */
export function nothingArrived(failed: readonly FreeLibraryFailedFile[]): string {
  const { id, title, message } = failed[0]!;
  return failed.length === 1 ? `${title} (${id}) could not be downloaded: ${message}`
    : `None of these ${failed.length} files could be downloaded. ${title} (${id}): ${message}`;
}

/** The entries of a folder's record with `entries` merged in: one per id, the newest kept, others left as they were. */
export async function mergedRecordEntries<T extends { id: string; addedAt: string }>(file: string, entries: readonly T[]): Promise<T[]> {
  let files: T[] = [];
  try {
    const existing = JSON.parse(await readFile(file, 'utf8')) as { files?: unknown };
    if (Array.isArray(existing.files)) files = (existing.files as T[]).filter(entry => entry && typeof entry.id === 'string');
  } catch { /* a missing or unreadable record is written anew */ }
  for (const entry of entries) {
    const index = files.findIndex(existing => existing.id === entry.id);
    if (index >= 0) files[index] = { ...entry, addedAt: files[index]!.addedAt ?? entry.addedAt };
    else files.push(entry);
  }
  return files;
}
