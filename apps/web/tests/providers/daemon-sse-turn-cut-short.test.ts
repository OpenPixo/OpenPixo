/**
 * The host's `turn_cut_short` event has to survive the trip into the message the web
 * app saves: the web client writes the message back, so an event it does not map is
 * gone after the turn.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reattachDaemonRun } from '../../src/providers/daemon';
import type { AgentEvent } from '../../src/types';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

async function agentEvents(payloads: Record<string, unknown>[]): Promise<AgentEvent[]> {
  const frames = [
    ['start', { bin: 'opencode' }],
    ...payloads.map((payload) => ['agent', payload]),
    ['end', { status: 'succeeded', code: 0 }],
  ].map(([event, data], id) => `id: ${id + 1}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  globalThis.fetch = vi.fn(async (url: string | URL | Request) =>
    String(url).includes('/events')
      ? new Response(frames.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } })
      : new Response(JSON.stringify({ status: 'succeeded', exitCode: 0, signal: null }), { status: 200 }),
  ) as unknown as typeof globalThis.fetch;
  const seen: AgentEvent[] = [];
  await reattachDaemonRun({
    runId: 'run-1',
    signal: new AbortController().signal,
    handlers: { onDelta: () => {}, onDone: () => {}, onError: () => {}, onAgentEvent: (event) => { seen.push(event); } },
  });
  return seen;
}

describe('a turn cut short on the wire', () => {
  it.each(['output_limit', 'step_limit'])('keeps the reason: %s', async (reason) => {
    expect(await agentEvents([{ type: 'turn_cut_short', reason }])).toContainEqual({ kind: 'turn_cut_short', reason });
  });

  it('drops a reason it does not know', async () => {
    expect((await agentEvents([{ type: 'turn_cut_short', reason: 'other' }])).some((event) => event.kind === 'turn_cut_short')).toBe(false);
  });

  it('keeps the stop reason of a usage report', async () => {
    expect(await agentEvents([{ type: 'usage', usage: { input_tokens: 1, output_tokens: 32_000 }, stopReason: 'length' }]))
      .toContainEqual(expect.objectContaining({ kind: 'usage', stopReason: 'length' }));
  });
});
