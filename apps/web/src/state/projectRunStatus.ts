/**
 * Fold a project's runs down to the one status a UI should show for it.
 *
 * This mirrors the daemon's own composition (`normalizeProjectDisplayStatus` /
 * `composeProjectDisplayStatus` in `apps/daemon/src/server.ts`, which
 * `GET /api/projects` uses) because the web app cannot always read that
 * result: `Project.status` is attached ONLY by the unscoped `GET /api/projects`,
 * and a workspace-scoped session never sees it. Those sessions have to derive
 * the same answer from the runs feed instead — hence this module.
 *
 * Keep the two in step. Where they intentionally differ, it is called out
 * below.
 */
import type { ChatRunAhead, ChatRunStatusResponse, ProjectDisplayStatus } from '@openpixo/contracts';
import type { Dict } from '../i18n/types';

/**
 * Localized name per status — the single source for every surface that spells
 * one out. Lives here rather than in a component so the app shell can label a
 * status without importing a whole page module.
 */
export const STATUS_LABEL_KEYS = {
  not_started: 'designs.status.notStarted',
  queued: 'designs.status.queued',
  running: 'designs.status.running',
  awaiting_input: 'designs.status.awaitingInput',
  incomplete: 'designs.status.incomplete',
  succeeded: 'designs.status.succeeded',
  failed: 'designs.status.failed',
  canceled: 'designs.status.canceled',
} as const satisfies Record<ProjectDisplayStatus, keyof Dict>;

const TERMINAL_RUN_STATUSES = new Set(['succeeded', 'failed', 'canceled']);

/** Whether a run has stopped for good, as opposed to queued or in flight. */
export function isTerminalRunStatus(status: string): boolean {
  return TERMINAL_RUN_STATUSES.has(status);
}

/** The newest run per project, split by whether it has finished. */
interface RunFold {
  /** The runs under way, which outrank any history. `running` when any of them is: one that waits behind another chat is `queued`. `waits` is true when any of them waits for an approval. */
  active?: { status: 'queued' | 'running'; waits: boolean };
  ahead?: Record<string, ChatRunAhead>;
  /** Newest terminal run, already resolved to its display status. */
  terminal?: { status: ProjectDisplayStatus; updatedAt: number; runId: string };
}

/**
 * What a finished run should be called.
 *
 * A `succeeded` run that ended with unfinished declared work must not read as
 * plain "done" — that is the exact lie #1247 / #1060 reported. The daemon draws
 * the same distinction in `projectDisplayStatusForRunRow`. Exported so the one
 * other surface that groups runs by outcome (the desktop pet's task centre)
 * applies the identical rule instead of restating it.
 */
export function terminalRunDisplayStatus(
  run: ChatRunStatusResponse,
): 'succeeded' | 'incomplete' | 'failed' | 'canceled' {
  if (run.status === 'succeeded' && run.endedWithUnfinishedWork) return 'incomplete';
  return run.status as 'succeeded' | 'failed' | 'canceled';
}

/**
 * A project's folded status plus the identity of the finished run behind it.
 *
 * The run id is what lets a consumer acknowledge a notice PER RUN rather than
 * per project: "the user has seen that r1 finished" stays true after r2
 * finishes, and r2 is a new notice. A project-keyed acknowledgement cannot tell
 * the two apart once the running phase in between goes unobserved.
 */
export interface ProjectRunSummary {
  status: ProjectDisplayStatus;
  /** A turn is under way, also while it waits for the user and `status` says so. */
  active: boolean;
  /** By run: which one of another chat goes first. Absent when none waits. */
  ahead?: Readonly<Record<string, ChatRunAhead>>;
  /** The newest terminal run, when the project has one. */
  latestTerminalRunId?: string;
  latestTerminalUpdatedAt?: number;
}

/**
 * `Map<projectId, ProjectRunSummary>` for every project the runs cover.
 *
 * `awaitingInputProjectIds` comes from the same `/api/runs` response and is
 * what lets a blocked project be told apart from a finished one; the run that
 * asked the question reports `succeeded` and exits. Pass an empty list when the
 * daemon is too old to send it — the result then simply never says
 * `awaiting_input`, which is the pre-existing behaviour, not a regression.
 */
export function foldRunsToProjectRunSummaries(
  runs: ChatRunStatusResponse[],
  awaitingInputProjectIds: readonly string[] = [],
): Map<string, ProjectRunSummary> {
  const folds = new Map<string, RunFold>();

  for (const run of runs) {
    if (!run.projectId) continue;
    const fold = folds.get(run.projectId) ?? {};
    if (TERMINAL_RUN_STATUSES.has(run.status)) {
      if (!fold.terminal || run.updatedAt > fold.terminal.updatedAt) {
        fold.terminal = {
          status: terminalRunDisplayStatus(run),
          updatedAt: run.updatedAt,
          runId: run.id,
        };
      }
      // Deliberate divergence from the daemon: `normalizeProjectDisplayStatus`
      // folds `queued` into `running`, because its consumers only ever needed
      // "is it working". `queued` is kept distinct here so a caller can pace
      // its indicator differently (a queued project has not started yet). Both
      // still mean the same thing to anyone who only checks for `running`, and
      // nothing downstream may colour them apart.
    } else if (run.status === 'queued' || run.status === 'running') {
      fold.active = {
        status: run.status === 'running' || fold.active?.status === 'running' ? 'running' : 'queued',
        waits: run.approvalWait !== undefined || fold.active?.waits === true,
      };
      if (run.waitsFor) fold.ahead = { ...fold.ahead, [run.id]: run.waitsFor };
    }
    folds.set(run.projectId, fold);
  }

  const awaitingInput = new Set(awaitingInputProjectIds);
  const summaries = new Map<string, ProjectRunSummary>();
  for (const [projectId, fold] of folds) {
    // An in-flight run outranks history, matching the daemon's
    // `activeRunStatuses ?? latestRunStatuses` precedence.
    const base = fold.active?.waits ? 'awaiting_input' : fold.active?.status ?? fold.terminal?.status ?? 'not_started';
    // Only `succeeded` is superseded by a pending question — a failed or
    // canceled run leaves nothing to answer. Same narrow rule as
    // `composeProjectDisplayStatus`.
    const status = base === 'succeeded' && awaitingInput.has(projectId) ? 'awaiting_input' : base;
    // The terminal run is reported even while a newer run is in flight: it is
    // still the newest FINISHED run, which is what an acknowledgement names.
    summaries.set(projectId, {
      status,
      active: fold.active !== undefined,
      ...(fold.ahead ? { ahead: fold.ahead } : {}),
      ...(fold.terminal
        ? {
            latestTerminalRunId: fold.terminal.runId,
            latestTerminalUpdatedAt: fold.terminal.updatedAt,
          }
        : {}),
    });
  }
  return summaries;
}

/**
 * Which finished run the user has already looked at, per project (per product:
 * 点进去之后对号换回默认 icon).
 *
 * Invariant: a ✓ is acknowledged for ONE specific finished run — the value is
 * that run's id — and a newer finished run is a new notice. Keyed on the run
 * rather than the project so the acknowledgement stays correct even when no
 * surface was polling for the whole of the next run: the newest terminal run's
 * id no longer matches and the ✓ shows again. Only a project whose live status
 * is `succeeded` consults this at all.
 *
 * Persisted so a reload, which re-reads the same runs feed, does not re-raise
 * every ✓ the user has already cleared. The key predates the shared feed (it
 * was the rail's own), and is kept so existing acknowledgements survive.
 */
export type AcknowledgedRuns = Readonly<Record<string, string>>;

export const ACKNOWLEDGED_RUNS_STORAGE_KEY = 'pixo.entry.railRecentSeenDone';

export function readStoredAcknowledgedRuns(): AcknowledgedRuns {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ACKNOWLEDGED_RUNS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    // Anything but a plain object of run ids — including a bare list of
    // project ids, which cannot say which run it meant — reads as "nothing
    // acknowledged". The worst case is one ✓ the user has already seen, never a
    // missing one.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const acknowledged: Record<string, string> = {};
    for (const [projectId, runId] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof runId === 'string' && runId) acknowledged[projectId] = runId;
    }
    return acknowledged;
  } catch {
    return {};
  }
}

export function writeStoredAcknowledgedRuns(acknowledged: AcknowledgedRuns): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ACKNOWLEDGED_RUNS_STORAGE_KEY, JSON.stringify(acknowledged));
  } catch {
    // Private mode / storage disabled: the ✓ still clears for this session.
  }
}

/**
 * The status a glyph surface should DRAW for a project — the one display
 * mapping every surface (the rail's 最近项目 rows, the workspace tab switcher)
 * applies, so they can never tell different stories about the same project
 * (OPEND-2795).
 *
 * An acknowledged ✓ is DROPPED (`undefined`: the row goes back to its default
 * mark), not drawn quieter. Every other status is live and stays: a running,
 * blocked or failed project is not a notice the user can spend.
 */
export function displayStatusForSummary(
  projectId: string,
  summary: ProjectRunSummary,
  acknowledged: AcknowledgedRuns,
): ProjectDisplayStatus | undefined {
  if (
    summary.status === 'succeeded'
    && summary.latestTerminalRunId !== undefined
    && acknowledged[projectId] === summary.latestTerminalRunId
  ) {
    return undefined;
  }
  return summary.status;
}

/**
 * `Map<projectId, ProjectDisplayStatus>` for every project the runs cover —
 * the status half of {@link foldRunsToProjectRunSummaries}, for consumers that
 * only draw a glyph and never acknowledge anything.
 */
export function foldRunsToProjectStatuses(
  runs: ChatRunStatusResponse[],
  awaitingInputProjectIds: readonly string[] = [],
): Map<string, ProjectDisplayStatus> {
  const statuses = new Map<string, ProjectDisplayStatus>();
  for (const [projectId, summary] of foldRunsToProjectRunSummaries(runs, awaitingInputProjectIds)) {
    statuses.set(projectId, summary.status);
  }
  return statuses;
}
