import { describe, expect, it } from 'vitest';
import { createClaudeStreamHandler } from '../../src/runtimes/claude-stream.js';

type Event = Record<string, unknown>;

/**
 * A worker in the background, in the order Claude Code 2.1.312 wrote it on 2026-12-27 with a
 * scripted model server and stdin closed after the first `result`. The CLI goes on until the
 * worker is done and then lets the agent answer once more.
 */
const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 });
const assistant = (id: string, content: object[], parent: string | null = null) =>
  ({ type: 'assistant', message: { id, role: 'assistant', content, usage: usage(5, 1) }, parent_tool_use_id: parent });
const START = [
  assistant('m0', [{ type: 'tool_use', id: 'agent-1', name: 'Agent', input: { description: 'Check the game', prompt: 'Run `pixo game worker checker` and follow it.', subagent_type: 'general-purpose', run_in_background: true } }]),
  { type: 'system', subtype: 'task_started', task_id: 't1', tool_use_id: 'agent-1', task_type: 'local_agent', is_backgrounded: true },
  { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'agent-1', type: 'tool_result', content: [{ type: 'text', text: 'Async agent launched successfully. (This tool result is internal metadata)' }] }] }, parent_tool_use_id: null },
  assistant('m1', [{ type: 'text', text: 'The checker is playing.' }]),
  assistant('w0', [{ type: 'tool_use', id: 'w-bash', name: 'Bash', input: { command: 'pixo game playtest' } }], 'agent-1'),
  { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', usage: usage(20, 4), total_cost_usd: 0.01, duration_ms: 900 },
  { type: 'system', subtype: 'task_started', task_id: 't2', parent_task_id: 't1', tool_use_id: 'w-bash', task_type: 'local_bash', is_backgrounded: false },
  { type: 'system', subtype: 'task_notification', task_id: 't2', tool_use_id: 'w-bash', status: 'completed', summary: 'pixo game playtest' },
  { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'w-bash', type: 'tool_result', content: 'played', is_error: false }] }, parent_tool_use_id: 'agent-1' },
  assistant('w1', [{ type: 'text', text: 'WORKER REPORT: two problems' }], 'agent-1'),
];
const done = (status = 'completed') => ({ type: 'system', subtype: 'task_notification', task_id: 't1', tool_use_id: 'agent-1', status, summary: 'WORKER REPORT: two problems' });
const END = [
  assistant('m2', [{ type: 'text', text: 'Fixed both.' }]),
  { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', usage: usage(7, 2), total_cost_usd: 0.03, duration_ms: 500 },
];

function replay(frames: object[]): Event[] {
  const events: Event[] = [];
  const handler = createClaudeStreamHandler((event) => events.push(event));
  for (const frame of frames) handler.feed(`${JSON.stringify(frame)}\n`);
  handler.flush();
  return events;
}
const text = (events: Event[]) => events.filter((event) => event.type === 'text_delta').map((event) => event.delta).join('|');

describe('a Claude Code worker in the background', () => {
  it('keeps what the worker says and does out of the main reply', () => {
    const events = replay([...START, done(), ...END]);
    expect(text(events)).toBe('The checker is playing.|Fixed both.');
    expect(events.filter((event) => event.type === 'tool_use').map((event) => event.id)).toEqual(['agent-1']);
    // Its requests still count: they are paid for like the main agent's.
    expect(events.filter((event) => event.type === 'request_usage').map((event) => event.requestId)).toEqual(['m0', 'm1', 'w0', 'w1', 'm2']);
    // And an undo of the run knows what it did.
    expect(events.filter((event) => event.type === 'helper_step').map((event) => event.step))
      .toEqual([{ type: 'tool_use', id: 'w-bash', name: 'Bash', input: { command: 'pixo game playtest' } }]);
  });

  it('shows the worker as running until it is done, not until it was started', () => {
    expect(replay(START).filter((event) => event.type === 'tool_result')).toEqual([]);
    expect(replay([...START, done()]).filter((event) => event.type === 'tool_result'))
      .toEqual([{ type: 'tool_result', toolUseId: 'agent-1', content: 'WORKER REPORT: two problems', isError: false }]);
    expect(replay([...START, done('failed')]).at(-1)).toMatchObject({ toolUseId: 'agent-1', isError: true });
  });

  it('shows at once that a worker could not be started', () => {
    const refused = { type: 'user', message: { role: 'user', content: [{ tool_use_id: 'agent-1', type: 'tool_result', content: 'Agent type not found', is_error: true }] }, parent_tool_use_id: null };
    expect(replay([START[0]!, refused]).at(-1)).toMatchObject({ type: 'tool_result', toolUseId: 'agent-1', isError: true });
  });

  it('does not call a check done that still runs in the background, and lets a server be', () => {
    const background = (id: string, command: string) => [
      assistant(`m-${id}`, [{ type: 'tool_use', id, name: 'Bash', input: { command, run_in_background: true } }]),
      { type: 'system', subtype: 'task_started', task_id: `t-${id}`, tool_use_id: id, task_type: 'local_bash', is_backgrounded: true },
      { type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'Command running in background with ID: b0y8' }] }, parent_tool_use_id: null },
    ];
    const results = (events: Event[]) => events.filter((event) => event.type === 'tool_result').map((event) => [event.toolUseId, event.content]);
    const verify = background('verify', '"$PIXO_NODE_BIN" "$PIXO_BIN" game verify --json');
    expect(results(replay([...verify, ...background('server', 'npm run dev')]))).toEqual([['server', 'Command running in background with ID: b0y8']]);
    const ended = { type: 'system', subtype: 'task_notification', task_id: 't-verify', tool_use_id: 'verify', status: 'completed', summary: 'Background command completed (exit code 0)' };
    expect(results(replay([...verify, ended]))).toEqual([['verify', 'Background command completed (exit code 0)']]);
  });

  it('reports the tokens of the whole run, not of the part after the worker', () => {
    const totals = replay([...START, done(), ...END]).filter((event) => event.type === 'usage');
    expect(totals.map((event) => event.usage)).toEqual([
      expect.objectContaining({ input_tokens: 20, output_tokens: 4, cache_read_input_tokens: 10 }),
      expect.objectContaining({ input_tokens: 27, output_tokens: 6, cache_read_input_tokens: 20 }),
    ]);
    expect(totals.at(-1)).toMatchObject({ costUsd: 0.03 });
  });

  it('keeps a message whole when a worker\'s frame arrives in the middle of it', () => {
    const delta = (event: object) => ({ type: 'stream_event', event, parent_tool_use_id: null });
    const events = replay([
      delta({ type: 'message_start', message: { id: 'm9' } }),
      delta({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      delta({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Wiring ' } }),
      assistant('w5', [{ type: 'text', text: 'worker words' }], 'agent-1'),
      delta({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'the art.' } }),
      delta({ type: 'content_block_stop', index: 0 }),
      assistant('m9', [{ type: 'text', text: 'Wiring the art.' }]),
    ]);
    expect(text(events)).toBe('Wiring |the art.');
  });
});
