// @vitest-environment jsdom
/**
 * 输入框上方那一行状态(`chat/RunStatusLine`)—— 画什么、读屏念什么。
 * 判据本身在 `tests/runtime/chat/run-status.test.ts`;这里只钉「结论 → 一句话」。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PersistedAgentEvent } from '@openpixo/contracts';
import { ChatPane } from '../../../src/components/ChatPane';
import { RunStatusLine } from '../../../src/components/chat/RunStatusLine';
import styles from '../../../src/components/chat/RunStatusLine.module.css';
import { I18nProvider } from '../../../src/i18n';
import { __resetUpstreamActivity, markUpstreamActivity } from '../../../src/runtime/chat/upstream-activity';
import { showWaiting } from '../../../src/runtime/run-notices';
import type { ChatMessage } from '../../../src/types';

let originalResizeObserver: typeof ResizeObserver | undefined;

beforeEach(() => {
  originalResizeObserver = globalThis.ResizeObserver;
  class MockResizeObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: MockResizeObserver });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: originalResizeObserver });
});

function line() {
  return screen.getByTestId('chat-run-status');
}

describe('RunStatusLine', () => {
  it('takes a mouse click on its button inside the composer layer, which lets clicks through', () => {
    const names = styles as Record<string, string | undefined>;
    const read = (file: string) => readFileSync(resolve(__dirname, '../../../src', file), 'utf8');
    const sheet = document.head.appendChild(document.createElement('style'));
    sheet.textContent = read('styles/chat.css').match(/^\.chat-composer-fixed-layer \{[^}]*\}/mu)![0]
      + read('components/chat/RunStatusLine.module.css').replace(/\.([a-z]\w*)/giu, (rule, name: string) => names[name] ? `.${names[name]}` : rule);
    render(<div className="chat-composer-fixed-layer"><RunStatusLine status={{ activity: 'awaitingApproval', tone: 'attention' }} onJumpToApproval={() => {}} /></div>);
    expect(getComputedStyle(line()).pointerEvents).toBe('none');
    expect(getComputedStyle(within(line()).getByRole('button')).pointerEvents).toBe('auto');
    sheet.remove();
  });

  it('describes package installation without promising to launch a game', () => {
    render(<I18nProvider initial="zh-CN"><RunStatusLine status={{ activity: 'installing', tone: 'busy' }} /></I18nProvider>);
    expect(within(line()).getByRole('status').textContent).toBe('正在安装项目所需的软件包');
  });

  it('says the activity in plain words and exposes it as a status', () => {
    render(<RunStatusLine status={{ activity: 'coding', tone: 'busy' }} />);
    expect(line().getAttribute('data-activity')).toBe('coding');
    expect(within(line()).getByRole('status').textContent).toBe('Writing code');
  });

  it('says that it starts by itself after the other chat, in sight also behind a long title', () => {
    const say = (waitsFor: string | null) => {
      cleanup();
      render(<RunStatusLine status={{ activity: 'waitingForChat', tone: 'idle', waitsFor }} />);
      return within(line()).getByRole('status').textContent;
    };
    expect(say('Hero dash')).toBe('Starts when “Hero dash” is done');
    expect(say('Make the hero dash through walls and leave a trail')).toBe('Starts when “Make the hero dash thro…” is done');
    expect(say(null)).toBe('Starts when another conversation is done');
  });

  it('leads with the current step and keeps the activity as the detail', () => {
    render(<RunStatusLine status={{ activity: 'previewing', tone: 'busy', step: 'Run the game preview' }} />);
    expect(within(line()).getByRole('status').textContent).toBe('Run the game preview·Running the game preview');
  });

  it('does not say the same sentence twice', () => {
    render(<RunStatusLine status={{ activity: 'coding', tone: 'busy', step: 'Writing code' }} />);
    expect(within(line()).getByRole('status').textContent).toBe('Writing code');
  });

  it('writes N/M for a media batch, or just the total when N is unknown', () => {
    const { rerender } = render(
      <RunStatusLine status={{ activity: 'generating', tone: 'busy', surface: 'image', progress: { done: 2, total: 5 } }} />,
    );
    expect(within(line()).getByRole('status').textContent).toBe('Generating images(2/5)');
    rerender(<RunStatusLine status={{ activity: 'generating', tone: 'busy', surface: 'audio', progress: { total: 3 } }} />);
    expect(within(line()).getByRole('status').textContent).toBe('Generating audio(3 in all)');
  });

  it.each([
    ['awaitingAnswer', 'attention', 'Waiting for your answer'],
    ['done', 'success', 'Done — you can ask for the next change'],
    ['failed', 'error', 'Stopped with an error'],
    ['idle', 'idle', 'Ready — tell me what to make'],
  ] as const)('%s reads as "%s"', (activity, tone, text) => {
    render(<RunStatusLine status={{ activity, tone }} />);
    expect(line().getAttribute('data-tone')).toBe(tone);
    expect(within(line()).getByRole('status').textContent).toBe(text);
  });

  it('turns the waiting sentence into a "question above" button when it can jump to the form', () => {
    const onJump = vi.fn();
    const { rerender } = render(
      <RunStatusLine status={{ activity: 'awaitingAnswer', tone: 'attention' }} onJumpToQuestion={onJump} />,
    );
    const jump = screen.getByTestId('chat-run-status-jump');
    expect(jump.textContent).toBe('A question is waiting for you — show me');
    fireEvent.click(jump);
    expect(onJump).toHaveBeenCalledTimes(1);
    // Any other activity ignores the jump handler.
    rerender(<RunStatusLine status={{ activity: 'done', tone: 'success' }} onJumpToQuestion={onJump} />);
    expect(screen.queryByTestId('chat-run-status-jump')).toBeNull();
  });
});

describe('RunStatusLine inside ChatPane', () => {
  const user: ChatMessage = { id: 'u1', role: 'user', content: '做个跑酷游戏', createdAt: 1 };

  function assistant(overrides: Partial<ChatMessage>): ChatMessage {
    return { id: 'a1', role: 'assistant', content: '', createdAt: 2, ...overrides };
  }

  function renderPane(
    messages: ChatMessage[],
    streaming = false,
    extra: Partial<Parameters<typeof ChatPane>[0]> = {},
  ) {
    render(
      <ChatPane
        {...extra}
        messages={messages}
        streaming={streaming}
        error={null}
        projectId="p1"
        projectFiles={extra.projectFiles ?? []}
        onEnsureProject={async () => 'p1'}
        onSend={() => {}}
        onStop={() => {}}
        conversations={[]}
        activeConversationId={extra.activeConversationId ?? null}
        onSelectConversation={() => {}}
        onDeleteConversation={() => {}}
      />,
    );
  }

  // Antigravity prints nothing while one of its commands stays open.
  it('says after a silent minute what is still going on, and goes back once the agent talks', () => {
    vi.useFakeTimers();
    try {
      const startedAt = Date.now();
      const events: PersistedAgentEvent[] = [{ kind: 'tool_use', id: 'c1', name: 'run_command', input: { command: 'node tools/build.mjs' } }];
      markUpstreamActivity('run-1', startedAt);
      renderPane([user, assistant({ runId: 'run-1', runStatus: 'running', startedAt, events })], true, {
        projectFiles: [{ name: 'src/scenes/ShopScene.ts', size: 1, mtime: startedAt + 5_000, kind: 'code', mime: 'text/plain' }],
      });
      const said = () => within(line()).getByRole('status').textContent;
      act(() => { vi.advanceTimersByTime(50_000); });
      expect(said()).toBe('Running a command');
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(said()).toBe('Still working·Last saved: src/scenes/ShopScene.ts');

      markUpstreamActivity('run-1');
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(said()).toBe('Running a command');
    } finally {
      __resetUpstreamActivity();
      vi.useRealTimers();
    }
  });

  it('is there before anything has run', () => {
    renderPane([]);
    expect(line().getAttribute('data-activity')).toBe('idle');
  });

  it('follows the open tool call of the running turn, with the plan step as detail', () => {
    const events: PersistedAgentEvent[] = [
      { kind: 'tool_use', id: 't1', name: 'TodoWrite', input: { todos: [{ content: 'Write the player', activeForm: 'Writing the player', status: 'in_progress' }] } },
      { kind: 'tool_result', toolUseId: 't1', content: 'ok', isError: false },
      { kind: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'npm run dev' } },
    ];
    renderPane([user, assistant({ runStatus: 'running', events })], true);
    expect(line().getAttribute('data-activity')).toBe('previewing');
    expect(within(line()).getByRole('status').textContent).toContain('Writing the player');
  });

  it('waits for the user when the last turn asked a question form', () => {
    const content = '<question-form id="q" title="One thing">\n{"questions":[{"id":"a","type":"text","label":"Goal?","required":true}]}\n</question-form>';
    renderPane([user, assistant({ runStatus: 'succeeded', content, events: [{ kind: 'text', text: content }] })]);
    expect(line().getAttribute('data-activity')).toBe('awaitingAnswer');
  });

  it('while a question waits: the composer asks for the answer and the hint jumps to the form', () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
    const content = '<question-form id="q-wait" title="One thing">\n{"questions":[{"id":"a","type":"text","label":"Goal?","required":true}]}\n</question-form>';
    renderPane(
      [user, assistant({ runStatus: 'succeeded', content, events: [{ kind: 'text', text: content }] })],
      false,
      { onSubmitQuestionForm: () => true },
    );
    expect(screen.getAllByText('Answer the question above, or type your own reply here').length).toBeGreaterThan(0);
    const form = document.querySelector<HTMLElement>('[data-form-id="q-wait"]');
    expect(form?.dataset.state).toBe('pending');
    scrollIntoView.mockClear();
    fireEvent.click(screen.getByTestId('chat-run-status-jump'));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(form);
    expect(form!.contains(document.activeElement)).toBe(true);
  });

  // First-time user, 2026-12-30: a button to a card right above it was one more thing to press for the same step.
  it('offers the way to the question only while the question is out of sight', () => {
    let seen: ((entries: Array<{ isIntersecting: boolean }>) => void) | undefined;
    const observed: Element[] = [];
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof seen) { seen = callback; }
      observe = (element: Element) => { observed.push(element); };
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
    try {
      const content = '<question-form id="q-seen" title="One thing">\n{"questions":[{"id":"a","type":"text","label":"Goal?","required":true}]}\n</question-form>';
      renderPane([user, assistant({ runStatus: 'succeeded', content, events: [{ kind: 'text', text: content }] })], false, { onSubmitQuestionForm: () => true });
      expect(observed.at(-1)).toBe(document.querySelector('[data-form-id="q-seen"]'));
      act(() => seen!([{ isIntersecting: true }]));
      expect(screen.queryByTestId('chat-run-status-jump')).toBeNull();
      expect(within(line()).getByRole('status').textContent).toBe('Waiting for your answer');
      act(() => seen!([{ isIntersecting: false }]));
      expect(screen.getByTestId('chat-run-status-jump')).toBeTruthy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('waits for the approval when the last turn asked to spend on art, and never says done', () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }));
    const content = 'Next I need the hero.\n\n<art-request credits="32">\n- Hero: 1 image\n</art-request>';
    renderPane([user, assistant({ runStatus: 'succeeded', content, events: [{ kind: 'text', text: content }] })]);
    expect(line().getAttribute('data-activity')).toBe('awaitingApproval');
    expect(line().getAttribute('data-tone')).toBe('attention');
    // The card can be scrolled out of sight, so the line leads to it. The composer claims no question.
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
    fireEvent.click(screen.getByRole('button', { name: 'Your OK is needed — show me' }));
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(screen.getByTestId('art-request-card'));
    expect(screen.queryByText('Answer the question above, or type your own reply here')).toBeNull();
  });

  describe('while the running turn waits for an approval', () => {
    const startedAt = 1_000_000;
    const askedAt = startedAt + 65_000;
    const events: PersistedAgentEvent[] = [
      { kind: 'tool_use', id: 'plan', name: 'TodoWrite', input: { todos: [{ content: 'Install', status: 'in_progress' }] }, startedAt },
      { kind: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'npm install' }, startedAt: startedAt + 60_000 },
    ];
    let pending: boolean;
    beforeEach(() => {
      vi.useFakeTimers({ now: askedAt });
      pending = true;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => String(input).endsWith('/run-1/approvals')
        ? Response.json({ approvals: pending ? [{ id: 'q1', runtime: 'claude', tool: 'Bash', command: 'npm install', summary: 'Run npm install', createdAt: askedAt, status: 'pending' }] : [] })
        : new Response('{}', { status: 503 }));
    });
    afterEach(() => { vi.useRealTimers(); });
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const open = async (extra: Partial<Parameters<typeof ChatPane>[0]> = {}) => {
      renderPane([user, assistant({ runId: 'run-1', agentId: 'claude', runStatus: 'running', startedAt, events })], true, { approvalRunId: 'run-1', ...extra });
      await wait(0);
    };

    it('says so in the header, and no clock or spinner goes on', async () => {
      await open();
      const reply = screen.getByTestId('assistant-message');
      expect(within(reply).getByText('Waiting for you')).toBeTruthy();
      expect(within(reply).queryByText('Working')).toBeNull();
      const before = reply.textContent;
      await wait(30_000);
      expect(reply.textContent).toBe(before);
      expect(screen.getByTestId('composer-running-status').textContent).toBe('Waiting for you');
      expect(screen.queryByTestId('composer-running-dots')).toBeNull();

      pending = false;
      await wait(2_000);
      expect(within(reply).getByText('Working')).toBeTruthy();
      expect(reply.textContent).toContain('1m 37s');
      expect(screen.getByTestId('composer-running-dots')).toBeTruthy();
    });

    it('always offers the way to the card, without putting the keyboard on Allow', async () => {
      const scrollIntoView = vi.fn();
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
      await open();
      fireEvent.click(within(line()).getByRole('button', { name: 'Your OK is needed — show me' }));
      const card = scrollIntoView.mock.contexts.at(-1) as HTMLElement;
      expect(within(card).getByRole('button', { name: 'Allow once' })).toBeTruthy();
      expect(document.activeElement).toBe(card);
    });

    it('goes to the card when the user clicks the notice, only in the conversation it is about', async () => {
      const scrollIntoView = vi.fn();
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, writable: true, value: scrollIntoView });
      await open({ activeConversationId: 'chat' });
      scrollIntoView.mockClear();
      act(() => showWaiting('another'));
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() => showWaiting('chat'));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('asks for a hidden chat to come back, once', async () => {
      const onApprovalWaiting = vi.fn();
      await open({ onApprovalWaiting });
      await wait(5_000);
      expect(onApprovalWaiting).toHaveBeenCalledTimes(1);
    });
  });

  it('says done once the turn succeeded', () => {
    renderPane([user, assistant({ runStatus: 'succeeded', content: 'ok', events: [{ kind: 'text', text: 'ok' }] })]);
    expect(line().getAttribute('data-activity')).toBe('done');
  });
});
