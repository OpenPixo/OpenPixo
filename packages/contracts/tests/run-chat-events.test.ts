import { describe, expect, it } from 'vitest';
import { exampleAgentPayloads } from '../src/examples';
import { MAX_ARTIFACT_FOCUS_SHOW } from '../src/api/artifact-focus-marker';
import { MAX_NEXT_STEP_SUGGESTIONS } from '../src/api/next-step-marker';
import {
  AGENT_EVENTS,
  STATUS_LABELS,
  agentReconnectProgress,
  drawsStatusRow,
  isAgentOutput,
  liveChatEvent,
  pendingAgentReconnect,
  savedChatEvent,
  statusLabelRule,
} from '../src/api/run-chat-events';
import type { PersistedAgentEvent } from '../src/api/chat';

const live = (data: unknown) => liveChatEvent('agent', data);
const saved = (data: unknown) => savedChatEvent('agent', data);

describe('the live chat and the saved message', () => {
  it.each(Object.entries(exampleAgentPayloads))('agree on %s', (type, payload) => {
    const delivery = AGENT_EVENTS[type as keyof typeof AGENT_EVENTS].delivery;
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
    expect(liveChatEvent('stdout', { chunk: 'plain' })).toEqual({ kind: 'text', text: 'plain' });
    expect(savedChatEvent('stdout', { chunk: 'plain' })).toEqual({ kind: 'text', text: 'plain' });
    expect(liveChatEvent('stdout', { chunk: '' })).toBeNull();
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
    expect(liveChatEvent('error', error)).toBeNull();
    expect(savedChatEvent('error', error)).toEqual({ kind: 'status', label: 'error', detail: 'Model overloaded', code: 'UPSTREAM', stderrTail: 'tail' });
    expect(savedChatEvent('error', { message: 'Old shape' })).toEqual({ kind: 'status', label: 'error', detail: 'Old shape' });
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
});

describe('anything else on the wire', () => {
  it('is no chat event', () => {
    for (const data of [null, undefined, 'text', [], {}, { type: 7 }, { type: 'constructor' }, { type: 'from_the_future', text: 'x' }]) {
      expect(live(data)).toBeNull();
      expect(saved(data)).toBeNull();
    }
    expect(liveChatEvent('toString', {})).toBeNull();
  });
});
