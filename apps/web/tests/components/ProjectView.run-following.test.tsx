// @vitest-environment jsdom
/**
 * The chat follows every run the same way, whoever pays for the model.
 *
 * The real stream reader, reconnect budget and recovery run here against
 * `FakeRunDaemon`. Each case is told once and played for a local agent and for a
 * run on the user's own API key, through OpenCode and through Codex.
 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { GamePlanView } from '@openpixo/contracts';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refreshGamePlan } from '../../src/components/game-plan/useGamePlan';
import { ProjectView } from '../../src/components/ProjectView';
import { I18nProvider } from '../../src/i18n';
import type { ChatReconnectView } from '../../src/runtime/chat/reconnect-state';
import { listMessages, saveMessage } from '../../src/state/projects';
import type { AgentInfo, AppConfig, ChatMessage, Conversation, Project } from '../../src/types';
import { ANSWER_MS, FakeRunDaemon, projectFile } from '../helpers/fake-run-daemon';
import { planView, waitingPlanView } from '../helpers/game-plan';

const pane = vi.hoisted(() => ({
  messages: [] as unknown[],
  conversations: [] as Conversation[],
  streaming: false,
  sendDisabled: false,
  error: null as string | null,
  reconnect: null as unknown,
  queueHold: null as string | null | undefined,
  queued: [] as Array<{ id: string; prompt: string }>,
  send: (() => {}) as (prompt: string) => void,
  stop: () => {},
  retry: () => {},
  sendQueuedNow: (() => {}) as (id: string) => void,
  editQueued: (() => {}) as (id: string, prompt: string) => void,
  reconnectNow: () => {},
  select: (() => {}) as (conversationId: string) => void,
}));

vi.mock('../../src/router', () => ({ navigate: vi.fn(), registerNavigationGuard: vi.fn(() => () => {}) }));
vi.mock('../../src/providers/project-events', () => ({ useProjectFileEvents: vi.fn() }));
vi.mock('../../src/state/projects', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/state/projects')>(),
  createConversation: vi.fn(),
  getTemplate: vi.fn().mockResolvedValue(null),
  listConversations: vi.fn(async (projectId: string) => [
    { id: `conv-${projectId}`, projectId, title: null, createdAt: 1, updatedAt: 1 },
    { id: 'conv-other', projectId, title: 'Boss fight', createdAt: 1, updatedAt: 0 },
  ]),
  listMessages: vi.fn(),
  loadTabs: vi.fn().mockResolvedValue({ tabs: [], active: null }),
  patchConversation: vi.fn(),
  patchProject: vi.fn(),
  saveMessage: vi.fn(),
  saveTabs: vi.fn(),
}));
vi.mock('../../src/components/AppChromeHeader', () => ({ AppChromeHeader: () => null }));
vi.mock('../../src/components/Loading', () => ({ CenteredLoader: () => null }));
vi.mock('../../src/components/FileWorkspace', () => ({ FileWorkspace: () => null }));
vi.mock('../../src/components/ChatPane', () => ({
  ChatPane: (props: {
    messages: ChatMessage[]; conversations: Conversation[]; streaming: boolean; sendDisabled: boolean; error: string | null;
    reconnect: ChatReconnectView | null; queueHold?: string | null; chatLogTray: ReactNode;
    queuedItems: Array<{ id: string; prompt: string }>; onSendQueuedNow: (id: string) => void;
    onUpdateQueuedSend: (id: string, update: { prompt: string; attachments: [] }) => void;
    onSend: (prompt: string, attachments: []) => void; onStop: () => void; onManualReconnect: () => void;
    onSelectConversation: (conversationId: string) => void; onRetry: (failed: ChatMessage) => void;
  }) => {
    pane.messages = props.messages;
    pane.conversations = props.conversations;
    pane.streaming = props.streaming;
    pane.sendDisabled = props.sendDisabled;
    pane.error = props.error;
    pane.reconnect = props.reconnect;
    pane.queueHold = props.queueHold;
    pane.queued = props.queuedItems;
    pane.sendQueuedNow = props.onSendQueuedNow;
    pane.editQueued = (id, prompt) => props.onUpdateQueuedSend(id, { prompt, attachments: [] });
    pane.send = (prompt) => props.onSend(prompt, []);
    pane.stop = () => props.onStop();
    pane.retry = () => props.onRetry(lastReply(props.messages)!);
    pane.reconnectNow = props.onManualReconnect;
    pane.select = props.onSelectConversation;
    return <>{props.chatLogTray}</>;
  },
}));

const OWN_KEY = 'sk-own-key-0123456789';
const agent = (id: string): AgentInfo => ({ id, name: id, bin: id, available: true, models: [] });
const ownKey: AppConfig = {
  mode: 'api', apiProtocol: 'openai', apiKey: OWN_KEY,
  baseUrl: 'https://provider.invalid', model: 'test-model', agentId: null, skillId: null,
};
const local: AppConfig = { ...ownKey, mode: 'daemon', agentId: 'opencode', apiKey: '' };
const agents = [agent('opencode'), agent('codex'), agent('byok-opencode')];
const KINDS: Array<{ kind: string; config: AppConfig }> = [
  { kind: 'a local agent', config: local },
  { kind: 'an own key on OpenCode', config: ownKey },
  { kind: 'an own key on Codex', config: { ...ownKey, baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' } },
];

let sequence = 0;
let project: Project;
let daemon: FakeRunDaemon;
let page: ReturnType<typeof render>;
let logged: ReturnType<typeof vi.spyOn>[];
/** How many messages the test sends. */
let sends: number;

function view(config: AppConfig) {
  return <I18nProvider initial="en"><ProjectView
    project={project} initialProjectDetail={{ project, resolvedDir: '/workspace/game' }}
    routeFileName={null} config={config} agents={agents} skills={[]} designTemplates={[]} daemonLive
    onModeChange={vi.fn()} onAgentChange={vi.fn()} onAgentModelChange={vi.fn()}
    onRefreshAgents={vi.fn()} onOpenSettings={vi.fn()} onBack={vi.fn()}
    onClearPendingPrompt={vi.fn()} onTouchProject={vi.fn()} onProjectChange={vi.fn()} onProjectsRefresh={vi.fn()}
  /></I18nProvider>;
}

const lastReply = (messages: ChatMessage[]) => messages.filter((message) => message.role === 'assistant').at(-1);
const reply = () => lastReply(pane.messages as ChatMessage[]);
const row = () => pane.reconnect as ChatReconnectView | null;
const savedReply = () => lastReply(daemon.savedMessages());
/** Lets time pass one answer at a time: nothing renders inside one `act`. */
async function settle(ms: number) {
  for (let passed = 0; passed < ms; passed += ANSWER_MS) await act(async () => { await vi.advanceTimersByTimeAsync(ANSWER_MS); });
}

async function open(config: AppConfig) {
  page = render(view(config));
  await waitFor(() => {
    expect(vi.mocked(listMessages)).toHaveBeenCalled();
    expect(pane.sendDisabled).toBe(false);
  });
}

/** Sends a message and waits until the first words of the answer show. */
async function startRun(config: AppConfig) {
  await open(config);
  await act(async () => { pane.send('Make a game'); });
  await waitFor(() => expect(daemon.created).toHaveLength(1));
  // The key is in play, so the check for it after each test means something.
  if (config.mode === 'api') expect(JSON.stringify(daemon.created)).toContain(OWN_KEY);
  await act(async () => { daemon.say('First half, '); });
  await waitFor(() => expect(reply()?.content).toBe('First half, '));
}

/** The page is closed and opened again; the agent may do things while it is closed. */
async function reload(config: AppConfig, whileClosed: () => void = () => {}) {
  // The last debounced save has gone out before the page closes.
  await settle(600);
  cleanup();
  whileClosed();
  vi.mocked(listMessages).mockClear();
  page = render(view(config));
  await waitFor(() => expect(vi.mocked(listMessages)).toHaveBeenCalled());
}

async function expectFinished(content: string, produced: string[]) {
  await waitFor(() => {
    expect(reply()).toMatchObject({ content, runStatus: 'succeeded' });
    expect(reply()?.producedFiles?.map((file) => file.name)).toEqual(produced);
    expect(savedReply()).toMatchObject({ content, runStatus: 'succeeded' });
    expect(pane.streaming).toBe(false);
  }, { timeout: 4000 });
  expect(row()).toBeNull();
  expect(pane.error).toBeNull();
}

beforeEach(() => {
  sends = 1;
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  project = { id: `following-${++sequence}`, name: 'Game', skillId: null, createdAt: 1, updatedAt: 1 };
  daemon = new FakeRunDaemon(project.id);
  daemon.files = [projectFile('input.html')];
  vi.stubGlobal('fetch', vi.fn(daemon.fetch));
  vi.mocked(listMessages).mockReset().mockImplementation(async (_project, conversation) => conversation === 'conv-other' ? [] : daemon.savedMessages());
  vi.mocked(saveMessage).mockReset().mockImplementation(async (_project, _conversation, message) => daemon.save(message));
  logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
});

afterEach(() => {
  // Following a run costs nothing: whatever happened, one message is one run.
  const sent = daemon.countRequests('POST /api/runs');
  const saved = JSON.stringify(vi.mocked(saveMessage).mock.calls);
  const logs = JSON.stringify(logged.map((spy) => spy.mock.calls));
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  expect(sent).toBeLessThanOrEqual(sends);
  expect(saved).not.toContain(OWN_KEY);
  expect(logs).not.toContain(OWN_KEY);
});

describe.each(KINDS)('following a run on $kind', ({ config }) => {
  it('shows a lost connection and carries on when it comes back', async () => {
    await startRun(config);
    await act(async () => { daemon.goOffline(); });
    await waitFor(() => expect(row()).toMatchObject({ reason: 'transport', runId: daemon.lastRunId(), exhausted: false }));
    expect(reply()?.runStatus).toBe('running');

    daemon.online = true;
    await settle(4000);
    await act(async () => { daemon.say('second half.'); });
    await waitFor(() => expect(row()).toBeNull());
    daemon.files.push(projectFile('index.html'));
    await act(async () => { daemon.finish({ artifactPaths: ['index.html'] }); });
    await expectFinished('First half, second half.', ['index.html']);
  });

  it('hands over a connection that stays lost, without calling the run failed', async () => {
    await startRun(config);
    await act(async () => { daemon.goOffline(); });
    await settle(60_000);
    expect(row()).toMatchObject({ reason: 'transport', runId: daemon.lastRunId(), exhausted: true });
    expect(reply()).toMatchObject({ content: 'First half, ', runStatus: 'running' });
    expect(pane.error).toBeNull();

    daemon.online = true;
    daemon.files.push(projectFile('index.html'));
    daemon.say('second half.');
    daemon.finish({ artifactPaths: ['index.html'] });
    await act(async () => { pane.reconnectNow(); });
    await settle(4000);
    await expectFinished('First half, second half.', ['index.html']);
  });

  it('says that the daemon is trying the turn again', async () => {
    await startRun(config);
    await act(async () => {
      daemon.emit('error', { message: 'upstream closed' });
      daemon.emit('run_retry_attempted', { retry_attempt_index: 1, retry_max_attempts: 1, failure_category: 'rate_limit' });
    });
    await waitFor(() => expect(row()).toMatchObject({ reason: 'agent-retry', attempt: 1, max: 1, retryCause: 'rate_limit' }));
    await act(async () => { daemon.say('second half.'); });
    await waitFor(() => expect(row()).toBeNull());
    await act(async () => { daemon.finish({ artifactPaths: [] }); });
    await expectFinished('First half, second half.', []);
  });

  it('takes the retry row away when the retry fails too', async () => {
    await startRun(config);
    await act(async () => {
      daemon.emit('run_retry_attempted', { retry_attempt_index: 1, retry_max_attempts: 1 });
    });
    await waitFor(() => expect(row()).not.toBeNull());
    await act(async () => {
      daemon.emit('error', { message: 'upstream closed' });
      daemon.finish({ status: 'failed' });
    });
    await waitFor(() => expect(reply()?.runStatus).toBe('failed'));
    expect(row()).toBeNull();
    expect(pane.streaming).toBe(false);
  });

  it('picks a running run up again after a reload', async () => {
    await startRun(config);
    await reload(config, () => daemon.say('second '));
    await waitFor(() => {
      expect(pane.streaming).toBe(true);
      expect(reply()).toMatchObject({ content: 'First half, second ', runStatus: 'running' });
    }, { timeout: 4000 });
    daemon.files.push(projectFile('index.html'));
    await act(async () => {
      daemon.say('half.');
      daemon.finish({ artifactPaths: ['index.html'] });
    });
    await expectFinished('First half, second half.', ['index.html']);
  });

  it('completes a run that ended while the page was closed', async () => {
    await startRun(config);
    await reload(config, () => {
      daemon.files.push(projectFile('index.html'));
      daemon.say('second half.');
      daemon.finish({ artifactPaths: ['index.html'] });
    });
    await settle(4000);
    await expectFinished('First half, second half.', ['index.html']);
  });

  it('goes on with the run after a look at another conversation', async () => {
    await startRun(config);
    await settle(600);
    await act(async () => { pane.select('conv-other'); });
    await waitFor(() => expect(pane.messages).toEqual([]));
    await act(async () => { daemon.say('second '); });
    await act(async () => { pane.select(`conv-${project.id}`); });
    await waitFor(() => {
      expect(reply()).toMatchObject({ content: 'First half, second ', runStatus: 'running' });
      expect(pane.streaming).toBe(true);
    }, { timeout: 4000 });
    await act(async () => {
      daemon.say('half.');
      daemon.finish({ artifactPaths: [] });
    });
    await expectFinished('First half, second half.', []);
  });

  it('credits a run only with its own files while another run works in the game', async () => {
    await startRun(config);
    daemon.files.push(projectFile('index.html'), projectFile('boss.html'));
    await act(async () => {
      daemon.say('second half.');
      daemon.finish({ artifactPaths: ['index.html'], concurrentRun: true });
    });
    await expectFinished('First half, second half.', ['index.html']);
  });

  it('counts a reply from when its turn came, and leaves out what another chat did before', async () => {
    daemon.ahead = { runId: 'run-other', conversationId: 'conv-other', title: 'Hero dash' };
    await open(config);
    await act(async () => { pane.send('Make a game'); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    await settle(600);
    const sentAt = reply()!.startedAt!, beganAt = sentAt + 300_000;
    expect(reply()?.runStatus).toBe('queued');
    daemon.files.push(projectFile('boss.html'));
    await act(async () => { daemon.emit('start', { bin: 'fake', beganAt }); });
    await waitFor(() => expect(reply()).toMatchObject({ runStatus: 'running', startedAt: beganAt }));
    daemon.files.push(projectFile('index.html'));
    await act(async () => {
      daemon.say('Done.');
      daemon.finish({ artifactPaths: ['index.html'], concurrentRun: true });
    });
    await expectFinished('Done.', ['index.html']);
    expect(savedReply()?.startedAt).toBe(beganAt);
  });

  it('stops the run once and leaves it stopped', async () => {
    await startRun(config);
    await act(async () => { pane.stop(); });
    await waitFor(() => expect(reply()).toMatchObject({ runStatus: 'canceled', cancelOrigin: 'user_stop', content: 'First half, ' }));
    const readsAfterStop = daemon.countRequests(`GET /api/runs/${daemon.lastRunId()}/events`);
    await settle(30_000);
    expect(daemon.countRequests(`POST /api/runs/${daemon.lastRunId()}/cancel`)).toBe(1);
    expect(daemon.countRequests(`GET /api/runs/${daemon.lastRunId()}/events`)).toBe(readsAfterStop);
    expect(savedReply()).toMatchObject({ runStatus: 'canceled', cancelOrigin: 'user_stop' });
    expect(pane.streaming).toBe(false);
    expect(row()).toBeNull();
    expect(pane.error).toBeNull();
  });

  it('stops a run that lost its connection', async () => {
    await startRun(config);
    await act(async () => { daemon.dropConnections(); daemon.online = false; });
    await waitFor(() => expect(row()).not.toBeNull());
    daemon.online = true;
    await act(async () => { pane.stop(); });
    await waitFor(() => expect(reply()).toMatchObject({ runStatus: 'canceled', cancelOrigin: 'user_stop' }));
    await settle(30_000);
    expect(reply()?.runStatus).toBe('canceled');
    expect(pane.streaming).toBe(false);
    expect(row()).toBeNull();
  });

  it('shows a run stopped from elsewhere before its first words as stopped', async () => {
    await open(config);
    await act(async () => { pane.send('Make a game'); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    await act(async () => { daemon.finish({ status: 'canceled' }); });
    await waitFor(() => expect(reply()?.runStatus).toBe('canceled'));
    await settle(4000);
    expect(reply()).toMatchObject({ runStatus: 'canceled', content: '' });
    expect(savedReply()?.runStatus).toBe('canceled');
  });

  it('asks the daemon when the stream never says that the run ended', async () => {
    daemon.muteStreams = true;
    await open(config);
    await act(async () => { pane.send('Make a game'); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    daemon.say('All of it.');
    daemon.finish({ artifactPaths: [] });
    // The run's stream stays open: only the watchdog can find out.
    daemon.muteStreams = false;
    await settle(45_000);
    await expectFinished('All of it.', []);
  });
});

describe('a queued message while the page still learns how a run ended', () => {
  const QUESTION = '<question-form id="look" title="Look">{"questions":[{"id":"q","label":"Which look?","type":"text"}]}</question-form>';

  async function expectItWaitsForTheAnswer() {
    await waitFor(() => expect(reply()).toMatchObject({ content: `First half, ${QUESTION}`, runStatus: 'succeeded' }), { timeout: 4000 });
    await settle(1000);
    expect(pane.queueHold).toBe('asked');
    expect(daemon.created).toHaveLength(1);
  }

  it('waits for the question of a run that ended just after a reload', async () => {
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await reload(local, () => {
      const readByThePage = savedReply()!;
      daemon.say(QUESTION);
      daemon.finish({ artifactPaths: [] });
      daemon.save(readByThePage);
    });
    await expectItWaitsForTheAnswer();
  });

  it('waits for the question of a run whose stream went silent', async () => {
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await settle(600);
    daemon.muteStreams = true;
    daemon.say(QUESTION);
    daemon.finish({ artifactPaths: [] });
    daemon.muteStreams = false;
    await settle(45_000);
    await expectItWaitsForTheAnswer();
  });

  it('waits for the question of a run whose stream went silent, also when the saved reply is not read at once', async () => {
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await settle(600);
    daemon.muteStreams = true;
    daemon.say(QUESTION);
    daemon.finish({ artifactPaths: [] });
    daemon.muteStreams = false;
    vi.mocked(listMessages).mockRejectedValueOnce(new Error('refused'));
    await settle(45_000);
    await expectItWaitsForTheAnswer();
  });

  /** The page closes, and the reply is saved as finished without what it says. */
  async function reloadOntoAnEmptyReply(text: string, saved: Partial<ChatMessage> = {}) {
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await reload(local, () => {
      daemon.say(text);
      daemon.finish({ artifactPaths: [] });
      daemon.save({ ...savedReply()!, content: '', events: [], ...saved });
    });
  }

  it('waits for the question of a reply that was saved as finished but empty', async () => {
    await reloadOntoAnEmptyReply(QUESTION);
    await expectItWaitsForTheAnswer();
  });

  it('asks again how that run ended when the first try gets no answer', async () => {
    let refusals = 1;
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => (
      /\/api\/runs\/[^/]+$/.test(String(request[0])) && refusals-- > 0 ? new Response('', { status: 503 }) : daemon.fetch(...request))));
    await reloadOntoAnEmptyReply(QUESTION);
    await settle(4000);
    await expectItWaitsForTheAnswer();
  });

  // Everything the page tried in that time failed, and nothing made it try again.
  it.each([['waits for the question', QUESTION], ['goes out', 'second half.']])('%s after an empty reply when the daemon was away for a while', async (_name, text) => {
    sends = 2;
    let left: number | null = null;
    const away = () => left !== null && Date.now() < left + 20_000;
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => {
      if (/-1\/events/.test(String(request[0])) && savedReply()?.runStatus === 'succeeded') left ??= Date.now();
      if (away()) throw new TypeError('Failed to fetch');
      return daemon.fetch(...request);
    }));
    vi.mocked(listMessages).mockImplementation(async () => {
      if (away()) throw new TypeError('Failed to fetch');
      return daemon.savedMessages();
    });
    await reloadOntoAnEmptyReply(text);
    await settle(30_000);
    expect(left).not.toBeNull();
    if (text === QUESTION) await expectItWaitsForTheAnswer();
    else expect(daemon.created).toHaveLength(2);
  }, 15_000);

  it('goes out after an empty reply that turns out to ask nothing', async () => {
    sends = 2;
    await reloadOntoAnEmptyReply('second half.');
    await waitFor(() => expect(daemon.created).toHaveLength(2), { timeout: 4000 });
    expect((pane.messages as ChatMessage[]).map((message) => message.content)).toEqual(['Make a game', 'First half, second half.', 'and add a boat', '']);
  });

  it('goes out after an empty reply that nobody can read back any more', async () => {
    sends = 2;
    await reloadOntoAnEmptyReply(QUESTION, { runId: 'forgotten-run' });
    await settle(1000);
    expect(daemon.created).toHaveLength(1);
    await settle(4000);
    expect(daemon.created).toHaveLength(2);
    expect(daemon.created[1]).toMatchObject({ currentPrompt: 'and add a boat' });
    expect(daemon.countRequests('GET /api/runs/forgotten-run')).toBeLessThanOrEqual(4);
  });

  it('goes out after an empty reply whose event log is gone', async () => {
    sends = 2;
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => (
      /-1\/events/.test(String(request[0])) && savedReply()?.runStatus === 'succeeded'
        ? new Response('', { status: 404 }) : daemon.fetch(...request))));
    await reloadOntoAnEmptyReply(QUESTION);
    await settle(60_000);
    expect(daemon.created).toHaveLength(2);
  });

  it('goes out at once with Send now while the page still waits for such a reply', async () => {
    sends = 2;
    await reloadOntoAnEmptyReply(QUESTION, { runId: 'forgotten-run' });
    await waitFor(() => expect(pane.queued).toHaveLength(1));
    await settle(400);
    expect(daemon.created).toHaveLength(1);
    await act(async () => { pane.sendQueuedNow(pane.queued[0]!.id); });
    await settle(400);
    expect(daemon.created).toHaveLength(2);
  });

  it('still goes out after a run that asks nothing', async () => {
    sends = 2;
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await reload(local, () => {
      const readByThePage = savedReply()!;
      daemon.say('second half.');
      daemon.finish({ artifactPaths: [] });
      daemon.save(readByThePage);
    });
    await waitFor(() => expect(daemon.created).toHaveLength(2), { timeout: 4000 });
    expect(daemon.created[1]).toMatchObject({ currentPrompt: 'and add a boat' });
  });
});

it('takes a message typed under the question of a running reply for the answer, ahead of the queue', async () => {
  sends = 3;
  await startRun(local);
  await act(async () => { pane.send('and add a boat'); });
  await act(async () => { daemon.say('<question-form id="look" title="Look">{"questions":[{"id":"q","label":"Which look?","type":"text"}]}</question-form>'); });
  await waitFor(() => expect(reply()?.content).toContain('</question-form>'));
  await act(async () => { pane.send('a painted look'); });
  await act(async () => { pane.editQueued(pane.queued[0]!.id, 'and add a red boat'); });
  await act(async () => { pane.editQueued(pane.queued[1]!.id, 'a painted look, in oil'); });
  await settle(400);
  expect(daemon.created).toHaveLength(1);

  await act(async () => { daemon.finish({ artifactPaths: [] }); });
  await waitFor(() => expect(daemon.created).toHaveLength(2));
  expect(daemon.created[1]).toMatchObject({ currentPrompt: 'a painted look, in oil' });
  expect(pane.queued.map((item) => item.prompt)).toEqual(['and add a red boat']);

  await act(async () => { daemon.say('Painted.'); daemon.finish({ artifactPaths: [] }); });
  await waitFor(() => expect(daemon.created).toHaveLength(3));
  expect(daemon.created[2]).toMatchObject({ currentPrompt: 'and add a red boat' });
});

it('goes on after a finished turn when an older message that got lost is stored under it', async () => {
  daemon.save({ id: 'again', role: 'user', content: 'make it red please', createdAt: 5 });
  daemon.save({ id: 'red', role: 'assistant', content: 'Red now.', createdAt: 5, startedAt: 5, endedAt: 6, runId: 'run-0', runStatus: 'succeeded' });
  daemon.save({ id: 'lost', role: 'user', content: 'make it red', createdAt: 4 });
  window.localStorage.setItem(`pixo:chat-queued-sends:${project.id}:v1`, JSON.stringify([
    { id: 'a', conversationId: `conv-${project.id}`, prompt: 'and add a boat', attachments: [], createdAt: 7 },
  ]));
  await open(local);
  await waitFor(() => expect(daemon.created).toHaveLength(1), { timeout: 4000 });
  expect(daemon.created[0]).toMatchObject({ currentPrompt: 'and add a boat' });
});

describe('a queued message whose attached file is being read, on an own key', () => {
  let read: () => void;
  let asked: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    daemon.files = [projectFile('notes.txt')];
    daemon.save({ id: 'ask', role: 'user', content: 'Make a game', createdAt: 1 });
    window.localStorage.setItem(`pixo:chat-queued-sends:${project.id}:v1`, JSON.stringify([
      { id: 'a', conversationId: `conv-${project.id}`, prompt: 'use my notes', attachments: [{ path: 'notes.txt', name: 'notes.txt', kind: 'file' }], createdAt: 4 },
      { id: 'b', conversationId: `conv-${project.id}`, prompt: 'and add a boat', attachments: [], createdAt: 5 },
    ]));
    const text = new Promise<Response>((resolve) => { read = () => resolve(new Response('a red boat')); });
    asked = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => {
      if (!String(request[0]).includes('notes.txt')) return await daemon.fetch(...request);
      asked();
      return (await text).clone();
    }));
  });

  const lastTurn = (runStatus: ChatMessage['runStatus']) => {
    daemon.save({ id: 'last', role: 'assistant', content: 'Made.', createdAt: 2, startedAt: 2, endedAt: 3, runId: 'run-0', runStatus });
  };
  const copies = () => (pane.messages as ChatMessage[]).filter((message) => message.content === 'use my notes');
  const waiting = () => pane.queued.map((item) => item.prompt);

  it('goes out once when Send now is pressed again', async () => {
    lastTurn('canceled');
    await open(ownKey);
    await waitFor(() => expect(pane.queueHold).toBe('unfinished'));
    await act(async () => { pane.sendQueuedNow('a'); });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    // It is in the chat, so there is no row left whose button would do nothing.
    expect(waiting()).toEqual(['and add a boat']);
    await act(async () => { pane.sendQueuedNow('a'); });
    await settle(400);
    await act(async () => { read(); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    await settle(1000);
    expect(daemon.created).toHaveLength(1);
    expect(copies()).toHaveLength(1);
    expect(waiting()).toEqual(['and add a boat']);
  });

  it('starts no run any more once it was stopped', async () => {
    lastTurn('succeeded');
    await open(ownKey);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    const latestRun = () => pane.conversations.find((conversation) => conversation.id === `conv-${project.id}`)?.latestRun?.status;
    expect(latestRun()).toBe('queued');
    await act(async () => { pane.stop(); });
    // No run will ever say so for it.
    expect(latestRun()).toBe('canceled');
    await act(async () => { read(); });
    await settle(1000);
    expect(daemon.created).toEqual([]);
    expect(copies()).toHaveLength(1);
    expect(reply()?.runStatus).toBe('canceled');
    expect(pane.queueHold).toBe('unfinished');
    expect(waiting()).toEqual(['and add a boat']);
  });

  it('is not overtaken by the next one after a reload', async () => {
    lastTurn('succeeded');
    await open(ownKey);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await reload(ownKey);
    await waitFor(() => expect(pane.queueHold).toBe('unfinished'));
    await settle(1000);
    expect(daemon.created).toEqual([]);
    expect(copies()).toHaveLength(1);
    expect(waiting()).toEqual(['and add a boat']);
  });

  it('is not overtaken by the next one when the user looks at another chat', async () => {
    sends = 2;
    lastTurn('succeeded');
    await open(ownKey);
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await act(async () => { pane.select('conv-other'); });
    await settle(400);
    await act(async () => { pane.select(`conv-${project.id}`); });
    await settle(400);
    expect(daemon.created).toEqual([]);
    await act(async () => { read(); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    expect(daemon.created[0]).toMatchObject({ currentPrompt: expect.stringContaining('use my notes') });
    expect(waiting()).toEqual(['and add a boat']);
    await settle(400);
    await act(async () => { daemon.say('Read.'); daemon.finish({ artifactPaths: [] }); });
    await waitFor(() => expect(daemon.created).toHaveLength(2), { timeout: 4000 });
    expect(daemon.created[1]).toMatchObject({ currentPrompt: 'and add a boat' });
  });
});

it.each([{ kind: 'a local agent', config: local }, { kind: 'an own key', config: ownKey }])(
  'keeps a reply stopped when the answer that its run exists comes late, on $kind', async ({ config }) => {
    sends = 2;
    let answer!: () => void;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    let posts = 0;
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => {
      const response = await daemon.fetch(...request);
      if (String(request[0]) === '/api/runs' && request[1]?.method === 'POST' && ++posts === 1) await held;
      return response;
    }));
    await open(config);
    await act(async () => { pane.send('Make a game'); });
    await waitFor(() => expect(daemon.created).toHaveLength(1));
    await act(async () => { pane.stop(); });
    const stopped = reply()!;
    expect(stopped.runStatus).toBe('canceled');
    await act(async () => { pane.send('Make a race'); });
    await waitFor(() => expect(daemon.created).toHaveLength(2));
    await act(async () => { answer(); });
    await settle(400);
    expect((pane.messages as ChatMessage[]).find((message) => message.id === stopped.id)?.runStatus).toBe('canceled');
    expect(daemon.requests).toContain(`POST /api/runs/run-${project.id}-1/cancel`);
  });

describe('a queued message when a turn may have left a question in the plan', () => {
  let plan: GamePlanView;
  let answerForPlan: () => Promise<Response>;

  beforeEach(() => {
    project = { ...project, metadata: { kind: 'prototype', gamePlan: { status: 'approved', startedAt: 1, approvedAt: 2 } } };
    plan = planView();
    answerForPlan = async () => Response.json({ plan: null, view: plan });
    vi.stubGlobal('fetch', vi.fn(async (...request: Parameters<typeof daemon.fetch>) => (
      String(request[0]).endsWith('/game-plan') ? answerForPlan() : daemon.fetch(...request))));
  });

  async function endTheTurn(text = 'second half.') {
    await act(async () => { daemon.say(text); daemon.finish({ artifactPaths: [] }); });
    await settle(1000);
  }
  async function queueOneBehindTheTurn() {
    await startRun(local);
    await act(async () => { pane.send('and add a boat'); });
    await waitFor(() => expect(pane.queued).toHaveLength(1));
  }

  it('waits until the user has decided, and goes on by itself then', async () => {
    sends = 2;
    await queueOneBehindTheTurn();
    plan = waitingPlanView();
    await endTheTurn();
    expect(daemon.created).toHaveLength(1);
    expect(pane.queueHold).toBe('plan');

    plan = planView();
    await act(async () => { refreshGamePlan(project.id); });
    await waitFor(() => expect(daemon.created).toHaveLength(2));
    expect(daemon.created[1]).toMatchObject({ currentPrompt: 'and add a boat' });
  });

  it('goes out at once with Send now', async () => {
    sends = 2;
    await queueOneBehindTheTurn();
    plan = waitingPlanView();
    await endTheTurn();
    await act(async () => { pane.sendQueuedNow(pane.queued[0]!.id); });
    await waitFor(() => expect(daemon.created).toHaveLength(2));
  });

  it.each([
    ['asks nothing', () => Response.json({ plan: null, view: planView() })],
    ['cannot be read', () => new Response('', { status: 503 })],
  ])('waits without a word until the plan is read after the turn, and goes out when it %s', async (_name, answer) => {
    sends = 2;
    await queueOneBehindTheTurn();
    let tell!: (response: Response) => void;
    answerForPlan = () => new Promise((resolve) => { tell = resolve; });
    await endTheTurn();
    expect(daemon.created).toHaveLength(1);
    expect(pane.queueHold).toBeNull();
    // A refused read is tried again before the page gives up.
    answerForPlan = async () => answer();
    await act(async () => { tell(answer()); });
    await settle(5_000);
    expect(daemon.created).toHaveLength(2);
  });

  it('waits for what another chat may have left in the plan, in a chat that had finished before', async () => {
    sends = 0;
    vi.mocked(listMessages).mockImplementation(async (_project, conversation) => (conversation === 'conv-other' ? [
      { id: 'ask', role: 'user', content: 'Make a boss', createdAt: 1 },
      { id: 'made', role: 'assistant', content: 'Made.', createdAt: 2, startedAt: 2, endedAt: 3, runId: 'run-0', runStatus: 'succeeded' },
    ] : []));
    window.localStorage.setItem(`pixo:chat-queued-sends:${project.id}:v1`, JSON.stringify([
      { id: 'a', conversationId: 'conv-other', prompt: 'and make it red', attachments: [], createdAt: 4 },
    ]));
    await open(local);
    await settle(400);
    // The word that the plan moved on has not reached the page yet.
    let tell!: (response: Response) => void;
    answerForPlan = () => new Promise((resolve) => { tell = resolve; });
    await act(async () => { pane.select('conv-other'); });
    await settle(400);
    expect(pane.queued).toHaveLength(1);
    expect(daemon.created).toHaveLength(0);
    await act(async () => { tell(Response.json({ plan: null, view: waitingPlanView() })); });
    await settle(400);
    expect(pane.queueHold).toBe('plan');
    expect(daemon.created).toHaveLength(0);
  });

  it('waits as well when the turn ended while the daemon could not be reached', async () => {
    sends = 2;
    await queueOneBehindTheTurn();
    await act(async () => { daemon.goOffline(); });
    answerForPlan = async () => { throw new TypeError('Failed to fetch'); };
    await settle(60_000);
    expect(row()).toMatchObject({ exhausted: true });

    plan = waitingPlanView();
    answerForPlan = async () => Response.json({ plan: null, view: plan });
    daemon.online = true;
    daemon.say('second half.');
    daemon.finish({ artifactPaths: [] });
    await act(async () => { pane.reconnectNow(); });
    await waitFor(() => expect(reply()).toMatchObject({ runStatus: 'succeeded' }), { timeout: 4000 });
    await settle(1000);
    expect(daemon.created).toHaveLength(1);
    expect(pane.queueHold).toBe('plan');
  });

  it('lets the answer to a finished stage go first, and keeps the rest', async () => {
    sends = 2;
    await queueOneBehindTheTurn();
    await act(async () => { daemon.say('\nStage 1 of 3: Run\nStage complete.\n<question-form id="run" title="Run">{"questions":[{"id":"q","label":"Fast enough?","type":"text"}]}</question-form>'); });
    await waitFor(() => expect(reply()?.content).toContain('</question-form>'));
    await act(async () => { pane.send('a bit faster'); });
    plan = waitingPlanView();
    await endTheTurn('');
    expect(daemon.created).toHaveLength(2);
    expect(daemon.created[1]).toMatchObject({ currentPrompt: 'a bit faster' });

    await endTheTurn('Faster now.');
    expect(pane.queueHold).toBe('plan');
    expect(pane.queued.map((item) => item.prompt)).toEqual(['and add a boat']);
    expect(daemon.created).toHaveLength(2);
  });
});

it('tries a failed turn again with the message passed into it, and leaves the saved request alone', async () => {
  const at = Date.now() - 60_000;
  const request: ChatMessage = { id: 'request', role: 'user', content: 'Make a lighthouse game', createdAt: at };
  const passedIn: ChatMessage = { id: 'passed-in', role: 'user', content: 'and add a boat', createdAt: at + 2, steeredRunId: 'old-run' };
  daemon.save(request);
  daemon.adopt({
    id: 'failed', role: 'assistant', agentId: 'opencode', content: 'Half of it', runId: 'old-run', runStatus: 'failed',
    createdAt: at + 1, startedAt: at + 1, endedAt: at + 3, events: [{ kind: 'text', text: 'Half of it' }],
  }, 'failed');
  daemon.save(passedIn);
  await open(local);
  await waitFor(() => expect(pane.messages).toHaveLength(3));
  await act(async () => { pane.retry(); });
  await waitFor(() => expect(daemon.created).toHaveLength(1));
  // The daemon writes `currentPrompt` into the row named by `userMessageId`.
  expect(daemon.created[0]).toMatchObject({ userMessageId: 'request', currentPrompt: 'Make a lighthouse game' });
  expect(daemon.created[0]!.message).toContain('and add a boat');
  await act(async () => { daemon.say('All of it.'); daemon.finish(); });
  await waitFor(() => expect(reply()).toMatchObject({ content: 'All of it.', runStatus: 'succeeded' }));
  expect((pane.messages as ChatMessage[]).map((message) => message.content)).toEqual(['Make a lighthouse game', 'Half of it', 'and add a boat', 'All of it.']);
  expect([daemon.rows.get('request'), daemon.rows.get('passed-in')]).toEqual([request, passedIn]);
});

describe('the setting changes while a run is going', () => {
  it.each([
    { from: 'an own key', to: 'a local agent', started: ownKey, now: local },
    { from: 'a local agent', to: 'an own key', started: local, now: ownKey },
  ])('from $from to $to: the run is still followed', async ({ started, now }) => {
    await startRun(started);
    page.rerender(view(now));
    await act(async () => { daemon.goOffline(); });
    await settle(60_000);
    expect(row()).toMatchObject({ exhausted: true });
    daemon.online = true;
    await act(async () => { pane.reconnectNow(); });
    await waitFor(() => expect(pane.streaming).toBe(true), { timeout: 4000 });
    await act(async () => {
      daemon.say('second half.');
      daemon.finish({ artifactPaths: [] });
    });
    await expectFinished('First half, second half.', []);
  });

  it.each([
    { from: 'an own key', to: 'a local agent', started: ownKey, now: local },
    { from: 'a local agent', to: 'an own key', started: local, now: ownKey },
  ])('from $from to $to, then a reload: the run is picked up', async ({ started, now }) => {
    await startRun(started);
    await reload(now, () => daemon.say('second half.'));
    await waitFor(() => expect(pane.streaming).toBe(true), { timeout: 4000 });
    await act(async () => { daemon.finish({ artifactPaths: [] }); });
    await expectFinished('First half, second half.', []);
  });
});

describe('own-key chats saved by an older version', () => {
  const saved = (message: Partial<ChatMessage>): ChatMessage => ({
    id: 'old-reply', role: 'assistant', agentId: 'openai-api', content: '', runId: 'old-run',
    createdAt: Date.now() - 60_000, startedAt: Date.now() - 60_000, preTurnFileNames: ['input.html'], ...message,
  });

  it('recovers a reply that was called failed when only the connection was lost', async () => {
    daemon.adopt(saved({
      runStatus: 'failed', endedAt: Date.now() - 50_000, content: 'First half, ',
      events: [
        { kind: 'text', text: 'First half, ' },
        { kind: 'status', label: 'error', detail: 'daemon stream disconnected before run completed', code: 'DAEMON_STREAM_DISCONNECTED' },
      ],
    }));
    daemon.say('First half, ');
    daemon.say('second half.');
    const before = structuredClone(daemon.rows.get('old-reply')!);
    daemon.finish({ artifactPaths: [] });
    daemon.rows.set('old-reply', before);
    await open(ownKey);
    await settle(4000);
    await expectFinished('First half, second half.', []);
  });

  it('saves the page a reply carried but never became a file', async () => {
    const page = '<!doctype html><html><body><h1>Catch the stars</h1><canvas></canvas></body></html>';
    const content = `<artifact identifier="game" type="text/html" title="Game">${page}</artifact>`;
    daemon.adopt(saved({ runStatus: 'failed', endedAt: Date.now() - 50_000, content, events: [{ kind: 'text', text: content }] }), 'failed');
    await open(ownKey);
    await waitFor(() => expect(reply()?.producedFiles).toHaveLength(1), { timeout: 4000 });
    expect(daemon.countRequests(`POST /api/projects/${project.id}/files`)).toBe(1);
  });

  it('keeps an empty answer as the empty answer it was', async () => {
    const events: ChatMessage['events'] = [
      { kind: 'status', label: 'empty_response', detail: 'test-model' },
      { kind: 'text', text: 'This task failed to run.' },
    ];
    daemon.adopt(saved({ runStatus: 'failed', endedAt: Date.now() - 50_000, events }), 'succeeded');
    await open(ownKey);
    await settle(30_000);
    expect(reply()).toMatchObject({ runStatus: 'failed', events });
    expect(row()).toBeNull();
    expect(pane.error).toBeNull();
  });
});

it('keeps an empty answer on an own key failed once the daemon has called the run a success', async () => {
  await open(ownKey);
  await act(async () => { pane.send('Make a game'); });
  await waitFor(() => expect(daemon.created).toHaveLength(1));
  await act(async () => { daemon.finish({ artifactPaths: [] }); });
  const empty = expect.arrayContaining([expect.objectContaining({ kind: 'status', label: 'empty_response' })]);
  await waitFor(() => expect(reply()).toMatchObject({ runStatus: 'failed', events: empty }));
  await settle(10_000);
  expect(reply()).toMatchObject({ runStatus: 'failed', events: empty });
});
