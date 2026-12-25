import type { ChatAttachment } from '../types';

export interface ProjectComposerPrefill {
  text: string;
  attachments?: ChatAttachment[];
  nonce: number;
  /** Leave what the user has typed alone: the text is one the app offered to send. */
  onlyWhenEmpty?: boolean;
}

interface StoredPrefill {
  text: string;
  attachments?: ChatAttachment[];
}

const drafts = new Map<string, StoredPrefill>();
const listeners = new Map<string, Set<() => void>>();
const storageKey = (projectId: string) => `openpixo:composer-prefill:${projectId}`;
let nonce = Date.now();

/**
 * Every saved draft is tagged JSON, so what the user wrote comes back word for word: a
 * prompt that is itself JSON shaped like a draft (`{"text":"…"}`) stays that prompt.
 */
const STORED_TAG = 'openpixo-prefill:v2:';

function encodeStored(entry: StoredPrefill): string {
  return STORED_TAG + JSON.stringify(entry);
}

function readEntry(value: unknown): StoredPrefill | null {
  if (!value || typeof value !== 'object') return null;
  const parsed = value as Partial<StoredPrefill>;
  if (typeof parsed.text !== 'string') return null;
  const attachments = Array.isArray(parsed.attachments)
    ? parsed.attachments.filter((item): item is ChatAttachment => Boolean(item && item.path && item.name))
    : undefined;
  return attachments?.length ? { text: parsed.text, attachments } : { text: parsed.text };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * Reads a tagged draft, and still reads the two untagged forms earlier versions saved:
 * a raw prompt, or `{ text, attachments }` JSON when it carried attachments.
 */
function decodeStored(raw: string): StoredPrefill | undefined {
  if (raw.startsWith(STORED_TAG)) {
    return readEntry(parseJson(raw.slice(STORED_TAG.length))) ?? undefined;
  }
  return (raw.startsWith('{') ? readEntry(parseJson(raw)) : null) ?? { text: raw };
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
