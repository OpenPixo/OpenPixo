import { describe, expect, it } from 'vitest';
import { exampleAgentPayloads } from '../src/examples';
import { MAX_ARTIFACT_FOCUS_SHOW } from '../src/api/artifact-focus-marker';
import { MAX_NEXT_STEP_SUGGESTIONS } from '../src/api/next-step-marker';
import { AGENT_EVENTS, liveChatEvent, savedChatEvent } from '../src/api/run-chat-events';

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

describe('anything else on the wire', () => {
  it('is no chat event', () => {
    for (const data of [null, undefined, 'text', [], {}, { type: 7 }, { type: 'constructor' }, { type: 'from_the_future', text: 'x' }]) {
      expect(live(data)).toBeNull();
      expect(saved(data)).toBeNull();
    }
    expect(liveChatEvent('toString', {})).toBeNull();
  });
});
