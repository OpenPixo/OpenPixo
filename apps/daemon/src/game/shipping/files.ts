import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { GAME_WORKING_FOLDERS } from '@openpixo/contracts';

export interface GameText { file: string; text: string }

const PICTURE = /\.(?:png|webp|jpe?g)$/i;
const GODOT_TEXT = /\.(?:gd|cs|tscn|tres|gdshader|json|cfg)$/i;
const WEB_TEXT = /\.(?:[cm]?[jt]sx?|html?|css|json)$/i;
const NEVER = new Set(['node_modules', 'dist', 'build', 'builds', 'export', 'exports', 'release', 'releases', 'addons']);
/** Folders at the top of a project whose code does not run in the game. */
const NOT_THE_GAME = new Set<string>([...GAME_WORKING_FOLDERS, 'checks', 'tests', 'test', 'tools', 'scripts', 'docs']);
const MAX_ENTRIES = 60_000;
const MAX_TEXTS = 4000;
const MAX_TEXT_BYTES = 1_000_000;

/**
 * The game's own code and scenes, and the pictures that ship with it: every one in a Godot project,
 * unless its settings leave it out (`leftOutOfGodot`), or what a web game keeps under `public/`. All names are relative to `root`, with forward slashes.
 */
export async function readGameFiles(root: string, godot: boolean): Promise<{ texts: GameText[]; pictures: string[] }> {
  const texts: GameText[] = [], pictures: string[] = [], pending = [''];
  let entries = 0;
  while (pending.length && entries < MAX_ENTRIES) {
    const folder = pending.shift()!, top = folder.split('/')[0]!;
    const found = (await readdir(path.join(root, folder), { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name < b.name ? -1 : 1);
    if (godot && found.some(entry => entry.name === '.gdignore')) continue;
    entries += found.length;
    for (const entry of found) {
      const file = folder + entry.name;
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) { if (!NEVER.has(entry.name.toLowerCase())) pending.push(`${file}/`); continue; }
      if (!entry.isFile()) continue;
      if (PICTURE.test(entry.name)) {
        if (godot || top === 'public') pictures.push(file);
      } else if ((godot ? GODOT_TEXT : WEB_TEXT).test(entry.name) && !NOT_THE_GAME.has(top.toLowerCase()) && texts.length < MAX_TEXTS) {
        const info = await stat(path.join(root, file)).catch(() => null);
        if (info && info.size <= MAX_TEXT_BYTES) texts.push({ file, text: await readFile(path.join(root, file), 'utf8').catch(() => '') });
      }
    }
  }
  return { texts, pictures };
}

/** Whether a file's import settings tell Godot not to import or export it. `keep` would export it as it is. */
export async function leftOutOfGodot(file: string): Promise<boolean> {
  return /^importer="skip"\s*$/m.test(await readFile(`${file}.import`, 'utf8').catch(() => ''));
}
