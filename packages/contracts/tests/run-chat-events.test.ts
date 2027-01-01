import { describe, expect, it } from 'vitest';
import { exampleAgentPayloads } from '../src/examples';
import { MAX_ARTIFACT_FOCUS_SHOW } from '../src/api/artifact-focus-marker';
import { MAX_NEXT_STEP_SUGGESTIONS } from '../src/api/next-step-marker';
import {
  AGENT_EVENTS,
  IN_FLIGHT_TOOL_INPUT_MARKER,
  IN_FLIGHT_TOOL_OUTPUT_KEY,
  STATUS_LABELS,
  agentReconnectProgress,
  drawsStatusRow,
  isAgentOutput,
  liveChatEvent,
  pendingAgentReconnect,
  restartedReplyChars,
  withoutTrailingText,
  savedChatEvent,
  statusLabelRule,
  type ChatEventDelivery,
} from '../src/api/run-chat-events';
import type { PersistedAgentEvent } from '../src/api/chat';

const RECEIVED_AT = 1_713_000_002_000;
const live = (data: unknown) => liveChatEvent('agent', data, RECEIVED_AT);
const saved = (data: unknown) => savedChatEvent('agent', data);

describe('the live chat and the saved message', () => {
  it.each(Object.entries(exampleAgentPayloads))('agree on %s', (type, payload) => {
    const delivery = AGENT_EVENTS[type as keyof typeof AGENT_EVENTS].delivery as ChatEventDelivery;
    if (delivery === 'both') {
      expect(live(payload)).not.toBeNull();
      // Compared as stored JSON: a key the live event carries as undefined is a difference.
      expect(live(payload)).toStrictEqual(JSON.parse(JSON.stringify(saved(payload))));
    } else {
      expect(live(payload) !== null).toBe(delivery === 'live');
      expect(saved(payload) !== null).toBe(delivery === 'saved');
    }
  });

  it('agree on plain output, and an empty chunk is no event', () => {
    expect(liveChatEvent('stdout', { chunk: 'plain' }, RECEIVED_AT)).toEqual({ kind: 'text', text: 'plain' });
    expect(savedChatEvent('stdout', { chunk: 'plain' })).toEqual({ kind: 'text', text: 'plain' });
    expect(liveChatEvent('stdout', { chunk: '' }, RECEIVED_AT)).toBeNull();
    expect(savedChatEvent('stdout', {})).toBeNull();
  });
});

describe('text and turn markers', () => {
  it('keeps an empty thinking delta: the model is thinking without saying what', () => {
    expect(live({ type: 'thinking_delta', delta: '' })).toEqual({ kind: 'thinking', text: '' });
  });

  it('caps the suggestions and the shown files for both', () => {
    const many = Array.from({ length: 12 }, (_, index) => `item ${index}`);
    for (const translate of [live, saved]) {
      expect(translate({ type: 'next_steps', suggestions: many })).toEqual({ kind: 'next_steps', suggestions: many.slice(0, MAX_NEXT_STEP_SUGGESTIONS) });
      expect(translate({ type: 'artifact_focus', show: many })).toEqual({ kind: 'artifact_focus', show: many.slice(0, MAX_ARTIFACT_FOCUS_SHOW) });
    }
  });

  it('drops an event that carries nothing usable', () => {
    for (const data of [
      { type: 'next_steps', suggestions: ['  ', 3] },
      { type: 'artifact_focus', open: '', show: [''] },
      { type: 'done_key', key: '' },
      { type: 'text_delta' },
    ]) {
      expect(live(data)).toBeNull();
      expect(saved(data)).toBeNull();
    }
  });
});

describe('tool calls', () => {
  it('shows a call while it is written and while it runs, under the id of the finished one', () => {
    const marker = { [IN_FLIGHT_TOOL_INPUT_MARKER]: true };
    const startedAt = 1_713_000_000_000;
    expect(live(exampleAgentPayloads.tool_input_target)).toEqual({ kind: 'tool_use', id: 'tool_1', name: 'Write', input: { file_path: 'game.js', ...marker }, startedAt });
    expect(live(exampleAgentPayloads.tool_input_progress)).toEqual({
      kind: 'tool_use', id: 'tool_1', name: 'Write', input: { file_path: 'game.js', pixo_diff_stat: { added: 42, removed: 0 }, ...marker }, startedAt,
    });
    expect(live(exampleAgentPayloads.tool_in_flight)).toEqual({
      kind: 'tool_use', id: 'tool_2', name: 'Bash', input: { command: 'npm test', [IN_FLIGHT_TOOL_OUTPUT_KEY]: 'ok 1', ...marker }, startedAt,
    });
  });

  it('shows a file as soon as it is known, even without a start time', () => {
    expect(live({ type: 'tool_input_target', id: 't', name: 'Edit', path: 'a.js', startedAt: null })).toStrictEqual({
      kind: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'a.js', [IN_FLIGHT_TOOL_INPUT_MARKER]: true },
    });
  });

  it('reads either spelling of the file path', () => {
    expect(saved(exampleAgentPayloads.tool_use)).toMatchObject({ input: { filePath: 'game.js', file_path: 'game.js' } });
    expect(saved({ type: 'tool_use', id: 't', name: 'Bash', input: 'ls' })).toStrictEqual({ kind: 'tool_use', id: 't', name: 'Bash', input: 'ls' });
  });

  it('stamps thinking progress with the time it arrived', () => {
    expect(live(exampleAgentPayloads.thinking_tokens)).toEqual({ kind: 'thinking_tokens', tokens: 1_200, at: RECEIVED_AT });
  });

  it('drops a call without the fields its row needs', () => {
    for (const data of [
      { type: 'tool_use', id: 't' },
      { type: 'tool_result', content: 'x' },
      { type: 'tool_input_target', id: 't', name: 'Write', path: '' },
      { type: 'tool_input_progress', id: 't', name: 'Write', path: 'a.js', lines: 1.5 },
      { type: 'tool_in_flight', id: 't', name: 'Bash', input: {} },
      { type: 'thinking_tokens', tokens: 'many' },
    ]) {
      expect(live(data)).toBeNull();
      expect(saved(data)).toBeNull();
    }
  });
});

describe('status labels', () => {
  it.each(Object.keys(STATUS_LABELS))('%s goes where the table says', (label) => {
    const { delivery } = statusLabelRule(label);
    const status = { type: 'status', label, detail: '1/5' };
    expect(live(status) !== null).toBe(delivery === 'both' || delivery === 'live');
    expect(saved(status) !== null).toBe(delivery === 'both' || delivery === 'saved');
  });

  it('a label nobody listed reaches both chats and is drawn', () => {
    const notice = { type: 'status', label: 'Context compacted', detail: 'kept 40%' };
    expect(live(notice)).toEqual({ kind: 'status', label: 'Context compacted', detail: 'kept 40%' });
    expect(saved(notice)).toEqual(live(notice));
    expect(drawsStatusRow({ label: 'Context compacted' })).toBe(true);
    expect(drawsStatusRow({ label: 'constructor' })).toBe(true);
  });

  it('draws a finished badge only when it has something to say', () => {
    expect(drawsStatusRow({ label: 'done' })).toBe(false);
    expect(drawsStatusRow({ label: 'done', detail: ' ' })).toBe(false);
    expect(drawsStatusRow({ label: 'done', detail: 'Plugin shared' })).toBe(true);
  });

  it('takes the detail from the message, the model or the first token time, and never an empty one', () => {
    expect(live({ type: 'status', label: 'initializing', model: 'opus' })).toEqual({ kind: 'status', label: 'initializing', detail: 'opus' });
    expect(live({ type: 'status', label: 'streaming', ttftMs: 1234 })).toEqual({ kind: 'status', label: 'streaming', detail: 'first token in 1.2s' });
    expect(live({ type: 'status', label: 'running', detail: '' })).toStrictEqual({ kind: 'status', label: 'running' });
  });

  it('a run error is saved at once; the live chat adds its own when the run ends', () => {
    const error = { error: { message: 'Model overloaded', code: 'UPSTREAM' }, stderrTail: ' tail \n' };
    expect(liveChatEvent('error', error, RECEIVED_AT)).toBeNull();
    expect(savedChatEvent('error', error)).toEqual({ kind: 'status', label: 'error', detail: 'Model overloaded', code: 'UPSTREAM', stderrTail: 'tail' });
    expect(savedChatEvent('error', { message: 'Old shape' })).toEqual({ kind: 'status', label: 'error', detail: 'Old shape' });
  });
});

describe('a reply the agent begins again', () => {
  it('names how much text goes, and nothing for any other event', () => {
    expect(restartedReplyChars({ type: 'reply_restarted', chars: 12 })).toBe(12);
    for (const event of [undefined, null, { type: 'text_delta', chars: 12 }, { type: 'reply_restarted' }, { type: 'reply_restarted', chars: -1 }]) {
      expect(restartedReplyChars(event)).toBe(0);
    }
    expect(live({ type: 'reply_restarted', chars: 12 })).toBeNull();
  });

  it('takes the text back from the end and leaves everything that is not text', () => {
    const row: PersistedAgentEvent = { kind: 'status', label: 'agent_reconnecting', detail: '1/8' };
    const events: PersistedAgentEvent[] = [{ kind: 'text', text: 'done. lost' }, row, { kind: 'text', text: ' too' }];
    expect(withoutTrailingText(events, 8)).toEqual([{ kind: 'text', text: 'done. ' }, row]);
    expect(withoutTrailingText(events, 0)).toEqual(events);
    expect(withoutTrailingText(events, 99)).toEqual([row]);
    expect(events[0]).toEqual({ kind: 'text', text: 'done. lost' });
  });
});

describe('an agent reconnecting to its model', () => {
  const reconnect = (detail: string): PersistedAgentEvent => ({ kind: 'status', label: 'agent_reconnecting', detail });

  it('reads the attempt in both wordings', () => {
    expect(agentReconnectProgress({ label: 'agent_reconnecting', detail: '2/5' })).toEqual({ attempt: 2, max: 5 });
    expect(agentReconnectProgress({ label: 'Reconnecting... 3/5 (early eof)' })).toEqual({ attempt: 3, max: 5 });
    for (const status of [{ label: 'agent_reconnecting' }, { label: 'agent_reconnecting', detail: '0/5' }, { label: 'Reconnecting' }, { label: 'running', detail: '2/5' }]) {
      expect(agentReconnectProgress(status)).toBeNull();
    }
  });

  it('lasts until the agent works again or its attempt ends', () => {
    expect(pendingAgentReconnect(undefined)).toBeNull();
    expect(pendingAgentReconnect([{ kind: 'text', text: 'a' }])).toBeNull();
    expect(pendingAgentReconnect([{ kind: 'text', text: 'a' }, reconnect('1/5'), reconnect('2/5')])).toEqual({ attempt: 2, max: 5 });
    // Bookkeeping is not work: the line may still be down.
    expect(pendingAgentReconnect([reconnect('1/5'), { kind: 'usage', inputTokens: 1 }, { kind: 'status', label: 'thinking' }])).toEqual({ attempt: 1, max: 5 });
    for (const over of [
      { kind: 'text', text: 'b' },
      { kind: 'thinking', text: '' },
      { kind: 'tool_use', id: 't', name: 'Read', input: {} },
      { kind: 'status', label: 'starting' },
      { kind: 'status', label: 'error', detail: 'gave up' },
    ] satisfies PersistedAgentEvent[]) {
      expect(pendingAgentReconnect([reconnect('1/5'), over])).toBeNull();
    }
  });

  it('counts only the agent\'s own work as output', () => {
    expect(isAgentOutput({ kind: 'tool_result', toolUseId: 't', content: '', isError: false })).toBe(true);
    expect(isAgentOutput({ kind: 'done_key', key: 'k' })).toBe(false);
    expect(isAgentOutput({ kind: 'skills_loaded', skillIds: ['a'] })).toBe(false);
  });

  it('keeps the topics the user picked beside the skills in the prompt', () => {
    expect(live({ type: 'skills_loaded', skillIds: ['a'], topics: ['a/b', ' ', 7] })).toEqual({ kind: 'skills_loaded', skillIds: ['a'], topics: ['a/b'] });
    expect(live({ type: 'skills_loaded', skillIds: ['a'] })).toEqual({ kind: 'skills_loaded', skillIds: ['a'] });
  });
});

describe('anything else on the wire', () => {
  it('is no chat event', () => {
    for (const data of [null, undefined, 'text', [], {}, { type: 7 }, { type: 'constructor' }, { type: 'from_the_future', text: 'x' }]) {
      expect(live(data)).toBeNull();
      expect(saved(data)).toBeNull();
    }
    expect(liveChatEvent('toString', {}, RECEIVED_AT)).toBeNull();
  });
});
