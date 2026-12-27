// OpenPixo game setup: the choices the new-project wizard collects before any
// code is written. Stored on `metadata.gameSetup`, edited through
// GET/PUT /api/projects/:id/game-setup and `pixo project game-setup`, and
// rendered into the shared game prompt as an explicit input.
import { z } from 'zod';
import { GAME_HELPER_IDS } from './game-module-registry.js';

export const GAME_TARGET_PLATFORMS = ['desktop', 'web', 'mobile'] as const;
export type GameTargetPlatform = (typeof GAME_TARGET_PLATFORMS)[number];

export const GAME_CONTROL_SCHEMES = ['keyboard', 'mouse', 'gamepad', 'touch'] as const;
export type GameControlScheme = (typeof GAME_CONTROL_SCHEMES)[number];

export const GAME_SCALING_MODES = ['pixel-perfect', 'fit', 'stretch'] as const;
export type GameScalingMode = (typeof GAME_SCALING_MODES)[number];

/** How the player sees the game. Decides 2D or 3D, and so the styles and starters on offer. */
export const GAME_PERSPECTIVES = [
  'side-2d', 'top-down-2d', 'isometric-2d', 'ui-2d',
  'hd-2d', 'first-person-3d', 'third-person-3d', 'top-down-3d', 'isometric-3d',
] as const;
export type GamePerspective = (typeof GAME_PERSPECTIVES)[number];

/** Stable preset ids and the values already saved by the setup wizard in any locale. */
export const GAME_GENRE_VALUES = {
  platformer: 'platformer', metroidvania: 'metroidvania', shooter: 'shooter', survivors: 'survivors-like (bullet heaven)',
  'hack-slash': 'hack and slash', fighting: 'fighting',
  'action-rpg': 'action RPG', 'turn-based-rpg': 'turn-based RPG', roguelike: 'roguelike', deckbuilder: 'deckbuilder',
  'tower-defense': 'tower defense', tactics: 'turn-based tactics', rts: 'real-time strategy', 'auto-battler': 'auto battler',
  'life-sim': 'farming and life sim', management: 'management', 'city-builder': 'city builder',
  'survival-craft': 'survival and crafting', automation: 'automation', idle: 'idle / incremental clicker',
  'visual-novel': 'visual novel', 'point-and-click': 'point-and-click adventure', puzzle: 'puzzle', horror: 'horror',
  racing: 'racing', rhythm: 'rhythm', sports: 'sports',
} as const;

// A typed setup or CLI invocation can use the familiar genre name instead
// of the wizard label. Only whole names count, never a phrase in a pitch.
const genreAliases = new Map<string, keyof typeof GAME_GENRE_VALUES>([
  ['farming', 'life-sim'], ['farming simulator', 'life-sim'], ['farming-simulator', 'life-sim'],
  ['tactical rpg', 'tactics'], ['tactical-rpg', 'tactics'], ['turn based rpg', 'turn-based-rpg'],
  ['management simulator', 'management'], ['management-simulator', 'management'],
]);

export function gameGenreId(genre?: string): keyof typeof GAME_GENRE_VALUES | undefined {
  const key = genre?.trim().toLowerCase();
  if (!key) return undefined;
  return genreAliases.get(key) ?? (Object.keys(GAME_GENRE_VALUES) as (keyof typeof GAME_GENRE_VALUES)[])
    .find(id => id === key || GAME_GENRE_VALUES[id].toLowerCase() === key);
}

export const GAME_WORLDS = ['arena', 'rooms', 'dungeon', 'open-world', 'board', 'scenes'] as const;
export const GAME_COMBATS = ['auto', 'active', 'turn-based', 'none'] as const;
export const GAME_PROGRESSIONS = ['run-upgrades', 'loot', 'persistent', 'story', 'none'] as const;
export type GameWorld = (typeof GAME_WORLDS)[number];
export type GameCombat = (typeof GAME_COMBATS)[number];
export type GameProgression = (typeof GAME_PROGRESSIONS)[number];

/** Unspecified axes are flexible. "none" is an explicit design decision. */
export const GameArchitectureSchema = z.object({
  world: z.enum(GAME_WORLDS).optional(),
  combat: z.enum(GAME_COMBATS).optional(),
  progression: z.enum(GAME_PROGRESSIONS).optional(),
}).strict();
export type GameArchitecture = z.infer<typeof GameArchitectureSchema>;

/** Machine-readable reasons. UI and CLI format the same decisions for different audiences. */
export interface GameTemplateConflict {
  field: 'perspective' | keyof GameArchitecture;
  requested: string;
  supported: readonly string[];
}

type TemplateCapabilities = {
  name?: string;
  engine?: string;
  perspectives?: readonly GamePerspective[];
  architecture?: GameArchitecture;
};

type SetupChoices = Pick<GameProjectSetup, 'perspective' | 'architecture'>;

/** Only older manifests need a dimension inferred from the engine or display name. */
function supportedViews(template: TemplateCapabilities): readonly GamePerspective[] | undefined {
  if (template.perspectives) return template.perspectives;
  const dimension = template.engine === 'phaser' ? '2d' : template.engine === 'threejs' ? '3d'
    : /\b([23]d)\b/i.exec(template.name ?? '')?.[1]?.toLowerCase();
  if (!dimension) return undefined;
  return GAME_PERSPECTIVES.filter(view => view === 'hd-2d' || view.endsWith('-' + dimension));
}

/** Omission means the template is flexible. A preset genre is only a discovery hint. */
export function gameTemplateConflicts(template: TemplateCapabilities, setup?: SetupChoices | null): GameTemplateConflict[] {
  const conflicts: GameTemplateConflict[] = [];
  if (setup?.perspective) {
    const views = supportedViews(template);
    if (views && !views.includes(setup.perspective)) {
      conflicts.push({ field: 'perspective', requested: setup.perspective, supported: views });
    }
  }
  for (const field of ['world', 'combat', 'progression'] as const) {
    const requested = setup?.architecture?.[field];
    const builtIn = template.architecture?.[field];
    if (requested && builtIn && requested !== builtIn) {
      conflicts.push({ field, requested, supported: [builtIn] });
    }
  }
  return conflicts;
}

export function gameTemplateMatchesSetup(template: TemplateCapabilities, setup?: SetupChoices | null): boolean {
  return gameTemplateConflicts(template, setup).length === 0;
}

export function gameTemplateMatchesGenre(template: { genres?: readonly string[] }, genre?: string): boolean {
  if (!template.genres?.length || !genre) return true;
  const preset = gameGenreId(genre);
  return !!preset && template.genres.includes(preset);
}

/** Where the game will be sold or played. `steam` and `itch` mean a desktop build. */
export const GAME_STORES = ['steam', 'itch', 'web', 'mobile'] as const;
export type GameStore = (typeof GAME_STORES)[number];

export const GAME_OS_TARGETS = ['windows', 'macos', 'linux', 'steam-deck'] as const;
export type GameOsTarget = (typeof GAME_OS_TARGETS)[number];

export const GAME_STEAM_FEATURES = ['achievements', 'cloud-saves', 'leaderboards', 'remote-play', 'workshop'] as const;
export type GameSteamFeature = (typeof GAME_STEAM_FEATURES)[number];

export const GAME_PLAYER_MODES = ['single', 'local-coop', 'online-coop', 'online-pvp'] as const;
export type GamePlayerMode = (typeof GAME_PLAYER_MODES)[number];

export const GAME_MILESTONES = ['prototype', 'demo', 'early-access', 'full-release'] as const;
export type GameMilestone = (typeof GAME_MILESTONES)[number];

export const GAME_PLAYTIMES = ['under-2h', '2-5h', '5-15h', '15-40h', '40h-plus'] as const;
export type GamePlaytime = (typeof GAME_PLAYTIMES)[number];

export const GAME_PRICE_TIERS = ['free', 'under-5', '5-10', '10-20', '20-plus'] as const;
export type GamePriceTier = (typeof GAME_PRICE_TIERS)[number];

/** Languages offered at setup, as BCP 47 tags. The UI and prompt give each its name. */
export const GAME_LANGUAGES = ['en', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es', 'pt-BR', 'ru'] as const;
export type GameLanguage = (typeof GAME_LANGUAGES)[number];

/**
 * How big this game is meant to be, asked for every new game: a quick game
 * playable and shareable as a link after a few hours, a crafted one made over
 * days, or a long project. It sets how planning runs (`renderGamePlanBlock`).
 */
export const GAME_SCOPES = ['quick', 'crafted', 'long'] as const;
export type GameScope = (typeof GAME_SCOPES)[number];

export const GAME_ART_SOURCES = ['ai', 'own', 'mixed'] as const;
export type GameArtSource = (typeof GAME_ART_SOURCES)[number];

/** The wizard steps whose answers a project keeps. Location and template are creation-only. */
export const GAME_SETUP_STEPS = ['basics', 'art', 'setup'] as const;
export type GameSetupStepId = (typeof GAME_SETUP_STEPS)[number];

export const GAME_SETUP_LIMITS = {
  title: 120, studio: 80, comparable: 60, comparables: 3,
  genre: 80, pitch: 400, direction: 600, notes: 2000,
  palette: 16, references: 40, documents: 10, referencePath: 260, styleOptions: 3,
  pixelSize: 256, minDimension: 16, maxDimension: 7680,
} as const;

const text = (max: number) => z.string().trim().max(max);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** Project-relative, forward-slash path with no `..` segment and no drive or root. */
const referencePath = z.string().max(GAME_SETUP_LIMITS.referencePath)
  .refine(value => /^[^\\/:][^\\:]*$/.test(value) && !value.split('/').includes('..') && !value.split('/').includes(''),
    'reference must be a project-relative path');
const dimension = z.number().int().min(GAME_SETUP_LIMITS.minDimension).max(GAME_SETUP_LIMITS.maxDimension);

const styleId = z.string().min(1).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const GameArtDirectionSchema = z.object({
  /** Installed art style; also becomes the project default (`metadata.artStyleId`). */
  styleId: styleId.optional(),
  /**
   * Several installed styles the user wants to compare instead of one `styleId`:
   * planning makes one sample of the game in each. None becomes the project
   * default, because the user has not chosen between them.
   */
  styleOptions: z.array(styleId).max(GAME_SETUP_LIMITS.styleOptions).optional(),
  /** Free-text look in the user's words, alone or on top of the style. */
  direction: text(GAME_SETUP_LIMITS.direction).optional(),
  palette: z.array(hexColor).max(GAME_SETUP_LIMITS.palette).optional(),
  /** Tile or sprite grid unit in pixels, for pixel-art games. */
  pixelSize: z.number().int().min(1).max(GAME_SETUP_LIMITS.pixelSize).optional(),
  /** Reference images already written into the project. */
  references: z.array(referencePath).max(GAME_SETUP_LIMITS.references).optional(),
  /** Ask the first agent turn to generate one style sample with the project style. */
  sample: z.boolean().optional(),
  /** Who makes the art that ships: generated, the user's own, or both. */
  source: z.enum(GAME_ART_SOURCES).optional(),
}).strict();
export type GameArtDirection = z.infer<typeof GameArtDirectionSchema>;

export const GameDisplaySetupSchema = z.object({
  width: dimension,
  height: dimension,
  scaling: z.enum(GAME_SCALING_MODES).optional(),
}).strict();
export type GameDisplaySetup = z.infer<typeof GameDisplaySetupSchema>;

/**
 * Release answers. The new-game dialog no longer asks where a game is sold: it
 * stores only `languages` and, for a long project, `steamLater`. The other
 * fields come from setups made before that, the CLI or a setup file, and keep
 * working.
 */
export const GameReleaseSetupSchema = z.object({
  stores: z.array(z.enum(GAME_STORES)).max(GAME_STORES.length).optional(),
  os: z.array(z.enum(GAME_OS_TARGETS)).max(GAME_OS_TARGETS.length).optional(),
  /** The real Steam App ID once the user has one. */
  steamAppId: z.string().regex(/^\d{1,10}$/, 'Steam App ID must be digits').optional(),
  steamFeatures: z.array(z.enum(GAME_STEAM_FEATURES)).max(GAME_STEAM_FEATURES.length).optional(),
  milestone: z.enum(GAME_MILESTONES).optional(),
  playtime: z.enum(GAME_PLAYTIMES).optional(),
  price: z.enum(GAME_PRICE_TIERS).optional(),
  languages: z.array(z.enum(GAME_LANGUAGES)).max(GAME_LANGUAGES.length).optional(),
  /** A long project the user means to put on Steam one day: the build keeps room for it. */
  steamLater: z.boolean().optional(),
}).strict();
export type GameReleaseSetup = z.infer<typeof GameReleaseSetupSchema>;

/**
 * Answers the new-game dialog can fill in itself, from the UI language and the earlier
 * answers, without the user ever seeing or changing them (a first-timer is not shown
 * languages or screen size at all, and controls sit under "More settings").
 */
export const GAME_SETUP_SUGGESTED_FIELDS = ['languages', 'display', 'controls'] as const;
export type GameSetupSuggestedField = (typeof GAME_SETUP_SUGGESTED_FIELDS)[number];

export const GameProjectSetupSchema = z.object({
  /** User-selected helpers. Compatible starter kits and dependencies are computed at installation. */
  modules: z.array(z.enum(GAME_HELPER_IDS)).max(GAME_HELPER_IDS.length).optional(),
  /** The game's public title; the folder name is a separate, file-safe thing. */
  title: text(GAME_SETUP_LIMITS.title).optional(),
  studio: text(GAME_SETUP_LIMITS.studio).optional(),
  genre: text(GAME_SETUP_LIMITS.genre).optional(),
  pitch: text(GAME_SETUP_LIMITS.pitch).optional(),
  perspective: z.enum(GAME_PERSPECTIVES).optional(),
  architecture: GameArchitectureSchema.optional(),
  /** Existing games this one should feel like, in the user's words. */
  comparables: z.array(text(GAME_SETUP_LIMITS.comparable)).max(GAME_SETUP_LIMITS.comparables).optional(),
  players: z.array(z.enum(GAME_PLAYER_MODES)).max(GAME_PLAYER_MODES.length).optional(),
  /** How big the game is meant to be; see {@link GAME_SCOPES}. */
  scope: z.enum(GAME_SCOPES).optional(),
  release: GameReleaseSetupSchema.optional(),
  platforms: z.array(z.enum(GAME_TARGET_PLATFORMS)).max(GAME_TARGET_PLATFORMS.length).optional(),
  /** Designs the user wrote before starting, already in the project. Planning reads them to the end. */
  documents: z.array(referencePath).max(GAME_SETUP_LIMITS.documents).optional(),
  art: GameArtDirectionSchema.optional(),
  display: GameDisplaySetupSchema.optional(),
  controls: z.array(z.enum(GAME_CONTROL_SCHEMES)).max(GAME_CONTROL_SCHEMES.length).optional(),
  notes: text(GAME_SETUP_LIMITS.notes).optional(),
  /**
   * Which of those answers OpenPixo filled in and the user never changed. Absent on
   * setups from before it existed and from the CLI: then every answer is the user's.
   */
  suggested: z.array(z.enum(GAME_SETUP_SUGGESTED_FIELDS)).max(GAME_SETUP_SUGGESTED_FIELDS.length).optional(),
}).strict();
export type GameProjectSetup = z.infer<typeof GameProjectSetupSchema>;

/** GET /api/projects/:id/game-setup and the PUT response. */
export interface GameProjectSetupResponse {
  setup: GameProjectSetup | null;
  /** Steps whose required answers are still missing, in wizard order. */
  missingSteps: GameSetupStepId[];
}

/** PUT /api/projects/:id/game-setup replaces the whole setup; null clears it. */
export const SetGameProjectSetupRequestSchema = z.object({ setup: GameProjectSetupSchema.nullable() }).strict();
export type SetGameProjectSetupRequest = z.infer<typeof SetGameProjectSetupRequestSchema>;

/**
 * The pitch to store for an idea of any length. The first chat message carries
 * the whole idea; this copy is repeated in every prompt. A long one stops after
 * a whole sentence, or after a whole word when no sentence ends in the second
 * half, and "…" says there was more.
 */
export function shortenGamePitch(idea: string): string {
  const text = idea.trim();
  if (text.length <= GAME_SETUP_LIMITS.pitch) return text;
  // Room for a space and the "…".
  const max = GAME_SETUP_LIMITS.pitch - 2;
  const sentences = /^[\s\S]*(?:[。！？\n]|[.!?](?=\s))/.exec(text.slice(0, max))?.[0].trimEnd() ?? '';
  if (sentences.length >= max / 2) return `${sentences}${/[。！？]$/.test(sentences) ? '…' : ' …'}`;
  let end = text.slice(0, max + 1).search(/\s\S*$/);
  if (end < max / 2) {
    // Chinese and Japanese put no spaces between words.
    end = 0;
    for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text.slice(0, max * 2))) {
      if (index + segment.length > max) break;
      end = index + segment.length;
    }
  }
  return `${text.slice(0, end || max).trimEnd()}…`;
}

/** Validate and normalize: trimmed text, empty strings and lists dropped, duplicates removed. */
export function parseGameProjectSetup(input: unknown): { ok: true; setup: GameProjectSetup } | { ok: false; message: string } {
  const parsed = GameProjectSetupSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, message: `Invalid game setup${issue ? ` at ${issue.path.join('.') || 'root'}: ${issue.message}` : ''}` };
  }
  return { ok: true, setup: normalizeGameProjectSetup(parsed.data) };
}

function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === '' || (Array.isArray(item) && !item.length)) continue;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const nested = compact(item as object);
      if (Object.keys(nested).length) out[key] = nested;
      continue;
    }
    out[key] = Array.isArray(item) ? [...new Set(item)] : item;
  }
  return out as T;
}

export function normalizeGameProjectSetup(setup: GameProjectSetup): GameProjectSetup {
  const normalized = compact(setup);
  // One look is a pick, not a comparison; several looks leave no single style to apply.
  if (normalized.art?.styleOptions) {
    const { styleOptions, styleId: single, ...art } = normalized.art;
    const looks = [...new Set([...(single ? [single] : []), ...styleOptions])].slice(0, GAME_SETUP_LIMITS.styleOptions);
    normalized.art = { ...(looks.length === 1 ? { styleId: looks[0]! } : { styleOptions: looks }), ...art };
  }
  if (normalized.art?.palette) normalized.art.palette = [...new Set(normalized.art.palette.map(color => color.toUpperCase()))];
  return normalized;
}

/** The installed looks a setup names: the one picked, or the ones to compare. */
export function gameSetupStyleIds(setup: Pick<GameProjectSetup, 'art'> | null | undefined): string[] {
  return setup?.art?.styleOptions?.length ? setup.art.styleOptions : setup?.art?.styleId ? [setup.art.styleId] : [];
}

/**
 * Which answers a setup has. The dialogs require none of them; the CLI and
 * `GameProjectSetupResponse.missingSteps` report what planning still has to settle:
 * - basics: a genre, and a size or (setups from before the size question) a target platform;
 * - art: an installed style, several to compare, or a written direction;
 * - setup: a base resolution and at least one control scheme.
 */
export function gameSetupStepComplete(setup: GameProjectSetup | null | undefined, step: GameSetupStepId): boolean {
  if (!setup) return false;
  switch (step) {
    case 'basics': return Boolean(setup.genre?.trim()) && (Boolean(setup.scope) || Boolean(setup.platforms?.length));
    case 'art': return gameSetupStyleIds(setup).length > 0 || Boolean(setup.art?.direction?.trim());
    case 'setup': return Boolean(setup.display) && Boolean(setup.controls?.length);
  }
}

export function gameSetupMissingSteps(setup: GameProjectSetup | null | undefined): GameSetupStepId[] {
  return GAME_SETUP_STEPS.filter(step => !gameSetupStepComplete(setup, step));
}

/** The build each store needs. Stored as `platforms`, which the setup rule above reads. */
export function gamePlatformsForStores(stores: readonly GameStore[]): GameTargetPlatform[] {
  const platforms: GameTargetPlatform[] = [];
  if (stores.includes('steam') || stores.includes('itch')) platforms.push('desktop');
  if (stores.includes('web')) platforms.push('web');
  if (stores.includes('mobile')) platforms.push('mobile');
  return platforms;
}

/** "640x360" / "640×360" → { width, height }, or null when outside the setup limits. */
export function parseGameResolution(value: string): { width: number; height: number } | null {
  const match = /^\s*(\d{1,5})\s*[x×*]\s*(\d{1,5})\s*$/i.exec(value);
  if (!match) return null;
  const width = Number(match[1]), height = Number(match[2]);
  const ok = (n: number) => n >= GAME_SETUP_LIMITS.minDimension && n <= GAME_SETUP_LIMITS.maxDimension;
  return ok(width) && ok(height) ? { width, height } : null;
}
