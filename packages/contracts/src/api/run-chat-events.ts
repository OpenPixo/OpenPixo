/**
 * What a run reported, as the chat keeps it.
 *
 * A run sends stream events; a chat message keeps a list of chat events. Two places
 * build that list: the browser while the run is live, and the daemon when it saves the
 * message. Both translate with this module, so a live chat and the same chat after a
 * reload hold the same events.
 *
 * To add an agent event, add its type to `DaemonAgentPayload`. This file then stops
 * compiling until `AGENT_EVENTS` says what becomes of it, and so do the examples the
 * tests replay (`exampleAgentPayloads`). To add a status label, add it to
 * `STATUS_LABELS`.
 *
 * Pure: the caller supplies the clock, and the daemon bounds the size of what it saves
 * (`run-event-payload-budget.ts`). That bound is the one difference between the two
 * copies, and only for a payload larger than the chat draws.
 */
import type { ChatSseEvent, DaemonAgentPayload } from '../sse/chat.js';
import { MAX_ARTIFACT_FOCUS_SHOW } from './artifact-focus-marker.js';
import type { PersistedAgentEvent } from './chat.js';
import { MAX_NEXT_STEP_SUGGESTIONS } from './next-step-marker.js';

/**
 * Where a reported event goes: into the live chat, the saved message, both, or neither.
 * `live` is for progress that means nothing once the run is over. `saved` is for facts
 * the live chat learns another way.
 */
export type ChatEventDelivery = 'both' | 'live' | 'saved' | 'neither';

export interface StatusLabelRule {
  delivery: ChatEventDelivery;
  /**
   * Whether the reply draws the status as a line of its own. `never` is for labels the
   * app reads (the model name, the error card, "preparing") or that only help a
   * developer reading the run's log.
   */
  row: 'always' | 'with-detail' | 'never';
}

/** The label of a dropped line between the agent and its model, with `n/m` as detail. */
export const AGENT_RECONNECT_LABEL = 'agent_reconnecting';

/**
 * What becomes of each status label. One saved by an older version stays here so its
 * chats keep looking the same. A label that is not here goes to both chats and is drawn:
 * runtimes word some of their notices freely.
 */
export const STATUS_LABELS = {
  // Lifecycle. The execution record's head and the status line say these in plain words.
  starting: { delivery: 'both', row: 'never' },
  initializing: { delivery: 'both', row: 'never' },
  requesting: { delivery: 'both', row: 'never' },
  thinking: { delivery: 'both', row: 'never' },
  streaming: { delivery: 'both', row: 'never' },
  running: { delivery: 'both', row: 'never' },
  // Bare, these are lifecycle too. With a detail they are a badge, such as a plugin share.
  working: { delivery: 'both', row: 'with-detail' },
  done: { delivery: 'both', row: 'with-detail' },
  completed: { delivery: 'both', row: 'with-detail' },
  // The composer already names the model.
  model: { delivery: 'both', row: 'never' },
  /**
   * The agent lost its line to the model and is dialling again. The reply's last row says
   * so while it lasts (`pendingAgentReconnect`) and leaves nothing behind, so the label is
   * kept in both lists and drawn in neither: a page reloaded in the middle of it can then
   * show the same row.
   */
  [AGENT_RECONNECT_LABEL]: { delivery: 'both', row: 'never' },
  // MCP startup, kept for the run's log and the CLI.
  mcp_connection: { delivery: 'both', row: 'never' },
  // A notice to the developer, such as a shortened skill list. Not something a user can act on.
  warning: { delivery: 'both', row: 'never' },
  /**
   * The error card speaks for a failure. The live chat waits for the run to end before it
   * adds the error itself, because the daemon may retry; the saved copy is written at once.
   */
  error: { delivery: 'saved', row: 'never' },
  // Added by the web for a model reply without text; the reply says it in words.
  empty_response: { delivery: 'both', row: 'never' },
  // Polling: each describes a state the next event replaces. Saved by older versions.
  waiting_for_first_output: { delivery: 'neither', row: 'never' },
  tool_call: { delivery: 'neither', row: 'never' },
  tool_call_update: { delivery: 'neither', row: 'never' },
  session_update: { delivery: 'neither', row: 'never' },
  opencode_compaction: { delivery: 'neither', row: 'never' },
} as const satisfies Record<string, StatusLabelRule>;

const UNLISTED_STATUS_LABEL: StatusLabelRule = { delivery: 'both', row: 'always' };

/** How Codex app-server words a reconnect, and how older versions saved it. */
const CODEX_RECONNECT_NOTICE = /^Reconnecting\.\.\.\s+(\d+)\/(\d+)\b/u;

export function statusLabelRule(label: string): StatusLabelRule {
  if (CODEX_RECONNECT_NOTICE.test(label)) return STATUS_LABELS[AGENT_RECONNECT_LABEL];
  return own<StatusLabelRule>(STATUS_LABELS, label) ?? UNLISTED_STATUS_LABEL;
}

/** Whether the reply draws this status as a line of its own. */
export function drawsStatusRow(status: { label: string; detail?: string | undefined }): boolean {
  const { row } = statusLabelRule(status.label);
  return row === 'always' || (row === 'with-detail' && Boolean(status.detail?.trim()));
}

type Fields = Record<string, unknown>;

/** An event no chat keeps has no chat form; every other rule says how to build it. */
type RunEventRule =
  | { delivery: 'neither' }
  | {
      delivery: Exclude<ChatEventDelivery, 'neither'>;
      toChatEvent: (data: Fields, receivedAt: number) => PersistedAgentEvent | null;
    };

/** On the `input` of a `tool_use` whose call is still being written or is still running. */
export const IN_FLIGHT_TOOL_INPUT_MARKER = 'pixo_input_streaming';

/**
 * What an in-flight call has printed so far. On `input` and not in a `tool_result`,
 * because a result means the call is over: the row would stop its clock and read "done".
 */
export const IN_FLIGHT_TOOL_OUTPUT_KEY = 'pixo_output_streaming';

/** Every agent event the daemon sends on the `agent` stream event, by `type`. */
export const AGENT_EVENTS = {
  /** `STATUS_LABELS` has the last word on where a status goes. */
  status: { delivery: 'both', toChatEvent: (data) => (typeof data.label === 'string' ? statusFrom(data.label, data) : null) },
  thinking_start: { delivery: 'both', toChatEvent: () => ({ kind: 'status', label: 'thinking' }) },
  text_delta: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.delta === 'string' ? { kind: 'text', text: data.delta } : null),
  },
  /** An empty delta still says the model is thinking: some runtimes withhold the text. */
  thinking_delta: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.delta === 'string' ? { kind: 'thinking', text: data.delta } : null),
  },
  /**
   * How far the current thinking block has come. Stamped with the browser's own clock:
   * the chat asks whether the number moved recently, and a daemon clock would add its skew.
   */
  thinking_tokens: {
    delivery: 'live',
    toChatEvent: (data, receivedAt) => {
      const tokens = finite(data.tokens);
      return tokens === undefined ? null : { kind: 'thinking_tokens', tokens, at: receivedAt };
    },
  },
  /** `startedAt` and `completedAt` time the row; without both it shows no duration. */
  tool_use: { delivery: 'both', toChatEvent: (data) => toolUse(data, toolInput(data.input)) },
  tool_result: {
    delivery: 'both',
    toChatEvent: (data) => {
      if (typeof data.toolUseId !== 'string') return null;
      const completedAt = finite(data.completedAt);
      return {
        kind: 'tool_result',
        toolUseId: data.toolUseId,
        content: String(data.content ?? ''),
        isError: Boolean(data.isError),
        ...(completedAt === undefined ? {} : { completedAt }),
        ...(data.stoppedByAgent === true ? { stoppedByAgent: true } : {}),
      };
    },
  },
  /** A half-written fragment of a call. The browser counts its arrival as a sign of life. */
  tool_input_delta: { delivery: 'neither' },
  /**
   * The three early forms of a call. Each is a `tool_use` with the id of the finished one,
   * which replaces it, so a saved copy would leave a second row for one call.
   *
   * First the file a call is about to write, then how many lines are written so far.
   * `pixo_diff_stat` is what a finished whole-file write shows too, so the number does not
   * jump when the call lands.
   */
  tool_input_target: {
    delivery: 'live',
    toChatEvent: (data) => (typeof data.path === 'string' && data.path ? inFlightToolUse(data, { file_path: data.path }) : null),
  },
  tool_input_progress: {
    delivery: 'live',
    toChatEvent: (data) => {
      if (typeof data.path !== 'string' || !data.path || !Number.isInteger(data.lines) || Number(data.lines) < 0) return null;
      return inFlightToolUse(data, { file_path: data.path, pixo_diff_stat: { added: data.lines, removed: 0 } });
    },
  },
  /** A call that is running, with its whole input: for a command that is the useful part. */
  tool_in_flight: {
    delivery: 'live',
    toChatEvent: (data) => (finite(data.startedAt) === undefined ? null : inFlightToolUse(data, {
      ...fieldsOf(data.input),
      ...(typeof data.output === 'string' && data.output ? { [IN_FLIGHT_TOOL_OUTPUT_KEY]: data.output } : {}),
    })),
  },
  /** Kept with the message so a reloaded turn checks its done markers against the same key. */
  done_key: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.key === 'string' && data.key ? { kind: 'done_key', key: data.key } : null),
  },
  /** A turn without this event draws no suggestions; there is nothing to fall back to. */
  next_steps: {
    delivery: 'both',
    toChatEvent: (data) => {
      const suggestions = nonBlankStrings(data.suggestions).slice(0, MAX_NEXT_STEP_SUGGESTIONS);
      return suggestions.length > 0 ? { kind: 'next_steps', suggestions } : null;
    },
  },
  /** Kept only when it names something: without the event the chat infers the files itself. */
  artifact_focus: {
    delivery: 'both',
    toChatEvent: (data) => {
      const open = typeof data.open === 'string' ? data.open : '';
      const show = nonBlankStrings(data.show).slice(0, MAX_ARTIFACT_FOCUS_SHOW);
      if (!open && show.length === 0) return null;
      return { kind: 'artifact_focus', ...(open ? { open } : {}), ...(show.length > 0 ? { show } : {}) };
    },
  },
  conversation_title: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.title === 'string' ? { kind: 'conversation_title', title: data.title } : null),
  },
  fabricated_role_marker: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.marker === 'string' ? {
      kind: 'status',
      label: 'warning',
      detail: `Model emitted fabricated role marker ("${data.marker}"). Response was truncated to prevent unauthorized instruction injection.`,
    } : null),
  },
  tool_loop: {
    delivery: 'both',
    toChatEvent: (data) => {
      if (typeof data.toolName !== 'string') return null;
      const count = typeof data.count === 'number' ? data.count : 0;
      return {
        kind: 'status',
        label: 'warning',
        detail: data.action === 'halt'
          ? `Run stopped: the agent repeated a ${data.toolName} call ${count}× without progress. Re-check the actual target before retrying.`
          : `Heads up — the agent has repeated a failing ${data.toolName} call ${count}× and may be stuck.`,
      };
    },
  },
} satisfies Partial<Record<DaemonAgentPayload['type'], RunEventRule>>;

/** Every other stream event of a run. `agent` is looked up in `AGENT_EVENTS`. */
export const RUN_STREAM_EVENTS = {
  start: {
    delivery: 'both',
    toChatEvent: (data) => ({ kind: 'status', label: 'starting', ...(typeof data.bin === 'string' ? { detail: data.bin } : {}) }),
  },
  /** Plain output of a runtime without a structured stream. */
  stdout: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.chunk === 'string' && data.chunk ? { kind: 'text', text: data.chunk } : null),
  },
  /** The end of the agent's stderr rides along, so a reloaded chat shows the same cause. */
  error: {
    delivery: 'saved',
    toChatEvent: (data) => {
      const error = fieldsOf(data.error);
      const message = typeof error.message === 'string' ? error.message : typeof data.message === 'string' ? data.message : '';
      const stderrTail = typeof data.stderrTail === 'string' ? data.stderrTail.trim() : '';
      return {
        kind: 'status',
        label: 'error',
        ...(message ? { detail: message } : {}),
        ...(typeof error.code === 'string' ? { code: error.code } : {}),
        ...(stderrTail ? { stderrTail } : {}),
      };
    },
  },
} satisfies Partial<Record<Exclude<ChatSseEvent['event'], 'agent'>, RunEventRule>>;

/** The chat event a live chat adds for one stream event received at `receivedAt`, or null when it adds none. */
export function liveChatEvent(event: string, data: unknown, receivedAt: number): PersistedAgentEvent | null {
  return chatEventFor(event, data, 'live', receivedAt);
}

/** The chat event a saved message keeps for one stream event, or null when it keeps none. */
export function savedChatEvent(event: string, data: unknown): PersistedAgentEvent | null {
  // Only live progress is stamped with its arrival, and that is never saved.
  return chatEventFor(event, data, 'saved', 0);
}

/** The attempt a reconnect status counts, in either wording, or null for any other status. */
export function agentReconnectProgress(status: { label: string; detail?: unknown }): { attempt: number; max: number } | null {
  const match = CODEX_RECONNECT_NOTICE.exec(status.label)
    ?? (status.label === AGENT_RECONNECT_LABEL && typeof status.detail === 'string' ? /^\s*(\d+)\/(\d+)\s*$/u.exec(status.detail) : null);
  const attempt = Number(match?.[1]);
  const max = Number(match?.[2]);
  return attempt > 0 && max > 0 ? { attempt, max } : null;
}

/**
 * The reconnect a running reply is in the middle of, or null. It is over once the agent
 * writes, thinks or uses a tool again, and it does not outlive the attempt it happened in.
 */
export function pendingAgentReconnect(events: readonly PersistedAgentEvent[] | undefined): { attempt: number; max: number } | null {
  for (let index = (events?.length ?? 0) - 1; index >= 0; index -= 1) {
    const event = events![index]!;
    if (isAgentOutput(event)) return null;
    if (event.kind !== 'status') continue;
    const progress = agentReconnectProgress(event);
    if (progress) return progress;
    if (event.label === 'starting' || event.label === 'error') return null;
  }
  return null;
}

/** Whether the event is the agent's own work, not bookkeeping sent around it. */
export function isAgentOutput(event: PersistedAgentEvent): boolean {
  switch (event.kind) {
    case 'text':
    case 'thinking':
    case 'thinking_tokens':
    case 'tool_use':
    case 'tool_result':
      return true;
    default:
      return false;
  }
}

/** True once this module decides what becomes of the event. */
export function hasRunEventRule(event: string, data: unknown): boolean {
  return runEventRule(event, fieldsOf(data)) !== undefined;
}

function chatEventFor(event: string, data: unknown, surface: 'live' | 'saved', receivedAt: number): PersistedAgentEvent | null {
  const fields = fieldsOf(data);
  const rule = runEventRule(event, fields);
  if (!rule || rule.delivery === 'neither') return null;
  const chatEvent = rule.toChatEvent(fields, receivedAt);
  if (!chatEvent) return null;
  const delivery = chatEvent.kind === 'status' ? statusLabelRule(chatEvent.label).delivery : rule.delivery;
  return delivery === 'both' || delivery === surface ? chatEvent : null;
}

function statusFrom(label: string, data: Fields): PersistedAgentEvent {
  const reconnect = agentReconnectProgress({ label, detail: data.detail });
  if (reconnect) return { kind: 'status', label: AGENT_RECONNECT_LABEL, detail: `${reconnect.attempt}/${reconnect.max}` };
  const detail = typeof data.detail === 'string' ? data.detail
    : typeof data.model === 'string' ? data.model
    : typeof data.ttftMs === 'number' ? `first token in ${Math.round(data.ttftMs / 100) / 10}s`
    : '';
  return { kind: 'status', label, ...(detail ? { detail } : {}) };
}

function toolUse(data: Fields, input: unknown): PersistedAgentEvent | null {
  if (typeof data.id !== 'string' || typeof data.name !== 'string') return null;
  const startedAt = finite(data.startedAt);
  return { kind: 'tool_use', id: data.id, name: data.name, input, ...(startedAt === undefined ? {} : { startedAt }) };
}

function inFlightToolUse(data: Fields, input: Fields): PersistedAgentEvent | null {
  return toolUse(data, { ...input, [IN_FLIGHT_TOOL_INPUT_MARKER]: true });
}

/** Some runtimes write `filePath`; the chat reads `file_path`. */
function toolInput(input: unknown): unknown {
  const { filePath } = fieldsOf(input);
  return typeof filePath === 'string' ? { ...fieldsOf(input), file_path: filePath } : input;
}

function runEventRule(event: string, fields: Fields): RunEventRule | undefined {
  return event === 'agent' ? own(AGENT_EVENTS, fields.type) : own(RUN_STREAM_EVENTS, event);
}

/** Looks up a name that came over the wire, so `constructor` finds nothing. */
function own<T>(table: Record<string, T>, name: unknown): T | undefined {
  return typeof name === 'string' && Object.hasOwn(table, name) ? table[name] : undefined;
}

function fieldsOf(value: unknown): Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function nonBlankStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}
