import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { SoundLibraryNotice } from '@openpixo/contracts';
import { AccountError } from '../account/errors.js';
import { writeAtomic } from './files.js';

/**
 * The list of a free library (sounds, fonts) as the cloud last sent it. It comes from the cloud to a
 * signed-in account and is kept in `<data>/<library>/catalog.json`, so a later daemon can search it at
 * once and a signed-out user still sees what is there.
 */

export type FreeLibraryNotice = SoundLibraryNotice;

export interface FreeLibraryAccount {
  /** False in a build without OpenPixo Cloud; absent means configured. */
  configured?(): boolean;
  /** True when a session exists locally; does not contact the cloud. */
  hasSession(): Promise<boolean>;
}

/** The cloud answered with something that is not this library. */
export class FreeLibraryWireError extends Error {}

/** How old the list may be before a search asks the cloud again. */
export const FREE_LIBRARY_REFRESH_MS = 6 * 60 * 60 * 1000;
/** After a failed read, how long before a search tries again. */
const RETRY_AFTER_ERROR_MS = 5 * 60 * 1000;
const CACHE_FILE = 'catalog.json';

function noticeFor(error: unknown): FreeLibraryNotice {
  if (error instanceof AccountError) {
    if (error.code === 'ACCOUNT_SIGNED_OUT') return 'signed-out';
    if (error.code === 'ACCOUNT_NOT_CONFIGURED' || error.code === 'ACCOUNT_SECURE_STORAGE_UNAVAILABLE') return 'not-configured';
  }
  return 'unavailable';
}

export class FreeLibraryList<T extends { version: string }> {
  private cache: (T & { syncedAt: string }) | null = null;
  private loaded: Promise<void> | null = null;
  private refreshing: Promise<FreeLibraryNotice | null> | null = null;
  private lastFailure = 0;
  private lastNotice: FreeLibraryNotice | null = null;

  constructor(private readonly options: {
    dir: string;
    account: FreeLibraryAccount;
    /** Asks the cloud and rebuilds its answer field by field. */
    read: () => Promise<T>;
    /** Whether a kept file still has the shape this version writes. */
    usable: (kept: Partial<T>) => boolean;
    now: () => Date;
  }) {}

  /** The last list read, from the cloud or from disk. Call `fresh` first. */
  get current(): (T & { syncedAt: string }) | null { return this.cache; }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      try {
        const kept = JSON.parse(await readFile(path.join(this.options.dir, CACHE_FILE), 'utf8')) as Partial<T & { syncedAt: string }>;
        if (typeof kept.version !== 'string' || typeof kept.syncedAt !== 'string' || !this.options.usable(kept)) return;
        this.cache = kept as T & { syncedAt: string };
      } catch { this.cache = null; }
    })();
    return this.loaded;
  }

  /** Reads the list from the cloud when it is missing or old. Returns why there is nothing, if so. */
  async fresh(): Promise<FreeLibraryNotice | null> {
    await this.load();
    if (this.options.account.configured?.() === false) return 'not-configured';
    const signedIn = await this.options.account.hasSession().catch(() => false);
    if (!signedIn) return 'signed-out';
    const age = this.cache ? this.options.now().getTime() - Date.parse(this.cache.syncedAt) : Number.POSITIVE_INFINITY;
    if (age >= 0 && age < FREE_LIBRARY_REFRESH_MS) return null;
    if (this.lastNotice && this.options.now().getTime() - this.lastFailure < RETRY_AFTER_ERROR_MS) return this.cache ? null : this.lastNotice;
    this.refreshing ??= this.refresh().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async refresh(): Promise<FreeLibraryNotice | null> {
    try {
      this.cache = { ...await this.options.read(), syncedAt: this.options.now().toISOString() };
      this.lastNotice = null;
      await writeAtomic(path.join(this.options.dir, CACHE_FILE), `${JSON.stringify(this.cache)}\n`).catch(() => {});
      return null;
    } catch (error) {
      const notice = error instanceof FreeLibraryWireError ? 'unavailable' : noticeFor(error);
      // A session the cloud refused is not retried later: the user has to sign in again.
      if (notice !== 'signed-out') { this.lastNotice = notice; this.lastFailure = this.options.now().getTime(); }
      return this.cache && notice === 'unavailable' ? null : notice;
    }
  }
}
