import { rename } from 'node:fs/promises';

// A virus scanner reading the files just written, a game editor importing them or another reader
// holds a handle for a moment, and Windows then refuses the rename or read (EPERM, EBUSY, EACCES).
export const HELD_RETRY_DELAYS_MS: readonly number[] = [100, 250, 500, 1000, 1500];
const HELD_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/** Works on a file or folder, and tries again for a few seconds while something holds it. */
export async function whileHeld<T>(work: () => Promise<T>, options: {
  /** The error to throw when it stays held; the last one by default. */
  held?: ((code: string) => Error) | undefined;
  /** For tests. */
  delays?: readonly number[] | undefined;
} = {}): Promise<T> {
  const { delays = HELD_RETRY_DELAYS_MS } = options;
  for (let attempt = 0; ; attempt += 1) {
    try { return await work(); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!HELD_CODES.has(code)) throw error;
      if (attempt >= delays.length) throw options.held?.(code) ?? error;
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
  }
}

/** Renames a file or folder, and tries again for a few seconds while something holds it. */
export async function renameHeld(from: string, to: string, options: {
  held?: (code: string) => Error;
  /** For tests. */
  rename?: ((from: string, to: string) => Promise<void>) | undefined;
  delays?: readonly number[] | undefined;
} = {}): Promise<void> {
  const { rename: move = rename, ...rest } = options;
  await whileHeld(() => move(from, to), rest);
}
