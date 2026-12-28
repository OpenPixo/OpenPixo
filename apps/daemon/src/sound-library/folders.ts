import type { EngineProfile, SoundLibraryKind } from '@openpixo/contracts';
import { engineFolder, type EngineFolders } from '../free-library/folders.js';

/**
 * Where an engine keeps music and sound effects. The user or agent can name another folder when the
 * game already keeps audio elsewhere. Godot uses `res://audio/…`, as the story starter does, and RPG
 * Maker reads `audio/bgm` for music and `audio/se` for sound effects.
 */
const FOLDERS: Record<SoundLibraryKind, EngineFolders> = {
  music: { web: 'assets/audio/music', godot: 'audio/music', unity: 'Audio/Music', unreal: 'Audio/Music', rpgMaker: 'audio/bgm', other: 'audio/music' },
  sfx: { web: 'assets/audio/sfx', godot: 'audio/sfx', unity: 'Audio/SFX', unreal: 'Audio/SFX', rpgMaker: 'audio/se', other: 'audio/sfx' },
};

export function soundLibraryFolder(profile: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined, kind: SoundLibraryKind): string {
  return engineFolder(profile, FOLDERS[kind]);
}
