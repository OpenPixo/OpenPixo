import type { SoundLibraryCloudCatalog } from '@openpixo/contracts';

/** A small cloud answer in the shape `audio-library` sends, with the extra fields the site keeps. */
export function cloudCatalog(): SoundLibraryCloudCatalog & Record<string, unknown> {
  return {
    version: 'v1',
    baseUrl: 'https://openpixo.example/',
    music: [
      { id: 'horror-the-house-remembers', file: 'assets/music/horror-the-house-remembers.mp3', title: 'The House Remembers',
        title_i18n: { 'zh-CN': '老宅记得' }, style: 'horror', genre: 'ambient', moods: ['dark', 'tense'], bpm: 80, seconds: 180,
        // Fields the site keeps for its own page; the app must drop them.
        ...{ peaks: 'abc', source: 'sample' } },
      { id: 'menu-rain-on-the-save-screen', file: 'assets/music/menu-rain-on-the-save-screen.mp3', title: 'Rain on the Save Screen',
        title_i18n: { 'zh-CN': '存档界面的雨' }, style: 'menu', genre: 'lofi', moods: ['calm'], bpm: 75, seconds: 154 },
    ],
    sounds: [
      { id: 'ui-soft-tap', file: 'assets/sfx/ui-soft-tap.mp3', title: 'Soft Tap', title_i18n: { 'zh-CN': '轻触' },
        category: 'ui', group: 'click', style: 'clean', feel: ['soft', 'light'], seconds: 0.5,
        ...{ prompt: 'A soft, very short user interface tap', asked: 0.5, peaks: 'zz' } },
      { id: 'ambience-rain-on-roof', file: 'assets/sfx/ambience-rain-on-roof.mp3', title: 'Rain on a Roof', title_i18n: { 'zh-CN': '屋顶雨声' },
        category: 'ambience', group: 'weather', style: 'realistic', feel: ['soft', 'dark'], seconds: 12, loop: true },
      { id: 'character-step-grass-1', file: 'assets/sfx/character-step-grass-1.mp3', title: 'Grass Step 1', title_i18n: { 'zh-CN': '草地脚步 1' },
        category: 'character', group: 'footsteps', style: 'realistic', feel: ['light'], seconds: 0.4 },
    ],
    vocabulary: {
      music: {
        styles: [{ key: 'horror', en: 'Horror', zh: '恐怖' }, { key: 'menu', en: 'Menus and visual novels', zh: '菜单与视觉小说' }],
        genres: [{ key: 'ambient', en: 'Ambient', zh: '氛围' }, { key: 'lofi', en: 'Lo-fi', zh: 'Lo-fi' }],
        moods: [{ key: 'calm', en: 'Calm', zh: '平静' }, { key: 'tense', en: 'Tense', zh: '紧张' }, { key: 'dark', en: 'Dark', zh: '阴暗' }],
      },
      sfx: {
        categories: [{ key: 'ui', en: 'Interface', zh: '界面' }, { key: 'character', en: 'Character', zh: '角色' }, { key: 'ambience', en: 'Ambience', zh: '环境音' }],
        groups: [{ category: 'ui', key: 'click', en: 'Clicks and hovers', zh: '点击与悬停' },
          { category: 'character', key: 'footsteps', en: 'Footsteps', zh: '脚步' }, { category: 'ambience', key: 'weather', en: 'Weather', zh: '天气' }],
        styles: [{ key: 'clean', en: 'Clean interface', zh: '简洁界面' }, { key: 'realistic', en: 'Realistic', zh: '写实' }],
        feels: [{ key: 'light', en: 'Light', zh: '轻巧' }, { key: 'soft', en: 'Soft', zh: '柔和' }, { key: 'dark', en: 'Dark', zh: '阴暗' }],
      },
    },
  };
}

/** The first bytes of an MP3 with an ID3 tag, enough for the daemon's check. */
export function mp3Bytes(size = 256): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x49, 0x44, 0x33, 0x04, 0x00]);
  return bytes;
}
