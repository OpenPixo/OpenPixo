// @vitest-environment jsdom
//
// OPEND-2686 (QA 2026-09-15 addendum): the Personal projects (/drafts) card
// "more" menu offered only Rename / Delete. `RecentProjectsStrip` already
// renders a Duplicate item between the two whenever it is handed an
// `onDuplicate` — both the rail and the full games list wire
// the shell's `onDuplicateProject` through — but the two strip mounts in
// `EntryShell` (drafts and all-projects) never passed it, so the item silently
// stayed out of the card menu.

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryShell } from '../../src/components/EntryShell';
import { I18nProvider } from '../../src/i18n';
import type { AgentInfo, AppConfig, Project } from '../../src/types';

const originalFetch = globalThis.fetch;
const originalResizeObserver = globalThis.ResizeObserver;

class ResizeObserverMock {
  observe() {}
  disconnect() {}
  unobserve() {}
}

const charactersStatus = vi.hoisted(() => vi.fn(() => ({ available: false })));
vi.mock('../../src/providers/characters', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/providers/characters')>(),
  useCharactersStatus: charactersStatus,
}));
vi.mock('../../src/components/generate/GeneratePage', () => ({ GeneratePage: () => <div>Generate page</div> }));
vi.mock('../../src/components/tools/ToolsPage', () => ({ ToolsPage: () => <div>Tools page</div> }));
vi.mock('../../src/components/characters/CharactersPage', () => ({ CharactersPage: () => <div>Characters page</div> }));
vi.mock('../../src/components/motion/MotionPage', () => ({ MotionPage: () => <div>Motion page</div> }));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function cliAgent(): AgentInfo {
  return {
    id: 'claude-code',
    name: 'Claude Code',
    bin: 'claude',
    available: true,
    version: '1.0.0',
    models: [{ id: 'sonnet', label: 'Sonnet' }],
  };
}

function baseConfig(): AppConfig {
  return {
    mode: 'daemon',
    agentId: 'claude-code',
    agentModels: { 'claude-code': { model: 'sonnet' } },
    apiProtocol: 'anthropic',
    apiProtocolConfigs: {},
    apiKey: '',
    baseUrl: '',
    model: '',
    theme: 'system',
  } as unknown as AppConfig;
}

function renderAt(path: string, overrides: Partial<React.ComponentProps<typeof EntryShell>> = {}) {
  window.history.replaceState(null, '', path);
  const props: React.ComponentProps<typeof EntryShell> = {
    skills: [],

    projects: [],

    config: baseConfig(),
    agents: [cliAgent()],
    daemonLive: true,
    onModeChange: vi.fn(),
    onAgentChange: vi.fn(),
    onAgentModelChange: vi.fn(),
    onApiProtocolChange: vi.fn(),
    onApiModelChange: vi.fn(),
    onConfigPersist: vi.fn(),
    onRefreshAgents: vi.fn(() => [cliAgent()]),
    onCreateProject: vi.fn(() => Promise.resolve(true)),
    onBeginProjectCreation: () => ({ projectId: 'optimistic-project', rollback: () => undefined }),

    onCreatePluginShareProject: vi.fn(),

    onOpenProject: vi.fn(),
    onDeleteProject: vi.fn(),
    onDuplicateProject: vi.fn(async () => {}),
    onRenameProject: vi.fn(),
    onOpenSettings: vi.fn(),
    onCompleteOnboarding: vi.fn(),
    ...overrides,
  };
  render(
    <I18nProvider initial="en">
      <EntryShell {...props} />
    </I18nProvider>,
  );
  return props;
}

async function openCardMenu(): Promise<HTMLElement> {
  const strip = await screen.findByTestId('recent-projects-strip');
  fireEvent.click(within(strip).getByRole('button', { name: 'More actions' }));
  return within(strip).getByRole('menu');
}

beforeEach(() => {
  globalThis.ResizeObserver = ResizeObserverMock as typeof ResizeObserver;

});

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
  globalThis.ResizeObserver = originalResizeObserver;

  vi.unstubAllGlobals();
});

describe('OPEND-2686 — project card menu offers Duplicate project', () => {
  it('keeps tools and the optional characters page reachable through Asset studio', async () => {
    charactersStatus.mockReturnValue({ available: true });
    renderAt('/generate');
    const nav = within(screen.getByRole('navigation', { name: 'Asset studio' }));
    expect(nav.getByRole('button', { name: 'Generate' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(nav.getByRole('button', { name: 'Tools' }));
    expect(window.location.pathname).toBe('/tools');
    expect(await screen.findByText('Tools page')).toBeTruthy();
    fireEvent.click(nav.getByRole('button', { name: 'Characters' }));
    expect(window.location.pathname).toBe('/characters');
    expect(await screen.findByText('Characters page')).toBeTruthy();
  });

  it('keeps the motion deep link under Tools and hides unavailable characters', () => {
    charactersStatus.mockReturnValue({ available: false });
    renderAt('/motion');
    const nav = within(screen.getByRole('navigation', { name: 'Asset studio' }));
    expect(nav.queryByRole('button', { name: 'Characters' })).toBeNull();
    expect(nav.getByRole('button', { name: 'Tools' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByText('Motion page')).toBeTruthy();
  });

  it('refreshes an empty library on focus and stops while Shared is open', async () => {
    const onProjectsRefresh = vi.fn(async () => {});
    await act(async () => { renderAt('/drafts', { projects: [], onProjectsRefresh }); });
    const pane = within(screen.getByTestId('entry-view-projects'));
    expect(pane.getByRole('button', { name: 'New game' })).toBeTruthy();
    expect(pane.queryByRole('searchbox')).toBeNull();
    onProjectsRefresh.mockClear();
    await act(async () => { fireEvent.focus(window); });
    expect(onProjectsRefresh).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.click(pane.getByText('Shared')); });
    await act(async () => { fireEvent.focus(window); });
    expect(onProjectsRefresh).toHaveBeenCalledOnce();
  });

  it.each(['/drafts', '/projects'])('shows one local catalogue and a Shared destination at %s', path => {
    renderAt(path, { projects: [localProject] });
    const pane = screen.getByTestId('entry-view-projects');
    expect(within(pane).getByTestId('recent-projects-strip')).toBeTruthy();
    expect(within(pane).queryByTestId('designs-view-kanban')).toBeNull();
    fireEvent.click(within(pane).getByText('Shared'));
    expect(window.location.pathname).toBe('/game-hub');
    fireEvent.click(screen.getByText('Local games'));
    expect(window.location.pathname).toBe('/drafts');
  });

  const localProject: Project = {
    id: 'local-project',
    name: 'Local project',
    skillId: null,
    createdAt: 1,
    updatedAt: 1,
  };

  it('lists Rename / Duplicate project / Delete on a Personal projects card and hands the id to the shell', async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ context: null, projects: [], plugins: [] })) as typeof fetch;
    const props = renderAt('/drafts', { projects: [localProject] });

    const menu = await openCardMenu();
    expect(within(menu).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(
      ['Rename', 'Duplicate project', 'Delete'],
    );

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Duplicate project' }));
    expect(props.onDuplicateProject).toHaveBeenCalledWith('local-project');
  });
});
