import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createRunAttempt, freshAttemptState, onRunFinalize, type FinalizableRun, type RunAttempt } from '../../src/runtimes/run-attempt.js';
import { createChatRunService } from '../../src/runtimes/runs.js';
import { ToolTokenRegistry, type ToolTokenGrant } from '../../src/tool-tokens.js';

const RUN = 'run-1';

function sharedRun() {
  const run: FinalizableRun = {};
  const toolTokens = new ToolTokenRegistry();
  const eventSinks = new Map<string, unknown>();
  const runHandles = new Map<string, unknown>();
  const start = (): { attempt: RunAttempt; token: ToolTokenGrant; sink: () => void; handle: object } => {
    const token = toolTokens.mint({ runId: RUN, projectId: 'game' });
    const attempt = createRunAttempt({ run, runId: RUN, toolToken: token, toolTokens, eventSinks, runHandles });
    return { attempt, token, sink: () => {}, handle: {} };
  };
  // What `runs.ts` does with the finalizer when a run ends.
  const finish = () => {
    const finalize = run.onFinalize;
    run.onFinalize = null;
    finalize?.();
  };
  return { run, toolTokens, eventSinks, runHandles, start, finish };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('one attempt of an agent run', () => {
  it('gives back its token, event sink, run handle, watchdog and files, and can be disposed twice', () => {
    const shared = sharedRun();
    const { attempt, token, sink, handle } = shared.start();
    const release = vi.fn();
    const onSilence = vi.fn();
    attempt.listen(sink, handle);
    attempt.holds(release);
    attempt.armWatchdog(onSilence, 1_000);
    expect(shared.toolTokens.activeRunTokenCount(RUN)).toBe(1);

    attempt.dispose();
    expect(shared.toolTokens.validate(token.token).ok).toBe(false);
    expect(shared.eventSinks.size + shared.runHandles.size).toBe(0);
    expect(release).toHaveBeenCalledTimes(1);

    // The end of the run disposes it again, which is a second try for a locked file.
    attempt.dispose();
    expect(release).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(10_000);
    expect(onSilence).not.toHaveBeenCalled();
  });

  it('leaves the retry its token, event sink and run handle when the old agent closes late', () => {
    const shared = sharedRun();
    const first = shared.start();
    first.attempt.listen(first.sink, first.handle);
    first.attempt.dispose();

    const retry = shared.start();
    const retrySilence = vi.fn();
    retry.attempt.listen(retry.sink, retry.handle);
    retry.attempt.armWatchdog(retrySilence, 1_000);

    first.attempt.dispose();
    expect(shared.toolTokens.validate(first.token.token).ok).toBe(false);
    expect(shared.toolTokens.validate(retry.token.token).ok).toBe(true);
    expect(shared.eventSinks.get(RUN)).toBe(retry.sink);
    expect(shared.runHandles.get(RUN)).toBe(retry.handle);
    vi.advanceTimersByTime(1_000);
    expect(retrySilence).toHaveBeenCalledTimes(1);
  });

  it('does not take the sink of a retry that started before the first attempt was given back', () => {
    const shared = sharedRun();
    const first = shared.start();
    first.attempt.listen(first.sink, first.handle);
    const retry = shared.start();
    retry.attempt.listen(retry.sink, retry.handle);

    first.attempt.dispose();
    expect(shared.eventSinks.get(RUN)).toBe(retry.sink);
    expect(shared.runHandles.get(RUN)).toBe(retry.handle);
    expect(shared.toolTokens.activeRunTokenCount(RUN)).toBe(1);
  });

  // A Codex approval has no time limit. After half an hour the token was gone, so once the user
  // clicked Allow the agent went on but every `pixo` command it ran was refused.
  it('keeps its tool token for as long as the user takes to answer, and no longer than the attempt', () => {
    const { toolTokens, start } = sharedRun();
    const { attempt, token } = start();
    attempt.waitForUser();
    vi.advanceTimersByTime(3 * 60 * 60_000);
    expect(toolTokens.validate(token.token).ok).toBe(true);

    const onSilence = vi.fn();
    attempt.armWatchdog(onSilence, 1_000);
    vi.advanceTimersByTime(1_000);
    expect(onSilence).toHaveBeenCalledTimes(1);

    attempt.waitForUser();
    attempt.dispose();
    vi.advanceTimersByTime(60 * 60_000);
    expect(toolTokens.validate(token.token).ok).toBe(false);
    expect(toolTokens.activeRunTokenCount(RUN)).toBe(0);
  });

  it('cannot start a watchdog or take the run over again after it was given back', () => {
    const shared = sharedRun();
    const { attempt, sink, handle } = shared.start();
    const onSilence = vi.fn();
    attempt.dispose();
    attempt.armWatchdog(onSilence, 1_000);
    attempt.listen(sink, handle);
    vi.advanceTimersByTime(10_000);
    expect(onSilence).not.toHaveBeenCalled();
    expect(shared.eventSinks.size + shared.runHandles.size).toBe(0);
  });

  it('counts silence from the last activity', () => {
    const { attempt } = sharedRun().start();
    const onSilence = vi.fn();
    attempt.armWatchdog(onSilence, 1_000);
    vi.advanceTimersByTime(900);
    attempt.armWatchdog(onSilence, 1_000);
    vi.advanceTimersByTime(999);
    expect(onSilence).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSilence).toHaveBeenCalledTimes(1);
    attempt.armWatchdog(onSilence, 1_000);
    attempt.clearWatchdog();
    vi.advanceTimersByTime(5_000);
    expect(onSilence).toHaveBeenCalledTimes(1);
  });

  it('works for a run without a project, which has no token', () => {
    const run: FinalizableRun = {};
    const toolTokens = { revokeToken: vi.fn(), refreshToken: vi.fn() };
    const attempt = createRunAttempt({
      run, runId: RUN, toolToken: null, toolTokens, eventSinks: new Map(), runHandles: new Map(),
    });
    attempt.dispose();
    expect(toolTokens.revokeToken).not.toHaveBeenCalled();
  });

  it('releases the rest when one part fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const shared = sharedRun();
    const { attempt } = shared.start();
    const release = vi.fn();
    attempt.holds(() => { throw new Error('locked'); });
    attempt.holds(release);
    expect(() => attempt.dispose()).not.toThrow();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('the state a retry starts with', () => {
  it('is what a new run starts with, whatever the first attempt left', () => {
    const run = createChatRunService({
      createSseResponse: () => ({ send: () => true, end: () => {}, cleanup: () => {} }),
      createSseErrorPayload: (code: string, message: string) => ({ error: { code, message } }),
    }).create({ projectId: 'game' }) as Record<string, unknown>;
    const names = Object.keys(freshAttemptState());
    const read = () => Object.fromEntries(names.map((name) => [name, run[name] ?? null]));
    // A run gets this one only when a turn ends, and nothing tells its absence from `false`.
    const onNewRun = { ...read(), turnCompletedCleanly: false };
    for (const name of names) run[name] = 'left by the first attempt';

    Object.assign(run, freshAttemptState());
    expect(read()).toEqual(onNewRun);
  });
});

describe('the end of a run', () => {
  it('releases what every attempt left, in the order it was added', () => {
    const shared = sharedRun();
    const order: string[] = [];
    const first = shared.start();
    first.attempt.holds(() => order.push('first files'));
    onRunFinalize(shared.run, () => order.push('first gateway access'));
    // The retry starts and the run ends before the retry got any further.
    const retry = shared.start();
    retry.attempt.holds(() => order.push('retry files'));

    shared.finish();
    expect(order).toEqual(['first files', 'first gateway access', 'retry files']);
    expect(shared.toolTokens.activeTokenCount()).toBe(0);
  });

  it('still runs the later releases when an earlier one throws', () => {
    const run: FinalizableRun = {};
    const later = vi.fn();
    onRunFinalize(run, () => { throw new Error('first'); });
    onRunFinalize(run, later);
    expect(() => run.onFinalize?.()).toThrow('first');
    expect(later).toHaveBeenCalledTimes(1);
  });
});
