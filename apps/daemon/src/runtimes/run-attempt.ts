/**
 * What one attempt of an agent run holds, and the one place that gives it back.
 *
 * A run can start its agent more than once: an automatic retry keeps the run
 * object and its id. So an attempt releases only what it took itself. The old
 * agent's close can arrive after the retry has started, and must leave the
 * retry's tool token, event sink and run handle alone.
 */
import type { ToolTokenGrant, ToolTokenRegistry } from '../tool-tokens.js';

/** How often the tool token is renewed while the user decides; far below its shortest life of 15 minutes. */
const USER_WAIT_TOKEN_REFRESH_MS = 5 * 60_000;

/** The part of a run that `runs.ts` calls once when the run ends, however it ends. */
export interface FinalizableRun {
  onFinalize?: (() => void) | null | undefined;
}

/**
 * Adds a release to the end of the run, after the ones already there. A retry
 * adds its own and never replaces an earlier one: a run that ends while its
 * retry is still being prepared must also release what the first attempt left.
 */
export function onRunFinalize(run: FinalizableRun, release: () => void): void {
  const earlier = run.onFinalize;
  run.onFinalize = () => {
    try {
      earlier?.();
    } finally {
      release();
    }
  };
}

/**
 * What one attempt writes on the run, as the next attempt must find it: the same
 * as on a new run. Anything on the run that describes a single attempt and is read
 * when the run ends belongs here, or the retry is judged by the attempt before it.
 */
export function freshAttemptState() {
  return {
    child: null,
    processGroupId: null,
    protocolSession: null,
    exitCode: null,
    signal: null,
    error: null,
    errorCode: null,
    stdinOpen: false,
    // Set by a clean end of the turn. Left behind, an attempt that ended cleanly
    // with nothing to show would vouch for a retry that crashed.
    turnCompletedCleanly: false,
    terminalTrigger: null,
  };
}

export interface RunAttempt {
  /** Receives the run's tool-side events. Does nothing once the attempt is disposed. */
  listen(sink: (payload: unknown) => unknown, handle: object): void;
  /** Adds something to release with the attempt. It must be safe to release twice. */
  holds(release: () => void): void;
  /** Starts the no-output watchdog again from zero. Does nothing once the attempt is disposed. */
  armWatchdog(onSilence: () => void, delayMs: number): void;
  clearWatchdog(): void;
  /** Gives the tool token its full life again. */
  keepToolToken(): void;
  /**
   * The user is asked to allow something and may be away for hours, so silence means nothing: the
   * watchdog rests until it is armed again. The tool token stays alive meanwhile, because the agent
   * goes on in the same process once the user is back.
   */
  waitForUser(): void;
  /**
   * Gives back everything this attempt holds. Safe to call again: a file that
   * Windows still had locked the first time gets another try when the run ends.
   */
  dispose(): void;
}

export function createRunAttempt(input: {
  run: FinalizableRun;
  runId: string;
  toolToken: Pick<ToolTokenGrant, 'token'> | null;
  toolTokens: Pick<ToolTokenRegistry, 'revokeToken' | 'refreshToken'>;
  toolTokenTtlMs?: number;
  /** Shared by every attempt of every run, keyed by run id. */
  eventSinks: Map<string, unknown>;
  runHandles: Map<string, unknown>;
}): RunAttempt {
  const { runId, toolToken, toolTokens, toolTokenTtlMs, eventSinks, runHandles } = input;
  const releases: Array<() => void> = [];
  let ownSink: unknown;
  let ownHandle: unknown;
  let watchdog: NodeJS.Timeout | null = null;
  let disposed = false;

  const attempt: RunAttempt = {
    listen(sink, handle) {
      if (disposed) return;
      ownSink = sink;
      ownHandle = handle;
      eventSinks.set(runId, sink);
      runHandles.set(runId, handle);
    },
    holds(release) {
      releases.push(release);
    },
    armWatchdog(onSilence, delayMs) {
      attempt.clearWatchdog();
      if (disposed) return;
      watchdog = setTimeout(onSilence, delayMs);
      watchdog.unref?.();
    },
    clearWatchdog() {
      if (watchdog) clearTimeout(watchdog);
      watchdog = null;
    },
    keepToolToken() {
      if (toolToken && !disposed) toolTokens.refreshToken(toolToken.token, toolTokenTtlMs ? { ttlMs: toolTokenTtlMs } : {});
    },
    waitForUser() {
      attempt.keepToolToken();
      attempt.armWatchdog(attempt.waitForUser, USER_WAIT_TOKEN_REFRESH_MS);
    },
    dispose() {
      disposed = true;
      attempt.clearWatchdog();
      if (toolToken) toolTokens.revokeToken(toolToken.token, 'child_exit');
      if (ownSink !== undefined && eventSinks.get(runId) === ownSink) eventSinks.delete(runId);
      if (ownHandle !== undefined && runHandles.get(runId) === ownHandle) runHandles.delete(runId);
      for (const release of releases) {
        try {
          release();
        } catch (error) {
          console.warn('[runs] could not release part of a finished attempt', error);
        }
      }
    },
  };
  // Covers every way a run can end, including a startup that throws before
  // there is a child whose close would do it.
  onRunFinalize(input.run, () => attempt.dispose());
  return attempt;
}
