/**
 * How a run ended reads the same wherever the daemon says it: the `end` frame, the run
 * status, and both again after a restart. The facts come from one table in contracts
 * (`run-outcome.ts`).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRunOutcome } from '@openpixo/contracts';
import { createChatRunService } from '../../src/runtimes/runs.js';

let runsLogDir: string;
beforeEach(() => { runsLogDir = mkdtempSync(path.join(tmpdir(), 'run-outcome-')); });
afterEach(() => { rmSync(runsLogDir, { recursive: true, force: true }); });

const createRuns = () => createChatRunService({
  createSseResponse: () => { throw new Error('no client in this test'); },
  createSseErrorPayload: (code: string, message: string) => ({ error: { code, message } }),
  runsLogDir,
} as any) as any;

/** One ending with every fact a run can carry. */
const EVERY_FACT = {
  resumable: true,
  cutShort: 'step_limit',
  mediaTaskFailures: [{ taskId: 'task-1', surface: 'image', error: { message: 'no picture', retryable: true } }],
  failureCategory: 'rate_limit',
  failureDetail: 'hard_quota',
  failureAction: 'none',
  retryable: false,
  artifactCount: 2,
  artifactPaths: ['index.html', 'game.js'],
  concurrentRun: true,
  deliverableSyntaxRepair: { status: 'repaired' },
  deliverableSyntaxValidation: { status: 'valid' },
};

function endedRun(runs: any, facts: Record<string, unknown>, status = 'failed', code: number | null = 1) {
  const run = runs.create({ projectId: 'p1', conversationId: 'c1', assistantMessageId: 'a1', agentId: 'codex' });
  runs.start(run, async () => undefined);
  Object.assign(run, facts);
  runs.finish(run, status, code, null);
  return run;
}

const endFrame = (run: any) => run.events.findLast((event: any) => event.event === 'end').data;

describe('how a run ended', () => {
  it('is the same in the end frame and in the run status', () => {
    const runs = createRuns();
    const run = endedRun(runs, EVERY_FACT);
    expect(readRunOutcome(endFrame(run))).toEqual(readRunOutcome(runs.statusBody(run)));
    expect(readRunOutcome(endFrame(run))).toEqual({
      ...EVERY_FACT, status: 'failed', exitCode: 1, signal: null, endedWithUnfinishedWork: true, terminalAt: run.terminalAt,
    });
  });

  it.each([
    ['with every fact', EVERY_FACT],
    ['whose files were never counted', {}],
  ])('is the same after the daemon restarts, for a run %s', (_name, facts) => {
    const before = createRuns();
    const run = endedRun(before, facts);
    const after = createRuns();
    expect(readRunOutcome(after.statusBody(after.get(run.id)))).toEqual(readRunOutcome(before.statusBody(run)));
  });

  /** An installed page can be a version older than the daemon it talks to. */
  it('keeps every field of the end frame that an older page reads', () => {
    const plain = endFrame(endedRun(createRuns(), {}, 'succeeded', 0));
    expect(plain).toMatchObject({
      code: 0, signal: null, status: 'succeeded', terminalAt: expect.any(Number), resumable: false, endedWithUnfinishedWork: false,
      failureCategory: null, failureDetail: null, failureAction: null, retryable: null,
    });
    // Said only when there is something to say: `artifactCount: 0` would claim the daemon looked.
    for (const field of ['mediaTaskFailures', 'artifactCount', 'artifactPaths', 'concurrentRun', 'deliverableSyntaxRepair', 'deliverableSyntaxValidation']) {
      expect(plain).not.toHaveProperty(field);
    }
    expect(endFrame(endedRun(createRuns(), EVERY_FACT))).toMatchObject({ code: 1, ...EVERY_FACT });
  });

  it('is forgotten when the run starts again', () => {
    const runs = createRuns();
    const run = endedRun(runs, EVERY_FACT);
    runs.prepareRestart(run);
    expect(readRunOutcome(runs.statusBody(run))).toEqual({ exitCode: null, signal: null, resumable: false, endedWithUnfinishedWork: false });
  });
});
