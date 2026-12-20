import type { EngineProfile, SoundLibraryKind } from '@openpixo/contracts';

/**
 * Where an engine keeps music and sound effects, relative to the project root. A project whose
 * engine lives in a subfolder (`engine-detect.ts` prefixes its asset roots) gets the same folder
 * inside it. The user or agent can name another folder when the game already keeps audio elsewhere.
 *
 * - Web games (Phaser, three.js, plain web) serve `public/` at the root, so a file in
 *   `public/assets/audio/sfx/` loads as `assets/audio/sfx/…`, as the starters do.
 * - Godot uses `res://audio/music` and `res://audio/sfx`, as the story starter does.
 * - Unity and Unreal keep an `Audio` folder inside `Assets/` and `Content/`.
 * - RPG Maker reads `audio/bgm` for music and `audio/se` for sound effects.
 */
export function soundLibraryFolder(profile: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined, kind: SoundLibraryKind): string {
  const first = (profile?.assetRoots?.[0] ?? '').replaceAll('\\', '/');
  /** The subfolder the engine's own root sits in: '' or `game/`. */
  const prefix = (own: string) => first.endsWith(own) ? first.slice(0, first.length - own.length) : '';
  const music = kind === 'music';
  switch (profile?.engine) {
    case 'phaser':
    case 'threejs':
    case 'web-generic':
      return `${prefix('public/')}public/assets/audio/${music ? 'music' : 'sfx'}`;
    case 'godot': {
      const root = first === '' || first === '.' || first === './' ? '' : `${first.replace(/\/?\.?\/?$/u, '')}/`;
      return `${root}audio/${music ? 'music' : 'sfx'}`;
    }
    case 'unity':
      return `${prefix('Assets/')}Assets/Audio/${music ? 'Music' : 'SFX'}`;
    case 'unreal':
      return `${prefix('Content/')}Content/Audio/${music ? 'Music' : 'SFX'}`;
    case 'rpg-maker':
      return `${prefix('img/')}audio/${music ? 'bgm' : 'se'}`;
    case 'cocos-creator':
    case 'bevy':
      return `${prefix('assets/')}assets/audio/${music ? 'music' : 'sfx'}`;
    default:
      return `assets/audio/${music ? 'music' : 'sfx'}`;
  }
}
