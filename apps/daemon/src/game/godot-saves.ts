import { randomUUID } from 'node:crypto';
import { cp, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

/**
 * The game's `user://` folder while a check runs it.
 *
 * Every run once shared the one in the Godot home, so a replay of a new game opened with the
 * progress of the replay before it, and an agent wrote test-only save paths into the game itself
 * (堕天, 2026-12-29). A run now starts as a new player, the way a web game gets a fresh browser, and
 * runs side by side cannot change each other's saves. What a replay saved is kept for one that
 * asks to continue from it.
 */
export const GODOT_SAVES_DIRNAME = 'godot-saves';
/** Drawing caches Godot keeps under `user://`. They hold no progress and save seconds. */
const CACHES = ['shader_cache', 'vulkan', 'd3d12', 'metal'];

const userDataVariable = (platform: NodeJS.Platform) => platform === 'win32' ? 'APPDATA' : platform === 'darwin' ? null : 'XDG_DATA_HOME';
const gameFolders = (platform: NodeJS.Platform) => path.join(platform === 'win32' ? 'Godot' : 'godot', 'app_userdata');

export interface GodotRunSaves {
  /** Added after `godotHomeEnv`: only where the game itself reads and writes. Empty on macOS, which keeps Godot's own folder. */
  env: Record<string, string>;
  /** Hand what this run saved to the next one that continues. */
  keep(): Promise<void>;
}

export async function godotRunSaves(artifactDir: string, runDir: string,
  { continued = false, platform = process.platform }: { continued?: boolean; platform?: NodeJS.Platform } = {}): Promise<GodotRunSaves> {
  const variable = userDataVariable(platform);
  if (!variable) return { env: {}, keep: async () => {} };
  const kept = path.join(artifactDir, GODOT_SAVES_DIRNAME), user = path.join(runDir, 'user');
  if (continued) await cp(kept, user, { recursive: true }).catch(() => {});
  else {
    const games = path.join(kept, gameFolders(platform));
    for (const game of await readdir(games).catch(() => [])) for (const cache of CACHES) {
      await cp(path.join(games, game, cache), path.join(user, gameFolders(platform), game, cache), { recursive: true }).catch(() => {});
    }
  }
  return { env: { [variable]: user }, keep: async () => {
    const next = path.join(artifactDir, `${GODOT_SAVES_DIRNAME}-${randomUUID()}`);
    try {
      await cp(user, next, { recursive: true, filter: file => path.basename(file) !== 'logs' });
      await rm(kept, { recursive: true, force: true, maxRetries: 3 });
      await rename(next, kept);
    } catch { await rm(next, { recursive: true, force: true }).catch(() => {}); }
  } };
}
