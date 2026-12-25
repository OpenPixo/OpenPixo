import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

import type Database from 'better-sqlite3';
import {
  buildRunFinishedV4Aliases,
  type TrackingRunCancelOrigin,
  type TrackingRunTerminalIntegrity,
  type TrackingRunTerminalTrigger,
  type RunTaskLineageProps,
} from '@openpixo/contracts/analytics';
import type { RunOutcomeFacts } from '@openpixo/contracts';

import { appendMessageStatusEvent } from '../db.js';
import {
  normalizeAnalyticsCaptureResult,
  type AnalyticsCaptureResult,
} from '../analytics.js';
import { classifyRunFailure } from '../run-failure-classification.js';
import { summarizeRunDiagnosticsForAnalytics } from '../run-diagnostics.js';
import { readRunStorageAnalytics } from '../storage/run-storage-analytics.js';
import { deriveRunErrorCode, runResultFromStatus } from '../run-result.js';
import { runAskedUserQuestion } from './run-artifacts.js';
import {
  interruptDurableRunAfterDaemonRestart,
  RESTART_ERROR_CODE,
  RESTART_ERROR_MESSAGE,
  type RestartRecoverableDurableRunState,
} from './run-restart-recovery.js';
import {
  beginPosthogTerminalDelivery,
  classifyMatureUnfinishedRun,
  finalizePosthogTerminalDelivery,
  markTerminalLifecycleReconciled,
  terminalLifecycleForPosthogLocalQueue,
  terminalLifecycleSnapshot,
  type RunTerminalLifecycleV1,
} from '../observability/run-terminal-lifecycle.js';
import {
  normalizeTelemetryAppVersion,
  normalizeTelemetryAppVersionInfo,
  UNKNOWN_APP_VERSION,
  type AppVersionInfo,
} from '../app-version.js';

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'canceled']);
const RECONCILED_STATUS_MESSAGE = 'Run terminal state reconciled after daemon restart.';
const PRESERVED_TERMINAL_INTEGRITY = new Set<TrackingRunTerminalIntegrity>([
  'duplicate',
  'late',
  'reconciled',
  'overwritten',
  'permanently_missing',
  'post_terminal_activity',
]);

function recoveredTerminalIntegrity(value: unknown): TrackingRunTerminalIntegrity {
  return typeof value === 'string'
    && PRESERVED_TERMINAL_INTEGRITY.has(value as TrackingRunTerminalIntegrity)
    ? value as TrackingRunTerminalIntegrity
    : 'reconciled';
}

function acknowledgeReadableTerminalPersistence(
  lifecycle: RunTerminalLifecycleV1,
): RunTerminalLifecycleV1 {
  const acknowledged = {
    ...lifecycle,
    terminalPersistence: {
      status: 'acknowledged' as const,
      errorType: null,
    },
  };
  return {
    ...acknowledged,
    unfinishedState: classifyMatureUnfinishedRun({
      runStatus: 'terminal',
      terminalLifecycle: acknowledged,
    }),
  };
}

interface AnalyticsRecovery {
  context: Record<string, unknown>;
  properties: Record<string, unknown>;
  insertId: string;
  completedAt?: number;
}

interface DurableRunState extends RestartRecoverableDurableRunState, RunOutcomeFacts {
  schemaVersion: 1;
  id: string;
  projectId: string | null;
  conversationId: string | null;
  assistantMessageId: string | null;
  agentId: string | null;
  appVersionInfo?: AppVersionInfo;
  cancelOrigin?: TrackingRunCancelOrigin | null;
  terminalTrigger?: TrackingRunTerminalTrigger | null;
  createdAt: number;
  userPrompt?: string;
  model?: string;
  resolvedModelId?: string;
  preflightAgentCliVersion?: string;
  reasoning?: string;
  skillId?: string;
  clientType?: 'desktop' | 'web' | 'unknown';
  analyticsTelemetry?: Record<string, unknown>;
  promptTelemetry?: Record<string, unknown>;
  promptCache?: Record<string, unknown>;
  analyticsRecovery?: AnalyticsRecovery;
  cumulativeRetryAttemptCount?: number;
  retryAttemptCount?: number;
  manualResumeAttemptCount?: number;
  runtimeGenerationId?: string | null;
  terminalLifecycle?: RunTerminalLifecycleV1;
}

interface AnalyticsLike {
  capture(args: {
    eventName: string;
    context: Record<string, unknown>;
    appVersion: string;
    properties: Record<string, unknown>;
    insertId: string;
  }): unknown | Promise<unknown>;
}

interface ReconciliationOptions {
  analytics: AnalyticsLike;
  appVersion?: string;
  appVersionInfo?: unknown;
  db: Database.Database;
  runsLogDir: string;
  recoverBeforeInterrupt?: (
    state: DurableRunState,
    states: ReadonlyMap<string, DurableRunState>,
    now: number,
  ) => Partial<DurableRunState> | null;
  finalizeTerminalLocally?: (run: DurableRunState, status: string, terminalAt: number) => void;
}

function replayStorageProperties(
  db: ReconciliationOptions['db'],
  state: DurableRunState,
): Record<string, unknown> | null {
  try {
    const properties = readRunStorageAnalytics(db, {
      runId: state.id,
      assistantMessageId: state.assistantMessageId,
    });
    return Object.keys(properties).length > 0 ? properties : null;
  } catch {
    return null;
  }
}

function appVersionForRun(state: DurableRunState, options: ReconciliationOptions): string {
  return normalizeTelemetryAppVersionInfo(state.appVersionInfo)?.version
    ?? normalizeTelemetryAppVersionInfo(options.appVersionInfo)?.version
    ?? normalizeTelemetryAppVersion(options.appVersion)
    ?? UNKNOWN_APP_VERSION;
}

function appVersionInfoForRun(
  state: DurableRunState,
  options: ReconciliationOptions,
): AppVersionInfo | null {
  return normalizeTelemetryAppVersionInfo(state.appVersionInfo)
    ?? normalizeTelemetryAppVersionInfo(options.appVersionInfo);
}

export interface RunTerminalReconciliationResult {
  scanned: number;
  interrupted: number;
  messagesReconciled: number;
  analyticsReplayed: number;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readState(filePath: string): DurableRunState | null {
  try {
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    if (!isObject(value) || value.schemaVersion !== 1) return null;
    if (typeof value.id !== 'string' || typeof value.status !== 'string') return null;
    if (typeof value.createdAt !== 'number' || typeof value.updatedAt !== 'number') return null;
    return value as unknown as DurableRunState;
  } catch {
    return null;
  }
}

function writeState(filePath: string, state: DurableRunState): boolean {
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tempPath, `${JSON.stringify(state)}\n`, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tempPath, filePath);
    return true;
  } catch {
    try { fs.unlinkSync(tempPath); } catch { /* best-effort cleanup */ }
    return false;
  }
}

function readEvents(runsLogDir: string, runId: string): Array<{
  id: number;
  event: string;
  data: unknown;
  timestamp?: number;
}> {
  try {
    return fs.readFileSync(path.join(runsLogDir, runId, 'events.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as unknown)
      .filter((value): value is { id: number; event: string; data: unknown; timestamp?: number } =>
        isObject(value) && typeof value.id === 'number' && typeof value.event === 'string');
  } catch {
    return [];
  }
}

function hydrateRun(state: DurableRunState, events: ReturnType<typeof readEvents>) {
  return {
    id: state.id,
    projectId: state.projectId ?? null,
    conversationId: state.conversationId ?? null,
    assistantMessageId: state.assistantMessageId ?? null,
    agentId: state.agentId ?? null,
    status: state.status,
    exitCode: state.exitCode ?? null,
    signal: state.signal ?? null,
    error: state.error ?? null,
    errorCode: state.errorCode ?? null,
    analyticsTelemetry: state.analyticsTelemetry ?? null,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    events,
    ...(state.userPrompt !== undefined ? { userPrompt: state.userPrompt } : {}),
    ...(state.model !== undefined ? { model: state.model } : {}),
    ...(state.resolvedModelId !== undefined
      ? { resolvedModelId: state.resolvedModelId }
      : {}),
    ...(state.preflightAgentCliVersion !== undefined
      ? { preflightAgentCliVersion: state.preflightAgentCliVersion }
      : {}),
    ...(state.reasoning !== undefined ? { reasoning: state.reasoning } : {}),
    ...(state.skillId !== undefined ? { skillId: state.skillId } : {}),
    ...(state.clientType !== undefined ? { clientType: state.clientType } : {}),
    ...(state.promptTelemetry !== undefined ? { promptTelemetry: state.promptTelemetry } : {}),
    ...(state.promptCache !== undefined ? { promptCache: state.promptCache } : {}),
  };
}

/** The error a failed run's message gets, with the cause, so the chat can say what happened. */
function reconciledErrorEvent(state: DurableRunState | undefined) {
  // A message without a run record was still open when the daemon went away too.
  if (state && state.terminalRecoveryReason !== 'daemon_restart' && state.errorCode !== RESTART_ERROR_CODE) {
    return { label: 'error', detail: state.error ?? RECONCILED_STATUS_MESSAGE, code: state.errorCode };
  }
  const failure = classifyRunFailure({
    result: 'failed',
    status: { status: 'failed', error: RESTART_ERROR_MESSAGE, errorCode: RESTART_ERROR_CODE },
    errorCode: RESTART_ERROR_CODE,
    events: [],
  });
  return {
    label: 'error',
    detail: RESTART_ERROR_MESSAGE,
    code: RESTART_ERROR_CODE,
    failureCategory: failure?.failure_category,
    failureDetail: failure?.failure_detail,
    failureAction: failure?.user_action,
    retryable: failure?.retryable,
  };
}

function reconcileMessages(
  db: Database.Database,
  statesByRunId: Map<string, DurableRunState>,
  now: number,
  deferredRunIds: ReadonlySet<string>,
): number {
  let rows: Array<{ id: string; runId: string | null }> = [];
  try {
    rows = db.prepare(
      `SELECT id, run_id AS runId
         FROM messages
        WHERE run_status IN ('queued', 'running')`,
    ).all() as Array<{ id: string; runId: string | null }>;
  } catch {
    return 0;
  }
  let reconciled = 0;
  for (const row of rows) {
    if (row.runId && deferredRunIds.has(row.runId)) continue;
    reconciled += 1;
    const state = row.runId ? statesByRunId.get(row.runId) : undefined;
    const status = state && TERMINAL_STATUSES.has(state.status) ? state.status : 'failed';
    db.prepare(
      `UPDATE messages
          SET run_status = ?, ended_at = COALESCE(ended_at, ?)
        WHERE id = ? AND run_status IN ('queued', 'running')`,
    ).run(status, state?.updatedAt ?? now, row.id);
    // The daemon ended before `reconcileAssistantMessageOnRunEnd` could say who cancelled. Without
    // an origin the chat takes a canceled reply for the user's own stop.
    if (status === 'canceled' && state?.cancelOrigin) {
      db.prepare('UPDATE messages SET cancel_origin = ? WHERE id = ?').run(state.cancelOrigin, row.id);
    }
    appendMessageStatusEvent(db, row.id, status === 'failed'
      ? reconciledErrorEvent(state)
      : { label: status, detail: RECONCILED_STATUS_MESSAGE });
  }
  return reconciled;
}

export async function reconcileDurableRunTerminals(
  options: ReconciliationOptions,
): Promise<RunTerminalReconciliationResult> {
  const result: RunTerminalReconciliationResult = {
    scanned: 0,
    interrupted: 0,
    messagesReconciled: 0,
    analyticsReplayed: 0,
  };
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(options.runsLogDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  let states = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      filePath: path.join(options.runsLogDir, entry.name, 'state.json'),
      state: readState(path.join(options.runsLogDir, entry.name, 'state.json')),
    }))
    .filter((entry): entry is { filePath: string; state: DurableRunState } => entry.state !== null);
  result.scanned = states.length;
  const now = Date.now();
  const reconciliationGenerationId = randomUUID();
  const interruptedRunIds = new Set<string>();

  const deferredRunIds = new Set<string>();
  if (options.recoverBeforeInterrupt) {
    const originalStates = new Map(states.map(entry => [entry.state.id, entry.state]));
    states = states.filter(entry => {
      try {
        const recovered = options.recoverBeforeInterrupt!(entry.state, originalStates, now);
        if (!recovered) return true;
        const next = { ...entry.state, ...recovered };
        // A validated local verdict can correct a previously derived restart
        // failure. Its stale marker would otherwise replay a failed SSE end
        // even though the durable status has now been repaired to succeeded.
        if (recovered.status === 'succeeded' && entry.state.status === 'failed'
          && entry.state.errorCode === RESTART_ERROR_CODE
          && entry.state.terminalRecoveryReason === 'daemon_restart') {
          delete next.terminalRecoveryReason;
          if (next.terminalTrigger === 'daemon_restart') delete next.terminalTrigger;
        }
        if (!writeState(entry.filePath, next)) {
          // SQL may already be committed. Leave the original physical snapshot
          // untouched for the next local replay, rather than interrupting it.
          deferredRunIds.add(entry.state.id);
          console.warn('[runs] local terminal recovery persistence deferred', entry.state.id);
          return false;
        }
        entry.state = next;
        return true;
      } catch (error) {
        // An owner/SQL read failure cannot authorize a successful recovery.
        // Defer this run without preventing siblings from reconciling.
        deferredRunIds.add(entry.state.id);
        console.warn('[runs] local terminal recovery deferred', entry.state.id, error);
        return false;
      }
    });
  }

  for (const entry of states) {
    if (!interruptDurableRunAfterDaemonRestart(entry.state, now)) continue;
    writeState(entry.filePath, entry.state);
    interruptedRunIds.add(entry.state.id);
    result.interrupted += 1;
  }

  // Repair both newly interrupted Runs and terminal state snapshots that may
  // have survived a crash before their local terminal outbox write.
  for (const { state } of states) {
    if (state.status !== 'failed' && state.status !== 'canceled') continue;
    try {
      options.finalizeTerminalLocally?.(
        state,
        state.status,
        state.terminalAt ?? state.updatedAt,
      );
    } catch (error) {
      console.warn(
        '[runs] terminal local finalizer failed during restart reconciliation',
        error,
      );
    }
  }

  const statesByRunId = new Map(states.map((entry) => [entry.state.id, entry.state]));
  result.messagesReconciled = reconcileMessages(options.db, statesByRunId, now, deferredRunIds);
  // Replay incomplete local Run delivery.
  for (const entry of states) {
    const { state } = entry;
    const needsAnalytics = Boolean(
      state.analyticsRecovery && !state.analyticsRecovery.completedAt,
    );
    if (!needsAnalytics) continue;

    const recoveryReason = state.terminalRecoveryReason ?? 'analytics_incomplete';
    const events = readEvents(options.runsLogDir, state.id);
    if (needsAnalytics && state.analyticsRecovery) {
      state.terminalLifecycle = markTerminalLifecycleReconciled(
        acknowledgeReadableTerminalPersistence(
          state.terminalLifecycle ?? terminalLifecycleSnapshot({
            cumulativeRetryAttemptCount: state.cumulativeRetryAttemptCount,
            retryAttemptCount: state.retryAttemptCount,
            manualResumeAttemptCount: state.manualResumeAttemptCount,
            runtimeGenerationId: state.runtimeGenerationId,
            cancelOrigin: state.cancelOrigin ?? null,
            terminalTrigger: state.terminalTrigger ?? null,
            terminalIntegrity: recoveredTerminalIntegrity(
              state.analyticsRecovery.properties.terminal_integrity,
            ),
            terminalPersistence: {
              status: 'acknowledged',
              errorType: null,
            },
          }),
        ),
        reconciliationGenerationId,
      );
      state.terminalLifecycle = beginPosthogTerminalDelivery(state.terminalLifecycle);
      writeState(entry.filePath, state);
      const terminalLifecycleForCapture = terminalLifecycleForPosthogLocalQueue(
        state.terminalLifecycle,
      );
      const failed = state.status === 'failed';
      const runResult = runResultFromStatus(state.status);
      const errorCode = failed
        ? recoveryReason === 'daemon_restart'
          ? state.errorCode ?? RESTART_ERROR_CODE
          : deriveRunErrorCode(state)
        : undefined;
      const failure = failed
        ? classifyRunFailure({
            result: runResult,
            status: state,
            ...(errorCode ? { errorCode } : {}),
            agentId: state.agentId,
            cancelOrigin: state.cancelOrigin ?? null,
            terminalTrigger: state.terminalTrigger ?? null,
            events,
          })
        : undefined;
      const properties: Record<string, unknown> = {
        ...state.analyticsRecovery.properties,
        area: state.analyticsRecovery.properties.area === 'design_system_generation'
          ? 'design_system_generation'
          : 'chat_panel',
        result: runResult,
        artifact_count: state.artifactCount ?? 0,
        asked_user_question: runAskedUserQuestion(events),
        total_duration_ms: Math.max(0, state.updatedAt - state.createdAt),
        terminal_reconciled: true,
        terminal_integrity: terminalLifecycleForCapture.terminalIntegrity,
        terminal_recovery_reason: recoveryReason,
        run_attempt: terminalLifecycleForCapture.runAttempt,
        ...(terminalLifecycleForCapture.runtimeGenerationId
          ? { runtime_generation_id: terminalLifecycleForCapture.runtimeGenerationId }
          : {}),
        termination_origin: terminalLifecycleForCapture.terminationOrigin,
        terminal_persistence_status:
          terminalLifecycleForCapture.terminalPersistence.status,
        terminal_persistence_error_type:
          terminalLifecycleForCapture.terminalPersistence.errorType,
        posthog_delivery_status: terminalLifecycleForCapture.posthogDelivery.status,
        posthog_acknowledgement:
          terminalLifecycleForCapture.posthogDelivery.acknowledgement,
        posthog_delivery_attempt_count:
          terminalLifecycleForCapture.posthogDelivery.attemptCount,
        posthog_error_type: terminalLifecycleForCapture.posthogDelivery.errorType,
        reconciliation_generation:
          terminalLifecycleForCapture.reconciliation?.generationId,
        reconciliation_integrity:
          terminalLifecycleForCapture.reconciliation?.integrity,
        mature_unfinished_state: terminalLifecycleForCapture.unfinishedState,
        duplicate_terminal_count: terminalLifecycleForCapture.duplicateTerminalCount,
        late_terminal_count: terminalLifecycleForCapture.lateTerminalCount,
        ...(errorCode ? { error_code: errorCode } : {}),
        ...(failure ?? {}),
        ...summarizeRunDiagnosticsForAnalytics({
          events,
          exitCode: state.exitCode ?? null,
          signal: state.signal ?? null,
          cancelRequested: state.status === 'canceled',
        }),
      };
      const taskLineage: RunTaskLineageProps = {
        task_execution_id:
          typeof properties.task_execution_id === 'string'
            ? properties.task_execution_id
            : state.id,
        initial_run_id:
          typeof properties.initial_run_id === 'string'
            ? properties.initial_run_id
            : state.id,
        task_run_index:
          typeof properties.task_run_index === 'number'
            ? properties.task_run_index
            : 0,
        ...(typeof properties.source_run_id === 'string'
          ? { source_run_id: properties.source_run_id }
          : {}),
        ...(typeof properties.recovery_action_type === 'string'
          ? {
              recovery_action_type: properties.recovery_action_type as NonNullable<
                RunTaskLineageProps['recovery_action_type']
              >,
            }
          : {}),
        ...(typeof properties.recovery_action_instance_id === 'string'
          ? { recovery_action_instance_id: properties.recovery_action_instance_id }
          : {}),
      };
      Object.assign(properties, buildRunFinishedV4Aliases(properties, taskLineage));
      // A run that died with its daemon never emitted storage fields, and it is
      // the heaviest runs that die. Re-measure from SQLite for the emitted copy.
      const storageProperties = replayStorageProperties(options.db, state);
      let captureResult: AnalyticsCaptureResult;
      try {
        captureResult = normalizeAnalyticsCaptureResult(
          await Promise.resolve(options.analytics.capture({
            eventName: 'run_finished',
            context: state.analyticsRecovery.context,
            appVersion: appVersionForRun(state, options),
            properties: storageProperties ? { ...properties, ...storageProperties } : properties,
            insertId: `${state.analyticsRecovery.insertId}-finish`,
          })),
        );
      } catch {
        captureResult = {
          status: 'failed',
          acknowledgement: 'none',
          errorType: 'enqueue_failed',
        };
      }
      state.terminalLifecycle = finalizePosthogTerminalDelivery(
        state.terminalLifecycle,
        captureResult,
      );
      if (captureResult.status !== 'failed') {
        state.analyticsRecovery.completedAt = Date.now();
        result.analyticsReplayed += 1;
      }
      writeState(entry.filePath, state);
    }
  }

  return result;
}
