import { getOpenPixoHost } from '@openpixo/host';
import type { TurnCutShortReason, UserAsk } from '@openpixo/contracts';

import type { useT } from '../i18n';
import type { NotificationsConfig } from '../types';
import { playSound, showCompletionNotification, type CompletionNotificationOpts } from '../utils/notifications';
import { CUT_SHORT_DETAIL } from './chat/continue-turn-prompt';

/** Runs whose end was already told, so the open project and the app-wide watcher never both tell it. */
const toldRunIds = new Set<string>();
/**
 * Per run, the newest approval request the user was told about. Kept for the browser tab: a click
 * on a notice can load the page again, and that must not tell the same request twice.
 */
let toldApprovals: Record<string, number> | null = null;
const TOLD_APPROVALS_KEY = 'openpixo:told-approvals';
/** The conversation an open project shows. That page tells about its own turns. */
let onScreenConversationId: string | null = null;

/** True for the first caller that is about to tell the user this run ended. */
export function claimRunNotice(runId: string): boolean {
  if (toldRunIds.has(runId)) return false;
  toldRunIds.add(runId);
  return true;
}

function readToldApprovals(): Record<string, number> {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(TOLD_APPROVALS_KEY) ?? '{}');
    return stored && typeof stored === 'object' ? stored as Record<string, number> : {};
  } catch {
    return {};
  }
}

/** True for the first caller that is about to tell the user of this run's request from `askedAt`. */
export function claimApprovalNotice(runId: string, askedAt: number): boolean {
  toldApprovals ??= readToldApprovals();
  if (askedAt <= (toldApprovals[runId] ?? 0)) return false;
  toldApprovals = { ...toldApprovals, [runId]: askedAt };
  try {
    window.sessionStorage.setItem(TOLD_APPROVALS_KEY, JSON.stringify(toldApprovals));
  } catch {
    // Without storage it is remembered until the page loads again.
  }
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
  toldApprovals = null;
  if (typeof window !== 'undefined') window.sessionStorage.removeItem(TOLD_APPROVALS_KEY);
  onScreenConversationId = null;
}

export const SHOW_WAITING_EVENT = 'pixo:show-waiting';

/** Asks the open chat to bring into view what waits for the user: the approval, the question or the art card. */
export function showWaiting(conversationId: string): void {
  window.dispatchEvent(new CustomEvent(SHOW_WAITING_EVENT, { detail: { conversationId } }));
}

export function onShowWaiting(listener: (conversationId: string) => void): () => void {
  const heard = (event: Event) => listener((event as CustomEvent<{ conversationId: string }>).detail.conversationId);
  window.addEventListener(SHOW_WAITING_EVENT, heard);
  return () => window.removeEventListener(SHOW_WAITING_EVENT, heard);
}

interface NoticeContext {
  notifications: NotificationsConfig;
  t: ReturnType<typeof useT>;
  /** Named when the user may not know which game this is about. */
  game?: string | undefined;
  /** The page a click opens in a browser; the desktop app calls `onClick`. */
  url?: string | undefined;
  onClick: () => void;
}

/** Taskbar, sound, and a system notification when the app is not in front. */
function raise(
  { notifications, game, url, onClick }: NoticeContext,
  { status, good, title, body }: Pick<CompletionNotificationOpts, 'status' | 'title' | 'body'> & { good: boolean },
): void {
  // The desktop flashes the taskbar button only when the window is in the background.
  getOpenPixoHost()?.attention?.request();

  if (notifications.soundEnabled) playSound(good ? notifications.successSoundId : notifications.failureSoundId);

  // System notifications are useful only when the task is not already in
  // front of the user. Sounds remain independent feedback for both states.
  if (!notifications.desktopEnabled || (!document.hidden && document.hasFocus())) return;
  void showCompletionNotification({ status, title, body: game ? `${game} · ${body}` : body, ...(url ? { url } : {}), onClick });
}

/** Tells the user that a running turn stands still until they allow or refuse a step. */
export function announceApproval(context: NoticeContext): void {
  const { t } = context;
  raise(context, { status: 'waiting', good: true, title: t('notify.approvalTitle'), body: t('notify.approvalBody') });
}

/** Tells the user that a run ended, or that it ended by asking them something. */
export function announceRunEnd({ status, cutShort, unfinished, asked, text, ...context }: NoticeContext & {
  status: 'succeeded' | 'failed';
  /** A limit ended the turn: neither "completed" nor an error. */
  cutShort: TurnCutShortReason | null;
  /** The turn ended by itself with declared work still open. */
  unfinished?: boolean | undefined;
  /** What the turn left for the user. The game goes on only once they answer, so this is the news. */
  asked?: UserAsk | null | undefined;
  /** What the agent said at the end (`closingWords`), when the caller has it. */
  text?: string | undefined;
}): void {
  const { t } = context;
  if (asked) {
    raise(context, {
      status,
      good: true,
      title: t(asked === 'question' ? 'notify.questionTitle' : 'notify.approvalTitle'),
      body: t(asked === 'question' ? 'notify.questionBody' : 'notify.artBody'),
    });
    return;
  }
  const title = cutShort
    ? t('assistant.cutShortLabel')
    : status === 'failed'
      ? t('notify.failureTitle')
      : t(unfinished ? 'assistant.unfinishedLabel' : 'notify.successTitle');
  const body = text?.slice(0, 80)
    || (cutShort ? t(CUT_SHORT_DETAIL[cutShort]) : t(status === 'succeeded' ? 'notify.successBody' : 'notify.failureBody'));
  raise(context, { status, good: status === 'succeeded' && !cutShort, title, body });
}
