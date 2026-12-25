import { describe, expect, it } from 'vitest';
import { queueWaitsForUser } from '../../../src/runtime/chat/queue-hold';
import type { ChatMessage } from '../../../src/types';

const user = (extra: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'u', role: 'user', content: 'go', createdAt: 1, ...extra });
const reply = (runStatus: ChatMessage['runStatus'], content = 'ok'): ChatMessage => ({ id: 'a', role: 'assistant', content, createdAt: 2, startedAt: 2, runId: 'r', runStatus });

describe('queueWaitsForUser', () => {
  it.each([
    ['a stopped turn', [user(), reply('canceled')], true],
    ['a failed turn', [user(), reply('failed')], true],
    ['a failed turn the user had steered', [user(), reply('failed'), user({ id: 's', steeredRunId: 'r' })], true],
    ['a failed turn with a notice saved under it', [user(), reply('failed'), { id: 'n', role: 'assistant', content: 'Saved.' }], true],
    ['a message that could not be sent', [user({ sendFailed: true })], true],
    ['a finished turn', [user(), reply('succeeded')], false],
    ['a finished turn after a failed one', [user(), reply('failed'), user({ id: 'u2' }), reply('succeeded')], false],
    ['a turn that ends with a question', [user(), reply('succeeded', '<question-form id="f">{}</question-form>')], false],
    ['an empty conversation', [], false],
  ])('after %s', (_name, messages, waits) => {
    expect(queueWaitsForUser(messages as ChatMessage[])).toBe(waits);
  });
});
