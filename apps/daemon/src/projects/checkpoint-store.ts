import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { RESERVED_PROJECT_FILE_SEGMENTS } from '../project-reserved-paths.js';
import { PACKAGE_STORE_DIR_NAMES } from '../project-ignored-dirs.js';

/**
 * A project that is not its own Git repository keeps its checkpoints in a
 * private Git directory under the daemon data root, with the project folder as
 * the work tree. Nothing is written into the user's folder, so this needs no
 * opt-in: an empty new project, an imported folder and a folder inside someone
 * else's repository all get a change record from their first run.
 *
 * Automatic means it must stay cheap. Dependency and engine output never enter
 * the store, and a project too large to hash on every run reports
 * `project_too_large` instead of stalling each run's start.
 */
export interface CheckpointStore {
  dir: string;
  limits?: CheckpointStoreLimits;
}

export interface CheckpointStoreLimits {
  maxFiles: number;
  maxBytes: number;
}

const DEFAULT_LIMITS: CheckpointStoreLimits = { maxFiles: 30_000, maxBytes: 2 * 1024 ** 3 };
/** An untracked file over this size is never read into a snapshot (see `NEVER_RECORDED_EXCLUSIONS` in checkpoints.ts). */
export const CHECKPOINT_MAX_UNTRACKED_FILE_BYTES = 50 * 1024 ** 2;
const MEASURE_TTL_MS = 30_000;

/** Skipped at any depth: dependencies, tool caches and OpenPixo's own staging. */
const EXCLUDED_ANYWHERE = [
  '.git', 'node_modules', '__pycache__', '.venv', 'venv', '.next', '.cache', '.tmp', '.gradle',
  '.godot', '.import', '.pixo', '.pixo-skills', ...RESERVED_PROJECT_FILE_SEGMENTS, ...PACKAGE_STORE_DIR_NAMES,
];
/** Skipped only at the project root: engine and build output whose names are common elsewhere. */
const EXCLUDED_AT_ROOT = [
  'Library', 'Temp', 'Obj', 'Logs', 'UserSettings', 'Build', 'Builds',
  'Binaries', 'Intermediate', 'Saved', 'DerivedDataCache', 'dist', 'dist-desktop', 'target', 'coverage',
];

export function checkpointStoreDir(dataRoot: string, projectId: string): string {
  return path.join(dataRoot, 'checkpoint-stores', projectId);
}

export function checkpointStore(dataRoot: string, projectId: string): CheckpointStore {
  return { dir: checkpointStoreDir(dataRoot, projectId) };
}

export async function removeCheckpointStore(dataRoot: string, projectId: string): Promise<void> {
  await rm(checkpointStoreDir(dataRoot, projectId), { recursive: true, force: true });
}

/** The store's `info/exclude`. A project's own `.gitignore` still applies on top. */
export function checkpointStoreExcludes(): string {
  return `${[...EXCLUDED_ANYWHERE.map(name => `${name}/`), ...EXCLUDED_AT_ROOT.map(name => `/${name}/`)].join('\n')}\n`;
}

const measured = new Map<string, { at: number; over: boolean }>();

/** Whether what a snapshot would record exceeds the limits, counted exactly. See `exceedsCheckpointStoreLimits`. */
export type RecordedFilesExceed = (limits: CheckpointStoreLimits) => Promise<boolean>;

/**
 * Whether the files a store would record exceed its limits. The limits apply to what a snapshot
 * records, not to the folder: an ignored 2 GB export is never read, so it must not take a game's
 * checkpoints away. A quick walk first bounds that from above and stops at the first excess; only
 * a folder over the bound is counted exactly, by `recordedExceed`, with the project's ignore rules.
 */
export async function exceedsCheckpointStoreLimits(folder: string, limits: CheckpointStoreLimits = DEFAULT_LIMITS,
  recordedExceed?: RecordedFilesExceed): Promise<boolean> {
  const key = `${folder}\0${limits.maxFiles}\0${limits.maxBytes}`;
  const cached = measured.get(key);
  if (cached && Date.now() - cached.at < MEASURE_TTL_MS) return cached.over;
  let over = await measureUpperBound(folder, limits);
  if (over && recordedExceed) over = await recordedExceed(limits);
  measured.set(key, { at: Date.now(), over });
  return over;
}

/**
 * Counts at least every file a snapshot records. Without the project's ignore rules it may count
 * more; it leaves out only what a store never records whatever those rules say: the excluded
 * folders and any file over `CHECKPOINT_MAX_UNTRACKED_FILE_BYTES` (a store tracks nothing).
 */
async function measureUpperBound(root: string, limits: CheckpointStoreLimits): Promise<boolean> {
  const anywhere = new Set(EXCLUDED_ANYWHERE.map(name => name.toLowerCase()));
  const atRoot = new Set(EXCLUDED_AT_ROOT.map(name => name.toLowerCase()));
  let files = 0;
  let bytes = 0;
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop()!;
    let entries;
    try { entries = await readdir(directory, { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      const name = entry.name.toLowerCase();
      if (entry.isDirectory()) {
        if (anywhere.has(name) || (directory === root && atRoot.has(name))) continue;
        pending.push(path.join(directory, entry.name));
      } else if (entry.isFile()) {
        let size;
        try { size = (await stat(path.join(directory, entry.name))).size; }
        catch { continue; }
        if (size > CHECKPOINT_MAX_UNTRACKED_FILE_BYTES) continue;
        files += 1;
        if (files > limits.maxFiles) return true;
        bytes += size;
        if (bytes > limits.maxBytes) return true;
      }
    }
  }
  return false;
}
