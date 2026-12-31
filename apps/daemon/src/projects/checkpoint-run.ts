import type { CheckpointFileChange, ProjectCheckpoint } from '@openpixo/contracts';
import { getProject } from '../db.js';
import { ensureProject } from '../projects.js';
import type { RunAnalyticsFacts } from '../services/run-analytics-lifecycle.js';
import { warnCheckpointFailureOnce } from './checkpoint-failure-log.js';
import type { CheckpointStore } from './checkpoint-store.js';
import { markCheckpointRunActive, ProjectCheckpoints, tidyCheckpoints } from './checkpoints.js';
import type { RunSteps } from './run-file-writes.js';

export interface CheckpointRun {
  id: string;
  projectId?: string | null;
  conversationId?: string | null;
  status: string;
  cancelRequested?: boolean;
}

/**
 * The folder a run works in. A managed project has no folder until its first
 * file, and the snapshot of its first run happens before that, so it is created
 * here. An imported folder is the user's own and is never created.
 */
export function checkpointProjectDirectoryResolver(ctx: { db: Parameters<typeof getProject>[0]; PROJECTS_DIR: string }) {
  return async (projectId: string): Promise<string | null> => {
    const project = getProject(ctx.db, projectId);
    return project ? ensureProject(ctx.PROJECTS_DIR, projectId, project.metadata) : null;
  };
}

/**
 * Whether OpenPixo began this game, so that in most of them nobody but the AI works on the files.
 * Not so in a folder that already held a game when the user opened it: only that one gets neither a
 * plan nor a starter (see folder-import.ts).
 */
export function checkpointGameBegunHere(ctx: { db: Parameters<typeof getProject>[0] }) {
  return (projectId: string): boolean => {
    const metadata = getProject(ctx.db, projectId)?.metadata;
    return metadata?.importedFrom !== 'folder' || Boolean(metadata.gamePlan || metadata.gameSetup || metadata.templateId);
  };
}

/** The registry remains authoritative even if snapshot preparation failed. */
export function checkpointProjectBusyReader(runs: { list: (filter: { projectId: string; status: string }) => unknown[] }) {
  return (projectId: string): boolean => runs.list({ projectId, status: 'active' }).length > 0;
}

interface RunCheckpointDependencies {
  projectDirectory: (projectId: string) => string | null | Promise<string | null>;
  /** Where the checkpoints of a project without its own repository live. */
  store?: (projectId: string) => CheckpointStore;
  runs: { wait: (run: CheckpointRun) => Promise<unknown>; isTerminal: (status: string) => boolean };
  warn?: (message: string, detail: unknown) => void;
  /**
   * Told what a finished run changed, when it changed anything: paths are relative to the
   * project's folder. An observer like the snapshot itself: it can never fail the run. The files no
   * step of the run names are told too, but not those of other runs going at the same time.
   */
  onRunChanges?: (event: { projectId: string; runId: string; changes: CheckpointFileChange[] }) => unknown;
  /**
   * The paths a run reports writing so far, absolute or relative to its folder: its tool calls and
   * the daemon's writes for it (`reportedRunFileWrites`). With `steps`, what else it did, they tell
   * its changes from the user's and from those of another run going at the same time.
   */
  reportedWrites?: (run: CheckpointRun) => Iterable<string>;
  steps?: (run: CheckpointRun) => RunSteps | undefined;
  /** See `checkpointGameBegunHere`. */
  begunHere?: (projectId: string) => boolean;
  /** The project's list of checkpoints, or whether it is busy, has changed: a page that shows either reads it again. */
  onListChanged?: (projectId: string) => void;
  /** Whether the app keeps the plan of this game, whose file is then no part of a checkpoint. */
  planKept?: (projectId: string) => boolean;
  /**
   * Told about every run before anything else, so before it can end. `changed` settles after the
   * run did: the paths that changed while it ran and that no other run says are its own, or null
   * when nobody can say. An observer too.
   */
  onRun?: (run: CheckpointRun, changed: Promise<readonly string[] | null>) => void;
}

/** Old undo points are cleaned up when a project has been left alone for this long after a run. */
const TIDY_IDLE_MS = 2 * 60_000;
const tidyTimers = new Map<string, NodeJS.Timeout>();

function tidyWhenIdle(folder: string, store: CheckpointStore | undefined, warn: NonNullable<RunCheckpointDependencies['warn']>): void {
  clearTimeout(tidyTimers.get(folder));
  const timer = setTimeout(() => {
    tidyTimers.delete(folder);
    tidyCheckpoints(folder, store).catch((error: unknown) => {
      // The project was deleted or moved away meanwhile.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      warnCheckpointFailureOnce(warn, folder, '[checkpoints] could not free the space of old undo points', {}, error);
    });
  }, TIDY_IDLE_MS);
  timer.unref();
  tidyTimers.set(folder, timer);
}

/**
 * Preparation finishes before cwd writes. Completion follows the registry's
 * physical terminal signal, since a starter may resolve immediately after spawn.
 * Snapshot failures are observers: they can never reject or suppress the run.
 */
export function createRunCheckpointHook(deps: RunCheckpointDependencies) {
  const warn = deps.warn ?? ((message, detail) => console.warn(message, detail));
  return async (run: CheckpointRun, facts: RunAnalyticsFacts, starter: () => Promise<unknown>): Promise<unknown> => {
    let sayChanged!: (paths: readonly string[] | null) => void;
    const changed = new Promise<readonly string[] | null>(resolve => { sayChanged = resolve; });
    try { deps.onRun?.(run, changed); }
    catch (error) { warn('[checkpoints] a run observer failed', { runId: run.id, error }); }
    if (!run.projectId) return starter();
    let folder: string | null = null;
    let checkpointId: string | null = null;
    let release: (() => void) | undefined;
    const store = deps.store?.(run.projectId);
    const planKept = deps.planKept?.(run.projectId) ?? false;
    const reportedWrites = (): Iterable<string> => {
      try { return deps.reportedWrites?.(run) ?? []; } catch { return []; }
    };
    const begunHere = (): boolean => {
      try { return deps.begunHere?.(run.projectId!) ?? false; } catch { return false; }
    };
    const listChanged = (): void => {
      try { if (run.projectId) deps.onListChanged?.(run.projectId); }
      catch (error) { warn('[checkpoints] a list observer failed', { runId: run.id, error }); }
    };
    try {
      folder = await deps.projectDirectory(run.projectId);
      if (folder) {
        release = await markCheckpointRunActive(folder, { runId: run.id, reportedWrites });
        const body = facts.body;
        const summary = typeof body.currentPrompt === 'string' ? body.currentPrompt : typeof body.message === 'string' ? body.message : '';
        // A run waits for its snapshot at most this long, counted from the project's turn: recording
        // the end of a heavy run before it can take longer than that. A big game's first snapshot
        // takes longer too; it goes on without the run and makes the next one quick (see ProjectCheckpoints).
        const checkpoint = await new ProjectCheckpoints(folder, undefined, store, planKept).snapshot({
          runId: run.id, conversationId: run.conversationId ?? null, summary,
        }, 20_000);
        checkpointId = checkpoint?.id ?? null;
      }
    } catch (error) {
      warnCheckpointFailureOnce(warn, folder ?? run.projectId, '[checkpoints] automatic snapshot failed; continuing agent run', { runId: run.id }, error);
    }
    listChanged();

    const notifyChanges = (changes: CheckpointFileChange[]): void => {
      const projectId = run.projectId;
      if (!deps.onRunChanges || !projectId) return;
      void (async () => deps.onRunChanges!({ projectId, runId: run.id, changes }))()
        .catch(error => warn('[checkpoints] a run-changes observer failed', { runId: run.id, error }));
    };
    // Everything a run made is stored now, and hundreds of megabytes of new art can outlast the clock.
    // What Git stored until then stays, so a second go has only the rest to do.
    const recordEnd = async (into: string, id: string, goes = 2): Promise<ProjectCheckpoint> => {
      const clock = AbortSignal.timeout(20_000);
      try { return await new ProjectCheckpoints(into, clock, store, planKept).finish(id, { reportedWrites: reportedWrites(), steps: deps.steps?.(run), begunHere: begunHere() }); }
      catch (error) {
        if (!clock.aborted || goes === 1) throw error;
        return recordEnd(into, id, goes - 1);
      }
    };
    let completion: Promise<void> | undefined;
    const finish = (): Promise<void> => {
      completion ??= (async () => {
        let paths: string[] | null = null;
        try {
          if (folder && checkpointId) {
            const checkpoint = await recordEnd(folder, checkpointId);
            const own = new Set(checkpoint.runChanges?.map(change => change.path));
            const changes = [...checkpoint.runChanges ?? [], ...(checkpoint.unknownChanges ?? []).filter(change => !own.has(change.path))];
            if (changes.length) notifyChanges(changes);
            paths = [...new Set([...changes, ...checkpoint.overlap?.unattributed ?? []].map(change => change.path))];
          }
        } catch (error) {
          warnCheckpointFailureOnce(warn, folder ?? run.projectId ?? '', '[checkpoints] could not record completed run changes', { runId: run.id }, error);
        }
        finally {
          release?.();
          sayChanged(paths);
          listChanged();
          if (folder && checkpointId) tidyWhenIdle(folder, store, warn);
        }
      })();
      return completion;
    };
    // Register before calling the starter, including synchronous first-tick failures.
    const terminal = deps.runs.wait(run);
    if (run.cancelRequested || deps.runs.isTerminal(run.status)) { await finish(); return; }
    let result: unknown;
    try { result = await starter(); }
    catch (error) { await finish(); throw error; }
    try { await terminal; }
    catch (error) { warn('[checkpoints] could not observe run completion', { runId: run.id, error }); }
    await finish();
    return result;
  };
}
