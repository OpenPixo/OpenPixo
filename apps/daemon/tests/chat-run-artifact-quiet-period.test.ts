/**
 * Artifact quiet-period plumbing (#1451).
 *
 * Live-artifact registration now feeds back into the chat-run
 * inactivity watchdog: once the deliverable exists, the daemon
 * switches to a shorter "quiet period" timeout instead of the
 * 10-minute pre-artifact ceiling, and a watchdog trip after the
 * artifact is in place is treated as "agent finished and went idle"
 * rather than "agent stalled with nothing to show".
 *
 * The full watchdog state machine sits inside a deep closure in
 * `startServer`, so these tests pin the emit/handle plumbing at the
 * boundary (via the `__forTest*` exports) and pin the env resolver
 * directly. The integration story — fake agent + live-artifact
 * create over HTTP + run-status check — would require setting up a
 * project, minting a tool token, and reproducing the chat-run path;
 * that is covered by manual verification in the PR body.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __forTestChatRunHandles,
  applyClaudeStreamJsonRunBookkeeping,
  classifyChatRunCloseStatus,
  resolveActiveInactivityTimeoutMs,
  resolveChatRunArtifactQuietPeriodMs,
} from '../src/server.js';

const ENV_KEY = 'PIXO_CHAT_RUN_ARTIFACT_QUIET_PERIOD_MS';
const ONE_MINUTE_MS = 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

describe('resolveChatRunArtifactQuietPeriodMs', () => {
  const originalEnv = process.env[ENV_KEY];

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env[ENV_KEY];
    } else {
      process.env[ENV_KEY] = originalEnv;
    }
  });

  it('returns the 1-minute default when no env override is set', () => {
    delete process.env[ENV_KEY];
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(ONE_MINUTE_MS);
  });

  it('honors the env override when it is a finite number', () => {
    process.env[ENV_KEY] = '5000';
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(5_000);
  });

  it('falls back to the default when the env value is not parseable as a number', () => {
    process.env[ENV_KEY] = 'not-a-number';
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(ONE_MINUTE_MS);
  });

  it('clamps an oversized env override to the 24-hour ceiling (so Node does not silently downgrade the timer to 1ms)', () => {
    process.env[ENV_KEY] = String(TWENTY_FOUR_HOURS_MS * 100);
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(TWENTY_FOUR_HOURS_MS);
  });

  it('floors negative env overrides to 0 rather than scheduling a negative-delay timer', () => {
    process.env[ENV_KEY] = '-1000';
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(0);
  });

  it('honors env=0 to disable the artifact quiet-period entirely', () => {
    process.env[ENV_KEY] = '0';
    expect(resolveChatRunArtifactQuietPeriodMs()).toBe(0);
  });
});

describe('resolveActiveInactivityTimeoutMs (#1451 quiet-period switch)', () => {
  const TEN_MIN = 10 * 60 * 1000;
  const ONE_MIN = 60 * 1000;

  it('returns the pre-artifact ceiling when no artifact has been registered yet', () => {
    expect(
      resolveActiveInactivityTimeoutMs({
        inactivityTimeoutMs: TEN_MIN,
        artifactQuietPeriodMs: ONE_MIN,
        artifactRegistered: false,
      }),
    ).toBe(TEN_MIN);
  });

  it('switches to the quiet ceiling once an artifact has been registered', () => {
    expect(
      resolveActiveInactivityTimeoutMs({
        inactivityTimeoutMs: TEN_MIN,
        artifactQuietPeriodMs: ONE_MIN,
        artifactRegistered: true,
      }),
    ).toBe(ONE_MIN);
  });

  it('treats artifactQuietPeriodMs=0 as "disable the quiet period" — keeps the pre-artifact ceiling after registration', () => {
    // The bug from the #2585 review: when an operator sets
    // PIXO_CHAT_RUN_ARTIFACT_QUIET_PERIOD_MS=0, the prior implementation
    // dropped the active ceiling to 0 once the artifact was registered,
    // which made noteAgentActivity() early-return without rescheduling,
    // stranding the pre-artifact timer. Falling back to the pre-artifact
    // ceiling instead means subsequent activity keeps the timer fresh
    // and the existing pre-artifact stalled-error path still works.
    expect(
      resolveActiveInactivityTimeoutMs({
        inactivityTimeoutMs: TEN_MIN,
        artifactQuietPeriodMs: 0,
        artifactRegistered: true,
      }),
    ).toBe(TEN_MIN);
  });

  it('keeps a 0 pre-artifact ceiling at 0 when no artifact is registered (watchdog fully disabled)', () => {
    expect(
      resolveActiveInactivityTimeoutMs({
        inactivityTimeoutMs: 0,
        artifactQuietPeriodMs: ONE_MIN,
        artifactRegistered: false,
      }),
    ).toBe(0);
  });

  it('honors a 0 pre-artifact ceiling after artifact registration when quiet is also 0 (both disabled)', () => {
    expect(
      resolveActiveInactivityTimeoutMs({
        inactivityTimeoutMs: 0,
        artifactQuietPeriodMs: 0,
        artifactRegistered: true,
      }),
    ).toBe(0);
  });
});

describe('classifyChatRunCloseStatus (#1451 close-handler classification)', () => {
  const base = {
    cancelRequested: false,
    code: 0 as number | null,
    signal: null as string | null,
    protocolCleanCompletion: false,
    artifactQuietShutdownRequested: false,
    turnCompletedCleanly: false,
    artifactProducedThisRun: false,
  };

  it('returns canceled when cancelRequested wins regardless of other signals', () => {
    expect(
      classifyChatRunCloseStatus({ ...base, cancelRequested: true, code: 0 }),
    ).toBe('canceled');
    expect(
      classifyChatRunCloseStatus({
        ...base,
        cancelRequested: true,
        code: null,
        signal: 'SIGTERM',
        artifactQuietShutdownRequested: true,
      }),
    ).toBe('canceled');
  });

  it('returns succeeded on clean exit code 0', () => {
    expect(classifyChatRunCloseStatus({ ...base, code: 0 })).toBe('succeeded');
  });

  it('returns succeeded on Codex protocol forced shutdown (SIGTERM + clean Codex protocol completion)', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGTERM',
        protocolCleanCompletion: true,
      }),
    ).toBe('succeeded');
  });

  it('returns succeeded on Codex protocol code 130 after clean Codex protocol completion', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 130,
        signal: null,
        protocolCleanCompletion: true,
      }),
    ).toBe('succeeded');
  });

  it('returns succeeded when the daemon force-closed a completed Codex protocol attempt (Windows code 1)', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        protocolCleanCompletion: true,
        protocolCompletionShutdownRequested: true,
      }),
    ).toBe('succeeded');
  });

  it('returns failed on code 1 after clean Codex protocol completion when the daemon did not close it', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        protocolCleanCompletion: true,
      }),
    ).toBe('failed');
  });

  it('returns failed when shutdown was requested but the Codex protocol prompt never completed cleanly', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        protocolCleanCompletion: false,
        protocolCompletionShutdownRequested: true,
      }),
    ).toBe('failed');
  });

  it('returns failed on Codex protocol code 130 before clean Codex protocol completion', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 130,
        signal: null,
        protocolCleanCompletion: false,
      }),
    ).toBe('failed');
  });

  it('returns failed when Codex protocol shutdown was via SIGKILL (not the narrow override)', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGKILL',
        protocolCleanCompletion: true,
      }),
    ).toBe('failed');
  });

  it('returns succeeded when the watchdog-initiated quiet-period SIGTERM fires', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGTERM',
        artifactQuietShutdownRequested: true,
      }),
    ).toBe('succeeded');
  });

  it('returns succeeded when the watchdog quiet-period escalates to SIGKILL (kill-grace timer)', () => {
    // After SIGTERM the inactivityKillGraceMs timer escalates to
    // SIGKILL if the child has not exited yet. Both signals belong to
    // the same daemon-initiated shutdown, so the close handler must
    // accept either when the flag is set.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGKILL',
        artifactQuietShutdownRequested: true,
      }),
    ).toBe('succeeded');
  });

  it('returns failed when SIGTERM/SIGKILL arrive but no quiet-period shutdown was requested', () => {
    // The reviewer-correctness fix: external `kill`, OOM, container
    // shutdown after a successful artifact registration must NOT be
    // silently reclassified as `succeeded`. The previous version only
    // checked `artifactRegistered` (true here, implied via the flag
    // being false because we never called failForInactivity), which
    // would have flipped these to succeeded incorrectly.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGTERM',
        artifactQuietShutdownRequested: false,
      }),
    ).toBe('failed');
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGKILL',
        artifactQuietShutdownRequested: false,
      }),
    ).toBe('failed');
  });

  it('returns failed on a non-zero exit code when the turn never completed (regardless of the quiet-period flag)', () => {
    // The quiet-period override is signal-only; a non-zero process exit
    // *before the model emitted a clean terminal turn* is a real failure
    // (agent CLI bug, model error, mid-turn crash) and must propagate as
    // such. `turnCompletedCleanly` stays false here — this is the genuine
    // failure case the post-completion carve-out below must NOT swallow.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        artifactQuietShutdownRequested: true,
      }),
    ).toBe('failed');
  });

  it('returns failed on the standard failure shape (non-zero exit, turn not completed, no special flags)', () => {
    expect(
      classifyChatRunCloseStatus({ ...base, code: 1, signal: null }),
    ).toBe('failed');
  });

  // Issue #3372: post-completion hook failure must not fail the run.
  //
  // Reproduction of the screenshot bug. The daemon spawns `claude`,
  // the model emits a clean terminal `turn_end`/`usage` (so the daemon
  // closes stdin and sets `turnCompletedCleanly`), and only THEN a
  // SessionEnd hook (e.g. the Honcho memory plugin) exits non-zero,
  // which makes the `claude` process itself exit with code 1. That
  // post-result exit is a teardown artifact, not a generation failure —
  // the deliverable was already produced. This is the same family as
  // the `protocolForcedShutdown` and `artifactQuietShutdown` carve-outs:
  // "the work completed; the odd exit is teardown noise."
  it('returns succeeded on a non-zero exit when the turn already completed cleanly (post-result hook failure)', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        turnCompletedCleanly: true,
      }),
    ).toBe('succeeded');
  });

  it('returns succeeded on a signal death after a clean turn completion (hook killed during teardown)', () => {
    // A SessionEnd hook that hangs past its own grace window can be
    // SIGKILLed during teardown after the turn already completed. Same
    // invariant: a clean terminal turn was emitted, so the late signal
    // exit is teardown noise, not a generation failure.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGKILL',
        turnCompletedCleanly: true,
      }),
    ).toBe('succeeded');
  });

  it('still prefers canceled over a clean-completion non-zero exit when the user cancelled', () => {
    // Cancel intent always wins; a post-cancel hook exit must not
    // reclassify a user-cancelled run as succeeded.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        cancelRequested: true,
        code: 1,
        signal: null,
        turnCompletedCleanly: true,
      }),
    ).toBe('canceled');
  });

  it('reports a failed exit even if a file was successfully written before the failure', () => {
    expect(classifyChatRunCloseStatus({
      ...base,
      code: 1,
      signal: null,
      artifactProducedThisRun: true,
    })).toBe('failed');
  });

  it('returns failed on a non-zero NORMAL exit with no artifact produced', () => {
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: 1,
        signal: null,
        artifactProducedThisRun: false,
      }),
    ).toBe('failed');
  });

  it('returns failed on a signal kill even when an artifact was produced (no signal override)', () => {
    // An external kill / OOM / container shutdown after an artifact write
    // (code === null, SIGKILL/SIGTERM, no daemon quiet-period flag) must
    // stay failed — an artifact must NOT flip a signal kill to succeeded.
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGKILL',
        artifactProducedThisRun: true,
      }),
    ).toBe('failed');
    expect(
      classifyChatRunCloseStatus({
        ...base,
        code: null,
        signal: 'SIGTERM',
        artifactProducedThisRun: true,
      }),
    ).toBe('failed');
  });
});

describe('applyClaudeStreamJsonRunBookkeeping', () => {
  it('revokes an earlier clean boundary on a late result error', () => {
    const run = { stdinOpen: true, turnCompletedCleanly: false, child: { stdin: { end: vi.fn() } } };
    applyClaudeStreamJsonRunBookkeeping(run, { type: 'turn_end', stopReason: 'end_turn' });
    expect(run.turnCompletedCleanly).toBe(true);
    applyClaudeStreamJsonRunBookkeeping(run, { type: 'usage', stopReason: null, isError: true });
    expect(run.turnCompletedCleanly).toBe(false);
    expect(run.child.stdin.end).toHaveBeenCalledTimes(1);
  });

  it('records clean completion without re-ending an already-closed stdin', () => {
    const run = {
      stdinOpen: false,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'turn_end',
      stopReason: 'end_turn',
    });

    expect(run.turnCompletedCleanly).toBe(true);
    expect(run.child.stdin.end).not.toHaveBeenCalled();
  });

  it('closes stdin and records clean completion on a non-tool_use terminal turn', () => {
    const run = {
      stdinOpen: true,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'turn_end',
      stopReason: 'end_turn',
    });

    expect(run.turnCompletedCleanly).toBe(true);
    expect(run.stdinOpen).toBe(false);
    expect(run.child.stdin.end).toHaveBeenCalled();
  });

  it('keeps stdin open when the turn ended on a tool_use stop reason', () => {
    const run = {
      stdinOpen: true,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'turn_end',
      stopReason: 'tool_use',
    });

    expect(run.turnCompletedCleanly).toBe(false);
    expect(run.stdinOpen).toBe(true);
    expect(run.child.stdin.end).not.toHaveBeenCalled();
  });

  it('keeps stdin open when usage reports a tool_use stop reason', () => {
    const run = {
      stdinOpen: true,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'usage',
      usage: { input_tokens: 6, output_tokens: 40831 },
      stopReason: 'tool_use',
    });

    expect(run.turnCompletedCleanly).toBe(false);
    expect(run.stdinOpen).toBe(true);
    expect(run.child.stdin.end).not.toHaveBeenCalled();
  });

  it('closes stdin without recording clean completion when usage reports an error termination', () => {
    // Real Claude CLI error terminations (error_during_execution,
    // error_max_turns, resume failures — the #4275 fixture family) emit a
    // result frame with is_error true and stop_reason null. The turn IS over,
    // so stdin must close — but it did not complete cleanly: marking it clean
    // lets classifyChatRunCloseStatus translate the CLI's exit code 1 into
    // 'succeeded' and the run fails silently with no error surfaced.
    const run = {
      stdinOpen: true,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'usage',
      usage: null,
      stopReason: null,
      isError: true,
    });

    expect(run.stdinOpen).toBe(false);
    expect(run.child.stdin.end).toHaveBeenCalled();
    expect(run.turnCompletedCleanly).toBe(false);

    expect(classifyChatRunCloseStatus({
      cancelRequested: false,
      code: 1,
      signal: null,
      protocolCleanCompletion: false,
      artifactQuietShutdownRequested: false,
      turnCompletedCleanly: run.turnCompletedCleanly,
      artifactProducedThisRun: false,
    })).toBe('failed');
  });

  it('closes stdin and records clean completion after an AskUserQuestion tool_use followed by end_turn (#4273)', () => {
    // Regression test: the dead AskUserQuestion detection branch used to add
    // the tool_use id to pendingHostAnswers and return early, preventing stdin
    // from ever closing when the subsequent turn_end arrived.
    const run = {
      stdinOpen: true,
      turnCompletedCleanly: false,
      child: {
        stdin: {
          destroyed: false,
          end: vi.fn(),
        },
      },
    };

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'tool_use',
      name: 'AskUserQuestion',
      id: 'auq_123',
    });

    applyClaudeStreamJsonRunBookkeeping(run, {
      type: 'turn_end',
      stopReason: 'end_turn',
    });

    expect(run.turnCompletedCleanly).toBe(true);
    expect(run.stdinOpen).toBe(false);
    expect(run.child.stdin.end).toHaveBeenCalled();
  });
});
