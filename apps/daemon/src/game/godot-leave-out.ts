import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The import setting for a file Godot neither imports nor exports, in the editor "Skip File". */
const SKIP = '[remap]\n\nimporter="skip"\n';

/** The settings of the Godot project a file lies in, or null. Looks no further up than `projectRoot`. */
async function godotSettings(projectRoot: string, file: string): Promise<string | null> {
  const root = path.resolve(projectRoot);
  for (let dir = path.dirname(path.resolve(file)); ; dir = path.dirname(dir)) {
    const settings = await readFile(path.join(dir, 'project.godot'), 'utf8').catch(() => null);
    if (settings !== null) return settings;
    if (dir === root || path.dirname(dir) === dir) return null;
  }
}

/**
 * Keeps a picture that was only made to be cut out of a Godot game: it stays where it is, and Godot
 * neither imports nor exports it. Godot exports every picture in the project, so 堕天 shipped 403
 * uncut sheets beside their frames (2026-12-29). Settings that are already there stay, because they say
 * that the game shows this picture. False when nothing was left out.
 */
export async function leaveOutOfGodotGame(projectRoot: string, file: string): Promise<boolean> {
  const settings = await godotSettings(projectRoot, file);
  if (settings === null || !/^config_version=5\s*$/m.test(settings)) return false;
  // Godot 4.2 and earlier have no such setting and would report an unknown importer.
  const minor = /^config\/features=.*?"4\.(\d+)/m.exec(settings)?.[1];
  if (minor !== undefined && Number(minor) < 3) return false;
  try { await writeFile(`${file}.import`, SKIP, { flag: 'wx' }); return true; }
  catch { return (await readFile(`${file}.import`, 'utf8').catch(() => '')).includes('importer="skip"'); }
}
