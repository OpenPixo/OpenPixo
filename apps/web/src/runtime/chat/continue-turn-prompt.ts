import { turnCutShortReason, type TurnCutShortReason } from '@openpixo/contracts';
import type { ChatMessage } from '../../types';
import type { Dict } from '../../i18n/types';
import type { TodoItem } from '../todos';

const CUT_SHORT_MESSAGE = {
  // The reply was spent before anything was written, so ask for one small change at a time.
  output_limit: 'assistant.cutShortOutputMessage',
  step_limit: 'assistant.cutShortStepsMessage',
} as const satisfies Record<TurnCutShortReason, keyof Dict>;

/** What the reply's footer says about the limit it stopped at. */
export const CUT_SHORT_DETAIL = {
  output_limit: 'assistant.cutShortOutputDetail',
  step_limit: 'assistant.cutShortStepsDetail',
} as const satisfies Record<TurnCutShortReason, keyof Dict>;

/** What the reply's continue button sends, or null when the turn left nothing to go on with. */
export function continueTurnPrompt(
  message: Pick<ChatMessage, 'events'>,
  todos: readonly TodoItem[],
  t: (key: keyof Dict, vars?: Record<string, string | number>) => string,
): string | null {
  const cutShort = turnCutShortReason(message.events);
  if (cutShort) {
    const open = todos.map((todo, i) => `${i + 1}. ${todoLabel(todo)}`).join('\n');
    return t(CUT_SHORT_MESSAGE[cutShort]) + (open ? `\n\n${open}` : '');
  }
  if (todos.length === 0) return null;
  return t('assistant.continueRemainingMessage', { list: todos.map((todo, i) => `${i + 1}. [${todo.status}] ${todoLabel(todo)}`).join('\n') });
}

function todoLabel(todo: TodoItem): string {
  return todo.status === 'in_progress' && todo.activeForm ? todo.activeForm : todo.content;
}
