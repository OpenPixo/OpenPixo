import type { ChatMessage } from '../../types';
import { isSteeredMessage } from './review-turn';

/**
 * The first run that answered the user's last message: its checkpoint holds
 * the files from before the last reply, which `/undo` restores. Null when the
 * last message has no answer with a run yet. A message passed into a running
 * turn belongs to that turn and starts none of its own.
 */
export function lastTurnFirstRunId(messages: readonly ChatMessage[]): string | null {
  let lastUser = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.role === 'user' && !isSteeredMessage(message)) { lastUser = index; break; }
  }
  for (let index = lastUser + 1; index < messages.length; index += 1) {
    const message = messages[index]!;
    if (message.role === 'assistant' && message.runId) return message.runId;
  }
  return null;
}
