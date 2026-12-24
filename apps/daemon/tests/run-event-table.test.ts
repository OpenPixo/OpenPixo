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

  it('keeps the size limit on a saved event', () => {
    const payload = { type: 'tool_result', toolUseId: 't1', content: 'x'.repeat(200_000), isError: false };
    const saved = JSON.stringify(daemonAgentPayloadToPersistedAgentEvent(payload));
    expect(saved.length).toBeLessThan(80_000);
    expect(saved).toContain('"truncated":{"originalBytes":');
  });
});
