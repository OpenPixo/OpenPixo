// @vitest-environment jsdom
import { GAME_PLAN_APPROVE_LABELS } from '@openpixo/contracts';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamePlanBar } from '../../../src/components/chat/GamePlanBar';
import { en } from '../../../src/i18n/locales/en';
import { zhCN } from '../../../src/i18n/locales/zh-CN';
import type { Project } from '../../../src/types';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const planning = { status: 'planning' as const, startedAt: 1 };
const approved: Project = { id: 'p1', name: 'Rage', metadata: { kind: 'other', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2 } } } as Project;

const latestTurn = { id: 'msg', role: 'assistant', runStatus: 'succeeded',
  content: 'Step 4 of 5: Plan\nGameplay target: concept/hero.png\nStage 1: Run\nStage 2: Race\nStage 3: Win\nReady for approval.' };

function renderBar(props: Partial<Parameters<typeof GamePlanBar>[0]> = {}) {
  const onApproved = vi.fn();
  const view = render(
    <GamePlanBar projectId="p1" plan={planning} latestTurn={latestTurn} streaming={false} onApproved={onApproved} {...props} />,
  );
  return { onApproved, ...view };
}

const button = () => screen.queryByTestId('game-plan-approve');

describe('the plan approval bar', () => {
  it('uses the wording the agent is told to point at and stays distinct from art credit confirmation', () => {
    expect(en['chat.gamePlan.approve']).toBe(GAME_PLAN_APPROVE_LABELS.en);
    expect(zhCN['chat.gamePlan.approve']).toBe(GAME_PLAN_APPROVE_LABELS['zh-CN']);
    expect(en['chat.gamePlan.tag']).not.toBe(en['chat.artRequest.tag']);
    expect(zhCN['chat.gamePlan.tag']).not.toBe(zhCN['chat.artRequest.tag']);
  });

  it('offers approval once the agent has replied and renders no art budget controls', () => {
    renderBar();
    expect(button()).not.toBeNull();
    expect(button()!.getAttribute('tabindex')).not.toBe('-1');
    expect(screen.getByTestId('game-plan-bar').className).toContain('open');
    expect(screen.queryByTestId('game-plan-art-budget')).toBeNull();
    expect(screen.queryByTestId('game-plan-art-budget-input')).toBeNull();
  });

  it.each([
    ['while the agent is still working', { streaming: true }],
    ['before the agent has said anything', { latestTurn: null }],
    ['for a question', { latestTurn: { ...latestTurn, content: 'Ready?' } }],
    ['after a failed proposal', { latestTurn: { ...latestTurn, runStatus: 'failed' } }],
    ['for someone who can only view', { viewerOnly: true }],
    ['once the plan is approved', { plan: { status: 'approved' as const, startedAt: 1, approvedAt: 2 } }],
    ['for a project with no plan', { plan: undefined }],
  ])('stays closed %s', (_name, props) => {
    renderBar(props);
    expect(screen.getByTestId('game-plan-bar').className).not.toContain(' open');
    expect(button()?.getAttribute('tabindex')).toBe('-1');
  });

  // 合兵守堤 run, 2026-12-21: the agent said to click approve; the bar never opened and said nothing.
  it.each([
    ['en', 'This plan can’t be approved yet. Ask the agent to fix it and send the plan again:', [
      'It is 16433 characters long; a plan can have at most 16000.',
      '“Gameplay target:” names references/ui/hud.png (combat), which isn’t a PNG, JPEG or WebP image inside the project.']],
    ['zh-CN', '这份计划还不能批准。请让代理修改后重新发出计划：', [
      '回复有 16433 字，计划最多 16000 字。',
      '「画面目标：」写的是 references/ui/hud.png (combat)，它不是项目里的 PNG、JPEG 或 WebP 图片。']],
  ] as const)('opens with every reason a plan cannot be approved, buttons disabled (%s)', async (locale, lead, reasons) => {
    const { I18nProvider } = await import('../../../src/i18n');
    const content = 'Step 4 of 5: Plan\nGameplay target: references/ui/hud.png (combat)\nStage 1: Board\nStage 2: Economy\nStage 3: Tides\n'
      + 'x'.repeat(16300) + '\nReady for approval.';
    expect(content.length).toBe(16433);
    render(<I18nProvider initial={locale}><GamePlanBar projectId="p1" plan={planning} latestTurn={{ ...latestTurn, content }} streaming={false}
      onApproved={vi.fn()} onApprovedInNewConversation={vi.fn()} /></I18nProvider>);
    expect(screen.getByTestId('game-plan-bar').className).toContain('open');
    const problems = screen.getByTestId('game-plan-problems');
    expect(problems.querySelector('p')?.textContent).toBe(lead);
    expect([...problems.querySelectorAll('li')].map(item => item.textContent)).toEqual(reasons);
    expect(button()!.hasAttribute('disabled')).toBe(true);
    expect(screen.getByTestId('game-plan-approve-new-conversation').hasAttribute('disabled')).toBe(true);
  });

  // Magpie Market runs, 2026-12-22: a user who asked for two stages never got the button.
  it.each([1, 2])('offers approval for a plan with %i stage(s)', (count) => {
    const content = latestTurn.content.split('\n').filter(line => !/^Stage (\d)/u.test(line) || Number(line[6]) <= count).join('\n');
    renderBar({ latestTurn: { ...latestTurn, content } });
    expect(screen.getByTestId('game-plan-bar').className).toContain('open');
    expect(button()!.hasAttribute('disabled')).toBe(false);
    expect(screen.queryByTestId('game-plan-problems')).toBeNull();
  });

  it.each([
    ['en', 'Stage 2 – Race', '“Stage 2 – Race” isn’t written as “Stage 2: …”, so it would be left out.'],
    ['zh-CN', '阶段 2、竞速', '「阶段 2、竞速」没有写成「阶段 2：…」，会被漏掉。'],
  ] as const)('names a stage line it cannot read (%s)', async (locale, line, reason) => {
    const { I18nProvider } = await import('../../../src/i18n');
    const content = `Step 4 of 5: Plan\nStage 1: Run\n${line}\nReady for approval.`;
    render(<I18nProvider initial={locale}><GamePlanBar projectId="p1" plan={planning} latestTurn={{ ...latestTurn, content }} streaming={false} onApproved={vi.fn()} /></I18nProvider>);
    expect([...screen.getByTestId('game-plan-problems').querySelectorAll('li')].map(item => item.textContent)).toEqual([reason]);
    expect(button()!.hasAttribute('disabled')).toBe(true);
  });

  it('approves only the plan through the daemon without touching art credits', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ plan: approved.metadata!.gamePlan, project: approved }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { onApproved } = renderBar();
    fireEvent.click(button()!);
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith(approved));
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit | undefined]>;
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe('/api/projects/p1/game-plan/approve');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(String(init!.body))).toEqual({ proposal: { messageId: 'msg', content: latestTurn.content } });
    expect(screen.getByText('concept/hero.png')).toBeTruthy();
  });

  it('starts stage 1 in a new conversation, or here when the user wants that', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ plan: approved.metadata!.gamePlan, project: approved }), { status: 200 })));
    const onApprovedInNewConversation = vi.fn();
    const { onApproved } = renderBar({ onApprovedInNewConversation });
    fireEvent.click(screen.getByTestId('game-plan-approve-new-conversation'));
    await waitFor(() => expect(onApprovedInNewConversation).toHaveBeenCalledWith(approved));
    expect(onApproved).not.toHaveBeenCalled();
    expect(screen.getByTestId('game-plan-approve-new-conversation').textContent).toBe(GAME_PLAN_APPROVE_LABELS.en);
    await waitFor(() => expect(button()!.hasAttribute('disabled')).toBe(false));
    fireEvent.click(button()!);
    await waitFor(() => expect(onApproved).toHaveBeenCalledWith(approved));
    expect(onApprovedInNewConversation).toHaveBeenCalledTimes(1);
  });

  it('offers no new-conversation start where the host cannot open one', () => {
    renderBar();
    expect(screen.queryByTestId('game-plan-approve-new-conversation')).toBeNull();
  });

  const refuse = (code: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code, message: 'in English' } }), { status: 409 })));

  it.each([
    ['RUN_ACTIVE', en['gamePlan.failed.running'], zhCN['gamePlan.failed.running']],
    ['GAME_PLAN_PROPOSAL_OUTDATED', en['chat.gamePlan.failedOutdated'], zhCN['chat.gamePlan.failedOutdated']],
    ['INTERNAL_ERROR', en['chat.gamePlan.failed'], zhCN['chat.gamePlan.failed']],
  ])('says why it was refused (%s) in the user\'s language and stays in planning', async (code, inEnglish, inChinese) => {
    const { I18nProvider } = await import('../../../src/i18n');
    refuse(code);
    const { onApproved } = renderBar();
    fireEvent.click(button()!);
    expect((await screen.findByRole('alert')).textContent).toBe(inEnglish);
    expect(onApproved).not.toHaveBeenCalled();
    cleanup();
    render(<I18nProvider initial="zh-CN"><GamePlanBar projectId="p1" plan={planning} latestTurn={latestTurn} streaming={false} onApproved={onApproved} /></I18nProvider>);
    fireEvent.click(button()!);
    expect((await screen.findByRole('alert')).textContent).toBe(inChinese);
  });

  it('keeps a refusal to the plan it was about', async () => {
    refuse('RUN_ACTIVE');
    const { rerender } = renderBar();
    fireEvent.click(button()!);
    await screen.findByRole('alert');
    rerender(<GamePlanBar projectId="p1" plan={planning} latestTurn={{ ...latestTurn, id: 'msg-2' }} streaming={false} onApproved={vi.fn()} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('game-plan-bar').textContent).toContain(en['chat.gamePlan.notice']);
  });
});

describe('when the plan on screen cannot be approved', () => {
  const isOpen = () => screen.getByTestId('game-plan-bar').className.includes(' open');
  const answer = { ...latestTurn, id: 'answer', content: 'You race three rivals.' };

  it('asks for the up-to-date plan after the chat went on, and approves nothing older', async () => {
    let sent!: () => void;
    const onAsk = vi.fn(() => new Promise<void>((resolve) => { sent = resolve; }));
    renderBar({ latestTurn: answer, earlierPlan: 'complete', onAsk, onApprovedInNewConversation: vi.fn() });
    expect(isOpen()).toBe(true);
    expect(screen.getByTestId('game-plan-outdated').textContent).toBe(en['chat.gamePlan.outdated']);
    expect(button()).toBeNull();
    expect(screen.queryByTestId('game-plan-approve-new-conversation')).toBeNull();
    const ask = screen.getByRole('button', { name: en['chat.gamePlan.askAgain'] });
    fireEvent.click(ask);
    fireEvent.click(ask);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onAsk).toHaveBeenCalledWith(en['chat.gamePlan.askAgainMessage']);
    sent();
    await waitFor(() => expect(ask.hasAttribute('disabled')).toBe(false));
  });

  it.each([
    ['while the next reply is on its way', { streaming: true }],
    ['for someone who can only view', { viewerOnly: true }],
    ['once the plan is approved', { plan: { status: 'approved' as const, startedAt: 1, approvedAt: 2 } }],
  ])('asks nothing %s', (_name, props) => {
    renderBar({ latestTurn: answer, earlierPlan: 'complete', onAsk: vi.fn(), ...props });
    expect(isOpen()).toBe(false);
  });

  it('has the AI fix a plan with faults, naming each of them, in one message', () => {
    const onAsk = vi.fn();
    renderBar({ latestTurn: { ...latestTurn, content: 'Step 4 of 5: Plan\nStage 1: Run\nStage 3: Win\nGameplay target: hero.txt\nReady for approval.' }, onAsk });
    fireEvent.click(screen.getByRole('button', { name: en['chat.gamePlan.fix'] }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    const message = String(onAsk.mock.calls[0]![0]);
    const reasons = [...screen.getByTestId('game-plan-problems').querySelectorAll('li')].map(item => item.textContent);
    expect(reasons.length).toBe(2);
    expect(message.split('\n').slice(1)).toEqual(reasons.map(reason => `- ${reason}`));
    expect(button()!.hasAttribute('disabled')).toBe(true);
  });
});
