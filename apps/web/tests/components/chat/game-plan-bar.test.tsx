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

  it('can approve and start stage 1 in a new conversation instead', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ plan: approved.metadata!.gamePlan, project: approved }), { status: 200 })));
    const onApprovedInNewConversation = vi.fn();
    const { onApproved } = renderBar({ onApprovedInNewConversation });
    fireEvent.click(screen.getByTestId('game-plan-approve-new-conversation'));
    await waitFor(() => expect(onApprovedInNewConversation).toHaveBeenCalledWith(approved));
    expect(onApproved).not.toHaveBeenCalled();
  });

  it('offers no new-conversation start where the host cannot open one', () => {
    renderBar();
    expect(screen.queryByTestId('game-plan-approve-new-conversation')).toBeNull();
  });

  it('says so and stays in planning when approval fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'RUN_ACTIVE', message: 'busy' } }), { status: 409 })));
    const { onApproved } = renderBar();
    fireEvent.click(button()!);
    await screen.findByRole('alert');
    expect(onApproved).not.toHaveBeenCalled();
  });
});
