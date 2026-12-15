// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ProjectView } from '../../src/components/ProjectView';

import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  Project,
  ProjectFile,
  SkillSummary,
} from '../../src/types';
import {
  createConversation,
  listConversations,
  listMessages,
  loadTabs,
  saveMessage,
} from '../../src/state/projects';
import { fetchProjectFiles } from '../../src/providers/registry';
import { useProjectFileEvents } from '../../src/providers/project-events';
import { resetSharedCancellableGet } from '../../src/lib/shared-cancellable-get';
import {
  beginHomeAttachmentUploads,
  endHomeAttachmentUploads,
  resetHomeAttachmentUploads,
  settleHomeAttachmentUpload,
} from '../../src/state/home-attachment-handoff';

const brandBrowserBridgeMocks = vi.hoisted(() => ({
  getBrandBrowser: vi.fn(),
}));
const registryOriginals = vi.hoisted(() => ({
  fetchProjectFiles: null as null | ((
    projectId: string,
    options?: {
      signal?: AbortSignal;

      fresh?: boolean;
      requireAuthoritative?: boolean;
    },
  ) => Promise<ProjectFile[]>),
}));

const fileWorkspaceSpy = vi.hoisted(() => vi.fn());
const chatPaneSpy = vi.hoisted(() => vi.fn());
const chatPaneMounts = vi.hoisted(() => ({ count: 0 }));

type MockChatPaneProps = {
  messages?: ChatMessage[];
  sendDisabled?: boolean;
  activeConversationId?: string | null;
  initialDraft?: string;
  onBrandBrowserAssistConfirm?: (card: {
    kind: 'brand-browser-assist';
    brandId: string;
    browserTabId?: string;
    url?: string;
    reason?: string;
  }) => Promise<{ ok: boolean; action?: 'opened' | 'confirmed'; message?: string } | void>;
  onContinueBrandExtraction?: () => void;
  continueBrandExtractionBusy?: boolean;
  onContinueBrandAgentExtraction?: () => void;
  continueBrandAgentExtractionBusy?: boolean;
};

vi.mock('../../src/i18n', () => ({
  useI18n: () => ({
    locale: 'en',
    setLocale: () => undefined,
    t: (key: string) => key,
  }),
  useT: () => (key: string) => key,
}));

vi.mock('../../src/router', () => ({
  navigate: vi.fn(),
}));

vi.mock('../../src/providers/anthropic', () => ({
  streamMessage: vi.fn(),
}));

vi.mock('../../src/providers/daemon', () => ({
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



vi.mock('../../src/runtime/brand-browser-bridge', () => ({
  BRAND_BROWSER_TAB_ID: '__browser__:1',
  getBrandBrowser: brandBrowserBridgeMocks.getBrandBrowser,
}));

// ProjectView also mounts `useDesignMdState` (the Continue-in-CLI staleness
// chip), which reads the same project file list through `fetchProjectFiles` so
// the two share ONE request in the browser instead of opening two (W82). These
// cases measure ProjectView's own file reads through the mocked reader, above
// the layer where that sharing happens, so the hook is stubbed out here to keep
// the mocked call sequence describing ProjectView alone. The hook's own
// behaviour is covered by tests/hooks/useDesignMdState.test.tsx.
vi.mock('../../src/hooks/useDesignMdState', () => ({
  useDesignMdState: () => ({
    exists: false,
    generatedAt: null,
    transcriptMessageCount: null,
    currentArtifact: null,
    isStale: false,
    staleReason: null,
    loading: false,
    error: null,
    refresh: async () => {},
  }),
  computeStale: () => ({ isStale: false, staleReason: null }),
}));

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>(
    '../../src/providers/registry',
  );
  registryOriginals.fetchProjectFiles = actual.fetchProjectFiles;
  return {
    ...actual,
    deletePreviewComment: vi.fn(),
    fetchPreviewComments: vi.fn(),
    fetchProjectFiles: vi.fn(actual.fetchProjectFiles),
    fetchSkill: vi.fn(),
    getTemplate: vi.fn(),
    patchPreviewCommentStatus: vi.fn(),
    upsertPreviewComment: vi.fn(),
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
    loadTabs: vi.fn().mockResolvedValue({ tabs: [], active: null }),
    patchConversation: vi.fn(),
    patchProject: vi.fn(),
    saveMessage: vi.fn(),
    saveTabs: vi.fn(),
  };
});

vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => (
    <header>{children}</header>
  ),
}));

vi.mock('../../src/components/FileWorkspace', () => ({
  FileWorkspace: (props: {
    openRequest?: { name: string } | null;
    browserOpenRequest?: { tabId?: string; url: string; nonce: number } | null;
    onBrandExtractionStopRequest?: () => void;
    filesRefreshKey?: number;
    filesGeneration?: number;
    files?: ProjectFile[];
    onRefreshFiles?: (options?: { fresh?: boolean }) => Promise<{
      acceptedGeneration: number | null;
    }>;
  }) => {
    fileWorkspaceSpy(props);
    return <div data-testid="file-workspace" />;
  },
}));

vi.mock('../../src/components/Loading', () => ({
  CenteredLoader: () => <div data-testid="loader" />,
}));

vi.mock('../../src/components/ChatPane', async () => {
  const { useEffect } = await vi.importActual<typeof import('react')>('react');
  return {
  ChatPane: (props: MockChatPaneProps) => {
    chatPaneSpy(props);
    useEffect(() => {
      chatPaneMounts.count += 1;
    }, []);
    return (
      <>
        <div data-testid="active-conversation">{props.activeConversationId ?? ''}</div>
        <div data-testid="chat-message-content">
          {props.messages?.map((message) => message.content).join('\n') ?? ''}
        </div>
        <textarea
          data-testid="chat-composer-input"
          readOnly
          value={props.initialDraft ?? ''}
        />
      </>
    );
  },
  };
});

const mockedListConversations = vi.mocked(listConversations);
const mockedCreateConversation = vi.mocked(createConversation);
const mockedListMessages = vi.mocked(listMessages);
const mockedFetchProjectFiles = vi.mocked(fetchProjectFiles);
const mockedUseProjectFileEvents = vi.mocked(useProjectFileEvents);
const mockedSaveMessage = vi.mocked(saveMessage);

const config: AppConfig = {
  mode: 'api',
  apiProtocol: 'openai',
  apiKey: 'byok-test-key',
  baseUrl: 'https://api.openai.com/v1',
  model: 'api-model',
  agentId: null,
  skillId: null,
};

const project = (id: string, pendingPrompt?: string): Project => ({
  id,
  name: `Project ${id}`,
  skillId: null,
  createdAt: 1,
  updatedAt: 1,
  ...(pendingPrompt ? { pendingPrompt } : {}),
});

const conversation = (projectId: string): Conversation => ({
  id: `conv-${projectId}`,
  projectId,
  title: null,
  createdAt: 1,
  updatedAt: 1,
});

function projectViewElement(
  currentProject: Project,
  onClearPendingPrompt = vi.fn(),
  overrides: Partial<ComponentProps<typeof ProjectView>> = {},
) {
  return (
    <ProjectView
      project={currentProject}
      routeFileName={null}
      config={config}
      agents={[] as AgentInfo[]}
      skills={[] as SkillSummary[]}
      designTemplates={[] as SkillSummary[]}
      daemonLive
      onModeChange={vi.fn()}
      onAgentChange={vi.fn()}
      onAgentModelChange={vi.fn()}
      onRefreshAgents={vi.fn()}
      onOpenSettings={vi.fn()}
      onBack={vi.fn()}
      onClearPendingPrompt={onClearPendingPrompt}
      onTouchProject={vi.fn()}
      onProjectChange={vi.fn()}
      onProjectsRefresh={vi.fn()}
      {...overrides}
    />
  );
}

function renderProjectView(
  currentProject: Project,
  onClearPendingPrompt = vi.fn(),
  overrides: Partial<ComponentProps<typeof ProjectView>> = {},
) {
  return render(projectViewElement(currentProject, onClearPendingPrompt, overrides));
}

describe('ProjectView pending prompt seeding', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    mockedListConversations.mockImplementation(async (projectId) => [
      conversation(projectId),
    ]);
    mockedCreateConversation.mockImplementation(async (projectId) =>
      conversation(projectId),
    );
    mockedListMessages.mockResolvedValue([]);
    mockedFetchProjectFiles.mockResolvedValue([]);
    brandBrowserBridgeMocks.getBrandBrowser.mockReturnValue(null);
  });

  afterEach(() => {
    cleanup();
    resetHomeAttachmentUploads();
    resetSharedCancellableGet();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('prefills chat once when the project has a pending prompt and requests persistence clear', async () => {
    const onClearPendingPrompt = vi.fn();
    renderProjectView(project('with-prompt', 'Use this prompt'), onClearPendingPrompt);

    await waitFor(() => {
      expect(composerValue()).toBe('Use this prompt');
    });
    expect(onClearPendingPrompt).toHaveBeenCalledTimes(1);
  });

  it('commits refreshed file metadata and its generation key atomically', async () => {
    const oldFile: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    const newFile: ProjectFile = { ...oldFile, size: 120, mtime: 2_000 };
    mockedFetchProjectFiles.mockResolvedValueOnce([oldFile]);

    renderProjectView(project('atomic-files'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([oldFile]);
      expect(props?.filesRefreshKey).toBe(0);
    });

    let resolveRefresh!: (files: ProjectFile[]) => void;
    mockedFetchProjectFiles.mockImplementationOnce(() => new Promise((resolve) => {
      resolveRefresh = resolve;
    }));
    const handleProjectEvent = mockedUseProjectFileEvents.mock.calls.at(-1)?.[2] as
      | ((event: { type: 'file-changed'; path: string; kind: 'change' }) => void)
      | undefined;
    expect(handleProjectEvent).toBeTypeOf('function');
    const callsBeforeEvent = fileWorkspaceSpy.mock.calls.length;

    act(() => {
      handleProjectEvent?.({ type: 'file-changed', path: 'index.html', kind: 'change' });
    });
    await waitFor(() => expect(mockedFetchProjectFiles).toHaveBeenCalledTimes(2));

    const pendingCalls = fileWorkspaceSpy.mock.calls.slice(callsBeforeEvent);
    expect(pendingCalls.some(([props]) => (
      props.filesRefreshKey === 1 && props.files?.[0]?.mtime === oldFile.mtime
    ))).toBe(false);

    resolveRefresh([newFile]);
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.filesRefreshKey).toBe(1);
      expect(props?.files).toEqual([newFile]);
    });
  });

  it('advances the accepted file generation for a fresh same-key revalidation', async () => {
    const oldFile: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    const recreatedFile: ProjectFile = { ...oldFile, size: 120, mtime: 2_000 };
    mockedFetchProjectFiles
      .mockResolvedValueOnce([oldFile])
      .mockResolvedValueOnce([recreatedFile]);

    renderProjectView(project('same-key-generation'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([oldFile]);
      expect(props?.filesRefreshKey).toBe(0);
      expect(props?.filesGeneration).toBe(1);
    });

    const onRefreshFiles = fileWorkspaceSpy.mock.calls.at(-1)?.[0]?.onRefreshFiles;
    expect(onRefreshFiles).toBeTypeOf('function');
    let refreshResult: { acceptedGeneration: number | null } | undefined;
    await act(async () => {
      refreshResult = await onRefreshFiles?.({ fresh: true });
    });

    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([recreatedFile]);
      expect(props?.filesRefreshKey).toBe(0);
      expect(props?.filesGeneration).toBe(2);
    });
    expect(refreshResult).toEqual({ acceptedGeneration: 2 });
    expect(mockedFetchProjectFiles.mock.calls.at(-1)?.[1]?.fresh).toBe(true);
  });

  it('does not force a preview refresh when SSE-ready reconciliation finds the same files', async () => {
    const file: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    mockedFetchProjectFiles.mockResolvedValue([file]);

    renderProjectView(project('sse-ready-same-files'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([file]);
      expect(props?.filesRefreshKey).toBe(0);
    });

    const options = mockedUseProjectFileEvents.mock.calls.at(-1)?.[3];
    await act(async () => {
      options?.onReady?.();
    });

    await waitFor(() => expect(mockedFetchProjectFiles).toHaveBeenCalledTimes(2));
    const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
    expect(props?.files).toEqual([file]);
    expect(props?.filesRefreshKey).toBe(0);
    expect(mockedFetchProjectFiles.mock.calls.at(-1)?.[1]).toMatchObject({
      fresh: true,
      requireAuthoritative: true,
    });
  });

  it('refreshes the preview when SSE-ready reconciliation finds changed files', async () => {
    const oldFile: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    const changedFile: ProjectFile = {
      ...oldFile,
      size: 120,
      mtime: 2_000,
    };
    mockedFetchProjectFiles
      .mockResolvedValueOnce([oldFile])
      .mockResolvedValue([changedFile]);

    renderProjectView(project('sse-ready-changed-files'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([oldFile]);
      expect(props?.filesRefreshKey).toBe(0);
    });

    const options = mockedUseProjectFileEvents.mock.calls.at(-1)?.[3];
    await act(async () => {
      options?.onReady?.();
    });

    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([changedFile]);
      expect(props?.filesRefreshKey).toBe(1);
    });
  });

  it('does not advance the file generation when a fresh revalidation fails', async () => {
    const file: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    mockedFetchProjectFiles
      .mockResolvedValueOnce([file])
      .mockRejectedValueOnce(new Error('files unavailable'));

    renderProjectView(project('failed-generation'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([file]);
      expect(props?.filesGeneration).toBe(1);
    });

    const onRefreshFiles = fileWorkspaceSpy.mock.calls.at(-1)?.[0]?.onRefreshFiles;
    await expect(onRefreshFiles?.({ fresh: true })).resolves.toEqual({
      acceptedGeneration: null,
    });

    const finalProps = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
    expect(finalProps?.files).toEqual([file]);
    expect(finalProps?.filesRefreshKey).toBe(0);
    expect(finalProps?.filesGeneration).toBe(1);
    expect(mockedFetchProjectFiles.mock.calls.at(-1)?.[1]).toMatchObject({
      fresh: true,
      requireAuthoritative: true,
    });
  });

  it('forces a fresh project-files read when a file event races an older in-flight read', async () => {
    const oldFile: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    const newFile: ProjectFile = { ...oldFile, size: 120, mtime: 2_000 };
    const actualFetchProjectFiles = registryOriginals.fetchProjectFiles;
    if (!actualFetchProjectFiles) throw new Error('expected actual fetchProjectFiles');
    mockedFetchProjectFiles.mockImplementation(actualFetchProjectFiles);
    resetSharedCancellableGet();

    let fileReads = 0;
    let phase: 'initial' | 'older-inflight' | 'fresh' = 'initial';
    let olderInflightReads = 0;
    let resolveOlderRead!: () => void;
    const olderRead = new Promise<void>((resolve) => {
      resolveOlderRead = resolve;
    });
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string'
        ? input
        : input instanceof Request
          ? input.url
          : String(input);
      if (!url.endsWith('/api/projects/inflight-files/files')) {
        return new Response('', { status: 404 });
      }
      fileReads += 1;
      if (phase === 'older-inflight') {
        olderInflightReads += 1;
        await olderRead;
        return new Response(JSON.stringify({ files: [oldFile] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({
        files: [phase === 'fresh' ? newFile : oldFile],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }));

    renderProjectView(project('inflight-files'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([oldFile]);
      expect(props?.filesRefreshKey).toBe(0);
    });

    resetSharedCancellableGet();
    phase = 'older-inflight';
    const onRefreshFiles = fileWorkspaceSpy.mock.calls.at(-1)?.[0]?.onRefreshFiles;
    expect(onRefreshFiles).toBeTypeOf('function');
    const olderRefresh = onRefreshFiles?.();
    await waitFor(() => expect(olderInflightReads).toBe(1));

    phase = 'fresh';
    const handleProjectEvent = mockedUseProjectFileEvents.mock.calls.at(-1)?.[2] as
      | ((event: { type: 'file-changed'; path: string; kind: 'change' }) => void)
      | undefined;
    act(() => {
      handleProjectEvent?.({ type: 'file-changed', path: 'index.html', kind: 'change' });
    });

    await waitFor(() => expect(fileReads).toBeGreaterThan(olderInflightReads + 1));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([newFile]);
      expect(props?.filesRefreshKey).toBe(1);
    });

    resolveOlderRead();
    await olderRefresh;
    await Promise.resolve();
    const finalProps = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
    expect(finalProps?.files).toEqual([newFile]);
    expect(finalProps?.filesRefreshKey).toBe(1);
  });

  it('bypasses a settled project-files result still inside the shared one-second TTL', async () => {
    const oldFile: ProjectFile = {
      name: 'index.html',
      path: 'index.html',
      size: 100,
      mtime: 1_000,
      kind: 'html',
      mime: 'text/html',
    };
    const newFile: ProjectFile = { ...oldFile, size: 120, mtime: 2_000 };
    const actualFetchProjectFiles = registryOriginals.fetchProjectFiles;
    if (!actualFetchProjectFiles) throw new Error('expected actual fetchProjectFiles');
    mockedFetchProjectFiles.mockImplementation(actualFetchProjectFiles);
    resetSharedCancellableGet();

    let fileReads = 0;
    let servedFiles = [oldFile];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string'
        ? input
        : input instanceof Request
          ? input.url
          : String(input);
      if (!url.endsWith('/api/projects/settled-files/files')) {
        return new Response('', { status: 404 });
      }
      fileReads += 1;
      return new Response(JSON.stringify({ files: servedFiles }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }));

    renderProjectView(project('settled-files'));
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([oldFile]);
      expect(props?.filesRefreshKey).toBe(0);
    });
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    const cachedReadCount = fileReads;
    expect(cachedReadCount).toBeGreaterThan(0);

    servedFiles = [newFile];
    const handleProjectEvent = mockedUseProjectFileEvents.mock.calls.at(-1)?.[2] as
      | ((event: { type: 'file-changed'; path: string; kind: 'change' }) => void)
      | undefined;
    act(() => {
      handleProjectEvent?.({ type: 'file-changed', path: 'index.html', kind: 'change' });
    });

    await waitFor(() => expect(fileReads).toBeGreaterThan(cachedReadCount));
    expect(mockedFetchProjectFiles.mock.calls.some(([, options]) => options?.fresh === true)).toBe(true);
    await waitFor(() => {
      const props = fileWorkspaceSpy.mock.calls.at(-1)?.[0];
      expect(props?.files).toEqual([newFile]);
      expect(props?.filesRefreshKey).toBe(1);
    });
  });

  it('auto-sends the Home-carried workspace context with the first user message', async () => {
    const projectId = 'with-context';
    const workspaceItem = {
      id: 'project:reference-a',
      kind: 'project',
      label: 'Reference A',
      title: 'Reference A',
      path: 'reference-a',
      absolutePath: '/tmp/openpixo/missing-reference-a',
    };
    window.sessionStorage.setItem(`pixo:auto-send-first:${projectId}`, '1');
    window.sessionStorage.setItem(
      `pixo:auto-send-context:${projectId}`,
      JSON.stringify({ workspaceItems: [workspaceItem] }),
    );

    renderProjectView(project(projectId, 'Use the reference project'));

    await waitFor(() => {
      expect(mockedSaveMessage).toHaveBeenCalled();
    });
    const userMessageCall = mockedSaveMessage.mock.calls.find(
      ([, , message]) => message.role === 'user',
    );
    expect(userMessageCall?.[0]).toBe(projectId);
    expect(userMessageCall?.[1]).toBe(`conv-${projectId}`);
    expect(userMessageCall?.[2]).toEqual(expect.objectContaining({
      role: 'user',
      content: 'Use the reference project',
      runContext: {
        workspaceItems: [workspaceItem],
      },
    }));
  });

  it('auto-sends the session-carried prompt when the project projection drops pendingPrompt', async () => {
    const projectId = 'with-session-prompt';
    const prompt = 'Create the artifact after the project list refreshes';
    window.sessionStorage.setItem(`pixo:auto-send-first:${projectId}`, '1');
    window.sessionStorage.setItem(`pixo:auto-send-prompt:${projectId}`, prompt);

    renderProjectView(project(projectId));

    await waitFor(() => {
      expect(mockedSaveMessage).toHaveBeenCalled();
    });
    const userMessageCall = mockedSaveMessage.mock.calls.find(
      ([, , message]) => message.role === 'user',
    );
    expect(userMessageCall?.[2]).toEqual(expect.objectContaining({
      role: 'user',
      content: prompt,
    }));
    expect(window.sessionStorage.getItem(`pixo:auto-send-first:${projectId}`)).toBeNull();
    expect(window.sessionStorage.getItem(`pixo:auto-send-prompt:${projectId}`)).toBeNull();
  });



  it('holds the Home auto-send until the picked batch finishes uploading', async () => {
    // OPEND-2585. The project frame now opens while the Home batch is still
    // going up, so the auto-send is the only thing left waiting on it. If it
    // fired on the first frame the user's prompt would go out with none of the
    // files they attached to it.
    const projectId = 'auto-send-uploading-batch';
    const prompt = '我上传了多少个文件';
    window.sessionStorage.setItem(`pixo:auto-send-first:${projectId}`, '1');
    window.sessionStorage.setItem(`pixo:auto-send-prompt:${projectId}`, prompt);
    beginHomeAttachmentUploads(projectId, [
      new File(['a'], 'shot-0.png', { type: 'image/png' }),
      new File(['b'], 'shot-1.png', { type: 'image/png' }),
    ]);

    renderProjectView(project(projectId));

    // The conversation has resolved and messages have loaded — everything the
    // auto-send waits on EXCEPT the uploads. It must still not have fired.
    await screen.findByText(`conv-${projectId}`);
    await waitFor(() => expect(chatPaneSpy).toHaveBeenCalled());
    expect(mockedSaveMessage).not.toHaveBeenCalled();
    // The composer is reachable now, which it never was behind the old
    // hand-off screen. A second prompt sent here would consume the turn the
    // Home prompt is queued for, so the send waits with it.
    expect(chatPaneSpy.mock.calls.at(-1)?.[0]?.sendDisabled).toBe(true);

    // The uploads answer, in the order the user picked the files.
    window.sessionStorage.setItem(
      `pixo:auto-send-attachments:${projectId}`,
      JSON.stringify([
        { path: 'attachments/shot-0.png', name: 'shot-0.png', kind: 'image', size: 1 },
        { path: 'attachments/shot-1.png', name: 'shot-1.png', kind: 'image', size: 1 },
      ]),
    );
    await act(async () => {
      settleHomeAttachmentUpload(projectId, 0);
      settleHomeAttachmentUpload(projectId, 1);
      endHomeAttachmentUploads(projectId);
      await Promise.resolve();
    });

    await waitFor(() => expect(mockedSaveMessage).toHaveBeenCalled());
    expect(chatPaneSpy.mock.calls.at(-1)?.[0]?.sendDisabled).toBe(false);
    const userMessageCall = mockedSaveMessage.mock.calls.find(
      ([, , message]) => message.role === 'user',
    );
    expect(userMessageCall?.[2]).toEqual(expect.objectContaining({
      role: 'user',
      content: prompt,
      // The paths the server gave back, not the local names the frame drew.
      attachments: [
        expect.objectContaining({ path: 'attachments/shot-0.png' }),
        expect.objectContaining({ path: 'attachments/shot-1.png' }),
      ],
    }));
  });

  it('does not prefill when re-entering a project after the pending prompt was cleared', async () => {
    renderProjectView(project('cleared'));

    await waitFor(() => {
      expect(composerValue()).toBe('');
    });
  });

  it('does not leak a prior project prompt into a template project without one', async () => {
    const first = project('source', 'Old seed');
    const second = {
      ...project('template'),
      metadata: { kind: 'template' as const, templateId: 'tmpl-1' },
    };
    const view = renderProjectView(first);

    await waitFor(() => {
      expect(composerValue()).toBe('Old seed');
    });

    view.rerender(
      <ProjectView
        project={second}
        routeFileName={null}
        config={config}
        agents={[]}
        skills={[]}
        designTemplates={[]}
        daemonLive
        onModeChange={vi.fn()}
        onAgentChange={vi.fn()}
        onAgentModelChange={vi.fn()}
        onRefreshAgents={vi.fn()}
        onOpenSettings={vi.fn()}
        onBack={vi.fn()}
        onClearPendingPrompt={vi.fn()}
        onTouchProject={vi.fn()}
        onProjectChange={vi.fn()}
        onProjectsRefresh={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(composerValue()).toBe('');
    });
  });
});

function composerValue(): string {
  return (screen.getByTestId('chat-composer-input') as HTMLTextAreaElement)
    .value;
}

function latestChatPaneProps(): MockChatPaneProps {
  const latest = chatPaneSpy.mock.calls.at(-1);
  if (!latest) throw new Error('ChatPane was not rendered');
  return latest[0] as MockChatPaneProps;
}

describe('ProjectView mounted from a Home send before the create answers (OPEND-3334)', () => {
  const pendingHandoff = {
    prompt: 'Draft the onboarding flow',
    files: [] as File[],
    conversationId: 'conv-seed',
    persisted: false,
  };

  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    chatPaneMounts.count = 0;
    mockedListConversations.mockImplementation(async (projectId) => [
      { ...conversation(projectId), id: 'conv-seed' },
    ]);
    mockedListMessages.mockResolvedValue([]);
    mockedFetchProjectFiles.mockResolvedValue([]);
    brandBrowserBridgeMocks.getBrandBrowser.mockReturnValue(null);
  });

  afterEach(() => {
    cleanup();
    resetHomeAttachmentUploads();
    resetSharedCancellableGet();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('holds every project read and draws the optimistic turn under the auto-send ids', async () => {
    const fetchSpy = vi.fn(async (_input: string | URL | Request) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    renderProjectView(project('p-new'), vi.fn(), { creationHandoff: pendingHandoff });

    await waitFor(() => {
      expect(latestChatPaneProps().messages?.map((message) => message.content))
        .toEqual(['Draft the onboarding flow', '']);
    });
    const ids = latestChatPaneProps().messages?.map((message) => message.id) ?? [];
    expect(ids[0]).toMatch(/^home-auto-send-.+-user$/);
    expect(ids[1]).toMatch(/^home-auto-send-.+-assistant$/);

    // Give any stray mount effect a chance to fire before asserting silence.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(mockedListConversations).not.toHaveBeenCalled();
    expect(mockedFetchProjectFiles).not.toHaveBeenCalled();
    expect(vi.mocked(loadTabs)).not.toHaveBeenCalled();
    const projectScoped = fetchSpy.mock.calls.filter(([input]) =>
      String(input).includes('/api/projects/p-new'));
    expect(projectScoped).toEqual([]);
  });

  it('keeps the optimistic turn when App releases its record while the Home uploads are still going up', async () => {
    // QA on bd5fe20579: App's record has an 8s cleanup deadline after the
    // create; uploads outliving it made the first turn and its Working row
    // vanish until the uploads finished.
    const brief = new File(['x'], 'brief.txt', { type: 'text/plain' });
    beginHomeAttachmentUploads('p-new', [brief]);
    const persisted = { ...pendingHandoff, files: [brief], persisted: true };
    const view = renderProjectView(project('p-new'), vi.fn(), { creationHandoff: persisted });
    await waitFor(() => {
      expect(latestChatPaneProps().messages?.map((message) => message.content))
        .toEqual(['Draft the onboarding flow', '']);
    });

    view.rerender(projectViewElement(project('p-new'), vi.fn(), { creationHandoff: null }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(latestChatPaneProps().messages?.map((message) => message.content))
      .toEqual(['Draft the onboarding flow', '']);
    expect(chatPaneMounts.count).toBe(1);
  });

  it('retires the optimistic turn once the record is released and nothing is left to send', async () => {
    const view = renderProjectView(project('p-new'), vi.fn(), {
      creationHandoff: { ...pendingHandoff, persisted: true },
    });
    await waitFor(() => {
      expect(latestChatPaneProps().messages?.length).toBe(2);
    });
    // No upload in flight and no auto-send key: e.g. the working-directory
    // hand-off failed after the create, so App never writes the keys.
    view.rerender(projectViewElement(project('p-new'), vi.fn(), { creationHandoff: null }));
    await waitFor(() => {
      expect(latestChatPaneProps().messages ?? []).toEqual([]);
    });
  });

  it('starts reading once the create answers, in the same pane, keyed by the seed conversation', async () => {
    const view = renderProjectView(project('p-new'), vi.fn(), { creationHandoff: pendingHandoff });
    await waitFor(() => expect(chatPaneMounts.count).toBe(1));
    expect(mockedListConversations).not.toHaveBeenCalled();
    expect(mockedUseProjectFileEvents.mock.calls.at(-1)?.slice(0, 2)).toEqual(['p-new', false]);

    view.rerender(projectViewElement(project('p-new'), vi.fn(), {
      creationHandoff: { ...pendingHandoff, persisted: true },
    }));

    await waitFor(() => expect(mockedListConversations).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByTestId('active-conversation').textContent).toBe('conv-seed');
    });
    expect(mockedUseProjectFileEvents.mock.calls.at(-1)?.slice(0, 2)).toEqual(['p-new', true]);
    // The conversation list answering is the pane learning its id, not a
    // conversation switch: the pane is never remounted.
    expect(chatPaneMounts.count).toBe(1);
    // The optimistic turn stays until a real one exists.
    expect(latestChatPaneProps().messages?.map((message) => message.content))
      .toEqual(['Draft the onboarding flow', '']);
  });
});
