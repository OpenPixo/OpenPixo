import type { EngineProfile } from '@openpixo/contracts';
import { engineFolder, type EngineFolders } from '../free-library/folders.js';

/** Where an engine keeps its fonts. Godot's goes beside the starters' `ui/theme.tres`; RPG Maker reads `fonts/`. */
const FOLDERS: EngineFolders = { web: 'assets/fonts', godot: 'ui/fonts', unity: 'Fonts', unreal: 'Fonts', rpgMaker: 'fonts', other: 'fonts' };

export function fontLibraryFolder(profile: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined): string {
  return engineFolder(profile, FOLDERS);
}
