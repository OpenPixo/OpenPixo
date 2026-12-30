import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GAME_PICTURE_ASSET_DIR, GAME_PICTURE_GODOT_DIR, GAME_VISUAL_FILE, isGamePictureName, parseGameCompareTarget, type GamePictureScene } from '@openpixo/contracts';

/** A screen that was built from its cut picture, as the game holds it. */
export interface CutScreen { dir: string; scene: GamePictureScene }
interface Inventory { version: 1; screens: Array<{ id?: unknown; target?: unknown; picture?: unknown }> }

const sameFile = (a: unknown, b: string) => { try { return parseGameCompareTarget(a) === parseGameCompareTarget(b); } catch { return false; } };

/** The cut that belongs to a target picture, or null when that screen was made another way. */
export async function findCutScreen(gameDir: string, target: string): Promise<CutScreen | null> {
  for (const folder of [GAME_PICTURE_ASSET_DIR, GAME_PICTURE_GODOT_DIR]) {
    const root = path.join(gameDir, ...folder.split('/'));
    for (const name of await readdir(root).catch(() => [])) {
      if (!isGamePictureName(name)) continue;
      const scene = await readFile(path.join(root, name, 'scene.json'), 'utf8').then(text => JSON.parse(text) as GamePictureScene, () => null);
      if (scene && Array.isArray(scene.parts) && sameFile(scene.source, target)) return { dir: path.join(root, name), scene };
    }
  }
  return null;
}

/**
 * Notes in the screen inventory that this target is built from its cut. The drafted components of
 * that target go: the cut says what the screen holds. A project without an inventory gets none.
 */
export async function recordCutScreen(gameDir: string, name: string, target: string): Promise<void> {
  const file = path.join(gameDir, ...GAME_VISUAL_FILE.split('/'));
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return;
  let plan: Inventory;
  try { plan = JSON.parse(text.replace(/^\uFEFF/u, '')) as Inventory; } catch { return; }
  if (!Array.isArray(plan?.screens)) return;
  const entry = { id: name, target, picture: name }, own = plan.screens.findIndex(screen => screen?.id === name || sameFile(screen?.target, target));
  const screens = plan.screens.filter((screen, i) => i === own || (screen?.id !== name && !sameFile(screen?.target, target)));
  if (own < 0) screens.push(entry); else screens[screens.indexOf(plan.screens[own]!)] = entry;
  if (JSON.stringify(screens) !== JSON.stringify(plan.screens)) await writeFile(file, `${JSON.stringify({ ...plan, screens }, null, 2)}\n`);
}

/** Every file the game loads for a cut, relative to the project, in a fixed order. */
export function cutScreenFiles(name: string, scene: GamePictureScene): string[] {
  const lights = [...new Set((scene.lights ?? []).map(light => light.id))].sort();
  return ['scene.json', 'atlas.json', 'atlas.png', 'backdrop.png', ...(scene.beyond ? ['beyond.png'] : []), ...(lights.length ? ['light-rest.png'] : []),
    ...lights.map(id => `light-${id}.png`)].map(file => `${GAME_PICTURE_ASSET_DIR}/${name}/${file}`);
}
