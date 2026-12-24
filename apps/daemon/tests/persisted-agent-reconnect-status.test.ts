import assert from 'node:assert/strict';
import { describe, test } from 'vitest';

import { daemonAgentPayloadToPersistedAgentEvent } from '../src/runtimes/chat-run-messages.js';

/**
 * `agent_reconnecting` is saved with the message, as the live chat keeps it.
 *
 * The reply's last row says "reconnecting n/m" while the agent's line to the model is
 * down, and it is read from these events. A page reloaded in the middle of a reconnect
 * therefore needs them. Once the agent works again the row goes, live and after a reload:
 * `apps/web/tests/components/chat/agent-reconnect-row.test.tsx`.
 */
describe('重连状态落库', () => {
  test('agent_reconnecting 要落库,并带上第几次重连', () => {
    assert.deepEqual(
      daemonAgentPayloadToPersistedAgentEvent({
        type: 'status',
        label: 'agent_reconnecting',
        detail: '1/5',
      }),
      { kind: 'status', label: 'agent_reconnecting', detail: '1/5' },
    );
  });

  /**
   * The guard on the other side. The labels below are polling-shaped — they
   * describe a state, fire repeatedly, and are superseded by whatever comes
   * next — so replaying them adds empty rows and nothing else. Whoever widens
   * the reconnect change must not take these with it.
   */
  test('真正的轮询噪音仍然不落库', () => {
    for (const label of [
      'waiting_for_first_output',
      'tool_call',
      'tool_call_update',
      'session_update',
      'opencode_compaction',
    ]) {
      assert.equal(
        daemonAgentPayloadToPersistedAgentEvent({ type: 'status', label }),
        null,
        `${label} 不该落库`,
      );
    }
  });
});
