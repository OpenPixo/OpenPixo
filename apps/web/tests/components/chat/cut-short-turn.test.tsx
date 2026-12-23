// @vitest-environment jsdom
/**
 * A turn the host saw stop at the output limit or the step limit exits normally, so
 * its run is `succeeded`. It must still not read as finished: the reply says it
 * stopped early and offers to continue, even when the agent left no todo list.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import type { ChatMessage, PersistedAgentEvent, TurnCutShortReason } from '@openpixo/contracts';
import { I18nProvider } from '../../../src/i18n';
import { en } from '../../../src/i18n/locales/en';
import { ChatPane } from '../../../src/components/ChatPane';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const START = 1_789_025_782_537;
const DONE_KEY = 'a7f3c91ed2b40561';

const readFile: PersistedAgentEvent[] = [
  { kind: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/main.ts' }, startedAt: START },
  { kind: 'tool_result', toolUseId: 't1', content: 'ok', isError: false, completedAt: START + 200 },
];
const cut = (reason: TurnCutShortReason): PersistedAgentEvent => ({ kind: 'turn_cut_short', reason });

function reply(events: PersistedAgentEvent[], content = '', over: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'a1', role: 'assistant', content, runId: 'run-1', runStatus: 'succeeded',
    createdAt: START, startedAt: START, endedAt: START + 90_000,
    events: [...events, ...(content ? [{ kind: 'text', text: content } as PersistedAgentEvent] : [])],
    ...over,
  } as ChatMessage;
}

function show(message: ChatMessage, later: ChatMessage[] = [], props: Partial<ComponentProps<typeof ChatPane>> = {}) {
  const onContinueRemainingTasks = vi.fn();
  const { container } = render(
    <I18nProvider initial="en">
      <ChatPane
        messages={[{ id: 'u1', role: 'user', content: 'Add a shop screen', createdAt: START - 1_000 }, message, ...later]}
        streaming={false} error={null}
        projectId="project-1" projectFiles={[]}
        onEnsureProject={async () => 'project-1'}
        onSend={() => {}} onStop={() => {}}
        conversations={[]} activeConversationId={null}
        onSelectConversation={() => {}} onDeleteConversation={() => {}}
        onContinueRemainingTasks={onContinueRemainingTasks}
        onAssistantFeedback={vi.fn()}
        {...props}
      />
    </I18nProvider>,
  );
  const turn = container.querySelector<HTMLElement>('#assistant-message-a1')!;
  return { turn, onContinueRemainingTasks };
}

const footerLabel = () => screen.getByTestId('assistant-label').textContent;
const recordHead = (turn: HTMLElement) => turn.querySelector('.assistant-flow > details > summary')?.textContent ?? '';

describe('a turn cut short by a limit', () => {
  it.each([
    ['output_limit', en['assistant.cutShortOutputDetail']],
    ['step_limit', en['assistant.cutShortStepsDetail']],
  ] as const)('says it stopped early and why (%s), and offers to continue without a todo list', (reason, detail) => {
    const message = reply([...readFile, cut(reason)], 'Looking at the shop code first.');
    const { turn, onContinueRemainingTasks } = show(message);

    expect(footerLabel()).toBe(en['assistant.cutShortLabel']);
    expect(screen.getByTestId('assistant-label-detail').textContent).toBe(detail);
    expect(screen.getByTestId('assistant-footer').getAttribute('data-unfinished')).toBe('true');
    // The record above the reply and the line above the composer agree with the footer.
    expect(recordHead(turn)).toContain(en['chat.record.unfinished']);
    expect(recordHead(turn)).not.toContain(en['chat.record.done']);
    expect(screen.getByTestId('chat-run-status').getAttribute('data-activity')).toBe('cutShort');

    const button = screen.getByTestId('assistant-continue-remaining');
    expect(button.textContent).toBe(en['assistant.continueCutShort']);
    fireEvent.click(button);
    expect(onContinueRemainingTasks).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }), []);
  });

  it('shows the same when the model spent the whole reply thinking and wrote nothing', () => {
    show(reply([...readFile, { kind: 'thinking', text: 'First the shop…' }, cut('output_limit')]));
    expect(footerLabel()).toBe(en['assistant.cutShortLabel']);
    expect(screen.getByTestId('assistant-continue-remaining')).toBeTruthy();
  });

  it('does not let the completion marker hide it, and sends the open todos along', () => {
    const { onContinueRemainingTasks } = show(reply([
      { kind: 'done_key', key: DONE_KEY },
      { kind: 'tool_use', id: 'todo', name: 'TodoWrite', input: { todos: [
        { content: 'Shop screen', status: 'completed' },
        { content: 'Upgrade screen', status: 'pending' },
      ] }, startedAt: START },
      { kind: 'text', text: `<pixo-done key="${DONE_KEY}"/>The shop is in. The upgrade screen is left.` },
      cut('step_limit'),
    ]));
    expect(footerLabel()).toBe(en['assistant.cutShortLabel']);
    fireEvent.click(screen.getByTestId('assistant-continue-remaining'));
    expect(onContinueRemainingTasks.mock.calls[0]![1]).toMatchObject([{ content: 'Upgrade screen', status: 'pending' }]);
  });

  it('offers no next steps for work that is not finished', () => {
    const suggestions: PersistedAgentEvent = { kind: 'next_steps', suggestions: ['Add sounds', 'Add a boss', 'Tune the prices'] };
    expect(show(reply([...readFile, suggestions], 'The shop is in.')).turn.textContent).toContain('Add a boss');
    cleanup();
    expect(show(reply([...readFile, suggestions, cut('step_limit')], 'Half of the shop is in.')).turn.textContent).not.toContain('Add a boss');
  });

  it('keeps the note on an older turn but leaves the button to the newest one', () => {
    show(reply([...readFile, cut('step_limit')], 'Half of it.'), [
      { id: 'u2', role: 'user', content: 'Go on', createdAt: START + 100_000 },
      reply(readFile, 'All of it.', { id: 'a2', runId: 'run-2' }),
    ]);
    expect(screen.getAllByTestId('assistant-label').map((label) => label.textContent))
      .toEqual([en['assistant.cutShortLabel'], en['assistant.doneLabel']]);
    expect(screen.queryByTestId('assistant-continue-remaining')).toBeNull();
    expect(screen.getByTestId('chat-run-status').getAttribute('data-activity')).toBe('done');
  });

  it('leaves a normal answer that changed no file finished', () => {
    const { turn } = show(reply(readFile, 'The jump height is set in src/main.ts.'));
    expect(footerLabel()).toBe(en['assistant.doneLabel']);
    expect(recordHead(turn)).toContain(en['chat.record.done']);
    expect(screen.queryByTestId('assistant-continue-remaining')).toBeNull();
    expect(screen.getByTestId('chat-run-status').getAttribute('data-activity')).toBe('done');
  });
});
