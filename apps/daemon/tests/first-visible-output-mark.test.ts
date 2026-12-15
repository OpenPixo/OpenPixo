import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { type CaptureSink, type Conversation, type RunTiming, type StartedServer, TEST_BUDGET_MS, clearTelemetryEnv, createChatProject, expectVisibleOutputNotBeforeFirstToken, putConfig, readAssistantMessage, restoreEnv, sendRunAndWait, snapshotEnv, startCaptureSink, writeFakeStreamingAgent } from './first-visible-output-harness.js';

// `time_to_first_visible_output_ms` is supposed to answer "once the model
// started producing, how long until the user could actually SEE something?".
// It was published for months as a copy of `time_to_first_token_ms`, because
// `noteFirstTokenAt()` stamped BOTH `first_token` and `first_visible_output`
// from the same call with the same timestamp — so the difference was 0 for
// every run ever recorded (205,795 `run_finished` events over 7 days, p50 =
// p90 = p99 = max = 0).
//
// A real daemon, fake streaming CLI and local usage-events sink exercise both
// the decode clock and the point at which text clears the role-marker guard.
describe('first_visible_output is stamped at emission, not at first token', () => {
  const originalEnv = snapshotEnv();
  let started: StartedServer | null = null;
  let binDir: string | null = null;
  let sink: CaptureSink | null = null;

  afterEach(async () => {
    await Promise.resolve(started?.shutdown?.());
    if (started?.server) {
      await new Promise<void>((resolve) => started?.server.close(() => resolve()));
    }
    started = null;
    if (sink) await sink.close();
    sink = null;
    if (binDir) await rm(binDir, { force: true, recursive: true });
    binDir = null;
    restoreEnv(originalEnv);
  });

  it('reports a real gap when the safety guard withholds the first bytes', async () => {
    binDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-fvo-withheld-'));
    // The model opens a markdown heading whose keyword lands exactly on a
    // chunk boundary. The role-marker guard cannot classify `## user` until it
    // sees the next character, so it withholds the whole chunk. The daemon has
    // its first token; the user still has nothing on screen.
    const bin = await writeFakeStreamingAgent(binDir, 'stream-withheld', `
  emitText('## user');
  setTimeout(() => {
    emitText('names are listed below.');
    finishTurn();
  }, ${WITHHOLD_MS});`);

    const timing = await runOnceAndReadTiming({
      bin,
      label: 'guard-withheld',
      expectedReply: '## usernames are listed below.',
    });

    expectVisibleOutputNotBeforeFirstToken(timing);
    const gap =
      timing.time_to_first_visible_output_ms! - timing.time_to_first_token_ms!;
    // The withheld window is the whole point of the metric. Allow generous
    // slack under load; the pre-fix value is exactly 0.
    expect(gap).toBeGreaterThanOrEqual(WITHHOLD_MS - 100);
  }, TEST_BUDGET_MS);

  it('does not manufacture a gap when the first token is emitted straight through', async () => {
    binDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-fvo-direct-'));
    const bin = await writeFakeStreamingAgent(binDir, 'stream-direct', `
  emitText('Here is your answer.');
  finishTurn();`);

    const timing = await runOnceAndReadTiming({
      bin,
      label: 'direct-text',
      expectedReply: 'Here is your answer.',
    });

    // Never negative: the daemon cannot show bytes before it has the token they
    // are made of. This held only by accident while both marks shared one
    // timestamp; now that they are stamped independently it is enforced by
    // reading the decode clock BEFORE the emit at every text_delta site.
    expectVisibleOutputNotBeforeFirstToken(timing);
    const gap =
      timing.time_to_first_visible_output_ms! - timing.time_to_first_token_ms!;
    // And no manufactured gap. The residue is the daemon's own SSE fan-out for
    // one delta — sub-millisecond when idle, a few ms on a loaded box — which is
    // an order of magnitude below the withheld window the metric reports.
    expect(gap).toBeLessThan(100);
  }, TEST_BUDGET_MS);

  it('keeps the first-token fallback when the run never emits visible output', async () => {
    binDir = await mkdtemp(path.join(os.tmpdir(), 'pixo-fvo-never-'));
    // The guard withholds `## user` and the CLI exits before the next chunk
    // could release it, so nothing visible ever reaches the client. There is
    // no measurement to report, and the documented fallback keeps the field
    // pinned to the first token rather than dropping it.
    const bin = await writeFakeStreamingAgent(binDir, 'stream-never', `
  emitText('## user');
  finishTurn();`);

    const timing = await runOnceAndReadTiming({
      bin,
      label: 'never-visible',
      expectedReply: '',
    });

    expect(timing.time_to_first_token_ms).toBeTypeOf('number');
    expect(timing.time_to_first_visible_output_ms).toBe(
      timing.time_to_first_token_ms,
    );
  }, TEST_BUDGET_MS);

  async function runOnceAndReadTiming(options: { bin: string; label: string; expectedReply: string }): Promise<RunTiming> {
    sink = await startCaptureSink();
    clearTelemetryEnv();
    process.env.PIXO_USAGE_EVENTS_URL = sink.url;
    started = (await startServer({ port: 0, returnServer: true })) as StartedServer;
    await putConfig(started.url, { agentId: 'antigravity', agentCliEnv: { antigravity: { AGY_BIN: options.bin } }, telemetry: { metrics: true, }, privacyDecisionAt: Date.now() });
    const conversation: Conversation = await createChatProject(started.url, options.label);
    const { created, run } = await sendRunAndWait(started.url, conversation, 'render '+options.label);
    expect(run.status).toBe('succeeded');
    expect(await readAssistantMessage(started.url, conversation, created.assistantMessageId as string)).toBe(options.expectedReply);
    return await sink.waitForRunFinished(run.id, async () => { await Promise.resolve(started?.shutdown?.()); });
  }
});

const WITHHOLD_MS = 400;
