// @vitest-environment jsdom

// The plan is written in most turns. Its events reach the plan and the file list, and never
// restart the game the user is playing. A stage started in a new conversation begins with the
// message that names it, and takes the user's queued messages along.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';
import { useIframeKeepAlivePool } from '../../src/components/IframeKeepAlivePool';
import type { ShowAi } from '../../src/components/game/GameMark';
import { STAGE_ATTACHMENT_EVENT } from '../../src/runtime/chat/project-file-reference';
import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  Project,
  SkillSummary,
} from '../../src/types';
import {
  CONVERSATIONS_CHANGED_EVENT,
  createConversation,
  deleteConversation,
  listConversations,
  listMessages,
  loadTabs,
} from '../../src/state/projects';
import {
  getHtmlSourceSnapshot,
  setHtmlSourceSnapshot,
} from '../../src/components/html-source-snapshot-cache';
import { navigate } from '../../src/router';
import { refreshGamePlan } from '../../src/components/game-plan/useGamePlan';
import { CHECKPOINTS_CHANGED, checkpointsChanged } from '../../src/components/checkpoints/client';
import { PROJECT_FILE_CHANGED } from '../../src/components/changes/client';
import { resetProjectRunStatusStore } from '../../src/hooks/useProjectRunStatuses';
import { useProjectFileEvents, type ProjectEvent } from '../../src/providers/project-events';
import { RUNS_CHANGED_EVENT, fetchChatRunStatus, reattachDaemonRun, streamViaDaemon } from '../../src/providers/daemon';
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
    deleteConversation: vi.fn(),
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
  ChatPane: (props: { messages: ChatMessage[]; composerDraftSignal?: unknown; chatLogTray?: ReactNode }) => {
    chatPaneSpy(props);
    return <div data-testid="chat-pane">{props.chatLogTray}</div>;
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

interface ViewOptions { config?: AppConfig; agents?: AgentInfo[]; onOpenSettings?: () => void }

function projectView(over: ViewOptions = {}) {
  return (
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
    />
  );
}
const renderProjectView = (over: ViewOptions = {}) => render(projectView(over));

const file = (name: string, mtime: number): ProjectFile => ({
  name, path: name, type: 'file', size: 10, mtime, kind: name.endsWith('.html') ? 'html' : 'text', mime: 'text/plain',
});
const PLAN = 'openpixo-plan.md';

const workspace = () => fileWorkspaceSpy.mock.calls.at(-1)![0] as { files: ProjectFile[]; filesRefreshKey: number; gamePlanApproved: boolean; onPlanGoOn?: (newStage: boolean) => Promise<void>; onPlanAsk?: (message: string) => void | Promise<void>; onShowAi?: ShowAi };
const chat = () => chatPaneSpy.mock.calls.at(-1)![0] as {
  messages: ChatMessage[]; composerDraftSignal?: unknown; activeConversationId: string | null; streaming: boolean;
  queuedItems: Array<{ id: string }>; queueHold: string | null; onStartNextStageConversation?: (note?: string) => Promise<boolean>;
  onSend: (prompt: string, attachments: []) => Promise<unknown>; onSendQueuedNow: (id: string) => void; onSelectConversation: (id: string) => void;
  onNewConversation: () => void; onDeleteConversation: (id: string) => Promise<void>; onForkFromMessage: (message: ChatMessage) => Promise<void>;
};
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
    await act(async () => { await workspace().onPlanGoOn!(false); });
    await waitFor(() => expect(chat().messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['gamePlan.goOn']));
    expect(chat().composerDraftSignal).toBeUndefined();
  });

  it('sends what the plan page asks for in the chat', async () => {
    cleanup();
    renderProjectView({ config: { ...config, mode: 'daemon', agentId: 'codex' }, agents: [{ id: 'codex', name: 'Codex', available: true } as AgentInfo] });
    await waitFor(() => expect(workspace().onPlanAsk).toBeTypeOf('function'));
    await act(async () => { await workspace().onPlanAsk!('Add the wall.'); });
    await waitFor(() => expect(chat().messages.filter((message) => message.role === 'user').map((message) => message.content)).toEqual(['Add the wall.']));
  });

  // From the 游戏 page. What the user was writing in the message box is not touched.
  it('sends a picture of the game with its words, and hands both to the message box when nobody can take them', async () => {
    const marked = [{ path: 'marked-game-20261230-141502.png', name: 'marked-game-20261230-141502.png', kind: 'image' as const, size: 3 }];
    const handed: unknown[] = [], hear = (event: Event) => handed.push((event as CustomEvent).detail);
    window.addEventListener(STAGE_ATTACHMENT_EVENT, hear);
    try {
      cleanup();
      renderProjectView({ config: { ...config, mode: 'daemon', agentId: 'codex' }, agents: [{ id: 'codex', name: 'Codex', available: true } as AgentInfo] });
      await waitFor(() => expect(workspace().onPlanAsk).toBeTypeOf('function'));
      await act(async () => { await workspace().onShowAi!('Lower.', marked); });
      await waitFor(() => expect(chat().messages.filter((message) => message.role === 'user')).toEqual([expect.objectContaining({ content: 'Lower.', attachments: marked })]));
      expect(handed).toEqual([]);
      cleanup();
      renderProjectView({ config: { ...config, mode: 'daemon' } });
      await waitFor(() => expect(workspace().onShowAi).toBeTypeOf('function'));
      await act(async () => { await workspace().onShowAi!('Lower.', marked); });
      expect(handed).toEqual([{ attachments: marked, prompt: 'Lower.', revealChat: true }]);
      expect(chat().composerDraftSignal).toBeUndefined();
    } finally { window.removeEventListener(STAGE_ATTACHMENT_EVENT, hear); }
  });

  it('builds a stage that has not begun in a conversation of its own, with what was written beside "go on"', async () => {
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).endsWith('/next-stage-conversation')
      ? { conversation: { ...conversation, id: 'conv-2', title: 'Stage 2' }, firstMessage: 'Build stage 2.', stage: 2, total: 3 } : {})));
    try {
      const codex = { config: { ...config, mode: 'daemon' as const, agentId: 'codex' }, agents: [{ id: 'codex', name: 'Codex', available: true } as AgentInfo] };
      renderProjectView(codex);
      await waitFor(() => expect(workspace().onPlanGoOn).toBeTypeOf('function'));
      await act(async () => { await workspace().onPlanGoOn!(true); });
      await waitFor(() => expect(chat().activeConversationId).toBe('conv-2'));
      const said = () => chat().messages.filter((message) => message.role === 'user').map((message) => message.content);
      await waitFor(() => expect(said()).toEqual(['Build stage 2.']));
      cleanup();
      renderProjectView(codex);
      await waitFor(() => expect(chat().activeConversationId).toBe('conv-1'));
      await act(async () => { await chat().onStartNextStageConversation!('More wind.'); });
      await waitFor(() => expect(said()).toEqual(['Build stage 2.\n\nMore wind.']));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves "go on" in the message box when no agent can take it yet', async () => {
    cleanup();
    const onOpenSettings = vi.fn();
    renderProjectView({ config: { ...config, mode: 'daemon' }, onOpenSettings });
    await waitFor(() => expect(workspace().onPlanGoOn).toBeTypeOf('function'));
    await act(async () => { await workspace().onPlanGoOn!(false); });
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

describe('messages the user queued before a stage starts in a new conversation', () => {
  const STORE = `pixo:chat-queued-sends:${project.id}:v1`;
  const CODEX: ViewOptions = {
    config: { ...config, mode: 'daemon', agentId: 'codex' },
    agents: [{ id: 'codex', name: 'Codex', available: true } as AgentInfo],
  };
  const row = (id: string, conversationId: string, extra: object = {}) => ({ id, conversationId, prompt: `words of ${id}`, attachments: [], createdAt: 1, ...extra });
  const inOldChat = [
    row('a', 'conv-1', { attachments: [{ path: 'boat.png', name: 'boat.png', kind: 'image' }], meta: { skillIds: ['pixel'] }, answersReplyId: 'last' }),
    row('elsewhere', 'conv-9'),
    row('b', 'conv-1'),
  ];
  const inNewChat = [
    row('a', 'conv-2', { attachments: [{ path: 'boat.png', name: 'boat.png', kind: 'image' }], meta: { skillIds: ['pixel'] } }),
    row('elsewhere', 'conv-9'),
    row('b', 'conv-2'),
  ];
  const stored = () => JSON.parse(window.localStorage.getItem(STORE) ?? '[]') as unknown[];
  const sent = () => vi.mocked(streamViaDaemon).mock.calls.map(([call]) => [call.conversationId, call.history.at(-1)?.content]);
  const pause = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  const last = (runStatus: ChatMessage['runStatus']): ChatMessage[] => [
    { id: 'ask', role: 'user', content: 'go on', createdAt: 1 },
    { id: 'last', role: 'assistant', content: 'Half of it', createdAt: 2, startedAt: 2, runId: 'run-0', runStatus, ...(runStatus === 'running' ? {} : { endedAt: 3 }) },
  ];

  beforeEach(() => {
    window.localStorage.setItem(STORE, JSON.stringify(inOldChat));
    mockedUseIframeKeepAlivePool.mockReturnValue({
      attach: vi.fn(), release: vi.fn(), evict: vi.fn(), evictProject: evictProjectMock, evictMatching: vi.fn(),
      subscribe: vi.fn(() => () => {}), revision: vi.fn(() => 0),
    });
    mockedListConversations.mockResolvedValue([conversation]);
    mockedListMessages.mockImplementation(async (_project, id) => (id === 'conv-1' ? last('canceled') : []));
    mockedLoadTabs.mockResolvedValue({ tabs: [], active: null });
    vi.mocked(fetchProjectFiles).mockResolvedValue([]);
    vi.mocked(streamViaDaemon).mockImplementation(async (call) => { call.onRunCreated?.(`run-${sent().length}`); });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).endsWith('/next-stage-conversation')
      ? { conversation: { ...conversation, id: 'conv-2', title: 'Stage 1' }, firstMessage: 'Build stage 1.', stage: 1, total: 3 } : {})));
  });
  afterEach(() => { cleanup(); window.localStorage.clear(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

  async function startTheStage(options: ViewOptions) {
    const page = renderProjectView(options);
    await waitFor(() => expect(chat().messages).toHaveLength(2));
    expect(chat().queuedItems.map((item) => item.id)).toEqual(['a', 'b']);
    await act(async () => { await chat().onStartNextStageConversation!(); });
    await pause();
    expect(chat().activeConversationId).toBe('conv-2');
    return page;
  }
  async function finishTheTurn() {
    const call = vi.mocked(streamViaDaemon).mock.calls.at(-1)![0];
    await act(async () => { call.handlers.onDelta('Built.'); call.onRunStatus?.('succeeded'); call.handlers.onDone(''); });
    await pause();
  }

  it('come along and go out one by one after the message that starts the stage', async () => {
    await startTheStage(CODEX);
    expect(sent()).toEqual([['conv-2', 'Build stage 1.']]);
    expect(stored()).toEqual(inNewChat);
    expect(chat().composerDraftSignal).toBeUndefined();
    // Not even for a moment does the new chat say that its last turn did not finish.
    expect(chatPaneSpy.mock.calls.filter(([props]) => props.activeConversationId === 'conv-2' && props.queueHold !== null)).toEqual([]);
    await finishTheTurn();
    expect(sent().slice(1)).toEqual([['conv-2', 'words of a']]);
    await finishTheTurn();
    expect(sent().slice(2)).toEqual([['conv-2', 'words of b']]);
    await finishTheTurn();
    expect(sent()).toHaveLength(3);
    expect(stored()).toEqual([row('elsewhere', 'conv-9')]);
  });

  it.each([
    ['no agent is chosen', { config: { ...config, mode: 'daemon' } }],
    ['the own API key is not set up', { config }],
  ] as Array<[string, ViewOptions]>)('wait behind that message, which goes to the message box, when %s', async (_name, blocked) => {
    const onOpenSettings = vi.fn();
    await startTheStage({ ...blocked, onOpenSettings });
    expect(onOpenSettings).toHaveBeenCalledWith('execution', { modal: true });
    expect(chat().composerDraftSignal).toMatchObject({ text: 'Build stage 1.', onlyWhenEmpty: true });
    expect(chat().messages).toEqual([]);
    expect(chat().queueHold).toBe('unfinished');
    expect(sent()).toEqual([]);
    expect(stored()).toEqual(inNewChat);

    // They still wait after a restart, until the user has sent the first message.
    cleanup();
    mockedListConversations.mockResolvedValue([{ ...conversation, id: 'conv-2', title: 'Stage 1' }, conversation]);
    renderProjectView(CODEX);
    await waitFor(() => expect(chat().queueHold).toBe('unfinished'));
    await pause();
    expect(sent()).toEqual([]);
    await act(async () => { await chat().onSend('Build stage 1.', []); });
    await finishTheTurn();
    expect(sent()).toEqual([['conv-2', 'Build stage 1.'], ['conv-2', 'words of a']]);
  });

  it('do not overtake that message when one of them had just been picked to go out', async () => {
    mockedListMessages.mockImplementation(async (_project, id) => (id === 'conv-1' ? last('running') : []));
    vi.mocked(fetchChatRunStatus).mockResolvedValue({ id: 'run-0', status: 'running', createdAt: 1, updatedAt: 1, exitCode: null, signal: null } as never);
    vi.mocked(reattachDaemonRun).mockImplementation(() => new Promise(() => {}));
    const page = renderProjectView();
    await waitFor(() => expect(chat().streaming).toBe(true));
    // It stops the turn and stays the row to go out, because no key is set up.
    await act(async () => { chat().onSendQueuedNow('b'); });
    await pause();
    await act(async () => { await chat().onStartNextStageConversation!(); });
    await pause();
    page.rerender(projectView(CODEX));
    await pause();
    expect(chat()).toMatchObject({ activeConversationId: 'conv-2', queueHold: 'unfinished' });
    expect(chat().queuedItems.map((item) => item.id)).toEqual(['b', 'a']);
    expect(sent()).toEqual([]);
  });

  it('still wait after a reload when that message could not be sent', async () => {
    window.localStorage.setItem(STORE, JSON.stringify(inNewChat));
    mockedListConversations.mockResolvedValue([{ ...conversation, id: 'conv-2', title: 'Stage 1' }, conversation]);
    mockedListMessages.mockImplementation(async (_project, id) => (id === 'conv-2' ? [{ id: 'first', role: 'user', content: 'Build stage 1.', createdAt: 5 }] : last('succeeded')));
    renderProjectView(CODEX);
    await waitFor(() => expect(chat().messages).toHaveLength(1));
    await pause();
    expect(chat().queueHold).toBe('unfinished');
    expect(sent()).toEqual([]);
  });

  it('are left alone when the user has left the game before the new chat was there', async () => {
    let open!: () => void;
    const opened = new Promise<void>((done) => { open = done; });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (...request) => {
      if (String(request[0]).endsWith('/next-stage-conversation')) await opened;
      return await answer(...request);
    });
    const page = renderProjectView(CODEX);
    await waitFor(() => expect(chat().messages).toHaveLength(2));
    let started!: Promise<boolean>;
    act(() => { started = chat().onStartNextStageConversation!(); });
    page.unmount();
    // Opened again meanwhile, the game has sent the first one.
    window.localStorage.setItem(STORE, JSON.stringify(inOldChat.slice(1)));
    vi.mocked(navigate).mockClear();
    const listed = vi.fn();
    window.addEventListener(CONVERSATIONS_CHANGED_EVENT, listed);
    open();
    expect(await started).toBe(true);
    window.removeEventListener(CONVERSATIONS_CHANGED_EVENT, listed);
    expect(stored()).toEqual(inOldChat.slice(1));
    // The user stays where they are, and finds the message of the stage in the box of its chat.
    expect(navigate).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('pixo:chat-composer:draft:project-1:conv-2')).toBe('Build stage 1.');
    expect(listed.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([{ projectId: project.id }]);
  });

  // The window opens a fresh look by itself when a stage is done. What the user wrote back here had put a second agent on the same files (2026-12-31).
  describe('under a finished stage, while another chat works on the game', () => {
    let look: 'running' | 'succeeded';
    const stage = (): ChatMessage[] => last('succeeded').map((message) => (message.id === 'last' ? { ...message, content: 'Stage 1 of 3: Run\nThe hero runs.\nStage complete.' } : message));
    beforeEach(() => {
      window.localStorage.clear();
      resetProjectRunStatusStore();
      look = 'running';
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(String(input).startsWith('/api/runs?')
        ? { runs: [{ id: 'run-look', projectId: project.id, conversationId: 'conv-look', status: look, createdAt: 9, updatedAt: 9 }] } : {})));
    });
    afterEach(resetProjectRunStatusStore);

    async function write() {
      mockedListMessages.mockResolvedValue(stage());
      renderProjectView(CODEX);
      await waitFor(() => expect(chat().queueHold).toBe('elsewhere'));
      await act(async () => { await chat().onSend('Make the jump higher', []); });
      await pause();
      expect(sent()).toEqual([]);
      expect(chat().queuedItems).toHaveLength(1);
    }

    it('wait, and go out when that chat is done', async () => {
      await write();
      look = 'succeeded';
      await act(async () => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
      await waitFor(() => expect(sent()).toEqual([['conv-1', 'Make the jump higher']]));
      expect(chat().queuedItems).toEqual([]);
    });

    it('go out at once when the user says so', async () => {
      await write();
      await act(async () => { chat().onSendQueuedNow(chat().queuedItems[0]!.id); });
      await pause();
      expect(sent()).toEqual([['conv-1', 'Make the jump higher']]);
    });

    it('do not wait in a chat that has built no stage', async () => {
      mockedListMessages.mockResolvedValue(last('succeeded'));
      renderProjectView(CODEX);
      await waitFor(() => expect(chat().messages).toHaveLength(2));
      await pause();
      await act(async () => { await chat().onSend('What does the hero do?', []); });
      await pause();
      expect(sent()).toEqual([['conv-1', 'What does the hero do?']]);
    });
  });

  // The message box of the next chat is a new one, and would take the text again.
  it.each<[string, string, () => unknown]>([
    ['another chat', 'conv-1', () => chat().onSelectConversation('conv-1')],
    ['a new chat', 'conv-3', () => chat().onNewConversation()],
    ['a chat forked from a reply', 'conv-3', () => chat().onForkFromMessage(chat().messages.at(-1)!)],
    ['the chat left after deleting this one', 'conv-1', () => chat().onDeleteConversation('conv-2')],
  ])('leave the message of the stage in its own chat: not in %s', async (_name, next, leave) => {
    vi.mocked(createConversation).mockResolvedValue({ ...conversation, id: 'conv-3' });
    vi.mocked(deleteConversation).mockResolvedValue(true);
    const page = await startTheStage({ config });
    expect(chat().composerDraftSignal).toBeDefined();
    page.rerender(projectView(CODEX));
    await act(async () => { await chat().onSend('Build stage 1.', []); });
    await finishTheTurn();
    await act(async () => { await leave(); });
    await waitFor(() => expect(chat().activeConversationId).toBe(next));
    expect(chatPaneSpy.mock.calls.filter(([props]) => props.activeConversationId === next && props.composerDraftSignal)).toEqual([]);
  });
});

describe('/undo in the message box', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it('takes back what the last reply did, and says so', async () => {
    mockedUseIframeKeepAlivePool.mockReturnValue({
      attach: vi.fn(), release: vi.fn(), evict: vi.fn(), evictProject: evictProjectMock, evictMatching: vi.fn(),
      subscribe: vi.fn(() => () => {}), revision: vi.fn(() => 0),
    });
    mockedListConversations.mockResolvedValue([conversation]);
    mockedLoadTabs.mockResolvedValue({ tabs: [], active: null });
    vi.mocked(fetchProjectFiles).mockResolvedValue([]);
    mockedListMessages.mockResolvedValue([
      { id: 'ask', role: 'user', content: 'Go', createdAt: 1 },
      { id: 'reply', role: 'assistant', content: 'Done', runId: 'run-1', runStatus: 'succeeded', createdAt: 2, events: [] },
    ] as ChatMessage[]);
    const files = [{ path: 'player.gd', status: 'modified' }];
    const checkpoint = { id: 'cp-1', runId: 'run-1', conversationId: conversation.id, createdAt: '2026-10-30T12:00:00Z', completedAt: '2026-10-30T12:01:00Z',
      kind: 'run', summary: 'Go', changedFileCount: 0, runChanges: files, unknownChanges: [] };
    const asked: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/restore')) {
        asked.push(JSON.parse(String(init!.body)));
        return Response.json({ checkpoint, backupCheckpoint: checkpoint, restoredFiles: files, keptFiles: [] });
      }
      if (url.endsWith('/checkpoints')) return Response.json({ status: 'available', checkpoints: [checkpoint], busy: false });
      return Response.json(url.includes('/checkpoints/cp-1') ? { checkpoint, currentChanges: files, busy: false, scope: 'run', keptFiles: [] } : {});
    }));
    checkpointsChanged(project.id);
    renderProjectView();
    const undo = () => (chatPaneSpy.mock.calls.at(-1)![0] as { composerSlashActions: { id: string; run: () => void }[] }).composerSlashActions.find((action) => action.id === 'undo');
    await waitFor(() => expect(undo()).toBeDefined());
    act(() => undo()!.run());
    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByText('player.gd');
    fireEvent.click(within(dialog).getByText('checkpoint.undoConfirm'));
    await within(screen.getByTestId('chat-pane')).findByText('panel.changes.restored');
    expect(asked).toEqual([{ confirmed: true, scope: 'run' }]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});
