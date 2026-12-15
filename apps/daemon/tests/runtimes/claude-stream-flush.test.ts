import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClaudeStreamHandler } from '../../src/runtimes/claude-stream.js';

function fixture() {
  const events: Record<string, unknown>[] = [];
  const handler = createClaudeStreamHandler(event => events.push(event), {
    suppressHtmlArtifactsAfterFileWrite: true,
  });
  const send = (frame: unknown) => handler.feed(JSON.stringify(frame) + '\n');
  const delta = (text: string) => send({ type: 'stream_event', event: {
    type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text },
  } });
  send({ type: 'assistant', message: { id: 'write', content: [
    { type: 'tool_use', id: 'tool', name: 'Write', input: { file_path: 'a.html', content: 'already written' } },
  ] } });
  send({ type: 'stream_event', event: { type: 'message_start', message: { id: 'response' } } });
  return {
    events, handler, send, delta,
    text: () => events.filter(ev => ev.type === 'text_delta').map(ev => ev.delta).join(''),
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('Claude artifact echo lookahead', () => {
  it.each(['<art', '<artifact>partial', '<artifact type="text/html">partial'])(
    'releases %s on a deadline even when stdout is parked',
    (partial) => {
      vi.useFakeTimers();
      const { handler, delta, text } = fixture();
      delta('start ' + partial);
      expect(text()).toBe('start ');
      vi.advanceTimersByTime(1_000);
      expect(text()).toBe('start ' + partial);
      delta(' more text');
      handler.flush();
      vi.runAllTimers();
      expect(text()).toBe('start ' + partial + ' more text');
    },
  );

  it('limits lookahead even in a fast stream with no tag terminator', () => {
    const { delta, text } = fixture();
    const incomplete = '<artifact>' + 'x'.repeat(256 * 1024);
    delta(incomplete);
    expect(text().length).toBe(incomplete.length);
  });

  it.each([
    { type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } },
    { type: 'result', stop_reason: 'end_turn', is_error: false },
  ])('delivers pending text before the $type boundary', (frame) => {
    vi.useFakeTimers();
    const { delta, send, text, events } = fixture();
    delta('<artifact>unfinished');
    send(frame);
    expect(text()).toBe('<artifact>unfinished');
    expect(events.at(-1)?.type).toBe(frame.type === 'result' ? 'usage' : 'turn_end');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not treat a child result as a terminal parent event or flush the parent echo', () => {
    const { delta, send, events, text } = fixture();
    delta('<arti');
    send({ type: 'result', parent_tool_use_id: 'child', is_error: true, errors: ['child failed'] });
    delta('fact>already written</artifact> Done');
    expect(text()).toBe(' Done');
    expect(events.filter(ev => ev.type === 'usage' || ev.type === 'error')).toEqual([]);
  });

  it('suppresses a complete matching echo while releasing the suffix immediately', () => {
    vi.useFakeTimers();
    const { delta, text } = fixture();
    delta('<arti');
    delta('fact>already written</artifact> Done');
    expect(text()).toBe(' Done');
    expect(vi.getTimerCount()).toBe(0);
  });
});
