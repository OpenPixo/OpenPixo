/**
 * Every event a run can send has a rule in contracts, and the daemon saves what the rule
 * says. The live side of the same rule is held by
 * `apps/web/tests/providers/daemon-sse-chat-events.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { exampleAgentPayloads, savedChatEvent } from '@openpixo/contracts';
import {
  daemonAgentPayloadToPersistedAgentEvent,
  runSseEventToPersistedAgentEvent,
} from '../src/runtimes/chat-run-messages.js';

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
