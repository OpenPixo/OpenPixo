/**
 * The messages a user queued behind a running turn, kept per project in browser storage. The
 * project page owns and sends them, and only for the conversation it has open; the sidebar
 * reads here which other conversations still hold some.
 */
export const QUEUED_CHAT_SENDS_EVENT = 'pixo:queued-chat-sends';
const LIMIT = 100;

const storageKey = (projectId: string) => `pixo:chat-queued-sends:${projectId}:v1`;

export function readQueuedChatSends(projectId: string): unknown[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(projectId)) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeQueuedChatSends(projectId: string, items: readonly unknown[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (items.length === 0) window.localStorage.removeItem(storageKey(projectId));
    else window.localStorage.setItem(storageKey(projectId), JSON.stringify(items.slice(0, LIMIT)));
  } catch {
    // Ignore private-mode/quota failures. The page's in-memory queue still works.
    return;
  }
  window.dispatchEvent(new Event(QUEUED_CHAT_SENDS_EVENT));
}

export function conversationsWithQueuedSends(projectId: string): ReadonlySet<string> {
  return new Set(readQueuedChatSends(projectId).flatMap((item) => {
    const id = (item as { conversationId?: unknown } | null)?.conversationId;
    return typeof id === 'string' ? [id] : [];
  }));
}
