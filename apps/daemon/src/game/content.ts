import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  GAME_CONTENT_PATH, createGameContent, isGameContentDocument, previewGameContent, validateGameContent,
  type GameContentRequest, type GameContentResponse,
} from '@openpixo/contracts';
import type { CheckpointStore } from '../projects/checkpoint-store.js';
import { CheckpointError, ProjectCheckpoints } from '../projects/checkpoints.js';

const MAX_BYTES = 2 * 1024 * 1024;
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';
const conflict = () => new GameContentError(409, 'CONTENT_FILE_CHANGED', 'The content file changed. Reload it before saving.');
const unsafe = () => new GameContentError(403, 'CONTENT_UNSAFE_PATH', 'The content file must be a regular file inside this project.');
const oversized = () => new GameContentError(413, 'CONTENT_TOO_LARGE', 'The content file exceeds 2 MiB.');

export class GameContentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

/** A fixed path. Never follow a linked source folder or an indirect data file. */
async function readSource(root: string): Promise<{ bytes: Buffer; mode: number } | null> {
  const file = path.join(root, GAME_CONTENT_PATH);
  const dir = path.dirname(file);
  try {
    if (!(await lstat(dir)).isDirectory() || await realpath(dir) !== dir) throw unsafe();
    const info = await lstat(file);
    if (!info.isFile() || info.nlink > 1) throw unsafe();
    if (info.size > MAX_BYTES) throw oversized();
    const bytes = await readFile(file);
    if (bytes.length > MAX_BYTES) throw oversized();
    return { bytes, mode: info.mode };
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

export async function readGameContent(projectDir: string): Promise<GameContentResponse> {
  const root = await realpath(projectDir).catch(error => {
    if (missing(error)) return null;
    throw error;
  });
  const source = root && await readSource(root);
  if (!source) return { document: createGameContent(), fileHash: null, issues: [] };
  let document: unknown;
  try { document = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.bytes)); }
  catch { throw new GameContentError(422, 'CONTENT_INVALID_DOCUMENT', `Invalid JSON in ${GAME_CONTENT_PATH}. Repair the file before saving.`); }
  if (!isGameContentDocument(document)) {
    throw new GameContentError(422, 'CONTENT_INVALID_DOCUMENT', `Unsupported content format in ${GAME_CONTENT_PATH}.`);
  }
  return { document, fileHash: hash(source.bytes), issues: validateGameContent(document) };
}

const writes = new Map<string, Promise<GameContentResponse>>();

/** Preview requests never touch project files. Serialize actual edits by physical project folder. */
export async function applyGameContent(projectDir: string, request: GameContentRequest, store: CheckpointStore): Promise<GameContentResponse> {
  if (request.action === 'replace' && request.fileHash === undefined) {
    throw new GameContentError(400, 'CONTENT_HASH_REQUIRED', 'Supply the original fileHash, or null for a new file.');
  }
  const result = previewGameContent(request);
  if (request.action !== 'replace' || result.issues.length) return result;
  const text = JSON.stringify(result.document, null, 2) + '\n';
  if (Buffer.byteLength(text) > MAX_BYTES) throw oversized();
  const root = await realpath(projectDir).catch(error => {
    if (missing(error)) throw new GameContentError(409, 'CONTENT_NO_PROJECT', 'Create the game folder before saving content.');
    throw error;
  });
  const current = writes.get(root);
  const pending = (current ?? Promise.resolve()).catch(() => {}).then(async () => {
    const source = await readGameContent(root);
    if (source.fileHash !== request.fileHash) throw conflict();
    const nextHash = hash(text);
    if (source.fileHash === nextHash) return source;
    let checkpointId: string | undefined;
    try {
      const checkpoints = new ProjectCheckpoints(root, undefined, store);
      checkpointId = (await checkpoints.snapshot({ summary: `Edit ${GAME_CONTENT_PATH}` }))?.id;
    } catch (error) {
      // Match Tune when Git is unavailable. A failed snapshot on an enabled project aborts the save.
      if (!(error instanceof CheckpointError && error.code === 'CHECKPOINT_UNAVAILABLE' && error.message === 'git_unavailable')) {
        throw new GameContentError(409, 'CONTENT_CHECKPOINT_FAILED', 'The checkpoint failed. No game content was changed.');
      }
    }
    const file = path.join(root, GAME_CONTENT_PATH);
    const dir = path.dirname(file);
    await mkdir(dir, { recursive: true });
    const revision = await readSource(root);
    if ((revision ? hash(revision.bytes) : null) !== source.fileHash) throw conflict();
    const temp = path.join(dir, `.pixo-content-${randomUUID()}.tmp`);
    await writeFile(temp, text, { flag: 'wx', mode: revision?.mode ?? 0o644 });
    try {
      const latest = await readSource(root);
      if ((latest ? hash(latest.bytes) : null) !== source.fileHash) throw conflict();
      if (latest) await rename(temp, file);
      else await link(temp, file).catch(error => {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw conflict();
        throw error;
      });
    } finally { await unlink(temp).catch(() => {}); }
    return { ...result, fileHash: nextHash, ...(checkpointId ? { checkpointId } : {}) };
  });
  writes.set(root, pending);
  try { return await pending; } finally { if (writes.get(root) === pending) writes.delete(root); }
}
