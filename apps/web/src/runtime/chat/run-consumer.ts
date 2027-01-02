/**
 * What the chat does with a run it follows.
 *
 * The chat follows a run it just started, on a local, hosted or own-key agent, and it
 * picks one up again from a saved message. The stream reads the same each time, so the
 * callbacks for it are built here and nowhere else.
 *
 * Every callback the stream reader offers is required here, and so is every member of a
 * port. A new one does not compile until it is handled for each kind of run. What differs
 * between them is passed in as data.
 *
 * No React: the chat's state arrives through the port.
 */
import { isRunEndStatus, type ChatRunStatus, type ChatTaskExecutionAnalytics } from '@openpixo/contracts';
import type { DaemonReattachOptions, DaemonStreamHandlers, DaemonStreamOptions } from '../../providers/daemon';
import type { SaveMessageOptions } from '../../state/projects';
import type { AgentEvent, ChatMessage } from '../../types';
import type { ChatReconnectSignal } from './reconnect-state';

/** The `on…` callbacks of the reader's options, none of them optional. */
type Callbacks<Options> = { [Name in keyof Options as Name extends `on${string}` ? Name : never]-?: NonNullable<Options[Name]> };

export type RunCallbacks = { handlers: Callbacks<DaemonStreamHandlers> } & Omit<Callbacks<DaemonReattachOptions>, 'onRunCreated'>;
export type NewRunCallbacks = { handlers: Callbacks<DaemonStreamHandlers> } & Callbacks<DaemonStreamOptions>;

/** What the daemon has said about the run so far. The consumer writes it, the chat reads it. */
export interface FollowedRun {
  /** Absent until the daemon has created the run. */
  id?: string;
  status?: ChatRunStatus;
  /** When it began, if it had waited for another chat. */
  beganAt?: number;
  artifactCount?: number;
  /** The files the run made or changed. Absent when the daemon has not said. */
  artifactPaths?: string[];
  /** Another run worked in the same folder: a new file is this run's only if it is in `artifactPaths`. */
  artifactPathsExclusive: boolean;
}

/** How often each run was asked about again in vain. Kept across the attempts to follow it. */
export interface RunRetryCounts {
  unanswered: { current: Map<string, number> };
  disconnects: { current: Map<string, number> };
  backoffUntil: { current: Map<string, number> };
}

export interface RunFollowPort {
  run: FollowedRun;
  messageId: string;
  conversationId: string;
  retries: RunRetryCounts;
  /** Output does not prove that the connection holds, so its failures keep counting. */
  keepDisconnectCount: boolean;
  /** Put the buffered text into the message before anything else about the run changes there. */
  textFirst: boolean;
  flushText: () => void;
  updateMessage: (
    messageId: string,
    updater: (message: ChatMessage) => ChatMessage,
    persist?: boolean,
    options?: SaveMessageOptions,
  ) => void;
  persistSoon: () => void;
  pushReconnectSignal: (signal: ChatReconnectSignal) => void;
  onText: (delta: string) => void;
  /** The last `chars` characters of the text are gone: the agent writes that reply again. */
  onTextDropped: (chars: number) => void;
  onEvent: (event: AgentEvent) => void;
  /** False: this status says nothing new about the message, so it is dropped. */
  statusCounts: (status: ChatRunStatus) => boolean;
  /** How the message is saved with a status that ends the run by a stop. */
  canceledSave: SaveMessageOptions | undefined;
  /** The message has the status. `endedAt` is set when it ends the run. */
  onStatus: (status: ChatRunStatus, endedAt: number | undefined) => void;
  onDone: (fullText: string) => void;
  onError: (error: Error) => void;
}

export function followRun(port: RunFollowPort): RunCallbacks {
  const { run, conversationId, messageId, retries, updateMessage } = port;
  const noteOutput = () => {
    if (!run.id) return;
    retries.unanswered.current.delete(run.id);
    if (!port.keepDisconnectCount) retries.disconnects.current.delete(run.id);
    retries.backoffUntil.current.delete(run.id);
  };
  const textFirst = () => { if (port.textFirst) port.flushText(); };
  return {
    handlers: {
      onDelta: (delta) => {
        noteOutput();
        port.onText(delta);
      },
      onReplyRestarted: (chars) => {
        noteOutput();
        port.onTextDropped(chars);
      },
      onAgentEvent: (event) => {
        noteOutput();
        port.onEvent(event);
      },
      onArtifactCount: (count) => { run.artifactCount = count; },
      // The last line of the chat while the connection is down. `reconnect-state` decides
      // whether it shows and what it says.
      onReconnect: ({ attempt, max, phase }) => {
        if (run.id) port.pushReconnectSignal({ kind: 'transport', runId: run.id, conversationId, attempt, max, phase });
      },
      // The same line while the daemon tries the agent's turn again.
      onAgentRetry: ({ attempt, max, phase, cause }) => {
        if (!run.id) return;
        port.pushReconnectSignal({
          kind: 'agent-retry', runId: run.id, conversationId, attempt, max, phase, ...(cause ? { cause } : {}),
        });
      },
      onDone: port.onDone,
      onError: port.onError,
    },
    onArtifactPaths: (paths, options) => {
      run.artifactPaths = paths;
      run.artifactPathsExclusive = options?.concurrent === true;
    },
    onRunStatus: (status) => {
      textFirst();
      if (!port.statusCounts(status)) return;
      run.status = status;
      const endedAt = isRunEndStatus(status) ? Date.now() : undefined;
      // An ended run needs no reconnect line; its result shows in the reply.
      if (run.id) port.pushReconnectSignal({ kind: 'settled', runId: run.id, status });
      updateMessage(
        messageId,
        (message) => ({ ...message, runStatus: status, endedAt: endedAt === undefined ? message.endedAt : message.endedAt ?? endedAt }),
        true,
        status === 'canceled' ? port.canceledSave : undefined,
      );
      port.onStatus(status, endedAt);
    },
    // The reply counts from here: what other chats changed while it waited is not its work.
    onRunBegan: (at) => {
      run.beganAt = at;
      updateMessage(messageId, (message) => ({ ...message, startedAt: at }));
    },
    // Who stopped the run, only when the daemon can tell. It is saved with the message so
    // that a reload still shows the same.
    onCancelOrigin: (cancelOrigin) => {
      textFirst();
      updateMessage(messageId, (message) => ({ ...message, cancelOrigin }), true);
    },
    onRunEventId: (lastRunEventId) => {
      textFirst();
      updateMessage(messageId, (message) => ({ ...message, lastRunEventId }));
      port.persistSoon();
    },
  };
}

export interface NewRunPort extends Omit<RunFollowPort, 'keepDisconnectCount' | 'textFirst' | 'statusCounts' | 'canceledSave'> {
  /** The agent that runs this turn, remembered for the conversation. */
  agentId: string;
  rememberAgent: (conversationId: string, agentId: string) => void;
  taskAnalytics: ChatTaskExecutionAnalytics;
  /** Files the user saves from now on are known not to be this run's. */
  bindManualWrites: (runId: string) => void;
  /** Saves the message with its run at once, also when another conversation is open by now. */
  pinMessage: (pin: Pick<ChatMessage, 'runId' | 'runStatus' | 'taskAnalytics' | 'lastRunEventId'>) => void;
  /** The user stopped the turn, perhaps before the daemon had answered that its run exists. */
  stopped: () => boolean;
}

/** `followRun` for a run this chat starts itself, from the moment the daemon creates it. */
export function followNewRun(port: NewRunPort): NewRunCallbacks {
  const { run, taskAnalytics } = port;
  return {
    ...followRun({
      ...port,
      keepDisconnectCount: false,
      textFirst: false,
      // The reader reports `failed` when the run could not be created. There is no run to
      // give that status then; `onError` says what happens to the turn. A stopped turn
      // only takes the end of its run, or it would look busy again until then.
      statusCounts: (status) => (run.id !== undefined || status !== 'failed') && (isRunEndStatus(status) || !port.stopped()),
      canceledSave: { telemetryFinalized: true },
    }),
    onRunCreated: (runId) => {
      port.rememberAgent(port.conversationId, port.agentId);
      port.flushText();
      run.id = runId;
      port.bindManualWrites(runId);
      const pin = {
        runId,
        runStatus: port.stopped() ? 'canceled' as const : 'queued' as const,
        taskAnalytics: { ...taskAnalytics, initialRunId: taskAnalytics.initialRunId ?? runId },
        lastRunEventId: undefined,
      };
      port.pinMessage(pin);
      port.updateMessage(port.messageId, (message) => ({ ...message, ...pin }));
    },
  };
}
