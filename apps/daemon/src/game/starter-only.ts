import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { GAME_SAMPLE_TEMPLATE_ID, type GameTemplateSummary } from '@openpixo/contracts';
import { sameButForLineEndings } from './templates.js';

/** What a starter draws with. Its numbers are no part of that: the AI often sets them long before the first screen. */
const DRAWS = /\.(?:ts|gd|tscn)$/u;
const NUMBERS = /(?:^|\/)tuning\.ts$/u;
/** Where the game itself usually comes in, so a game that is under way is told apart by its first file. */
const ENTRIES = ['src/main.ts', 'game/game.gd', 'game/game.tscn'];

const starters = new Map<string, Promise<[string, Buffer][]>>();

/**
 * Whether running this game would show nothing but the starter it was made from: a square or a cube
 * to replace. The starter's own code is all still there as it was copied, whatever was added beside it.
 * A starter for a genre, and the sample, are games already, so they never count.
 */
export async function showsOnlyItsStarter(templatesRoot: string, templateId: string | undefined, gameDir: string): Promise<boolean> {
  if (!templateId || templateId === GAME_SAMPLE_TEMPLATE_ID || !/^[a-z0-9-]+$/u.test(templateId)) return false;
  try {
    const root = path.join(templatesRoot, templateId);
    let drawing = starters.get(root);
    if (!drawing) {
      drawing = readDrawing(root);
      starters.set(root, drawing);
      drawing.catch(() => starters.delete(root));
    }
    const files = await drawing;
    for (const [file, contents] of files) if (!sameButForLineEndings(await readFile(path.join(gameDir, file)), contents)) return false;
    return files.length > 0;
  } catch { return false; } // A file of the starter is gone, or the starter itself is unknown.
}

async function readDrawing(root: string): Promise<[string, Buffer][]> {
  const { genres } = JSON.parse(await readFile(path.join(root, 'template.json'), 'utf8')) as GameTemplateSummary;
  if (genres?.length) return [];
  const files = (await readdir(path.join(root, 'files'), { recursive: true })).map(file => file.replaceAll('\\', '/'))
    .filter(file => DRAWS.test(file) && !NUMBERS.test(file))
    .sort((a, b) => Number(ENTRIES.includes(b)) - Number(ENTRIES.includes(a)));
  return Promise.all(files.map(async (file): Promise<[string, Buffer]> => [file, await readFile(path.join(root, 'files', file))]));
}
