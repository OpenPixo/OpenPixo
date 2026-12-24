// @vitest-environment jsdom
/**
 * The agent lost its line to the model and is reconnecting. The reply's last row says so
 * while it lasts and is gone afterwards; nothing about it stays in the reply. The row is
 * read from the message's own events, so a page reloaded in the middle of it shows it too.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistedAgentEvent } from '@openpixo/contracts';
import { ChatPane } from '../../../src/components/ChatPane';
import type { ChatMessage } from '../../../src/types';

class StillResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', StillResizeObserver);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const reconnecting: PersistedAgentEvent = { kind: 'status', label: 'agent_reconnecting', detail: '2/5' };

function renderTurn(events: PersistedAgentEvent[], options: { streaming?: boolean; status?: ChatMessage['runStatus'] } = {}) {
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', content: 'Make a game', createdAt: 1 },
    {
      id: 'a1', role: 'assistant', content: '', createdAt: 2, runId: 'run-1', runStatus: options.status ?? 'running',
      events: [{ kind: 'status', label: 'starting', detail: 'codex' }, ...events],
    },
  ];
  render(
    <ChatPane
      messages={messages}
      streaming={options.streaming ?? false}
      error={null}
      projectId="p1"
      projectFiles={[]}
      onEnsureProject={async () => 'p1'}
      onSend={() => {}}
      onStop={() => {}}
      conversations={[]}
      activeConversationId="c1"
      onSelectConversation={() => {}}
      onDeleteConversation={() => {}}
    />,
  );
}

describe('the agent reconnect row', () => {
  it.each([
    ['while the reply streams', true],
    ['after a page reload in the middle of it', false],
  ])('shows the attempt %s', (_when, streaming) => {
    renderTurn([{ kind: 'text', text: 'Reading the files.' }, reconnecting], { streaming });
    expect(screen.getByTestId('chat-reconnect').textContent).toContain('2/5');
    expect(screen.getByTestId('chat-run-status').getAttribute('data-activity')).toBe('reconnecting');
  });

  it('follows the latest attempt', () => {
    renderTurn([{ kind: 'status', label: 'agent_reconnecting', detail: '1/5' }, reconnecting], { streaming: true });
    expect(screen.getByTestId('chat-reconnect').textContent).toContain('2/5');
  });

  it.each<[string, PersistedAgentEvent[]]>([
    ['the agent writes again', [reconnecting, { kind: 'text', text: 'Back.' }]],
    ['the agent uses a tool', [reconnecting, { kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]],
    ['another attempt started', [reconnecting, { kind: 'status', label: 'starting', detail: 'codex' }]],
  ])('is gone once %s', (_when, events) => {
    renderTurn(events, { streaming: true });
    expect(screen.queryByTestId('chat-reconnect')).toBeNull();
  });

  it('leaves nothing in a finished reply, whichever version saved it', () => {
    renderTurn([
      { kind: 'text', text: 'Done.' },
      reconnecting,
      { kind: 'status', label: 'Reconnecting... 3/5 (stream disconnected before completion)' },
    ], { status: 'succeeded' });
    expect(screen.queryByTestId('chat-reconnect')).toBeNull();
    expect(screen.queryByText(/reconnecting/iu)).toBeNull();
  });
});
