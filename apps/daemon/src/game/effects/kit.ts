import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { GAME_EFFECT_DIR, type EngineProfile, type GameEffectKitResponse } from '@openpixo/contracts';
import { asJavaScript, gameDataFolder, gameSdkFile, readSdkFile } from '../sdk-file.js';

const HOME = 'openpixo-effects', WEB = 'pixo-effects';

/** The setups, the code that plays effects in this game, and the one that draws them for the command. */
export async function gameEffectKit(projectDir: string, sdkDir: string, profile: EngineProfile): Promise<GameEffectKitResponse> {
  const folder = await gameDataFolder(projectDir, profile, GAME_EFFECT_DIR), files = (await readdir(path.join(sdkDir, HOME, 'setups'))).filter(file => file.endsWith('.json')).sort();
  return {
    folder,
    player: await gameSdkFile({ projectDir, sdkDir, profile, home: HOME, godot: 'pixo_effects.gd', web: WEB, godotFolder: folder, command: 'game effect' }),
    script: asJavaScript(await readSdkFile(sdkDir, HOME, 'web', `${WEB}.ts`)),
    setups: Object.fromEntries(await Promise.all(files.map(async file => [file.slice(0, -5), await readSdkFile(sdkDir, HOME, 'setups', file)] as const))),
  };
}
