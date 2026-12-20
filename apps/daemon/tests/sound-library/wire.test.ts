import { describe, expect, it } from 'vitest';
import { parseSoundLibraryCatalog, SoundLibraryWireError } from '../../src/sound-library/wire.js';
import { soundLibraryFolder } from '../../src/sound-library/folders.js';
import { cloudCatalog } from './fixture.js';

describe('parseSoundLibraryCatalog', () => {
  it('rebuilds every track and sound field by field, with the public file address', () => {
    const parsed = parseSoundLibraryCatalog(cloudCatalog());
    expect(parsed.version).toBe('v1');
    expect(parsed.items.map(item => `${item.kind}:${item.id}`)).toEqual([
      'music:horror-the-house-remembers', 'music:menu-rain-on-the-save-screen',
      'sfx:ui-soft-tap', 'sfx:ambience-rain-on-roof', 'sfx:character-step-grass-1',
    ]);
    expect(parsed.items[0]).toEqual({
      id: 'horror-the-house-remembers', kind: 'music', title: 'The House Remembers', titleZh: '老宅记得',
      style: 'horror', genre: 'ambient', feel: ['dark', 'tense'], bpm: 80, seconds: 180, loop: false,
      url: 'https://openpixo.example/assets/music/horror-the-house-remembers.mp3',
    });
    expect(parsed.items[2]).toEqual({
      id: 'ui-soft-tap', kind: 'sfx', title: 'Soft Tap', titleZh: '轻触', style: 'clean', category: 'ui', group: 'click',
      feel: ['soft', 'light'], seconds: 0.5, loop: false, url: 'https://openpixo.example/assets/sfx/ui-soft-tap.mp3',
    });
    expect(parsed.items[3]?.loop).toBe(true);
    // What the site keeps for its own page (descriptions, waveforms) never reaches the app.
    expect(JSON.stringify(parsed)).not.toMatch(/prompt|peaks|asked|"source"/u);
    expect(parsed.vocabulary.sfx.groups[1]).toEqual({ category: 'character', key: 'footsteps', en: 'Footsteps', zh: '脚步' });
  });

  it('drops an entry it cannot trust and keeps the rest', () => {
    const value = cloudCatalog();
    value.sounds.push(
      { ...value.sounds[0]!, id: 'ui-escape', file: '../secret.mp3' },
      { ...value.sounds[0]!, id: 'ui-elsewhere', file: 'https://elsewhere.example/ui.mp3' },
      { ...value.sounds[0]!, id: 'ui-other-name', file: 'assets/sfx/ui-soft-tap.mp3' },
      { ...value.sounds[0]!, id: 'Bad Id', file: 'assets/sfx/Bad Id.mp3' },
      { ...value.sounds[0]!, id: 'ui-long', file: 'assets/sfx/ui-long.mp3', seconds: -1 },
      { ...value.sounds[0]!, id: 'ui-soft-tap' },
    );
    const parsed = parseSoundLibraryCatalog(value);
    expect(parsed.items.filter(item => item.kind === 'sfx').map(item => item.id))
      .toEqual(['ui-soft-tap', 'ambience-rain-on-roof', 'character-step-grass-1']);
  });

  it('refuses an answer whose files would not come from an https address', () => {
    expect(() => parseSoundLibraryCatalog({ ...cloudCatalog(), baseUrl: 'http://openpixo.example/' })).toThrow(SoundLibraryWireError);
    expect(() => parseSoundLibraryCatalog({ ...cloudCatalog(), baseUrl: 'https://user:pw@openpixo.example/' })).toThrow(SoundLibraryWireError);
    expect(() => parseSoundLibraryCatalog({ ...cloudCatalog(), music: 'none' })).toThrow(SoundLibraryWireError);
    expect(() => parseSoundLibraryCatalog(null)).toThrow(SoundLibraryWireError);
  });
});

describe('soundLibraryFolder', () => {
  const profile = (engine: string, assetRoots: string[]) => ({ engine, assetRoots }) as Parameters<typeof soundLibraryFolder>[0];
  it.each([
    ['phaser', ['public/', 'assets/', 'src/assets/'], 'public/assets/audio/music', 'public/assets/audio/sfx'],
    ['threejs', ['game/public/', 'game/assets/'], 'game/public/assets/audio/music', 'game/public/assets/audio/sfx'],
    ['web-generic', ['public/'], 'public/assets/audio/music', 'public/assets/audio/sfx'],
    ['godot', ['.'], 'audio/music', 'audio/sfx'],
    ['godot', ['client'], 'client/audio/music', 'client/audio/sfx'],
    ['unity', ['Assets/'], 'Assets/Audio/Music', 'Assets/Audio/SFX'],
    ['unity', ['Game/Assets/'], 'Game/Assets/Audio/Music', 'Game/Assets/Audio/SFX'],
    ['unreal', ['Content/'], 'Content/Audio/Music', 'Content/Audio/SFX'],
    ['rpg-maker', ['img/', 'audio/'], 'audio/bgm', 'audio/se'],
    ['cocos-creator', ['assets/'], 'assets/audio/music', 'assets/audio/sfx'],
    ['bevy', ['assets/'], 'assets/audio/music', 'assets/audio/sfx'],
    ['unknown', [], 'assets/audio/music', 'assets/audio/sfx'],
  ])('puts %s music and sound effects where that engine keeps audio', (engine, roots, music, sfx) => {
    expect(soundLibraryFolder(profile(engine, roots), 'music')).toBe(music);
    expect(soundLibraryFolder(profile(engine, roots), 'sfx')).toBe(sfx);
  });

  it('uses the generic folder without a profile', () => {
    expect(soundLibraryFolder(null, 'sfx')).toBe('assets/audio/sfx');
  });
});
