// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ProjectView,
} from '../../src/components/ProjectView';
import type { SettingsSection } from '../../src/components/SettingsDialog';
import { claimRunNotice, isConversationOnScreen } from '../../src/runtime/run-notices';



import type {
  AgentInfo,
  AppConfig,
  ChatMessage,
  Conversation,
  Project,
} from '../../src/types';

const listConversations = vi.fn();
const listMessages = vi.fn();
const fetchPreviewComments = vi.fn();
const loadTabs = vi.fn();
const fetchProjectFiles = vi.fn();
const fetchSkill = vi.fn();
const fetchDesignSystem = vi.fn();
const patchPreviewCommentStatus = vi.fn();
const getTemplate = vi.fn();
const fetchChatRunStatus = vi.fn();
const listActiveChatRuns = vi.fn();
const listProjectRuns = vi.fn();
const reattachDaemonRun = vi.fn();
const publishDaemonRunFinishedEvent = vi.fn();
const fetchAmrWalletSnapshot = vi.fn();
const streamViaDaemon = vi.fn();
const saveMessage = vi.fn();
const createConversation = vi.fn();
const patchConversation = vi.fn();
const patchProject = vi.fn();
const saveTabs = vi.fn();
const playSound = vi.fn();
const showCompletionNotification = vi.fn();
const analyticsTrackMock = vi.fn();
/** What the inline question form was told about each answer it handed over. */
const questionFormSubmitOutcomes: Array<boolean | void> = [];
const useProjectFileEvents = vi.fn();

function stubAuthoritativePersonalWorkspaceBalance(balanceUsd: string): void {
  const observedAt = '2026-07-26T00:00:00.000Z';
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    return new Response(JSON.stringify({
      summary: null,
      workspaceBalance: {

        workspaceMemberId: 'member-personal',
        balanceUsd,
        billingScopeVersion: 2,
        expiresAt: null,
        updatedAt: observedAt,
      },
      workspaceRuntime: {

        workspaceMemberId: 'member-personal',
        status: 'fresh',
        revision: '1',
        observedAt,
        softExpiresAt: '2099-07-26T00:00:30.000Z',
        hardExpiresAt: '2099-07-26T00:02:00.000Z',
        retryAt: null,
        errorCode: null,
        reason: 'authoritative-action-read',
        sourceGapDetected: false,
      },
      authoritativeWorkspaceRead: {

        workspaceMemberId: 'member-personal',
        observedAt,
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
}
const projectCollabMocks = vi.hoisted(() => ({
  enabled: false,
  syncState: 'local_only' as 'local_only' | 'synced' | null,
  viewerOnly: false,
  isOwner: false,
  writerAuthority: 'allowed' as 'allowed' | 'denied' | 'pending',
}));

vi.mock('../../src/analytics/provider', () => ({
  useAnalytics: () => ({
    track: analyticsTrackMock,
  }),
}));

vi.mock('../../src/i18n', () => ({
  useI18n: () => ({
    locale: 'zh-CN',
    setLocale: () => undefined,
    t: (key: string) => key,
  }),
  useT: () => (key: string) => key,
}));



// Keep cancellation and disconnect semantics aligned with the real transport.
vi.mock('../../src/providers/daemon', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/providers/daemon')>()),
  fetchChatRunStatus: (...args: unknown[]) => fetchChatRunStatus(...args),
  fetchAmrWalletSnapshot: (...args: unknown[]) => fetchAmrWalletSnapshot(...args),
  listActiveChatRuns: (...args: unknown[]) => listActiveChatRuns(...args),
  listProjectRuns: (...args: unknown[]) => listProjectRuns(...args),
  publishDaemonRunFinishedEvent: (...args: unknown[]) => publishDaemonRunFinishedEvent(...args),
  reattachDaemonRun: (...args: unknown[]) => reattachDaemonRun(...args),
  streamViaDaemon: (...args: unknown[]) => streamViaDaemon(...args),
}));

vi.mock('../../src/providers/project-events', () => ({
  useProjectFileEvents: (...args: unknown[]) => useProjectFileEvents(...args),
}));

vi.mock('../../src/utils/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/notifications')>()),
  playSound: (...args: unknown[]) => playSound(...args),
  showCompletionNotification: (...args: unknown[]) => showCompletionNotification(...args),
}));

vi.mock('../../src/providers/registry', () => ({
  deletePreviewComment: vi.fn(),
  fetchPreviewComments: (...args: unknown[]) => fetchPreviewComments(...args),
  fetchProjectFiles: (...args: unknown[]) => fetchProjectFiles(...args),
  fetchSkill: (...args: unknown[]) => fetchSkill(...args),
  patchPreviewCommentStatus: (...args: unknown[]) => patchPreviewCommentStatus(...args),
  upsertPreviewComment: vi.fn(),
  writeProjectTextFile: vi.fn(),
}));

vi.mock('../../src/router', () => ({
  navigate: vi.fn(),
}));

vi.mock('../../src/state/projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/state/projects')>()),
  createConversation: (...args: unknown[]) => createConversation(...args),
  deleteConversation: vi.fn(),
  getTemplate: (...args: unknown[]) => getTemplate(...args),
  listConversations: (...args: unknown[]) => listConversations(...args),
  listMessages: (...args: unknown[]) => listMessages(...args),
  loadTabs: (...args: unknown[]) => loadTabs(...args),
  patchConversation: (...args: unknown[]) => patchConversation(...args),
  patchProject: (...args: unknown[]) => patchProject(...args),
  saveMessage: (...args: unknown[]) => saveMessage(...args),
  saveTabs: (...args: unknown[]) => saveTabs(...args),
  cacheTabsLocally: (_projectId: string, state: unknown) => state,
  persistTabsToDaemonNow: vi.fn(),
}));

vi.mock('../../src/components/AppChromeHeader', () => ({
  AppChromeHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));

vi.mock('../../src/components/FileWorkspace', () => ({
  FileWorkspace: ({
    streaming,
    messages,
    onAuthorizeAndRetry,
    onFocusModeChange,
  }: {
    streaming: boolean;
    messages?: ChatMessage[];
    onAuthorizeAndRetry?: (message: ChatMessage) => void;
    onFocusModeChange?: (focused: boolean) => void;
  }) => {
    const failedAssistant =
      [...(messages ?? [])]
        .reverse()
        .find(
          (message) =>
            message.role === 'assistant' &&
            (
              message.runStatus === 'failed' ||
              message.resultDeliveryState === 'no_result' ||
              message.resultDeliveryState === 'delivery_failed'
            ),
        ) ?? null;
    const errorCode = failedAssistant?.events
      ?.filter((event) => event.kind === 'status' && event.label === 'error')
      .map((event) => (event as { code?: string }).code ?? null)
      .filter(Boolean)
      .at(-1) ?? null;
    const showAuthorizeAction = failedAssistant?.agentId === 'amr' && errorCode === 'AMR_AUTH_REQUIRED';
    const showSwitchToAmrPromotion =
      failedAssistant?.agentId !== 'amr'
      && (errorCode === 'AGENT_AUTH_REQUIRED' || errorCode === 'UNAUTHORIZED' || errorCode === 'RATE_LIMITED');
    return (
      <>
      <output data-testid="workspace-streaming-state">{streaming ? 'streaming' : 'idle'}</output>

      <button
        type="button"
        data-testid="workspace-focus-mode"
        onClick={() => onFocusModeChange?.(true)}
      >
        focus workspace
      </button>

      {showAuthorizeAction && onAuthorizeAndRetry ? (
        <button
          type="button"
          data-testid="workspace-authorize"
          onClick={() => {
            if (failedAssistant) onAuthorizeAndRetry(failedAssistant);
          }}
        >
          authorize
        </button>
      ) : null}
      {showSwitchToAmrPromotion && onAuthorizeAndRetry ? (
        <button
          type="button"
          data-testid="workspace-switch-amr"
          onClick={() => {
            if (failedAssistant) onAuthorizeAndRetry(failedAssistant);
          }}
        >
          switch to amr
        </button>
      ) : null}
    </>
    );
  },
}));

vi.mock('../../src/components/Loading', () => ({
  CenteredLoader: () => null,
}));

vi.mock('../../src/components/ChatPane', () => ({
  ChatPane: ({
    activeConversationId,
    conversations,
    streaming,
    sendDisabled,
    queuedItems,
    messages,
    onSelectConversation,
    onSend,
    onSendQueuedNow,
    queueHold,
    onStop,
    onNewConversation,
    error,
    onRetry,
    onResendUserMessage,
    onSubmitQuestionForm,
  }: {
    activeConversationId: string | null;
    conversations: Conversation[];
    streaming: boolean;
    sendDisabled?: boolean;
    queuedItems?: Array<{
      id: string;
      prompt: string;
      attachments?: unknown[];
    }>;
    messages?: ChatMessage[];
    error: string | null;
    onSelectConversation: (id: string) => void;
    onSend: (
      prompt: string,
      attachments: unknown[],
      meta?: unknown,
    ) => void;
    onSendQueuedNow?: (id: string) => void;
    queueHold?: string | null;
    onStop?: () => void;
    onNewConversation: () => void;
    onRetry?: (message: ChatMessage) => void;
    onResendUserMessage?: (message: ChatMessage) => void;
    onSubmitQuestionForm?: (
      text: string,
      attachments?: unknown[],
      context?: unknown,
      sourceAssistantMessageId?: string,
      formId?: string,
    ) => boolean | void | Promise<boolean | void>;
  }) => {
    const retryTarget = [...(messages ?? [])]
      .reverse()
      .find(
        (message) =>
          message.role === 'assistant'
          && (
            message.runStatus === 'failed'
            || message.resultDeliveryState === 'no_result'
            || message.resultDeliveryState === 'delivery_failed'
          ),
      );
    return (
      <section>
        <output data-testid="active-conversation">{activeConversationId}</output>
        <output data-testid="streaming-state">{streaming ? 'streaming' : 'idle'}</output>
        <output data-testid="chat-error">{error}</output>
        <output data-testid="conversation-latest-runs">
          {conversations
            .map((conversation) => `${conversation.id}:${conversation.latestRun?.status ?? ''}`)
            .join('\n')}
        </output>
        <output data-testid="assistant-events">
          {(messages ?? [])
            .filter((message) => message.role === 'assistant')
            .flatMap((message) => message.events ?? [])
            .map((event) => {
              if (event.kind === 'text') return event.text;
              if (event.kind === 'status') {
                const code = (event as { code?: string }).code;
                return `${code ? code + ' ' : ''}${event.detail ?? event.label}`;
              }
              return '';
            })
            .filter(Boolean)
            .join('\n')}
        </output>
        <output data-testid="assistant-summary">
          {(messages ?? [])
            .filter((message) => message.role === 'assistant')
            .map((message) =>
              [
                message.id,
                message.runStatus ?? '',
                message.content,
                ...(message.producedFiles ?? []).map((file) => file.name),
              ].join('|'),
            )
            .join('\n')}
        </output>
        <output data-testid="user-messages">
          {(messages ?? [])
            .filter((message) => message.role === 'user')
            .map(
              (message) =>
                `${message.id}|${message.sendFailed ? 'failed' : 'sent'}|${message.content}`,
            )
            .join('\n')}
        </output>

        {retryTarget && onRetry ? (
          <button type="button" data-testid="chat-retry" onClick={() => onRetry(retryTarget)}>
            retry
          </button>
        ) : null}
        {(messages ?? [])
          .filter((message) => message.role === 'user' && message.sendFailed)
          .map((message) => (
            <button
              key={message.id}
              type="button"
              data-testid="user-send-failed"
              onClick={() => onResendUserMessage?.(message)}
            >
              resend
            </button>
          ))}
        {queuedItems?.map((item, index) => (
          <div key={item.id}>
            <button
              type="button"
              data-testid={`send-queued-${index}`}
              onClick={() => onSendQueuedNow?.(item.id)}
            >
              {item.prompt}
            </button>
            <output data-testid={`queued-attachment-count-${index}`}>
              {item.attachments?.length ?? 0}
            </output>
            <output data-testid={`queued-comment-count-${index}`}>
              0
            </output>
          </div>
        ))}
        {conversations.map((conversation) => (
          <button
            key={conversation.id}
            type="button"
            data-testid={`conversation-select-${conversation.id}`}
            onClick={() => onSelectConversation(conversation.id)}
          >
            {conversation.id}
          </button>
        ))}


        <button
          type="button"
          data-testid="send-message"
          onClick={() =>
            Promise.resolve(onSend('hello from b', [])).then(onComposerResult)
          }
          disabled={sendDisabled}
        >
          send
        </button>
        <button
          type="button"
          data-testid="send-message-alt"
          onClick={() =>
            onSend(
              'hello from c',
              [],
            )
          }
          disabled={sendDisabled}
        >
          send alt
        </button>
        <button
          type="button"
          data-testid="send-message-with-context"
          onClick={() =>
            onSend(
              'hello with staged context',
              [],
              {
                skillIds: ['deck-builder'],
                context: {
                  skillIds: ['deck-builder'],
                  mcpServerIds: ['slack'],
                },
              },
            )
          }
          disabled={sendDisabled}
        >
          send with context
        </button>
        <button
          type="button"
          data-testid="send-message-stable-request"
          onClick={() =>
            onSend(
              'hello from stable request',
              [],
              { clientRequestId: 'submission-1' },
            )
          }
          disabled={sendDisabled}
        >
          send stable request
        </button>
        <button
          type="button"
          data-testid="submit-question-form"
          onClick={() => {
            void Promise.resolve(
              onSubmitQuestionForm?.(
                'Audience: Designers',
                [],
                undefined,
                'assistant-brief',
                'travel_app_brief',
              ),
            ).then((accepted) => {
              questionFormSubmitOutcomes.push(accepted);
            });
          }}
        >
          submit question form
        </button>
        <output data-testid="queue-hold">{String(queueHold)}</output>
        <button type="button" data-testid="stop" onClick={() => onStop?.()}>
          stop
        </button>
        <button type="button" data-testid="new-conversation" onClick={onNewConversation}>
          new
        </button>
      </section>
    );
  },
}));

const onComposerResult = vi.fn();
const config: AppConfig = {
  mode: 'daemon',
  apiKey: '',
  baseUrl: '',
  model: '',
  agentId: 'agent-1',
  agentModels: {},
  skillId: null,
  notifications: {
    soundEnabled: true,
    successSoundId: 'success-sound',
    failureSoundId: 'failure-sound',
    desktopEnabled: false,
  },
};

const project: Project = {
  id: 'project-1',
  name: 'Project',
  skillId: null,
  createdAt: 1,
  updatedAt: 1,
};

const conversations: Conversation[] = [
  { id: 'conv-a', projectId: project.id, title: 'A', createdAt: 1, updatedAt: 1 },
  { id: 'conv-b', projectId: project.id, title: 'B', createdAt: 1, updatedAt: 1 },
];

const createdConversation: Conversation = {
  id: 'conv-c',
  projectId: project.id,
  title: null,
  createdAt: 2,
  updatedAt: 2,
};





const runningAssistant: ChatMessage = {
  id: 'assistant-a',
  role: 'assistant',
  content: 'still running',
  createdAt: 1,
  runId: 'run-a',
  runStatus: 'running',
};

const succeededAssistant: ChatMessage = {
  ...runningAssistant,
  content: 'done',
  runStatus: 'succeeded',
  // Realistic terminal timestamp: a synthetic epoch value would read as years
  // old to designDeliveryReconciliationStale's age bound and suppress the
  // reload reconciliation these suites exercise.
  endedAt: Date.now(),
};

describe('ProjectView conversation run isolation', () => {
  let resolveConversationBMessages: ((messages: ChatMessage[]) => void) | null = null;
  let conversationAMessages: ChatMessage[] = [runningAssistant];

  beforeEach(() => {
    window.localStorage.clear();




    projectCollabMocks.enabled = false;
    projectCollabMocks.syncState = 'local_only';
    projectCollabMocks.viewerOnly = false;
    projectCollabMocks.isOwner = false;
    projectCollabMocks.writerAuthority = 'allowed';
    resolveConversationBMessages = null;
    conversationAMessages = [runningAssistant];
    questionFormSubmitOutcomes.length = 0;
    listConversations.mockResolvedValue(conversations);
    listMessages.mockImplementation(async (_projectId: string, conversationId: string) => {
      if (conversationId === 'conv-a') return conversationAMessages;
      if (conversationId === 'conv-b') {
        return new Promise<ChatMessage[]>((resolve) => {
          resolveConversationBMessages = resolve;
        });
      }
      return new Promise<ChatMessage[]>(() => {});
    });
    createConversation.mockResolvedValue(createdConversation);
    loadTabs.mockResolvedValue({ tabs: [], active: null });
    fetchProjectFiles.mockResolvedValue([]);
    fetchSkill.mockResolvedValue(null);
    fetchDesignSystem.mockResolvedValue(null);
    getTemplate.mockResolvedValue(null);
    listActiveChatRuns.mockResolvedValue([]);
    listProjectRuns.mockResolvedValue([]);
    fetchChatRunStatus.mockResolvedValue({
      id: 'run-a',
      status: 'running',
      createdAt: 1,
      updatedAt: 1,
      exitCode: null,
      signal: null,
    });
    reattachDaemonRun.mockImplementation(async () => new Promise<void>(() => {}));
    // Positive wallet balance so the pre-run AMR balance gate lets sends
    // through; the gate's own behavior is covered in
    // tests/runtime/amr-balance-gate.test.ts.
    fetchAmrWalletSnapshot.mockResolvedValue({
      status: 'available',
      profile: 'prod',
      user: null,
      balanceUsd: '10.00',
      updatedAt: null,
      fetchedAt: '2026-07-02T00:00:00.000Z',
      stale: false,
      source: 'vela_api',
    });
    stubAuthoritativePersonalWorkspaceBalance('10.00');
    streamViaDaemon.mockImplementation(async () => {});
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('allows sending in another conversation while the previous conversation has an active run', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByTestId('send-message'));
    expect(streamViaDaemon).not.toHaveBeenCalled();

    if (!resolveConversationBMessages) throw new Error('Expected conv-b message load to be pending');
    resolveConversationBMessages([]);

    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false);

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'project-1',
        conversationId: 'conv-b',
        locale: 'zh-CN',
      }),
    );
  });

  it.each([
    ['an old daemon', 'unsupported' as const],
    ['a revoked scope response', 'forbidden' as const],
    ['a workspace-directory outage', 'unavailable' as const],
  ])('keeps non-AMR runs available with %s', async (_label, failure) => {
    conversationAMessages = [];


    renderProjectView();

    await waitFor(() =>
      expect(screen.getByTestId('active-conversation').textContent).toBe(
        'conv-a',
      ),
    );
    await waitFor(() =>
      expect(screen.getByTestId('send-message')).toHaveProperty(
        'disabled',
        false,
      ),
    );
    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
  });

  const signedOutUnboundNonAmrCases: Array<{
    label: string;
    renderConfig: AppConfig;
    renderAgents: AgentInfo[];
    expectedAgentId: string;
  }> = [
    {
      label: 'Claude',
      renderConfig: { ...config, agentId: 'claude' },
      renderAgents: [{
        id: 'claude',
        name: 'Claude',
        bin: 'claude',
        available: true,
        models: [],
      }],
      expectedAgentId: 'claude',
    },
    {
      label: 'Codex',
      renderConfig: { ...config, agentId: 'codex' },
      renderAgents: [{
        id: 'codex',
        name: 'Codex',
        bin: 'codex',
        available: true,
        models: [],
      }],
      expectedAgentId: 'codex',
    },
    {
      label: 'OpenCode',
      renderConfig: { ...config, agentId: 'opencode' },
      renderAgents: [{
        id: 'opencode',
        name: 'OpenCode',
        bin: 'opencode',
        available: true,
        models: [],
      }],
      expectedAgentId: 'opencode',
    },
    {
      label: 'BYOK',
      renderConfig: {
        ...config,
        mode: 'api',
        apiProtocol: 'openai',
        apiKey: 'sk-test',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-test',
      },
      renderAgents: [{
        id: 'byok-opencode',
        name: 'BYOK OpenCode',
        bin: 'opencode',
        available: true,
        models: [],
      }],
      expectedAgentId: 'byok-opencode',
    },
  ];

  it.each(signedOutUnboundNonAmrCases)(
    'keeps signed-out, headerless, unbound $label runs outside the AMR gates',
    async ({ renderConfig, renderAgents, expectedAgentId }) => {
      conversationAMessages = [];




      // BYOK's best-effort memory extraction stays entirely in-process.
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

      renderProjectView(renderConfig, project, renderAgents);

      await waitFor(() =>
        expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'),
      );
      expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false);
      fireEvent.click(screen.getByTestId('send-message'));

      await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
      expect(fetchAmrWalletSnapshot).not.toHaveBeenCalled();
      expect(screen.queryByTestId('amr-balance-dialog')).toBeNull();
      expect(screen.queryByTestId('amr-low-balance-dialog')).toBeNull();
      expect(streamViaDaemon).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: expectedAgentId,

        }),
      );
    },
  );

  it('preserves the configured system notification for a background completion', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

    renderProjectView({
      ...config,
      notifications: {
        ...config.notifications!,
        desktopEnabled: true,
      },
    });

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    resolveConversationBMessages?.([]);
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));

    conversationAMessages = [succeededAssistant];
    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));

    await waitFor(() => expect(playSound).toHaveBeenCalledWith('success-sound'));
    expect(showCompletionNotification).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'succeeded', body: 'done' }),
    );
  });

  it('does not announce a turn that a limit cut short as completed', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    renderProjectView({ ...config, notifications: { ...config.notifications!, desktopEnabled: true } });
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    resolveConversationBMessages?.([]);
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));

    conversationAMessages = [{ ...succeededAssistant, content: '', events: [{ kind: 'turn_cut_short', reason: 'output_limit' }] }];
    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));

    await waitFor(() => expect(showCompletionNotification).toHaveBeenCalled());
    expect(showCompletionNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'assistant.cutShortLabel', body: 'assistant.cutShortOutputDetail' }),
    );
    expect(playSound).not.toHaveBeenCalledWith('success-sound');
  });

  // 2026-12-27: the notice quoted "I'll read the attached design document first" for a turn that ended with a question.
  it.each([
    ['a question', { content: 'I will read the design first. <question-form>{"questions":[{"id":"dir","label":"Direction?"}]}</question-form>' },
      { title: 'notify.questionTitle', body: 'notify.questionBody' }],
    ['a result', {
      content: 'I will read the design first. **Done:** the map now scrolls.',
      events: [
        { kind: 'text', text: 'I will read the design first. ' },
        { kind: 'tool_use', id: 't', name: 'Read', input: {} }, { kind: 'tool_result', toolUseId: 't', content: '', isError: false },
        { kind: 'text', text: '**Done:** the map now scrolls.' },
      ],
    }, { title: 'notify.successTitle', body: 'Done: the map now scrolls.' }],
  ] as const)('the end notice names %s, not the first words of the turn', async (_what, reply, notice) => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    renderProjectView({ ...config, notifications: { ...config.notifications!, desktopEnabled: true } });
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));
    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    resolveConversationBMessages?.([]);
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));
    conversationAMessages = [{ ...succeededAssistant, ...reply } as ChatMessage];
    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));
    await waitFor(() => expect(showCompletionNotification).toHaveBeenCalled());
    expect(vi.mocked(showCompletionNotification).mock.lastCall![0]).toMatchObject({ title: notice.title, body: expect.stringContaining(notice.body) });
    expect(playSound).toHaveBeenCalledWith('success-sound');
  });

  // An OpenPixo Cloud run is billed to the CALLER's own wallet. The gate must
  // therefore ask about the caller's identity, not about this project's
  // workspace scope — a project whose scope is unresolved says nothing about
  // whether the signed-in user can pay, and holding the send closed there just
  // produced a dead button (21f452ffe). Cases below pin the narrowed rule.
  const amrAgents = [{
    id: 'amr',
    name: 'AMR',
    bin: 'amr',
    available: true,
    models: [{ id: 'glm-5', label: 'GLM 5' }],
  }];

  it.each([
    [
      'an unbound project',
      {
        loading: false,
        scope: {
          kind: 'unbound' as const,
          projectId: project.id,

          context: null,
        },
      },
    ],
    [
      'a project pinned to a workspace the caller is not in',
      {
        loading: false,
        scope: {
          kind: 'unavailable' as const,
          projectId: project.id,

          visibility: 'personal' as const,
          context: null,
        },
      },
    ],
    [
      'a workspace-directory outage',
      { loading: false, scope: null, failure: 'unavailable' as const },
    ],
  ])(
    'lets a signed-in user send an AMR run with %s — they are spending their own quota',
    async (_label, projectScope) => {
      conversationAMessages = [];
      // Signed in: there IS a wallet. This is the whole difference from the
      // signed-out case below.



      renderProjectView({ ...config, agentId: 'amr' }, project, amrAgents);

      await waitFor(() =>
        expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'),
      );
      await waitFor(() =>
        expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false),
      );
      fireEvent.click(screen.getByTestId('send-message'));
      await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    },
  );

  it('lets the daemon explicitly reject unbound adoption for a genuinely signed-out caller', async () => {
    conversationAMessages = [];
    // An unbound project has no safe wallet for a client-side preflight. Do not
    // reinterpret it as the account wallet or dead-button the request: the
    // daemon owns the explicit adoption/authentication rejection.





    renderProjectView({ ...config, agentId: 'amr' }, project, amrAgents);

    await waitFor(() =>
      expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'),
    );
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(fetchAmrWalletSnapshot).not.toHaveBeenCalled();
    expect(streamViaDaemon).toHaveBeenCalledWith(
      expect.objectContaining({  }),
    );
  });

  it.each([
    ['an identity read still in flight', { loading: true, failure: null }],
    ['a transient identity outage', { loading: false, failure: 'unavailable' as const }],
    ['an old daemon with no workspace endpoint', { loading: false, failure: 'unsupported' as const }],
  ])(
    'does not disable the AMR send on %s — an unsettled read is not a signed-out user',
    async (_label, identity) => {
      conversationAMessages = [];





      renderProjectView({ ...config, agentId: 'amr' }, project, amrAgents);

      await waitFor(() =>
        expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'),
      );
      await waitFor(() =>
        expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false),
      );
    },
  );









  it('does not guess whether a selected Personal model is metered at low balance', async () => {
    conversationAMessages = [];
    fetchAmrWalletSnapshot.mockResolvedValue({
      status: 'available',
      profile: 'prod',
      user: { id: 'u-paid', plan: 'plus' },
      balanceUsd: '1.20',
      updatedAt: null,
      fetchedAt: '2026-07-02T00:00:00.000Z',
      stale: false,
      source: 'vela_api',
    });
    stubAuthoritativePersonalWorkspaceBalance('1.20');
    renderProjectView(
      { ...config, agentId: 'amr' },
      project,
      [
        {
          id: 'amr',
          name: 'AMR',
          bin: 'amr',
          available: true,
          models: [{ id: 'glm-5', label: 'GLM 5' }],
        },
      ],
    );

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('amr-low-balance-dialog')).toBeNull();
    expect(streamViaDaemon).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'amr' }),
    );
  });





  it('identifies a question-form answer by its occurrence, not by a fresh id', async () => {
    // "At most one user answer message and one non-failed run per
    // sourceAssistantMessageId + formId" cannot be a property of the form's
    // own lock: a second tab, a denied-storage reload, or a queue replay all
    // reach the host without it. Deriving the send's ids from the occurrence
    // makes the guarantee a property of the request instead — the queue dedupes
    // on `clientRequestId`, the answer row keeps one `userMessageId`, and the
    // daemon's createOrReuse collapses the second send onto the first run.
    conversationAMessages = [];

    renderProjectView();
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByTestId('submit-question-form'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    const first = streamViaDaemon.mock.calls[0]![0] as Record<string, unknown>;

    // Leaving the project and coming back is the reported path back into the
    // same form. A freshly mounted view must not mint a fresh identity for it.
    cleanup();
    renderProjectView();
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByTestId('submit-question-form'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(2));
    const second = streamViaDaemon.mock.calls[1]![0] as Record<string, unknown>;

    // The run key is the occurrence: `createOrReuse` collapses the second
    // send onto the first run instead of spawning another.
    expect(first.clientRequestId).toBeTruthy();
    expect(second.clientRequestId).toBe(first.clientRequestId);
    // The answer row carries the same identity and is written `createOnly`,
    // so the daemon — not this view — decides which answer survives.
    expect(second.userMessageId).toBe(first.userMessageId);
    const claims = saveMessage.mock.calls.filter(
      (call) => (call[3] as { createOnly?: boolean } | undefined)?.createOnly === true,
    );
    expect(claims).toHaveLength(2);
    expect(claims.every((call) => (call[2] as { id: string }).id === first.userMessageId)).toBe(true);
    // A reload must not lose the answer before its claim lands either.
    expect(claims.every((call) => (call[3] as { durable?: boolean }).durable === true)).toBe(true);
  });

  it('adopts the answer that actually ran when another submitter claimed the occurrence first', async () => {
    // The losing tab must not keep showing an answer no run ever read.
    conversationAMessages = [];
    saveMessage.mockImplementation(async (_p: string, _c: string, message: ChatMessage) => ({
      ...message,
      content: '[form answers — travel_app_brief]\n- Audience: Founders',
    }));

    renderProjectView();
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByTestId('submit-question-form'));

    await waitFor(() =>
      expect(screen.getByTestId('user-messages').textContent).toContain('Audience: Founders'),
    );
    expect(screen.getByTestId('user-messages').textContent).not.toContain('Audience: Designers');
  });

  it('does not create duplicate empty conversations while a fresh conversation is loading', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));

    fireEvent.click(screen.getByTestId('new-conversation'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-c'));

    fireEvent.click(screen.getByTestId('new-conversation'));

    expect(createConversation).toHaveBeenCalledTimes(1);
  });











  it('blocks duplicate new conversations while creation is in flight', async () => {
    let resolveCreate!: (conversation: Conversation) => void;
    createConversation.mockImplementationOnce(
      () => new Promise<Conversation>((resolve) => {
        resolveCreate = resolve;
      }),
    );

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));

    fireEvent.click(screen.getByTestId('new-conversation'));
    fireEvent.click(screen.getByTestId('new-conversation'));

    expect(createConversation).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCreate(createdConversation);
    });
  });

  it('tells the app which conversation is on screen, and does not repeat what the app already told', async () => {
    const view = renderProjectView();
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));
    expect(isConversationOnScreen('conv-a')).toBe(true);

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(isConversationOnScreen('conv-b')).toBe(true));
    expect(isConversationOnScreen('conv-a')).toBe(false);
    if (!resolveConversationBMessages) throw new Error('Expected conv-b message load to be pending');
    resolveConversationBMessages([]);
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));

    // The run ended meanwhile and the app-wide watcher said so.
    expect(claimRunNotice(succeededAssistant.runId!)).toBe(true);
    conversationAMessages = [succeededAssistant];
    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));
    await waitFor(() => expect(screen.getByTestId('assistant-summary').textContent).toContain('|succeeded|'));
    await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 20)); });
    expect(playSound).not.toHaveBeenCalled();

    view.unmount();
    expect(isConversationOnScreen('conv-a')).toBe(false);
  });

  it('notifies when a detached active run is terminal after returning to its conversation', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    if (!resolveConversationBMessages) throw new Error('Expected conv-b message load to be pending');
    resolveConversationBMessages([]);
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));

    conversationAMessages = [succeededAssistant];
    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));

    await waitFor(() => expect(playSound).toHaveBeenCalledWith('success-sound'));
    expect(showCompletionNotification).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: 'run failure',
      terminalMessage: { ...succeededAssistant, runStatus: 'failed' as const },
    },
    {
      label: 'delivery failure',
      terminalMessage: {
        ...succeededAssistant,
        resultDeliveryState: 'delivery_failed' as const,
      },
    },
  ])(
    'keeps the foreground $label system notification silent while preserving its sound',
    async ({ terminalMessage }) => {
      vi.spyOn(document, 'hasFocus').mockReturnValue(true);
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);

      renderProjectView({
        ...config,
        notifications: {
          ...config.notifications!,
          desktopEnabled: true,
        },
      });

      await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
      await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

      fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
      await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
      resolveConversationBMessages?.([]);
      await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));

      conversationAMessages = [terminalMessage];
      fireEvent.click(screen.getByTestId('conversation-select-conv-a'));

      await waitFor(() => expect(playSound).toHaveBeenCalledWith('failure-sound'));
      expect(showCompletionNotification).not.toHaveBeenCalled();
    },
  );

  it('downgrades a reloaded terminal Design run whose file writes never landed', async () => {
    conversationAMessages = [
      {
        ...succeededAssistant,
        content: '',
        sessionMode: 'design',
        events: [
          { kind: 'text', text: 'I finished the design.' },
          {
            kind: 'tool_use',
            id: 'write-1',
            name: 'Write',
            input: { file_path: 'index.html', content: '<!doctype html>' },
          },
        ],
        preTurnFileNames: [],
        producedFiles: undefined,
        traceObjectFiles: undefined,
      },
    ];
    fetchChatRunStatus.mockResolvedValue({
      id: 'run-a',
      status: 'succeeded',
      createdAt: 1,
      updatedAt: 2,
      exitCode: 0,
      signal: null,
    });

    renderProjectView();

    await waitFor(() => {
      const recoveredMessage = saveMessage.mock.calls
        .map((call) => call[2] as ChatMessage)
        .find((message) => message.id === succeededAssistant.id && message.resultDeliveryState === 'no_result');
      expect(recoveredMessage).toMatchObject({
        runStatus: 'succeeded',
        resultDeliveryState: 'no_result',
        producedFiles: [],
        traceObjectFiles: [],
      });
      expect(recoveredMessage?.events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'status',
            label: 'error',
            code: 'ARTIFACT_NOT_FOUND',
          }),
        ]),
      );
    });
    expect(screen.getByTestId('chat-error').textContent).toBe('chat.runError.artifactMissingMessage');
    expect(reattachDaemonRun).not.toHaveBeenCalled();
  });

  it('trusts the daemon artifact count when browser file reconciliation misses delivered output', async () => {
    conversationAMessages = [
      {
        ...succeededAssistant,
        content: '',
        sessionMode: 'design',
        events: [
          { kind: 'text', text: 'I finished the design.' },
          {
            kind: 'tool_use',
            id: 'write-1',
            name: 'Write',
            input: { file_path: 'index.html', content: '<!doctype html>' },
          },
        ],
        preTurnFileNames: [],
        producedFiles: undefined,
        traceObjectFiles: undefined,
      },
    ];
    fetchChatRunStatus.mockResolvedValue({
      id: 'run-a',
      status: 'succeeded',
      createdAt: 1,
      updatedAt: 2,
      exitCode: 0,
      signal: null,
      artifactCount: 1,
    });

    renderProjectView();

    await waitFor(() => {
      const recoveredMessage = saveMessage.mock.calls
        .map((call) => call[2] as ChatMessage)
        .find(
          (message) =>
            message.id === succeededAssistant.id
            && message.resultDeliveryState === 'delivered',
        );
      expect(recoveredMessage).toMatchObject({
        runStatus: 'succeeded',
        resultDeliveryState: 'delivered',
        producedFiles: [],
        traceObjectFiles: [],
      });
      expect(recoveredMessage?.events).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ARTIFACT_NOT_FOUND' }),
        ]),
      );
    });
    expect(screen.getByTestId('chat-error').textContent).toBe('');
    expect(reattachDaemonRun).not.toHaveBeenCalled();
  });

  it('keeps a reloaded report-only Design run without file writes on the success path', async () => {
    // Prose-only turns (image analysis, audits) are legitimate zero-file
    // Design results (#5714, #5718); reload must not downgrade them.
    conversationAMessages = [
      {
        ...succeededAssistant,
        content: '',
        sessionMode: 'design',
        events: [{ kind: 'text', text: 'The hero image contrast is too low.' }],
        preTurnFileNames: [],
        producedFiles: undefined,
        traceObjectFiles: undefined,
      },
    ];
    fetchChatRunStatus.mockResolvedValue({
      id: 'run-a',
      status: 'succeeded',
      createdAt: 1,
      updatedAt: 2,
      exitCode: 0,
      signal: null,
    });

    renderProjectView();

    await waitFor(() => {
      const recoveredMessage = saveMessage.mock.calls
        .map((call) => call[2] as ChatMessage)
        .find(
          (message) =>
            message.id === succeededAssistant.id && message.producedFiles !== undefined,
        );
      expect(recoveredMessage).toMatchObject({
        runStatus: 'succeeded',
        producedFiles: [],
        traceObjectFiles: [],
      });
      expect(recoveredMessage?.resultDeliveryState).toBeUndefined();
      expect(recoveredMessage?.events).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ARTIFACT_NOT_FOUND' }),
        ]),
      );
    });
    expect(screen.getByTestId('chat-error').textContent).toBe('');
    expect(reattachDaemonRun).not.toHaveBeenCalled();
  });

  it('does not reload or reattach when selecting the active streaming conversation', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    listMessages.mockClear();
    reattachDaemonRun.mockClear();

    fireEvent.click(screen.getByTestId('conversation-select-conv-a'));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByTestId('streaming-state').textContent).toBe('streaming');
    expect(listMessages).not.toHaveBeenCalled();
    expect(reattachDaemonRun).not.toHaveBeenCalled();
  });

  it('keeps Stop hidden and Send disabled until active-run cancellation is attached', async () => {
    fetchChatRunStatus.mockImplementation(async () => new Promise(() => {}));

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', true);

    fireEvent.click(screen.getByTestId('send-message'));

    expect(streamViaDaemon).not.toHaveBeenCalled();
    expect(reattachDaemonRun).not.toHaveBeenCalled();
  });

  it('queues a logical submission only once when its stable request id is retried', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message-stable-request'));
    fireEvent.click(screen.getByTestId('send-message-stable-request'));

    await waitFor(() => expect(screen.getByTestId('send-queued-0')).toBeTruthy());
    expect(screen.queryByTestId('send-queued-1')).toBeNull();
  });

  it('reuses a queued submission request id when the daemon run starts', async () => {
    let finishReattach: (() => void) | null = null;
    let reattachHandlers: { onDone: () => void } | null = null;
    reattachDaemonRun.mockImplementation(async (input: unknown) => {
      reattachHandlers = (input as { handlers: { onDone: () => void } }).handlers;
      return new Promise<void>((resolve) => {
        finishReattach = resolve;
      });
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message-stable-request'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0')).toBeTruthy());

    await act(async () => {
      reattachHandlers?.onDone();
      finishReattach?.();
    });

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      clientRequestId: 'submission-1',
    }));
  });

  it('interrupts the active run and flushes the prioritized queued send when send-now is clicked while busy', async () => {
    let finishReattach: (() => void) | null = null;
    let reattachHandlers: { onDone: () => void } | null = null;
    reattachDaemonRun.mockImplementation(async (input: unknown) => {
      reattachHandlers = (input as { handlers: { onDone: () => void } }).handlers;
      return new Promise<void>((resolve) => {
        finishReattach = resolve;
      });
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message'));
    fireEvent.click(screen.getByTestId('send-message-alt'));

    await waitFor(() => expect(screen.getByTestId('send-queued-1')).toBeTruthy());
    expect(streamViaDaemon).not.toHaveBeenCalled();

    // Send-now on the second queued item while the conversation is still
    // busy. The chosen UX is "interrupt the running turn and send this item
    // now" — so this must stop the in-flight run and flush the prioritized
    // send WITHOUT waiting for the active run to finish on its own. Stopping
    // first keeps runs from overlapping. The reattach promise is never
    // resolved here on purpose: a regression that only reorders the queue
    // (without stopping) would leave the conversation busy forever and never
    // call streamViaDaemon.
    fireEvent.click(screen.getByTestId('send-queued-1'));

    // The in-flight turn is canceled (interrupted), not left running.
    await waitFor(() =>
      expect(screen.getByTestId('assistant-summary').textContent).toContain('canceled'),
    );

    // ...and the prioritized queued send flushes immediately afterward, with
    // no manual completion of the reattach run.
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    const payload = streamViaDaemon.mock.calls[0]?.[0] as {
      history?: Array<{ role: string; content: string }>;
    };
    expect(payload.history?.at(-1)).toMatchObject({ role: 'user', content: 'hello from c' });
  });

  it('ignores completion side effects when the interrupted run reports canceled and done late', async () => {
    const queuedSend = {
      id: 'queued-1',
      conversationId: 'conv-a',
      prompt: 'hello from c',
      attachments: [],
      createdAt: 1,
    };
    window.localStorage.setItem(
      'pixo:chat-queued-sends:project-1:v1',
      JSON.stringify([queuedSend]),
    );

    conversationAMessages = [];
    const daemonRuns: Array<{
      handlers: { onDone: (fullText?: string) => void };
      onRunCreated?: (runId: string) => void;
      onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
    }> = [];
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        handlers: { onDone: (fullText?: string) => void };
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      daemonRuns.push(options);
      options.onRunCreated?.(`run-${daemonRuns.length}`);
      options.onRunStatus?.('running');
    });

    renderProjectView(
      config,
      project,
      [{ id: 'agent-1', name: 'OpenCode', bin: 'opencode', available: true, models: [] }],
    );

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0')).toBeTruthy());

    fireEvent.click(screen.getByTestId('send-queued-0'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByTestId('conversation-latest-runs').textContent).toContain('conv-a:running'),
    );
    fetchProjectFiles.mockClear();

    await act(async () => {
      daemonRuns[0]?.onRunStatus?.('canceled');
      daemonRuns[0]?.handlers.onDone('interrupted done');
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });

    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));
    expect(screen.getByTestId('workspace-streaming-state').textContent).toBe('streaming');
    expect(screen.getByTestId('conversation-latest-runs').textContent).toContain('conv-a:running');
    expect(fetchProjectFiles).not.toHaveBeenCalled();
    expect(streamViaDaemon).toHaveBeenLastCalledWith(expect.objectContaining({
      conversationId: 'conv-a',
      history: expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: 'hello from c' }),
      ]),
    }));
  });

  it('does not surface a stale failure banner when the interrupted run errors late', async () => {
    const queuedSend = {
      id: 'queued-1',
      conversationId: 'conv-a',
      prompt: 'hello from c',
      attachments: [],
      createdAt: 1,
    };
    window.localStorage.setItem(
      'pixo:chat-queued-sends:project-1:v1',
      JSON.stringify([queuedSend]),
    );

    conversationAMessages = [];
    const daemonRuns: Array<{
      handlers: { onDone: (fullText?: string) => void; onError: (err: Error) => void };
      onRunCreated?: (runId: string) => void;
      onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
    }> = [];
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        handlers: { onDone: (fullText?: string) => void; onError: (err: Error) => void };
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      daemonRuns.push(options);
      options.onRunCreated?.(`run-${daemonRuns.length}`);
      options.onRunStatus?.('running');
    });

    renderProjectView(
      config,
      project,
      [{ id: 'agent-1', name: 'OpenCode', bin: 'opencode', available: true, models: [] }],
    );

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId('send-queued-0')).toBeTruthy());

    // Interrupt: send-now stops the first run and flushes the queued send.
    fireEvent.click(screen.getByTestId('send-queued-0'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    // The superseded run loses its terminal SSE and surfaces a late error. It
    // must not paint a global failure banner over the live replacement run.
    await act(async () => {
      daemonRuns[0]?.handlers.onError(new Error('daemon stream disconnected before run completed'));
    });

    expect(screen.getByTestId('chat-error').textContent).toBe('');
    expect(screen.getByTestId('streaming-state').textContent).toBe('streaming');
    expect(screen.getByTestId('conversation-latest-runs').textContent).toContain('conv-a:running');
  });

  it('does not surface a stale failure banner when an interrupted reattached run errors late', async () => {
    // conv-a starts with a reattached run in flight (the screenshot scenario:
    // the agent was already streaming when the user queued a turn).
    let reattachHandlers: { onError: (err: Error) => void } | null = null;
    reattachDaemonRun.mockImplementation(async (input: unknown) => {
      reattachHandlers = (input as { handlers: { onError: (err: Error) => void } }).handlers;
      return new Promise<void>(() => {});
    });
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      options.onRunCreated?.('run-replacement');
      options.onRunStatus?.('running');
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b'));

    // Interrupt the reattached run; the queued send flushes as the replacement.
    fireEvent.click(screen.getByTestId('send-queued-0'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('streaming-state').textContent).toBe('streaming');

    // The superseded reattached run errors late (lost terminal SSE). It must
    // not paint a global failure banner over the live replacement run.
    await act(async () => {
      reattachHandlers?.onError(new Error('daemon stream disconnected before run completed'));
    });

    expect(screen.getByTestId('chat-error').textContent).toBe('');
    expect(screen.getByTestId('streaming-state').textContent).toBe('streaming');
  });

  it('runs a normal run completion even after its terminal status cleared the active refs', async () => {
    // The daemon emits the terminal onRunStatus *before* onDone, and that
    // terminal status clears the run's active refs. onDone must still apply the
    // normal completion flow (file refresh, artifact/produced-file attach) — the
    // superseded-run guard must not mistake a cleared slot for a takeover.
    conversationAMessages = [];
    const daemonRuns: Array<{
      handlers: { onDone: (fullText?: string) => void };
      onRunCreated?: (runId: string) => void;
      onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
    }> = [];
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        handlers: { onDone: (fullText?: string) => void };
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      daemonRuns.push(options);
      options.onRunCreated?.(`run-${daemonRuns.length}`);
      options.onRunStatus?.('running');
    });

    renderProjectView(
      config,
      project,
      [{ id: 'agent-1', name: 'OpenCode', bin: 'opencode', available: true, models: [] }],
    );

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));

    fetchProjectFiles.mockClear();

    await act(async () => {
      // Terminal status first (clears the active refs), then onDone.
      daemonRuns[0]?.onRunStatus?.('succeeded');
      daemonRuns[0]?.handlers.onDone('completed output');
    });

    // The completion flow ran: it refetches the file list to attach produced
    // files, and the conversation's latest run reflects success.
    await waitFor(() => expect(fetchProjectFiles).toHaveBeenCalled());
    expect(screen.getByTestId('conversation-latest-runs').textContent).toContain('conv-a:succeeded');
  });

  it('skips an interrupted reattached run\'s completion side effects when it finishes late', async () => {
    // The interrupted run is tagged superseded synchronously at send-now time
    // (before handleStop clears the refs), so its late onDone — which the
    // daemon still delivers for the canceled run — must not run the completion
    // flow (file refresh, artifact persist, produced-file attach) even though
    // it could land before the replacement send attaches.
    let reattachHandlers: { onDone: () => void } | null = null;
    reattachDaemonRun.mockImplementation(async (input: unknown) => {
      reattachHandlers = (input as { handlers: { onDone: () => void } }).handlers;
      return new Promise<void>(() => {});
    });
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      options.onRunCreated?.('run-replacement');
      options.onRunStatus?.('running');
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b'));

    fireEvent.click(screen.getByTestId('send-queued-0'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));

    fetchProjectFiles.mockClear();

    // The superseded reattached run finishes late.
    await act(async () => {
      reattachHandlers?.onDone();
    });

    // Its completion side effects (which refetch the file list) did not run.
    expect(fetchProjectFiles).not.toHaveBeenCalled();
  });

  it('auto-starts queued sends one at a time in the same event flush after the active run becomes terminal', async () => {
    let finishReattach: (() => void) | null = null;
    let reattachHandlers: { onDone: () => void } | null = null;
    const daemonRuns: Array<{
      handlers: { onDone: (fullText?: string) => void };
      onRunCreated?: (runId: string) => void;
      onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
    }> = [];

    reattachDaemonRun.mockImplementation(async (input: unknown) => {
      reattachHandlers = (input as { handlers: { onDone: () => void } }).handlers;
      return new Promise<void>((resolve) => {
        finishReattach = resolve;
      });
    });
    streamViaDaemon.mockImplementation(async (input: unknown) => {
      const options = input as {
        handlers: { onDone: (fullText?: string) => void };
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
      };
      daemonRuns.push(options);
      options.onRunCreated?.(`run-${daemonRuns.length}`);
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message'));
    fireEvent.click(screen.getByTestId('send-message-alt'));

    await waitFor(() => expect(screen.getByTestId('send-queued-1').textContent).toBe('hello from c'));

    await act(async () => {
      reattachHandlers?.onDone();
      finishReattach?.();
    });

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        history: expect.arrayContaining([
          expect.objectContaining({ role: 'user', content: 'hello from b' }),
        ]),
      }),
    );
    expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from c');
    expect(screen.queryByTestId('send-queued-1')).toBeNull();

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    expect(streamViaDaemon).toHaveBeenCalledTimes(1);

    // Terminal status is the drain signal. Freeze timers before delivering it:
    // the next send must begin from this React update/effect cycle, without a
    // polling interval or a delayed retry (the reported regression was ~20s).
    vi.useFakeTimers();
    try {
      await act(async () => {
        daemonRuns[0]?.onRunStatus?.('succeeded');
        daemonRuns[0]?.handlers.onDone('first done');
      });
      expect(streamViaDaemon).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
    expect(streamViaDaemon.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        history: expect.arrayContaining([
          expect.objectContaining({ role: 'user', content: 'hello from c' }),
        ]),
      }),
    );
    expect(screen.queryByTestId('send-queued-0')).toBeNull();
  });

  describe('after a turn that did not finish or asks something', () => {
    type Followed = {
      handlers: { onDelta: (delta: string) => void; onDone: (fullText?: string) => void; onError: (error: Error) => void };
      onRunCreated?: (runId: string) => void;
      onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
    };
    let current: Followed | null = null;
    const started: Followed[] = [];

    async function queueTwoBehindTheRunningTurn(renderProject = project) {
      started.length = 0;
      reattachDaemonRun.mockImplementation(async (input: unknown) => {
        current = input as Followed;
        return new Promise<void>(() => {});
      });
      streamViaDaemon.mockImplementation(async (input: unknown) => {
        started.push(input as Followed);
        started.at(-1)!.onRunCreated?.(`run-${started.length}`);
      });
      const view = renderProjectView(config, renderProject);
      await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));
      fireEvent.click(screen.getByTestId('send-message'));
      fireEvent.click(screen.getByTestId('send-message-alt'));
      await waitFor(() => expect(screen.getByTestId('send-queued-1')).toBeTruthy());
      expect(screen.getByTestId('queue-hold').textContent).toBe('null');
      return view;
    }
    const settle = () => act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 20)); });
    async function end(how: 'stopped' | 'failed') {
      if (how === 'stopped') {
        fireEvent.click(screen.getByTestId('stop'));
      } else {
        await act(async () => {
          current?.onRunStatus?.('failed');
          current?.handlers.onError(new Error('usage limit reached'));
        });
      }
      await waitFor(() => expect(screen.getByTestId('assistant-summary').textContent).toContain(how === 'stopped' ? '|canceled|' : '|failed|'));
      await settle();
    }

    it.each(['stopped', 'failed'] as const)('keeps queued messages waiting when the turn was %s, also after coming back', async (how) => {
      const view = await queueTwoBehindTheRunningTurn();
      await end(how);
      expect(streamViaDaemon).not.toHaveBeenCalled();
      expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b');
      expect(screen.getByTestId('send-queued-1').textContent).toBe('hello from c');
      expect(screen.getByTestId('queue-hold').textContent).toBe('unfinished');

      conversationAMessages = [{ ...runningAssistant, runStatus: how === 'stopped' ? 'canceled' : 'failed', endedAt: 5 }];
      view.unmount();
      renderProjectView();
      await waitFor(() => expect(screen.getByTestId('send-queued-1')).toBeTruthy());
      await settle();
      expect(streamViaDaemon).not.toHaveBeenCalled();
    });

    const FORM = '<question-form id="view" title="One detail">{"questions":[{"id":"view","label":"Which view?","type":"radio","options":["Side","Above"]}]}</question-form>';
    const PLAN = 'Step 4 of 5: Plan\nStage 1: Run\nStage 2: Race\nReady for approval.';
    /** The turn finishes with this as the end of its reply. */
    async function finish(turn: Followed | null, text: string) {
      await act(async () => {
        turn?.handlers.onDelta(text);
        turn?.onRunStatus?.('succeeded');
        turn?.handlers.onDone('');
      });
      await settle();
    }
    const prompts = () => streamViaDaemon.mock.calls.map(([call]) => (call as { history: ChatMessage[] }).history.at(-1)?.content);

    it('keeps queued messages behind a question, and sends what the user types as the answer', async () => {
      await queueTwoBehindTheRunningTurn();
      await finish(current, FORM);
      expect(prompts()).toEqual([]);
      expect(screen.getByTestId('queue-hold').textContent).toBe('asked');

      fireEvent.click(screen.getByTestId('send-message-with-context'));
      await waitFor(() => expect(prompts()).toEqual(['hello with staged context']));
      expect(screen.getByTestId('send-queued-1').textContent).toBe('hello from c');
      expect(screen.queryByTestId('send-queued-2')).toBeNull();

      await finish(started[0]!, 'done');
      expect(prompts()).toEqual(['hello with staged context', 'hello from b']);
    });

    it('goes on after a finished stage, whose question the queued message answers', async () => {
      await queueTwoBehindTheRunningTurn();
      await finish(current, `Stage 1 of 3: Run\nStage complete.\n${FORM}`);
      expect(prompts()).toEqual(['hello from b']);
    });

    it('keeps queued messages behind a plan until the message that starts the build is out', async () => {
      const planning: Project = { ...project, metadata: { kind: 'prototype', gamePlan: { status: 'planning', startedAt: 1 } } };
      const view = await queueTwoBehindTheRunningTurn(planning);
      await finish(current, PLAN);
      expect(prompts()).toEqual([]);
      expect(screen.getByTestId('queue-hold').textContent).toBe('asked');

      view.rerender(projectViewElement(config, { ...planning, updatedAt: 2, metadata: { kind: 'prototype', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2, approvedPlan: PLAN } } }));
      await settle();
      expect(prompts()).toEqual([]);

      fireEvent.click(screen.getByTestId('send-message-with-context'));
      await waitFor(() => expect(prompts()).toEqual(['hello with staged context']));
      await finish(started[0]!, 'done');
      expect(prompts()).toEqual(['hello with staged context', 'hello from b']);
    });

    it('goes on after a reply that only lists the approved plan again', async () => {
      await queueTwoBehindTheRunningTurn({ ...project, metadata: { kind: 'prototype', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2, approvedPlan: PLAN } } });
      await finish(current, 'Step 4 of 5: Plan\nStage 1 of 2: Run\nStage 2 of 2: Race\nStage 1 is done, stage 2 is next.');
      expect(prompts()).toEqual(['hello from b']);
    });

    /** The running turn shows this, and the user sends a third message, which is queued. */
    async function typeWhileItShows(turn: Followed | null, text: string) {
      await act(async () => { turn?.handlers.onDelta(text); });
      await waitFor(() => expect(screen.getByTestId('assistant-summary').textContent).toContain('</question-form>'));
      fireEvent.click(screen.getByTestId('send-message-with-context'));
      await waitFor(() => expect(screen.getByTestId('send-queued-2').textContent).toBe('hello with staged context'));
    }

    it('sends what the user typed under a question first, also when the turn ended while the page was closed', async () => {
      const view = await queueTwoBehindTheRunningTurn();
      await typeWhileItShows(current, FORM);
      expect(prompts()).toEqual([]);
      view.unmount();
      conversationAMessages = [{ ...runningAssistant, content: FORM, runStatus: 'succeeded', endedAt: Date.now() }];
      renderProjectView();
      await waitFor(() => expect(prompts()).toEqual(['hello with staged context']));
      await settle();
      expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b');
      expect(screen.getByTestId('send-queued-1').textContent).toBe('hello from c');
      expect(screen.queryByTestId('send-queued-2')).toBeNull();

      await finish(started[0]!, 'done');
      expect(prompts()).toEqual(['hello with staged context', 'hello from b']);
    });

    it('keeps the order when the reply asks nothing in the end, and takes no message for the answer to a later question', async () => {
      await queueTwoBehindTheRunningTurn();
      await typeWhileItShows(current, `Stage 1 of 3: Run\nStage complete.\n${FORM}`);
      await finish(current, '');
      expect(prompts()).toEqual(['hello from b']);

      await finish(started[0]!, FORM);
      expect(screen.getByTestId('queue-hold').textContent).toBe('asked');
      expect(prompts()).toEqual(['hello from b']);

      fireEvent.click(screen.getByTestId('send-queued-0'));
      await waitFor(() => expect(prompts()).toEqual(['hello from b', 'hello from c']));
    });

    it('sends the message the user picked, not the answer, when they stop the turn for it', async () => {
      await queueTwoBehindTheRunningTurn();
      await typeWhileItShows(current, FORM);
      fireEvent.click(screen.getByTestId('send-queued-1'));
      await waitFor(() => expect(prompts()).toEqual(['hello from c']));
    });

    it('goes on with the queue once the user sends one and it finishes', async () => {
      await queueTwoBehindTheRunningTurn();
      await end('stopped');
      fireEvent.click(screen.getByTestId('send-queued-0'));
      await waitFor(() => expect(started).toHaveLength(1));
      expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from c');
      await act(async () => {
        started[0]!.onRunStatus?.('succeeded');
        started[0]!.handlers.onDone('done');
      });
      await waitFor(() => expect(started).toHaveLength(2));
      expect(screen.queryByTestId('send-queued-0')).toBeNull();
    });

    it('does not spend the rest of the queue on the same failure', async () => {
      await queueTwoBehindTheRunningTurn();
      await end('failed');
      fireEvent.click(screen.getByTestId('send-queued-0'));
      await waitFor(() => expect(started).toHaveLength(1));
      await act(async () => {
        started[0]!.onRunStatus?.('failed');
        started[0]!.handlers.onError(new Error('usage limit reached'));
      });
      await settle();
      expect(started).toHaveLength(1);
      expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from c');
    });
  });

  it('restores queued sends after the project view remounts', async () => {
    reattachDaemonRun.mockImplementation(async () => new Promise<void>(() => {}));

    const firstRender = renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('streaming'));

    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b'));

    firstRender.unmount();
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-queued-0').textContent).toBe('hello from b'));
  });

  it('restores only one queued send for each stable request id', async () => {
    reattachDaemonRun.mockImplementation(async () => new Promise<void>(() => {}));
    const duplicateQueuedSend = {
      id: 'submission-1',
      conversationId: 'conv-a',
      prompt: 'hello from stable request',
      attachments: [],
      meta: { clientRequestId: 'submission-1' },
      createdAt: 1,
    };
    window.localStorage.setItem(
      'pixo:chat-queued-sends:project-1:v1',
      JSON.stringify([duplicateQueuedSend, duplicateQueuedSend]),
    );

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('send-queued-0')).toBeTruthy());
    expect(screen.queryByTestId('send-queued-1')).toBeNull();
  });

  it('surfaces conversation message load errors and keeps sends disabled until messages load', async () => {
    let conversationBLoadAttempts = 0;
    listMessages.mockImplementation(async (_projectId: string, conversationId: string) => {
      if (conversationId === 'conv-a') return [];
      if (conversationId === 'conv-b') {
        conversationBLoadAttempts += 1;
        if (conversationBLoadAttempts === 1) throw new Error('messages unavailable');
        return [];
      }
      return [];
    });

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));

    await waitFor(() => expect(screen.getByTestId('chat-error').textContent).toBe('project.conversationsLoadFailed'));
    await waitFor(() => expect(screen.getByTestId('streaming-state').textContent).toBe('idle'));
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', true);
    expect(screen.getByTestId('workspace-streaming-state').textContent).toBe('streaming');

    fireEvent.click(screen.getByTestId('send-message'));

    expect(streamViaDaemon).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));

    await waitFor(() => expect(conversationBLoadAttempts).toBe(2));
    await waitFor(() => expect(screen.getByTestId('chat-error').textContent).toBe(''));
    expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false);
  });

  it('does not rename an existing named project when sending the first message in an empty conversation', async () => {
    const namedProject: Project = {
      ...project,
      name: 'Imported Client Folder',
      metadata: { kind: 'prototype', nameSource: 'user' },
    };
    const emptyConversation: Conversation = {
      id: 'conv-empty',
      projectId: namedProject.id,
      title: null,
      createdAt: 1,
      updatedAt: 1,
    };
    listConversations.mockResolvedValue([emptyConversation]);
    listMessages.mockResolvedValue([]);
    fetchChatRunStatus.mockResolvedValue(null);

    renderProjectView(config, namedProject);

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-empty'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(patchProject).not.toHaveBeenCalledWith(
      namedProject.id,
      expect.objectContaining({ name: expect.any(String) }),
    );
  });

  it('keeps the title an empty conversation was created with on its first turn', async () => {
    // A conversation opened for the next build stage is created as "阶段 3 / 共 3"; its first
    // message must not rename it after its own opening words.
    const stageConversation: Conversation = {
      id: 'conv-stage',
      projectId: project.id,
      title: '阶段 3 / 共 3',
      createdAt: 1,
      updatedAt: 1,
    };
    listConversations.mockResolvedValue([stageConversation]);
    listMessages.mockResolvedValue([]);
    fetchChatRunStatus.mockResolvedValue(null);

    renderProjectView(config, project);

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-stage'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(patchConversation).not.toHaveBeenCalledWith(
      project.id,
      stageConversation.id,
      expect.objectContaining({ title: expect.any(String) }),
    );
  });

  it('replaces a raw prompt-head project name with the first prompt summary', async () => {
    const promptNamedProject: Project = {
      ...project,
      name: 'hello from b',
      metadata: { kind: 'prototype', nameSource: 'prompt' },
    };
    const emptyConversation: Conversation = {
      id: 'conv-empty',
      projectId: promptNamedProject.id,
      title: null,
      createdAt: 1,
      updatedAt: 1,
    };
    listConversations.mockResolvedValue([emptyConversation]);
    listMessages.mockResolvedValue([]);
    fetchChatRunStatus.mockResolvedValue(null);

    renderProjectView(config, promptNamedProject);

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-empty'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() =>
      expect(patchConversation).toHaveBeenCalledWith(
        promptNamedProject.id,
        emptyConversation.id,
        { title: 'Hello From B' },
      ),
    );
    await waitFor(() =>
      expect(patchProject).toHaveBeenCalledWith(
        promptNamedProject.id,
        expect.objectContaining({
          name: 'Hello From B',
          metadata: expect.objectContaining({ nameSource: 'prompt' }),
        }),
      ),
    );
  });

  it('replaces the first-turn fallback title with an agent-generated title', async () => {
    const promptNamedProject: Project = {
      ...project,
      name: 'hello from b',
      metadata: { kind: 'prototype', nameSource: 'prompt' },
    };
    const emptyConversation: Conversation = {
      id: 'conv-empty',
      projectId: promptNamedProject.id,
      title: null,
      createdAt: 1,
      updatedAt: 1,
    };
    listConversations.mockResolvedValue([emptyConversation]);
    listMessages.mockResolvedValue([]);
    fetchChatRunStatus.mockResolvedValue(null);
    streamViaDaemon.mockImplementation(async (input: {
      handlers: { onAgentEvent: (event: { kind: 'conversation_title'; title: string }) => void };
    }) => {
      input.handlers.onAgentEvent({ kind: 'conversation_title', title: 'Agent Title' });
    });

    renderProjectView(config, promptNamedProject);

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-empty'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      titleGeneration: { enabled: true },
    }));
    await waitFor(() =>
      expect(patchConversation).toHaveBeenCalledWith(
        promptNamedProject.id,
        emptyConversation.id,
        { title: 'Agent Title' },
      ),
    );
    await waitFor(() =>
      expect(patchProject).toHaveBeenCalledWith(
        promptNamedProject.id,
        expect.objectContaining({
          name: 'Agent Title',
          metadata: expect.objectContaining({ nameSource: 'agent' }),
        }),
      ),
    );
  });

  it('forwards staged skill and external context selections into the next daemon run payload', async () => {
    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    fireEvent.click(screen.getByTestId('conversation-select-conv-b'));
    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-b'));
    act(() => {
      resolveConversationBMessages?.([]);
    });
    await waitFor(() => expect(screen.getByTestId('send-message-with-context')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message-with-context'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      skillId: null,
      skillIds: ['deck-builder'],
      context: {
        skillIds: ['deck-builder'],
        mcpServerIds: ['slack'],
      },
      history: expect.arrayContaining([
        expect.objectContaining({ role: 'user', content: 'hello with staged context' }),
      ]),
    }));
  });

  it('notifies when a BYOK OpenCode chat completes without a daemon run status transition', async () => {
    listConversations.mockResolvedValue(
      conversations.map((conversation) => ({ ...conversation, sessionMode: 'chat' as const })),
    );
    listMessages.mockResolvedValue([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    streamViaDaemon.mockImplementation(async (options: {
      handlers: { onDelta: (delta: string) => void; onDone: () => void };
    }) => {
      options.handlers.onDelta('api response');
      options.handlers.onDone();
    });

    renderProjectView({
      ...config,
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: 'byok-test-key',
      baseUrl: 'https://api.openai.com/v1',
      model: 'api-model',
    });

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'byok-opencode',
      byokProvider: expect.objectContaining({
        protocol: 'openai',
        apiKey: 'byok-test-key',
        baseUrl: 'https://api.openai.com/v1',
        model: 'api-model',
      }),
      model: 'api-model',
    }));
    await waitFor(() => expect(playSound).toHaveBeenCalledWith('success-sound'));
  });

  it.each([false, true])('retains a blocked hosted draft with signedIn=%s and no funds', async (signedIn) => {
    listMessages.mockResolvedValue([]);
    const { setOpenPixoAccountStatus, setOpenPixoCredits, resetOpenPixoAccountStoreForTests } =
      await import('../../src/hooks/useOpenPixoAccount');
    try {
      setOpenPixoAccountStatus({ availability: 'available', signedIn } as Parameters<typeof setOpenPixoAccountStatus>[0]);
      if (signedIn) setOpenPixoCredits({ available: 0 } as Parameters<typeof setOpenPixoCredits>[0]);
      const onOpenSettings = vi.fn();
      const id = 'openpixo-agent';
      renderProjectView({ ...config, agentId: id }, project, [
        { id, name: 'OpenPixo', bin: 'opencode', available: true, models: [] },
      ], { onOpenSettings });
      await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));
      fireEvent.click(screen.getByTestId('send-message'));
      await waitFor(() => expect(onComposerResult).toHaveBeenCalledWith('restore-draft'));
      expect(onOpenSettings).toHaveBeenCalledWith('account', { modal: true });
      expect(streamViaDaemon).not.toHaveBeenCalled();
      expect(saveMessage).not.toHaveBeenCalled();
    } finally {
      resetOpenPixoAccountStoreForTests();
    }
  });

  it('hands back a rejected composer draft for a missing runtime without creating a turn', async () => {
    listMessages.mockResolvedValue([]);
    const onOpenSettings = vi.fn();
    renderProjectView({ ...config, agentId: null }, project, [], { onOpenSettings });
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByTestId('send-message'));
    await waitFor(() => expect(onComposerResult).toHaveBeenCalledWith('restore-draft'));
    expect(onOpenSettings).toHaveBeenCalledWith('execution', { modal: true });
    expect(streamViaDaemon).not.toHaveBeenCalled();
    expect(saveMessage).not.toHaveBeenCalled();
  });

  it.each([
    {
      mode: 'api' as const,
      agentId: 'agent-1',
      missing: 'API key',
      apiKey: '',
      model: 'api-model',
      reason: 'api_key_required' as const,
    },
    {
      mode: 'api' as const,
      agentId: 'agent-1',
      missing: 'model',
      apiKey: 'test-key',
      model: '',
      reason: 'model_required' as const,
    },
    {
      mode: 'daemon' as const,
      agentId: 'byok-opencode',
      missing: 'API key through the daemon selector',
      apiKey: '',
      model: 'api-model',
      reason: 'api_key_required' as const,
    },
  ])(
    'opens Settings and blocks a BYOK send with a missing $missing',
    async ({ mode, agentId, apiKey, model, reason }) => {
      listMessages.mockResolvedValue([]);
      const onOpenSettings = vi.fn();

      renderProjectView(
        {
          ...config,
          mode,
          agentId,
          apiProtocol: 'openai',
          apiKey,
          baseUrl: 'https://api.openai.com/v1',
          model,
        },
        project,
        undefined,
        { onOpenSettings },
      );

      await waitFor(() =>
        expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'),
      );
      await waitFor(() =>
        expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false),
      );

      fireEvent.click(screen.getByTestId('send-message'));

      await waitFor(() => expect(onOpenSettings).toHaveBeenCalledWith('execution', { modal: true }));
      await waitFor(() => expect(onComposerResult).toHaveBeenCalledWith('restore-draft'));
      expect(analyticsTrackMock).toHaveBeenCalledWith(
        'byok_preflight_blocked',
        {
          source: 'run',
          reason,
          provider_id: 'openai',
          active_execution_mode: mode === 'api' ? 'byok' : 'local_cli',
        },
        undefined,
      );
      expect(analyticsTrackMock).toHaveBeenCalledWith(
        'surface_view',
        expect.objectContaining({
          page_name: 'chat_panel',
          area: 'chat_composer',
          element: 'run_start_blocked',
          task_execution_id: expect.any(String),
          recovery_action_instance_id: expect.stringMatching(/^blocked:/),
          block_reason: reason,
          agent_provider_id: 'openai',
          model_id: model.trim() || 'default',
        }),
        undefined,
      );
      expect(streamViaDaemon).not.toHaveBeenCalled();
      expect(saveMessage).not.toHaveBeenCalled();
    },
  );

  it.each([
    'http://localhost:11434',
    'http://127.0.0.1:11434',
    'http://[::1]:11434',
  ])('routes keyless local Ollama BYOK chats at %s through OpenCode with provider metadata', async (baseUrl) => {
    listMessages.mockResolvedValue([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

    renderProjectView({
      ...config,
      mode: 'api',
      apiProtocol: 'ollama',
      apiKey: '',
      baseUrl,
      model: 'llama3.2',
    });

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'byok-opencode',
      byokProvider: expect.objectContaining({
        protocol: 'ollama',
        apiKey: '',
        baseUrl,
        model: 'llama3.2',
        requiresApiKey: false,
      }),
      model: 'llama3.2',
    }));
  });

  it('routes the keyless vLLM BYOK preset through OpenCode with provider metadata', async () => {
    listMessages.mockResolvedValue([]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

    renderProjectView({
      ...config,
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: '',
      baseUrl: 'http://127.0.0.1:8000/v1',
      apiProviderBaseUrl: 'http://127.0.0.1:8000/v1',
      model: 'model',
    });

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon).toHaveBeenCalledWith(expect.objectContaining({
      agentId: 'byok-opencode',
      byokProvider: expect.objectContaining({
        protocol: 'openai',
        baseUrl: 'http://127.0.0.1:8000/v1',
        model: 'model',
        requiresApiKey: false,
      }),
      model: 'model',
    }));
  });

  it('keeps Bedrock BYOK chats on the client-side unsupported path', async () => {
    listMessages.mockResolvedValue([]);

    renderProjectView({
      ...config,
      mode: 'api',
      apiProtocol: 'bedrock',
      apiKey: '',
      model: 'anthropic.claude-3-5-sonnet-20240620-v1:0',
    });

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() =>
      expect(screen.getByTestId('chat-error').textContent).toBe(
        'AWS Bedrock BYOK chat requires AWS credential signing and is not supported by the current API-key proxy.',
      ),
    );
    expect(streamViaDaemon).not.toHaveBeenCalled();
  });



  it('keeps a pre-run daemon failure on the user row and retries that row without duplication', async () => {
    conversationAMessages = [];
    saveMessage.mockImplementation(
      async (_projectId: string, _conversationId: string, message: ChatMessage) => message,
    );
    streamViaDaemon.mockImplementation(
      async (options: {
        history: ChatMessage[];
        userMessageId?: string;
        onRunCreated?: (runId: string) => void;
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
        handlers: { onError: (error: Error) => void | Promise<void> };
      }) => {
        if (streamViaDaemon.mock.calls.length === 1) {
          // This is the exact ordering used by streamViaDaemon when POST
          // /api/runs fails before the response yields a run id.
          options.onRunStatus?.('failed');
          await options.handlers.onError(new Error('daemon 503: unavailable'));
          return;
        }
        options.onRunCreated?.('run-after-user-resend');
      },
    );

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(screen.getByTestId('user-send-failed')).toBeTruthy());
    expect(screen.getByTestId('assistant-summary').textContent).toBe('');
    expect(screen.getByTestId('chat-error').textContent).toBe('');
    expect(screen.getByTestId('conversation-latest-runs').textContent).toBe('conv-a:\nconv-b:');
    expect(playSound).not.toHaveBeenCalled();

    const firstCall = streamViaDaemon.mock.calls[0]?.[0] as {
      clientRequestId: string;
      userMessageId: string;
      history: ChatMessage[];
    };
    expect(screen.getByTestId('user-messages').textContent).toBe(
      `${firstCall.userMessageId}|failed|hello from b`,
    );
    const persistedMessages = saveMessage.mock.calls.map((call) => call[2] as ChatMessage);
    expect(persistedMessages).toContainEqual(
      expect.objectContaining({
        id: firstCall.userMessageId,
        role: 'user',
        clientRequestId: firstCall.clientRequestId,
        sendFailed: true,
      }),
    );
    expect(persistedMessages.some((message) => message.role === 'assistant')).toBe(false);

    fireEvent.click(screen.getByTestId('user-send-failed'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(2));
    const retryCall = streamViaDaemon.mock.calls[1]?.[0] as {
      clientRequestId: string;
      userMessageId: string;
      history: ChatMessage[];
    };
    expect(retryCall.clientRequestId).toBe(firstCall.clientRequestId);
    expect(retryCall.userMessageId).toBe(firstCall.userMessageId);
    expect(retryCall.history).toHaveLength(1);
    expect(retryCall.history[0]).toMatchObject({
      id: firstCall.userMessageId,
      role: 'user',
      content: 'hello from b',
    });
    expect(screen.getByTestId('user-messages').textContent).toBe(
      `${firstCall.userMessageId}|sent|hello from b`,
    );
    expect(screen.queryByTestId('user-send-failed')).toBeNull();
  });

  /**
   * OPEND-2586 的最后一句:「**再次失败时仍可继续重试**」。
   *
   * 上面那条只走了「失败一次 → 重试成功」。这一条走「失败 → 重试 → 又失败」:
   * 第二次失败必须重新把那一行标回失败态,重试按钮仍在,而且**那条消息只有一条** ——
   * 每次重试都用同一个 `userMessageId` / `clientRequestId` 重发,不是新开一条。
   */
  it('keeps the same user row retryable when the retry fails the same way', async () => {
    conversationAMessages = [];
    saveMessage.mockImplementation(
      async (_projectId: string, _conversationId: string, message: ChatMessage) => message,
    );
    streamViaDaemon.mockImplementation(
      async (options: {
        onRunStatus?: (status: NonNullable<ChatMessage['runStatus']>) => void;
        handlers: { onError: (error: Error) => void | Promise<void> };
      }) => {
        // POST /api/runs 5xx: no run id ever came back, on every attempt.
        options.onRunStatus?.('failed');
        await options.handlers.onError(new Error('daemon 503: unavailable'));
      },
    );

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('send-message')).toHaveProperty('disabled', false));

    fireEvent.click(screen.getByTestId('send-message'));

    await waitFor(() => expect(screen.getByTestId('user-send-failed')).toBeTruthy());
    const firstCall = streamViaDaemon.mock.calls[0]?.[0] as {
      clientRequestId: string;
      userMessageId: string;
    };

    fireEvent.click(screen.getByTestId('user-send-failed'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(2));
    // The retry failed exactly as the first send did — the row must come back
    // to a failed state, not silently settle as sent.
    await waitFor(() =>
      expect(screen.getByTestId('user-messages').textContent).toBe(
        `${firstCall.userMessageId}|failed|hello from b`,
      ),
    );
    expect(screen.getByTestId('user-send-failed')).toBeTruthy();

    const secondCall = streamViaDaemon.mock.calls[1]?.[0] as {
      clientRequestId: string;
      userMessageId: string;
    };
    expect(secondCall.userMessageId).toBe(firstCall.userMessageId);
    expect(secondCall.clientRequestId).toBe(firstCall.clientRequestId);

    // …and a third attempt is still reachable from that same row.
    fireEvent.click(screen.getByTestId('user-send-failed'));
    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(screen.getByTestId('user-messages').textContent).toBe(
        `${firstCall.userMessageId}|failed|hello from b`,
      ),
    );
    expect(screen.getByTestId('assistant-summary').textContent).toBe('');
  });

  it('durably queues one retry when the conversation becomes busy', async () => {
    const failedUser = {
      id: 'failed-user-while-busy',
      role: 'user',
      content: 'retry this exact send',
      createdAt: 1,
      clientRequestId: 'request-before-busy',
      sendFailed: true,
    } as ChatMessage & { clientRequestId: string };
    conversationAMessages = [failedUser, runningAssistant];
    saveMessage.mockImplementation(
      async (_projectId: string, _conversationId: string, message: ChatMessage) => message,
    );

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('user-send-failed')).toBeTruthy());
    fireEvent.click(screen.getByTestId('user-send-failed'));

    await waitFor(() => {
      const queued = JSON.parse(
        window.localStorage.getItem('pixo:chat-queued-sends:project-1:v1') ?? '[]',
      ) as Array<{ id?: string; prompt?: string }>;
      expect(queued).toEqual([
        expect.objectContaining({
          id: failedUser.clientRequestId,
          prompt: failedUser.content,
        }),
      ]);
    });
    expect(screen.queryByTestId('user-send-failed')).toBeNull();
    expect(streamViaDaemon).not.toHaveBeenCalled();
  });



  it('preserves the failed attempt transcript when retry starts a replacement run', async () => {
    const userMessage: ChatMessage = {
      id: 'user-retry',
      role: 'user',
      content: 'make an editorial landing page',
      createdAt: 1,
    };
    const failedAssistant: ChatMessage = {
      id: 'assistant-failed',
      role: 'assistant',
      content: 'Partial plan before the crash',
      createdAt: 2,
      runStatus: 'failed',
      events: [{ kind: 'text', text: 'I will build the page' }],
      producedFiles: [
        {
          name: 'partial.html',
          kind: 'html',
          mime: 'text/html',
          mtime: 2,
          size: 100,
        },
      ],
    };
    conversationAMessages = [userMessage, failedAssistant];
    fetchChatRunStatus.mockResolvedValue(null);
    streamViaDaemon.mockImplementation(async () => {});

    renderProjectView();

    await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
    await waitFor(() => expect(screen.getByTestId('chat-retry')).toBeTruthy());

    fireEvent.click(screen.getByTestId('chat-retry'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    const retryCall = streamViaDaemon.mock.calls[0]?.[0] as {
      assistantMessageId?: string;
      history?: ChatMessage[];
    };
    expect(retryCall.assistantMessageId).toBeTruthy();
    expect(retryCall.assistantMessageId).not.toBe('assistant-failed');
    expect(retryCall.history).toEqual([userMessage]);

    await waitFor(() => {
      const summary = screen.getByTestId('assistant-summary').textContent ?? '';
      expect(summary).toContain('assistant-failed|failed|Partial plan before the crash|partial.html');
      expect(summary).toContain(`${retryCall.assistantMessageId}|running|`);
    });
  });

  it('tries a turn again with what the user passed into it, still under the original request', async () => {
    const request: ChatMessage = { id: 'user-request', role: 'user', content: 'make a lighthouse game', createdAt: 1 };
    const failed: ChatMessage = { id: 'assistant-failed', role: 'assistant', content: 'Half of it', createdAt: 2, runId: 'run-1', runStatus: 'failed', events: [{ kind: 'text', text: 'Half of it' }] };
    const passedIn: ChatMessage = { id: 'user-passed-in', role: 'user', content: 'and add a boat', createdAt: 3, steeredRunId: 'run-1' };
    conversationAMessages = [request, failed, passedIn];
    fetchChatRunStatus.mockResolvedValue(null);
    streamViaDaemon.mockImplementation(async () => {});

    renderProjectView();
    await waitFor(() => expect(screen.getByTestId('chat-retry')).toBeTruthy());
    fireEvent.click(screen.getByTestId('chat-retry'));

    await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
    expect(streamViaDaemon.mock.calls[0]?.[0]).toMatchObject({ userMessageId: request.id, history: [request, passedIn] });
    await waitFor(() => expect(screen.getByTestId('user-messages').textContent).toBe(
      'user-request|sent|make a lighthouse game\nuser-passed-in|sent|and add a boat',
    ));
    expect(saveMessage.mock.calls.filter((call) => (call[2] as ChatMessage).role === 'user')).toEqual([]);
  });

  it.each(['no_result', 'delivery_failed'] as const)(
    'starts a replacement run when retrying a %s delivery failure',
    async (resultDeliveryState) => {
      const userMessage: ChatMessage = {
        id: `user-${resultDeliveryState}`,
        role: 'user',
        content: 'make an editorial landing page',
        createdAt: 1,
      };
      const deliveryFailure: ChatMessage = {
        id: `assistant-${resultDeliveryState}`,
        role: 'assistant',
        content: 'The design result was not delivered.',
        createdAt: 2,
        runStatus: 'succeeded',
        resultDeliveryState,
        sessionMode: 'design',
        events: [
          {
            kind: 'status',
            label: 'error',
            detail: 'The design result was not delivered.',
            code: 'ARTIFACT_NOT_FOUND',
          },
        ],
      };
      conversationAMessages = [userMessage, deliveryFailure];
      fetchChatRunStatus.mockResolvedValue(null);
      streamViaDaemon.mockImplementation(async () => {});

      renderProjectView();

      await waitFor(() => expect(screen.getByTestId('active-conversation').textContent).toBe('conv-a'));
      await waitFor(() => expect(screen.getByTestId('chat-retry')).toBeTruthy());

      fireEvent.click(screen.getByTestId('chat-retry'));

      await waitFor(() => expect(streamViaDaemon).toHaveBeenCalledTimes(1));
      const retryCall = streamViaDaemon.mock.calls[0]?.[0] as {
        assistantMessageId?: string;
        history?: ChatMessage[];
      };
      expect(retryCall.assistantMessageId).toBeTruthy();
      expect(retryCall.assistantMessageId).not.toBe(deliveryFailure.id);
      expect(retryCall.history).toEqual([userMessage]);
    },
  );








});

function renderProjectView(
  renderConfig = config,
  renderProject: Project = project,
  renderAgents: AgentInfo[] = [
    { id: 'agent-1', name: 'OpenCode', bin: 'opencode', available: true, models: [] },
    { id: 'byok-opencode', name: 'BYOK OpenCode', bin: 'opencode', available: true, models: [] },
  ],
  handlers: {
    onModeChange?: (mode: 'daemon' | 'api') => void;
    onAgentChange?: (agentId: string) => void;
    onOpenSettings?: (section?: SettingsSection) => void;



  } = {},
) {
  return render(projectViewElement(renderConfig, renderProject, renderAgents, handlers));
}

function projectViewElement(
  renderConfig = config,
  renderProject: Project = project,
  renderAgents: AgentInfo[] = [
    { id: 'agent-1', name: 'OpenCode', bin: 'opencode', available: true, models: [] },
    { id: 'byok-opencode', name: 'BYOK OpenCode', bin: 'opencode', available: true, models: [] },
  ],
  handlers: {
    onModeChange?: (mode: 'daemon' | 'api') => void;
    onAgentChange?: (agentId: string) => void;
    onOpenSettings?: (section?: SettingsSection) => void;



  } = {},
) {
  return (
    <ProjectView
      project={renderProject}
      routeFileName={null}
      config={renderConfig}
      agents={renderAgents}
      skills={[]}
      designTemplates={[]}
      daemonLive
      onModeChange={handlers.onModeChange ?? (() => {})}
      onAgentChange={handlers.onAgentChange ?? (() => {})}
      onAgentModelChange={() => {}}
      onRefreshAgents={() => {}}
      onOpenSettings={handlers.onOpenSettings ?? (() => {})}



      onBack={() => {}}
      onClearPendingPrompt={() => {}}
      onTouchProject={() => {}}
      onProjectChange={() => {}}
      onProjectsRefresh={() => {}}
    />
  );
}
