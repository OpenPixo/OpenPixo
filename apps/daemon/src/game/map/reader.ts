import type { EngineProfile, GameMapReaderResponse } from '@openpixo/contracts';
import { gameSdkFile } from '../sdk-file.js';
import { mapFolder } from './files.js';

/** What a place is seen from: the camera of an isometric game, or the side. Each has a reader of its own. */
export type MapView = 'iso' | 'side';
const NAMES: Record<MapView, { godot: string; web: string }> = { iso: { godot: 'pixo_map.gd', web: 'pixo-map' }, side: { godot: 'pixo_side.gd', web: 'pixo-side' } };

/** The code a game reads its maps with. */
export async function mapReader(projectDir: string, sdkDir: string, profile: EngineProfile, view: MapView = 'iso'): Promise<GameMapReaderResponse['reader']> {
  return gameSdkFile({ projectDir, sdkDir, profile, home: 'openpixo-map', ...NAMES[view], godotFolder: await mapFolder(projectDir, profile), command: 'game map' });
}
