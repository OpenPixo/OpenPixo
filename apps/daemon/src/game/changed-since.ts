import { readdir, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { GAME_WORKING_FOLDERS } from '@openpixo/contracts';
import { isSkippedProjectDir } from '../project-ignored-dirs.js';

/** Folders at the top of a project that hold work on the game, not the game. */
const NOT_THE_GAME = new Set<string>([...GAME_WORKING_FOLDERS, 'checks', 'tests', 'test', 'docs', 'release', 'releases', 'export', 'exports', 'builds']);
/** Beside a page's `public` folder, `art` holds cut pictures, prompts and sketches, and the game gets what is in `public`. */
const holdsNoGame = (name: string, beside: readonly string[]) => NOT_THE_GAME.has(name) || (name === 'art' && beside.includes('public') && beside.includes('index.html'));
/** Notes, and what an engine, a compiler or OpenPixo writes beside a file by itself. */
const NOT_A_CHANGE = /\.(?:md|import|uid|tsbuildinfo|log|artifact\.json)$/iu;

/**
 * Whether a file of the game is newer than `since`, in milliseconds: written by an agent, by the user
 * or put back by an undo. Whatever was found out about the game then is about an older one.
 */
export async function gameChangedSince(root: string, since: number): Promise<boolean> {
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop()!;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const names = entries.map(entry => entry.name);
    for (const entry of entries) {
      const { name } = entry;
      if (name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (!isSkippedProjectDir(name, names) && !(dir === root && holdsNoGame(name.toLowerCase(), names))) pending.push(path.join(dir, name));
      } else if (entry.isFile() && !NOT_A_CHANGE.test(name)) {
        const info = await stat(path.join(dir, name)).catch(() => null);
        if (info && info.mtimeMs > since) return true;
      }
    }
  }
  return false;
}

/**
 * A dev server learns of a change from the file's time, so OpenPixo sets it to now once an agent is
 * done (`GameRunManager.refresh`). That changes nothing in the game: a stored check that was about
 * the game as it is stays about it. The check gets its new time first, because the window asks
 * again as soon as a file changes, before the game has loaded it.
 */
export async function touchWithCheck<T>(check: string, root: string, touch: (at: Date) => Promise<T>): Promise<T> {
  const checked = (await stat(check).catch(() => null))?.mtimeMs, at = new Date();
  // A check that looks older than it is costs the user one more press of Verify, so a failure here is no matter.
  if (checked && !await gameChangedSince(root, checked)) await utimes(check, at, at).catch(() => {});
  return touch(at);
}
