import { readdir, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Where Godot 4 and Godot 3 keep what they imported. A copy of a game and a fresh clone have neither. */
const IMPORT_CACHES = ['.godot', '.import'];
const MARKER = 'openpixo-imported';

/** When the last import that went well began; 0 when there is none to rely on. */
async function lastImport(projectDir: string): Promise<number> {
  const found = await Promise.all(IMPORT_CACHES.map(cache => stat(path.join(projectDir, cache, MARKER)).then(info => info.mtimeMs, () => 0)));
  return Math.max(...found);
}

/** Remembers an import beside its result, so the two are deleted together. */
export async function rememberGodotImport(projectDir: string, startedAtMs: number): Promise<void> {
  for (const cache of IMPORT_CACHES) {
    try {
      const marker = path.join(projectDir, cache, MARKER), started = new Date(startedAtMs);
      await writeFile(marker, '');
      await utimes(marker, started, started);
      return;
    } catch { /* This Godot keeps the other one, or the folder is read-only and the next run imports again. */ }
  }
}

/** Whether Godot has not seen the game's files as they are now. */
export async function godotNeedsImport(projectDir: string): Promise<boolean> {
  const imported = await lastImport(projectDir);
  if (!imported) return true;
  const pending = [projectDir];
  while (pending.length) {
    const dir = pending.pop()!;
    // A folder that is gone or closed to us must not keep the game from starting.
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const names = new Set(entries.map(entry => entry.name));
    if (names.has('.gdignore')) continue;
    for (const entry of entries) {
      // The import writes these beside each file itself.
      if (entry.name.startsWith('.') || /\.(?:import|uid)$/iu.test(entry.name)) continue;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { pending.push(file); continue; }
      // Every picture has its import settings beside it. Someone took these away.
      if (/\.(?:png|webp|jpe?g)$/iu.test(entry.name) && !names.has(`${entry.name}.import`)) return true;
      const info = await stat(file).catch(() => null);
      // A file copied in keeps its old modification time; the second one is of the copy.
      if (info && Math.max(info.mtimeMs, info.ctimeMs) > imported) return true;
    }
  }
  return false;
}
