// @vitest-environment jsdom

// 计划 view: the approved plan as a page. What it says, what the user can decide there,
// and when it lets them.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderFreshLookKickoff, renderNextStageKickoff, type GamePlanView } from '@openpixo/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlanView, type PlanViewProps } from '../../src/components/panel/PlanView';
import type { GamePlanStore } from '../../src/components/game-plan/useGamePlan';
import { I18nProvider } from '../../src/i18n';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';
import { GamePlanRequestError } from '../../src/state/game-plan';
import { planChange, planFile, planStage, planView, waitingPlanView } from '../helpers/game-plan';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function show(view: GamePlanView, props: Partial<PlanViewProps> & { locale?: 'en' | 'zh-CN'; store?: Partial<GamePlanStore> } = {}) {
  const { locale = 'en', store, ...rest } = props;
  const plan = {
    view, settled: true, behind: false, refresh: vi.fn(),
    decide: vi.fn(async () => view), mark: vi.fn(async () => view), resolveFile: vi.fn(async () => view), ...store,
  } satisfies GamePlanStore;
  const page = (next: GamePlanView, more: Partial<PlanViewProps> = {}) => (
    <I18nProvider initial={locale}>
      <PlanView projectId="p1" hidden={false} running={false} {...rest} {...more} plan={{ ...plan, view: next }} />
    </I18nProvider>
  );
  const shown = render(page(view));
  return { ...plan, update: (next: GamePlanView, more?: Partial<PlanViewProps>) => shown.rerender(page(next, more)) };
}

const stage = (title: string) => {
  const found = screen.getAllByTestId('game-plan-stage').find((item) => within(item).queryByRole('button', { name: new RegExp(`${title}\\b`) }));
  if (!found) throw new Error(`no stage ${title}`);
  return found;
};
const row = (title: string) => within(stage(title)).getAllByRole('button').find((button) => button.hasAttribute('aria-expanded'))!;
const text = (id: string) => screen.getByTestId(id).textContent;

describe('the screens of a stage', () => {
  const screens = [
    { name: 'World map', target: 'concept/map.png', check: 'faults' as const, faults: 3 }, { name: 'Shop', target: 'concept/shop.png', check: 'none' as const, faults: 0 },
    { name: 'Bag', target: 'concept/bag.png', check: 'compared' as const, faults: 0 }, { name: 'Ending', target: 'concept/ending.png', check: 'no-picture' as const, faults: 0 },
  ];
  it.each([
    ['en', ['World map 3 problems in the last comparison', 'Shop Not compared yet', 'Bag Compared, no problem measured', 'Ending Its picture is not in the project']],
    ['zh-CN', ['World map 上次对比有 3 处问题', 'Shop 还没对比', 'Bag 对比过，没量出问题', 'Ending 项目里没有它的图片']],
  ] as const)('says how each stands beside its picture in %s', (locale, lines) => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, screens } : item)) }, { locale });
    expect(within(screen.getByTestId('game-plan-screens')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(lines);
  });

  it('says what each still lacks, and has the AI add it on a click', async () => {
    const onAsk = vi.fn();
    const view = planView();
    const lacking = [{ ...screens[1]!, lacks: '' }, { ...screens[0]!, name: 'Gate', lacks: '灯', gap: 2 }, { ...screens[2]!, lacks: '城墙、木门', gap: 1 }];
    const noted = { ...view, locale: 'zh-CN' as const, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, state: 'ready' as const, screens: lacking, built: '城里能走。\n还缺：Bag = 城墙、木门\n还缺：Shop = 没有' } : item)) };
    const { update } = show(noted, { locale: 'zh-CN', onAsk });
    expect(within(screen.getByTestId('game-plan-screens')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Bag 对比过，没量出问题 还缺：城墙、木门', expect.stringMatching(/^Gate .+ 还缺：灯$/u), 'Shop 还没对比']);
    // Written before the game last changed: nobody knows whether it is still so.
    update({ ...noted, stages: noted.stages.map((item) => (item.id === 's3' ? { ...item, screens: lacking.map((screen) => (screen.name === 'Bag' ? { ...screen, lacksOld: true as const } : screen)) } : item)) });
    expect(within(screen.getByTestId('game-plan-screens')).getAllByRole('listitem')[0]).toHaveTextContent('Bag 对比过，没量出问题 上次改游戏之前还缺：城墙、木门');
    update(noted);
    // It stands beside the picture, so the note does not say it again.
    expect(stage('The storm').textContent?.match(/城墙/gu)).toHaveLength(1);
    expect(stage('The storm')).toHaveTextContent('城里能走。');
    fireEvent.click(screen.getByTestId('game-plan-ask-lacks'));
    await waitFor(() => expect(onAsk.mock.calls).toEqual([[zhCN['chat.nextStage.askLacks'].replace('{stage}', '3')]]));
    update(noted, { running: true });
    expect(screen.getByTestId('game-plan-ask-lacks')).toBeDisabled();
    update({ ...noted, stages: noted.stages.map((item) => (item.id === 's3' ? { ...item, state: 'doing' as const } : item)) });
    expect(screen.queryByTestId('game-plan-ask-lacks')).toBeNull();
  });

  it('names the screens of a stage that was not begun without saying they were not compared', () => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's4' ? { ...item, screens } : item)) });
    fireEvent.click(row('The ending'));
    expect(within(screen.getByTestId('game-plan-screens')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['World map', 'Shop', 'Bag', 'Ending']);
  });

  // 龙骨城, 2026-12-28: fourteen file paths in the text, and the same screens by name further down.
  it('shows their pictures in place of the paths the plan names them by', () => {
    const onOpenItem = vi.fn();
    const view = planView();
    const written = 'Waves rise.\n\nScreen target: World map = concept/map.png\nScreen target: Shop = concept/shop.png\n\nPictures: 3';
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, text: written, screens: screens.slice(0, 2) } : item)) }, { onOpenItem });
    expect(stage('The storm')).toHaveTextContent('Waves rise.');
    expect(stage('The storm')).toHaveTextContent('Pictures: 3');
    expect(stage('The storm')).not.toHaveTextContent('concept/');
    const [map, shop] = [...screen.getByTestId('game-plan-screens').querySelectorAll('img')];
    expect(map!.getAttribute('src')).toContain('concept/map.png');
    fireEvent.error(shop!);
    expect(screen.queryByRole('button', { name: 'View Shop' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View World map' }));
    expect(onOpenItem).toHaveBeenCalledWith('concept/map.png');
  });
});

describe('where the game is', () => {
  it.each([
    ['en', '2 of 4 stages finished', 'Stage 3, “The storm”, is not finished yet.', 'Say in the chat what should change, or “go on” and the AI continues.'],
    ['zh-CN', '共 4 个阶段，完成了 2 个', '阶段 3“The storm”还没做完。', '在聊天里说要改什么，或者说“继续”让 AI 接着做。'],
  ] as const)('says how far it is and what to do next in %s', (locale, progress, now, next) => {
    show(planView(), { locale });
    expect(text('game-plan-progress')).toBe(progress);
    expect(text('game-plan-now')).toBe(now);
    expect(text('game-plan-next')).toBe(next);
  });

  const at = (state: 'todo' | 'doing' | 'ready', over: Partial<GamePlanView> = {}) => {
    const view = planView(over);
    return { ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, state } : item)) };
  };
  it.each([
    ['not started', at('todo'), 'has not been started', 'the AI starts building it'],
    ['ready', at('ready'), 'is ready for you to try', 'Play it in “Game”'],
    ['ready in an engine the AI cannot play', at('ready', { checkedByUser: true }), 'is ready for you to try', 'Try it in your engine'],
  ])('names the next step when the stage is %s', (_name, view, now, next) => {
    show(view);
    expect(text('game-plan-now')).toContain(now);
    expect(text('game-plan-next')).toContain(next);
  });

  it.each([['en', en], ['zh-CN', zhCN]] as const)('has an agreed change built before anything else is tried, in %s', (locale, dict) => {
    show(at('ready', { changes: [planChange('c1', { work: 'build' })] }), { locale });
    expect(text('game-plan-next')).toBe(dict['gamePlan.next.agreed']);
    cleanup();
    // One for another stage does not hold this one up.
    show(at('ready', { changes: [planChange('c1', { stageId: 's1', work: 'build' })] }), { locale });
    expect(text('game-plan-next')).toBe(dict['gamePlan.next.try']);
  });

  it.each([
    ['not started', at('todo'), true],
    ['not finished', at('doing'), false],
    ['ready, with a change still to build', at('ready', { changes: [planChange('c1', { work: 'build' })] }), false],
  ])('sends "go on" to the chat once when the stage is %s, and says whether it starts one', async (_name, view, newStage) => {
    let sent!: () => void;
    const onGoOn = vi.fn((_newStage: boolean) => new Promise<void>((resolve) => { sent = resolve; }));
    const { update } = show(view, { onGoOn });
    const button = screen.getByRole('button', { name: 'Go on' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onGoOn.mock.calls).toEqual([[newStage]]);
    await act(async () => { sent(); });
    update(view, { running: true });
    expect(screen.queryByRole('button', { name: 'Go on' })).toBeNull();
  });

  it.each([
    ['the user has to try the stage first', at('ready'), {}],
    ['a change waits for a yes', waitingPlanView(), {}],
    ['the plan file has to be settled first', planView({ file: planFile({ status: 'changed' }) }), {}],
    ['someone can only view', planView(), { viewerOnly: true }],
  ])('offers no "go on" when %s', (_name, view, props) => {
    show(view, { onGoOn: vi.fn(), ...props });
    expect(screen.queryByRole('button', { name: 'Go on' })).toBeNull();
  });

  it('takes no decision while it still shows the plan from before the last turn', () => {
    show(waitingPlanView(), { store: { behind: true } });
    const decisions = screen.getAllByRole('button').filter((button) => button.hasAttribute('disabled'));
    expect(decisions.length).toBeGreaterThanOrEqual(3);
    cleanup();
    show(waitingPlanView());
    expect(screen.getAllByRole('button').filter((button) => button.hasAttribute('disabled'))).toEqual([]);
  });

  // Going on in the chat finishes a stage by starting the next one. The last has no next.
  it.each([
    [false, 'gamePlan.next.tryLast'],
    [true, 'gamePlan.next.tryLastInEngine'],
  ] as const)('says how to finish the last stage (own engine: %s)', (checkedByUser, key) => {
    const view = planView({ checkedByUser, currentStageId: 's4' });
    show({ ...view, stages: view.stages.map((item) => ({ ...item, state: item.id === 's4' ? 'ready' as const : 'done' as const })) }, { locale: 'zh-CN' });
    expect(text('game-plan-next')).toBe(zhCN[key]);
    expect(within(stage('The ending')).getByRole('button', { name: zhCN['gamePlan.markFinished'] })).toBeEnabled();
  });

  // The daemon counts a turn when it ends: during one, "has not been started" could be wrong.
  it('says during a turn only that a stage is being built, when that is known', () => {
    const plan = show(planView(), { running: true });
    expect(text('game-plan-now')).toBe('Stage 3, “The storm”, is being built.');
    expect(row('The storm')).toHaveAccessibleName('The storm Being built');
    plan.update(planView(), { running: false });
    expect(row('The storm')).toHaveAccessibleName('The storm Not finished yet');
    for (const state of ['todo', 'ready'] as const) {
      plan.update(at(state), { running: true });
      expect(screen.queryByTestId('game-plan-now')).toBeNull();
    }
  });

  // A maker marked the last stage as finished and read "2 of 2 stages finished. Want more?" (2026-12-31).
  it.each([['en', 'Your game is finished!', 'Play it', 'Share'], ['zh-CN', '你的游戏做完了！', '去玩', '分享']] as const)('says that the game is finished, to play and to share: %s', async (locale, finished, playIt, share) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ engine: 'phaser' })));
    const view = planView({ currentStageId: null });
    const done = { ...view, stages: view.stages.map((item) => ({ ...item, state: 'done' as const })) };
    const onPlay = vi.fn();
    const { update } = show(done, { locale, onPlay });
    expect(text('game-plan-progress')).toBe(finished);
    expect(screen.queryByTestId('game-plan-now')).toBeNull();
    expect(text('game-plan-next')).toBe((locale === 'en' ? en : zhCN)['gamePlan.next.more']);
    fireEvent.click(screen.getByRole('button', { name: playIt }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole('button', { name: share }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    // Work on something new, or a change that waits for a yes: it is not finished then.
    update(done, { running: true, onPlay });
    expect(text('game-plan-progress')).not.toBe(finished);
    expect(screen.queryByRole('button', { name: playIt })).toBeNull();
    update({ ...done, changes: [planChange('c1', { state: 'waiting' })] }, { onPlay });
    expect(text('game-plan-progress')).not.toBe(finished);
  });

  it('has no Share for a game that is played in its own engine', async () => {
    const fetched = vi.fn(async () => Response.json({ engine: 'godot' }));
    vi.stubGlobal('fetch', fetched);
    const view = planView({ currentStageId: null });
    show({ ...view, stages: view.stages.map((item) => ({ ...item, state: 'done' as const })) }, { onPlay: vi.fn() });
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Play it' })).toBeVisible();
    expect(screen.queryByTestId('game-share')).toBeNull();
  });

  it('says once that the progress comes from old chats, and how to correct it', () => {
    show(planView({ fromChats: true }));
    expect(text('game-plan-from-chats')).toBe(en['gamePlan.fromChats']);
  });
});

describe('the stages', () => {
  it('opens the current one and leaves the others a line each, for mouse and keyboard', () => {
    show(planView());
    expect(row('The storm')).toHaveAttribute('aria-expanded', 'true');
    for (const title of ['The lamp', 'The boats', 'The ending']) expect(row(title)).toHaveAttribute('aria-expanded', 'false');
    const body = document.getElementById(row('The lamp').getAttribute('aria-controls')!)!;
    expect(body).toHaveAttribute('inert');
    // A real button: Enter and Space press it like a click does.
    expect(row('The lamp').tagName).toBe('BUTTON');
    fireEvent.click(row('The lamp'));
    expect(body).not.toHaveAttribute('inert');
    expect(body.textContent).toContain('How it came out');
    expect(body.textContent).toContain('The lamp turns with the mouse.');
  });

  it('renders the text as Markdown', () => {
    show(planView());
    expect(within(stage('The storm')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Rain', 'Thunder']);
  });

  it('opens a stage without a text to a line that says so', () => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, text: ' ' } : item)) });
    expect(stage('The storm').textContent).toContain('The plan says nothing more about this stage.');
  });

  it('keeps a plan of twelve stages at a line each', () => {
    show(planView({ currentStageId: 's1', stages: Array.from({ length: 12 }, (_, i) => planStage(`s${i + 1}`)) }));
    expect(text('game-plan-progress')).toBe('0 of 12 stages finished');
    const rows = screen.getAllByTestId('game-plan-stage').map((item) => within(item).getAllByRole('button')[0]!);
    expect(rows.map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', ...Array.from({ length: 11 }, () => 'false')]);
  });

  it('never runs what the file contains', () => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, text: '<img src=x onerror="alert(1)"> [go](javascript:alert(1))' } : item)) });
    expect(stage('The storm').querySelector('img, a')).toBeNull();
  });

  it('opens a project file its text links to instead of leaving the app', () => {
    const onOpenItem = vi.fn();
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, text: 'See [the sketch](art/storm.png).' } : item)) }, {
      onOpenItem, files: [{ name: 'art/storm.png', path: 'art/storm.png', type: 'file', size: 1, mtime: 1, kind: 'image', mime: 'image/png' }],
    });
    const allowed = fireEvent.click(screen.getByRole('link', { name: 'the sketch' }));
    expect(allowed).toBe(false);
    expect(onOpenItem).toHaveBeenCalledWith('art/storm.png');
  });

  it.each([
    ['en', 'The AI said this stage is done, but it does not count yet:', [en['gamePlan.missing.builtNote'], en['gamePlan.missing.playtest'], en['gamePlan.missing.comparison']]],
    ['zh-CN', 'AI 说这个阶段做好了，但还不能算完成：', [zhCN['gamePlan.missing.builtNote'], zhCN['gamePlan.missing.playtest'], zhCN['gamePlan.missing.comparison']]],
  ] as const)('says in %s why a stage the AI called done does not count', (locale, lead, reasons) => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, text: 'Waves.', missing: ['built-note', 'playtest', 'comparison'] as const } : item)) as GamePlanView['stages'] }, { locale });
    expect(stage('The storm').textContent).toContain(lead);
    expect(within(stage('The storm')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(reasons);
  });

  it('marks the current stage finished and opens a finished one again', async () => {
    const plan = show(planView());
    fireEvent.click(within(stage('The storm')).getByRole('button', { name: 'Mark as finished' }));
    expect(plan.mark).toHaveBeenCalledWith('s3', true);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('“The storm” is marked as finished.'));
    fireEvent.click(row('The lamp'));
    fireEvent.click(within(stage('The lamp')).getByRole('button', { name: 'Not finished after all' }));
    expect(plan.mark).toHaveBeenLastCalledWith('s1', false);
    // A later stage has nothing to mark yet.
    fireEvent.click(row('The ending'));
    expect(within(stage('The ending')).queryByTestId('game-plan-mark')).toBeNull();
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('“The lamp” is marked as not finished.'));
  });

  it('lets the user finish a stage that was left behind while a later one is built', () => {
    const view = planView();
    const plan = show({ ...view, stages: view.stages.map((item) => (item.id === 's1' ? { ...item, state: 'doing' as const } : item)) });
    // Said in its line, or nobody would open it.
    expect(within(row('The lamp')).getByText('Not finished yet')).toBeVisible();
    fireEvent.click(row('The lamp'));
    fireEvent.click(within(stage('The lamp')).getByRole('button', { name: 'Mark as finished' }));
    expect(plan.mark).toHaveBeenCalledWith('s1', true);
    // A turn is about the current stage: the one left behind is not being built.
    plan.update({ ...view, stages: view.stages.map((item) => (item.id === 's1' ? { ...item, state: 'doing' as const } : item)) }, { running: true });
    expect(row('The lamp')).toHaveAccessibleName('The lamp Not finished yet');
  });

  it.each([
    [['built-note', 'playtest'], false],
    [['playtest', 'comparison'], true],
  ] as const)('offers to finish a stage that lacks %j: %s', (missing, offered) => {
    const view = planView();
    show({ ...view, stages: view.stages.map((item) => (item.id === 's3' ? { ...item, missing: [...missing] } : item)) });
    expect(within(stage('The storm')).queryByTestId('game-plan-mark') !== null).toBe(offered);
    expect(text('game-plan-next')).toBe('Something is still missing. Ask the AI in the chat to finish it.');
  });

  it('says beside it that the user decides in an engine the AI cannot play', () => {
    show(planView({ checkedByUser: true }), { locale: 'zh-CN' });
    expect(stage('The storm').textContent).toContain(zhCN['gamePlan.checkedByUser']);
  });
});

describe('changes that wait for a yes', () => {
  const decision = (title: string) => within(stage(title)).getByTestId('game-plan-decision');

  it('shows each at its stage with what changes and the words it came from', () => {
    show(waitingPlanView());
    expect(text('game-plan-next')).toBe('3 changes below are waiting for your yes.');
    expect(text('game-plan-progress')).toBe('2 of 4 stages finished');
    expect(row('The whale')).toHaveAttribute('aria-expanded', 'true');
    expect(stage('The whale').textContent).toContain('A whale carries lost boats home.');
    expect(decision('The whale').textContent).toContain('Add this stage?You said: “can we have a whale”');
    expect(decision('The ending').textContent).toContain('Drop this stage?You said: “no ending please”');
    const bigger = decision('The storm').textContent;
    expect(bigger).toContain('Change this stage? It would need 8 pictures instead of 3.');
    expect(bigger).toContain('Waves rise, with a lightning show.');
    expect(bigger).toContain('You said: “make the storm scarier”');
  });

  it('quotes a message that asked for several changes once', () => {
    const view = waitingPlanView(), request = view.changes[0]!.request!;
    show({ ...view, changes: view.changes.map((change) => ({ ...change, request: change.id === 'c1' ? change.request : request })) });
    expect(decision('The storm').textContent).toContain('make the storm scarier');
    expect(decision('The ending').textContent).toBe('Drop this stage?Drop itKeep it');
    expect(decision('The whale').textContent).toContain('can we have a whale');
  });

  it('names only the new number of pictures when the plan had none', () => {
    const view = waitingPlanView();
    show({ ...view, changes: view.changes.map((change) => (change.pictures ? { ...change, pictures: { before: null, after: 8 } } : change)) });
    expect(decision('The storm').textContent).toContain('Change this stage? It would need 8 pictures.');
  });

  it.each([
    ['en', 3, 'Change this stage? It would need pictures: “about 10” instead of 3.'],
    ['en', null, 'Change this stage? It would need pictures: “about 10”.'],
    ['zh-CN', 3, '要这样改这个阶段吗？要画图：“about 10”，原来是 3 张。'],
    ['zh-CN', null, '要这样改这个阶段吗？要画图：“about 10”。'],
  ] as const)('quotes an amount that is not a plain number, in %s after %s', (locale, before, question) => {
    const view = waitingPlanView();
    show({ ...view, changes: view.changes.map((change) => (change.pictures ? { ...change, pictures: { before, after: null, said: 'about 10' } } : change)) }, { locale });
    expect(decision('The storm')).toHaveAccessibleName(question);
  });

  it('has one filled button on the page', () => {
    show(waitingPlanView());
    expect(screen.getAllByTestId('game-plan-yes').map((button) => button.classList.contains('primary'))).toEqual([true, false, false]);
  });

  it('takes the yes and the no there', async () => {
    const plan = show(waitingPlanView(), { locale: 'zh-CN' });
    fireEvent.click(within(decision('The whale')).getByRole('button', { name: '加上' }));
    expect(plan.decide).toHaveBeenCalledWith('c1', 'approve');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('“The whale”已经加进计划。'));
    fireEvent.click(within(decision('The ending')).getByRole('button', { name: '留着' }));
    expect(plan.decide).toHaveBeenLastCalledWith('c2', 'take-back');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('已收回。'));
  });

  it('lets one decision finish before the next', async () => {
    let answer!: (view: GamePlanView) => void;
    const plan = show(waitingPlanView(), { store: { decide: vi.fn(() => new Promise<GamePlanView>((resolve) => { answer = resolve; })) } });
    fireEvent.click(within(decision('The whale')).getByTestId('game-plan-yes'));
    for (const button of screen.getAllByTestId('game-plan-yes')) expect(button).toBeDisabled();
    await act(async () => { answer(planView()); });
    for (const button of screen.getAllByTestId('game-plan-yes')) expect(button).toBeEnabled();
    expect(plan.view).toBeTruthy();
  });

  it('keeps the keyboard on the page when the decided block is gone', async () => {
    let plan!: ReturnType<typeof show>;
    const decide = vi.fn(async () => { plan.update(planView()); return planView(); });
    plan = show(waitingPlanView(), { store: { decide } });
    const yes = within(decision('The whale')).getByTestId('game-plan-yes');
    yes.focus();
    await act(async () => { fireEvent.click(yes); });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('game-plan-progress')));
  });

  it('leaves the focus with the user who went on typing elsewhere', async () => {
    const chat = document.body.appendChild(document.createElement('textarea'));
    let plan!: ReturnType<typeof show>;
    const decide = vi.fn(async () => { chat.focus(); plan.update(planView()); return planView(); });
    plan = show(waitingPlanView(), { store: { decide } });
    const yes = within(decision('The whale')).getByTestId('game-plan-yes');
    yes.focus();
    await act(async () => { fireEvent.click(yes); });
    await waitFor(() => expect(screen.getByRole('status').textContent).not.toBe(''));
    expect(document.activeElement).toBe(chat);
    chat.remove();
  });

  it.each([
    ['a turn that started in the meantime', new GamePlanRequestError('busy', 409, 'RUN_ACTIVE'), 'gamePlan.failed.running'],
    ['a plan that moved on', new GamePlanRequestError('gone', 404, 'NOT_FOUND'), 'gamePlan.failed.moved'],
    ['a plan with no room', new GamePlanRequestError('full', 409, 'GAME_PLAN_FULL'), 'gamePlan.failed.full'],
    ['the last stage of the plan', new GamePlanRequestError('empty', 409, 'GAME_PLAN_NEEDS_STAGE'), 'gamePlan.failed.needsStage'],
    ['a stage nobody wrote down', new GamePlanRequestError('note', 409, 'GAME_PLAN_NO_BUILT_NOTE'), 'gamePlan.failed.noBuiltNote'],
    ['anything else', new Error('offline'), 'gamePlan.failed.other'],
  ] as const)('says in the view why it did not work: %s', async (_name, error, key) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    show(waitingPlanView(), { store: { decide: vi.fn(async () => { throw error; }) } });
    fireEvent.click(within(decision('The whale')).getByTestId('game-plan-yes'));
    expect((await screen.findByRole('alert')).textContent).toBe(en[key]);
    expect(within(decision('The whale')).getByTestId('game-plan-yes')).toBeEnabled();
  });
});

describe('the list of changes', () => {
  const many = planView({
    changes: [
      planChange('c5', { canTakeBack: true }),
      planChange('c4', { kind: 'about', stageId: null, title: '', state: 'applied', before: { text: 'Old.' }, after: { text: 'New.' }, request: null }),
      planChange('c3', { state: 'undone' }),
      planChange('c2', { kind: 'order', stageId: null, title: '', state: 'taken-back', before: { text: 's1 s2 s3 s4' }, after: { text: 's1 s2 s4 s3' } }),
      planChange('c1', { kind: 'add', stageId: 's4', title: 'The ending', state: 'built', before: null }),
    ],
  });
  const rows = () => screen.getAllByTestId('game-plan-change').map((item) => item.textContent);

  it('is newest first with the words and the state, and folds after the first few', () => {
    show(many);
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain('Change “The storm”');
    expect(rows()[0]).toContain('You said: “words of c5”');
    expect(rows()[0]).toContain('In the plan');
    expect(rows()[1]).toContain('You changed this in the plan file.');
    expect(rows()[2]).toContain('Undone, not built');
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5' }));
    expect(rows()).toHaveLength(5);
    expect(rows()[3]).toContain('Taken back');
    expect(rows()[4]).toContain('Built');
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(rows()).toHaveLength(3);
  });

  it.each([
    ['en', 'The AI changed this while working on “Stage 2: beside its pictures”.', 'The AI changed this while working on “Build stage 2 of 4”.'],
    ['zh-CN', '这是 AI 在“阶段 2：和图片对一遍”时改的。', '这是 AI 在“开始做阶段 2 / 共 4”时改的。'],
  ] as const)('never puts words of the app into the user\'s mouth: %s', (locale, look, build) => {
    const asked = (text: string) => ({ request: { messageId: 'm', conversationId: 'c', text } });
    show(planView({ changes: [
      // Older plans kept only the start of a long message.
      planChange('c3', asked(`${renderFreshLookKickoff({ stage: 2, total: 4, locale: 'en' }).slice(0, 400)}…`)),
      planChange('c2', asked(renderNextStageKickoff({ stage: 2, total: 4, locale: 'en' }))),
      planChange('c1', asked(`${renderNextStageKickoff({ stage: 2, total: 4, locale: 'en' })}\n\nThe owl is braver.`)),
    ] }), { locale });
    expect(rows()[0]).toContain(look);
    expect(rows()[1]).toContain(build);
    expect(rows()[2]).toContain(locale === 'en' ? 'You said: “The owl is braver.”' : '你说：“The owl is braver.”');
    expect(rows().join()).not.toMatch(/Continuing|fresh eyes|approved plan/u);
  });

  it('offers Take back only where the plan still can', () => {
    const plan = show(many, { locale: 'zh-CN' });
    const buttons = screen.getAllByTestId('game-plan-take-back');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName('收回：修改“The storm”');
    fireEvent.click(buttons[0]!);
    expect(plan.decide).toHaveBeenCalledWith('c5', 'take-back');
  });

  it('opens a change to the text before and after it', () => {
    show(many);
    const first = screen.getAllByTestId('game-plan-change')[0]!;
    fireEvent.click(within(first).getByRole('button', { name: 'Change “The storm”' }));
    expect(first.textContent).toContain('After the changeWaves rise and fall.BeforeWaves rise.');
  });

  it('shows a new order as the names of the stages', () => {
    show(many);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5' }));
    const moved = screen.getAllByTestId('game-plan-change')[3]!;
    fireEvent.click(within(moved).getByRole('button', { name: 'Put the stages in another order' }));
    expect(within(moved).getAllByRole('list')[0]!.textContent).toBe('The lampThe boatsThe endingThe storm');
  });

  it('is not there without changes', () => {
    show(planView());
    expect(screen.queryByTestId('game-plan-changes')).toBeNull();
  });

  it('leaves out what is already asked at its stage', () => {
    const view = waitingPlanView();
    const plan = show(view);
    expect(screen.queryByTestId('game-plan-changes')).toBeNull();
    plan.update({ ...view, changes: [...view.changes, planChange('c0')] });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('words of c0');
  });

  it('folds forty changes to the newest three', () => {
    show(planView({ changes: Array.from({ length: 40 }, (_, i) => planChange(`c${40 - i}`)) }));
    expect(rows()).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 40' }));
    expect(rows()).toHaveLength(40);
  });
});

describe('the plan’s file', () => {
  const edited = planView({ file: planFile({ status: 'changed', changes: [planChange('x', { kind: 'add', title: 'The harbour', before: null, after: { title: 'The harbour', text: 'Ships dock.' } })] }) });

  it('asks before an edit made outside a turn becomes the plan', async () => {
    const plan = show(edited);
    const notice = screen.getByTestId('game-plan-file-notice');
    expect(notice).toHaveAccessibleName('The plan file was edited by hand');
    expect(text('game-plan-next')).toBe(en['gamePlan.next.file']);
    fireEvent.click(within(notice).getByRole('button', { name: 'Add “The harbour”' }));
    expect(notice.textContent).toContain('Ships dock.');
    fireEvent.click(within(notice).getByRole('button', { name: 'Use the edit' }));
    expect(plan.resolveFile).toHaveBeenCalledWith('accept', 'h1');
    await waitFor(() => expect(within(notice).getByTestId('game-plan-file-restore')).toBeEnabled());
    fireEvent.click(within(notice).getByRole('button', { name: 'Undo the edit' }));
    expect(plan.resolveFile).toHaveBeenLastCalledWith('restore');
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(en['gamePlan.said.fileRestored']));
  });

  it('shows the new edit when the file changed again under the button', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let plan!: ReturnType<typeof show>;
    const again = planView({ file: planFile({ status: 'changed', hash: 'h2', changes: [planChange('y', { kind: 'add', title: 'The fog', before: null })] }) });
    const resolveFile = vi.fn(async (): Promise<GamePlanView> => { plan.update(again); throw new GamePlanRequestError('moved', 409, 'CONFLICT'); });
    plan = show(edited, { store: { resolveFile } });
    fireEvent.click(screen.getByTestId('game-plan-file-use'));
    expect((await screen.findByRole('alert')).textContent).toBe('The plan file has changed again. This is how it is now.');
    expect(screen.getByTestId('game-plan-file-notice').textContent).toContain('Add “The fog”');
    fireEvent.click(screen.getByTestId('game-plan-file-use'));
    expect(resolveFile).toHaveBeenLastCalledWith('accept', 'h2');
  });

  it('says nothing about it during a turn: the AI may be the one writing', () => {
    show(edited, { running: true });
    expect(screen.queryByTestId('game-plan-file-notice')).toBeNull();
    expect(text('game-plan-next')).toBe(en['gamePlan.next.running']);
  });

  it.each([
    ['too-long', '内容太长了。可以恢复成原来的。'],
    ['no-stages', '里面找不到带编号的阶段了。可以恢复成原来的。'],
    ['too-many-stages', '阶段超过了 12 个。可以恢复成原来的。'],
    ['merge-conflict', '两个版本的内容混在一起了。可以恢复成原来的。'],
    [null, '有个同名的文件夹或链接占了它的位置。可以恢复成原来的。'],
  ] as const)('explains a file it cannot read (%s) and offers the earlier one', (problem, words) => {
    show(planView({ file: planFile({ status: 'unreadable', problem }) }), { locale: 'zh-CN' });
    expect(screen.getByTestId('game-plan-file-notice').textContent).toContain(words);
    expect(screen.queryByTestId('game-plan-file-use')).toBeNull();
    expect(screen.getByTestId('game-plan-file-restore')).toHaveClass('primary');
  });

  // Undoing drops what the user asked for, and the AI is told to repair its own edit anyway.
  it.each([
    ['en', 'It has more than 12 stages. The AI repairs it with your next message.', 'Carry on in the chat.'],
    ['zh-CN', '阶段超过了 12 个。你下次发消息时，AI 会修好它。', '在聊天里接着说就行。'],
  ] as const)('leaves a file the AI broke to the AI, and undoing as the quiet choice, in %s', (locale, words, next) => {
    const plan = show(planView({ file: planFile({ status: 'unreadable', problem: 'too-many-stages', byAgent: true }) }), { locale });
    expect(screen.getByTestId('game-plan-file-notice').textContent).toContain(words);
    expect(text('game-plan-next')).toBe(next);
    const undo = screen.getByTestId('game-plan-file-restore');
    expect(undo).toHaveClass('ghost');
    fireEvent.click(undo);
    expect(plan.resolveFile).toHaveBeenCalledWith('restore');
  });

  it('mentions a missing file in one line with nothing to decide', () => {
    const missing = planView({ file: planFile({ status: 'missing', hash: null }) });
    const plan = show(missing);
    expect(text('game-plan-file-missing')).toContain('openpixo-plan.md is not in the game’s folder.');
    expect(screen.queryByTestId('game-plan-file-notice')).toBeNull();
    plan.update(missing, { running: true });
    expect(screen.queryByTestId('game-plan-file-missing')).toBeNull();
  });

  it('opens the file itself when there is one', () => {
    const onOpenItem = vi.fn();
    show(planView(), { onOpenItem, files: [{ name: 'openpixo-plan.md', path: 'openpixo-plan.md', type: 'file', size: 1, mtime: 1, kind: 'text', mime: 'text/markdown' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }));
    expect(onOpenItem).toHaveBeenCalledWith('openpixo-plan.md');
  });
});

describe('when nothing can be decided', () => {
  const waiting = waitingPlanView();
  const everything = { ...waiting, checkedByUser: true, changes: [...waiting.changes, planChange('c0', { canTakeBack: true })] };

  it('disables every decision during a turn and says why', () => {
    show(everything, { running: true });
    const buttons = [...screen.getAllByTestId('game-plan-yes'), ...screen.getAllByTestId('game-plan-no'), ...screen.getAllByTestId('game-plan-mark'), ...screen.getAllByTestId('game-plan-take-back')];
    for (const button of buttons) {
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(en['gamePlan.next.running']);
    }
    // Reading goes on.
    expect(row('The lamp')).toBeEnabled();
  });

  it('shows a viewer the plan without any of its buttons', () => {
    show({ ...everything, file: planFile({ status: 'changed', changes: [planChange('x')] }) }, { viewerOnly: true });
    for (const id of ['yes', 'no', 'mark', 'take-back', 'file-use', 'file-restore']) expect(screen.queryByTestId(`game-plan-${id}`)).toBeNull();
    expect(screen.getAllByTestId('game-plan-decision')).toHaveLength(3);
    // The next step is something to say in the chat or to decide, and a viewer can do neither.
    expect(screen.queryByTestId('game-plan-next')).toBeNull();
  });

  it('takes a refusal off the page once the turn it was about is over', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refused = vi.fn(async () => { throw new GamePlanRequestError('busy', 409, 'RUN_ACTIVE'); });
    const plan = show(everything, { store: { decide: refused } });
    fireEvent.click(screen.getAllByTestId('game-plan-yes')[0]!);
    expect((await screen.findByRole('alert')).textContent).toBe(en['gamePlan.failed.running']);
    plan.update(everything, { running: true });
    plan.update(everything, { running: false });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('before and after the stages', () => {
  it('keeps both behind one quiet line', () => {
    show(planView());
    const about = screen.getByTestId('game-plan-about');
    expect(about).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('lighthouse')).toBeNull();
    fireEvent.click(about);
    expect(screen.getByText('lighthouse').tagName).toBe('STRONG');
    fireEvent.click(screen.getByTestId('game-plan-rest'));
    expect(screen.getByText('Music: calm piano.')).toBeTruthy();
  });

  it('leaves the line out when there is nothing behind it', () => {
    show(planView({ about: '', rest: ' ', stages: [planStage('s1')], currentStageId: 's1' }));
    expect(screen.queryByTestId('game-plan-about')).toBeNull();
    expect(screen.queryByTestId('game-plan-rest')).toBeNull();
  });
});

it('never says the words a player would not know', () => {
  const copy = [...Object.entries(en), ...Object.entries(zhCN)].filter(([key]) => key.startsWith('gamePlan.'));
  expect(copy.length).toBeGreaterThan(100);
  for (const [key, value] of copy) expect(value, key).not.toMatch(/\b(?:agent|document|record|snapshot|diff|tool)s?\b|代理|文档|记录|快照|差异|工具/iu);
});
