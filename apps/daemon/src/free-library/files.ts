import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateProjectPath } from '../projects.js';

/** Downloads from a free library, and the files and records it leaves in a game. */

export type FreeLibraryFetch = (url: string, init: RequestInit) => Promise<Response>;

const DOWNLOAD_TIMEOUT_MS = 60_000;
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

/** The file at `url`. Throws an `Error` whose message says what went wrong, for the caller to put a name to. */
export async function downloadFile(url: string, options: { fetch?: FreeLibraryFetch | undefined; accept: string; maxBytes: number }): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), headers: { Accept: options.accept },
    });
  } catch { throw new Error('the library did not answer.'); }
  if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`the library answered ${response.status}.`); }
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (declared > options.maxBytes) { await response.body?.cancel().catch(() => {}); throw new Error('the file is too large.'); }
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await response.arrayBuffer()); } catch { throw new Error('the download stopped before the end.'); }
  if (bytes.byteLength > options.maxBytes) throw new Error('the file is too large.');
  return bytes;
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
