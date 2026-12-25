// Pure state behind the new-game popup and the in-project setup popup: the
// draft shape, the starter and technical defaults suggested from what the user
// did answer, and the GameProjectSetup the daemon stores. No answer is required.
import {
  GAME_GENRE_VALUES,
  GAME_SETUP_LIMITS,
  GAME_SETUP_SUGGESTED_FIELDS,
  gameFolderNameProblem,
  gameGenreId,
  gamePlatformsForStores,
  gameSetupStyleIds,
  gameStarterKit,
  gameTemplateConflicts,
  gameTemplateMatchesGenre,
  gameTemplateMatchesSetup,
  shortenGamePitch,
  type ArtStyle,
  type GameArchitecture,
  type GameArtSource,
  type GameControlScheme,
  type GameEngineOption,
  type GameHelperId,
  type GameLanguage,
  type GameMilestone,
  type GameOsTarget,
  type GamePerspective,
  type GamePlayerMode,
  type GamePlaytime,
  type GamePriceTier,
  type GameProjectSetup,
  type GameScalingMode,
  type GameScope,
  type GameSetupSuggestedField,
  type GameSteamFeature,
  type GameStore,
  type GameTargetPlatform,
  type GameTemplateConflict,
  type GameTemplateSummary,
} from '@openpixo/contracts';
import type { Dict } from '../../i18n/types';
import { splitTemplateName } from '../new-game-target';

export const SAMPLE_TEMPLATE_ID = 'phaser3-sample-platformer';

/** Grouped the way players browse a store. */
export const GENRE_GROUPS = [
  { id: 'action', genres: ['platformer', 'metroidvania', 'shooter', 'survivors', 'hack-slash', 'fighting'] },
  { id: 'rpg', genres: ['action-rpg', 'turn-based-rpg', 'roguelike', 'deckbuilder'] },
  { id: 'strategy', genres: ['tower-defense', 'tactics', 'rts', 'auto-battler'] },
  { id: 'sim', genres: ['life-sim', 'management', 'city-builder', 'survival-craft', 'automation', 'idle'] },
  { id: 'story', genres: ['visual-novel', 'point-and-click', 'puzzle', 'horror'] },
  { id: 'other', genres: ['racing', 'rhythm', 'sports'] },
] as const;
export type GenrePreset = (typeof GENRE_GROUPS)[number]['genres'][number];

/** English genre words stored in the setup, so the agent reads the same value in every UI locale. */
export const GENRE_VALUES: Record<GenrePreset, string> = GAME_GENRE_VALUES;

export const RESOLUTION_PRESETS = [
  { id: '320x180', width: 320, height: 180 },
  { id: '384x216', width: 384, height: 216 },
  { id: '480x270', width: 480, height: 270 },
  { id: '640x360', width: 640, height: 360 },
  { id: '1280x720', width: 1280, height: 720 },
  { id: '1280x800', width: 1280, height: 800 },
  { id: '1920x1080', width: 1920, height: 1080 },
  { id: '2560x1440', width: 2560, height: 1440 },
  { id: '720x1280', width: 720, height: 1280 },
  { id: '1080x1920', width: 1080, height: 1920 },
] as const;

export interface WizardDraft {
  /** Chosen on the engine screen, suggested from the earlier answers when it opens. */
  templateId: string;
  title: string;
  studio: string;
  /** How big the game is meant to be; empty until chosen. */
  scope: GameScope | '';
  /** Long projects only: keep room for Steam later. */
  steamLater: boolean;
  /** Preset id, or 'custom' with `genreCustom`. Empty until chosen. */
  genre: GenrePreset | 'custom' | '';
  genreCustom: string;
  perspective: GamePerspective | '';
  /** The player's choices only. A starter's defaults are shown separately. */
  architecture?: GameArchitecture;
  /** Extra helpers only. Dependencies are resolved from the current starter and choices. */
  modules?: GameHelperId[];
  pitch: string;
  /** Similar games as typed, split when the setup is stored. */
  comparables: string;
  players: GamePlayerMode[];
  languages: GameLanguage[];
  // Release answers from setups made before the dialog stopped asking them. They
  // are never shown, only carried through so editing an older project keeps them.
  stores: GameStore[];
  os: GameOsTarget[];
  steamAppId: string;
  steamFeatures: GameSteamFeature[];
  milestone: GameMilestone | '';
  playtime: GamePlaytime | '';
  price: GamePriceTier | '';
  /** Target platforms an older setup stored without stores. */
  platforms: GameTargetPlatform[];
  artSource: GameArtSource | '';
  /** Installed looks picked: none leaves it to chat, one is a starting point, several are compared. */
  styleIds: string[];
  direction: string;
  /** Colours an older setup or the CLI stored; carried through, never filled in by a look. */
  palette: string[];
  /** The pixel grid an older setup or the CLI stored; a pixel look only shapes the suggested screen size (`lookPixelSize`). */
  pixelSize: number;
  /**
   * The retired "generate a style sample first" toggle. Planning now always
   * shows style samples, so it is no longer asked; older setups keep the value.
   */
  sample: boolean;
  /** A preset id or 'custom'. */
  resolution: string;
  customWidth: string;
  customHeight: string;
  scaling: GameScalingMode;
  controls: GameControlScheme[];
  notes: string;
  /** The folder name when the user changed it; empty follows the title. */
  name: string;
  /** Start the first agent turn as soon as the project opens. */
  kickoff: boolean;
  /**
   * Which of languages, screen size and controls the user changed themselves. The
   * others were filled in for them and are stored as `suggested`, so the agent does
   * not treat them as the user's choice.
   */
  edited: GameSetupSuggestedField[];
}

/** In-memory reference images; the browser cannot persist File objects across reloads. */
export interface WizardReference { id: string; file: File; url: string }

export function emptyDraft(templateId = ''): WizardDraft {
  return {
    templateId, title: '', studio: '', scope: '', steamLater: false,
    genre: '', genreCustom: '', perspective: '', pitch: '', comparables: '',
    players: ['single'], languages: ['en'],
    stores: [], os: [], steamAppId: '', steamFeatures: [], milestone: '', playtime: '', price: '', platforms: [],
    artSource: '', styleIds: [], direction: '', palette: [], pixelSize: 0, sample: false,
    resolution: '', customWidth: '', customHeight: '', scaling: 'fit', controls: [], notes: '',
    name: '', kickoff: true, edited: [],
  };
}

/**
 * The game's languages until the user picks them: the UI's language, plus English
 * for anyone who is shown the choice. A first-timer's game is made in the UI's
 * language alone instead of gaining one they never saw.
 */
export function suggestedLanguages(uiLocale: string, beginner: boolean): GameLanguage[] {
  const own: GameLanguage = uiLocale === 'zh-CN' ? 'zh-Hans' : 'en';
  return beginner || own === 'en' ? [own] : [own, 'en'];
}

/** Languages the user has not changed follow the suggestion; their own choice is kept. */
export function withSuggestedLanguages(draft: WizardDraft, languages: readonly GameLanguage[]): WizardDraft {
  if (draft.edited.includes('languages')) return draft;
  const same = draft.languages.length === languages.length && draft.languages.every((language, index) => language === languages[index]);
  return same ? draft : { ...draft, languages: [...languages] };
}

/** A starter that is already a specific game answers its own setup; the user still confirms it. */
export function templateDraftDefaults(templateId: string): Partial<WizardDraft> {
  // What the sample ships with (its own 16-bit art, an 800x450 FIT canvas, keyboard), so its setup is complete.
  if (templateId === SAMPLE_TEMPLATE_ID) {
    return { title: 'Pixel Platformer', scope: 'quick', genre: 'platformer', perspective: 'side-2d', platforms: ['web'], styleIds: ['pixel-16-bit'],
      languages: ['en', 'zh-Hans'], resolution: 'custom', customWidth: '800', customHeight: '450', scaling: 'fit', controls: ['keyboard'], kickoff: false,
      // The sample's own languages, screen and controls are facts about that game, not defaults.
      edited: ['languages', 'display', 'controls'] };
  }
  return {};
}

export function genreValue(draft: WizardDraft): string {
  if (draft.genre === 'custom') return draft.genreCustom.trim();
  return draft.genre ? GENRE_VALUES[draft.genre] : '';
}

/** Steam and itch.io both mean a desktop build (older setups only). */
export function hasDesktopStore(draft: Pick<WizardDraft, 'stores'>): boolean {
  return draft.stores.includes('steam') || draft.stores.includes('itch');
}

export function perspectiveDimension(perspective: WizardDraft['perspective']): '2d' | '3d' | 'both' | null {
  if (!perspective) return null;
  if (perspective === 'hd-2d') return 'both';
  return perspective.endsWith('-3d') ? '3d' : '2d';
}

export function templateDimension(template: GameTemplateSummary): '2d' | '3d' {
  return splitTemplateName(template.name).dimension === '3D' || template.engine === 'threejs' ? '3d' : '2d';
}

/** Whether a starter is a kit for the chosen genre: one that already has that genre's systems built. */
export function isKitFor(template: GameTemplateSummary, genre: WizardDraft['genre'] | undefined): boolean {
  return Boolean(genre && template.genres?.length && gameTemplateMatchesGenre(template, genre));
}

type StarterChoices = Pick<WizardDraft, 'perspective' | 'templateId' | 'architecture' | 'modules'> & Partial<Pick<WizardDraft, 'genre' | 'genreCustom'>>;
type StarterPreferences = StarterChoices & Pick<WizardDraft, 'stores' | 'steamLater' | 'scope'>;

/** Keep the launcher preview aligned with saved setup, including a typed genre. */
export function starterSetup(draft: StarterChoices): GameProjectSetup {
  return {
    genre: draft.genre === 'custom' ? draft.genreCustom?.trim() : draft.genre || undefined,
    perspective: draft.perspective || undefined,
    architecture: draft.architecture,
    ...(draft.modules?.length ? { modules: draft.modules } : {}),
  };
}

/**
 * The starters that fit the chosen perspective. The sample is a finished game,
 * not a place to start, so it only appears when it is the current choice. A
 * kit (a starter with `genres`) appears only for its genres.
 */
export function startersFor(
  draft: StarterChoices,
  templates: readonly GameTemplateSummary[],
): GameTemplateSummary[] {
  const setup = starterSetup(draft);
  return templates.filter(template => {
    if (template.id === SAMPLE_TEMPLATE_ID) return template.id === draft.templateId;
    if (template.genres?.length && !isKitFor(template, draft.genre)) return false;
    return gameTemplateMatchesSetup(template, setup);
  });
}

/**
 * The engines the user can pick: every starter that fits, and every plain
 * starter besides. One that cannot do the chosen view still shows, because
 * picking it is how the user changes their mind (`withStarter`).
 */
export function engineChoices(draft: StarterChoices, templates: readonly GameTemplateSummary[]): GameTemplateSummary[] {
  const fitting = startersFor(draft, templates);
  return templates.filter(template => fitting.includes(template) || (template.id !== SAMPLE_TEMPLATE_ID && !template.genres?.length));
}

/** The answers a starter cannot do, opened again so the user's latest pick holds. */
export function withStarter(draft: WizardDraft, template: GameTemplateSummary): { draft: WizardDraft; conflicts: GameTemplateConflict[] } {
  const conflicts = gameTemplateConflicts(template, starterSetup(draft));
  const reopened = conflicts.map(conflict => conflict.field);
  const next: WizardDraft = { ...draft, templateId: template.id };
  if (reopened.includes('perspective')) next.perspective = '';
  if (draft.architecture) {
    const kept = Object.entries(draft.architecture).filter(([field]) => !reopened.includes(field as GameTemplateConflict['field']));
    if (kept.length) next.architecture = Object.fromEntries(kept);
    else delete next.architecture;
  }
  return { draft: next, conflicts };
}

/** What the setup rules read of an installed look. */
export type LookFacts = Pick<ArtStyle, 'id' | 'dimension' | 'medium' | 'constraints'>;

const pickedLooks = (draft: Pick<WizardDraft, 'styleIds'>, looks: readonly LookFacts[]) =>
  draft.styleIds.flatMap(id => looks.filter(look => look.id === id));

/** 2D or 3D when every picked look is only that; null when they differ, work in both, or none is picked. */
export function lookDimension(draft: Pick<WizardDraft, 'styleIds'>, looks: readonly LookFacts[]): '2d' | '3d' | null {
  const picked = pickedLooks(draft, looks);
  return (['2d', '3d'] as const).find(dimension => picked.length > 0
    && picked.every(look => look.dimension.length === 1 && look.dimension[0] === dimension)) ?? null;
}

/** The pixel grid the picked looks share, or 0 when one of them is not pixel art. */
export function lookPixelSize(draft: Pick<WizardDraft, 'styleIds'>, looks: readonly LookFacts[]): number {
  const picked = pickedLooks(draft, looks);
  const sizes = picked.map(look => look.constraints?.pixelSize ?? (look.medium.includes('pixel') ? 16 : 0));
  return sizes.length && sizes.every(size => size > 0) ? sizes[0]! : 0;
}

/** Whether this game should start on an engine with native desktop exports. */
function wantsNativeBuild(draft: Pick<WizardDraft, 'stores' | 'steamLater' | 'scope'>): boolean {
  return hasDesktopStore(draft) || (draft.scope === 'long' && draft.steamLater);
}

/**
 * The starter to recommend. A kit for the chosen genre comes first when this
 * machine can run one, because its genre's systems are already built. Among
 * kits, as among plain starters, a web engine (Phaser) comes first: it runs here
 * at once and is the easiest to share as a link, unless a long project means to
 * reach Steam (or an older setup sells on a desktop store), which favours native
 * exports. Either way a starter this machine can run comes before one it cannot.
 * With no view chosen, `look` (`lookDimension`) decides between 2D and 3D, and 2D
 * leads when that is open too.
 */
export function recommendedStarter(
  draft: StarterPreferences,
  templates: readonly GameTemplateSummary[],
  engines: readonly GameEngineOption[] | undefined,
  look: '2d' | '3d' | null = null,
): string {
  const starters = startersFor(draft, templates).filter(template => template.id !== SAMPLE_TEMPLATE_ID);
  const runnable = (template: GameTemplateSummary) => engines?.find(engine => engine.engine === template.engine)?.available !== false;
  const pick = (pool: readonly GameTemplateSummary[]) => {
    const view = perspectiveDimension(draft.perspective);
    const wanted = view === '2d' || view === '3d' ? null : look ?? (view ? null : '2d');
    const ordered = wanted
      ? [...pool.filter(t => templateDimension(t) === wanted), ...pool.filter(t => templateDimension(t) !== wanted)]
      : pool;
    const native = ordered.find(template => template.engine === 'godot' && runnable(template));
    const web = ordered.find(template => template.engine !== 'godot' && runnable(template));
    return wantsNativeBuild(draft) ? native ?? web : web ?? native;
  };
  const setup = starterSetup(draft);
  const dedicated = pick(starters.filter(template => isKitFor(template, draft.genre)));
  const modular = pick(starters.filter(template => gameStarterKit(template.id, setup)));
  return (dedicated ?? modular ?? pick(starters))?.id ?? starters[0]?.id ?? '';
}

/**
 * The starters to recommend from when only the user's words ask for a 3D game
 * (`asksFor3d`): the 3D ones this machine can run, so a 2D genre kit does not
 * win. All of them again when it can run none.
 */
export function startersIn3d(
  templates: readonly GameTemplateSummary[],
  engines: readonly GameEngineOption[] | undefined,
): readonly GameTemplateSummary[] {
  const ready = templates.filter(template => templateDimension(template) === '3d'
    && engines?.find(engine => engine.engine === template.engine)?.available !== false);
  return ready.length ? ready : templates;
}

/**
 * What the game starts on: the user's own pick while it fits, else the closest
 * thing to it (another starter on the same engine), else the recommendation.
 */
export function startingStarter(
  draft: StarterPreferences,
  templates: readonly GameTemplateSummary[],
  recommended: string,
  engines: readonly GameEngineOption[] | undefined,
  look: '2d' | '3d' | null = null,
): GameTemplateSummary | undefined {
  const fitting = startersFor(draft, templates);
  const picked = templates.find(template => template.id === draft.templateId);
  const sameEngine = picked && !fitting.includes(picked)
    ? recommendedStarter(draft, fitting.filter(template => template.engine === picked.engine), engines, look) : '';
  const id = [draft.templateId, sameEngine, recommended].find(candidate => fitting.some(template => template.id === candidate));
  return fitting.find(template => template.id === id);
}

/**
 * The engine a new game cannot be created on yet: the chosen starter's engine
 * as this computer reported it, when it is not available. An unknown machine
 * (an older daemon, a failed check) blocks nothing, and neither does the
 * finished sample, which stays one click.
 */
export function starterEngineMissing(
  templateId: string,
  templates: readonly GameTemplateSummary[],
  engines: readonly GameEngineOption[] | undefined,
): GameEngineOption | null {
  if (!templateId || templateId === SAMPLE_TEMPLATE_ID) return null;
  const template = templates.find(item => item.id === templateId);
  const machine = template ? engines?.find(engine => engine.engine === template.engine) : undefined;
  return machine && machine.available === false ? machine : null;
}

/** Where each missing tool comes from. npm ships with Node.js. */
const TOOL_DOWNLOADS: Readonly<Record<string, string>> = {
  godot: 'https://godotengine.org/download/windows/',
  npm: 'https://nodejs.org/en/download',
};
/** Tools whose location can be set in Settings → Game engines (`GameEnginePaths`). */
const CONFIGURABLE_TOOLS = new Set(['godot', 'unity', 'cocosCreator']);

/** How the user gets a missing engine onto this computer: an official download and, where it exists, the path setting. */
export function engineInstallHelp(option: Pick<GameEngineOption, 'missingTools'>): { tool: string; downloadUrl: string | null; configurable: boolean } {
  const tool = option.missingTools[0] ?? '';
  return { tool, downloadUrl: TOOL_DOWNLOADS[tool] ?? null, configurable: CONFIGURABLE_TOOLS.has(tool) };
}

/** The starter to offer instead of one this computer cannot run: the recommended one when it runs here. */
export function runnableAlternative(
  draft: StarterPreferences,
  templates: readonly GameTemplateSummary[],
  engines: readonly GameEngineOption[] | undefined,
  look: '2d' | '3d' | null = null,
): GameTemplateSummary | null {
  const runs = (template: GameTemplateSummary) => engines?.find(engine => engine.engine === template.engine)?.available === true;
  const candidates = startersFor(draft, templates)
    .filter(template => template.id !== SAMPLE_TEMPLATE_ID && template.id !== draft.templateId && runs(template));
  const recommended = recommendedStarter(draft, templates, engines, look);
  return candidates.find(template => template.id === recommended) ?? candidates[0] ?? null;
}

export function draftResolution(draft: WizardDraft): { width: number; height: number } | null {
  const preset = RESOLUTION_PRESETS.find(item => item.id === draft.resolution);
  if (preset) return { width: preset.width, height: preset.height };
  if (draft.resolution !== 'custom') return null;
  const width = Number(draft.customWidth), height = Number(draft.customHeight);
  const ok = (n: number) => Number.isInteger(n) && n >= GAME_SETUP_LIMITS.minDimension && n <= GAME_SETUP_LIMITS.maxDimension;
  return ok(width) && ok(height) ? { width, height } : null;
}

/** A title as a folder name. A title that leaves nothing usable falls back rather than blocking. */
export function folderNameFromTitle(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').replace(/\.{2,}/g, '.').trim().replace(/[. ]+$/, '');
  return name && !gameFolderNameProblem(name) ? name : 'my-game';
}

export function parseComparables(value: string): string[] {
  return value.split(/[,，、;；\n]/).map(item => item.trim().slice(0, GAME_SETUP_LIMITS.comparable)).filter(Boolean).slice(0, GAME_SETUP_LIMITS.comparables);
}

/** The stored setup. References are added once their files are in the project. */
export function draftToSetup(draft: WizardDraft, references: readonly string[] = []): GameProjectSetup {
  const display = draftResolution(draft);
  const art: NonNullable<GameProjectSetup['art']> = {
    ...(draft.artSource ? { source: draft.artSource } : {}),
    ...(draft.styleIds.length === 1 ? { styleId: draft.styleIds[0]! } : draft.styleIds.length ? { styleOptions: [...draft.styleIds] } : {}),
    ...(draft.direction.trim() ? { direction: draft.direction.trim() } : {}),
    ...(draft.palette.length ? { palette: draft.palette } : {}),
    ...(draft.pixelSize > 0 ? { pixelSize: draft.pixelSize } : {}),
    ...(references.length ? { references: [...references] } : {}),
    ...(draft.sample ? { sample: true } : {}),
  };
  const steam = draft.stores.includes('steam');
  // Answers that belong to a store the user turned off are not requirements any more.
  const os = hasDesktopStore(draft) ? draft.os.filter(target => steam || target !== 'steam-deck') : [];
  const release: NonNullable<GameProjectSetup['release']> = {
    ...(draft.stores.length ? { stores: draft.stores } : {}),
    ...(os.length ? { os } : {}),
    ...(steam && draft.steamAppId.trim() ? { steamAppId: draft.steamAppId.trim() } : {}),
    ...(steam && draft.steamFeatures.length ? { steamFeatures: draft.steamFeatures } : {}),
    ...(draft.milestone ? { milestone: draft.milestone } : {}),
    ...(draft.playtime ? { playtime: draft.playtime } : {}),
    ...(draft.price ? { price: draft.price } : {}),
    ...(draft.languages.length ? { languages: draft.languages } : {}),
    // Only a long project asks; switching to a smaller size takes the answer back.
    ...(draft.scope === 'long' && draft.steamLater ? { steamLater: true } : {}),
  };
  const platforms = draft.stores.length ? gamePlatformsForStores(draft.stores) : draft.platforms;
  const comparables = parseComparables(draft.comparables);
  return {
    ...(draft.title.trim() ? { title: draft.title.trim() } : {}),
    ...(draft.studio.trim() ? { studio: draft.studio.trim() } : {}),
    ...(genreValue(draft) ? { genre: genreValue(draft) } : {}),
    ...(draft.perspective ? { perspective: draft.perspective } : {}),
    ...(draft.architecture && Object.keys(draft.architecture).length ? { architecture: draft.architecture } : {}),
    ...(draft.modules?.length ? { modules: [...draft.modules] } : {}),
    ...(draft.pitch.trim() ? { pitch: shortenGamePitch(draft.pitch) } : {}),
    ...(comparables.length ? { comparables } : {}),
    ...(draft.players.length ? { players: draft.players } : {}),
    ...(draft.scope ? { scope: draft.scope } : {}),
    ...(Object.keys(release).length ? { release } : {}),
    ...(platforms.length ? { platforms } : {}),
    ...(Object.keys(art).length ? { art } : {}),
    ...(display ? { display: { ...display, scaling: draft.scaling } } : {}),
    ...(draft.controls.length ? { controls: draft.controls } : {}),
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    ...suggestedFields(draft, { languages: draft.languages.length > 0, display: Boolean(display), controls: draft.controls.length > 0 }),
  };
}

/** The draft fields each suggestable answer is made of. */
const SUGGESTED_FIELD_KEYS: Record<GameSetupSuggestedField, readonly (keyof WizardDraft)[]> = {
  languages: ['languages'],
  display: ['resolution', 'customWidth', 'customHeight', 'scaling'],
  controls: ['controls'],
};

/** Record which suggestable answers a user's own edit touched. */
export function markEdited(draft: WizardDraft, patch: Partial<WizardDraft>): WizardDraft {
  const touched = GAME_SETUP_SUGGESTED_FIELDS.filter(field => !draft.edited.includes(field)
    && SUGGESTED_FIELD_KEYS[field].some(key => key in patch));
  return touched.length ? { ...draft, ...patch, edited: [...draft.edited, ...touched] } : { ...draft, ...patch };
}

function suggestedFields(draft: WizardDraft, present: Record<GameSetupSuggestedField, boolean>): Pick<GameProjectSetup, 'suggested'> {
  const suggested = GAME_SETUP_SUGGESTED_FIELDS.filter(field => present[field] && !draft.edited.includes(field));
  return suggested.length ? { suggested } : {};
}

/**
 * Open an existing project's setup in the popup; unknown genre words become
 * custom text. Release answers an older setup has are carried through unseen.
 */
export function setupToDraft(setup: GameProjectSetup | null | undefined): WizardDraft {
  const draft = emptyDraft();
  if (!setup) return draft;
  const preset = gameGenreId(setup.genre);
  const resolution = setup.display
    ? RESOLUTION_PRESETS.find(item => item.width === setup.display!.width && item.height === setup.display!.height)?.id ?? 'custom'
    : '';
  const release = setup.release;
  return {
    ...draft,
    title: setup.title ?? '',
    studio: setup.studio ?? '',
    scope: setup.scope ?? '',
    steamLater: release?.steamLater === true,
    genre: preset ?? (setup.genre ? 'custom' : ''),
    genreCustom: preset ? '' : setup.genre ?? '',
    perspective: setup.perspective ?? '',
    ...(setup.architecture ? { architecture: setup.architecture } : {}),
    ...(setup.modules?.length ? { modules: [...setup.modules] } : {}),
    pitch: setup.pitch ?? '',
    comparables: setup.comparables?.join(', ') ?? '',
    stores: release?.stores ?? [],
    os: release?.os ?? [],
    steamAppId: release?.steamAppId ?? '',
    steamFeatures: release?.steamFeatures ?? [],
    players: setup.players ?? draft.players,
    milestone: release?.milestone ?? '',
    playtime: release?.playtime ?? '',
    price: release?.price ?? '',
    languages: release?.languages ?? draft.languages,
    platforms: release?.stores?.length ? [] : setup.platforms ?? [],
    artSource: setup.art?.source ?? '',
    styleIds: [...gameSetupStyleIds(setup)],
    direction: setup.art?.direction ?? '',
    palette: setup.art?.palette ?? [],
    pixelSize: setup.art?.pixelSize ?? 0,
    sample: setup.art?.sample === true,
    resolution,
    customWidth: resolution === 'custom' ? String(setup.display!.width) : '',
    customHeight: resolution === 'custom' ? String(setup.display!.height) : '',
    scaling: setup.display?.scaling ?? 'fit',
    controls: setup.controls ?? [],
    notes: setup.notes ?? '',
    // A setup without the list (older ones, the CLI) is all the user's own answers.
    edited: GAME_SETUP_SUGGESTED_FIELDS.filter(field => !setup.suggested?.includes(field)),
  };
}

function mobileOnly(draft: Pick<WizardDraft, 'stores' | 'platforms'>): boolean {
  if (draft.stores.length) return draft.stores.every(store => store === 'mobile');
  return draft.platforms.length > 0 && draft.platforms.every(platform => platform === 'mobile');
}

/** Sizes worth offering for this game: low integer-scaled sizes for pixel art, display sizes otherwise. */
export function resolutionChoices(draft: WizardDraft, looks: readonly LookFacts[] = []): string[] {
  const deck = draft.stores.includes('steam') && draft.os.includes('steam-deck');
  let choices: string[];
  if (mobileOnly(draft)) choices = ['720x1280', '1080x1920', '1280x720'];
  else if ((draft.pixelSize || lookPixelSize(draft, looks)) > 0 && perspectiveDimension(draft.perspective) !== '3d') choices = ['320x180', '384x216', '480x270', '640x360'];
  else choices = ['1280x720', ...(deck ? ['1280x800'] : []), '1920x1080', '2560x1440'];
  // A size chosen earlier stays visible when later answers would hide it.
  if (draft.resolution && draft.resolution !== 'custom' && !choices.includes(draft.resolution)) choices = [...choices, draft.resolution];
  return choices;
}

/** A low-resolution size that fills 1080p by a whole number: the scale pixel art stays sharp at. */
export function integerScaleTo1080p(id: string): number | null {
  const preset = RESOLUTION_PRESETS.find(item => item.id === id);
  if (!preset || preset.width >= 1280 || preset.height > preset.width) return null;
  const scale = 1920 / preset.width;
  return Number.isInteger(scale) && Number.isInteger(1080 / preset.height) ? scale : null;
}

/**
 * Screen size and controls, derived from the other answers. They are
 * only applied to fields the user has not answered yet. A new game plays on a
 * computer: keyboard, plus mouse where the view needs pointing, plus a gamepad
 * when a long project means to reach Steam. Older setups' stores still count.
 */
export function suggestedSetup(draft: WizardDraft, looks: readonly LookFacts[] = []): Pick<WizardDraft, 'resolution' | 'scaling' | 'controls'> {
  const pixelSize = draft.pixelSize || lookPixelSize(draft, looks);
  const pixel = pixelSize > 0 && perspectiveDimension(draft.perspective) !== '3d';
  const controls: GameControlScheme[] = [];
  if (!mobileOnly(draft)) {
    controls.push('keyboard');
    if (['ui-2d', 'isometric-2d', 'isometric-3d', 'first-person-3d', 'top-down-3d'].includes(draft.perspective)) controls.push('mouse');
  }
  const steam = draft.stores.includes('steam') || (draft.scope === 'long' && draft.steamLater);
  if (steam && draft.perspective !== 'ui-2d') controls.push('gamepad');
  if (draft.os.includes('steam-deck') && !controls.includes('gamepad')) controls.push('gamepad');
  if (draft.stores.includes('mobile') || mobileOnly(draft)) controls.push('touch');
  const pixelResolution = pixelSize <= 8 ? '320x180' : pixelSize <= 16 ? '480x270' : '640x360';
  return {
    resolution: mobileOnly(draft) ? '720x1280' : pixel ? pixelResolution : '1920x1080',
    scaling: pixel ? 'pixel-perfect' : 'fit',
    controls: controls.length ? controls : ['keyboard'],
  };
}

export function withSuggestedSetup(draft: WizardDraft, templateId?: string, looks: readonly LookFacts[] = []): WizardDraft {
  const suggestion = suggestedSetup(draft, looks);
  return {
    ...draft,
    ...(templateId !== undefined ? { templateId } : {}),
    resolution: draft.resolution || suggestion.resolution,
    scaling: draft.resolution ? draft.scaling : suggestion.scaling,
    controls: draft.controls.length ? draft.controls : suggestion.controls,
  };
}

// ---------- remembered between games ----------

const STUDIO_KEY = 'pixo:new-game-studio';
const SCOPE_KEY = 'pixo:new-game-last-scope';

/** A developer's name is the same on their next game. */
export function rememberedStudio(): string {
  try { return localStorage.getItem(STUDIO_KEY) ?? ''; } catch { return ''; }
}

export function rememberStudio(studio: string): void {
  try { if (studio.trim()) localStorage.setItem(STUDIO_KEY, studio.trim()); } catch { /* the next draft starts empty */ }
}

/** The size chosen for the last game, preselected for the next one. */
export function rememberedScope(): GameScope | '' {
  try {
    const value = localStorage.getItem(SCOPE_KEY);
    return value === 'quick' || value === 'crafted' || value === 'long' ? value : '';
  } catch { return ''; }
}

export function rememberScope(scope: WizardDraft['scope']): void {
  try { if (scope) localStorage.setItem(SCOPE_KEY, scope); } catch { /* the next game starts at the middle size */ }
}

/** A Windows- and engine-safe file name under `art/references/`. */
export function referencePath(file: File, index: number): string {
  const dot = file.name.lastIndexOf('.');
  const ext = (dot > 0 ? file.name.slice(dot + 1) : 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const stem = (dot > 0 ? file.name.slice(0, dot) : file.name).toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'reference';
  return `art/references/${String(index + 1).padStart(2, '0')}-${stem}.${ext}`;
}

export const REFERENCE_MAX_BYTES = 8 * 1024 * 1024;

let referenceSeq = 0;

/** Home composer files that can become references; anything else needs the normal project path. */
export function referencesFromFiles(files: readonly File[]): WizardReference[] {
  return files.slice(0, GAME_SETUP_LIMITS.references).map(file => ({
    id: `${Date.now()}-${referenceSeq++}`, file, url: URL.createObjectURL(file),
  }));
}

export function canBecomeReference(file: File): boolean {
  return file.type.startsWith('image/') && file.size <= REFERENCE_MAX_BYTES;
}

/** A picked file that did not become a reference, and why. */
export interface RefusedReference {
  name: string;
  reason: 'limit' | 'too-large' | 'not-image';
}

/**
 * Which picked files fit into `room` free reference places, in the order picked,
 * and every other one with its reason, so the user can be told by name.
 */
export function admitReferences(files: readonly File[], room: number): { accepted: File[]; refused: RefusedReference[] } {
  const accepted: File[] = [];
  const refused: RefusedReference[] = [];
  for (const file of files) {
    if (!file.type.startsWith('image/')) refused.push({ name: file.name, reason: 'not-image' });
    else if (file.size > REFERENCE_MAX_BYTES) refused.push({ name: file.name, reason: 'too-large' });
    else if (accepted.length >= room) refused.push({ name: file.name, reason: 'limit' });
    else accepted.push(file);
  }
  return { accepted, refused };
}

const REFUSED_NAMES_SHOWN = 5;

/** One sentence per reason, naming the pictures that were not added; empty when none were refused. */
export function describeRefusedReferences(t: Translate, locale: string, refused: readonly RefusedReference[]): string[] {
  const separator = locale.toLowerCase().startsWith('zh') ? '、' : ', ';
  const names = (items: readonly RefusedReference[]) => {
    const shown = items.slice(0, REFUSED_NAMES_SHOWN).map(item => item.name).join(separator);
    return items.length > REFUSED_NAMES_SHOWN
      ? t('game.references.moreNames', { names: shown, count: String(items.length - REFUSED_NAMES_SHOWN) })
      : shown;
  };
  const lines: string[] = [];
  const limit = refused.filter(item => item.reason === 'limit');
  const tooLarge = refused.filter(item => item.reason === 'too-large');
  const notImage = refused.filter(item => item.reason === 'not-image');
  if (limit.length) lines.push(t('game.references.overLimit', { max: String(GAME_SETUP_LIMITS.references), names: names(limit) }));
  if (tooLarge.length) lines.push(t('game.references.tooLarge', { names: names(tooLarge) }));
  if (notImage.length) lines.push(t('game.references.notImage', { names: names(notImage) }));
  return lines;
}

// ---------- first agent turn ----------

type Translate = (key: keyof Dict, vars?: Record<string, string>) => string;

/**
 * The first user message, shown in chat as the user's own words, so it stays
 * plain: the game's name and type, and that the rest is still open. The setup
 * itself (screen size, controls, style) reaches the agent as the prompt's Game
 * setup block, and the planning steps are the prompt's, not this message's.
 */
export function kickoffPrompt(t: Translate, draft: WizardDraft): string {
  const genre = draft.genre === 'custom' ? draft.genreCustom.trim() : draft.genre ? t(`game.wizard.genre.${draft.genre}` as keyof Dict) : '';
  const title = draft.title.trim();
  if (!title && !genre) {
    const pitch = draft.pitch.trim();
    return pitch || t(draft.scope === 'quick' ? 'game.launcher.kickoffOpenQuick' : 'game.launcher.kickoffOpen');
  }
  return t(draft.scope === 'quick' ? 'game.wizard.kickoffPromptQuick' : 'game.wizard.kickoffPrompt', {
    title: title || t('game.launcher.untitled'),
    genre,
  }).replace(/\s{2,}/g, ' ').trim();
}

/** Workshop pack and characters that are really in the project; one that failed to install is left out. */
export interface KickoffExtras {
  pack?: { title: string; folder?: string };
  motionNames?: readonly string[];
}

/**
 * Builds the project's first chat message, keeping the user's own idea up front and whole
 * and noting any Workshop asset pack or Pixo Motion characters installed at creation.
 */
export function buildKickoffMessage(t: Translate, draft: WizardDraft, extras: KickoffExtras = {}): string {
  const parts: string[] = [];
  const lead = draft.pitch.trim();
  if (lead) parts.push(lead);
  else parts.push(kickoffPrompt(t, draft));
  if (extras.pack) {
    parts.push(extras.pack.folder
      ? t('game.launcher.kickoffPackWithFolder', { title: extras.pack.title, folder: extras.pack.folder })
      : t('game.launcher.kickoffPack', { title: extras.pack.title }));
  }
  if (extras.motionNames?.length) {
    parts.push(t('game.launcher.kickoffMotion', { names: extras.motionNames.join(', ') }));
  }
  return parts.join('\n\n').trim();
}
