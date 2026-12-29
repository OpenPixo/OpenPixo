import { stat } from 'node:fs/promises';
import path from 'node:path';
import { GAME_WORKING_FILE_EXAMPLES, GAME_WORKING_FOLDERS, type GameShippingNote, type GameWorkingFileUse } from '@openpixo/contracts';
import type { GameText } from './files.js';

const FOLDERS = GAME_WORKING_FOLDERS.join('|');
/** Also the start of a path the game puts together. */
const IN_GODOT = new RegExp(`res://((?:${FOLDERS})/[^"'\`]*)`, 'g');
/** A whole quoted path, as web games and the maps of `pixo game map` have it. In a sentence it is only talked about. */
const QUOTED = new RegExp(`(?<=["'\`(])(?:\\.{0,2}/)*((?:${FOLDERS})/[^"'\`()]+\\.\\w{2,5})(?=["'\`)])`, 'g');
/** Data that says where a picture came from, not what the game shows. */
const ORIGIN = /"[^"]*(?:source|reference|target|concept|origin|from)[^"]*"\s*:/i;
const COMMENT = /^\s*(?:#|;|\/\/|\/\*|\*|<!--)/;
/** Where a name is put together while the game runs. */
const WORKED_OUT = /[%${}]/;

const exists = (file: string) => stat(file).then(() => true, () => false);

/** Every place where the game's code or scenes load something from a working folder that is there. */
export async function workingFileUses(root: string, texts: readonly GameText[], godot: boolean): Promise<GameWorkingFileUse[]> {
  const uses: GameWorkingFileUse[] = [], known = new Map<string, boolean>();
  const isThere = async (name: string) => {
    // What a web game serves itself is no working folder, though it may be called the same.
    if (!known.has(name)) known.set(name, await exists(path.join(root, name)) && (godot || !await exists(path.join(root, 'public', name))));
    return known.get(name)!;
  };
  for (const { file, text } of texts) {
    // A web game's data is bundled as it is, and its picture inventory names the targets.
    const data = file.endsWith('.json');
    if (data && !godot) continue;
    const seen = new Set<string>();
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!GAME_WORKING_FOLDERS.some(folder => line.includes(folder)) || (data ? ORIGIN : COMMENT).test(line)) continue;
      for (const [, written = ''] of [...godot ? line.matchAll(IN_GODOT) : [], ...line.matchAll(QUOTED)]) {
        // A name that is not finished here is one of a folder.
        const cut = WORKED_OUT.exec(written)?.index ?? (/\.\w{2,5}$/.test(written) ? undefined : written.length);
        const name = cut === undefined ? written : written.slice(0, written.lastIndexOf('/', cut) + 1);
        if (seen.has(name) || !await isThere(name)) continue;
        seen.add(name);
        uses.push({ file, line: index + 1, path: name });
      }
    }
  }
  return uses;
}

export function workingFilesNote(uses: readonly GameWorkingFileUse[]): Extract<GameShippingNote, { kind: 'working-files' }> | null {
  return uses.length ? { kind: 'working-files', count: uses.length, examples: uses.slice(0, GAME_WORKING_FILE_EXAMPLES) } : null;
}
