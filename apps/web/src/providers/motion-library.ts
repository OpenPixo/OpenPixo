import type { MotionCharactersResponse, OpenPixoAccountStatus } from '@openpixo/contracts';
import { useOpenPixoAccount } from '../hooks/useOpenPixoAccount';
import { createEntry, useCachedRead, type CacheEntry } from '../state/read-cache';
import { fetchMotionCharacters, motionErrorCode } from './motion';

// The account store preserves identity for unchanged reads. A new login
// gets a separate library even if the same user signs in again.
const libraries = new WeakMap<OpenPixoAccountStatus, CacheEntry<MotionCharactersResponse>>();

/** Tools, New Game and Motion share the first read and display it while revalidating on every visit. */
export function useMotionLibrary(enabled = true) {
  const { status } = useOpenPixoAccount({ load: enabled });
  let entry: CacheEntry<MotionCharactersResponse> | null = null;
  if (enabled && status?.availability === 'available' && status.signedIn && status.user) {
    entry = libraries.get(status) ?? null;
    if (!entry) {
      entry = createEntry(signal => fetchMotionCharacters(signal));
      libraries.set(status, entry);
    }
  }
  const state = useCachedRead(entry);
  const signedOut = motionErrorCode(state.error) === 'ACCOUNT_SIGNED_OUT';
  return { ...state, entry, value: signedOut ? null : state.value };
}
