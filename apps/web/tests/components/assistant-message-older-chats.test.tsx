// @vitest-environment jsdom
/**
 * Replies saved by older versions keep looking the way they did. The events below are
 * written out as those versions stored them, not built from today's table.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantMessage } from '../../src/components/AssistantMessage';
import type { ChatMessage } from '../../src/types';

afterEach(cleanup);

/** `events` is deliberately loose: an older version may have left out any field. */
function renderSaved(events: Array<Record<string, unknown>>) {
  const message = {
    id: 'a1', role: 'assistant', content: 'The answer', runStatus: 'succeeded', createdAt: 1, startedAt: 1, endedAt: 2,
    events: [{ kind: 'text', text: 'The answer' }, ...events],
  } as unknown as ChatMessage;
  return render(<AssistantMessage message={message} streaming={false} projectId="p1" />);
}

describe('a reply saved by an older version', () => {
  it.each([
    'starting', 'initializing', 'requesting', 'thinking', 'streaming', 'running', 'working', 'done', 'completed',
    'model', 'mcp_connection', 'empty_response', 'opencode_compaction', 'tool_call', 'tool_call_update',
    'agent_reconnecting', 'Reconnecting... 3/5 (stream disconnected before completion: socket closed)', 'warning', 'error',
  ])('draws no line for "%s"', (label) => {
    renderSaved([{ kind: 'status', label }]);
    expect(screen.queryAllByTestId('status-pill')).toEqual([]);
  });

  it.each([
    ['a role warning with its old wording', { kind: 'status', label: 'warning', detail: 'Model emitted fabricated role marker ("## user"). See issue #3247.' }],
    ['a reconnect with its attempt', { kind: 'status', label: 'agent_reconnecting', detail: '1/5' }],
  ])('draws no line for %s', (_name, event) => {
    renderSaved([event]);
    expect(screen.queryAllByTestId('status-pill')).toEqual([]);
  });

  it.each([
    [{ kind: 'status', label: 'done', detail: 'Plugin shared' }, 'Plugin shared'],
    [{ kind: 'status', label: 'working', detail: 'Sharing the plugin' }, 'Sharing the plugin'],
    [{ kind: 'status', label: 'context_compaction', detail: 'Making room' }, 'Making room'],
    [{ kind: 'status', label: 'Something an agent said' }, 'Something an agent said'],
  ])('still draws %j', (event, text) => {
    renderSaved([event]);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows the answer whatever fields its bookkeeping lacks', () => {
    renderSaved([{ kind: 'usage' }, { kind: 'raw', line: 'x' }, { kind: 'diagnostic', name: 'old' }, { kind: 'from_a_retired_feature' }]);
    expect(screen.getByText('The answer')).toBeTruthy();
  });
});
