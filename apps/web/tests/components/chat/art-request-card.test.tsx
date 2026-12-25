// @vitest-environment jsdom
/**
 * Owner decision 2026-11-11: in "Ask me first" the agent ends its reply with an art
 * card, the chat draws it inside the reply, and only the user's click approves it.
 * Approve posts the credits, then answers through the same send a question form uses.
 */
import type { ArtBudgetResponse } from '@openpixo/contracts';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssistantMessage } from '../../../src/components/AssistantMessage';
import { resetOpenPixoAccountStoreForTests, setOpenPixoAccountStatus } from '../../../src/hooks/useOpenPixoAccount';
import { I18nProvider } from '../../../src/i18n';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';
import type { ChatMessage } from '../../../src/types';

afterEach(() => {
  cleanup();
  resetOpenPixoAccountStoreForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CARD = '<art-request credits="32">\n- Hero design: 1 image\n- Hero idle, run, jump, hurt: 4 images\n</art-request>';
const REPLY = `The hero needs a design and four moves.\n\n${CARD}`;
const MESSAGE_SENT = 'Approved: make this art (up to 32 credits).';

const account = { signedIn: true, availableCredits: 240, maxCredits: 252, imageCredits: 4 };
const budget = { limitCredits: 100, spentCredits: 12, reservedCredits: 0, usedCredits: 12, remainingCredits: 88 };
const budgetState = (over: Partial<ArtBudgetResponse> = {}): ArtBudgetResponse => ({ budget, runActive: false, account, ownImageTool: false, ...over });

function reply(text: string, runStatus: ChatMessage['runStatus'] = 'succeeded'): ChatMessage {
  return { id: 'assistant-art', role: 'assistant', content: text, events: [{ kind: 'text', text }], runStatus, startedAt: 1, endedAt: runStatus === 'running' ? undefined : 2 } as ChatMessage;
}

function stubDaemon(state: ArtBudgetResponse, refuse?: { path: string; status: number; code: string }) {
  let current = state;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (refuse && init?.method === 'POST' && url.endsWith(refuse.path)) {
      return new Response(JSON.stringify({ error: { code: refuse.code, message: 'refused' } }), { status: refuse.status });
    }
    if (init?.method === 'POST' && url.endsWith('/art-budget/approve')) {
      const { credits } = JSON.parse(String(init.body)) as { credits: number };
      current = { ...current, approval: { approvedCredits: credits, usedCredits: 0, remainingCredits: credits, runId: null, approvedAt: 3 } };
    } else if (init?.method === 'POST') {
      const { credits, mode } = JSON.parse(String(init.body)) as { credits?: number; mode?: 'ask' | 'auto' };
      if (credits !== undefined) {
        const used = current.budget?.usedCredits ?? 0;
        current = { ...current, budget: { limitCredits: credits, spentCredits: used, reservedCredits: 0, usedCredits: used, remainingCredits: credits - used } };
      }
      if (mode) current = { ...current, mode };
    }
    return new Response(JSON.stringify(current), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const posts = () => fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => [url, JSON.parse(String(init!.body))] as const);
  return { fetchMock, posts };
}

function renderReply(props: Partial<Parameters<typeof AssistantMessage>[0]> = {}) {
  const onSubmitQuestionForm = vi.fn(async () => true);
  const view = render(
    <AssistantMessage
      message={reply(REPLY)}
      streaming={false}
      projectId="p1"
      conversationId="c1"
      isLast
      onSubmitQuestionForm={onSubmitQuestionForm}
      {...props}
    />,
  );
  return { onSubmitQuestionForm, ...view };
}

const approve = () => screen.getByTestId('art-request-approve') as HTMLButtonElement;
const approveAlways = () => screen.getByTestId('art-request-approve-always') as HTMLButtonElement;

describe('the art card in a reply', () => {
  it('lets planning art use the limit without creating a build approval or enabling auto mode', async () => {
    const { posts } = stubDaemon(budgetState({ planning: true, budget: null }));
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(screen.getByTestId('art-request-card').textContent).toContain('Planning images use this budget without further approval');
    fireEvent.click(approve());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalled());
    expect(posts()).toEqual([['/api/projects/p1/art-budget', { credits: 32, planning: true }]]);
  });

  it('shows no automatic spending action for a planning card within budget', async () => {
    const { posts } = stubDaemon(budgetState({ planning: true }));
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(screen.queryByTestId('art-request-approve-always')).toBeNull();
    fireEvent.click(approve());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalled());
    expect(posts()).toEqual([]);
  });

  it('does not offer a historical planning card as build consent after reopening a project', async () => {
    const { posts } = stubDaemon(budgetState({ planning: false, planApprovedAt: 3 }));
    renderReply();
    await waitFor(() => expect(screen.getByTestId('art-request-card').dataset.status).toBe('stale'));
    expect(screen.queryByTestId('art-request-approve')).toBeNull();
    expect(posts()).toEqual([]);
  });

  it('draws the card from the message and never shows the raw block', async () => {
    stubDaemon(budgetState());
    const { container } = renderReply();
    const card = screen.getByTestId('art-request-card');
    expect(card.textContent).toContain('Hero design: 1 image');
    expect(card.textContent).toContain('Hero idle, run, jump, hurt: 4 images');
    expect(screen.getByTestId('art-request-total').textContent).toBe('About 32 credits');
    expect(container.textContent).toContain('The hero needs a design and four moves.');
    expect(container.textContent).not.toContain('art-request');
    expect(container.textContent).not.toContain('credits="32"');
    // What is left once this card is approved: 88 - 32.
    await waitFor(() => expect(screen.getByTestId('art-request-left').textContent).toBe('56 credits'));
    // The button names the action and its cost.
    expect(approve().textContent).toBe('Spend 32 credits');
    expect(approveAlways().textContent).toBe(en['chat.artRequest.approveAlways']);
    expect(card.textContent).toContain(en['chat.artRequest.orReply']);
  });

  it('keeps a half-written card out of the text while it streams', () => {
    stubDaemon(budgetState());
    const partial = 'The hero needs a design and four moves.\n\n<art-request credits="32">\n- Hero design: 1 im';
    const { container } = renderReply({ message: reply(partial, 'running'), streaming: true });
    expect(container.textContent).not.toContain('art-request');
    expect(container.textContent).not.toContain('Hero design');
    expect(screen.queryByTestId('art-request-card')).toBeNull();
  });

  it('approves the credits through the daemon, then sends the approval message', async () => {
    const { posts } = stubDaemon(budgetState());
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    fireEvent.click(approve());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalled());
    expect(posts()).toEqual([['/api/projects/p1/art-budget/approve', { credits: 32 }]]);
    expect(onSubmitQuestionForm).toHaveBeenCalledWith(MESSAGE_SENT, undefined, undefined, undefined, 'art-request');
  });

  it('with "don\'t ask again", switches to spending within budget first, then approves', async () => {
    const { posts } = stubDaemon(budgetState());
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approveAlways().disabled).toBe(false));
    fireEvent.click(approveAlways());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalledWith(MESSAGE_SENT, undefined, undefined, undefined, 'art-request'));
    expect(posts()).toEqual([
      ['/api/projects/p1/art-budget', { mode: 'auto' }],
      ['/api/projects/p1/art-budget/approve', { credits: 32 }],
    ]);
  });

  it('says why in plain words when the daemon refuses, and sends nothing', async () => {
    stubDaemon(budgetState(), { path: '/art-budget/approve', status: 409, code: 'RUN_ACTIVE' });
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    fireEvent.click(approve());
    expect((await screen.findByTestId('art-request-error')).textContent).toBe(en['chat.artRequest.errorBusy']);
    expect(onSubmitQuestionForm).not.toHaveBeenCalled();
    expect(approve().disabled).toBe(false);
  });

  /*
   * Reported 2026-11-30: the reply that ended with the card also said the task was
   * unfinished and offered to continue it. Continuing sends a message, which turns
   * the card into "not approved, the conversation moved on" before anyone saw it as
   * the thing to click. A turn that ends with a card is waiting for the user.
   */
  it('is the only next step: no "continue remaining tasks" under a waiting card', async () => {
    stubDaemon(budgetState());
    const todos = { kind: 'tool_use', id: 'todo-1', name: 'TodoWrite', input: { todos: [
      { content: 'Make the hero art', status: 'pending' },
      { content: 'Wire the hero into the level', status: 'pending' },
    ] } } as const;
    const message = { ...reply(REPLY), events: [todos, { kind: 'text', text: REPLY }] } as ChatMessage;
    const onContinueRemainingTasks = vi.fn();
    renderReply({ message, isLastTurn: true, onContinueRemainingTasks });
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(screen.queryByTestId('assistant-continue-remaining')).toBeNull();
    expect(document.body.textContent).not.toContain(en['assistant.continueRemaining']);
    expect(document.body.textContent).not.toContain(en['assistant.unfinishedLabel']);
  });

  it('shows the answered card once the approval is in the conversation', async () => {
    stubDaemon(budgetState());
    renderReply({ nextUserContent: MESSAGE_SENT });
    expect(screen.getByTestId('art-request-approved').textContent).toBe('Approved, up to 32 credits');
    expect(screen.queryByTestId('art-request-approve')).toBeNull();
  });

  /*
   * Reported 2026-12-11: approve a card in English, switch the app to 简体中文, and the
   * card read "not approved, the conversation moved on". The approval stays recognised
   * whatever language it was sent in, in both directions.
   */
  it.each([
    ['sent in English, read in 简体中文', 'zh-CN' as const, en['chat.artRequest.message'].replace('{credits}', '32')],
    ['sent in 简体中文, read in English', 'en' as const, zhCN['chat.artRequest.message'].replace('{credits}', '32')],
  ])('keeps an approval answered after a language switch (%s)', async (_name, locale, sent) => {
    stubDaemon(budgetState());
    render(
      <I18nProvider initial={locale}>
        <AssistantMessage message={reply(REPLY)} streaming={false} projectId="p1" conversationId="c1" isLast nextUserContent={sent} />
      </I18nProvider>,
    );
    expect(screen.getByTestId('art-request-card').dataset.status).toBe('approved');
    expect(screen.getByTestId('art-request-approved')).toBeTruthy();
    expect(screen.queryByTestId('art-request-approve')).toBeNull();
  });
});

describe('when the art card cannot be approved', () => {
  it('disables both buttons while this reply is still streaming', async () => {
    stubDaemon(budgetState());
    renderReply({ streaming: true, message: reply(REPLY, 'running') });
    expect(approve().disabled).toBe(true);
    expect(approveAlways().disabled).toBe(true);
    await waitFor(() => expect(screen.getByTestId('art-request-status').textContent).toBe(en['chat.artRequest.busy']));
  });

  it.each([
    ['after the conversation moved on', { nextUserContent: 'Make the hero blue instead' }],
    ['on a reply that is not the latest', { isLast: false, isLastTurn: false }],
  ])('shrinks to one quiet line with no buttons %s', async (_name, props) => {
    stubDaemon(budgetState());
    renderReply(props);
    expect(screen.queryByTestId('art-request-approve')).toBeNull();
    expect(screen.queryByTestId('art-request-approve-always')).toBeNull();
    expect(screen.getByTestId('art-request-status').textContent).toBe(en['chat.artRequest.stale']);
  });

  it('waits while the daemon says a run is active', async () => {
    stubDaemon(budgetState({ runActive: true }));
    renderReply();
    await waitFor(() => expect(screen.getByTestId('art-request-status').textContent).toBe(en['chat.artRequest.busy']));
    expect(approve().disabled).toBe(true);
  });

  it('offers one-click set budget & approve when the project has no budget yet and balance covers it', async () => {
    const { posts } = stubDaemon(budgetState({ budget: null }));
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(approve().textContent).toBe('Set 32-credit budget & approve');
    expect(screen.getByTestId('art-request-status').textContent).toContain('32 credits');
    fireEvent.click(approve());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalledWith(MESSAGE_SENT, undefined, undefined, undefined, 'art-request'));
    expect(posts()).toEqual([
      ['/api/projects/p1/art-budget', { credits: 32 }],
      ['/api/projects/p1/art-budget/approve', { credits: 32 }],
    ]);
  });

  it('offers one-click raise budget & approve when budget is short but balance covers raising it', async () => {
    const { posts } = stubDaemon(budgetState({ budget: { ...budget, usedCredits: 80, remainingCredits: 20 } }));
    const { onSubmitQuestionForm } = renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(approve().textContent).toBe('Raise budget to 112 & approve');
    fireEvent.click(approve());
    await waitFor(() => expect(onSubmitQuestionForm).toHaveBeenCalledWith(MESSAGE_SENT, undefined, undefined, undefined, 'art-request'));
    expect(posts()).toEqual([
      ['/api/projects/p1/art-budget', { credits: 112 }],
      ['/api/projects/p1/art-budget/approve', { credits: 32 }],
    ]);
  });

  // The budget cannot go above the balance, so a line about raising the budget led nowhere.
  it('offers a top-up when even the account balance cannot cover the batch', async () => {
    const { posts } = stubDaemon(budgetState({
      account: { ...account, availableCredits: 5, maxCredits: 85 },
      budget: { ...budget, usedCredits: 80, remainingCredits: 5 },
    }));
    const onOpenAccount = vi.fn();
    renderReply({ onOpenAccount });
    await waitFor(() => expect(screen.getByTestId('art-request-status').textContent)
      .toBe('This needs 32 credits and you have 5. Top up, then approve.'));
    expect(screen.queryByTestId('art-request-approve')).toBeNull();
    expect(screen.queryByTestId('art-request-approve-always')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Top up' }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);
    expect(posts()).toEqual([]);
  });

  it('offers to sign in when nobody is, and can be approved right after', async () => {
    const signedOut = budgetState({ budget: null, account: { signedIn: false, availableCredits: null, maxCredits: null, imageCredits: 4 } });
    const { fetchMock } = stubDaemon(signedOut);
    const onOpenAccount = vi.fn();
    renderReply({ onOpenAccount });
    await waitFor(() => expect(screen.getByTestId('art-request-status').textContent)
      .toBe('This is paid with OpenPixo credits. Sign in, then approve.'));
    expect(document.body.textContent).not.toContain('above the message box');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(onOpenAccount).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async () => new Response(JSON.stringify(budgetState({ budget: null })), { status: 200 }));
    act(() => { setOpenPixoAccountStatus({ availability: 'available', signedIn: true } as never); });
    await waitFor(() => expect(approve().disabled).toBe(false));
  });

  it('offers only Approve when the project already spends within its budget', async () => {
    stubDaemon(budgetState({ mode: 'auto' }));
    renderReply();
    await waitFor(() => expect(approve().disabled).toBe(false));
    expect(screen.queryByTestId('art-request-approve-always')).toBeNull();
  });
});
