// @vitest-environment jsdom

// 计划 in the panel: when the tab is there, its badge, what opens it, and that nothing but
// the user ever moves the panel to it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { GamePlanView } from '@openpixo/contracts';
import { useState, type ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileWorkspace } from '../../src/components/FileWorkspace';
import { refreshGamePlan } from '../../src/components/game-plan/useGamePlan';
import { changeDiffItem, PANEL_PLAN_ROOT, PANEL_PLAN_SCREENS, panelViewStorageKey } from '../../src/components/panel/panel-nav';
import { I18nProvider } from '../../src/i18n';
import type { OpenTabsState, ProjectFile } from '../../src/types';
import { planStage, planView, waitingPlanView } from '../helpers/game-plan';
import { panelShownItem, showLibraryFiles, showPanelView } from '../helpers/project-panel';

vi.mock('../../src/providers/registry', async () => ({
  ...(await vi.importActual<typeof import('../../src/providers/registry')>('../../src/providers/registry')),
  fetchProjectFolders: vi.fn().mockResolvedValue([]),
}));
vi.mock('../../src/components/tuning/tuning-api', async () => ({
  ...(await vi.importActual<typeof import('../../src/components/tuning/tuning-api')>('../../src/components/tuning/tuning-api')),
  listGameTuning: vi.fn(async () => ({ parameters: [], warnings: [] })),
}));
vi.mock('../../src/components/FileViewer', () => ({
  FileViewer: ({ file }: { file: ProjectFile }) => <div data-testid="file-viewer">{file.name}</div>,
}));

const PLAN = 'openpixo-plan.md';
const FILES: ProjectFile[] = [
  { name: PLAN, path: PLAN, type: 'file', size: 10, mtime: 1, kind: 'text', mime: 'text/markdown' },
  { name: 'hero.png', path: 'hero.png', type: 'file', size: 10, mtime: 1, kind: 'image', mime: 'image/png' },
];

/** What the daemon answers for the plan; `hold` keeps the read open. */
let plan: GamePlanView | null = null;
let runs: Array<Record<string, unknown>> = [];
let release: (() => void) | null = null;
const planReads = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/game-plan')).length;
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.endsWith('/game-plan')) {
    if (release) await new Promise<void>((resolve) => { release = resolve; });
    return Response.json({ plan: null, ...(plan ? { view: plan } : {}) });
  }
  if (url.startsWith('/api/runs')) return Response.json({ runs });
  return Response.json({});
});

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
});
beforeEach(() => {
  window.localStorage.clear();
  plan = planView();
  runs = [];
  release = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Props = ComponentProps<typeof FileWorkspace>;
function Harness({ locale = 'en', ...props }: Partial<Props> & { locale?: 'en' | 'zh-CN' }) {
  const [tabs, setTabs] = useState<OpenTabsState>({ tabs: [], active: null });
  return (
    <I18nProvider initial={locale}>
      <FileWorkspace projectId="game" projectKind="prototype" files={FILES} onRefreshFiles={vi.fn()} gamePlanApproved {...props}
        tabsState={tabs} onTabsStateChange={setTabs} />
    </I18nProvider>
  );
}
const tabs = () => screen.getAllByRole('tab').filter((tab) => tab.id.startsWith('panel-view-')).map((tab) => tab.textContent);
const current = () => screen.getByTestId('file-workspace').getAttribute('data-panel-view');
const ready = () => screen.findByRole('tab', { name: /^Plan/ });
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 0)); });

describe('a finished game', () => {
  it('is played from the plan page: the game view comes up and the game starts once', async () => {
    const stages = planView().stages.map((item) => ({ ...item, state: 'done' as const }));
    plan = planView({ stages, currentStageId: null });
    render(<Harness gameControls={{ verifyAvailable: true, startRequest: null }} />);
    fireEvent.click(await ready());
    fireEvent.click(await screen.findByRole('button', { name: 'Play it' }));
    expect(current()).toBe('game');
    const started = () => (fetchMock.mock.calls as unknown as Array<[string, RequestInit?]>).filter(([url, init]) => String(url).endsWith('/game/run') && init?.method === 'POST').length;
    await waitFor(() => expect(started()).toBe(1));
    await settle();
    expect(started()).toBe(1);
  });
});

describe('the Plan tab', () => {
  it.each([['en', ['Game', 'Plan', 'Changes', 'Files']], ['zh-CN', ['游戏', '计划', '改动', '文件']]] as const)('stands after Game in %s, without moving the panel', async (locale, expected) => {
    render(<Harness locale={locale} />);
    await waitFor(() => expect(tabs()).toEqual(expected));
    expect(current()).toBe('game');
    expect(screen.queryByTestId('panel-plan-badge')).toBeNull();
  });

  it('is not there while the game is planned, and nothing is asked for', async () => {
    render(<Harness gamePlanApproved={false} />);
    await settle();
    expect(tabs()).toEqual(['Game', 'Changes', 'Files']);
    expect(planReads()).toBe(0);
  });

  it('is not there for a plan without numbered stages', async () => {
    plan = null;
    render(<Harness />);
    await waitFor(() => expect(planReads()).toBe(1));
    await settle();
    expect(tabs()).toEqual(['Game', 'Changes', 'Files']);
  });

  it('counts the changes that wait for the user', async () => {
    plan = waitingPlanView();
    render(<Harness />);
    const tab = await ready();
    expect(within(tab).getByTestId('panel-plan-badge').textContent).toBe('3');
    expect(within(tab).getByTestId('panel-plan-badge')).toHaveAttribute('aria-label', '3 waiting for your yes');
    plan = planView();
    await act(async () => { refreshGamePlan('game'); });
    await waitFor(() => expect(screen.queryByTestId('panel-plan-badge')).toBeNull());
    expect(current()).toBe('game');
  });
});

describe('the remembered view', () => {
  const key = panelViewStorageKey('game');

  it('comes back to the plan, also before its first read is in', async () => {
    window.localStorage.setItem(key, 'plan');
    release = () => {};
    render(<Harness />);
    expect(current()).toBe('plan');
    await waitFor(() => expect(planReads()).toBe(1));
    await act(async () => { release!(); });
    expect(await screen.findByText('2 of 4 stages finished')).toBeVisible();
    expect(window.localStorage.getItem(key)).toBe('plan');
  });

  it('falls back to Game for a game that has none, and a plan approved later does not pull it over', async () => {
    window.localStorage.setItem(key, 'plan');
    const { rerender } = render(<Harness gamePlanApproved={false} />);
    expect(current()).toBe('game');
    expect(window.localStorage.getItem(key)).toBe('game');
    rerender(<Harness gamePlanApproved />);
    await ready();
    expect(current()).toBe('game');
  });

  it('falls back too when the plan turns out to have no numbered stages', async () => {
    window.localStorage.setItem(key, 'plan');
    plan = null;
    render(<Harness />);
    await waitFor(() => expect(current()).toBe('game'));
    expect(window.localStorage.getItem(key)).toBe('game');
  });
});

describe('opening the plan', () => {
  it.each([
    ['its file', PLAN],
    ['what a turn did to its file', changeDiffItem('abc123', PLAN)],
    ['the view itself', PANEL_PLAN_ROOT],
  ])('goes to Plan when the chat opens %s', async (_name, name) => {
    const { rerender } = render(<Harness />);
    await ready();
    rerender(<Harness openRequest={{ name, nonce: 1, origin: 'conversation' }} />);
    await waitFor(() => expect(current()).toBe('plan'));
    expect(panelShownItem()).toBeNull();
  });

  it('goes to the screens of the current stage when the chat asks for what they lack', async () => {
    const view = planView();
    plan = { ...view, stages: view.stages.map((item) => (item.id === view.currentStageId ? { ...item, screens: [{ name: 'Town', target: 'concept/town.png', check: 'compared' as const, faults: 0, lacks: 'the wall', gap: 1 }] } : item)) };
    const { rerender } = render(<Harness />);
    await ready();
    const page = document.querySelector('[data-plan-scroll]')!;
    vi.spyOn(within(page as HTMLElement).getByTestId('game-plan-screens'), 'getBoundingClientRect').mockReturnValue({ top: 700 } as DOMRect);
    rerender(<Harness openRequest={{ name: PANEL_PLAN_SCREENS, nonce: 1, origin: 'conversation' }} />);
    await waitFor(() => expect(current()).toBe('plan'));
    expect(page.scrollTop).toBe(684);
    expect(panelShownItem()).toBeNull();
  });

  it('starts the game at a screen of the plan, in the game view', async () => {
    const view = planView();
    const screen_ = (name: string, opensAt?: string) => ({ name, target: `concept/${name}.png`, check: 'compared' as const, faults: 0, ...(opensAt ? { opensAt } : {}) });
    plan = { ...view, stages: view.stages.map((item) => (item.id === view.currentStageId ? { ...item, screens: [screen_('Town'), screen_('Storm', 'at=storm')] } : item)) };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/game-plan')) return Response.json({ plan: null, view: plan });
      if (url.endsWith('/game/run')) return Response.json({ status: 'running', url: 'http://127.0.0.1:5199/' });
      return Response.json(url.startsWith('/api/runs') ? { runs } : {});
    });
    render(<Harness gameControls={{ verifyAvailable: true, startRequest: null }} />);
    fireEvent.click(await ready());
    const starts = await screen.findAllByRole('button', { name: /^Start the game here/ });
    expect(starts.map((button) => button.getAttribute('aria-label'))).toEqual(['Start the game here: Storm']);
    fireEvent.click(starts[0]!);
    expect(current()).toBe('game');
    await waitFor(() => expect(screen.getByTestId('panel-game-frame').getAttribute('src')).toMatch(/^http:\/\/start-\d+\.localhost:5199\/\?at=storm$/));
  });

  it('goes to Plan from the file list', async () => {
    render(<Harness />);
    await ready();
    showLibraryFiles();
    fireEvent.click(screen.getByTestId(`design-file-row-${PLAN}`).querySelector<HTMLElement>('.df-card-thumb, .df-row-name-btn')!);
    expect(current()).toBe('plan');
    expect(screen.queryByTestId('file-viewer')).toBeNull();
  });

  it('shows the file itself on request, with ← back to the plan', async () => {
    render(<Harness />);
    await ready();
    showPanelView('Plan');
    fireEvent.click(await screen.findByRole('button', { name: 'Open the file' }));
    expect(panelShownItem()).toBe(PLAN);
    expect(screen.getByTestId('file-viewer').textContent).toBe(PLAN);
    fireEvent.click(screen.getByTestId('panel-stack-back'));
    expect(panelShownItem()).toBeNull();
    expect(current()).toBe('plan');
  });

  it('opens it as an ordinary file where there is no plan to show', async () => {
    const { rerender } = render(<Harness gamePlanApproved={false} />);
    rerender(<Harness gamePlanApproved={false} openRequest={{ name: PLAN, nonce: 1, origin: 'conversation' }} />);
    await waitFor(() => expect(panelShownItem()).toBe(PLAN));
    expect(current()).toBe('library');
    rerender(<Harness gamePlanApproved={false} openRequest={{ name: PANEL_PLAN_ROOT, nonce: 2, origin: 'conversation' }} />);
    await settle();
    expect(panelShownItem()).toBe(PLAN);
  });

  it('never opens because a turn wrote it', async () => {
    const { rerender } = render(<Harness />);
    await ready();
    rerender(<Harness openRequest={{ name: PLAN, nonce: 1 }} />);
    await settle();
    expect(current()).toBe('game');
    showPanelView('Files');
    expect(panelShownItem()).toBeNull();
  });
});

describe('during a turn', () => {
  it('locks the decisions for a turn of this conversation', async () => {
    plan = waitingPlanView();
    render(<Harness runInFlight />);
    await ready();
    showPanelView('Plan');
    for (const button of screen.getAllByTestId('game-plan-yes')) expect(button).toBeDisabled();
  });

  it('and for one of another conversation of the same game', async () => {
    plan = waitingPlanView();
    runs = [{ id: 'r1', projectId: 'game', conversationId: 'other', status: 'running', createdAt: 1, updatedAt: 1 }];
    render(<Harness />);
    await ready();
    showPanelView('Plan');
    await waitFor(() => { for (const button of screen.getAllByTestId('game-plan-yes')) expect(button).toBeDisabled(); });
  });

  it('reads the plan again when it ends', async () => {
    const { rerender } = render(<Harness runInFlight />);
    await ready();
    const before = planReads();
    rerender(<Harness runInFlight={false} />);
    await waitFor(() => expect(planReads()).toBe(before + 1));
  });
});

// A first-time user of 2026-12-30 looked at "press Run and your game opens here" through a whole first build.
describe('Game while a new game is not there yet', () => {
  const stage = () => screen.getByTestId('panel-game-stage').textContent!;
  const first = (state: 'doing' | 'ready') => planView({ stages: [planStage('s1', { state }), planStage('s2')], currentStageId: 's1' });

  it('says that the plan comes first', async () => {
    render(<Harness gamePlanApproved={false} newGame={{ planning: true, notifies: true, asks: false, asked: false }} />);
    await settle();
    expect(stage()).toContain('once you approve the plan');
  });

  // Four of four makers read their plan through a gap of 430 pixels in the chat, beside this empty half (2026-12-31).
  // The AI often shows the picture in the plan itself. Then it stood there twice, one below the other (2026-12-31).
  it('shows the chosen picture once when the plan shows it too', async () => {
    const plan = '# Game plan: Night Bakery\n\nGameplay target: concept/oven.png\n\n![The oven](./concept/oven.png)\n\nBake until dawn.\n\nStage 1: The oven\n\nReady for approval.';
    render(<Harness gamePlanApproved={false} newGame={{ planning: true, notifies: true, asks: false, asked: false }} messages={[{ id: 'm1', role: 'assistant', content: plan, runStatus: 'succeeded' }]} />);
    const page = await screen.findByTestId('panel-plan-draft');
    expect(page).toHaveTextContent('Bake until dawn.');
    expect(within(page).getAllByRole('img').map((image) => image.getAttribute('alt'))).toEqual(['The oven']);
  });

  it('is the plan on its whole height while the plan waits, with the picture they chose', async () => {
    const newGame = { planning: true, notifies: true, asks: false, asked: false };
    const turn = (id: string, content: string) => ({ id, role: 'assistant' as const, content, runStatus: 'succeeded' as const });
    const bakery = (moon: string) => `Your pictures helped.\n\n# Game plan: Night Bakery\n\nGameplay target: concept/oven.png\n\nBake until dawn.\n\nStage 1: The oven\n\nStage 2: ${moon}\n\n## Notes for the builder\n\nTen images.\n\nReady for approval.`;
    const messages = [turn('m1', bakery('The moon'))];
    const view = render(<Harness gamePlanApproved={false} newGame={newGame} messages={messages} />);
    const page = await screen.findByTestId('panel-plan-draft');
    expect(within(page).getByRole('heading', { name: 'Night Bakery' })).toBeVisible();
    expect(within(page).getByRole('img').getAttribute('src')).toContain('/api/projects/game/raw/concept/oven.png');
    expect(page).toHaveTextContent('Stage 2: The moon');
    expect(page).not.toHaveTextContent(/Your pictures helped|Ready for approval|Gameplay target/);
    expect(stage()).not.toContain('Your game will appear here');
    // A question about the plan leaves it there. A new one takes its place.
    const asked = [...messages, { id: 'u', role: 'user' as const, content: 'why two?' }, turn('m2', 'Because the night is long.')];
    view.rerender(<Harness gamePlanApproved={false} newGame={newGame} messages={asked} />);
    expect(screen.getByTestId('panel-plan-draft')).toHaveTextContent('Stage 2: The moon');
    view.rerender(<Harness gamePlanApproved={false} newGame={newGame} messages={[...asked, turn('m3', bakery('The owl'))]} />);
    expect(screen.getByTestId('panel-plan-draft')).toHaveTextContent('Stage 2: The owl');
    // Approved, the game is being built, and this place is the game's.
    view.rerender(<Harness runInFlight newGame={{ ...newGame, planning: false }} messages={asked} />);
    expect(screen.queryByTestId('panel-plan-draft')).toBeNull();
  });

  it('says that the first stage is being built, and stops once there is one to try', async () => {
    plan = first('doing');
    const view = render(<Harness runInFlight newGame={{ planning: false, notifies: true, asks: false, asked: false }} />);
    await waitFor(() => expect(stage()).toContain('The AI is building it now'));
    expect(stage()).toContain('You will be told');
    plan = first('ready');
    await act(async () => { await refreshGamePlan('game'); });
    await waitFor(() => expect(stage()).toContain('Nothing running yet'));
    view.unmount();
  });

  it('knows that a stage with pictures starts with a question, and that nothing goes on while it is open', async () => {
    plan = planView({ stages: [planStage('s1', { state: 'doing', pictures: 10 }), planStage('s2')], currentStageId: 's1' });
    const game = { planning: false, notifies: true, asks: false, asked: false };
    const view = render(<Harness runInFlight newGame={game} />);
    await waitFor(() => expect(stage()).toContain('First it asks you which pictures to make'));
    view.rerender(<Harness newGame={{ ...game, asks: true, asked: true }} />);
    await waitFor(() => expect(stage()).toContain('has a question for you in the chat'));
    view.rerender(<Harness runInFlight newGame={{ ...game, asked: true }} />);
    await waitFor(() => expect(stage()).toContain('You will be told'));
  });

  it('leaves other games alone', async () => {
    plan = first('doing');
    render(<Harness runInFlight />);
    await ready();
    expect(stage()).toContain('Nothing running yet');
  });
});
