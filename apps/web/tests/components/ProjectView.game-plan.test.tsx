// @vitest-environment jsdom

// The plan is written in most turns. Its events reach the plan and the file list, and never
// restart the game the user is playing.
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';
import { useIframeKeepAlivePool } from '../../src/components/IframeKeepAlivePool';
import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  Project,
  SkillSummary,
} from '../../src/types';
import {
  createConversation,
  listConversations,
  listMessages,
  loadTabs,
} from '../../src/state/projects';
import {
  getHtmlSourceSnapshot,
  setHtmlSourceSnapshot,
} from '../../src/components/html-source-snapshot-cache';
import { refreshGamePlan } from '../../src/components/game-plan/useGamePlan';
import { CHECKPOINTS_CHANGED } from '../../src/components/checkpoints/client';
import { PROJECT_FILE_CHANGED } from '../../src/components/changes/client';
import { useProjectFileEvents, type ProjectEvent } from '../../src/providers/project-events';
import { streamViaDaemon } from '../../src/providers/daemon';
import { fetchProjectFiles } from '../../src/providers/registry';
import type { ProjectFile } from '../../src/types';

const evictProjectMock = vi.fn();
const fileWorkspaceSpy = vi.hoisted(() => vi.fn());
const chatPaneSpy = vi.hoisted(() => vi.fn());

vi.mock('../../src/i18n', () => ({
  useT: () => (key: string) => key,
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en',
    setLocale: () => {},
  }),
}));

vi.mock('../../src/router', () => ({
  navigate: vi.fn(),
}));

vi.mock('../../src/components/IframeKeepAlivePool', async () => {
  const actual = await vi.importActual<typeof import('../../src/components/IframeKeepAlivePool')>(
    '../../src/components/IframeKeepAlivePool',
  );
  return {
    ...actual,
    useIframeKeepAlivePool: vi.fn(),
  };
});

vi.mock('../../src/providers/daemon', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/providers/daemon')>()),
  fetchChatRunStatus: vi.fn(),
  listActiveChatRuns: vi.fn().mockResolvedValue([]),
  listProjectRuns: vi.fn().mockResolvedValue([]),
  publishDaemonRunFinishedEvent: vi.fn(),
  reattachDaemonRun: vi.fn(),
  streamViaDaemon: vi.fn(),
}));

vi.mock('../../src/providers/project-events', () => ({
  useProjectFileEvents: vi.fn(),
}));

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>(
    '../../src/providers/registry',
  );
  return {
    ...actual,
    fetchProjectFiles: vi.fn().mockResolvedValue([]),
    fetchSkill: vi.fn(),
    writeProjectTextFile: vi.fn(),
  };
});

vi.mock('../../src/state/projects', async () => {
  const actual = await vi.importActual<typeof import('../../src/state/projects')>(
    '../../src/state/projects',
  );
  return {
    ...actual,
    createConversation: vi.fn(),
    listConversations: vi.fn(),
    listMessages: vi.fn(),
    loadTabs: vi.fn(),
    patchConversation: vi.fn(),
    patchProject: vi.fn(),
    saveMessage: vi.fn(),
    saveTabs: vi.fn(),
  };
});

vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));

vi.mock('../../src/components/FileWorkspace', () => ({
  FileWorkspace: (props: { files: ProjectFile[]; filesRefreshKey: number; gamePlanApproved: boolean }) => {
    fileWorkspaceSpy(props);
    return <div data-testid="file-workspace" />;
  },
}));

vi.mock('../../src/components/game-plan/useGamePlan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/components/game-plan/useGamePlan')>()),
  refreshGamePlan: vi.fn(),
}));

vi.mock('../../src/components/Loading', () => ({
  CenteredLoader: () => <div data-testid="loader" />,
}));

vi.mock('../../src/components/ChatPane', () => ({
  ChatPane: (props: { messages: ChatMessage[]; composerDraftSignal?: unknown }) => {
    chatPaneSpy(props);
    return <div data-testid="chat-pane" />;
  },
}));

const mockedUseIframeKeepAlivePool = vi.mocked(useIframeKeepAlivePool);
const mockedListConversations = vi.mocked(listConversations);
const mockedCreateConversation = vi.mocked(createConversation);
const mockedListMessages = vi.mocked(listMessages);
const mockedLoadTabs = vi.mocked(loadTabs);

const config: AppConfig = {
  mode: 'api',
  apiKey: '',
  baseUrl: '',
  model: '',
  agentId: null,
  skillId: null,
};

const project: Project = {
  id: 'project-1',
  name: 'Project 1',
  skillId: null,
  createdAt: 1,
  updatedAt: 1,
  metadata: { kind: 'prototype', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2 } },
};

const conversation: Conversation = {
  id: 'conv-1',
  projectId: project.id,
  title: null,
  createdAt: 1,
  updatedAt: 1,
};

function renderProjectView(over: { config?: AppConfig; agents?: AgentInfo[]; onOpenSettings?: () => void } = {}) {
  return render(
    <ProjectView
      project={project}
      routeFileName={null}
      config={over.config ?? config}
      agents={over.agents ?? []}
      skills={[] as SkillSummary[]}
      designTemplates={[] as SkillSummary[]}
      daemonLive
      onModeChange={vi.fn()}
      onAgentChange={vi.fn()}
      onAgentModelChange={vi.fn()}
      onRefreshAgents={vi.fn()}
      onOpenSettings={over.onOpenSettings ?? vi.fn()}
      onBack={vi.fn()}
      onClearPendingPrompt={vi.fn()}
      onTouchProject={vi.fn()}
      onProjectChange={vi.fn()}
      onProjectsRefresh={vi.fn()}
    />,
  );
}

const file = (name: string, mtime: number): ProjectFile => ({
  name, path: name, type: 'file', size: 10, mtime, kind: name.endsWith('.html') ? 'html' : 'text', mime: 'text/plain',
});
const PLAN = 'openpixo-plan.md';

const workspace = () => fileWorkspaceSpy.mock.calls.at(-1)![0] as { files: ProjectFile[]; filesRefreshKey: number; gamePlanApproved: boolean; onPlanGoOn?: () => Promise<void> };
const chat = () => chatPaneSpy.mock.calls.at(-1)![0] as { messages: ChatMessage[]; composerDraftSignal?: unknown; activeConversationId: string | null; onStartNextStageConversation?: () => Promise<boolean> };
const events = () => vi.mocked(useProjectFileEvents).mock.calls.at(-1)! as [string, boolean, (event: ProjectEvent) => void, { onReady: () => void }];
const send = (event: ProjectEvent) => act(async () => { events()[2](event); });
/** Longer than the wait that folds a burst of file events into one refresh. */
const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 320)); });

describe('the plan and the game the user is playing', () => {
  beforeEach(async () => {
    mockedUseIframeKeepAlivePool.mockReturnValue({
      attach: vi.fn(), release: vi.fn(), evict: vi.fn(), evictProject: evictProjectMock, evictMatching: vi.fn(),
      subscribe: vi.fn(() => () => {}), revision: vi.fn(() => 0),
    });
    mockedListConversations.mockResolvedValue([conversation]);
    mockedCreateConversation.mockResolvedValue(conversation);
    mockedListMessages.mockResolvedValue([]);
    mockedLoadTabs.mockResolvedValue({ tabs: [], active: null });
    vi.mocked(fetchProjectFiles).mockResolvedValue([file('index.html', 1), file(PLAN, 1)]);
    renderProjectView();
    await waitFor(() => expect(workspace().files).toHaveLength(2));
    setHtmlSourceSnapshot({ authorizationScopeKey: 'local', projectId: project.id, fileName: 'index.html', refreshKey: '1:1:0', source: '<html>running</html>' });
    evictProjectMock.mockClear();
    vi.mocked(refreshGamePlan).mockClear();
    vi.mocked(fetchProjectFiles).mockClear();
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  const snapshot = () => getHtmlSourceSnapshot('local', project.id, 'index.html', '1:1:0');

  it('tells the panel that the plan was approved', () => {
    expect(workspace().gamePlanApproved).toBe(true);
  });

  it('says "go on" in the chat for the user', async () => {
    cleanup();
    renderProjectView({ config: { ...config, mode: 'daemon', agentId: 'codex' }, agents: [{ id: 'codex', name: 'Codex', available: true } as AgentInfo] });
    await waitFor(() => expect(workspace().onPlanGoOn).toBeTypeOf('function'));
    await act(async () => { await workspace().onPlanGoOn!(); });
    await waitFor(() => expect(chat().messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['gamePlan.goOn']));
    expect(chat().composerDraftSignal).toBeUndefined();
  });

  it('leaves "go on" in the message box when no agent can take it yet', async () => {
    cleanup();
    const onOpenSettings = vi.fn();
    renderProjectView({ config: { ...config, mode: 'daemon' }, onOpenSettings });
    await waitFor(() => expect(workspace().onPlanGoOn).toBeTypeOf('function'));
    await act(async () => { await workspace().onPlanGoOn!(); });
    expect(onOpenSettings).toHaveBeenCalledWith('execution', { modal: true });
    expect(chat().composerDraftSignal).toMatchObject({ text: 'gamePlan.goOn', onlyWhenEmpty: true });
    expect(chat().messages).toEqual([]);
  });

  it('opens the next stage with the agent that worked on this game, not the one picked elsewhere since', async () => {
    cleanup();
    mockedListConversations.mockResolvedValue([{ ...conversation, latestRunAgentId: 'antigravity' }]);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).endsWith('/next-stage-conversation')
      ? { conversation: { ...conversation, id: 'conv-2', title: 'Stage 2' }, firstMessage: 'Build stage 2.', stage: 2, total: 3 } : {})));
    try {
      renderProjectView({
        config: { ...config, mode: 'daemon', agentId: 'codex' },
        agents: [{ id: 'codex', name: 'Codex', available: true }, { id: 'antigravity', name: 'Antigravity', available: true }] as AgentInfo[],
      });
      await waitFor(() => expect(chat().activeConversationId).toBe('conv-1'));
      await act(async () => { await chat().onStartNextStageConversation!(); });
      await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
      expect(vi.mocked(streamViaDaemon).mock.calls[0]![0]).toMatchObject({ conversationId: 'conv-2', agentId: 'antigravity' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('has no "go on" while an art card waits in the chat', async () => {
    cleanup();
    mockedListMessages.mockResolvedValue([
      { id: 'ask', role: 'user', content: 'go on', createdAt: 1 },
      { id: 'card', role: 'assistant', content: '<art-request credits="12">\n- Rain\n</art-request>', createdAt: 2, startedAt: 2, endedAt: 3, runId: 'run-1', runStatus: 'succeeded' },
    ]);
    renderProjectView();
    await waitFor(() => expect(chat().messages).toHaveLength(2));
    expect(workspace().gamePlanApproved).toBe(true);
    expect(workspace().onPlanGoOn).toBeUndefined();
  });

  it('reads the plan again when it moved on, and leaves files and previews alone', async () => {
    const before = workspace().filesRefreshKey;
    await send({ type: 'game-plan-changed', projectId: project.id, at: 1 });
    await send({ type: 'game-plan-changed', projectId: 'another-game', at: 1 });
    await settle();
    expect(vi.mocked(refreshGamePlan).mock.calls).toEqual([[project.id]]);
    expect(fetchProjectFiles).not.toHaveBeenCalled();
    expect(evictProjectMock).not.toHaveBeenCalled();
    expect(workspace().filesRefreshKey).toBe(before);
  });

  it('lists a changed plan file without reloading the game', async () => {
    const before = workspace().filesRefreshKey;
    vi.mocked(fetchProjectFiles).mockResolvedValue([file('index.html', 1), file(PLAN, 9)]);
    await send({ type: 'file-changed', path: PLAN, kind: 'unlink' });
    await send({ type: 'file-changed', path: PLAN, kind: 'add' });
    await settle();
    expect(refreshGamePlan).toHaveBeenCalledWith(project.id);
    // A write that replaces the file is one refresh, so the file never vanishes in between.
    expect(fetchProjectFiles).toHaveBeenCalledTimes(1);
    expect(workspace().files.find((item) => item.name === PLAN)?.mtime).toBe(9);
    expect(workspace().filesRefreshKey).toBe(before);
    expect(evictProjectMock).not.toHaveBeenCalled();
    expect(snapshot()).toBeTruthy();
  });

  it('passes the daemon’s word on undo points and changed files to the views that show them', async () => {
    const seen: unknown[] = [];
    const note = (event: Event) => seen.push([event.type, (event as CustomEvent).detail]);
    for (const type of [CHECKPOINTS_CHANGED, PROJECT_FILE_CHANGED]) window.addEventListener(type, note);
    try {
      await send({ type: 'checkpoints-changed', projectId: project.id, at: 1 });
      await send({ type: 'checkpoints-changed', projectId: 'another-game', at: 1 });
      await send({ type: 'file-changed', path: 'src/hero.ts', kind: 'add' });
      await send({ type: 'file-changed', path: PLAN, kind: 'change' });
    } finally { for (const type of [CHECKPOINTS_CHANGED, PROJECT_FILE_CHANGED]) window.removeEventListener(type, note); }
    // The plan is no part of what a run changed: its own view says what moved.
    expect(seen).toEqual([
      [CHECKPOINTS_CHANGED, { projectId: project.id }],
      [PROJECT_FILE_CHANGED, { projectId: project.id, path: 'src/hero.ts', kind: 'add' }],
    ]);
  });

  it('still reloads the game for any other file', async () => {
    const before = workspace().filesRefreshKey;
    await send({ type: 'file-changed', path: 'index.html', kind: 'change' });
    expect(evictProjectMock).toHaveBeenCalledWith(project.id);
    await waitFor(() => expect(workspace().filesRefreshKey).toBe(before + 1));
    expect(snapshot()).toBeNull();
    expect(refreshGamePlan).not.toHaveBeenCalled();
  });

  it.each([
    ['only the plan file', file('index.html', 1), file(PLAN, 9), 0],
    ['the game', file('index.html', 9), file(PLAN, 1), 1],
  ])('catches up on %s once the event stream is ready', async (_name, page, plan, reloads) => {
    const before = workspace().filesRefreshKey;
    vi.mocked(fetchProjectFiles).mockResolvedValue([page, plan]);
    await act(async () => { events()[3].onReady(); });
    await settle();
    expect(refreshGamePlan).toHaveBeenCalledWith(project.id);
    expect(workspace().filesRefreshKey).toBe(before + reloads);
    expect(workspace().files).toEqual([page, plan]);
  });
});
