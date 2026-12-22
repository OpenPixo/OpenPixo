import { useEffect } from 'react';
import type { OpenPixoAccountStatus } from '@openpixo/contracts';
import { isCloudAccountAvailable, useOpenPixoAccount } from '../hooks/useOpenPixoAccount';
import { createEntry, useCachedRead, type CacheEntry } from '../state/read-cache';

/** Prices and daily limits are checked on every mount. A late response
 * belongs to the login that requested it, never to the next account. */
export function createCharacterService<T>(load: () => Promise<T>) {
  const sessions = new WeakMap<OpenPixoAccountStatus, CacheEntry<T>>();
  let current: CacheEntry<T> | null = null;
  function useStatus(): T | null {
    const { status } = useOpenPixoAccount();
    let entry: CacheEntry<T> | null = null;
    if (status && isCloudAccountAvailable(status)) {
      entry = sessions.get(status) ?? createEntry(load);
      sessions.set(status, entry);
    }
    useEffect(() => { current = entry; }, [entry]);
    return useCachedRead(entry).value;
  }
  return {
    useStatus,
    refresh: () => current?.refresh({ force: true }) ?? Promise.resolve(),
  };
}
