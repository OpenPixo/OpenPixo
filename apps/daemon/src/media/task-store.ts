import type Database from 'better-sqlite3';
import type { MediaTaskInsert, MediaTaskPatch, MediaTaskRow, MediaTaskStatus } from './tasks.js';
import {
  deleteMediaTask,
  getMediaTask,
  insertMediaTask,
  updateMediaTask,
} from './tasks.js';

export interface LiveMediaTask {
  id: string;
  projectId: string;
  runId?: string | undefined;
  status: MediaTaskStatus;
  surface?: string | undefined;
  model?: string | undefined;
  progress: string[];
  file: unknown | null;
  error: MediaTaskRow['error'];
  startedAt: number;
  endedAt: number | null;
  waiters: Set<() => void>;
  _gcScheduled?: boolean;
  /**
   * The project file this task writes, as `mediaOutputKey` spells it, while it runs. Only
   * the live process needs it: after a restart an unfinished task is interrupted.
   */
  outputKey?: string | undefined;
  /** Ends the work while it runs. Absent for a task paid with credits, which is followed to its file. */
  stop?: (() => void) | undefined;
}

export interface CreateMediaTaskInfo {
  surface?: string | undefined;
  model?: string | undefined;
  runId?: string | undefined;
  /** `mediaOutputKey` of the file the task will write, when the caller named one. */
  outputKey?: string | undefined;
  stop?: (() => void) | undefined;
}

/**
 * One spelling for one project file, so two requests for the same file match however the
 * path was written: forward slashes, and no case, because Windows and macOS ignore it (on
 * Linux two names that differ only in case are then held as one, which costs only a wait).
 * `safeOutput` is the name `sanitizePath` made, the one the file is written under.
 */
export function mediaOutputKey(safeOutput: string): string {
  return safeOutput.replace(/\\/g, '/').toLowerCase();
}

/**
 * Whether a cancelled run takes its unfinished pictures with it: the user stopped it, or deleted its
 * chat or game. One that only makes way for the next message lets them land.
 */
export function cancelEndsMedia(run: { cancelOrigin?: string | null } | null | undefined): boolean {
  return run?.cancelOrigin === 'user_stop' || run?.cancelOrigin === 'project_cleanup';
}

export interface MediaTaskStoreOptions {
  isRunActive?: ((runId: string) => boolean) | undefined;
}

export interface MediaTaskSnapshot {
  taskId: string;
  status: MediaTaskStatus;
  startedAt: number;
  endedAt: number | null;
  progress: string[];
  nextSince: number;
  file?: unknown | null;
  error?: MediaTaskRow['error'];
}

// Terminal tasks receive a bounded cleanup sweep. Tasks owned by an active run
// are retained and reconsidered on the next sweep so a sliding tool token can
// never outlive its pollable result.
export const TASK_TTL_AFTER_DONE_MS = 60 * 60 * 1000;
const MEDIA_TERMINAL_STATUSES = new Set<MediaTaskStatus>(['done', 'failed', 'interrupted']);

export function createMediaTaskStore(
  db: Database.Database,
  options: MediaTaskStoreOptions = {},
): {
  mediaTasks: Map<string, LiveMediaTask>;
  hydrateMediaTask(row: MediaTaskRow): LiveMediaTask;
  getLiveMediaTask(taskId: string): LiveMediaTask | null;
  createMediaTask(taskId: string, projectId: string, info?: CreateMediaTaskInfo): LiveMediaTask;
  liveTaskWritingOutput(projectId: string, outputKey: string): LiveMediaTask | null;
  stopRunTasks(runId: string): void;
  stopProjectTasks(projectId: string): void;
  persistMediaTask(task: LiveMediaTask): void;
  appendTaskProgress(task: LiveMediaTask, line: string): void;
  notifyTaskWaiters(task: LiveMediaTask): void;
  mediaTaskSnapshot(task: LiveMediaTask, since?: number): MediaTaskSnapshot;
} {
  const mediaTasks = new Map<string, LiveMediaTask>();

  function hydrateMediaTask(row: MediaTaskRow): LiveMediaTask {
    const task: LiveMediaTask = {
      id: row.id,
      projectId: row.projectId,
      runId: row.runId,
      status: row.status,
      surface: row.surface,
      model: row.model,
      progress: Array.isArray(row.progress) ? row.progress.slice() : [],
      file: row.file ?? null,
      error: row.error ?? null,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      waiters: new Set(),
    };
    mediaTasks.set(task.id, task);
    return task;
  }

  function getLiveMediaTask(taskId: string): LiveMediaTask | null {
    const cached = mediaTasks.get(taskId);
    if (cached) return cached;
    const row = getMediaTask(db, taskId);
    return row ? hydrateMediaTask(row) : null;
  }

  function createMediaTask(taskId: string, projectId: string, info: CreateMediaTaskInfo = {}): LiveMediaTask {
    const task: LiveMediaTask = {
      id: taskId,
      projectId,
      runId: info.runId,
      status: 'queued',
      surface: info.surface,
      model: info.model,
      progress: [],
      file: null,
      error: null,
      startedAt: Date.now(),
      endedAt: null,
      waiters: new Set(),
      ...(info.outputKey ? { outputKey: info.outputKey } : {}),
      ...(info.stop ? { stop: info.stop } : {}),
    };
    mediaTasks.set(taskId, task);
    const insert: MediaTaskInsert = {
      id: taskId,
      projectId,
      ...(task.runId !== undefined ? { runId: task.runId } : {}),
      status: task.status,
      progress: task.progress,
      file: task.file,
      error: task.error,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      ...(task.surface !== undefined ? { surface: task.surface } : {}),
      ...(task.model !== undefined ? { model: task.model } : {}),
    };
    insertMediaTask(db, insert);
    return task;
  }

  /**
   * The queued or running task of this project that will write this file, if any. Two tasks
   * never write one file at once: the later one would replace whatever the earlier one left,
   * even after someone chose it (2026-12-11, a picked style sample replaced a turn later).
   */
  function liveTaskWritingOutput(projectId: string, outputKey: string): LiveMediaTask | null {
    for (const task of mediaTasks.values()) {
      if (task.projectId === projectId && task.outputKey === outputKey && !MEDIA_TERMINAL_STATUSES.has(task.status)) return task;
    }
    return null;
  }

  function stopTasks(owned: (task: LiveMediaTask) => boolean): void {
    for (const task of mediaTasks.values()) {
      if (owned(task) && !MEDIA_TERMINAL_STATUSES.has(task.status)) task.stop?.();
    }
  }

  /** The turn is over for the user (`cancelEndsMedia`): what it was still making stops too, where that is possible. */
  function stopRunTasks(runId: string): void {
    stopTasks(task => task.runId === runId);
  }

  /** The game is deleted: so does everything still made for it, whichever turn asked for it, or the user. */
  function stopProjectTasks(projectId: string): void {
    stopTasks(task => task.projectId === projectId);
  }

  function persistMediaTask(task: LiveMediaTask): void {
    const patch: MediaTaskPatch = {
      ...(task.runId !== undefined ? { runId: task.runId } : {}),
      status: task.status,
      progress: task.progress,
      file: task.file,
      error: task.error,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      ...(task.surface !== undefined ? { surface: task.surface } : {}),
      ...(task.model !== undefined ? { model: task.model } : {}),
    };
    updateMediaTask(db, task.id, patch);
  }

  function appendTaskProgress(task: LiveMediaTask, line: string): void {
    task.progress.push(line);
    persistMediaTask(task);
    notifyTaskWaiters(task);
  }

  function notifyTaskWaiters(task: LiveMediaTask): void {
    const wakers = Array.from(task.waiters);
    for (const w of wakers) {
      try {
        w();
      } catch {
        // Never let one bad waiter block the rest.
      }
    }
    if (
      MEDIA_TERMINAL_STATUSES.has(task.status) &&
      !task._gcScheduled
    ) {
      task._gcScheduled = true;
      scheduleTerminalTaskGc(task);
    }
  }

  function scheduleTerminalTaskGc(task: LiveMediaTask): void {
    setTimeout(() => {
      if (
        task.waiters.size > 0
        || (task.runId && options.isRunActive?.(task.runId) === true)
      ) {
        scheduleTerminalTaskGc(task);
        return;
      }
      mediaTasks.delete(task.id);
      deleteMediaTask(db, task.id);
    }, TASK_TTL_AFTER_DONE_MS).unref?.();
  }

  function mediaTaskSnapshot(task: LiveMediaTask, since = 0): MediaTaskSnapshot {
    const snapshot: MediaTaskSnapshot = {
      taskId: task.id,
      status: task.status,
      startedAt: task.startedAt,
      endedAt: task.endedAt,
      progress: task.progress.slice(since),
      nextSince: task.progress.length,
    };
    if (task.status === 'done') snapshot.file = task.file;
    if (task.status === 'failed' || task.status === 'interrupted') {
      snapshot.error = task.error;
    }
    return snapshot;
  }

  return {
    mediaTasks,
    hydrateMediaTask,
    getLiveMediaTask,
    createMediaTask,
    liveTaskWritingOutput,
    stopRunTasks,
    stopProjectTasks,
    persistMediaTask,
    appendTaskProgress,
    notifyTaskWaiters,
    mediaTaskSnapshot,
  };
}
