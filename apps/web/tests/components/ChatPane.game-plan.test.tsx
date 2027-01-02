// @vitest-environment jsdom

// What the plan puts above the message box, with the chat around it: one question at a time,
// nothing to decide during a turn, and no offer made from a plan read before the turn ended.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { freshLookConversationTitle, nextStageConversationTitle, renderFreshLookKickoff, renderNextStageKickoff, type ChatRunAhead, type GamePlanView } from '@openpixo/contracts';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatPane } from '../../src/components/ChatPane';
import { refreshGamePlan } from '../../src/components/game-plan/useGamePlan';
import { I18nProvider } from '../../src/i18n';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';
import { RUNS_CHANGED_EVENT } from '../../src/providers/daemon';
import type { ChatMessage, ProjectMetadata } from '../../src/types';
import { planChange, planFile, planView, waitingPlanView } from '../helpers/game-plan';
import { composerText, flushMounts, typeAndSettle } from '../helpers/lexical-composer';

let plan: GamePlanView | null;
let runs: Array<{ id: string; projectId: string; status: string; createdAt: number; updatedAt: number; waitsFor?: ChatRunAhead }>;
/** Set to hold the answer to the next read of the plan. */
let hold: Promise<void> | null;
const posts: Array<{ url: string; body: unknown }> = [];

beforeEach(() => {
  plan = planView();
  runs = [];
  hold = null;
  posts.length = 0;
  HTMLElement.prototype.scrollTo ??= function () { /* jsdom has none */ };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      if (url.includes('/game-plan/changes/')) {
        const id = decodeURIComponent(url.split('/').at(-1)!);
        plan = { ...plan!, changes: plan!.changes.map((change) => (change.id === id ? { ...change, state: 'applied' as const } : change)) };
        return Response.json({ view: plan });
      }
      return Response.json({});
    }
    if (url.endsWith('/game-plan')) {
      const answer = plan;
      await hold;
      return Response.json({ plan: null, ...(answer ? { view: answer } : {}) });
    }
    if (url.includes('/art-budget')) {
      return Response.json({ budget: { limitCredits: 100, spentCredits: 12, reservedCredits: 0, usedCredits: 12, remainingCredits: 88 }, runActive: false,
        account: { signedIn: true, availableCredits: 240, maxCredits: 252, imageCredits: 4 }, ownImageTool: false, suggestedCredits: 100 });
    }
    if (url.startsWith('/api/runs')) return Response.json({ runs, awaitingInputProjectIds: [] });
    return Response.json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const approved = { kind: 'prototype', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2 } } as ProjectMetadata;
const reply = (content: string, runStatus: ChatMessage['runStatus'] = 'succeeded'): ChatMessage[] => [
  { id: 'ask', role: 'user', content: 'make it rain', createdAt: 1 },
  { id: 'turn', role: 'assistant', content, createdAt: 2, startedAt: 2, endedAt: runStatus === 'succeeded' ? 3 : undefined, runId: 'run-1', runStatus, events: [{ kind: 'text', text: content }] },
];
let project = 0;

function show(props: Partial<ComponentProps<typeof ChatPane>> = {}, locale: 'en' | 'zh-CN' = 'en') {
  const projectId = `rain-${project += 1}`;
  const onRequestOpenFile = vi.fn();
  const pane = (more: Partial<ComponentProps<typeof ChatPane>>) => (
    <I18nProvider initial={locale}>
      <ChatPane messages={reply('It rains.')} streaming={false} error={null} projectId={projectId} projectFiles={[]} projectMetadata={approved}
        onEnsureProject={async () => projectId} onSend={vi.fn()} onStop={vi.fn()} conversations={[]} activeConversationId="c1"
        onSelectConversation={vi.fn()} onDeleteConversation={vi.fn()} onRequestOpenFile={onRequestOpenFile}
        onStartNextStageConversation={vi.fn(async () => true)} {...props} {...more} />
    </I18nProvider>
  );
  const shown = render(pane({}));
  return { projectId, onRequestOpenFile, update: (more: Partial<ComponentProps<typeof ChatPane>>) => shown.rerender(pane(more)) };
}
const open = (id: string) => screen.getByTestId(id).getAttribute('aria-hidden') === 'false';
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const ready = () => { const view = planView(); return { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, state: 'ready' as const } : stage)) }; };

describe('a turn that waits for another chat of the game', () => {
  it('says so until that one is done, and offers nothing that would get around it', async () => {
    const turn: ChatMessage[] = [
      { id: 'ask', role: 'user', content: 'make it rain', createdAt: 1 },
      { id: 'turn', role: 'assistant', content: '', createdAt: 2, startedAt: 2, runId: 'run-1', runStatus: 'queued', events: [] },
    ];
    const mine = { id: 'run-1', projectId: `rain-${project + 1}`, status: 'queued', createdAt: 2, updatedAt: 2 };
    runs = [{ ...mine, waitsFor: { runId: 'run-0', conversationId: 'c0', title: 'Hero dash' } }];
    show({ messages: turn, streaming: true, queuedItems: [{ id: 'q1', prompt: 'and thunder' }], onSendQueuedNow: vi.fn() });
    const line = screen.getByTestId('chat-run-status');
    await waitFor(() => expect(line).toHaveTextContent('Starts when “Hero dash” is done'));
    expect(screen.queryByTestId('assistant-message')).toBeNull();
    expect(screen.getByText('and thunder')).toBeTruthy();
    expect(screen.queryByTestId('chat-queued-send-steer')).toBeNull();

    runs = [{ ...mine, status: 'running' }];
    act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
    await waitFor(() => expect(line).toHaveTextContent(en['chat.status.starting']));
    expect(screen.getByTestId('assistant-message')).toBeTruthy();
    expect(screen.getByTestId('chat-queued-send-steer')).toBeTruthy();
  });
});

describe('the plan above the message box', () => {
  it('asks one change after another, then makes room for the rest again', async () => {
    plan = { ...waitingPlanView(), changes: waitingPlanView().changes.slice(1) };
    const { projectId, onRequestOpenFile } = show();
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
    const line = screen.getByTestId('game-plan-change-line');
    expect(line).toHaveTextContent('Add stage “The whale”? 1 of 2');
    await settle();
    expect(open('next-stage-line')).toBe(false);
    expect(open('art-budget-line')).toBe(false);
    fireEvent.click(screen.getByTestId('game-plan-change-see'));
    expect(onRequestOpenFile).toHaveBeenCalledWith('view:plan');

    fireEvent.click(screen.getByTestId('game-plan-change-yes'));
    await waitFor(() => expect(line).toHaveTextContent('Drop stage “The ending”?'));
    expect(line).not.toHaveTextContent(' of ');
    fireEvent.click(screen.getByTestId('game-plan-change-no'));
    await waitFor(() => expect(open('game-plan-change-line')).toBe(false));
    expect(posts).toEqual([
      { url: `/api/projects/${projectId}/game-plan/changes/c1`, body: { decision: 'approve', after: { title: 'The whale', text: 'A whale carries lost boats home.' } } },
      { url: `/api/projects/${projectId}/game-plan/changes/c2`, body: { decision: 'take-back' } },
    ]);
    expect(open('art-budget-line')).toBe(true);
  });

  it('asks about a file edited outside before the changes', async () => {
    plan = { ...waitingPlanView(), file: planFile({ status: 'changed' }) };
    show();
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
    expect(screen.getByTestId('game-plan-change-line')).toHaveTextContent('The plan file was edited by hand');
    expect(screen.queryByTestId('game-plan-change-yes')).toBeNull();
  });

  const form = ['<question-form id="rain" title="Rain">', JSON.stringify({ questions: [{ id: 'q', label: 'How much rain?', type: 'text', required: true }] }), '</question-form>'].join('\n');
  // Every build turn ends with a form to go on: the yes the AI announces has to be there with it.
  it('asks beside a question form nobody has answered', async () => {
    plan = waitingPlanView();
    show({ messages: reply(form) });
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
    expect(screen.getByTestId('game-plan-change-yes')).toBeEnabled();
  });

  it('lets the user approve art first', async () => {
    plan = waitingPlanView();
    const { update } = show({ messages: reply('I would draw these:\n<art-request credits="12">\n- Rain\n- Clouds\n</art-request>') });
    await settle();
    expect(screen.getByTestId('game-plan-change-line')).toHaveAttribute('aria-hidden', 'true');
    update({ messages: reply('It rains a lot.') });
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
  });

  describe('after the last yes', () => {
    const bigger = () => planView({ changes: [planChange('c1', { state: 'waiting', canTakeBack: true, pictures: { before: 3, after: 8 } })] });
    const whale = (view: GamePlanView) => ({ ...view, changes: [planChange('c1', { kind: 'add', stageId: 's5', title: 'The whale', state: 'waiting', before: null })] });

    it('says what is next, until the user goes on', async () => {
      plan = bigger();
      const onSend = vi.fn();
      const { update } = show({ onSend });
      await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
      fireEvent.click(screen.getByTestId('game-plan-change-yes'));
      const line = screen.getByTestId('game-plan-change-line');
      await waitFor(() => expect(line).toHaveTextContent('“The storm” is changed in the plan.If something else should change, say so in the chat.Go on with stage 3'));
      await settle();
      expect(open('game-plan-change-line')).toBe(true);
      expect(open('art-budget-line')).toBe(true);
      expect(onSend).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('game-plan-change-go-on'));
      await waitFor(() => expect(onSend.mock.calls).toEqual([['Go on', []]]));
      update({ streaming: true, messages: reply('', 'running') });
      expect(open('game-plan-change-line')).toBe(false);
      update({ streaming: false, messages: reply('Louder thunder.') });
      await settle();
      expect(open('game-plan-change-line')).toBe(false);
    });

    it('leaves the place to the next stage, which is the next step then', async () => {
      plan = whale(ready());
      show();
      await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
      fireEvent.click(screen.getByTestId('game-plan-change-yes'));
      await waitFor(() => expect(open('next-stage-line')).toBe(true));
      await settle();
      expect(open('game-plan-change-line')).toBe(false);
    });
  });

  it.each([
    ['during a turn', { streaming: true, messages: reply('', 'running') }],
    ['for a viewer', { viewerOnly: true }],
    ['before the plan is approved', { projectMetadata: { ...approved, gamePlan: { status: 'planning', startedAt: 1 } } as ProjectMetadata }],
  ])('asks nothing %s', async (_name, props) => {
    plan = waitingPlanView();
    show(props);
    await settle();
    expect(open('game-plan-change-line')).toBe(false);
  });

  it('waits for a turn in another conversation of the game', async () => {
    plan = waitingPlanView();
    const { projectId } = show();
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
    runs = [{ id: 'other', projectId, status: 'running', createdAt: 1, updatedAt: 1 }];
    act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
    await waitFor(() => expect(open('game-plan-change-line')).toBe(false));
    runs = [];
    act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
  });
});

describe('while the plan waits for approval', () => {
  const planning = { kind: 'prototype', gamePlan: { status: 'planning', startedAt: 1 } } as ProjectMetadata;
  const PLAN = 'Step 4 of 5: Plan\nStage 1: Rain\nStage 2: Storm\nReady for approval.';
  const turn = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage =>
    ({ id, role: 'assistant', content, createdAt: 2, startedAt: 2, endedAt: 3, runId: `run-${id}`, runStatus: 'succeeded', events: [{ kind: 'text', text: content }], ...over });
  const said = (id: string, content: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'user', content, createdAt: 4, ...over });
  const plan = turn('plan', PLAN);
  const asked = [said('go', 'a rain game'), plan, said('ask', 'what is stage 2?'), turn('answer', 'The storm rolls in.')];
  const approveAnswer = () => vi.mocked(fetch).mockImplementation(async (input) => (String(input).endsWith('/game-plan/approve')
    ? Response.json({ plan: approved.gamePlan, project: { id: 'p', name: 'Rain', metadata: approved } }) : Response.json({})));

  it('stays with a way to the up-to-date plan after a question about it', async () => {
    const onSend = vi.fn();
    const { update } = show({ projectMetadata: planning, messages: asked.slice(0, 2), onSend });
    expect(open('game-plan-bar')).toBe(true);
    expect(screen.getByTestId('game-plan-approve')).toBeEnabled();
    update({ messages: asked });
    expect(open('game-plan-bar')).toBe(true);
    expect(screen.queryByTestId('game-plan-approve')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Get the up-to-date plan' }));
    await settle();
    expect(onSend.mock.calls).toEqual([[en['chat.gamePlan.askAgainMessage'], []]]);
    // The plan came again: it can be approved, and only it.
    update({ messages: [...asked, said('again', 'send it again'), turn('plan-2', PLAN)] });
    expect(screen.getByTestId('game-plan-approve')).toBeEnabled();
  });

  it('asks in the language of the conversation, not of the window', async () => {
    const onSend = vi.fn();
    show({ projectMetadata: planning, messages: asked, onSend }, 'zh-CN');
    fireEvent.click(screen.getByRole('button', { name: '让 AI 重发最新计划' }));
    await settle();
    expect(onSend.mock.calls).toEqual([[en['chat.gamePlan.askAgainMessage'], []]]);
  });

  it('waits for the answer to a form that came after the plan', () => {
    const form = ['<question-form id="look" title="Look">', JSON.stringify({ questions: [{ id: 'q', label: 'Which look?', type: 'text' }] }), '</question-form>'].join('\n');
    const { update } = show({ projectMetadata: planning, messages: [...asked.slice(0, 2), said('ask', 'another look please'), turn('form', form)] });
    expect(open('game-plan-bar')).toBe(false);
    update({ messages: asked });
    expect(open('game-plan-bar')).toBe(true);
  });

  it('has nothing to ask for in a chat without a plan', () => {
    show({ projectMetadata: planning, messages: asked.slice(2) });
    expect(open('game-plan-bar')).toBe(false);
  });

  it.each([
    ['/compact', [said('c', '/compact'), turn('summary', 'A rain game in two stages.', { compaction: true })]],
    ['a message passed into its turn', [said('remark', 'and thunder', { steeredRunId: 'run-plan' })]],
  ])('keeps the approve button after %s', async (_name, after) => {
    show({ projectMetadata: planning, messages: [...asked.slice(0, 2), ...after] });
    expect(open('game-plan-bar')).toBe(true);
    fireEvent.click(screen.getByTestId('game-plan-approve'));
    await waitFor(() => expect(posts.find((post) => post.url.endsWith('/game-plan/approve'))?.body).toEqual({ proposal: { messageId: 'plan', content: PLAN } }));
  });

  it('offers no other next step under it', () => {
    const steps = [{ kind: 'next_steps', suggestions: ['List every enemy'] }] as unknown as ChatMessage['events'];
    const withSteps = turn('plan', PLAN, { events: [{ kind: 'text', text: PLAN }, ...steps!] });
    const { update } = show({ projectMetadata: planning, messages: [said('go', 'a rain game'), withSteps] });
    expect(screen.queryByTestId('next-step-suggestions')).toBeNull();
    update({ messages: [...asked.slice(0, 3), turn('answer', 'The storm.', { events: [{ kind: 'text', text: 'The storm.' }, ...steps!] })] });
    expect(screen.queryByTestId('next-step-suggestions')).toBeNull();
    update({ projectMetadata: approved });
    expect(screen.getByTestId('next-step-suggestions')).toHaveTextContent('List every enemy');
  });

  it('starts stage 1 in a chat of its own once the plan is approved', async () => {
    approveAnswer();
    const onSend = vi.fn(), onStartNextStageConversation = vi.fn(async () => true);
    show({ projectMetadata: planning, messages: asked.slice(0, 2), onSend, onStartNextStageConversation });
    fireEvent.click(screen.getByTestId('game-plan-approve'));
    await waitFor(() => expect(onStartNextStageConversation).toHaveBeenCalledTimes(1));
    await settle();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('puts the start in the message box when no new conversation opens and it cannot go out here yet', async () => {
    approveAnswer();
    const onSend = vi.fn(async () => 'restore-draft' as const);
    show({ projectMetadata: planning, messages: asked.slice(0, 2), onSend, onStartNextStageConversation: vi.fn(async () => false) });
    await flushMounts();
    fireEvent.click(screen.getByTestId('game-plan-approve'));
    await waitFor(() => expect(composerText()).toBe(en['chat.gamePlan.startMessage']));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('leaves alone what the user was already typing', async () => {
    approveAnswer();
    const onSend = vi.fn(async () => 'restore-draft' as const);
    show({ projectMetadata: planning, messages: asked.slice(0, 2), onSend, onStartNextStageConversation: vi.fn(async () => false) });
    await flushMounts();
    await typeAndSettle('and add a boat');
    fireEvent.click(screen.getByTestId('game-plan-approve'));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    await settle();
    expect(composerText()).toBe('and add a boat');
  });
});

describe('a message passed into the running turn', () => {
  const remark: ChatMessage = { id: 'remark', role: 'user', content: 'and thunder', createdAt: 3, steeredRunId: 'run-1' };

  it('leaves the form that ends the turn open for its answer', async () => {
    const form = ['<question-form id="rain" title="Rain">', JSON.stringify({ questions: [{ id: 'q', label: 'How much rain?', type: 'text', required: true }] }), '</question-form>'].join('\n');
    show({ messages: [...reply(form), remark], onSubmitQuestionForm: vi.fn() });
    const answer = () => within(screen.getByTestId('assistant-message')).getByRole('textbox', { hidden: true });
    expect(answer()).toBeEnabled();
    cleanup();
    show({ messages: [...reply(form), { ...remark, steeredRunId: undefined }], onSubmitQuestionForm: vi.fn() });
    expect(answer()).toBeDisabled();
  });

  // It stands below the reply that already dealt with it, and above the next one.
  it('says that the turn above took it in', () => {
    show({ messages: [...reply('It rains, with thunder.'), remark] });
    expect(within(screen.getByText('and thunder').closest('[data-testid="user-message"]') as HTMLElement).getByText(en['chat.steeredInto'])).toBeVisible();
    cleanup();
    show({ messages: [...reply('It rains.'), { ...remark, steeredRunId: undefined }] });
    expect(screen.queryByText(en['chat.steeredInto'])).toBeNull();
  });

  it('leaves the art card and the next stage on offer', async () => {
    const art = 'I would draw these:\n<art-request credits="12">\n- Rain\n</art-request>';
    show({ messages: [...reply(art), remark], onSubmitQuestionForm: vi.fn() });
    await waitFor(() => expect(screen.getByTestId('art-request-approve')).toBeEnabled());
    cleanup();
    plan = ready();
    show({ messages: [...reply('It rains.'), remark] });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
  });
});

describe('the next stage from the plan', () => {
  // 长夜, 2026-12-28: six stages in one conversation, because the card's "go on" was answered in place.
  const card = ['Stage 3 of 4: The storm\n\nDone.', '<question-form id="next" title="Next">', JSON.stringify({ questions: [
    { id: 'go', label: 'What next?', type: 'radio', required: true, options: [{ value: 'next-stage', label: 'Go on to stage 4: The ending' }, { value: 'fix', label: 'Change stage 3 first' }] },
    { id: 'more', label: 'Anything else', type: 'text' },
  ] }), '</question-form>'].join('\n');
  const answerCard = async (choice: RegExp, start: boolean) => {
    plan = ready();
    const onSubmitQuestionForm = vi.fn(), onStartNextStageConversation = vi.fn(async (_note?: string) => start);
    show({ messages: reply(card), onSubmitQuestionForm, onStartNextStageConversation });
    await settle();
    const turn = within(screen.getByTestId('assistant-message'));
    fireEvent.click(turn.getByRole('radio', { name: choice }));
    fireEvent.click(turn.getByRole('button', { name: 'Next step' }));
    fireEvent.change(turn.getByRole('textbox'), { target: { value: 'more wind' } });
    fireEvent.click(turn.getByRole('button', { name: en['qf.submitDefault'] }));
    await settle();
    return { sent: onSubmitQuestionForm.mock.calls, started: onStartNextStageConversation.mock.calls };
  };

  it('opens a conversation of its own when the card is answered with "go on"', async () => {
    const { sent, started } = await answerCard(/Go on/, true);
    expect(started).toEqual([['Anything else more wind']]);
    expect(sent).toEqual([]);
  });

  it('keeps the answer here when that conversation cannot be opened, or something has to change first', async () => {
    const refused = await answerCard(/Go on/, false);
    expect(refused.started).toHaveLength(1);
    expect(refused.sent.map(([text]) => text)).toEqual([expect.stringContaining('Go on to stage 4')]);
    cleanup();
    const changing = await answerCard(/Change stage 3/, true);
    expect(changing.started).toEqual([]);
    expect(changing.sent.map(([text]) => text)).toEqual([expect.stringContaining('Change stage 3 first')]);
  });

  it('keeps the answer here in a chat that has built nothing yet, as the line above the message box does', async () => {
    plan = ready();
    const onSubmitQuestionForm = vi.fn(), onStartNextStageConversation = vi.fn(async () => true);
    show({ messages: reply(card.replace('Stage 3 of 4: The storm', 'We talked about the ending.')), onSubmitQuestionForm, onStartNextStageConversation });
    await settle();
    const turn = within(screen.getByTestId('assistant-message'));
    fireEvent.click(turn.getByRole('radio', { name: /Go on/ }));
    fireEvent.click(turn.getByRole('button', { name: 'Next step' }));
    fireEvent.click(turn.getByRole('button', { name: en['qf.submitDefault'] }));
    await settle();
    expect(onStartNextStageConversation).not.toHaveBeenCalled();
    expect(onSubmitQuestionForm).toHaveBeenCalledTimes(1);
  });

  // First-time user, 2026-12-30: the card, a hint, this line with two buttons and "a question is waiting" all asked for the next stage at once.
  it('has one place to go on: the card that offers it, with what the stage lacks beside it', async () => {
    const view = ready(), lacking = { target: 'storm', name: 'The storm', image: null, check: 'compared' as const, faults: 0, lacks: 'the lightning' };
    plan = { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, screens: [lacking] } : stage)) };
    const { update, onRequestOpenFile } = show({ messages: reply(card) });
    const note = await screen.findByTestId('stage-card-note');
    expect(note).toHaveTextContent('the lightning');
    // Another stage takes as long as the first: said where the user decides, not found out while waiting.
    expect(note).toHaveTextContent(en['chat.nextStage.takes']);
    expect(screen.getByTestId('assistant-message')).toContainElement(note);
    expect(open('next-stage-line')).toBe(false);
    fireEvent.click(within(note).getByRole('button', { name: en['chat.nextStage.seeLacks'] }));
    expect(onRequestOpenFile).toHaveBeenCalledTimes(1);

    // Another question is not that, and an answered card asks nothing any more.
    update({ messages: reply(card.replace('Go on to stage 4: The ending', 'Yes').replace('next-stage', 'yes')) });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    expect(screen.queryByTestId('stage-card-note')).toBeNull();
    update({ messages: [...reply(card), { id: 'ask2', role: 'user', content: 'make the rain blue', createdAt: 4 }, ...reply('The rain is blue.').slice(1).map((message) => ({ ...message, id: 'turn2' }))] });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    expect(screen.queryByTestId('stage-card-note')).toBeNull();
  });

  it.each([
    ['playtest', 'cardReplay'], ['comparison', 'cardCompare'], ['built-note', 'cardRecord'],
  ] as const)('says at the card what the AI does first while the %s is missing', async (missing, key) => {
    const view = planView();
    plan = { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, missing: [missing] } : stage)) };
    show({ messages: reply(card) });
    expect(await screen.findByTestId('stage-card-note')).toHaveTextContent(en[`chat.nextStage.${key}`]);
    expect(open('next-stage-line')).toBe(false);
  });

  it('holds the card while a change to the plan waits above the message box', async () => {
    plan = { ...ready(), changes: [planChange('c1', { kind: 'add', stageId: 's5', title: 'The whale', state: 'waiting', before: null, after: { title: 'The whale', text: 'A whale.' } })] };
    show({ messages: reply(card), onSubmitQuestionForm: vi.fn() });
    expect(await screen.findByTestId('stage-card-note')).toHaveTextContent(en['chat.nextStage.cardHeld']);
    const turn = within(screen.getByTestId('assistant-message'));
    fireEvent.click(turn.getByRole('radio', { name: /Go on/ }));
    expect(turn.getByRole('button', { name: 'Next step' })).toBeDisabled();
    fireEvent.click(screen.getByTestId('game-plan-change-yes'));
    await waitFor(() => expect(turn.getByRole('button', { name: 'Next step' })).toBeEnabled());
  });

  // The card is on screen some seconds before the turn that wrote it has ended.
  const answerEarly = async () => {
    const onSubmitQuestionForm = vi.fn(), onStartNextStageConversation = vi.fn(async (_note?: string) => true);
    const { update } = show({ messages: reply(card, 'running'), streaming: true, onSubmitQuestionForm, onStartNextStageConversation });
    const turn = within(screen.getByTestId('assistant-message'));
    fireEvent.click(turn.getByRole('radio', { name: /Go on/ }));
    fireEvent.click(turn.getByRole('button', { name: 'Next step' }));
    fireEvent.click(turn.getByRole('button', { name: en['qf.submitDefault'] }));
    await settle();
    expect(onSubmitQuestionForm).not.toHaveBeenCalled();
    expect(onStartNextStageConversation).not.toHaveBeenCalled();
    return { sent: onSubmitQuestionForm.mock.calls, started: onStartNextStageConversation.mock.calls, update };
  };
  const ended = { messages: reply(card), streaming: false };

  it('waits for the turn to end when the card is answered before that', async () => {
    const { sent, started, update } = await answerEarly();
    plan = ready();
    update(ended);
    await waitFor(() => expect(started).toEqual([['']]));
    expect(sent).toEqual([]);
  });

  it('sends an early answer here after all when the turn did not finish the stage', async () => {
    const { sent, started, update } = await answerEarly();
    update(ended);
    await waitFor(() => expect(sent.map(([text]) => text)).toEqual([expect.stringContaining('Go on to stage 4')]));
    expect(started).toEqual([]);
  });

  it('leaves the card open when the user goes to another conversation before the turn has ended', async () => {
    const { sent, started, update } = await answerEarly();
    plan = ready();
    update({ ...ended, activeConversationId: 'c2', messages: reply('It rains.') });
    await settle();
    expect([sent, started]).toEqual([[], []]);
  });

  it('has the AI finish what a stage still lacks', async () => {
    const view = planView();
    plan = { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, missing: ['playtest'] as const } : stage)) } as GamePlanView;
    const onSend = vi.fn();
    show({ onSend });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Let the AI finish this' }));
    await settle();
    expect(onSend.mock.calls).toEqual([[en['chat.nextStage.askReplay'], []]]);
  });

  describe('of a stage that was just built and has pictures', () => {
    const due = (): GamePlanView => ({ ...ready(), stages: ready().stages.map((stage) => (stage.id === 's3' ? { ...stage, look: 'due' as const } : stage)) });
    const done = reply('Stage 3 of 4: The shop\n\nDone.\nStage complete.');
    const building = reply('Stage 3 of 4: The shop', 'running');

    it('sends a fresh agent to look at it when the turn that built it ends here', async () => {
      plan = due();
      const onStartNextStageConversation = vi.fn(async () => true);
      const { update } = show({ messages: building, streaming: true, onStartNextStageConversation });
      await settle();
      expect(onStartNextStageConversation).not.toHaveBeenCalled();
      update({ messages: done, streaming: false });
      await waitFor(() => expect(onStartNextStageConversation).toHaveBeenCalledWith(undefined, true));
      update({ messages: done, streaming: false });
      await settle();
      expect(onStartNextStageConversation).toHaveBeenCalledTimes(1);
    });

    it.each<[string, Partial<ComponentProps<typeof ChatPane>>, ChatMessage[]]>([
      ['the user has more to say already', { queuedItems: [{ id: 'q', prompt: 'And a moon', attachments: [] }] } as never, done],
      ['the turn did not finish the stage', {}, reply('Stage 3 of 4: The shop\n\nStill at it.')],
    ])('does not when %s', async (_name, props, messages) => {
      plan = due();
      const onStartNextStageConversation = vi.fn(async () => true);
      const { update } = show({ messages: building, streaming: true, onStartNextStageConversation, ...props });
      await settle();
      update({ messages, streaming: false });
      await settle();
      await settle();
      expect(onStartNextStageConversation).not.toHaveBeenCalled();
    });

    // A maker's English game in a Chinese window, 2026-12-31. "Continuing in this new conversation: The plan is approved…"
    // stood there as if they had typed it.
    it('shows a stage begun as the button they pressed, with their own words, and not to be edited', async () => {
      const sent = `${renderNextStageKickoff({ stage: 2, total: 4, locale: 'en' })}\n\nMake the rain warmer.`;
      show({ messages: [{ id: 'ask', role: 'user', content: sent, createdAt: 1 }, building[1]!], streaming: true, onEditUserMessage: vi.fn() }, 'zh-CN');
      const message = await screen.findByTestId('app-ask-message');
      expect(within(message).getByText('开始做阶段 2 / 共 4')).toBeVisible();
      expect(within(message).getByText('Make the rain warmer.')).toBeVisible();
      expect(within(message).getByText(/Continuing in this new conversation/).closest('details')).not.toHaveAttribute('open');
      expect(screen.queryByTestId('user-message-edit')).toBeNull();
    });

    it('opens with the good news, and keeps the words for the AI folded', async () => {
      const [, answer] = building;
      show({ messages: [{ id: 'ask', role: 'user', content: renderFreshLookKickoff({ stage: 3, total: 4, locale: 'en' }), createdAt: 1 }, answer!], streaming: true });
      const message = await screen.findByTestId('fresh-look-message');
      expect(message).toHaveTextContent('Stage 3 is ready to play!');
      expect(message).toHaveTextContent(en['chat.freshLook.goesOn']);
      expect(message).toHaveTextContent('Stage 4 comes after that.');
      expect(within(message).getByText(/Now look at it with fresh eyes/).closest('details')).not.toHaveAttribute('open');
    });

    // Two people stopped it to go on. The question about stage 2 stood in the chat before, and here only "Continue remaining tasks".
    it('leads on to the next stage when the user stops it, in a new conversation', async () => {
      plan = ready();
      const ask = { id: 'ask', role: 'user' as const, content: renderFreshLookKickoff({ stage: 3, total: 4, locale: 'en' }), createdAt: 1 };
      const onStartNextStageConversation = vi.fn(async () => true);
      const { update } = show({ messages: [ask, building[1]!], streaming: true, onStartNextStageConversation });
      await settle();
      expect(open('next-stage-line')).toBe(false);
      update({ messages: [ask, { ...building[1]!, content: '', runStatus: 'canceled' }], streaming: false });
      await waitFor(() => expect(open('next-stage-line')).toBe(true));
      expect(screen.getByTestId('next-stage-start')).toHaveTextContent('Continue stage 4 of 4 in a new conversation');
      fireEvent.click(screen.getByTestId('next-stage-start'));
      await settle();
      expect(onStartNextStageConversation).toHaveBeenCalledWith();
    });

    it('names no next stage under the last one', async () => {
      show({ messages: [{ id: 'ask', role: 'user', content: renderFreshLookKickoff({ stage: 4, total: 4, locale: 'en' }), createdAt: 1 }, building[1]!], streaming: true });
      expect(await screen.findByTestId('fresh-look-message')).not.toHaveTextContent('comes after that');
    });

    // 2026-12-31: the window went from a finished stage straight into the fresh look. How to play, and the question the
    // stage ended with, stood in the conversation the user had just been taken from. They found it only by going back.
    it('leads back to what the stage ended with', async () => {
      const at = (id: string, title: string, createdAt: number) => ({ id, projectId: 'p1', title, createdAt, updatedAt: createdAt });
      const next = { stage: 3, total: 4, locale: 'en' as const }, onSelectConversation = vi.fn();
      const [, answer] = building;
      show({
        messages: [{ id: 'ask', role: 'user', content: renderFreshLookKickoff(next), createdAt: 1 }, answer!], streaming: true, onSelectConversation, activeConversationId: 'look',
        conversations: [at('look', freshLookConversationTitle(next), 30), at('idea', 'An idea', 20), at('stage', nextStageConversationTitle(next), 10), at('plan', 'Plan', 5)],
      } as never);
      fireEvent.click(await screen.findByRole('button', { name: en['chat.freshLook.howToPlay'] }));
      expect(onSelectConversation).toHaveBeenCalledWith('stage');

      // It used to open at the question, with how to play somewhere above it. A later visit opens at the question again.
      const reached: string[] = [];
      vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function reach(this: Element) {
        if (this.matches('[data-form-id]')) reached.push('question');
        if (this.matches('[data-assistant-message-id]')) reached.push('answer');
      });
      for (const expected of ['answer', 'question']) {
        cleanup();
        reached.length = 0;
        show({ messages: reply(`Tap a dragon to lead it home.\n${card}`), activeConversationId: 'stage' });
        await waitFor(() => expect(reached.length).toBeGreaterThan(0));
        await settle();
        expect(new Set(reached)).toEqual(new Set([expected]));
      }
    });

    describe('the round the user can have the AI play', () => {
      const look = (stage = 3, locale: 'en' | 'zh-CN' = 'en'): ChatMessage => ({ id: 'ask', role: 'user', content: renderFreshLookKickoff({ stage, total: 4, locale }), createdAt: 1 });
      const looking = [look(), building[1]!], looked = [look(), done[1]!];
      const play = (locale: typeof en = en) => screen.queryByRole('button', { name: locale['chat.freshLook.play'] });

      it.each([['while the look still works', looking, true], ['once the look is done', looked, false]])('waits for a click, %s, and says before it that the game may play differently', async (_name, messages, streaming) => {
        plan = ready();
        const onSend = vi.fn();
        show({ messages, streaming, onSend });
        await waitFor(() => expect(play()).toBeVisible());
        expect(screen.getByTestId('fresh-look-message')).toHaveTextContent(en['chat.freshLook.playHint']);
        await settle();
        expect(onSend).not.toHaveBeenCalled();
        fireEvent.click(play()!);
        await settle();
        expect(onSend.mock.calls).toEqual([[en['chat.freshLook.playMessage'].replace('{stage}', '3'), []]]);
      });

      it('asks in the language of the look, also while the AI works', async () => {
        plan = ready();
        const onSend = vi.fn();
        show({ messages: [look(3, 'zh-CN'), building[1]!], streaming: true, onSend });
        await waitFor(() => expect(play()).toBeVisible());
        fireEvent.click(play()!);
        await settle();
        expect(onSend.mock.calls).toEqual([[zhCN['chat.freshLook.playMessage'].replace('{stage}', '3'), []]]);
      });

      const asked = en['chat.freshLook.playMessage'].replace('{stage}', '3');
      it('is asked for once, and stands in the queue as the button that was pressed', async () => {
        plan = ready();
        const { update } = show({ messages: looking, streaming: true, queuedItems: [{ id: 'q', prompt: asked, attachments: [] }] } as never);
        await settle();
        expect(play()).toBeNull();
        expect(screen.getByTestId('chat-queued-send-row')).toHaveTextContent(en['chat.freshLook.play']);
        expect(screen.getByTestId('chat-queued-send-row')).not.toHaveTextContent('from its start to its end');
        // Taken out of the queue again, it can be asked for again.
        update({ queuedItems: [] } as never);
        await waitFor(() => expect(play()).toBeVisible());
        update({ messages: [...looked, { id: 'play', role: 'user', content: asked, createdAt: 4 }, { ...building[1]!, id: 'round', createdAt: 5, startedAt: 5, runId: 'run-2' }], queuedItems: [] } as never);
        await settle();
        expect(play()).toBeNull();
        expect(screen.getByTestId('app-ask-message')).toHaveTextContent(en['chat.freshLook.play']);
      });

      it.each<[string, Partial<ComponentProps<typeof ChatPane>>, () => void]>([
        ['the game is at another stage by now', { messages: [look(2), done[1]!] }, () => {}],
        ['another conversation works on the game', { messages: looked }, () => { runs = [{ id: 'run-9', projectId: `rain-${project + 1}`, status: 'running', createdAt: 9, updatedAt: 9 }]; }],
        ['somebody only looks on', { messages: looked, viewerOnly: true }, () => {}],
      ])('is not offered when %s', async (_name, props, given) => {
        plan = ready();
        given();
        show({ ...props });
        await screen.findByTestId('fresh-look-message');
        await settle();
        await settle();
        expect(play()).toBeNull();
      });
    });

    // Going on there would have put a second agent to work on the same files.
    it.each([
      ['how to go on', card, /Go on/],
      ['what to change in a game that is whole', card.replace('Go on to stage 4: The ending', 'Go over the rain').replace('next-stage', 'rain'), /Go over the rain/],
    ])('holds the question of the stage, %s, while another conversation works on the game', async (_name, asked, choice) => {
      plan = ready();
      runs = [{ id: 'run-look', projectId: `rain-${project + 1}`, status: 'running', createdAt: 30, updatedAt: 30 }];
      const next = { stage: 3, total: 4, locale: 'en' as const }, onSelectConversation = vi.fn(), onSubmitQuestionForm = vi.fn();
      show({
        messages: reply(asked), onSubmitQuestionForm, onSelectConversation, activeConversationId: 'stage',
        conversations: [{ id: 'look', projectId: 'p1', title: freshLookConversationTitle(next), createdAt: 30, updatedAt: 30 }],
      } as never);
      await waitFor(() => expect(screen.getByTestId('stage-card-note')).toHaveTextContent(en['chat.nextStage.cardBusy']));
      const turn = within(screen.getByTestId('assistant-message'));
      fireEvent.click(turn.getByRole('radio', { name: choice }));
      expect(turn.getByRole('button', { name: 'Next step' })).toBeDisabled();
      fireEvent.click(turn.getByRole('button', { name: en['chat.nextStage.watch'] }));
      expect(onSelectConversation).toHaveBeenCalledWith('look');
    });

    // Opening a game must not start half an hour of work. What its screens lack is offered, and goes to the fresh agent.
    it('only offers it in a game that is opened later', async () => {
      const view = due();
      plan = { ...view, stages: view.stages.map((stage) => (stage.id === 's3' ? { ...stage, screens: [{ name: 'Shop', target: 'concept/shop.png', check: 'none' as const, faults: 0, lacks: 'the cat' }] } : stage)) };
      const onStartNextStageConversation = vi.fn(async () => true), onSend = vi.fn();
      show({ messages: done, onStartNextStageConversation, onSend });
      await waitFor(() => expect(open('next-stage-line')).toBe(true));
      await settle();
      expect(onStartNextStageConversation).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: en['chat.nextStage.makeLacks'] }));
      await settle();
      expect(onStartNextStageConversation).toHaveBeenCalledWith(undefined, true);
      expect(onSend).not.toHaveBeenCalled();
    });
  });

  it('is offered under any finished reply while a stage is ready, in this chat when it has built none', async () => {
    plan = ready();
    const onSend = vi.fn();
    show({ onSend });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    expect(screen.getByTestId('next-stage-start')).toHaveTextContent('Build stage 4 of 4');
    expect(screen.getByTestId('next-stage-start')).toBeEnabled();
    fireEvent.click(screen.getByTestId('next-stage-start'));
    await settle();
    expect(onSend.mock.calls).toEqual([['Build stage 4 of 4 of the approved plan now.', []]]);
  });

  it('goes to a new conversation from the chat that built a stage', async () => {
    plan = ready();
    show({ messages: reply('Stage 3 of 4: The shop\n\nDone.\nStage complete.') });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    expect(screen.getByTestId('next-stage-start')).toHaveTextContent('Continue stage 4 of 4 in a new conversation');
  });

  // The daemon starts no stage while any chat of the game has a turn, so the button would only fail.
  it('waits for a turn in another conversation of the game', async () => {
    plan = ready();
    const { projectId } = show();
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    runs = [{ id: 'other', projectId, status: 'running', createdAt: 1, updatedAt: 1 }];
    act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
    await waitFor(() => expect(open('next-stage-line')).toBe(false));
    expect(screen.getByTestId('next-stage-start')).toBeDisabled();
    runs = [];
    act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
    await waitFor(() => expect(screen.getByTestId('next-stage-start')).toBeEnabled());
  });

  it('waits after a turn for the plan as that turn left it', async () => {
    plan = ready();
    const { update } = show();
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    update({ streaming: true, messages: reply('', 'running') });
    await settle();
    let answer!: () => void;
    hold = new Promise((resolve) => { answer = resolve; });
    // The turn asked for one more stage. The plan from before it still says "ready, go on".
    plan = { ...ready(), changes: [planChange('c1', { kind: 'add', stageId: 's5', title: 'The whale', state: 'waiting', before: null })] };
    update({ streaming: false, messages: reply('One more stage?') });
    await settle();
    expect(open('next-stage-line')).toBe(false);
    expect(open('game-plan-change-line')).toBe(false);
    await act(async () => { answer(); });
    await waitFor(() => expect(open('game-plan-change-line')).toBe(true));
    expect(open('next-stage-line')).toBe(false);
  });

  it('falls back to the reply for a plan without numbered stages', async () => {
    plan = null;
    show({ messages: reply('Stage 1 of 3: Rain\n\nIt rains.\nStage complete.') });
    await waitFor(() => expect(open('next-stage-line')).toBe(true));
    expect(screen.getByTestId('next-stage-start')).toHaveTextContent('Continue stage 2 of 3 in a new conversation');
  });
});

describe('a turn that changed the plan', () => {
  it('says so under the reply and opens the plan', async () => {
    plan = planView({ changes: [planChange('c1', { runId: 'run-1' })] });
    const { projectId, onRequestOpenFile } = show();
    fireEvent.click(await screen.findByRole('button', { name: 'Changed the plan: stage 3' }));
    expect(onRequestOpenFile).toHaveBeenCalledWith('view:plan');
    plan = planView({ changes: [planChange('c1', { runId: 'run-1', state: 'undone' })] });
    act(() => { refreshGamePlan(projectId); });
    await waitFor(() => expect(screen.queryByTestId('turn-plan-changes')).toBeNull());
  });
});
