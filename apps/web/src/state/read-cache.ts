import { useEffect, useSyncExternalStore } from 'react';

/**
 * One read shared by prefetch and every mounted consumer. Keep the last good
 * result visible during refresh. Only a null value means "never loaded".
 * Consumers unsubscribe on unmount without cancelling another view's read.
 */
export interface CacheState<T> {
  value: T | null;
  /** The last read failed. Only worth showing while `value` is still null. */
  failed: boolean;
  error?: unknown;
  pending: boolean;
}

export interface CacheEntry<T> {
  get(): CacheState<T>;
  subscribe(listener: () => void): () => void;
  /** Joins a read already under way unless `force`, or unless that read has hung. */
  refresh(options?: { force?: boolean }): Promise<void>;
  /** The caller knows the answer (it just wrote it); a read in flight is dropped. */
  set(value: T): void;
}

/** A capability probe can legitimately take seconds; past this a later refresh stops waiting for it. */
const IN_FLIGHT_PATIENCE_MS = 30_000;

export function createEntry<T>(load: (signal: AbortSignal, previous: T | null) => Promise<T>, freshForMs = 0): CacheEntry<T> {
  let freshUntil = 0;
  let state: CacheState<T> = { value: null, failed: false, pending: false };
  let inFlight: { controller: AbortController; startedAt: number; done: Promise<void> } | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: CacheState<T>) => {
    state = next;
    listeners.forEach(listener => listener());
  };
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refresh({ force = false } = {}) {
      if (inFlight && !force && Date.now() - inFlight.startedAt < IN_FLIGHT_PATIENCE_MS) return inFlight.done;
      if (!force && !inFlight && !state.failed && Date.now() < freshUntil) return Promise.resolve();
      inFlight?.controller.abort();
      const controller = new AbortController();
      publish({ ...state, pending: true });
      const settle = (next: Omit<CacheState<T>, 'pending'>) => {
        // A newer read replaced this one; its answer is the one that counts.
        if (inFlight?.controller !== controller) return;
        inFlight = null;
        if (!next.failed) freshUntil = Date.now() + freshForMs;
        publish({ ...next, pending: false });
      };
      const done = load(controller.signal, state.value).then(
        value => settle({ value, failed: false }),
        error => settle({ value: state.value, failed: true, error }),
      );
      inFlight = { controller, startedAt: Date.now(), done };
      return done;
    },
    set(value) {
      inFlight?.controller.abort();
      inFlight = null;
      freshUntil = Date.now() + freshForMs;
      publish({ value, failed: false, pending: false });
    },
  };
}

const UNKNOWN: CacheState<never> = { value: null, failed: false, pending: false };
const subscribeToNothing = () => () => {};

export function useCacheEntry<T>(entry: CacheEntry<T> | null): CacheState<T> {
  const get = entry ? entry.get : () => UNKNOWN as CacheState<T>;
  return useSyncExternalStore(entry ? entry.subscribe : subscribeToNothing, get, get);
}

export function useCachedRead<T>(entry: CacheEntry<T> | null): CacheState<T> {
  const state = useCacheEntry(entry);
  useEffect(() => { void entry?.refresh(); }, [entry]);
  return state;
}
