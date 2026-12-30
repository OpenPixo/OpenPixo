/** The agent lost its connection inside a reply and writes it again: the window drops the lost text. */
import { afterEach, expect, it, vi } from 'vitest';

import { reattachDaemonRun } from '../../src/providers/daemon';

const frame = (id: number, event: string, data: Record<string, unknown>) =>
  new TextEncoder().encode(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

afterEach(() => { vi.unstubAllGlobals(); });

it('says how much text goes, and ends with the text that is left', async () => {
  const frames = [
    frame(1, 'agent', { type: 'text_delta', delta: 'I read your pictures. ' }),
    frame(2, 'agent', { type: 'text_delta', delta: 'Step 1: Gamep' }),
    frame(3, 'agent', { type: 'reply_restarted', chars: 13 }),
    frame(4, 'agent', { type: 'text_delta', delta: 'Step 1: Gameplay' }),
    frame(5, 'end', { status: 'succeeded', code: 0 }),
  ];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request) => (
    String(url).includes('/events')
      ? { ok: true, status: 200, body: new ReadableStream({ start: (stream) => { frames.forEach((bytes) => stream.enqueue(bytes)); stream.close(); } }) }
      : { ok: true, status: 200, json: async () => ({ status: 'succeeded', exitCode: 0, signal: null }) }
  )));
  const seen: Array<string | number> = [];
  await reattachDaemonRun({
    runId: 'run',
    signal: new AbortController().signal,
    handlers: {
      onDelta: (delta) => { seen.push(delta); },
      onReplyRestarted: (chars) => { seen.push(chars); },
      onDone: (text) => { seen.push(`done: ${text}`); },
      onError: (error) => { throw error; },
      onAgentEvent: () => {},
    },
  });
  expect(seen).toEqual(['I read your pictures. ', 'Step 1: Gamep', 13, 'Step 1: Gameplay', 'done: I read your pictures. Step 1: Gameplay']);
});
