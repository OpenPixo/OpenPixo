/**
 * A live chat adds the same events the daemon saves with the message.
 *
 * The frames are the shared examples (`exampleAgentPayloads`), one of every type, read
 * through the real stream reader. `savedChatEvent` is what the daemon stores for the
 * same frame; `apps/daemon/tests/run-event-table.test.ts` holds that side to it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleAgentPayloads, liveChatEvent, savedChatEvent } from '@openpixo/contracts';
import { reattachDaemonRun } from '../../src/providers/daemon';
import { buildTurnBlocks } from '../../src/runtime/chat/build-turn-blocks';
import type { AgentEvent } from '../../src/types';

type Frame = [event: string, data: unknown];

let originalFetch: typeof globalThis.fetch;
beforeEach(() => { originalFetch = globalThis.fetch; });
afterEach(() => { globalThis.fetch = originalFetch; });

/** What the chat adds while these frames stream in, and the text it hands on. */
async function liveChat(frames: Frame[]): Promise<{ events: AgentEvent[]; text: string }> {
  const body = [...frames, ['end', { code: 0, status: 'succeeded' }] as Frame]
    .map(([event, data], index) => `id: ${index + 1}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
  globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
  const events: AgentEvent[] = [];
  let text = '';
  await reattachDaemonRun({
    runId: 'run-1',
    signal: new AbortController().signal,
    handlers: {
      onDelta: (delta) => { text += delta; },
      onDone: () => {},
      onError: (error) => { throw error; },
      onAgentEvent: (event) => { events.push(event); },
    },
  });
  return { events, text };
}

const agentFrames = (Object.values(exampleAgentPayloads) as Array<{ type: string }>).map((data): Frame => ['agent', data]);

describe('a live chat and the saved message', () => {
  it.each(agentFrames.map(([, data]) => [(data as { type: string }).type, data]))('agree on %s', async (_type, data) => {
    const saved = savedChatEvent('agent', data);
    const { events } = await liveChat([['agent', data]]);
    if (saved) expect(events).toStrictEqual([saved]);
    else expect(events).toHaveLength(liveChatEvent('agent', data, 0) ? 1 : 0);
  });

  it.each(['usage', 'request_usage', 'context_usage', 'hosted_usage', 'diagnostic', 'raw'] as const)(
    'keep %s without opening an execution record for it', async (type) => {
      const { events } = await liveChat([['agent', exampleAgentPayloads[type]]]);
      expect(events).toHaveLength(1);
      expect(buildTurnBlocks({ events, runStatus: 'succeeded' })).toEqual(buildTurnBlocks({ events: [], runStatus: 'succeeded' }));
    });

  it.each([
    { type: 'status', label: 'agent_reconnecting', detail: '2/5' },
    { type: 'status', label: 'Reconnecting... 2/5 (stream disconnected before completion: early eof)' },
  ])('both keep a reconnect: $label', async (data) => {
    const { events } = await liveChat([['agent', data]]);
    expect(events).toEqual([{ kind: 'status', label: 'agent_reconnecting', detail: '2/5' }]);
  });

  it.each(['waiting_for_first_output', 'tool_call', 'tool_call_update', 'session_update', 'opencode_compaction'])(
    'neither keeps the polling label %s', async (label) => {
      expect(savedChatEvent('agent', { type: 'status', label })).toBeNull();
      expect((await liveChat([['agent', { type: 'status', label }]])).events).toEqual([]);
    });

  it('agree on plain output, which is also the reply text', async () => {
    const { events, text } = await liveChat([['stdout', { chunk: 'plain ' }], ['stdout', { chunk: '' }], ['stdout', { chunk: 'text' }]]);
    expect(events).toEqual([{ kind: 'text', text: 'plain ' }, { kind: 'text', text: 'text' }]);
    expect(text).toBe('plain text');
  });
});
