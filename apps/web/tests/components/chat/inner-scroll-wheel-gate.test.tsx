// @vitest-environment jsdom
/**
 * Boxes inside the transcript that scroll on their own must not swallow the
 * wheel meant for the chat.
 *
 * Measured on a replayed Codex run: wheeling the chat down with a still
 * cursor, eight notches in a row went into one 104px command-output box (936px
 * of output) as it slid under the cursor, and the chat stood still — "the
 * scroll wheel does not work" during a run. Inside the chat log such a box is
 * marked `data-chat-inner-scroll`, its CSS keeps the wheel out until the
 * reader engages it, and the chat panel sets `data-wheel-engaged` only when
 * the reader actually points at the box.
 */
if (typeof HTMLElement.prototype.scrollTo !== 'function') {
  HTMLElement.prototype.scrollTo = function scrollTo() {};
}

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPane } from '../../../src/components/ChatPane';
import { TerminalOutput } from '../../../src/components/chat/primitives/TerminalOutput';
import { CodeView } from '../../../src/components/chat/primitives/CodeView';
import { Foldable } from '../../../src/components/chat/primitives/Foldable';
import { I18nProvider } from '../../../src/i18n';
import type { ChatMessage } from '../../../src/types';

let clock = 10_000;
beforeEach(() => {
  clock = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ENGAGED = 'data-wheel-engaged';

describe('the boxes that scroll on their own are marked', () => {
  it('command output', () => {
    const { container } = render(<TerminalOutput text={'line 1\nline 2\nline 3'} />);
    expect(container.querySelector('[data-chat-inner-scroll]')).not.toBeNull();
  });

  it('a code view', () => {
    const { container } = render(
      <I18nProvider initial="en">
        <CodeView path="a.ts" language="ts" lines={[{ kind: 'plain', text: 'const a = 1;' }]} copyText="const a = 1;" />
      </I18nProvider>,
    );
    expect(container.querySelector('[data-chat-inner-scroll]')).not.toBeNull();
  });

  it('a scrolling fold body (the thinking window), and only that kind', () => {
    const { container, rerender } = render(
      <Foldable summary={<span>thinking</span>} defaultOpen scroll><p>thoughts</p></Foldable>,
    );
    expect(container.querySelector('[data-chat-inner-scroll]')).not.toBeNull();
    rerender(<Foldable summary={<span>step</span>} defaultOpen><p>rows</p></Foldable>);
    expect(container.querySelector('[data-chat-inner-scroll]')).toBeNull();
  });
});

describe('the chat panel lets a box take the wheel only once the reader points at it', () => {
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', content: 'build it', createdAt: 1_700_000_000_000 },
    { id: 'a1', role: 'assistant', content: 'done', createdAt: 1_700_000_000_001 },
  ];

  function mountWithBox(): { log: HTMLElement; box: HTMLElement; line: HTMLElement } {
    render(
      <ChatPane
        messages={messages}
        streaming={false}
        error={null}
        projectId="project-1"
        projectFiles={[]}
        onEnsureProject={async () => 'project-1'}
        onSend={() => {}}
        onStop={() => {}}
        conversations={[]}
        activeConversationId="conv-1"
        onSelectConversation={() => {}}
        onDeleteConversation={() => {}}
      />,
    );
    const log = screen.getByTestId('chat-log');
    // Stands in for a command-output box the record rendered into the log.
    const box = document.createElement('div');
    box.setAttribute('data-chat-inner-scroll', '');
    const line = document.createElement('div');
    line.textContent = 'npm run build';
    box.appendChild(line);
    log.appendChild(box);
    return { log, box, line };
  }

  const move = (target: Element, dx = 3, dy = 2) =>
    act(() => {
      fireEvent.pointerMove(target, { movementX: dx, movementY: dy, bubbles: true });
    });

  it('is not engaged until the pointer moves inside it', () => {
    const { box, line } = mountWithBox();
    expect(box.hasAttribute(ENGAGED)).toBe(false);
    move(line);
    expect(box.hasAttribute(ENGAGED)).toBe(true);
  });

  it('lets go when the pointer moves elsewhere in the chat or leaves it', () => {
    const { log, box, line } = mountWithBox();
    move(line);
    move(log);
    expect(box.hasAttribute(ENGAGED)).toBe(false);
    move(line);
    act(() => {
      fireEvent.pointerLeave(log);
    });
    expect(box.hasAttribute(ENGAGED)).toBe(false);
  });

  it('a box sliding under a still cursor mid-scroll is not engaged', () => {
    const { log, box, line } = mountWithBox();
    // The reader wheels the chat; hover then lands on the box with no hand movement.
    act(() => {
      fireEvent.wheel(log, { deltaY: 120 });
    });
    move(line, 0, 0);
    expect(box.hasAttribute(ENGAGED), 'a hover update is not a reach for the box').toBe(false);
    // A small tremor of the hand on the mouse during the same gesture.
    clock += 100;
    move(line);
    expect(box.hasAttribute(ENGAGED), 'a tremor mid-gesture is not a reach for the box').toBe(false);
    // Once the gesture is over, moving onto the box is deliberate.
    clock += 1_000;
    move(line);
    expect(box.hasAttribute(ENGAGED)).toBe(true);
  });

  it('pressing in the box or focusing it engages it at once', () => {
    const { log, box, line } = mountWithBox();
    act(() => {
      fireEvent.wheel(log, { deltaY: 120 });
    });
    act(() => {
      fireEvent.pointerDown(line);
    });
    expect(box.hasAttribute(ENGAGED)).toBe(true);
    act(() => {
      fireEvent.pointerLeave(log);
    });
    expect(box.hasAttribute(ENGAGED)).toBe(false);
    box.tabIndex = 0;
    act(() => {
      box.focus();
    });
    expect(box.hasAttribute(ENGAGED)).toBe(true);
  });
});
