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
 * tests replay (`exampleAgentPayloads`).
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

type Fields = Record<string, unknown>;

/** An event no chat keeps has no chat form; every other rule says how to build it. */
type RunEventRule =
  | { delivery: 'neither' }
  | { delivery: Exclude<ChatEventDelivery, 'neither'>; toChatEvent: (data: Fields) => PersistedAgentEvent | null };

/** Every agent event the daemon sends on the `agent` stream event, by `type`. */
export const AGENT_EVENTS = {
  text_delta: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.delta === 'string' ? { kind: 'text', text: data.delta } : null),
  },
  /** An empty delta still says the model is thinking: some runtimes withhold the text. */
  thinking_delta: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.delta === 'string' ? { kind: 'thinking', text: data.delta } : null),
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
} satisfies Partial<Record<DaemonAgentPayload['type'], RunEventRule>>;

/** Every other stream event of a run. `agent` is looked up in `AGENT_EVENTS`. */
export const RUN_STREAM_EVENTS = {
  /** Plain output of a runtime without a structured stream. */
  stdout: {
    delivery: 'both',
    toChatEvent: (data) => (typeof data.chunk === 'string' && data.chunk ? { kind: 'text', text: data.chunk } : null),
  },
} satisfies Partial<Record<Exclude<ChatSseEvent['event'], 'agent'>, RunEventRule>>;

/** The chat event a live chat adds for one stream event, or null when it adds none. */
export function liveChatEvent(event: string, data: unknown): PersistedAgentEvent | null {
  return chatEventFor(event, data, 'live');
}

/** The chat event a saved message keeps for one stream event, or null when it keeps none. */
export function savedChatEvent(event: string, data: unknown): PersistedAgentEvent | null {
  return chatEventFor(event, data, 'saved');
}

/** True once this module decides what becomes of the event. */
export function hasRunEventRule(event: string, data: unknown): boolean {
  return runEventRule(event, fieldsOf(data)) !== undefined;
}

function chatEventFor(event: string, data: unknown, surface: 'live' | 'saved'): PersistedAgentEvent | null {
  const fields = fieldsOf(data);
  const rule = runEventRule(event, fields);
  if (!rule || rule.delivery === 'neither') return null;
  if (rule.delivery !== 'both' && rule.delivery !== surface) return null;
  return rule.toChatEvent(fields);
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

function nonBlankStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}
