import { FreeLibraryWireError } from './list.js';

/** Checks shared by the readers of the free libraries' cloud answers. */

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

export function wireObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function wireText(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // eslint-disable-next-line no-control-regex
  return trimmed && trimmed.length <= max && !/[\u0000-\u001f\u007f]/u.test(trimmed) ? trimmed : null;
}

export function wireKey(value: unknown): string | null {
  return typeof value === 'string' && value.length <= 64 && KEY.test(value) ? value : null;
}

export function wireChineseTitle(value: unknown): string | null {
  return wireText(wireObject(value)?.['zh-CN']);
}

/** Filter labels in the order the cloud sends them; a broken or repeated one is left out. */
export function wireLabels(value: unknown): { key: string; en: string; zh: string }[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: { key: string; en: string; zh: string }[] = [];
  for (const entry of value.slice(0, 500)) {
    const label = wireObject(entry);
    const key = wireKey(label?.key);
    const en = wireText(label?.en);
    const zh = wireText(label?.zh);
    if (!key || !en || !zh || seen.has(key)) continue;
    seen.add(key);
    list.push({ key, en, zh });
  }
  return list;
}

/** An https address with no credentials, query or fragment, ending in `/`. `library` names it in the refusal. */
export function wireBaseUrl(value: unknown, library: string): string {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new FreeLibraryWireError(`The ${library} answered with an invalid address.`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/')) {
    throw new FreeLibraryWireError(`The ${library} answered with an address the app does not download from.`);
  }
  return url.href;
}
