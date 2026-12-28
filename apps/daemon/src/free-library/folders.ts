import type { EngineProfile } from '@openpixo/contracts';

/** Where one kind of file goes in each engine, relative to the engine's own root. */
export interface EngineFolders {
  /** Phaser, three.js and plain web: inside `public/`. */
  web: string;
  /** Godot: from `res://`. */
  godot: string;
  /** Unity: inside `Assets/`. */
  unity: string;
  /** Unreal: inside `Content/`. */
  unreal: string;
  /** RPG Maker: beside `img/`. */
  rpgMaker: string;
  /** Cocos Creator, Bevy and unknown engines: inside `assets/`. */
  other: string;
}

/**
 * The folder for this project's engine. A project whose engine lives in a subfolder (`engine-detect.ts`
 * prefixes its asset roots) gets the same folder inside it. Web games serve `public/` at the root, so a
 * file in `public/assets/audio/sfx/` loads as `assets/audio/sfx/…`, as the starters do.
 */
export function engineFolder(profile: Pick<EngineProfile, 'engine' | 'assetRoots'> | null | undefined, folders: EngineFolders): string {
  const first = (profile?.assetRoots?.[0] ?? '').replaceAll('\\', '/');
  /** The subfolder the engine's own root sits in: '' or `game/`. */
  const prefix = (own: string) => first.endsWith(own) ? first.slice(0, first.length - own.length) : '';
  switch (profile?.engine) {
    case 'phaser':
    case 'threejs':
    case 'web-generic':
      return `${prefix('public/')}public/${folders.web}`;
    case 'godot': {
      const root = first === '' || first === '.' || first === './' ? '' : `${first.replace(/\/?\.?\/?$/u, '')}/`;
      return `${root}${folders.godot}`;
    }
    case 'unity':
      return `${prefix('Assets/')}Assets/${folders.unity}`;
    case 'unreal':
      return `${prefix('Content/')}Content/${folders.unreal}`;
    case 'rpg-maker':
      return `${prefix('img/')}${folders.rpgMaker}`;
    case 'cocos-creator':
    case 'bevy':
      return `${prefix('assets/')}assets/${folders.other}`;
    default:
      return `assets/${folders.other}`;
  }
}
