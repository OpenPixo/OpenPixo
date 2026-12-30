import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { renameHeld } from '../held-rename.js';

/**
 * Atomically replace `file` with `contents` so that no byte of it is ever
 * readable by another local user on POSIX.
 *
 * - The temporary is created exclusively (`wx`) with mode 0600 in the same
 *   call that writes it, so there is no window where the plaintext sits at
 *   the umask default (typically 0644) waiting for a later chmod.
 * - The rename puts that 0600 inode in place of any earlier file, so a cache
 *   written by an older build with looser bits is replaced, not reused.
 * - Windows refuses the rename while another reader or writer holds the file, so it is tried again for a few seconds.
 * - A temporary that never made it into place is removed, success or not.
 *
 * Windows ignores the POSIX bits; the data directory's ACLs apply there.
 */
export async function writePrivateFileAtomic(file: string, contents: string | Uint8Array): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(12).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, contents, { mode: 0o600, flag: 'wx', flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  try {
    await renameHeld(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * Best-effort: narrow an existing private file to owner-only on POSIX when
 * an older build left it group- or world-accessible. Files that are read
 * often but rarely rewritten (the OAuth client cache) would otherwise keep
 * their old bits indefinitely. Never throws; a missing file is fine.
 */
export async function tightenPrivateFile(file: string): Promise<void> {
  if (process.platform === 'win32') return;
  try {
    const info = await stat(file);
    if ((info.mode & 0o077) !== 0) await chmod(file, 0o600);
  } catch {
    // Absent, or not ours to change: the next write replaces it owner-only.
  }
}
