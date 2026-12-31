import { readdir, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { GAME_WORKING_FOLDERS } from '@openpixo/contracts';
import { isSkippedProjectDir } from '../project-ignored-dirs.js';

/** Folders at the top of a project that hold work on the game, not the game. */
const NOT_THE_GAME = new Set<string>([...GAME_WORKING_FOLDERS, 'checks', 'tests', 'test', 'docs', 'release', 'releases', 'export', 'exports', 'builds']);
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
        if (!isSkippedProjectDir(name, names) && !(dir === root && NOT_THE_GAME.has(name.toLowerCase()))) pending.push(path.join(dir, name));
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
 * the game as it is stays about it. `files` are relative to `root`.
 */
export async function touchWithCheck<T>(check: string, root: string, files: readonly string[], touch: () => Promise<T>): Promise<T> {
  const time = async (file: string) => (await stat(file).catch(() => null))?.mtimeMs ?? 0;
  const checked = await time(check), current = checked > 0 && !await gameChangedSince(root, checked);
  const result = await touch();
  if (!current) return result;
  const touched = Math.max(...await Promise.all(files.map(file => time(path.join(root, file)))));
  if (touched > checked && await time(check) === checked) {
    const at = new Date(Math.ceil(touched) + 1);
    // A check that looks older than it is costs the user one more press of Verify.
    await utimes(check, at, at).catch(() => {});
  }
  return result;
}
