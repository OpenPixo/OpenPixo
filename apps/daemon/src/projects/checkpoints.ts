import { DEVICE_NAME_EXCLUSIONS, initializeProjectGit, runProjectGit, runProjectGitBytes } from './git.js';
import { checkpointRelativePath, literalPathspec, parseUnifiedDiff, splitFileDiffs } from './checkpoint-diff.js';
import { CHECKPOINT_MAX_UNTRACKED_FILE_BYTES, checkpointStoreExcludes, exceedsCheckpointStoreLimits, type CheckpointStore, type CheckpointStoreLimits } from './checkpoint-store.js';
import { isReservedProjectFilePath, RESERVED_PROJECT_FILE_SEGMENTS } from '../project-reserved-paths.js';
import { isPackageStorePath, PACKAGE_STORE_DIR_NAMES } from '../project-ignored-dirs.js';
import { isPlanFilePath, OLD_PLAN_FILES_GLOB } from './plan-file-names.js';
import { reportedWriteKeys, writePathKey } from './run-file-writes.js';
import { starterSwapsSince } from './starter-swaps.js';
import { warnCheckpointFailureOnce } from './checkpoint-failure-log.js';
import { createHash, randomUUID } from 'node:crypto';
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CHECKPOINT_DIFF_LIMITS, GAME_PLAN_FILE } from '@openpixo/contracts';
import type {
  CheckpointDiffTarget,
  CheckpointFileChange,
  CheckpointFileSide,
  CheckpointOverlapFile,
  CheckpointRestoreScope,
  CheckpointRunOverlap,
  CheckpointUnavailableReason,
  GamePlanStarter,
  GetProjectCheckpointResponse,
  ListProjectCheckpointsResponse,
  ProjectCheckpoint,
  ProjectCheckpointFileDiff,
  RestoreProjectCheckpointResponse,
} from '@openpixo/contracts';

const REF_PREFIX = 'refs/openpixo/checkpoints/';
/**
 * The tree a run left behind, recorded at completion. A checkpoint's own tree
 * is the project when its run started; this is the other side of the run's
 * change, so a diff of a finished run never picks up later edits.
 */
const RESULT_REF_PREFIX = 'refs/openpixo/checkpoint-results/';
const MESSAGE_PREFIX = 'OpenPixo checkpoint ';
const RETENTION = 50;
const PRUNE_TIMEOUT_MS = 60_000;
/**
 * How old something must be before `tidy` deletes it, when nothing refers to it any more. In a
 * game's own repository that is Git's own two weeks, because the user, an editor or an agent may
 * be working there too. Only OpenPixo writes to a store.
 */
const TIDY_GRACE = { ownRepository: '2.weeks.ago', store: '1.day.ago' };
/** Beside the repository; its time is when `tidy` last began. */
const TIDY_FILE = 'openpixo-tidied';
const TIDY_INTERVAL_MS = 24 * 60 * 60_000;
const TIDY_TIMEOUT_MS = 5 * 60_000;
const locks = new Map<string, Promise<unknown>>();
const activeRuns = new Map<string, number>();
const tidying = new Map<string, AbortController>();

/**
 * A checkpoint describes the user's files, not OpenPixo's bookkeeping in the same
 * folder (`.file-versions`, reserved at any depth). So a run never reports that
 * bookkeeping as changed, and undoing a run never rewinds it.
 *
 * This holds for a store and for the project's own repository, and must not rely
 * on a store's `info/exclude`, which is written only when the store is created.
 * Checkpoints from before this rule keep those paths in their trees and frozen
 * lists, so everything read back from one is filtered too.
 *
 * Package stores (`.pnpm-store`) are left out the same way, at any depth. A
 * sandboxed pnpm install made one in a game whose .gitignore did not name it,
 * and the turn then reported 2,861 hash files as changed (B7, 2026-11-19).
 *
 * While the app keeps the plan of a game (`planKept`), the plan file at the root is left out too,
 * and the older ones moved aside for it. The app has the plan's own history and takes it back with
 * the game (`GamePlanKeeper.restored`), what was asked for included. In any other folder it is a
 * file like the rest. Each checkpoint says whether it left the file out (`planLeftOut`): not having
 * it then never means that a restore should delete it.
 */
const UNRECORDED_SEGMENTS = [...RESERVED_PROJECT_FILE_SEGMENTS, ...PACKAGE_STORE_DIR_NAMES];
const UNRECORDED_PATH_EXCLUSIONS = UNRECORDED_SEGMENTS.flatMap(name => [`:(exclude,glob)**/${name}`, `:(exclude,glob)**/${name}/**`]);
const PLAN_FILE_EXCLUSIONS = [`:(exclude,icase,literal)${GAME_PLAN_FILE}`, `:(exclude,icase,glob)${OLD_PLAN_FILES_GLOB}`, `:(exclude,icase,glob)${OLD_PLAN_FILES_GLOB}/**`];

function isUnrecordedPath(raw: unknown, planLeftOut: boolean): boolean {
  return isReservedProjectFilePath(raw) || isPackageStorePath(raw) || (planLeftOut && typeof raw === 'string' && isPlanFilePath(raw));
}

/**
 * OpenPixo's atomic writes (`publishFiles` in assets/ops/files.ts) stage `<file>.pixo-<uuid>.tmp<ext>`
 * and rename it into place. Such a file is never the user's, and it can vanish while `git add -A`
 * scans the folder, which fails the whole snapshot. An agent's run writes them all the time.
 */
const IN_FLIGHT_WRITE_EXCLUSIONS = [':(exclude,glob)**/*.pixo-*.tmp*'];

/**
 * Never read into a checkpoint, in a store or in a game's own repository, unless the project's own
 * index tracks it. A Godot game made from a template is its own repository, so the store's
 * `info/exclude` never applied to it (C23, 2026-11-21):
 * - the editor's import caches, rebuilt from the sources at any time;
 * - `*.tmp`, a file some program is still writing: a Godot export writes `<name>.pck<n>.tmp` and
 *   holds it locked, which failed every checkpoint taken during an export;
 * - `%SystemDrive%/` at the root, which Windows creates when a program the agent starts lacks that
 *   variable (C22), full of cache files another process holds open;
 * - files Git for Windows cannot read (`DEVICE_NAME_EXCLUSIONS`): one `nul` left a game without undo;
 * - any untracked file over `CHECKPOINT_MAX_UNTRACKED_FILE_BYTES`: an export (`.pck`, `.exe`),
 *   a capture, a build archive. Each new one went into the game's `.git` as another 110 MB object.
 */
const ENGINE_CACHE_SEGMENTS = ['.godot', '.import'];
const NEVER_RECORDED_EXCLUSIONS = [
  ...ENGINE_CACHE_SEGMENTS.flatMap(name => [`:(exclude,glob)**/${name}`, `:(exclude,glob)**/${name}/**`]),
  ':(exclude,glob)**/*.tmp', ':(exclude,glob)%SystemDrive%/**', ...DEVICE_NAME_EXCLUSIONS,
];
const SNAPSHOT_EXCLUSIONS = [...UNRECORDED_PATH_EXCLUSIONS, ...IN_FLIGHT_WRITE_EXCLUSIONS, ...NEVER_RECORDED_EXCLUSIONS];
export { CHECKPOINT_MAX_UNTRACKED_FILE_BYTES };

/**
 * The index of the last snapshot, kept beside the repository. Rebuilding the index from nothing
 * made Git read every untracked byte again on every snapshot and every Changes-view read: 2.3 GB
 * and ~25 s on a finished game, past the run hook's 20 s, and long enough to run into files the
 * agent, the engine or the OS were writing. Starting from this index Git only reads what changed.
 */
const STAT_CACHE_FILE = 'openpixo-stat-cache';
/** Reading a big game once, from nothing, is allowed to take this long. */
const STAT_CACHE_BUILD_TIMEOUT_MS = 10 * 60_000;
const statCacheBuilds = new Map<string, Promise<void>>();

const WORKING_TREE_READ_ATTEMPTS = 3;

/** Windows wants CRLF in these. An undo leaves them as Git writes them. */
const WINDOWS_SCRIPT = /\.(?:bat|cmd)$/iu;
/** A larger file is hardly text: its line endings are not looked at. */
const LINE_ENDINGS_MAX_BYTES = 5 * 1024 ** 2;

/** Git's own words when an index names an object the repository does not have. */
function namesMissingObject(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  return typeof stderr === 'string' && /invalid object|error building trees/u.test(stderr);
}

/** Git's own words when a file was rewritten, truncated or removed between its scan and its read. */
function fileChangedWhileRead(error: unknown): boolean {
  const stderr = (error as { stderr?: unknown } | null)?.stderr;
  return typeof stderr === 'string'
    && /short read while indexing|failed to insert into database|unable to index file|No such file or directory/u.test(stderr);
}

/** Drops what a checkpoint leaves out from `ls-files --stage -z` or `ls-tree -r -z` output. */
function withoutReservedEntries(listing: string, planLeftOut: boolean): string {
  return listing.split('\0').filter(entry => entry && !isUnrecordedPath(entry.slice(entry.indexOf('\t') + 1), planLeftOut)).map(entry => `${entry}\0`).join('');
}

function projectKey(folder: string): string {
  const resolved = path.resolve(folder);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const STORE_OWNER = 'openpixo.originalWorkspace';
const folderScope = (folder: string) => createHash('sha256').update(projectKey(folder)).digest('hex');

/** Before moving a legacy project, bind its existing "main" checkpoints to the old folder. */
export async function bindLegacyCheckpointStore(store: CheckpointStore, folder: string): Promise<void> {
  try {
    if (!(await lstat(store.dir)).isDirectory()) throw new Error('Invalid checkpoint store');
    await access(path.join(store.dir, 'HEAD'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const options = { gitDir: store.dir };
  const owner = await runProjectGit(store.dir, ['config', '--local', '--default', 'unset', '--get', STORE_OWNER], options);
  if (owner.trim() === 'unset') {
    await runProjectGit(store.dir, ['config', '--local', STORE_OWNER, folderScope(folder)], options);
  }
}

/** A run going on in a project, as `finish` needs to know it to tell its writes from another's. */
export interface ActiveCheckpointRun {
  runId: string;
  /** The paths it reports writing so far (see run-file-writes.ts): absolute, or relative to the folder. */
  reportedWrites: () => Iterable<string>;
}
const activeRunDetails = new Map<string, Set<ActiveCheckpointRun>>();

/** Hold until the physical run and its completion snapshot have both settled. */
export async function markCheckpointRunActive(folder: string, run?: ActiveCheckpointRun): Promise<() => void> {
  const key = projectKey(await realpath(folder));
  activeRuns.set(key, (activeRuns.get(key) ?? 0) + 1);
  tidying.get(key)?.abort();
  if (run) {
    const details = activeRunDetails.get(key) ?? new Set();
    details.add(run);
    activeRunDetails.set(key, details);
  }
  return () => {
    const count = (activeRuns.get(key) ?? 1) - 1;
    if (count > 0) activeRuns.set(key, count);
    else activeRuns.delete(key);
    if (run) {
      const details = activeRunDetails.get(key);
      details?.delete(run);
      if (!details?.size) activeRunDetails.delete(key);
    }
  };
}

/**
 * Frees the space of undo points dropped long ago and of what failed snapshots left behind (see
 * `ProjectCheckpoints.tidy`). True when it did. A run that starts meanwhile, or an undo, stops it:
 * Git deletes one unused file at a time, so stopping halfway only leaves some for the next time.
 */
export async function tidyCheckpoints(folder: string, store?: CheckpointStore): Promise<boolean> {
  const key = projectKey(await realpath(folder));
  const stop = new AbortController();
  tidying.set(key, stop);
  try { return await new ProjectCheckpoints(folder, AbortSignal.any([stop.signal, AbortSignal.timeout(TIDY_TIMEOUT_MS)]), store).tidy(); }
  catch (error) {
    if (stop.signal.aborted) return false;
    throw error;
  } finally { if (tidying.get(key) === stop) tidying.delete(key); }
}

/** Another run of the project as one run's completion sees it (see `attributeRunChanges`). */
interface OverlappingRun {
  runId: string;
  conversationId: string | null;
  summary: string;
  startMs: number;
  /** The project when it started; absent when it took no checkpoint. */
  startTree?: string;
  /** null: still running. */
  endMs: number | null;
  endTree?: string;
  /** The files it is known to have written (keys, see `writePathKey`). */
  claims: Set<string>;
}

export type CheckpointErrorCode =
  | 'CHECKPOINT_NOT_FOUND' | 'CHECKPOINT_UNAVAILABLE' | 'CHECKPOINT_BUSY' | 'CHECKPOINT_WORKTREE_CONFLICT'
  | 'CHECKPOINT_PATH_INVALID' | 'CHECKPOINT_FILE_NOT_CHANGED' | 'CHECKPOINT_FILE_ABSENT' | 'CHECKPOINT_FILE_TOO_LARGE'
  | 'CHECKPOINT_SCOPE_INVALID';

export class CheckpointError extends Error {
  constructor(readonly code: CheckpointErrorCode, message: string) {
    super(message);
  }
}

interface SnapshotInput {
  runId?: string | null;
  conversationId?: string | null;
  summary: string;
  kind?: ProjectCheckpoint['kind'];
}

interface RestoreOptions {
  scope?: CheckpointRestoreScope;
  /** Where the game's files came from (`metadata.gamePlan.starters`). Only `run` scope reads it. */
  starters?: readonly GamePlanStarter[] | undefined;
}

interface RecordEntry {
  checkpoint: ProjectCheckpoint;
  oid: string;
  tree: string;
  parent: string;
  /** Made while the app kept the plan, so its tree says nothing about the plan file. */
  planLeftOut: boolean;
}

/**
 * `empty`: checkpoints can be taken, but none has been yet (no store, or no folder, so far).
 * `tracked`: the project's own index, listed for this answer, so that the same operation need not ask again.
 */
type Availability = { status: 'available'; folder: string; empty?: true; tracked?: string } | { status: 'unavailable'; reason: CheckpointUnavailableReason };

/** What Git says about the project's folder. */
interface RepositoryFacts { insideWorkTree: boolean; root: string; gitDir: string; commonDir: string }

async function pathExists(target: string): Promise<boolean> {
  try { await access(target); return true; } catch { return false; }
}

/**
 * Only private refs and a disposable index are written for snapshots/restores.
 * Metadata is the checkpoint commit's message. Completion replaces that private
 * ref with the same tree and frozen run changes. Snapshots are independent
 * roots, so a retained checkpoint cannot keep expired history reachable.
 *
 * A folder that is its own repository root uses that repository. With a `store`,
 * any other folder uses the store (see checkpoint-store.ts). A store that exists
 * keeps winning: a run that scaffolds a repository mid-way must still find the
 * checkpoint it started from.
 */
export class ProjectCheckpoints {
  /** `planKept`: the app keeps this game's plan and its history now (`GamePlanKeeper.keeps`). */
  constructor(readonly folder: string, private readonly signal?: AbortSignal, private readonly store?: CheckpointStore, private readonly planKept = false) {}
  private scopeId?: Promise<string>;
  private storeGitDir?: Promise<string | undefined>;
  private facts?: Promise<RepositoryFacts>;
  /** Set only on the copy that `withLiveTree` hands out: Git writes objects here, not into the repository. */
  private readonly objects?: string;

  /** The store's directory when this project's checkpoints live there. */
  private gitDir(): Promise<string | undefined> {
    this.storeGitDir ??= (async () => {
      const dir = this.store?.dir;
      if (!dir) return undefined;
      if (await pathExists(path.join(dir, 'HEAD'))) return dir;
      return await this.isOwnRepositoryRoot() ? undefined : dir;
    })();
    return this.storeGitDir;
  }

  /** One question for everything asked about the repository: on Windows each Git start costs tens of milliseconds. */
  private repository(): Promise<RepositoryFacts> {
    this.facts ??= (async () => {
      const answer = await runProjectGit(this.folder, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--absolute-git-dir', '--git-common-dir'], { signal: this.signal });
      const [inside, root = '', gitDir = '', commonDir = ''] = answer.split(/\r?\n/u);
      return { insideWorkTree: inside === 'true', root, gitDir, commonDir: path.resolve(this.folder, commonDir) };
    })().catch((error: unknown) => {
      delete this.facts;
      throw error;
    });
    return this.facts;
  }

  /** Where the repository itself lives: the store, or the project's own Git directory. */
  private async repositoryDir(): Promise<string> { return await this.gitDir() ?? (await this.repository()).gitDir; }

  private async isOwnRepositoryRoot(): Promise<boolean> {
    try { return projectKey(await realpath((await this.repository()).root)) === projectKey(await realpath(this.folder)); }
    catch { return false; }
  }

  private async initializeStore(gitDir: string): Promise<void> {
    await mkdir(path.dirname(gitDir), { recursive: true });
    await runProjectGit(this.folder, ['init', '--quiet'], { gitDir, signal: this.signal });
    await this.git(['config', '--local', STORE_OWNER, folderScope(await realpath(this.folder))]);
    // Record exact bytes, whatever the user's global Git settings, so a restore is exact.
    for (const [key, value] of [['core.autocrlf', 'false'], ['core.safecrlf', 'false'], ['core.longpaths', 'true']] as const) {
      await runProjectGit(this.folder, ['config', key, value], { gitDir, signal: this.signal });
    }
    await mkdir(path.join(gitDir, 'info'), { recursive: true });
    await writeFile(path.join(gitDir, 'info', 'exclude'), checkpointStoreExcludes());
  }

  private scope(): Promise<string> {
    this.scopeId ??= (async () => {
      // The shadow repository belongs to a project ID, which can outlive a
      // folder change. Only its original folder owns the historical main scope.
      if (await this.gitDir()) {
        const current = folderScope(await realpath(this.folder));
        const owner = await this.git(['config', '--local', '--default', current, '--get', STORE_OWNER]);
        return owner.trim() === current ? 'main' : current;
      }
      const { gitDir, commonDir } = await this.repository();
      return path.relative(await realpath(commonDir), await realpath(gitDir)).split(path.sep).join('/') || 'main';
    })();
    return this.scopeId;
  }

  private async git(args: string[], index?: string, input?: string): Promise<string> {
    return this.gitWith(args, { index, input });
  }

  /** `detached`: work that outlives this caller (building the stat cache), on its own, longer clock. */
  private async gitWith(args: string[], options: { index?: string | undefined; input?: string | undefined; detached?: boolean | undefined; timeoutMs?: number | undefined }): Promise<string> {
    return runProjectGit(this.folder, args, {
      index: options.index, input: options.input, gitDir: await this.gitDir(),
      ...(options.detached ? { timeoutMs: STAT_CACHE_BUILD_TIMEOUT_MS } : { signal: this.signal, objects: this.objects, timeoutMs: options.timeoutMs }),
    });
  }

  /** With `prepare`, a store that does not exist yet is created (a snapshot is about to need it). */
  private async availability(prepare = false): Promise<Availability> {
    // A managed project has no folder until its first file; git would call that ENOENT.
    if (!await pathExists(this.folder)) {
      return this.store ? { status: 'available', folder: this.folder, empty: true } : { status: 'unavailable', reason: 'repository_unavailable' };
    }
    try {
      const gitDir = await this.gitDir();
      if (gitDir) {
        if (await exceedsCheckpointStoreLimits(this.folder, this.store?.limits, limits => this.recordedFilesExceed(gitDir, limits))) {
          return { status: 'unavailable', reason: 'project_too_large' };
        }
        if (!await pathExists(path.join(gitDir, 'HEAD'))) {
          if (!prepare) {
            await runProjectGit(this.folder, ['--version'], { signal: this.signal });
            return { status: 'available', folder: this.folder, empty: true };
          }
          await this.initializeStore(gitDir);
        }
      } else {
        const { insideWorkTree, root } = await this.repository();
        if (!insideWorkTree) return { status: 'unavailable', reason: 'repository_unavailable' };
        // Never restore a parent repository's unrelated files through a child project.
        if (projectKey(await realpath(root)) !== projectKey(await realpath(this.folder))) return { status: 'unavailable', reason: 'not_project_root' };
      }
      const folder = await realpath(this.folder);
      const [tracked, untracked] = await Promise.all([
        this.git(['ls-files', '--stage', '-z']), this.git(['ls-files', '--others', '--exclude-standard', '-z']),
      ]);
      if (tracked.split('\0').some(entry => entry.startsWith('160000 ')) || untracked.split('\0').some(entry => entry.endsWith('/'))) {
        return { status: 'unavailable', reason: 'unsupported_repository' };
      }
      return { status: 'available', folder, tracked };
    } catch (error) {
      const failure = error as NodeJS.ErrnoException & { stderr?: string };
      const reason = failure.code === 'ENOENT' ? 'git_unavailable'
        : failure.stderr?.includes('not a git repository') ? 'not_git' : 'repository_unavailable';
      return { status: 'unavailable', reason };
    }
  }

  /**
   * One operation per project at a time. Work whose signal fired while it waited is dropped before
   * it touches Git: a read on a large game takes seconds, and a caller that gave up (a closed
   * request, a timed-out run hook) must not keep the queue, and the daemon's heap, growing behind it.
   * Nobody waits for `tidy`: it stops when anything else is asked of the project.
   */
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const key = projectKey(await realpath(this.folder));
    tidying.get(key)?.abort();
    return queued(key, () => {
      this.signal?.throwIfAborted();
      return work();
    });
  }

  private async busy(): Promise<boolean> {
    return (activeRuns.get(projectKey(await realpath(this.folder))) ?? 0) > 0;
  }

  /** Answers the project's own index (`Availability.tracked`), for the operation's read of the folder. */
  private async requireAvailable(): Promise<string | undefined> {
    const available = await this.availability();
    if (available.status !== 'available') throw new CheckpointError('CHECKPOINT_UNAVAILABLE', available.reason);
    if (available.empty) throw new CheckpointError('CHECKPOINT_NOT_FOUND', 'Checkpoint not found');
    return available.tracked;
  }

  private exclusions(): string[] { return this.planKept ? [...SNAPSHOT_EXCLUSIONS, ...PLAN_FILE_EXCLUSIONS] : SNAPSHOT_EXCLUSIONS; }

  /** Whether the plan file is no part of what `entry` can say or put back. */
  private hidesPlan(entry: Pick<RecordEntry, 'planLeftOut'> | undefined): boolean { return this.planKept || entry?.planLeftOut === true; }

  private async records(): Promise<RecordEntry[]> { return (await this.readRefs()).records; }

  /** `strayEnds`: a recorded end is there without its checkpoint, after an interrupted clean-up. */
  private async readRefs(): Promise<{ records: RecordEntry[]; strayEnds: boolean }> {
    const expectedScope = await this.scope();
    const raw = await this.git(['for-each-ref', '--format=%(objectname)%00%(tree)%00%(parent)%00%(refname)%00%(contents:subject)', REF_PREFIX, RESULT_REF_PREFIX]);
    const records: RecordEntry[] = [];
    const [points, ends] = [new Set<string>(), new Set<string>()];
    for (const line of raw.split('\n')) {
      const [oid, tree, parent, ref, message] = line.split('\0');
      if (ref?.startsWith(REF_PREFIX)) points.add(ref.slice(REF_PREFIX.length));
      if (ref?.startsWith(RESULT_REF_PREFIX)) ends.add(ref.slice(RESULT_REF_PREFIX.length));
      if (!message?.startsWith(MESSAGE_PREFIX) || !oid || !tree || !ref?.startsWith(REF_PREFIX)) continue;
      try {
        const { scope, planLeftOut = false, ...checkpoint } = JSON.parse(message.slice(MESSAGE_PREFIX.length)) as ProjectCheckpoint & { scope?: string; planLeftOut?: boolean };
        if (scope !== expectedScope || !checkpoint || typeof checkpoint.id !== 'string' || ref !== `${REF_PREFIX}${checkpoint.id}`
          || typeof checkpoint.createdAt !== 'string' || typeof checkpoint.summary !== 'string') continue;
        if (Array.isArray(checkpoint.runChanges)) checkpoint.runChanges = checkpoint.runChanges.filter(change => !isUnrecordedPath(change.path, this.hidesPlan({ planLeftOut })));
        records.push({ checkpoint, oid, tree, parent: parent ?? '', planLeftOut });
      } catch { /* Unrelated/corrupt refs are never interpreted as restore targets. */ }
    }
    records.sort((a, b) => b.checkpoint.createdAt.localeCompare(a.checkpoint.createdAt) || b.checkpoint.id.localeCompare(a.checkpoint.id));
    return { records, strayEnds: [...ends].some(id => !points.has(id)) };
  }

  /** The checkpoint `id`, and with it all the project's (`records`): most operations go on to look at the others. */
  private async record(id: string): Promise<{ entry: RecordEntry; records: RecordEntry[] }> {
    if (!/^[a-z0-9-]{10,100}$/u.test(id)) throw new CheckpointError('CHECKPOINT_NOT_FOUND', 'Checkpoint not found');
    const records = await this.records();
    const entry = records.find(record => record.checkpoint.id === id);
    if (!entry) throw new CheckpointError('CHECKPOINT_NOT_FOUND', 'Checkpoint not found');
    return { entry, records };
  }

  private async withIndex<T>(work: (index: string) => Promise<T>): Promise<T> {
    const index = path.join(await this.repositoryDir(), `openpixo-index-${randomUUID()}`);
    try { return await work(index); }
    finally { await removeDisposableIndex(index); }
  }

  /**
   * The project's files as they are now, as a tree. Starts from the last snapshot's index (see
   * `STAT_CACHE_FILE`), so Git reads only files whose size or time changed. With no such index
   * yet, one is built first; that read is not stopped when this caller gives up, so the next
   * snapshot finds it, and callers meanwhile wait for the same build instead of starting another.
   * `tracked` is the project's own index when the caller has just listed it. A tree that goes into
   * a checkpoint or an answer also needs `refuseNestedRepository`.
   */
  private async workingTree(index: string, tracked?: string, rebuilt = false): Promise<string> {
    const scope = await this.gitDir() ? await this.scope() : 'main';
    const cache = path.join(await this.repositoryDir(), scope === 'main' ? STAT_CACHE_FILE : `${STAT_CACHE_FILE}-${scope}`);
    if (!await pathExists(cache)) await untilAborted(this.buildStatCache(cache), this.signal);
    const scanStarted = Math.floor(Date.now() / 1000);
    let seedTime: number | undefined;
    try {
      const cached = await lstat(cache);
      await copyFile(cache, index);
      seedTime = Math.floor(cached.mtimeMs / 1000);
    } catch { await removeDisposableIndex(index); }
    let tree: string;
    try {
      await this.readFolderInto(index, { seedTime, tracked });
      tree = (await this.git(['write-tree'], index)).trim();
    } catch (error) {
      // A damaged cache is rebuilt, never trusted. So is one a failed snapshot left behind, once Git
      // has cleaned up the files that only that snapshot had stored.
      if (rebuilt || seedTime === undefined || !((error as { unreadableSeed?: boolean }).unreadableSeed || namesMissingObject(error))) throw error;
      await rm(cache, { force: true }).catch(() => {});
      await removeDisposableIndex(index);
      return this.workingTree(index, tracked, true);
    }
    // A live read's index names files that only its throwaway object folder has.
    if (!this.objects) await keepStatCache(index, cache, scanStarted);
    return tree;
  }

  /** Git records a repository inside the project as a bare pointer: undoing would lose its files. */
  private async refuseNestedRepository(tree: string): Promise<void> {
    if ((await this.git(['ls-tree', '-r', tree])).split('\n').some(entry => entry.startsWith('160000 '))) {
      throw new CheckpointError('CHECKPOINT_UNAVAILABLE', 'unsupported_repository');
    }
  }

  /**
   * Works on the project's files as they are now, only to compare them. What Git has to store for
   * that goes into a throwaway folder: every read of a running game used to leave its half-finished
   * pictures and builds in the game's `.git` for good (422 MB in one game). `live` runs Git there.
   */
  private async withLiveTree<T>(tracked: string | undefined, work: (tree: string, live: ProjectCheckpoints) => Promise<T>): Promise<T> {
    const scratch = await mkdtemp(path.join(os.tmpdir(), 'pixo-checkpoint-read-'));
    try {
      const objects = path.join(scratch, 'objects');
      const own = path.join(await this.gitDir() ?? (await this.repository()).commonDir, 'objects');
      await mkdir(path.join(objects, 'info'), { recursive: true });
      await writeFile(path.join(objects, 'info', 'alternates'), `${own.split(path.sep).join('/')}\n`);
      const live: ProjectCheckpoints = Object.assign(Object.create(ProjectCheckpoints.prototype), this, { objects });
      const tree = await live.workingTree(path.join(scratch, 'index'), tracked);
      await live.refuseNestedRepository(tree);
      return await work(tree, live);
    } finally { await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {}); }
  }

  private buildStatCache(cache: string): Promise<void> {
    let build = statCacheBuilds.get(cache);
    if (!build) {
      build = (async () => {
        const building = `${cache}-${randomUUID()}`;
        try {
          const scanStarted = Math.floor(Date.now() / 1000);
          await this.readFolderInto(building, { detached: true });
          // Git writes no index for a folder with nothing to record; there is nothing to reuse then.
          if (await pathExists(building)) {
            await utimes(building, scanStarted, scanStarted);
            await rename(building, cache);
          }
        } finally { await removeDisposableIndex(building); }
      })().finally(() => statCacheBuilds.delete(cache));
      statCacheBuilds.set(cache, build);
      build.catch(() => { /* Its callers see the failure; one that left must not crash the daemon. */ });
    }
    return build;
  }

  /**
   * Fills `index` with what a snapshot records: the project's tracked entries (without stat data,
   * assume-unchanged or skip-worktree bits; tracked ignored files stay tracked) plus every file
   * `git add -A` finds, minus `exclusions()` and large untracked files. A seeded index
   * already holds the last snapshot and keeps the stat data of entries that are still right.
   */
  private async readFolderInto(index: string, options: { seedTime?: number | undefined; tracked?: string | undefined; detached?: boolean }): Promise<void> {
    const git = (args: string[], target?: string, input?: string): Promise<string> => options.detached
      ? this.gitWith(args, { index: target, input, detached: true }) : this.git(args, target, input);
    // Independent reads, side by side: on Windows each Git start costs tens of milliseconds.
    const [trackedRaw, untracked, seed] = await Promise.all([
      options.tracked ?? git(['ls-files', '--stage', '-z']), this.untrackedFiles(git), options.seedTime !== undefined ? this.readSeed(index, git) : null,
    ]);
    const { large } = untracked;
    const trackedListing = withoutReservedEntries(trackedRaw, this.planKept);
    if (seed !== null && options.seedTime !== undefined) {
      await this.reconcileSeed(index, trackedListing, untracked, seed, git);
      // Git rechecks equal-size files as recent as the index. A copy or update-index
      // can advance that timestamp and hide edits made in the previous scan's tick.
      await utimes(index, options.seedTime, options.seedTime);
    } else await git(['update-index', '-z', '--index-info'], index, trackedListing);
    const pathspecFile = `${index}.pathspec`;
    await writeFile(pathspecFile, `${['.', ...this.exclusions(), ...[...large].map(file => `:(exclude,literal)${file}`)].join('\0')}\0`);
    try {
      // A run keeps writing while the Changes view asks for its state, so a file can be cut short or
      // vanish while Git reads it. That is the moment, not the project: read the folder again.
      for (let attempt = 1; ; attempt++) {
        try {
          await git(['add', '-A', `--pathspec-from-file=${pathspecFile}`, '--pathspec-file-nul'], index);
          break;
        } catch (error) {
          if (attempt >= WORKING_TREE_READ_ATTEMPTS || !fileChangedWhileRead(error)) throw error;
          await new Promise(resolve => setTimeout(resolve, 150 * attempt));
        }
      }
    } finally { await rm(pathspecFile, { force: true }).catch(() => {}); }
  }

  /** The reused index's entries. A read that fails marks the index as damaged. */
  private async readSeed(index: string, git: (args: string[], target?: string) => Promise<string>): Promise<string> {
    try { return await git(['ls-files', '--stage', '-z'], index); }
    catch (error) { throw Object.assign(error as Error, { unreadableSeed: true }); }
  }

  /**
   * Turns the last snapshot's index into the one a fresh read would start from: the project's
   * tracked entries as they are now, and of its other entries only those a fresh read would still
   * pick up (untracked, not ignored, not excluded, under the size cap). What remains keeps its stat
   * data, so `git add` skips it.
   */
  private async reconcileSeed(index: string, trackedListing: string, untracked: { all: ReadonlySet<string>; large: ReadonlySet<string> }, seedListing: string,
    git: (args: string[], target?: string, input?: string) => Promise<string>): Promise<void> {
    const tracked = trackedListing.split('\0').filter(Boolean);
    const trackedPaths = new Set(tracked.map(entry => entry.slice(entry.indexOf('\t') + 1)));
    const seed = seedListing.split('\0').filter(Boolean);
    const seedEntries = new Set(seed);
    const removed = [...new Set(seed.map(entry => entry.slice(entry.indexOf('\t') + 1)))]
      .filter(file => !trackedPaths.has(file) && (!untracked.all.has(file) || untracked.large.has(file)));
    if (removed.length) await git(['update-index', '-z', '--force-remove', '--stdin'], index, `${removed.join('\0')}\0`);
    const changed = tracked.filter(entry => !seedEntries.has(entry));
    if (changed.length) await git(['update-index', '-z', '--index-info'], index, `${changed.join('\0')}\0`);
  }

  /**
   * The files a fresh `git add -A` would pick up besides tracked ones (not ignored, not excluded),
   * which of them are over the size cap, by size alone: nothing is read, and the bytes of the rest.
   */
  private async untrackedFiles(git: (args: string[]) => Promise<string>): Promise<{ all: Set<string>; large: Set<string>; recordedBytes: number }> {
    const listed = (await git(['ls-files', '--others', '--exclude-standard', '-z', '--', '.', ...this.exclusions()])).split('\0').filter(Boolean);
    const large = new Set<string>();
    let recordedBytes = 0;
    for (let start = 0; start < listed.length; start += 64) {
      await Promise.all(listed.slice(start, start + 64).map(async file => {
        try {
          const { size } = await lstat(path.join(this.folder, file));
          if (size > CHECKPOINT_MAX_UNTRACKED_FILE_BYTES) large.add(file); else recordedBytes += size;
        } catch { /* Gone already: `git add` sees that too. */ }
      }));
    }
    return { all: new Set(listed), large, recordedBytes };
  }

  /**
   * Whether what a snapshot of this store would record (see `readFolderInto`: tracked entries, and
   * untracked files under the project's ignore rules, `exclusions()` and the size cap) is over
   * `limits`. A store not created yet is stood in for by a throwaway repository outside the data
   * root with the same `info/exclude`, so asking creates no store for a project that may be too large.
   */
  private async recordedFilesExceed(gitDir: string, limits: CheckpointStoreLimits): Promise<boolean> {
    const probe = await pathExists(path.join(gitDir, 'HEAD')) ? null : await mkdtemp(path.join(os.tmpdir(), 'pixo-checkpoint-measure-'));
    try {
      const git = (args: string[]) => runProjectGit(this.folder, args, { gitDir: probe ?? gitDir, signal: this.signal });
      if (probe) {
        await git(['init', '--quiet']);
        await mkdir(path.join(probe, 'info'), { recursive: true });
        await writeFile(path.join(probe, 'info', 'exclude'), checkpointStoreExcludes());
      }
      const [trackedRaw, untracked] = await Promise.all([git(['ls-files', '-z']), this.untrackedFiles(git)]);
      const tracked = trackedRaw.split('\0').filter(file => file && !isUnrecordedPath(file, this.planKept));
      if (tracked.length + untracked.all.size - untracked.large.size > limits.maxFiles) return true;
      let bytes = untracked.recordedBytes;
      for (const file of tracked) {
        try { bytes += (await lstat(path.join(this.folder, file))).size; } catch { /* Deleted: recorded as gone. */ }
        if (bytes > limits.maxBytes) return true;
      }
      return bytes > limits.maxBytes;
    } catch (error) {
      // A listing too long to read is a folder too large to snapshot.
      if ((error as { code?: unknown }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return true;
      throw error;
    } finally {
      if (probe) await rm(probe, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async changes(from: string, to: string, planLeftOut: boolean): Promise<CheckpointFileChange[]> {
    const tokens = (await this.git(['diff-tree', '--no-commit-id', '--name-status', '--no-renames', '-r', '-z', from, to, '--'])).split('\0');
    const changes: CheckpointFileChange[] = [];
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      if (!tokens[i] || !tokens[i + 1] || isUnrecordedPath(tokens[i + 1], planLeftOut)) continue;
      changes.push({ path: tokens[i + 1]!, status: tokens[i] === 'A' ? 'added' : tokens[i] === 'D' ? 'deleted' : 'modified' });
    }
    return changes;
  }

  /** The tree an undo may write: an older checkpoint's, minus the reserved paths it still holds. */
  private async withoutReservedPaths(tree: string): Promise<string> {
    const listed = await this.git(['ls-tree', '-r', '-z', tree]);
    const kept = withoutReservedEntries(listed, this.planKept);
    if (kept === listed) return tree;
    return this.withIndex(async index => {
      await this.git(['update-index', '-z', '--index-info'], index, kept);
      return (await this.git(['write-tree'], index)).trim();
    });
  }

  private async assertIgnoredFilesSafe(tree: string, index: string): Promise<void> {
    const [ignoredRaw, targetRaw, ignoreCaseRaw] = await Promise.all([
      this.git(['ls-files', '--others', '--ignored', '--exclude-standard', '-z'], index),
      this.git(['ls-tree', '-r', '-z', '--name-only', tree]),
      this.git(['config', '--bool', '--get', 'core.ignorecase']).catch(error => {
        if ((error as { code?: number }).code === 1) return '';
        throw error;
      }),
    ]);
    const ignoreCase = ignoreCaseRaw.trim() ? ignoreCaseRaw.trim() === 'true' : ['win32', 'darwin'].includes(process.platform);
    const comparisonPath = (name: string): string => ignoreCase ? name.normalize('NFC').toLowerCase() : name;
    const ignored = ignoredRaw.split('\0').filter(Boolean).map(name => name.replace(/\/$/u, ''));
    const targets = targetRaw.split('\0').filter(Boolean);
    const hasAncestor = (name: string, candidates: Set<string>): boolean => {
      for (let current = comparisonPath(name); current; current = current.includes('/') ? current.slice(0, current.lastIndexOf('/')) : '') {
        if (candidates.has(current)) return true;
      }
      return false;
    };
    const targetSet = new Set(targets.map(comparisonPath));
    const ignoredSet = new Set(ignored.map(comparisonPath));
    if (ignored.some(name => hasAncestor(name, targetSet)) || targets.some(name => hasAncestor(name, ignoredSet))) {
      throw new CheckpointError('CHECKPOINT_WORKTREE_CONFLICT', 'An ignored file blocks the snapshot; the pre-restore checkpoint is retained');
    }
  }

  /** With `endTree`, the run's recorded end goes in with it: both or neither. */
  private async writeCheckpoint({ tree, checkpoint, planLeftOut }: Pick<RecordEntry, 'tree' | 'checkpoint' | 'planLeftOut'>, oldOid?: string, endTree?: string): Promise<void> {
    const oid = (await this.git(['commit-tree', tree], undefined,
      `${MESSAGE_PREFIX}${JSON.stringify({ ...checkpoint, scope: await this.scope(), ...(planLeftOut ? { planLeftOut } : {}) })}\n`)).trim();
    if (endTree) await this.git(['update-ref', '--stdin'], undefined, `update ${RESULT_REF_PREFIX}${checkpoint.id} ${endTree}\nupdate ${REF_PREFIX}${checkpoint.id} ${oid}${oldOid ? ` ${oldOid}` : ''}\n`);
    else await this.git(['update-ref', `${REF_PREFIX}${checkpoint.id}`, oid, ...(oldOid ? [oldOid] : [])]);
  }

  /**
   * Drops the undo points past `RETENTION` as the project's next operation, on its own clock. The
   * snapshot before it is complete by then: it neither waits for this nor fails with it, and what
   * a failed clean-up leaves goes with the next one.
   */
  private pruneAfterwards(key: string): void {
    void queued(key, () => new ProjectCheckpoints(this.folder, AbortSignal.timeout(PRUNE_TIMEOUT_MS), this.store, this.planKept).prune())
      .catch(error => warnCheckpointFailureOnce((message, detail) => console.warn(message, detail), this.folder, '[checkpoints] could not drop old undo points', {}, error));
  }

  private async prune(): Promise<void> {
    const records = await this.records();
    const old = records.slice(RETENTION);
    // Result refs can also outlive their checkpoint after an interrupted cleanup.
    // Migrate legacy chains on first eviction. Compare-and-swap only the
    // identified private refs in this worktree, never branches or other scopes.
    if (old.length) for (const entry of records.slice(0, RETENTION)) {
      if (entry.parent) await this.writeCheckpoint(entry, entry.oid);
    }
    const expired = new Set(old.map(entry => entry.checkpoint.id));
    const updates = old.map(entry => `delete ${REF_PREFIX}${entry.checkpoint.id} ${entry.oid}\n`);
    // records() is scoped to this worktree. Check the entire namespace
    // before declaring a result orphaned, including refs from other worktrees.
    const refs = (await this.git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(objecttype)', REF_PREFIX, RESULT_REF_PREFIX]))
      .split('\n').map(line => line.split('\0'));
    const live = new Set(refs.map(([ref]) => ref));
    for (const [ref, oid, type] of refs) {
      if (!ref?.startsWith(RESULT_REF_PREFIX) || !oid || type !== 'tree') continue;
      const id = ref.slice(RESULT_REF_PREFIX.length);
      if (!expired.has(id)) {
        if (!/^[a-z0-9]+-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(id) || live.has(REF_PREFIX + id)) continue;
        // Abort the transaction if the parent reappears before deletion.
        updates.push(`verify ${REF_PREFIX}${id} ${'0'.repeat(oid.length)}\n`);
      }
      updates.push(`delete ${ref} ${oid}\n`);
    }
    if (updates.length) await this.git(['update-ref', '--stdin'], undefined, updates.join(''));
  }

  /**
   * Deletes the files in the repository that nothing refers to any more: no branch, stash, reflog,
   * index or remaining undo point. Dropping an undo point only drops its name, and nothing OpenPixo
   * runs makes Git clean up by itself. `git prune`, not `git gc`: packing a gigabyte of art again
   * takes minutes and frees nothing more. At most once a day, and never while a run is going.
   */
  async tidy(): Promise<boolean> {
    return queued(projectKey(await realpath(this.folder)), async () => {
      this.signal?.throwIfAborted();
      const marker = path.join(await this.repositoryDir(), TIDY_FILE);
      const last = await lstat(marker).then(found => found.mtimeMs, () => 0);
      if (Date.now() - last < TIDY_INTERVAL_MS || await this.busy()) return false;
      const available = await this.availability();
      if (available.status !== 'available' || available.empty) return false;
      const ownRepository = !await this.gitDir();
      if (ownRepository) {
        // A user who chose when Git may clean up means OpenPixo too. No such setting is exit code 1.
        const settings = await this.git(['config', '--get-regexp', '^gc\\.(auto|pruneexpire)$']).catch(error => {
          if ((error as { code?: number }).code === 1) return '';
          throw error;
        });
        if (/^gc\.(?:auto (?:0|-\d+)|pruneexpire .+)$/mu.test(settings)) return false;
      }
      // Before the work: Git reads the whole history first, and where that takes too long or is
      // stopped, once a day is still enough to try.
      await writeFile(marker, '');
      await this.gitWith(['prune', `--expire=${ownRepository ? TIDY_GRACE.ownRepository : TIDY_GRACE.store}`], { timeoutMs: TIDY_TIMEOUT_MS });
      return true;
    });
  }

  private async resultTree(id: string): Promise<string | null> {
    try { return (await this.git(['rev-parse', '--verify', '--quiet', `${RESULT_REF_PREFIX}${id}^{tree}`])).trim() || null; }
    catch { return null; }
  }

  /** The run's other side: its recorded end state, or the current files while it has none. `reader` can read either. */
  private async withRunEnd<T>(entry: RecordEntry, tracked: string | undefined, work: (tree: string, target: CheckpointDiffTarget, reader: ProjectCheckpoints) => Promise<T>): Promise<T> {
    const end = entry.checkpoint.completedAt ? await this.resultTree(entry.checkpoint.id) : null;
    if (end) return work(end, 'run_end', this);
    return this.withLiveTree(tracked, (tree, live) => work(tree, 'working_tree', live));
  }

  /** `only`: keys (see `writePathKey`) of the files to report; others are left out. */
  private async treeDiff(from: string, to: string, planLeftOut: boolean, relative?: string, only?: ReadonlySet<string>): Promise<{ files: ProjectCheckpointFileDiff[]; truncated: boolean }> {
    const pathspec = relative === undefined ? [] : [literalPathspec(relative)];
    const quiet = ['-c', 'core.quotePath=false'];
    const [rawOutput, numstatOutput] = await Promise.all([
      this.git([...quiet, 'diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', '--raw', '--no-abbrev', from, to, '--', ...pathspec]),
      this.git([...quiet, 'diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', '--numstat', from, to, '--', ...pathspec]),
    ]);
    const entries: { path: string; status: CheckpointFileChange['status']; oids: string[] }[] = [];
    const rawTokens = rawOutput.split('\0');
    for (let i = 0; i + 1 < rawTokens.length; i += 2) {
      const meta = rawTokens[i]!;
      const filePath = rawTokens[i + 1]!;
      if (!meta.startsWith(':') || !filePath || isUnrecordedPath(filePath, planLeftOut) || (only && !only.has(writePathKey(filePath)))) continue;
      const [, , oldOid = '', newOid = '', letter = ''] = meta.slice(1).split(' ');
      const status = letter.startsWith('A') ? 'added' : letter.startsWith('D') ? 'deleted' : 'modified';
      const existing = entries.find(item => item.path === filePath);
      if (existing) existing.oids.push(oldOid, newOid);
      else entries.push({ path: filePath, status, oids: [oldOid, newOid] });
    }
    const counts = new Map<string, { additions: number | null; deletions: number | null }>();
    for (const record of numstatOutput.split('\0')) {
      const match = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/u.exec(record);
      if (!match) continue;
      const binary = match[1] === '-' || match[2] === '-';
      const previous = counts.get(match[3]!);
      counts.set(match[3]!, binary || (previous && previous.additions === null) ? { additions: null, deletions: null }
        : { additions: (previous?.additions ?? 0) + Number(match[1]), deletions: (previous?.deletions ?? 0) + Number(match[2]) });
    }
    const truncated = entries.length > CHECKPOINT_DIFF_LIMITS.maxFiles;
    const listed = entries.slice(0, CHECKPOINT_DIFF_LIMITS.maxFiles);
    const objects = [...new Set(listed.flatMap(item => item.oids).filter(oid => /^[0-9a-f]+$/u.test(oid) && !/^0+$/u.test(oid)))];
    const sizes = new Map<string, number>();
    if (objects.length) {
      for (const line of (await this.git(['cat-file', '--batch-check'], undefined, `${objects.join('\n')}\n`)).split('\n')) {
        const [oid, type, size] = line.split(' ');
        if (oid && type === 'blob') sizes.set(oid, Number(size));
      }
    }
    const files: ProjectCheckpointFileDiff[] = listed.map(item => {
      const count = counts.get(item.path);
      return { path: item.path, status: item.status, binary: count?.additions === null,
        hunks: [], truncated: false, additions: count?.additions ?? null, deletions: count?.deletions ?? null };
    });
    // Diff only text files whose sides fit the cap, and only while the
    // response's line budget can still hold them.
    const eligible: ProjectCheckpointFileDiff[] = [];
    let estimate = 0;
    for (const [index, file] of files.entries()) {
      if (file.binary) continue;
      const oversized = listed[index]!.oids.some(oid => (sizes.get(oid) ?? 0) > CHECKPOINT_DIFF_LIMITS.maxDiffBlobBytes);
      if (oversized || estimate >= CHECKPOINT_DIFF_LIMITS.maxTotalLines) { file.truncated = true; continue; }
      estimate += (file.additions ?? 0) + (file.deletions ?? 0);
      eligible.push(file);
    }
    let budget: number = CHECKPOINT_DIFF_LIMITS.maxTotalLines;
    const byPath = new Map(eligible.map(file => [file.path, file]));
    for (const batch of pathspecBatches(eligible.map(file => file.path))) {
      const output = await this.git([...quiet, 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames',
        '--unified=3', from, to, '--', ...batch.map(literalPathspec)]);
      const sections = splitFileDiffs(output);
      sections.forEach((section, ordinal) => {
        const file = byPath.get(diffSectionPath(section) ?? '') ?? (sections.length === batch.length ? byPath.get(batch[ordinal]!) : undefined);
        if (!file) return;
        const room = Math.max(0, Math.min(CHECKPOINT_DIFF_LIMITS.maxFileLines - countLines(file), budget));
        const parsed = parseUnifiedDiff(section, room);
        file.hunks.push(...parsed.hunks);
        file.truncated ||= parsed.truncated;
        budget -= parsed.lines;
      });
    }
    return { files, truncated };
  }

  private async snapshotInner(input: SnapshotInput, tracked: string | undefined): Promise<{ checkpoint: ProjectCheckpoint; tree: string }> {
    return this.withIndex(async index => {
      const listed = this.readRefs();
      listed.catch(() => { /* Reported below, after the read it runs beside. */ });
      const tree = await this.workingTree(index, tracked);
      const { records, strayEnds } = await listed;
      const previous = records[0];
      let head = '';
      if (!previous) {
        try { head = (await this.git(['rev-parse', '--verify', 'HEAD'])).trim(); } catch { /* Unborn branch. */ }
      }
      const parent = previous?.oid ?? head;
      const emptyTree = !parent ? (await this.git(['hash-object', '-t', 'tree', '--stdin'], undefined, '')).trim() : '';
      const [changed] = await Promise.all([this.changes(parent || emptyTree, tree, this.hidesPlan(previous)), this.refuseNestedRepository(tree)]);
      const checkpoint: ProjectCheckpoint = {
        id: `${Date.now().toString(36)}-${randomUUID()}`,
        runId: input.runId ?? null, conversationId: input.conversationId ?? null,
        createdAt: new Date().toISOString(), summary: input.summary.replace(/\s+/gu, ' ').trim().slice(0, 240),
        kind: input.kind ?? 'run', changedFileCount: changed.length,
        runChanges: null, completedAt: null,
      };
      await this.writeCheckpoint({ tree, checkpoint, planLeftOut: this.planKept });
      if (records.length >= RETENTION || strayEnds) this.pruneAfterwards(projectKey(await realpath(this.folder)));
      return { checkpoint, tree };
    });
  }

  async list(): Promise<ListProjectCheckpointsResponse> {
    const available = await this.availability();
    if (available.status !== 'available') return { ...available, checkpoints: [] };
    if (available.empty) return { status: 'available', checkpoints: [], busy: false };
    return { status: 'available', checkpoints: (await this.records()).slice(0, RETENTION).map(entry => entry.checkpoint), busy: await this.busy() };
  }

  /** With `timeoutMs` it has a clock of its own, which starts at the project's turn: waiting for the operations before it costs nothing. */
  async snapshot(input: SnapshotInput, timeoutMs?: number): Promise<ProjectCheckpoint | null> {
    if (timeoutMs === undefined) return this.edit(snapshot => snapshot(input));
    return this.exclusive(() => new ProjectCheckpoints(this.folder, AbortSignal.timeout(timeoutMs), this.store, this.planKept).snapshotUnderLock(input));
  }

  /** Keep the read, optional snapshot and final replacement in the same queue
   * as restore. The callback must use its supplied snapshot to avoid reentry. */
  async edit<T>(work: (snapshot: (input: SnapshotInput) => Promise<ProjectCheckpoint | null>) => Promise<T>): Promise<T> {
    return this.exclusive(() => work(input => this.snapshotUnderLock(input)));
  }

  private async snapshotUnderLock(input: SnapshotInput): Promise<ProjectCheckpoint | null> {
    const available = await this.availability(true);
    if (available.status !== 'available') {
      if (available.reason === 'not_git') return null;
      throw new CheckpointError('CHECKPOINT_UNAVAILABLE', available.reason);
    }
    return (await this.snapshotInner(input, available.tracked)).checkpoint;
  }

  /**
   * Freezes what the run changed. `reportedWrites` are the paths the run says it wrote (see
   * run-file-writes.ts); they decide only when another run of the project ran at the same time.
   */
  async finish(id: string, options: { reportedWrites?: Iterable<string> } = {}): Promise<ProjectCheckpoint> {
    return this.exclusive(async () => {
      const { entry, records } = await this.record(id);
      if (entry.checkpoint.completedAt) return entry.checkpoint;
      return this.withIndex(async index => {
        const tree = await this.workingTree(index);
        const endMs = Date.now();
        const [window] = await Promise.all([this.changes(entry.tree, tree, this.hidesPlan(entry)), this.refuseNestedRepository(tree)]);
        const { runChanges, overlap } = await this.attributeRunChanges(entry, records, tree, endMs, window, options.reportedWrites ?? []);
        const checkpoint: ProjectCheckpoint = { ...entry.checkpoint, runChanges, completedAt: new Date(endMs).toISOString(), ...(overlap ? { overlap } : {}) };
        await this.writeCheckpoint({ ...entry, checkpoint }, entry.oid, tree);
        return checkpoint;
      });
    });
  }

  /**
   * Which of the files that changed while a run ran are its own. Alone, every one (as before).
   * With other runs of the project going at the same time, a file is the run's when it reported
   * writing it, or when it changed while this run was the only one running; another run's when only
   * that one reported it; and nobody's (`unattributed`) when it changed while several ran and no run
   * said it wrote it. A file both this run and another reported is in `runChanges` and `shared`.
   *
   * "While the only one running" comes from the trees this store already keeps: every other run's
   * checkpoint (its start) and recorded end split this run's time into spans in which the same
   * runs were going. A span with an unknown boundary (a run that took no checkpoint) counts as shared.
   */
  private async attributeRunChanges(entry: RecordEntry, records: readonly RecordEntry[], endTree: string, endMs: number, window: CheckpointFileChange[], reported: Iterable<string>):
    Promise<{ runChanges: CheckpointFileChange[]; overlap?: CheckpointRunOverlap }> {
    const startMs = Date.parse(entry.checkpoint.createdAt);
    const others = await this.overlappingRuns(entry, records, startMs, endMs);
    if (!others.length) return { runChanges: window };
    const folders = [this.folder, await realpath(this.folder)];
    const own = reportedWriteKeys(folders, reported);

    const boundaries: { ms: number; tree: string }[] = [{ ms: startMs, tree: entry.tree }];
    let unknownBoundary = false;
    for (const other of others) {
      if (other.startMs > startMs) {
        if (other.startTree) boundaries.push({ ms: other.startMs, tree: other.startTree });
        else unknownBoundary = true;
      }
      if (other.endMs !== null && other.endMs < endMs) {
        if (other.endTree) boundaries.push({ ms: other.endMs, tree: other.endTree });
        else unknownBoundary = true;
      }
    }
    boundaries.push({ ms: endMs, tree: endTree });
    boundaries.sort((a, b) => a.ms - b.ms);
    const alone = new Set<string>();
    const runningWith = new Map<string, Set<string>>();
    for (let i = 0; i + 1 < boundaries.length; i++) {
      const from = boundaries[i]!;
      const to = boundaries[i + 1]!;
      if (from.tree === to.tree) continue;
      const running = unknownBoundary ? others
        : others.filter(other => other.startMs <= from.ms && (other.endMs === null || other.endMs >= to.ms));
      for (const change of await this.changes(from.tree, to.tree, this.hidesPlan(entry))) {
        const key = writePathKey(change.path);
        if (!running.length) { alone.add(key); continue; }
        const ids = runningWith.get(key) ?? new Set<string>();
        for (const other of running) ids.add(other.runId);
        runningWith.set(key, ids);
      }
    }

    const runChanges: CheckpointFileChange[] = [];
    const shared: CheckpointOverlapFile[] = [];
    const unattributed: CheckpointRunOverlap['unattributed'] = [];
    for (const change of window) {
      const key = writePathKey(change.path);
      const claimedBy = others.filter(other => other.claims.has(key)).map(other => other.runId);
      if (own.has(key) || alone.has(key)) {
        runChanges.push(change);
        if (claimedBy.length) shared.push({ path: change.path, runIds: claimedBy });
      } else if (!claimedBy.length) {
        unattributed.push({ ...change, runIds: [...(runningWith.get(key) ?? others.map(other => other.runId))] });
      }
    }
    return { runChanges, overlap: {
      runs: others.map(({ runId, conversationId, summary }) => ({ runId, conversationId, summary })), shared, unattributed,
    } };
  }

  /**
   * The project's other runs whose time overlapped [startMs, endMs]: those with a checkpoint, by
   * its start and recorded end, and those still going (registered by `markCheckpointRunActive`),
   * with or without one. A checkpoint never finished whose run is gone is left out.
   */
  private async overlappingRuns(entry: RecordEntry, records: readonly RecordEntry[], startMs: number, endMs: number): Promise<OverlappingRun[]> {
    const folders = [this.folder, await realpath(this.folder)];
    const active = new Map<string, ActiveCheckpointRun>();
    for (const run of activeRunDetails.get(projectKey(await realpath(this.folder))) ?? []) {
      if (run.runId !== entry.checkpoint.runId) active.set(run.runId, run);
    }
    const others = new Map<string, OverlappingRun>();
    for (const record of records) {
      const checkpoint = record.checkpoint;
      if (checkpoint.kind !== 'run' || !checkpoint.runId || checkpoint.id === entry.checkpoint.id || checkpoint.runId === entry.checkpoint.runId) continue;
      if (others.has(checkpoint.runId)) continue;
      const running = active.get(checkpoint.runId);
      const otherStart = Date.parse(checkpoint.createdAt);
      const otherEnd = checkpoint.completedAt ? Date.parse(checkpoint.completedAt) : running ? null : undefined;
      if (otherEnd === undefined || otherStart >= endMs || (otherEnd !== null && otherEnd <= startMs)) continue;
      const claims = otherEnd === null && running
        ? reportedWriteKeys(folders, running.reportedWrites())
        : new Set((checkpoint.runChanges ?? []).map(change => writePathKey(change.path)));
      const endTree = otherEnd !== null ? await this.resultTree(checkpoint.id) : null;
      others.set(checkpoint.runId, {
        runId: checkpoint.runId, conversationId: checkpoint.conversationId, summary: checkpoint.summary,
        startMs: otherStart, startTree: record.tree, endMs: otherEnd, ...(endTree ? { endTree } : {}), claims,
      });
    }
    for (const [runId, run] of active) {
      if (others.has(runId)) continue;
      // Running with no checkpoint (its snapshot failed, or has not been taken yet): when it began is unknown.
      others.set(runId, { runId, conversationId: null, summary: '', startMs, endMs: null, claims: reportedWriteKeys(folders, run.reportedWrites()) });
    }
    return [...others.values()].sort((a, b) => a.startMs - b.startMs);
  }

  /**
   * What undoing a run puts back, against `current`: today's whole-project restore, except that a
   * file only runs overlapping it changed (by their own records) is kept, and the files this run
   * shares with them, or that nobody claimed while they ran, are named for the confirm step.
   * The files of the game's starter all go back or are all kept (`starterSwapsSince`), whoever changed them.
   */
  private async runUndoPlan(entry: RecordEntry, records: readonly RecordEntry[], current: string, starters: readonly GamePlanStarter[] = []): Promise<{ restore: CheckpointFileChange[]; kept: CheckpointFileChange[];
    overlapFiles: NonNullable<GetProjectCheckpointResponse['overlapFiles']> }> {
    const candidates = await this.changes(entry.tree, current, this.hidesPlan(entry));
    const overlap = entry.checkpoint.overlap;
    if (!overlap || !entry.checkpoint.runChanges) return { restore: candidates, kept: [], overlapFiles: [] };
    const overlapping = new Set(overlap.runs.map(run => run.runId));
    const claims = new Map<string, Set<string>>();
    const claim = (key: string, runId: string) => { const ids = claims.get(key) ?? new Set<string>(); ids.add(runId); claims.set(key, ids); };
    for (const record of records) {
      const runId = record.checkpoint.runId;
      if (record.checkpoint.kind !== 'run' || !runId || !overlapping.has(runId)) continue;
      for (const change of record.checkpoint.runChanges ?? []) claim(writePathKey(change.path), runId);
    }
    for (const file of overlap.shared) for (const runId of file.runIds) claim(writePathKey(file.path), runId);
    const own = new Set(entry.checkpoint.runChanges.map(change => writePathKey(change.path)));
    const unclaimed = new Map(overlap.unattributed.map(file => [writePathKey(file.path), file.runIds]));
    const restore: CheckpointFileChange[] = [];
    const kept: CheckpointFileChange[] = [];
    const overlapFiles: NonNullable<GetProjectCheckpointResponse['overlapFiles']> = [];
    const runOrder = (ids: Iterable<string>) => overlap.runs.map(run => run.runId).filter(id => new Set(ids).has(id));
    const swaps = starterSwapsSince(starters, Date.parse(entry.checkpoint.createdAt), [...overlapping]);
    const swapped = new Set(swaps.files.map(writePathKey));
    for (const change of candidates) {
      const key = writePathKey(change.path);
      const claimedBy = claims.get(key);
      if (swapped.has(key) ? !swaps.stay : own.has(key)) {
        restore.push(change);
        if (claimedBy?.size) overlapFiles.push({ path: change.path, runIds: runOrder(claimedBy), kind: 'shared' });
      } else if (claimedBy?.size || swapped.has(key)) {
        kept.push(change);
      } else {
        restore.push(change);
        const runIds = unclaimed.get(key);
        if (runIds) overlapFiles.push({ path: change.path, runIds: runOrder(runIds), kind: 'unattributed' });
      }
    }
    return { restore, kept, overlapFiles };
  }

  /** `base` with each of `paths` as it is in `from` (or absent where `from` has none). */
  private async overlayTree(base: string, from: string, paths: readonly string[]): Promise<string> {
    const keep = new Set(paths);
    const entries = (await this.git(['ls-tree', '-r', '-z', from])).split('\0').filter(entry => keep.has(entry.slice(entry.indexOf('\t') + 1)));
    const present = new Set(entries.map(entry => entry.slice(entry.indexOf('\t') + 1)));
    const removals = [...keep].filter(file => !present.has(file)).map(file => `0 ${'0'.repeat(base.length)}\t${file}`);
    return this.withIndex(async index => {
      await this.git(['read-tree', base], index);
      await this.git(['update-index', '-z', '--index-info'], index, [...entries, ...removals].map(entry => `${entry}\0`).join(''));
      return (await this.git(['write-tree'], index)).trim();
    });
  }

  /** With `scope: 'run'`, what undoing only this run would put back (see `CheckpointRestoreScope`). */
  async show(id: string, options: RestoreOptions = {}): Promise<GetProjectCheckpointResponse> {
    const scope = options.scope ?? 'project';
    return this.exclusive(async () => {
      const tracked = await this.requireAvailable();
      const { entry, records } = await this.record(id);
      return this.withLiveTree(tracked, async (current, live) => {
        if (scope === 'project') return { checkpoint: entry.checkpoint, currentChanges: await live.changes(entry.tree, current, this.hidesPlan(entry)), busy: await this.busy(), scope };
        const plan = await live.runUndoPlan(entry, records, current, options.starters);
        return { checkpoint: entry.checkpoint, currentChanges: plan.restore, busy: await this.busy(), scope,
          overlapFiles: plan.overlapFiles, keptFiles: plan.kept };
      });
    });
  }

  /**
   * The run's own change: the checkpoint (the project when the run started)
   * against the run's end state — or, while the run has none yet, the current
   * files. With `relative`, only that file, which must be one the run changed.
   */
  async diff(id: string, relative?: string): Promise<{ target: CheckpointDiffTarget; files: ProjectCheckpointFileDiff[]; truncated: boolean }> {
    const filePath = relative === undefined ? undefined : requireRelativePath(relative);
    return this.exclusive(async () => {
      const tracked = await this.requireAvailable();
      const { entry } = await this.record(id);
      // A run that ran alongside others reports only its own files; the window holds theirs too.
      const own = entry.checkpoint.overlap && entry.checkpoint.runChanges
        ? new Set(entry.checkpoint.runChanges.map(change => writePathKey(change.path))) : undefined;
      return this.withRunEnd(entry, tracked, async (end, target, reader) => {
        const result = await reader.treeDiff(entry.tree, end, this.hidesPlan(entry), filePath, own);
        if (filePath !== undefined && result.files.length === 0) {
          throw new CheckpointError('CHECKPOINT_FILE_NOT_CHANGED', 'This run did not change that file');
        }
        return { target, ...result };
      });
    });
  }

  /** One file as it was before the run (`before`) or after it (`after`, the same end state as `diff`). */
  async fileVersion(id: string, relative: string, side: CheckpointFileSide): Promise<{ path: string; bytes: Buffer; target: CheckpointDiffTarget }> {
    const filePath = requireRelativePath(relative);
    return this.exclusive(async () => {
      const tracked = await this.requireAvailable();
      const { entry } = await this.record(id);
      return this.withRunEnd(entry, tracked, async (end, target, reader) => {
        const tree = side === 'before' ? entry.tree : end;
        const [oid, type, size] = (await reader.git(['cat-file', '--batch-check'], undefined, `${tree}:${filePath}\n`)).trim().split(' ');
        if (type !== 'blob' || !oid) throw new CheckpointError('CHECKPOINT_FILE_ABSENT', 'That file does not exist on this side of the run');
        if (Number(size) > CHECKPOINT_DIFF_LIMITS.maxRawFileBytes) throw new CheckpointError('CHECKPOINT_FILE_TOO_LARGE', 'That file is too large to show');
        const bytes = await runProjectGitBytes(this.folder, ['cat-file', 'blob', oid], { maxBuffer: CHECKPOINT_DIFF_LIMITS.maxRawFileBytes + 1, signal: this.signal, gitDir: await this.gitDir(), objects: reader.objects });
        return { path: filePath, bytes, target };
      });
    });
  }

  /** With `scope: 'run'`, undo only this run (see `CheckpointRestoreScope`). */
  async restore(id: string, options: RestoreOptions = {}): Promise<RestoreProjectCheckpointResponse> {
    const scope = options.scope ?? 'project';
    return this.exclusive(async () => {
      const tracked = await this.requireAvailable();
      if (await this.busy()) throw new CheckpointError('CHECKPOINT_BUSY', 'Wait for the project agent runs to finish');
      const { entry, records } = await this.record(id);
      let target = await this.withoutReservedPaths(entry.tree);
      const { checkpoint: backupCheckpoint, tree: backupTree } = await this.snapshotInner({ summary: entry.checkpoint.summary,
        conversationId: entry.checkpoint.conversationId, kind: 'before_restore' }, tracked);
      const kept = scope === 'run' ? (await this.runUndoPlan(entry, records, backupTree, options.starters)).kept : [];
      const leave = kept.map(change => change.path);
      // It left the plan file out, and nobody else takes that file back now: it stays as it is.
      if (entry.planLeftOut && !this.planKept) {
        leave.push(...(await this.changes(target, backupTree, false)).map(change => change.path).filter(isPlanFilePath));
      }
      if (leave.length) target = await this.overlayTree(target, backupTree, leave);
      const restoredFiles = await this.changes(backupTree, target, this.planKept);
      const unix = await this.withLineEndings('lf', restoredFiles.filter(change => change.status === 'modified' && !WINDOWS_SCRIPT.test(change.path)).map(change => change.path));
      await this.withIndex(async index => {
        if (await this.workingTree(index) !== backupTree) {
          throw new CheckpointError('CHECKPOINT_WORKTREE_CONFLICT', 'Files changed after the pre-restore snapshot; no files were restored');
        }
        try {
          // read-tree permits overwriting ignored paths; explicitly protect
          // them before the merge, including file/directory prefix collisions.
          await this.assertIgnoredFilesSafe(target, index);
          await this.git(['read-tree', '-n', '-m', '-u', backupTree, target], index);
          if (await this.busy()) throw new CheckpointError('CHECKPOINT_BUSY', 'Wait for the project agent runs to finish');
          await this.git(['read-tree', '-m', '-u', backupTree, target], index);
        } catch (error) {
          if (error instanceof CheckpointError) throw error;
          throw Object.assign(new CheckpointError('CHECKPOINT_WORKTREE_CONFLICT', 'Files changed during restore or an ignored file blocks the snapshot; the pre-restore checkpoint is retained'), { cause: error });
        }
      });
      await this.keepUnixLineEndings(unix, target);
      return { checkpoint: entry.checkpoint, backupCheckpoint, restoredFiles, ...(scope === 'run' ? { keptFiles: kept } : {}) };
    });
  }

  private async withLineEndings(endings: 'lf' | 'crlf', files: readonly string[]): Promise<string[]> {
    const found: string[] = [];
    for (const file of files) if (await lineEndings(path.join(this.folder, file)) === endings) found.push(file);
    return found;
  }

  /**
   * In a game's own repository Git follows the user's settings, and Git for Windows then writes LF as
   * CRLF; so does a `.gitattributes` with `text=auto` anywhere. `files` had LF before the undo wrote
   * them: those with CRLF now are written again as stored, unless the game asks for CRLF by name
   * (`eol=crlf`). A checkpoint does not say what a file had before its run, so one that the run itself
   * turned from CRLF into LF stays LF. The contents are back by now: this never fails the undo.
   */
  private async keepUnixLineEndings(files: readonly string[], target: string): Promise<void> {
    try {
      const converted = await this.withLineEndings('crlf', files);
      if (!converted.length) return;
      // A fresh index knows no file's size and time, so Git takes none of them for up to date.
      await this.withIndex(async index => {
        await this.git(['read-tree', target], index);
        await this.git(['-c', 'core.autocrlf=input', 'checkout-index', '--force', '-z', '--stdin'], index, `${converted.join('\0')}\0`);
      });
    } catch (error) {
      warnCheckpointFailureOnce((message, detail) => console.warn(message, detail), this.folder, '[checkpoints] could not keep the line endings of undone files', {}, error);
    }
  }

  /** Explicitly opted-in initialization is the only operation allowed to create HEAD/index. */
  async enable(): Promise<ListProjectCheckpointsResponse> {
    return this.exclusive(async () => {
      if (await this.busy()) throw new CheckpointError('CHECKPOINT_BUSY', 'Wait for the project agent runs to finish');
      const available = await this.availability();
      if (available.status === 'available') return this.list();
      if (available.reason !== 'not_git') throw new CheckpointError('CHECKPOINT_UNAVAILABLE', available.reason);
      await initializeProjectGit((args, input) => this.git(args, undefined, input), 'OpenPixo: enable version protection');
      return this.list();
    });
  }
}

/** Runs `work` once everything queued for the project before it has settled, whatever became of that. */
async function queued<T>(key: string, work: () => Promise<T>): Promise<T> {
  const pending = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  locks.set(key, pending);
  try { return await pending; }
  finally { if (locks.get(key) === pending) locks.delete(key); }
}

/**
 * Removing the disposable index is housekeeping, never part of the operation's result. On Windows a
 * Git process that was just stopped, or a virus scanner, can still hold `<index>.lock`, and `unlink`
 * then fails with EBUSY or EPERM. A finished snapshot must not be reported as failed for that: the
 * leftover file has a unique name, so it blocks nothing.
 */
async function removeDisposableIndex(index: string): Promise<void> {
  for (const file of [index, `${index}.lock`]) {
    try { await rm(file, { force: true, maxRetries: 3, retryDelay: 100 }); }
    catch { /* Best effort, see above. */ }
  }
}

/** `crlf` with at least one CRLF, `lf` with only LF; null without line breaks, and for what is no text file. */
async function lineEndings(file: string): Promise<'lf' | 'crlf' | null> {
  try {
    const found = await lstat(file);
    if (!found.isFile() || found.size > LINE_ENDINGS_MAX_BYTES) return null;
    const bytes = await readFile(file);
    if (bytes.includes(0) || !bytes.includes('\n')) return null;
    return bytes.includes('\r\n') ? 'crlf' : 'lf';
  } catch { return null; }
}

/** Keeps a snapshot's index for the next one. Best effort: without it the next read is only slower. */
async function keepStatCache(index: string, cache: string, scanStarted: number): Promise<void> {
  const next = `${cache}-${randomUUID()}`;
  try {
    await copyFile(index, next);
    await utimes(next, scanStarted, scanStarted);
    await rename(next, cache);
  } catch { await rm(next, { force: true }).catch(() => {}); }
}

/** Waits for shared work, but no longer than this caller's signal allows; the work itself goes on. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    work.then(
      value => { signal.removeEventListener('abort', abort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', abort); reject(error); },
    );
  });
}

function requireRelativePath(raw: string): string {
  const relative = checkpointRelativePath(raw);
  if (relative === null) throw new CheckpointError('CHECKPOINT_PATH_INVALID', 'Use a path inside the project, relative to its folder');
  return relative;
}

function countLines(file: ProjectCheckpointFileDiff): number {
  return file.hunks.reduce((total, hunk) => total + hunk.lines.length, 0);
}

/** The path a `diff --git a/<p> b/<p>` header names (no renames, so both sides match); null when Git quoted it. */
function diffSectionPath(section: string): string | null {
  const newline = section.indexOf('\n');
  const body = section.slice('diff --git '.length, newline === -1 ? section.length : newline);
  if (!body.startsWith('a/')) return null;
  const length = (body.length - 'a/'.length - ' b/'.length) / 2;
  if (!Number.isInteger(length) || length <= 0) return null;
  const left = body.slice(2, 2 + length);
  return body.slice(2 + length) === ` b/${left}` ? left : null;
}

/** Keep each `git diff` argv well under Windows' command-line limit. */
function pathspecBatches(paths: string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let length = 0;
  for (const item of paths) {
    if (current.length && length + item.length > 16_000) { batches.push(current); current = []; length = 0; }
    current.push(item);
    length += item.length + 12;
  }
  if (current.length) batches.push(current);
  return batches;
}
