// @vitest-environment jsdom

// The one thing the plan asks above the message box: what it says, what the buttons do,
// and that one answer never becomes the answer to the next question.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GamePlanView } from '@openpixo/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePlanChangeLine } from '../../../src/components/chat/GamePlanChangeLine';
import { I18nProvider } from '../../../src/i18n';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';
import type { PlanQuestion } from '../../../src/runtime/chat/plan-question';
import { planQuestion } from '../../../src/runtime/chat/plan-question';
import { GamePlanRequestError } from '../../../src/state/game-plan';
import { planChange, planStage, planView, waitingPlanView } from '../../helpers/game-plan';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

type Decide = Parameters<typeof GamePlanChangeLine>[0]['plan']['decide'];

/** The question left once `answered` are decided. */
function asks(...answered: string[]): PlanQuestion | null {
  const view = waitingPlanView();
  return planQuestion({ ...view, changes: view.changes.map((change) => (answered.includes(change.id) ? { ...change, state: 'applied' as const } : change)) }, false);
}

function show(question: PlanQuestion | null, { locale = 'en', decide = vi.fn<Decide>(async () => planView()), seen = true, onGoOn }: { locale?: 'en' | 'zh-CN'; decide?: Decide; seen?: boolean; onGoOn?: () => Promise<void> } = {}) {
  const onSeePlan = vi.fn();
  const line = (next: PlanQuestion | null, view: GamePlanView = planView(), quiet = false) => (
    <I18nProvider initial={locale}><GamePlanChangeLine question={next} plan={{ decide, view }} quiet={quiet} onSeePlan={seen ? onSeePlan : undefined} onGoOn={onGoOn} /></I18nProvider>
  );
  const shown = render(line(question));
  return { decide, onSeePlan, ask: (next: PlanQuestion | null, view?: GamePlanView, quiet?: boolean) => shown.rerender(line(next, view, quiet)) };
}
const line = () => screen.getByTestId('game-plan-change-line');
const group = () => within(line()).getByRole('group', { hidden: true });
const yes = () => screen.getByTestId('game-plan-change-yes');
const no = () => screen.getByTestId('game-plan-change-no');

describe('what it asks', () => {
  it.each([
    ['en', [], 'Add stage “The whale”? 1 of 3', 'You said: “can we have a whale”', 'Add it', 'Do not add it'],
    ['en', ['c1'], 'Drop stage “The ending”? 1 of 2', 'You said: “no ending please”', 'Drop it', 'Keep it'],
    ['en', ['c1', 'c2'], 'Stage “The storm” needs 8 pictures instead of 3', 'You said: “make the storm scarier”', 'Yes, more pictures', 'Leave it as it was'],
    ['zh-CN', [], '要加上阶段“The whale”吗？ 1/3', '你说：“can we have a whale”', '加上', '不加'],
    ['zh-CN', ['c1'], '要去掉阶段“The ending”吗？ 1/2', '你说：“no ending please”', '去掉', '留着'],
    ['zh-CN', ['c1', 'c2'], '阶段“The storm”要画 8 张图，原来是 3 张', '你说：“make the storm scarier”', '可以，多画几张', '不改'],
  ] as const)('one change in %s after %j', (locale, answered, question, words, sayYes, sayNo) => {
    show(asks(...answered), { locale });
    expect(line()).toHaveAttribute('aria-hidden', 'false');
    expect(group()).toHaveAccessibleName(question);
    expect(line()).toHaveTextContent(words);
    expect(yes()).toHaveTextContent(sayYes);
    expect(no()).toHaveTextContent(sayNo);
  });

  it('names only the new number of pictures when the plan had none', () => {
    const change = waitingPlanView().changes[0]!;
    show({ kind: 'change', change: { ...change, pictures: { before: null, after: 8 } }, waiting: 1 });
    expect(group()).toHaveAccessibleName('Stage “The storm” needs 8 pictures. The plan named no number before');
  });

  // "about 10" cannot be compared with 3, so the user reads what the plan says.
  it.each([
    ['en', 3, 'Stage “The storm” needs pictures: “about 10” instead of 3'],
    ['en', null, 'Stage “The storm” needs pictures: “about 10”'],
    ['zh-CN', 3, '阶段“The storm”要画图：“about 10”，原来是 3 张'],
    ['zh-CN', null, '阶段“The storm”要画图：“about 10”'],
  ] as const)('quotes an amount that is not a plain number, in %s after %s', (locale, before, question) => {
    const change = waitingPlanView().changes[0]!;
    show({ kind: 'change', change: { ...change, pictures: { before, after: null, said: 'about 10' } }, waiting: 1 }, { locale });
    expect(group()).toHaveAccessibleName(question);
  });

  it('names a renamed stage as the user knows it', () => {
    const view = waitingPlanView();
    const change = { ...view.changes[0]!, title: 'The hurricane', after: { title: 'The hurricane', text: 'Harder.' } };
    show({ kind: 'change', change, waiting: 1 });
    expect(group()).toHaveAccessibleName('Stage “The storm” needs 8 pictures instead of 3');
  });

  it.each([
    [{ readable: true }, '计划文件被直接改过'],
    [{ readable: false }, '计划文件读不出来了'],
    [{ readable: false, byAgent: true }, '你下次发消息时，AI 会把计划文件修好'],
  ])('sends the user to the plan for its file, with nothing to decide here: %j', (file, words) => {
    const { onSeePlan } = show({ kind: 'file', ...file }, { locale: 'zh-CN' });
    expect(group()).toHaveAccessibleName(words);
    expect(within(line()).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '看计划' }));
    expect(onSeePlan).toHaveBeenCalledOnce();
  });

  it('opens the plan beside a change too, where there is a plan to open', () => {
    const { onSeePlan } = show(asks());
    fireEvent.click(screen.getByRole('button', { name: 'See plan' }));
    expect(onSeePlan).toHaveBeenCalledOnce();
    cleanup();
    show(asks(), { seen: false });
    expect(screen.queryByRole('button', { name: 'See plan' })).toBeNull();
  });

  it('is out of reach while there is nothing to ask', () => {
    const { ask } = show(null);
    expect(line()).toHaveAttribute('aria-hidden', 'true');
    expect(line()).toHaveAttribute('inert');
    ask(asks());
    expect(line()).not.toHaveAttribute('inert');
    // It closes with its words still in it, so the exit is not an empty strip.
    ask(null);
    expect(line()).toHaveAttribute('inert');
    expect(line()).toHaveTextContent('Add stage “The whale”?');
  });
});

describe('the answer', () => {
  it('is the user’s yes or no to that change, said aloud afterwards', async () => {
    const plan = show(asks());
    fireEvent.click(yes());
    expect(plan.decide).toHaveBeenCalledWith('c1', 'approve');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('“The whale” is in the plan now.'));
    plan.ask(asks('c1'));
    fireEvent.click(no());
    expect(plan.decide).toHaveBeenLastCalledWith('c2', 'take-back');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(en['gamePlan.said.takenBack']));
  });

  it('never carries over to the next question', async () => {
    let answer!: (view: GamePlanView) => void;
    const plan = show(asks(), { decide: vi.fn<Decide>(() => new Promise((resolve) => { answer = resolve; })) });
    const first = yes();
    first.focus();
    fireEvent.click(first);
    expect(yes()).toBeDisabled();
    expect(no()).toBeDisabled();
    fireEvent.click(yes());
    expect(plan.decide).toHaveBeenCalledTimes(1);
    plan.ask(asks('c1'));
    await act(async () => { answer(planView()); });
    // A second Enter lands on the new question, not on its yes.
    expect(first.isConnected).toBe(false);
    expect(document.activeElement).toHaveTextContent('Drop stage “The ending”?');
    expect(yes()).toBeEnabled();
  });

  it('says why it did not work, until the moment has passed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { ask } = show(asks(), { decide: vi.fn<Decide>(async () => { throw new GamePlanRequestError('busy', 409, 'RUN_ACTIVE'); }) });
    fireEvent.click(yes());
    expect(await screen.findByRole('alert')).toHaveTextContent(en['gamePlan.failed.running']);
    expect(yes()).toBeEnabled();
    ask(null);
    ask(asks());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(line()).toHaveTextContent('You said: “can we have a whale”');
  });
});

describe('after a yes', () => {
  /** The plan as the daemon answers a yes to the change of `stageId`, the last one that waited. */
  const answered = (over: Partial<GamePlanView['changes'][number]> = {}, view: Partial<GamePlanView> = {}): GamePlanView =>
    planView({ changes: [planChange('c1', { ...over })], ...view });
  const said = (locale: 'en' | 'zh-CN', view: GamePlanView, onGoOn?: () => Promise<void>) => {
    const change = view.changes[0]!;
    const plan = show({ kind: 'change', change: { ...change, state: 'waiting' }, waiting: 1 }, { locale, ...(onGoOn ? { onGoOn } : {}) });
    fireEvent.click(yes());
    plan.ask(null, view);
    expect(line()).toHaveAttribute('aria-hidden', 'false');
    return plan;
  };
  const whale = { kind: 'add', stageId: 's5', title: 'The whale', before: null } as const;
  const ending = { kind: 'drop', stageId: 's4', title: 'The ending', after: null } as const;
  const lastReady = { stages: [planStage('s3', { title: 'The storm', number: 1, state: 'ready' })] };

  it.each([
    ['en', 'the stage being built was changed', answered(), '“The storm” is changed in the plan.Say in the chat what should change, or “go on” and the AI continues.'],
    ['zh-CN', 'the stage being built was changed', answered(), '“The storm”已经在计划里改好。在聊天里说要改什么，或者说“继续”让 AI 接着做。'],
    // The next step is about another stage than the change, so it is named.
    ['en', 'a later stage was added', answered(whale), '“The whale” is in the plan now.Stage 3, “The storm”, is not finished yet. Say in the chat what should change, or “go on” and the AI continues.'],
    ['zh-CN', 'a later stage was added', answered(whale), '“The whale”已经加进计划。阶段 3“The storm”还没做完。在聊天里说要改什么，或者说“继续”让 AI 接着做。'],
    ['en', 'only the stage to try is left', answered(ending, lastReady), '“The ending” is no longer in the plan.Stage 1, “The storm”, is ready for you to try. Play it in “Game”. If you like it, mark it as finished in the plan. If not, say in the chat what should change.'],
    ['en', 'every stage is finished', answered(ending, { currentStageId: null }), '“The ending” is no longer in the plan.Want more? Say in the chat what you would like to add.'],
  ] as const)('says in %s what was done and what comes next: %s', async (locale, _name, view, words) => {
    said(locale, view);
    expect(line().textContent).toBe(words);
    expect(within(line()).queryAllByRole('button')).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('status').textContent).not.toBe(''));
  });

  // 堕天, 2026-12-29: after the yes nothing ran, and the user had to work out that they should type "继续".
  it.each([
    ['en', answered(), '“The storm” is changed in the plan.If something else should change, say so in the chat.', 'Go on with stage 3'],
    ['zh-CN', answered(), '“The storm”已经在计划里改好。还想改什么，就在聊天里说。', '继续做阶段 3'],
    ['zh-CN', answered(whale), '“The whale”已经加进计划。阶段 3“The storm”还没做完。还想改什么，就在聊天里说。', '继续做阶段 3'],
    ['zh-CN', answered({}, { stages: [planStage('s3', { title: 'The storm', number: 1, state: 'todo' })] }), '“The storm”已经在计划里改好。还想改什么，就在聊天里说。', '开始做阶段 1'],
  ] as const)('goes on with one press where the AI is next, in %s', async (locale, view, words, button) => {
    let sent!: () => void;
    const onGoOn = vi.fn(() => new Promise<void>((done) => { sent = done; }));
    said(locale, view, onGoOn);
    expect(line().textContent).toBe(`${words}${button}`);
    // The yes alone starts nothing.
    expect(onGoOn).not.toHaveBeenCalled();
    const press = within(line()).getByRole('button', { name: button });
    // The second click of a double click on the yes, which stood in the same place.
    fireEvent.click(press, { detail: 2 });
    expect(onGoOn).not.toHaveBeenCalled();
    fireEvent.click(press);
    fireEvent.click(press);
    expect(onGoOn).toHaveBeenCalledOnce();
    await act(async () => { sent(); });
  });

  it('has no such button where the user is next', () => {
    said('en', answered(ending, lastReady), vi.fn(async () => {}));
    expect(within(line()).queryAllByRole('button')).toHaveLength(0);
  });

  it('stays while what was agreed for the stage being tried is not in the game, also when the yes was given elsewhere', () => {
    const tried = planView({ stages: planView().stages.map((item) => (item.id === 's3' ? { ...item, state: 'ready' as const } : item)), changes: [planChange('c1', { work: 'build' })] });
    const plan = show(null, { onGoOn: vi.fn(async () => {}) });
    expect(line()).toHaveAttribute('inert');
    plan.ask(null, tried);
    expect(line()).not.toHaveAttribute('inert');
    expect(within(line()).getByRole('button', { name: 'Go on with stage 3' })).toBeEnabled();
    plan.ask(null, tried, true);
    expect(line()).toHaveAttribute('inert');
    plan.ask(null, { ...tried, changes: [planChange('c1', { state: 'built' })] });
    expect(line()).toHaveAttribute('inert');
  });

  it('moves the keyboard to those words, not to a button', async () => {
    const plan = show(asks('c2', 'c3'));
    yes().focus();
    fireEvent.click(yes());
    plan.ask(null, answered(whale));
    await waitFor(() => expect(document.activeElement).toHaveTextContent('“The whale” is in the plan now.'));
  });

  it('is gone for good once a turn or the next stage takes its place', () => {
    const plan = said('en', answered());
    plan.ask(null, answered(), true);
    expect(line()).toHaveAttribute('inert');
    // It leaves with its own words, not with the question from before.
    expect(line()).toHaveTextContent('“The storm” is changed in the plan.');
    plan.ask(null, answered());
    expect(line()).toHaveAttribute('inert');
  });

  it('makes room for the next question and does not come back after it', () => {
    const plan = said('en', answered());
    plan.ask(asks('c1'));
    expect(group()).toHaveAccessibleName('Drop stage “The ending”? 1 of 2');
    plan.ask(null, answered());
    expect(line()).toHaveAttribute('inert');
  });

  it('goes when the user takes the change back in the plan', () => {
    const plan = said('en', answered());
    plan.ask(null, answered({ state: 'taken-back' }));
    expect(line()).toHaveAttribute('inert');
  });

  it('says nothing after a no', async () => {
    const plan = show(asks('c2', 'c3'));
    fireEvent.click(no());
    plan.ask(null, answered({ ...whale, state: 'taken-back' }));
    expect(line()).toHaveAttribute('inert');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Taken back.'));
  });
});
