import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { GAME_ENGINE_NAMES, type EngineProfile } from '@openpixo/contracts';
import { copyGameFiles, removeGameCopy } from './project-copy.js';
import { skipInGodotCopy } from './playtest-godot-input.js';

/**
 * A frozen copy: the game as it was at one moment, for a check that runs while the agent goes on
 * changing the game. Without it a worker plays half-written code and reports faults that are
 * only the next edit. It sits in a folder every agent may write, is made by the agent's own
 * process like the checks are, and goes when the run ends.
 */
export const FROZEN_GAME_ID = /^[0-9a-f]{8}-[0-9a-f]{6}$/u;
/** The copy a worker is still playing, and the new one. */
const KEPT_PER_RUN = 2;
/** What a run that never ended properly left behind. */
const ABANDONED_MS = 24 * 3600_000;

export interface FrozenGame { id: string; dir: string; files: number; bytes: number }

/**
 * Where the copies of a project's game lie. No deeper than a game's own folder: Windows starts no
 * program whose path is longer than 259 characters, and the packages of a web game bring some.
 */
export function gameFrozenDir(artifactsRoot: string, projectId: string): string {
  return path.resolve(artifactsRoot, 'frozen', createHash('sha256').update(projectId).digest('hex').slice(0, 10));
}

const runKey = (runId: string | undefined) => createHash('sha256').update(runId ?? '').digest('hex').slice(0, 8);

function skipInWebCopy(name: string, relativeDir: string, isDirectory: boolean): boolean {
  if (['.npmrc', 'desktop.ini', 'thumbs.db', '.ds_store'].includes(name)) return true;
  // `.git`, staged skills, editor state. A dot file such as `.env` can belong to the game.
  if (isDirectory && name.startsWith('.')) return true;
  return !relativeDir && isDirectory && /^(?:dist|release|out)(?:[-_.]|$)/u.test(name);
}

/** The frozen copies of one run, newest first. */
async function copiesOf(root: string, prefix: string): Promise<Array<{ name: string; mtimeMs: number }>> {
  const names = await readdir(root).catch(() => [] as string[]);
  const copies = await Promise.all(names.filter(name => FROZEN_GAME_ID.test(name) && name.startsWith(prefix))
    .map(async name => ({ name, mtimeMs: (await stat(path.join(root, name)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
  return copies.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export async function freezeGame(input: { profile: EngineProfile; projectDir: string; frozenDir: string; runId?: string | undefined }): Promise<FrozenGame> {
  const web = ['phaser', 'threejs', 'web-generic'].includes(input.profile.engine);
  if (!web && input.profile.engine !== 'godot') {
    throw new Error(`A frozen copy works for web games and Godot. Check a ${GAME_ENGINE_NAMES[input.profile.engine]} game in its own folder.`);
  }
  const root = input.frozenDir;
  await mkdir(root, { recursive: true });
  const prefix = `${runKey(input.runId)}-`;
  const id = prefix + randomBytes(3).toString('hex');
  const dir = path.join(await realpath(root), id);
  try {
    const copied = await copyGameFiles(await realpath(input.projectDir), dir, { label: 'Frozen copies',
      skip: web ? skipInWebCopy : skipInGodotCopy, packages: web ? 'link' : 'skip' });
    await pruneFrozenGames(root, prefix);
    return { id, dir, ...copied };
  } catch (error) {
    await removeGameCopy(dir).catch(() => {});
    throw error;
  }
}

async function pruneFrozenGames(root: string, prefix: string): Promise<void> {
  const own = (await copiesOf(root, prefix)).slice(KEPT_PER_RUN);
  const abandoned = (await copiesOf(root, '')).filter(({ name, mtimeMs }) => !name.startsWith(prefix) && Date.now() - mtimeMs > ABANDONED_MS);
  // One still in use on Windows cannot be removed. The end of the run, or a later copy, tries again.
  for (const { name } of [...own, ...abandoned]) await removeGameCopy(path.join(root, name)).catch(() => {});
}

/** The folder of a frozen copy named on the command line. */
export async function frozenGameDir(root: string, id: string): Promise<string> {
  const dir = path.join(root, id);
  if (!FROZEN_GAME_ID.test(id) || !(await lstat(dir).catch(() => null))?.isDirectory()) {
    throw new Error('No such frozen copy. It is removed when the run ends and after two newer ones: make another with `game freeze`.');
  }
  return realpath(dir);
}

/** Called when a run ends. A copy that cannot be removed yet is left to a later one. */
export async function removeRunFrozenGames(root: string, runId: string): Promise<void> {
  for (const { name } of await copiesOf(root, `${runKey(runId)}-`)) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try { await removeGameCopy(path.join(root, name)); break; }
      catch { await new Promise(resolve => { setTimeout(resolve, 500 * (attempt + 1)).unref(); }); }
    }
  }
}
