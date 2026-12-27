import { describe, expect, it } from 'vitest';
import { clearedRunOutcome, readRunOutcome, runOutcomeFacts } from '../src/api/run-outcome';
import type { ChatRunStatusResponse } from '../src/api/chat';
import type { ChatSseEndPayload } from '../src/sse/chat';

const FACTS = {
  terminalAt: 1_713_000_000_000,
  resumable: true,
  endedWithUnfinishedWork: true,
  cutShort: 'output_limit',
  askedUser: 'question',
  failureCategory: 'rate_limit',
  failureDetail: 'hard_quota',
  failureAction: 'none',
  retryable: false,
  artifactCount: 1,
  artifactPaths: ['index.html'],
  concurrentRun: true,
} as const;

describe('readRunOutcome', () => {
  it('reads an end frame and a run status alike', () => {
    const outcome = { status: 'failed', exitCode: 1, signal: 'SIGTERM', ...FACTS };
    expect(readRunOutcome({ code: 1, signal: 'SIGTERM', status: 'failed', ...FACTS })).toEqual(outcome);
    expect(readRunOutcome({ id: 'run-1', exitCode: 1, signal: 'SIGTERM', status: 'failed', ...FACTS })).toEqual(outcome);
  });

  it('adds nothing to a frame from an older daemon: silence is no verdict', () => {
    const frame: ChatSseEndPayload = { code: 0 };
    expect(readRunOutcome(frame)).toStrictEqual({ exitCode: 0, signal: null });
    expect(readRunOutcome({ code: null, status: 'failed', retryable: null, failureCategory: null })).toStrictEqual({ status: 'failed', exitCode: null, signal: null });
  });

  it('gives no end status for a run that has not ended', () => {
    const status: Pick<ChatRunStatusResponse, 'status' | 'exitCode'> = { status: 'running', exitCode: null };
    expect(readRunOutcome(status).status).toBeUndefined();
  });

  it('ignores a fact of the wrong shape', () => {
    expect(readRunOutcome({ code: '1', cutShort: 'bored', askedUser: 'money', artifactCount: -1, artifactPaths: 'index.html', retryable: 'no', mediaTaskFailures: [] }))
      .toStrictEqual({ exitCode: null, signal: null });
    expect(readRunOutcome({ artifactPaths: ['a.js', ' ', 'a.js', 3] }).artifactPaths).toEqual(['a.js']);
  });
});

describe('runOutcomeFacts', () => {
  it('answers what a reader may ask of any run, and leaves out what the daemon never looked at', () => {
    expect(runOutcomeFacts({ status: 'succeeded', unrelated: 1 })).toStrictEqual({
      terminalAt: null, resumable: false, endedWithUnfinishedWork: false, cutShort: null, askedUser: null,
      failureCategory: null, failureDetail: null, failureAction: null, retryable: null,
    });
    expect(runOutcomeFacts(FACTS)).toStrictEqual({ ...FACTS });
  });

  it('survives the run\'s record: stored, read back and stored again', () => {
    const stored = JSON.parse(JSON.stringify(runOutcomeFacts(FACTS)));
    expect(runOutcomeFacts(stored)).toEqual(runOutcomeFacts(FACTS));
  });
});

describe('clearedRunOutcome', () => {
  it('resets every fact a run can carry', () => {
    const restarted = Object.assign({ ...FACTS, exitCode: 1, signal: 'SIGTERM' }, clearedRunOutcome());
    expect(runOutcomeFacts(restarted)).toEqual(runOutcomeFacts({}));
    expect(restarted).toMatchObject({ exitCode: null, signal: null });
  });
});
