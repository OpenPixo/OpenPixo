import type { ChatAttachment } from '../types';

export interface ProjectComposerPrefill {
  text: string;
  attachments?: ChatAttachment[];
  nonce: number;
}

interface StoredPrefill {
  text: string;
  attachments?: ChatAttachment[];
}

const drafts = new Map<string, StoredPrefill>();
const listeners = new Map<string, Set<() => void>>();
const storageKey = (projectId: string) => `openpixo:composer-prefill:${projectId}`;
let nonce = Date.now();

function encodeStored(entry: StoredPrefill): string {
  return entry.attachments?.length ? JSON.stringify(entry) : entry.text;
}

function decodeStored(raw: string): StoredPrefill {
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredPrefill>;
      if (typeof parsed.text === 'string') {
        const attachments = Array.isArray(parsed.attachments)
          ? parsed.attachments.filter((item): item is ChatAttachment => Boolean(item && item.path && item.name))
          : undefined;
        return attachments?.length ? { text: parsed.text, attachments } : { text: parsed.text };
      }
    } catch {
      /* Plain text starting with `{`: keep verbatim. */
    }
  }
  return { text: raw };
}

export function queueProjectComposerPrefill(
  projectId: string,
  prompt: string,
  attachments?: readonly ChatAttachment[],
): void {
  const entry: StoredPrefill = attachments?.length
    ? { text: prompt, attachments: [...attachments] }
    : { text: prompt };
  drafts.set(projectId, entry);
  try { sessionStorage.setItem(storageKey(projectId), encodeStored(entry)); } catch { /* Keep the in-memory handoff when storage is unavailable. */ }
  for (const listener of listeners.get(projectId) ?? []) listener();
}

/** Lets an open project take a draft queued from inside it, not only one waiting when it opened. */
export function subscribeProjectComposerPrefill(projectId: string, listener: () => void): () => void {
  const set = listeners.get(projectId) ?? new Set<() => void>();
  listeners.set(projectId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(projectId);
  };
}

export function clearProjectComposerPrefill(projectId: string): void {
  drafts.delete(projectId);
  try { sessionStorage.removeItem(storageKey(projectId)); } catch { /* Storage may be unavailable. */ }
}

export function takeProjectComposerPrefill(projectId: string): ProjectComposerPrefill | undefined {
  let entry = drafts.get(projectId);
  if (entry === undefined) {
    try {
      const raw = sessionStorage.getItem(storageKey(projectId));
      if (raw !== null) entry = decodeStored(raw);
    } catch { /* Storage may be unavailable. */ }
  }
  clearProjectComposerPrefill(projectId);
  return entry === undefined
    ? undefined
    : { text: entry.text, ...(entry.attachments?.length ? { attachments: entry.attachments } : {}), nonce: ++nonce };
}
