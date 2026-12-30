// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { gameSetupMissingSteps, parseGameProjectSetup, type GameTemplateSummary } from '@openpixo/contracts';
import {
  GENRE_GROUPS,
  GENRE_VALUES,
  SAMPLE_TEMPLATE_ID,
  buildKickoffMessage,
  draftToSetup,
  emptyDraft,
  engineChoices,
  engineInstallHelp,
  folderNameFromTitle,
  integerScaleTo1080p,
  kickoffPrompt,
  lookDimension,
  lookPixelSize,
  markEdited,
  parseComparables,
  recommendedStarter,
  referencePath,
  resolutionChoices,
  runnableAlternative,
  setupToDraft,
  starterEngineMissing,
  startersFor,
  startersIn3d,
  startingStarter,
  rememberScope,
  rememberedScope,
  suggestedLanguages,
  templateDraftDefaults,
  withStarter,
  withSuggestedLanguages,
  withSuggestedSetup,
  type WizardDraft,
} from '../../src/components/new-game/wizard-state';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';

function filled(): WizardDraft {
  return {
    ...emptyDraft('godot4-2d'), title: 'Hollow Fox', scope: 'crafted', genre: 'metroidvania', perspective: 'side-2d',
    styleIds: ['pixel-16-bit'], palette: ['#182238'], pixelSize: 16,
    resolution: '480x270', scaling: 'pixel-perfect', controls: ['keyboard', 'gamepad'],
    // Answered by the user, not filled in by OpenPixo.
    edited: ['languages', 'display', 'controls'],
  };
}

const template = (id: string, name: string, engine: GameTemplateSummary['engine']): GameTemplateSummary =>
  ({ id, name, engine, description: '' });
const templates = [
  template('godot4-2d', 'Godot 4 · 2D', 'godot'), template('godot4-3d', 'Godot 4 · 3D', 'godot'),
  template('phaser3-vite', 'Phaser 3 · 2D', 'phaser'), template('threejs-vite', 'Three.js · 3D', 'threejs'),
  template(SAMPLE_TEMPLATE_ID, 'Sample: pixel platformer', 'phaser'),
];
const engine = (id: 'godot' | 'phaser' | 'threejs', available: boolean) =>
  ({ engine: id, name: id, templates: [], available, missingTools: [] });

const looks = [
  { id: 'pixel-16-bit', dimension: ['2d' as const], medium: ['pixel'], constraints: { pixelSize: 16 } },
  { id: 'pixel-8-bit', dimension: ['2d' as const], medium: ['pixel'], constraints: { pixelSize: 8 } },
  { id: 'cel-anime', dimension: ['2d' as const], medium: ['painted'] },
  { id: 'low-poly-3d', dimension: ['3d' as const], medium: ['3d'] },
  { id: 'sprite-diorama', dimension: ['2d' as const, '3d' as const], medium: ['pixel'] },
];

afterEach(() => localStorage.clear());

describe('setup round trips', () => {
  it('round-trips architecture separately from perspective and suggests mouse input for an angled 3D camera', () => {
    const architecture = { world: 'rooms', combat: 'active', progression: 'loot' } as const;
    const draft = setupToDraft({ genre: 'action RPG', perspective: 'isometric-3d', architecture });
    expect(draft.architecture).toEqual(architecture);
    expect(draft.genre).toBe('action-rpg');
    const suggested = withSuggestedSetup(draft);
    expect(suggested.controls).toEqual(['keyboard', 'mouse']);
    expect(recommendedStarter(suggested, templates, undefined)).toBe('threejs-vite');
    expect(draftToSetup(suggested)).toMatchObject({ architecture, perspective: 'isometric-3d' });
    expect(draftToSetup({ ...suggested, architecture: {} })).not.toHaveProperty('architecture');
    expect(draftToSetup(setupToDraft({ genre: 'roguelike' }))).not.toHaveProperty('architecture');
  });

  it('restores CLI preset ids as kit genres and keeps custom descriptions intact', () => {
    const kit: GameTemplateSummary = {
      ...template('test-multi-genre', 'Custom kit · 2D', 'phaser'),
      genres: ['action-rpg', 'hack-slash', 'roguelike'], perspectives: ['isometric-2d'],
      architecture: { world: 'rooms', combat: 'active', progression: 'loot' },
    };
    const available = [...templates, kit];
    for (const genre of ['action-rpg', 'hack-slash', 'roguelike'] as const) {
      const draft = setupToDraft({ genre, perspective: 'isometric-2d', architecture: { combat: 'active' } });
      expect(draft.genre).toBe(genre);
      expect(recommendedStarter(draft, available, undefined)).toBe(kit.id);
      expect(recommendedStarter({ ...draft, perspective: 'top-down-2d' }, available, undefined)).toBe('phaser3-vite');
      expect(draftToSetup(draft).genre).toBe(GENRE_VALUES[genre]);
    }
    const custom = 'a city-building action RPG';
    expect(setupToDraft({ genre: custom })).toMatchObject({ genre: 'custom', genreCustom: custom });
  });
});

describe('folder name', () => {
  it('keeps a title in other scripts', () => {
    expect(folderNameFromTitle('Hollow Fox')).toBe('Hollow Fox');
    expect(folderNameFromTitle('沉城之狐')).toBe('沉城之狐');
  });

  it('turns an awkward title into a usable folder rather than an error', () => {
    expect(folderNameFromTitle('Fox: The Return?')).toBe('Fox The Return');
    expect(folderNameFromTitle('Fox...')).toBe('Fox');
    expect(folderNameFromTitle('CON')).toBe('my-game');
    expect(folderNameFromTitle('   ')).toBe('my-game');
  });
});

describe('starters', () => {
  it('offers only what fits the perspective, and never the finished sample unprompted', () => {
    const ids = (perspective: WizardDraft['perspective'], templateId = '') => startersFor({ perspective, templateId }, templates).map(item => item.id);
    expect(ids('side-2d')).toEqual(['godot4-2d', 'phaser3-vite']);
    expect(ids('first-person-3d')).toEqual(['godot4-3d', 'threejs-vite']);
    expect(ids('hd-2d')).toEqual(['godot4-2d', 'godot4-3d', 'phaser3-vite', 'threejs-vite']);
    expect(ids('side-2d', SAMPLE_TEMPLATE_ID)).toContain(SAMPLE_TEMPLATE_ID);
  });

  it('recommends 2D on the web while the view is open, and follows a look that is only 3D', () => {
    const ready = [engine('godot', true), engine('phaser', true), engine('threejs', true)];
    const open = { ...base(), perspective: '' as const };
    expect(recommendedStarter(open, templates, ready)).toBe('phaser3-vite');
    expect(recommendedStarter(open, templates, ready, '3d')).toBe('threejs-vite');
    expect(recommendedStarter(open, templates, ready, '2d')).toBe('phaser3-vite');
    // The view is the more definite answer.
    expect(recommendedStarter(base(), templates, ready, '3d')).toBe('phaser3-vite');
    expect(recommendedStarter({ ...open, perspective: 'hd-2d' }, templates, ready, '3d')).toBe('threejs-vite');
  });

  // 2026-12-25: ideas that said 3D still started on the 2D engine.
  it('starts in 3D on an engine that runs here when only the words ask for it, also beside a 2D genre kit', () => {
    const open = { ...base(), perspective: '' as const };
    const start = (genre: WizardDraft['genre'], machine: ReturnType<typeof engine>[] | undefined, pool: readonly GameTemplateSummary[] = templates) =>
      recommendedStarter({ ...open, genre }, startersIn3d(startersFor({ ...open, genre }, pool), machine), machine, '3d');
    const kit: GameTemplateSummary = { ...template('godot4-story', 'Godot 4 story kit · 2D', 'godot'), genres: ['visual-novel'] };
    const ready = [engine('godot', true), engine('phaser', true), engine('threejs', true)];
    expect(start('', ready)).toBe('threejs-vite');
    expect(start('visual-novel', ready, [...templates, kit])).toBe('threejs-vite');
    expect(start('', [engine('godot', true), engine('phaser', true), engine('threejs', false)])).toBe('godot4-3d');
    expect(start('', undefined)).toBe('threejs-vite');
    // No 3D engine here: the usual choice stays.
    expect(start('', [engine('godot', false), engine('phaser', true), engine('threejs', false)])).toBe('phaser3-vite');
  });

  it('shows every plain engine whatever the view, and opens the view again when one that cannot do it is picked', () => {
    const draft: WizardDraft = { ...emptyDraft(), perspective: 'side-2d', architecture: { combat: 'active' } };
    expect(engineChoices(draft, templates).map(item => item.id)).toEqual(['godot4-2d', 'godot4-3d', 'phaser3-vite', 'threejs-vite']);
    const three = templates.find(item => item.id === 'threejs-vite')!;
    const picked = withStarter(draft, three);
    expect(picked.conflicts.map(conflict => conflict.field)).toEqual(['perspective']);
    expect(picked.draft).toMatchObject({ templateId: 'threejs-vite', perspective: '', architecture: { combat: 'active' } });
    const fitting = withStarter(draft, templates.find(item => item.id === 'godot4-2d')!);
    expect(fitting.conflicts).toEqual([]);
    expect(fitting.draft.perspective).toBe('side-2d');
  });

  it('keeps the engine the user picked when only its 2D or 3D half has to change', () => {
    const ready = [engine('godot', true), engine('phaser', true), engine('threejs', true)];
    const start = (draft: WizardDraft) => startingStarter(draft, templates, recommendedStarter(draft, templates, ready), ready)?.id;
    expect(start({ ...emptyDraft('godot4-2d'), perspective: 'side-2d' })).toBe('godot4-2d');
    expect(start({ ...emptyDraft('godot4-2d'), perspective: 'first-person-3d' })).toBe('godot4-3d');
    expect(start({ ...emptyDraft('phaser3-vite'), perspective: 'first-person-3d' })).toBe('threejs-vite');
    expect(start(emptyDraft())).toBe('phaser3-vite');
  });

  it('reads 2D, 3D and pixel art from the picked looks only when they agree', () => {
    expect(lookDimension({ styleIds: [] }, looks)).toBeNull();
    expect(lookDimension({ styleIds: ['low-poly-3d'] }, looks)).toBe('3d');
    expect(lookDimension({ styleIds: ['low-poly-3d', 'cel-anime'] }, looks)).toBeNull();
    expect(lookDimension({ styleIds: ['sprite-diorama'] }, looks)).toBeNull();
    expect(lookPixelSize({ styleIds: ['pixel-8-bit'] }, looks)).toBe(8);
    expect(lookPixelSize({ styleIds: ['pixel-16-bit', 'cel-anime'] }, looks)).toBe(0);
    expect(lookPixelSize({ styleIds: [] }, looks)).toBe(0);
  });

  it('builds a kickoff message that preserves the idea and names installed packs and motion characters', () => {
    const t = (key: keyof typeof en, vars?: Record<string, string>) =>
      en[key].replace(/\{(\w+)\}/g, (_, k: string) => vars?.[k] ?? `{${k}}`);
    const msg = buildKickoffMessage(t, { ...emptyDraft(), pitch: 'A cozy night-city visual novel' }, {
      pack: { title: 'City Night UI', folder: 'assets/packs/city-night' },
      motionNames: ['Sora', 'Rainy Balcony CG'],
    });
    expect(msg).toContain('A cozy night-city visual novel');
    expect(msg).toContain('City Night UI');
    expect(msg).toContain('assets/packs/city-night/PACK.md');
    expect(msg).toContain('Sora, Rainy Balcony CG');
  });

  it('keeps an idea of any length whole in the first message and stores a short pitch', () => {
    const t = (key: keyof typeof en) => en[key];
    const idea = 'You carry a lantern through ten rooms of a dark temple and wake two old guardians. '.repeat(100).trim();
    expect(idea.length).toBeGreaterThan(8000);
    const draft = { ...emptyDraft(), pitch: idea };
    expect(buildKickoffMessage(t, draft)).toBe(idea);
    const setup = draftToSetup(draft);
    expect(parseGameProjectSetup(setup).ok).toBe(true);
    expect(setup.pitch).toMatch(/guardians\. …$/);
  });

  const base = () => ({ perspective: 'side-2d' as const, templateId: '', stores: [] as WizardDraft['stores'], scope: 'quick' as const, steamLater: false });

  it('ranks runnable dedicated kits first, then compatible modular kits, and keeps the ordinary fallback', () => {
    const ready = [engine('godot', true), engine('phaser', true), engine('threejs', true)];
    const open = { ...base(), perspective: '' as const };
    expect(recommendedStarter({ ...open, genre: 'racing' }, templates, ready)).toBe('threejs-vite');
    expect(recommendedStarter({ ...open, genre: 'horror' }, templates, ready)).toBe('threejs-vite');
    expect(recommendedStarter({ ...open, genre: 'racing' }, templates, [engine('threejs', false)])).toBe('phaser3-vite');
    const native = { ...open, scope: 'long' as const, steamLater: true, genre: 'tower-defense' as const };
    expect(recommendedStarter(native, templates, ready)).toBe('phaser3-vite');
    expect(recommendedStarter({ ...native, architecture: { combat: 'none' } }, templates, ready)).toBe('godot4-2d');
    const dedicated = { ...template('tower-kit', 'Tower · 2D', 'godot'), genres: ['tower-defense'] };
    expect(recommendedStarter({ ...open, genre: 'tower-defense' }, [...templates, dedicated], ready)).toBe('tower-kit');
  });

  it('recommends a web engine first, and native exports for a long project meant for Steam', () => {
    const ready = [engine('godot', true), engine('phaser', true)];
    expect(recommendedStarter(base(), templates, ready)).toBe('phaser3-vite');
    expect(recommendedStarter({ ...base(), scope: 'crafted' }, templates, ready)).toBe('phaser3-vite');
    expect(recommendedStarter({ ...base(), scope: 'long', steamLater: true }, templates, ready)).toBe('godot4-2d');
    // An older setup that sells on Steam still favours native exports.
    expect(recommendedStarter({ ...base(), stores: ['steam'] }, templates, ready)).toBe('godot4-2d');
  });

  it('offers a genre kit only for its genre, and recommends it when its engine runs here', () => {
    const kit: GameTemplateSummary = { ...template('godot4-story', 'Godot 4 story kit · 2D', 'godot'), genres: ['visual-novel'] };
    const withKit = [...templates, kit];
    const ready = [engine('godot', true), engine('phaser', true)];
    const ids = (genre: WizardDraft['genre']) =>
      startersFor({ perspective: 'side-2d', templateId: '', genre }, withKit).map(item => item.id);
    expect(ids('platformer')).toEqual(['godot4-2d', 'phaser3-vite']);
    expect(ids('')).toEqual(['godot4-2d', 'phaser3-vite']);
    expect(ids('visual-novel')).toEqual(['godot4-2d', 'phaser3-vite', 'godot4-story']);
    // A kit chosen for one genre is not kept after the genre changes.
    expect(startersFor({ perspective: 'side-2d', templateId: 'godot4-story', genre: 'platformer' }, withKit).map(item => item.id)).not.toContain('godot4-story');
    expect(recommendedStarter({ ...base(), genre: 'visual-novel' }, withKit, ready)).toBe('godot4-story');
    expect(recommendedStarter({ ...base(), genre: 'platformer' }, withKit, ready)).toBe('phaser3-vite');
    // Without Godot here, the web starter that runs wins over the kit.
    expect(recommendedStarter({ ...base(), genre: 'visual-novel' }, withKit, [engine('godot', false), engine('phaser', true)])).toBe('phaser3-vite');
    // With a kit per engine, the same web-first rule picks between them.
    const webKit: GameTemplateSummary = { ...template('phaser3-story', 'Phaser 3 story kit · 2D', 'phaser'), genres: ['visual-novel'] };
    expect(recommendedStarter({ ...base(), genre: 'visual-novel' }, [...withKit, webKit], ready)).toBe('phaser3-story');
    expect(recommendedStarter({ ...base(), genre: 'visual-novel', scope: 'long', steamLater: true }, [...withKit, webKit], ready)).toBe('godot4-story');
    expect(recommendedStarter({ ...base(), genre: 'visual-novel' }, [...withKit, webKit], [engine('godot', true), engine('phaser', false)])).toBe('godot4-story');
  });

  it('does not recommend an engine this computer cannot run when another one fits', () => {
    const steam = { ...base(), scope: 'long' as const, steamLater: true };
    expect(recommendedStarter(steam, templates, [engine('godot', false), engine('phaser', true)])).toBe('phaser3-vite');
    expect(recommendedStarter(base(), templates, [engine('godot', true), engine('phaser', false)])).toBe('godot4-2d');
  });

  it('still names an engine when none runs, or the check failed', () => {
    const base = { perspective: 'side-2d' as const, templateId: '', stores: ['steam' as const], scope: '' as const, steamLater: false };
    expect(recommendedStarter(base, templates, [engine('godot', false), engine('phaser', true)])).toBe('phaser3-vite');
    // Nothing runnable: still name the right engine, and the card says it needs installing.
    expect(recommendedStarter(base, templates, [engine('godot', false), engine('phaser', false)])).toBe('godot4-2d');
    // The machine check failed: assume nothing about it.
    expect(recommendedStarter(base, templates, undefined)).toBe('godot4-2d');
  });
});

describe('an engine this computer does not have', () => {
  const godotMissing = { ...engine('godot', false), name: 'Godot', missingTools: ['godot'] };
  const machine = [godotMissing, engine('phaser', true), engine('threejs', true)];

  it('is found only for a chosen starter the computer reported missing', () => {
    expect(starterEngineMissing('godot4-2d', templates, machine)).toBe(godotMissing);
    expect(starterEngineMissing('phaser3-vite', templates, machine)).toBeNull();
    expect(starterEngineMissing('', templates, machine)).toBeNull();
    // An older daemon or a failed check blocks nothing.
    expect(starterEngineMissing('godot4-2d', templates, undefined)).toBeNull();
    // The finished sample stays one click.
    expect(starterEngineMissing(SAMPLE_TEMPLATE_ID, templates, [engine('phaser', false)])).toBeNull();
  });

  it('offers a starter that runs here, for the same perspective', () => {
    const draft = { stores: [] as WizardDraft['stores'], scope: 'long' as const, steamLater: true, perspective: 'side-2d' as const, templateId: 'godot4-2d' };
    expect(runnableAlternative(draft, templates, machine)?.id).toBe('phaser3-vite');
    expect(runnableAlternative({ ...draft, perspective: 'first-person-3d', templateId: 'godot4-3d' }, templates, machine)?.id).toBe('threejs-vite');
    expect(runnableAlternative(draft, templates, [godotMissing, engine('phaser', false)])).toBeNull();
  });

  it('points at the official download, and at Settings where the path can be set', () => {
    expect(engineInstallHelp(godotMissing)).toEqual({ tool: 'godot', downloadUrl: 'https://godotengine.org/download/windows/', configurable: true });
    expect(engineInstallHelp({ missingTools: ['npm'] })).toEqual({ tool: 'npm', downloadUrl: 'https://nodejs.org/en/download', configurable: false });
    expect(engineInstallHelp({ missingTools: [] })).toEqual({ tool: '', downloadUrl: null, configurable: false });
  });
});

describe('technical suggestions', () => {
  it('offers integer-scaled sizes for pixel art and display sizes otherwise', () => {
    expect(resolutionChoices({ ...emptyDraft(), perspective: 'side-2d', pixelSize: 16 })).toEqual(['320x180', '384x216', '480x270', '640x360']);
    expect(resolutionChoices({ ...emptyDraft(), perspective: 'third-person-3d' })).toEqual(['1280x720', '1920x1080', '2560x1440']);
    expect(resolutionChoices({ ...emptyDraft(), stores: ['steam'], os: ['steam-deck'] })).toContain('1280x800');
    expect(resolutionChoices({ ...emptyDraft(), stores: ['mobile'] })[0]).toBe('720x1280');
    // A size chosen earlier stays visible when later answers would hide it.
    expect(resolutionChoices({ ...emptyDraft(), pixelSize: 16, resolution: '1920x1080' })).toContain('1920x1080');
    expect(integerScaleTo1080p('480x270')).toBe(4);
    expect(integerScaleTo1080p('1280x720')).toBeNull();
  });

  it('suggests from earlier answers without overriding the user', () => {
    expect(withSuggestedSetup({ ...emptyDraft(), stores: ['mobile'] })).toMatchObject({ resolution: '720x1280', controls: ['touch'], scaling: 'fit' });
    expect(withSuggestedSetup({ ...emptyDraft(), perspective: 'side-2d', pixelSize: 16 }))
      .toMatchObject({ resolution: '480x270', controls: ['keyboard'], scaling: 'pixel-perfect' });
    // A long project meant for Steam is played with a gamepad too.
    expect(withSuggestedSetup({ ...emptyDraft(), perspective: 'side-2d', scope: 'long', steamLater: true }).controls).toEqual(['keyboard', 'gamepad']);
    expect(withSuggestedSetup({ ...emptyDraft(), perspective: 'side-2d', scope: 'crafted', steamLater: true }).controls).toEqual(['keyboard']);
    expect(withSuggestedSetup({ ...emptyDraft(), perspective: 'ui-2d' }).controls).toEqual(['keyboard', 'mouse']);
    expect(withSuggestedSetup({ ...emptyDraft(), perspective: 'ui-2d', os: ['steam-deck'] }).controls).toContain('gamepad');
    expect(withSuggestedSetup({ ...filled(), resolution: '1920x1080', scaling: 'stretch', controls: ['gamepad'] }))
      .toMatchObject({ resolution: '1920x1080', scaling: 'stretch', controls: ['gamepad'] });
    expect(withSuggestedSetup(filled(), 'phaser3-vite').templateId).toBe('phaser3-vite');
    // A pixel look sizes the screen for pixels without becoming the user's own pixel size.
    const pixel = withSuggestedSetup({ ...emptyDraft(), styleIds: ['pixel-8-bit'] }, undefined, looks);
    expect(pixel).toMatchObject({ resolution: '320x180', scaling: 'pixel-perfect', pixelSize: 0 });
    expect(resolutionChoices(pixel, looks)[0]).toBe('320x180');
    expect(withSuggestedSetup({ ...emptyDraft(), styleIds: ['pixel-8-bit', 'cel-anime'] }, undefined, looks).resolution).toBe('1920x1080');
  });
});

describe('wizard answers', () => {
  it('starts the planning turn unless the user turns it off', () => {
    expect(emptyDraft().kickoff).toBe(true);
    expect(templateDraftDefaults(SAMPLE_TEMPLATE_ID).kickoff).toBe(false);
  });

  it('produces the setup the daemon stores, valid and complete, with no release answers', () => {
    const setup = draftToSetup({ ...filled(), studio: ' Tiny Lantern ', pitch: ' Fox ', comparables: 'Hollow Knight， Ori', sample: true,
      artSource: 'mixed', languages: ['zh-Hans', 'en'] }, ['art/references/01-a.png']);
    expect(setup).toEqual({
      title: 'Hollow Fox', studio: 'Tiny Lantern', genre: 'metroidvania', perspective: 'side-2d', pitch: 'Fox',
      comparables: ['Hollow Knight', 'Ori'], players: ['single'], scope: 'crafted',
      release: { languages: ['zh-Hans', 'en'] },
      art: { source: 'mixed', styleId: 'pixel-16-bit', palette: ['#182238'], pixelSize: 16, references: ['art/references/01-a.png'], sample: true },
      display: { width: 480, height: 270, scaling: 'pixel-perfect' }, controls: ['keyboard', 'gamepad'],
    });
    expect(parseGameProjectSetup(setup).ok).toBe(true);
    // No store and no platform, and still not unfinished.
    expect(gameSetupMissingSteps(setup)).toEqual([]);
    // A written direction needs no look, and several looks are looks to compare.
    expect(draftToSetup({ ...filled(), styleIds: [], direction: 'paper' }).art).toEqual({ direction: 'paper', palette: ['#182238'], pixelSize: 16 });
    const compared = draftToSetup({ ...filled(), styleIds: ['cel-anime', 'low-poly-3d'], palette: [], pixelSize: 0 });
    expect(compared.art).toEqual({ styleOptions: ['cel-anime', 'low-poly-3d'] });
    expect(setupToDraft(compared).styleIds).toEqual(['cel-anime', 'low-poly-3d']);
  });

  /* 2026-11-19: a first-timer is not shown the languages, yet a Chinese UI stored ["zh-Hans","en"]. */
  it("makes a first-timer's game in the UI language alone, and offers English beside it to everyone else", () => {
    expect(suggestedLanguages('zh-CN', true)).toEqual(['zh-Hans']);
    expect(suggestedLanguages('en', true)).toEqual(['en']);
    expect(suggestedLanguages('zh-CN', false)).toEqual(['zh-Hans', 'en']);
    expect(suggestedLanguages('en', false)).toEqual(['en']);
    // Untouched languages follow the suggestion; the user's own choice is kept.
    expect(withSuggestedLanguages(emptyDraft(), ['zh-Hans']).languages).toEqual(['zh-Hans']);
    const chosen = markEdited(emptyDraft(), { languages: ['en', 'ja'] });
    expect(withSuggestedLanguages(chosen, ['zh-Hans'])).toBe(chosen);
  });

  /* 2026-11-10 beginner audit: hidden defaults reached the agent as the user's choices. */
  it('marks languages, screen size and controls the user never changed as suggested', () => {
    const untouched = withSuggestedSetup({ ...filled(), resolution: '', controls: [], edited: [], scope: 'long', steamLater: true });
    expect(draftToSetup(untouched).suggested).toEqual(['languages', 'display', 'controls']);
    let draft = markEdited(untouched, { controls: ['keyboard'] });
    draft = markEdited(draft, { customWidth: '800' });
    expect(draftToSetup(draft).suggested).toEqual(['languages']);
    // Edits elsewhere mark nothing.
    expect(markEdited(untouched, { title: 'x' }).edited).toEqual([]);
    // An existing setup opened for editing keeps what was suggested and what was chosen.
    const stored = draftToSetup(untouched);
    expect(draftToSetup(setupToDraft(stored))).toEqual(stored);
  });

  it('keeps the Steam answer only for a long project', () => {
    expect(draftToSetup({ ...filled(), scope: 'long', steamLater: true }).release).toEqual({ languages: ['en'], steamLater: true });
    expect(draftToSetup({ ...filled(), scope: 'quick', steamLater: true }).release).toEqual({ languages: ['en'] });
  });

  it("carries an older setup's release answers through an edit untouched", () => {
    const older = { genre: 'platformer', players: ['single' as const], platforms: ['desktop' as const],
      release: { stores: ['steam' as const], os: ['windows' as const, 'steam-deck' as const], steamAppId: '480', steamFeatures: ['achievements' as const],
        milestone: 'demo' as const, playtime: '5-15h' as const, price: '10-20' as const, languages: ['en' as const] },
      art: { styleId: 'pixel-16-bit' }, display: { width: 640, height: 360, scaling: 'fit' as const }, controls: ['keyboard' as const] };
    expect(draftToSetup(setupToDraft(older))).toEqual(older);
    // Platforms stored without stores survive too.
    const platformsOnly = { genre: 'puzzle', platforms: ['desktop' as const], art: { direction: 'paper' }, display: { width: 640, height: 360, scaling: 'fit' as const }, controls: ['mouse' as const] };
    expect(draftToSetup(setupToDraft(platformsOnly))).toEqual({ ...platformsOnly, players: ['single'], release: { languages: ['en'] } });
  });

  it('caps similar games at the setup limit', () => {
    expect(parseComparables('a, b、c；d')).toEqual(['a', 'b', 'c']);
    expect(parseComparables('  ')).toEqual([]);
  });

  it('round-trips a stored setup back into the popup', () => {
    const setup = draftToSetup({ ...filled(), genre: 'custom', genreCustom: 'rhythm fighter', resolution: 'custom', customWidth: '800', customHeight: '600',
      comparables: 'Hollow Knight, Ori', artSource: 'own', scope: 'long', steamLater: true });
    const draft = setupToDraft(setup);
    expect(draft).toMatchObject({ genre: 'custom', genreCustom: 'rhythm fighter', resolution: 'custom', customWidth: '800', customHeight: '600', scope: 'long', steamLater: true, artSource: 'own' });
    expect(draftToSetup(draft)).toEqual(setup);
    expect(setupToDraft(draftToSetup(filled())).genre).toBe('metroidvania');
  });

  it('reads a setup from before the size question without inventing anything', () => {
    expect(setupToDraft({ genre: 'puzzle', platforms: ['web', 'mobile'] })).toMatchObject({ genre: 'puzzle', scope: '', stores: [], platforms: ['web', 'mobile'], milestone: '' });
    // A project with no setup at all gets the same starting point as a new game.
    expect(setupToDraft(null)).toEqual(emptyDraft());
    expect(setupToDraft({ scope: 'long', release: { steamLater: true } })).toMatchObject({ scope: 'long', steamLater: true });
  });

  it('preselects the size chosen for the last game', () => {
    expect(rememberedScope()).toBe('');
    rememberScope('long');
    expect(rememberedScope()).toBe('long');
    rememberScope('');
    expect(rememberedScope()).toBe('long');
  });

  it('names reference files safely under art/references', () => {
    expect(referencePath(new File([''], 'My Cave (final).PNG'), 0)).toBe('art/references/01-my-cave-final.png');
    expect(referencePath(new File([''], '参考'), 4)).toBe('art/references/05-reference.png');
  });

  it('writes the first message in the UI language, in plain words', () => {
    const translate = (dict: typeof en) => (key: keyof typeof en, vars?: Record<string, string>) =>
      dict[key].replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? '');
    const english = kickoffPrompt(translate(en), { ...filled(), controls: ['keyboard', 'gamepad'], sample: true });
    expect(english).toContain('Hollow Fox');
    expect(english).toContain(`${en['game.wizard.genre.metroidvania']} game`);
    expect(english).not.toContain('{');
    // The message reads as the user's own words: no screen sizes, scaling or control jargon,
    // and no sample request (planning always shows style samples).
    for (const jargon of ['480×270', 'resolution', 'scaling', 'Keyboard', 'Game setup', 'style sample']) expect(english).not.toContain(jargon);
    // The first turn plans; building waits for the user's approval.
    expect(english).toMatch(/plan Hollow Fox/i);
    expect(english).not.toMatch(/then build/i);
    const chinese = kickoffPrompt(translate(zhCN), filled());
    expect(chinese).toContain('规划');
    expect(chinese).toContain('银河恶魔城');
    expect(chinese).toContain('我刚才填的设置');
    for (const jargon of ['Game setup', '分辨率', '缩放', '风格样图']) expect(chinese).not.toContain(jargon);
    // A quick game asks to keep it short and shareable as a link.
    const quick = kickoffPrompt(translate(en), { ...filled(), scope: 'quick' });
    expect(quick).toMatch(/share as a link/);
    expect(quick).toMatch(/short/);
    // "One step at a time" was taken at its word: six question cards before a cozy fishing game (r1 bench).
    expect(english).toMatch(/Ask me only what you still need to know, then show me the plan/);
    expect(english + chinese).not.toMatch(/step at a time|一步一步/);
    expect(kickoffPrompt(translate(zhCN), { ...filled(), scope: 'quick' })).toContain('小游戏');
  });

  // The message is shown as the user's own words; "a {genre}" made it read
  // "a Action RPG game" and "a Interactive story game".
  it('writes no "a" before a genre that starts with a vowel', () => {
    const translate = (dict: typeof en) => (key: keyof typeof en, vars?: Record<string, string>) =>
      dict[key].replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? '');
    for (const genre of ['action-rpg', 'idle', 'visual-novel', 'auto-battler'] as const) {
      for (const scope of ['quick', 'crafted'] as const) {
        const message = kickoffPrompt(translate(en), { ...filled(), genre, scope });
        expect(message).not.toMatch(/\ba [AEIOUaeiou]/);
        expect(message).not.toMatch(/[a-z]\.[A-Z]/);
      }
    }
  });

  it('stores no palette unless the user added colours, and still loads an older setup that has one', () => {
    const noColours = draftToSetup({ ...filled(), palette: [] });
    expect(noColours.art).toEqual({ styleId: 'pixel-16-bit', pixelSize: 16 });
    expect(noColours.art).not.toHaveProperty('palette');
    const older = { genre: 'platformer', art: { styleId: 'pixel-16-bit', palette: ['#182238', '#F0D8A8'], sample: true } };
    expect(setupToDraft(older)).toMatchObject({ palette: ['#182238', '#F0D8A8'], sample: true });
    expect(draftToSetup(setupToDraft(older)).art).toEqual(older.art);
  });

  it('lists every genre once, and explains each in both languages', () => {
    const grouped = GENRE_GROUPS.flatMap(group => group.genres as readonly string[]);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(Object.keys(GENRE_VALUES).sort()).toEqual([...grouped].sort());
    for (const genre of Object.keys(GENRE_VALUES)) {
      expect(en[`game.wizard.genreHint.${genre}` as keyof typeof en]).toBeTruthy();
      expect(zhCN[`game.wizard.genreHint.${genre}` as keyof typeof zhCN]).toBeTruthy();
    }
  });

  it('stores the idle preset in English and reads it back as the same card', () => {
    const setup = draftToSetup({ ...filled(), genre: 'idle' });
    expect(setup.genre).toBe('idle / incremental clicker');
    expect(setupToDraft(setup)).toMatchObject({ genre: 'idle', genreCustom: '' });
  });

  it('keeps the stored English genre words when the labels are renamed', () => {
    // Renamed labels (卡牌, 解谜消除, 种田经营, ...) must not change what an older project stored.
    expect(GENRE_VALUES).toMatchObject({ roguelike: 'roguelike', deckbuilder: 'deckbuilder', puzzle: 'puzzle',
      'life-sim': 'farming and life sim', 'visual-novel': 'visual novel', survivors: 'survivors-like (bullet heaven)', metroidvania: 'metroidvania' });
    for (const genre of ['roguelike', 'deckbuilder', 'puzzle', 'life-sim', 'visual-novel', 'survivors'] as const) {
      expect(setupToDraft({ genre: GENRE_VALUES[genre] }).genre).toBe(genre);
    }
  });
});
