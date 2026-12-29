import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { EngineProfile, GameShippingNote } from '@openpixo/contracts';
import { readGameFiles } from './files.js';
import { uncutSheetNote } from './sheets.js';
import { godotWindowNote } from './window.js';
import { workingFileUses, workingFilesNote } from './working-files.js';
export { godotWindowNote } from './window.js';

const WEB = ['phaser', 'threejs', 'web-generic'];
/** Godot can be told in code how the window grows. Then its settings do not tell. */
const SETS_SCALE = /\bcontent_scale_(?:mode|size|stretch|aspect)\b/;

/**
 * What players of the finished game would notice, read from its files (`GameShippingNote`).
 * Engines whose rules for what ships are not known here have no notes.
 */
export async function findGameShippingNotes(projectDir: string, engine: EngineProfile['engine'], cwd = '.'): Promise<GameShippingNote[]> {
  const godot = engine === 'godot';
  if (!godot && !WEB.includes(engine)) return [];
  const root = path.resolve(projectDir, cwd);
  // Paths in a note are those of the project the agent works in.
  const inProject = path.relative(path.resolve(projectDir), root).replaceAll('\\', '/');
  const named = (file: string) => inProject ? `${inProject}/${file}` : file;
  const { texts, pictures } = await readGameFiles(root, godot);
  const notes: GameShippingNote[] = [];
  if (godot && !texts.some(({ file, text }) => file.endsWith('.gd') && SETS_SCALE.test(text))) {
    const window = godotWindowNote(await readFile(path.join(root, 'project.godot'), 'utf8').catch(() => ''));
    if (window) notes.push(window);
  }
  const sheets = await uncutSheetNote(root, pictures, texts);
  if (sheets) notes.push({ ...sheets, example: named(sheets.example) });
  const uses = workingFilesNote(await workingFileUses(root, texts, godot));
  if (uses) notes.push({ ...uses, examples: uses.examples.map(use => ({ ...use, file: named(use.file) })) });
  return notes;
}
