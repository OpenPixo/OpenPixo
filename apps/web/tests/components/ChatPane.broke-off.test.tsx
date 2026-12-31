// @vitest-environment jsdom

/*
 * 2026-12-31: the AI program closed in the middle of a build, after 18 minutes of work. The card said "This task failed to
 * run. Please retry." and nothing about the work, and its one big button started the request again from the beginning.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatPane } from '../../src/components/ChatPane';
import type { AppConfig, ChatMessage } from '../../src/types';

const translate = (key: string, vars?: Record<string, string | number>) => {
  if (vars && Object.keys(vars).length > 0) {
    return `${key} ${Object.values(vars).join(' ')}`;
  }
  return key;
};

vi.mock('../../src/i18n', () => ({
  useI18n: () => ({ locale: 'en', setLocale: () => undefined, t: translate }),
  useT: () => translate,
}));

vi.mock('../../src/components/AssistantMessage', () => ({
  AssistantMessage: ({ message }: { message: ChatMessage }) => (
    <div data-testid={`assistant-${message.id}`}>{message.content}</div>
  ),
}));

vi.mock('../../src/components/ChatComposer', () => ({
  ChatComposer: forwardRef((_props, _ref) => <div data-testid="composer" />),
}));

vi.mock('../../src/analytics/events', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/analytics/events')>();
  return {
    ...actual,
    trackChatPanelClick: vi.fn(),
    trackRunFailedToastSurfaceView: vi.fn(),
    trackRunRecoveryActionClick: vi.fn(),
    trackRunRecoveryActionSurfaceView: vi.fn(),
  };
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function brokenOff(event: Record<string, unknown>, worked = true): ChatMessage {
  return {
    id: 'msg-cut', role: 'assistant', content: '', createdAt: 1, runId: 'run-cut', runStatus: 'failed', agentId: 'codex',
    events: [
      ...(worked ? [{ kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm run build' } }] : []),
      { kind: 'status', label: 'error', ...event },
    ],
  } as unknown as ChatMessage;
}

function renderChat(message: ChatMessage, handlers: { onRetry?: () => void; onResumeRun?: () => void }) {
  render(
    <ChatPane
      messages={[message]}
      streaming={false}
      error={null}
      projectId="project-1"
      projectFiles={[]}
      onEnsureProject={async () => 'project-1'}
      onSend={vi.fn()}
      onStop={vi.fn()}
      onRetry={handlers.onRetry ?? vi.fn()}
      onResumeRun={handlers.onResumeRun}
      conversations={[{ projectId: 'project-1', id: 'conv-1', title: 'Current', createdAt: 1, updatedAt: 1 }]}
      activeConversationId="conv-1"
      onSelectConversation={vi.fn()}
      onDeleteConversation={vi.fn()}
      config={{ agentId: 'codex', agentCliEnv: {} } as unknown as AppConfig}
    />,
  );
}

const said = () => screen.getByTestId('chat-run-error-description').textContent;
const CLOSED = { detail: 'codex app-server closed before turn/completed', code: 'AGENT_EXECUTION_FAILED', failureCategory: 'process_exit', failureDetail: 'stream_error', failureAction: 'retry', retryable: true };

describe('a run that broke off in the middle of its work', () => {
  it.each([['closed', CLOSED], ['crashed', { ...CLOSED, failureDetail: 'process_crashed' }]])('says that the work is kept, and goes on from there: %s', (_name, event) => {
    const onResumeRun = vi.fn(), onRetry = vi.fn();
    renderChat(brokenOff(event), { onResumeRun, onRetry });
    expect(screen.getByText(/chat\.runError\.title\.brokeOff/)).toBeTruthy();
    expect(said()).toBe('chat.runError.brokeOffMessage');
    expect(screen.queryByTestId('chat-error-retry')).toBeNull();
    fireEvent.click(screen.getByTestId('chat-error-resume'));
    expect(onResumeRun).toHaveBeenCalledWith(expect.objectContaining({ id: 'msg-cut' }));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it.each([
    // The last line of the broken-off build's own log.
    ['a computer without free memory', { ...CLOSED, stderrTail: 'ERROR failed to load skill\nmemory allocation of 3134634 bytes failed\nnote: run with `RUST_BACKTRACE=1`' }, 'chat.runError.outOfMemoryMessage'],
    ['a lost connection', { detail: 'socket hang up', code: 'AGENT_CONNECTION_DROPPED' }, 'chat.connectionDropped'],
    ['no answer for a long time', { detail: 'idle', code: 'AGENT_EXECUTION_FAILED', failureDetail: 'inactivity_timeout' }, 'chat.runError.inactivityTimeoutMessage'],
    ['a used-up plan', { detail: 'usage limit reached', code: 'RATE_LIMITED', failureDetail: 'usage_limit' }, 'chat.runError.usageLimitMessageNoTime'],
  ])('keeps the reason and adds that the work is kept: %s', (_name, event, reason) => {
    renderChat(brokenOff(event), { onResumeRun: vi.fn() });
    expect(said()!.startsWith(reason)).toBe(true);
    expect(said()!.endsWith(' chat.runError.workKept')).toBe(true);
    expect(screen.getByTestId('chat-error-resume')).toBeTruthy();
  });

  it('starts again when nothing had been done yet, or going on would meet the same wall', () => {
    renderChat(brokenOff(CLOSED, false), { onResumeRun: vi.fn() });
    expect(said()).toBe('chat.runError.fallbackMessage');
    expect(screen.getByTestId('chat-error-retry')).toBeTruthy();
    cleanup();
    renderChat(brokenOff({ detail: 'stuck', code: 'TOOL_LOOP_DETECTED', failureDetail: 'tool_loop' }), { onResumeRun: vi.fn() });
    expect(said()).not.toContain('workKept');
    expect(screen.getByTestId('chat-error-retry')).toBeTruthy();
  });

  it('offers no button that the page cannot serve', () => {
    renderChat(brokenOff(CLOSED), {});
    expect(screen.queryByTestId('chat-error-resume')).toBeNull();
    expect(screen.getByTestId('chat-error-retry')).toBeTruthy();
  });
});
