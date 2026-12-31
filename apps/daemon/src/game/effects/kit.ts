import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { GAME_EFFECT_DIR, type EngineProfile, type GameEffect, type GameEffectKitResponse, type GameEffectNames } from '@openpixo/contracts';
import { asJavaScript, gameDataFolder, gameSdkFile, readSdkFile } from '../sdk-file.js';

const HOME = 'openpixo-effects', WEB = 'pixo-effects';

export const effectScript = async (sdkDir: string): Promise<string> => asJavaScript(await readSdkFile(sdkDir, HOME, 'web', `${WEB}.ts`));

/** The setups, the code that plays effects in this game, and the one that draws them for the command. */
export async function gameEffectKit(projectDir: string, sdkDir: string, profile: EngineProfile): Promise<GameEffectKitResponse> {
  const folder = await gameDataFolder(projectDir, profile, GAME_EFFECT_DIR), files = (await readdir(path.join(sdkDir, HOME, 'setups'))).filter(file => file.endsWith('.json')).sort();
  return {
    folder,
    player: await gameSdkFile({ projectDir, sdkDir, profile, home: HOME, godot: 'pixo_effects.gd', web: WEB, godotFolder: folder, command: 'game effect' }),
    noise: profile.engine === 'godot' ? `${folder}/pixo_effects_noise.png` : null,
    script: await effectScript(sdkDir),
    setups: Object.fromEntries(await Promise.all(files.map(async file => [file.slice(0, -5), await readSdkFile(sdkDir, HOME, 'setups', file)] as const))),
  };
}

/** What the player knows by itself. It is asked instead of being copied here. */
export interface EffectPlayer extends GameEffectNames { noise(size: number): Uint8Array; /** The effect with those that it uses in their place. */ whole(effect: GameEffect, find: (name: string) => GameEffect, above: readonly string[]): GameEffect }
export async function askPlayer(script: string): Promise<EffectPlayer> {
  const { LOOKS, COLOURS, noisePicture, wholeEffect } = await import(`data:text/javascript;base64,${Buffer.from(script).toString('base64')}`) as { LOOKS: object; COLOURS: object; noisePicture: EffectPlayer['noise']; wholeEffect: EffectPlayer['whole'] };
  return { looks: Object.keys(LOOKS), colours: Object.keys(COLOURS), noise: noisePicture, whole: wholeEffect };
}
