/**
 * The rules every followed run shares, and the few points where a new run and one that is
 * picked up again differ. `ProjectView.run-following.test.tsx` shows them in the chat.
 */
import { describe, expect, it } from 'vitest';
import { followNewRun, followRun, type FollowedRun, type NewRunPort, type RunFollowPort } from '../../../src/runtime/chat/run-consumer';
import type { ChatMessage } from '../../../src/types';

function setup(id?: string) {
  const calls: string[] = [];
  const run: FollowedRun = { ...(id ? { id } : {}), artifactPathsExclusive: false };
  let message: ChatMessage = { id: 'reply', role: 'assistant', content: '' };
  const saves: unknown[] = [];
  const counts = () => ({ current: new Map([['run', 1]]) });
  const retries = { unanswered: counts(), disconnects: counts(), backoffUntil: counts() };
  const shared = {
    run, messageId: 'reply', conversationId: 'conv', retries,
    flushText: () => { calls.push('text'); },
    updateMessage: (_id, updater, persist, options) => {
      message = updater(message);
      calls.push('message');
      if (persist) saves.push(options);
    },
    persistSoon: () => { calls.push('save soon'); },
    pushReconnectSignal: (signal) => { calls.push(signal.kind); },
    onText: () => {}, onTextDropped: (chars) => { calls.push(`drop ${chars}`); }, onEvent: () => {}, onDone: () => {}, onError: () => {},
    onStatus: (status) => { calls.push(status); },
  } satisfies Omit<RunFollowPort, 'keepDisconnectCount' | 'textFirst' | 'statusCounts' | 'canceledSave'>;
  const again: RunFollowPort = { ...shared, keepDisconnectCount: true, textFirst: true, statusCounts: () => true, canceledSave: undefined };
  const started: NewRunPort = {
    ...shared, agentId: 'agent',
    rememberAgent: (conversationId, agentId) => { calls.push(`${conversationId} uses ${agentId}`); },
    taskAnalytics: { taskExecutionId: 'task', taskRunIndex: 0 } as NewRunPort['taskAnalytics'],
    bindManualWrites: (runId) => { calls.push(`bind ${runId}`); },
    pinMessage: () => { calls.push('pin'); },
    onConcurrentRuns: () => {},
    stopped: () => false,
  };
  return { calls, run, retries, saves, again, started, message: () => message };
}

describe('following a run', () => {
  it('names the run on the message as soon as the daemon has created it', () => {
    const { calls, run, started, message } = setup();
    followNewRun(started).onRunCreated('run');
    expect(run.id).toBe('run');
    expect(calls).toEqual(['conv uses agent', 'text', 'bind run', 'pin', 'message']);
    expect(message()).toMatchObject({ runId: 'run', runStatus: 'queued', taskAnalytics: { initialRunId: 'run' } });
  });

  it('keeps a turn stopped that was stopped before its run was created', () => {
    const { calls, started, message } = setup();
    const { onRunCreated, onRunStatus } = followNewRun({ ...started, stopped: () => true });
    onRunCreated('run');
    onRunStatus('queued');
    onRunStatus('running');
    expect(message()).toMatchObject({ runId: 'run', runStatus: 'canceled' });
    expect(calls).toEqual(['conv uses agent', 'text', 'bind run', 'pin', 'message']);
    onRunStatus('canceled');
    expect(calls.slice(5)).toEqual(['settled', 'message', 'canceled']);
  });

  it('gives a run that was never created no status and no reconnect line', () => {
    const { calls, started } = setup();
    const { handlers, onRunStatus } = followNewRun(started);
    handlers.onReconnect({ attempt: 1, max: 5, phase: 'reconnecting' });
    handlers.onAgentRetry({ attempt: 1, max: 1, phase: 'retrying' });
    onRunStatus('failed');
    expect(calls).toEqual([]);
  });

  it('takes the reconnect line away and gives the message its end in one step', () => {
    const { calls, run, started, saves, message } = setup('run');
    followNewRun(started).onRunStatus('canceled');
    expect(calls).toEqual(['settled', 'message', 'canceled']);
    expect(run.status).toBe('canceled');
    expect(message()).toMatchObject({ runStatus: 'canceled', endedAt: expect.any(Number) });
    expect(saves).toEqual([{ telemetryFinalized: true }]);
  });

  it('puts the replayed text into the message before its event id, status and stop', () => {
    const { calls, again } = setup('run');
    const { onRunEventId, onRunStatus, onCancelOrigin } = followRun(again);
    onRunEventId('7');
    onRunStatus('running');
    onCancelOrigin('user_stop');
    expect(calls).toEqual(['text', 'message', 'save soon', 'text', 'settled', 'message', 'running', 'text', 'message']);
  });

  it('drops a status that says nothing new', () => {
    const { calls, run, again } = setup('run');
    followRun({ ...again, statusCounts: () => false }).onRunStatus('running');
    expect(calls).toEqual(['text']);
    expect(run.status).toBeUndefined();
  });

  it.each([
    { who: 'a new run', keeps: false },
    { who: 'a replay of an ended run', keeps: true },
  ])('output forgets earlier failures: $who keeps its disconnects: $keeps', ({ keeps }) => {
    const { retries, again, started } = setup('run');
    (keeps ? followRun(again) : followNewRun(started)).handlers.onDelta('text');
    expect(retries.unanswered.current.has('run')).toBe(false);
    expect(retries.backoffUntil.current.has('run')).toBe(false);
    expect(retries.disconnects.current.has('run')).toBe(keeps);
  });
});
