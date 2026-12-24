/**
 * Every event a run can send has a rule in contracts, and the daemon saves what the rule
 * says. The live side of the same rule is held by
 * `apps/web/tests/providers/daemon-sse-chat-events.test.ts`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AGENT_EVENTS,
  RUN_STREAM_EVENTS,
  STATUS_LABELS,
  exampleAgentPayloads,
  liveChatEvent,
  savedChatEvent,
  type ChatEventDelivery,
} from '@openpixo/contracts';
import { createCodexAppServerNormalizer } from '../src/agent-protocol/codex-app-server/normalize.js';
import {
  daemonAgentPayloadToPersistedAgentEvent,
  runSseEventToPersistedAgentEvent,
} from '../src/runtimes/chat-run-messages.js';
import { createClaudeStreamHandler } from '../src/runtimes/claude-stream.js';
import { createJsonEventStreamHandler } from '../src/runtimes/json-event-stream.js';
import { boundPersistedAgentEvent } from '../src/runtimes/run-event-payload-budget.js';

type AgentPayload = Record<string, unknown> & { type: string };

describe('what the daemon saves', () => {
  it.each(Object.entries(exampleAgentPayloads))('%s, as the shared rule says', (_type, payload) => {
    expect(daemonAgentPayloadToPersistedAgentEvent(payload)).toEqual(savedChatEvent('agent', payload));
    expect(runSseEventToPersistedAgentEvent('agent', payload)).toEqual(savedChatEvent('agent', payload));
  });

  it('says the same about invented role text as the live chat, without an issue number', () => {
    const saved = daemonAgentPayloadToPersistedAgentEvent({ type: 'fabricated_role_marker', marker: '## user' });
    expect(saved).toEqual({
      kind: 'status',
      label: 'warning',
      detail: 'Model emitted fabricated role marker ("## user"). Response was truncated to prevent unauthorized instruction injection.',
    });
  });

  /** Codex app-server words a reconnect as free text; `codex exec` already names it. */
  it('saves both of Codex\'s reconnect notices under one label', () => {
    const appServer = { type: 'status', label: 'Reconnecting... 2/5 (stream disconnected before completion: early eof)' };
    const exec = { type: 'status', label: 'agent_reconnecting', detail: '2/5' };
    expect(daemonAgentPayloadToPersistedAgentEvent(appServer)).toEqual({ kind: 'status', label: 'agent_reconnecting', detail: '2/5' });
    expect(daemonAgentPayloadToPersistedAgentEvent(exec)).toEqual({ kind: 'status', label: 'agent_reconnecting', detail: '2/5' });
  });

  it('keeps the size limit on a saved event', () => {
    const payload = { type: 'tool_result', toolUseId: 't1', content: 'x'.repeat(200_000), isError: false };
    const saved = JSON.stringify(daemonAgentPayloadToPersistedAgentEvent(payload));
    expect(saved.length).toBeLessThan(80_000);
    expect(saved).toContain('"truncated":{"originalBytes":');
  });
});

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

/** Recorded CLI output, read by the parser each agent really uses. */
function recordedEvents(folder: string, file: string): AgentPayload[] {
  const events: AgentPayload[] = [];
  const sink = (event: unknown) => { events.push(event as AgentPayload); };
  const text = readFileSync(path.join(FIXTURES, folder, file), 'utf8');
  if (folder === 'codex-app-server' && file !== 'turn-exec-json.jsonl') {
    const normalizer = createCodexAppServerNormalizer(sink);
    for (const line of text.split('\n').filter(Boolean)) {
      const frame = JSON.parse(line) as { method?: string; params?: unknown };
      if (frame.method) normalizer.handleNotification(frame.method, frame.params ?? {});
    }
    return events;
  }
  const handler = folder === 'claude-cli-recordings'
    ? createClaudeStreamHandler(sink)
    : createJsonEventStreamHandler(folder === 'codex-app-server' ? 'codex' : folder.replace('-cli-recordings', ''), sink);
  handler.feed(text);
  handler.flush();
  return events;
}

const RECORDINGS = ['claude-cli-recordings', 'codex-app-server', 'opencode-cli-recordings', 'antigravity-cli-recordings']
  .flatMap((folder) => readdirSync(path.join(FIXTURES, folder))
    .filter((file) => file.endsWith('jsonl') || file.endsWith('.stdout.ndjson'))
    .map((file): [string, string] => [folder, file]));

describe('recorded runs', () => {
  it.each(RECORDINGS)('%s/%s reads the same live and saved', (folder, file) => {
    // The server turns an agent's `error` into the stream's own `error` event.
    const events = recordedEvents(folder, file).filter((event) => event.type !== 'error');
    for (const event of events) {
      expect(Object.keys(AGENT_EVENTS)).toContain(event.type);
      const { delivery } = AGENT_EVENTS[event.type as keyof typeof AGENT_EVENTS] as { delivery: ChatEventDelivery };
      const live = liveChatEvent('agent', event, 0);
      const saved = runSseEventToPersistedAgentEvent('agent', event);
      if (delivery === 'both') expect(saved).toEqual(live && boundPersistedAgentEvent(live));
      else expect(saved).toBeNull();
    }
  });

  it('cover most of the event types', () => {
    const seen = new Set(RECORDINGS.flatMap(([folder, file]) => recordedEvents(folder, file).map((event) => event.type)));
    expect(seen.size).toBeGreaterThan(12);
  });
});

describe('the daemon\'s source', () => {
  const root = path.join(import.meta.dirname, '..', 'src');
  const source = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => readFileSync(path.join(root, file), 'utf8'))
    .join('\n');
  const found = (pattern: RegExp) => new Set([...source.matchAll(pattern)].map((match) => match[1]!));

  it('sends no agent event without a rule', () => {
    const sent = found(/\b(?:emit|onEvent|onAgentEvent|send)\(\s*(?:'agent',\s*)?\{\s*type:\s*'([a-z_]+)'/gu);
    sent.delete('error');
    expect(sent.size).toBeGreaterThan(20);
    expect([...sent].filter((type) => !Object.hasOwn(AGENT_EVENTS, type))).toEqual([]);
  });

  it('has a rule only for events it sends', () => {
    expect(Object.keys(AGENT_EVENTS).filter((type) => !source.includes(`type: '${type}'`))).toEqual([]);
  });

  it('sends no other stream event without a rule', () => {
    const sent = found(/\b(?:runs\.emit\(\s*\w+|emit\(\s*run),\s*'([a-z_]+)'/gu);
    expect(sent.size).toBeGreaterThan(5);
    expect([...sent].filter((event) => event !== 'agent' && !Object.hasOwn(RUN_STREAM_EVENTS, event))).toEqual([]);
  });

  it('names no status label without a rule', () => {
    const sent = found(/\btype:\s*'status',\s*label:\s*'([^']+)'/gu);
    expect(sent.size).toBeGreaterThan(5);
    expect([...sent].filter((label) => !Object.hasOwn(STATUS_LABELS, label))).toEqual([]);
  });
});
