import { getOpenPixoHost } from '@openpixo/host';
import type { TurnCutShortReason } from '@openpixo/contracts';

import type { useT } from '../i18n';
import type { NotificationsConfig } from '../types';
import { playSound, showCompletionNotification } from '../utils/notifications';
import { CUT_SHORT_DETAIL } from './chat/continue-turn-prompt';

/** Runs whose end was already told, so the open project and the app-wide watcher never both tell it. */
const toldRunIds = new Set<string>();
/** The conversation an open project shows. That page tells about its own turns. */
let onScreenConversationId: string | null = null;

/** True for the first caller that is about to tell the user this run ended. */
export function claimRunNotice(runId: string): boolean {
  if (toldRunIds.has(runId)) return false;
  toldRunIds.add(runId);
  return true;
}

/** Marks the conversation on screen. Returns what takes the mark away again. */
export function showConversationOnScreen(conversationId: string): () => void {
  onScreenConversationId = conversationId;
  return () => { if (onScreenConversationId === conversationId) onScreenConversationId = null; };
}

export const isConversationOnScreen = (conversationId: string): boolean => onScreenConversationId === conversationId;

export function resetRunNoticesForTests(): void {
  toldRunIds.clear();
  onScreenConversationId = null;
}

/** Tells the user that a run ended: taskbar, sound, and a system notification when the app is not in front. */
export function announceRunEnd({ status, cutShort, unfinished, notifications, t, text, game, url, onClick }: {
  status: 'succeeded' | 'failed';
  /** A limit ended the turn: neither "completed" nor an error. */
  cutShort: TurnCutShortReason | null;
  /** The turn ended by itself with declared work still open. */
  unfinished?: boolean;
  notifications: NotificationsConfig;
  t: ReturnType<typeof useT>;
  /** What the agent said, when the caller has it. */
  text?: string;
  /** Named when the run belongs to a game that is not open. */
  game?: string;
  /** The page a click opens in a browser; the desktop app calls `onClick`. */
  url?: string;
  onClick: () => void;
}): void {
  // The desktop flashes the taskbar button only when the window is in the background.
  getOpenPixoHost()?.attention?.request();

  if (notifications.soundEnabled) {
    playSound(status === 'succeeded' && !cutShort ? notifications.successSoundId : notifications.failureSoundId);
  }

  // System notifications are useful only when the task is not already in
  // front of the user. Sounds remain independent feedback for both states.
  if (!notifications.desktopEnabled || (!document.hidden && document.hasFocus())) return;
  const title = cutShort
    ? t('assistant.cutShortLabel')
    : status === 'failed'
      ? t('notify.failureTitle')
      : t(unfinished ? 'assistant.unfinishedLabel' : 'notify.successTitle');
  const body = text?.trim().slice(0, 80)
    || (cutShort ? t(CUT_SHORT_DETAIL[cutShort]) : t(status === 'succeeded' ? 'notify.successBody' : 'notify.failureBody'));
  void showCompletionNotification({ status, title, body: game ? `${game} · ${body}` : body, ...(url ? { url } : {}), onClick });
}
