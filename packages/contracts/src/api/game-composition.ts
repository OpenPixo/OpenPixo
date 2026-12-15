import { gameAssertionsFor } from './game-assertions.js';
import {
  GAME_MODULE_REGISTRY, isGameHelperId, resolveGameModules, type GameHelperId, type GameKitId, type GameModuleId,
} from './game-module-registry.js';
import { gameGenreId, type GameCombat, type GamePerspective, type GameProgression, type GameProjectSetup, type GameWorld } from './game-setup.js';

export * from './game-module-registry.js';

export interface GameCompositionPlan {
  modules: GameModuleId[];
  /** Observable playtest steps for the current plan, independent of engine support. */
  checks: string[];
}

const viewChecks: Record<GamePerspective, string> = {
  'side-2d': 'check horizontal input against the visible side view',
  'top-down-2d': 'check input alignment at the center and edge of the overhead view',
  'isometric-2d': 'reach a visible target and check depth as objects overlap',
  'ui-2d': 'activate a visible control and confirm its response',
  'hd-2d': 'check an interaction where sprite and scenery overlap',
  'first-person-3d': 'turn and check that the intended target responds',
  'third-person-3d': 'change direction and check camera tracking and input alignment',
  'top-down-3d': 'check the ground target under the overhead camera',
  'isometric-3d': 'reach a visible target and check depth as objects overlap',
};
const worldChecks: Record<GameWorld, string> = {
  arena: 'test the arena boundary and confirm play continues',
  rooms: 'enter a connected room and check the arrival state',
  dungeon: 'follow a valid route and check a blocked path',
  'open-world': 'cross an area boundary and check continuity',
  board: 'select cells at opposite edges and verify which cells respond',
  scenes: 'advance a scene and check the resulting state',
};
const combatChecks: Record<Exclude<GameCombat, 'none'>, string> = {
  auto: 'observe an automatic action and its effect on the target',
  active: 'trigger an action and observe its effect',
  'turn-based': 'resolve a turn and check who can act next',
};
const progressionChecks: Record<Exclude<GameProgression, 'none'>, string> = {
  'run-upgrades': 'apply an upgrade and check its effect and reset on a new run',
  loot: 'equip a drop and verify its gameplay effect',
  persistent: 'save test progress, reload and verify the restored state',
  story: 'advance the story and verify a consequence of the previous scene',
};

interface StarterKit {
  module: GameKitId;
  views: readonly GamePerspective[];
  worlds?: readonly GameWorld[];
  combat?: readonly GameCombat[];
  progression?: readonly GameProgression[];
}

const boardViews = ['ui-2d', 'top-down-2d', 'isometric-2d'] as const;
const exploration: StarterKit = {
  module: 'exploration', views: ['first-person-3d', 'third-person-3d'], worlds: ['arena', 'rooms', 'dungeon', 'open-world'],
};
const action: StarterKit = {
  module: 'action-rpg', views: ['top-down-2d', 'isometric-2d'], worlds: ['rooms', 'dungeon', 'arena'],
  combat: ['active'], progression: ['run-upgrades', 'loot', 'persistent'],
};

type Genre = NonNullable<ReturnType<typeof gameGenreId>>;
const genreHelpers: Partial<Record<Genre, readonly GameHelperId[]>> = {
  'survival-craft': GAME_MODULE_REGISTRY['survival-craft'].requires,
  'city-builder': ['building', 'economy', 'world', 'persistence'],
  automation: ['crafting', 'building', 'economy', 'world'],
  idle: ['economy', 'world', 'persistence'],
};

// Only hard requirements of a playable starter constrain selection. An
// incompatible choice keeps the plain engine starter and its explicit helpers.
const kits: Partial<Record<Genre, StarterKit>> = {
  'action-rpg': action,
  'hack-slash': action,
  roguelike: action,
  'survival-craft': { module: 'survival-craft', views: boardViews, worlds: ['board', 'open-world'], combat: ['none'], progression: ['persistent'] },
  platformer: { module: 'platformer', views: ['side-2d'], worlds: ['rooms', 'scenes'], combat: ['active'], progression: ['none', 'persistent'] },
  deckbuilder: { module: 'deckbuilder', views: boardViews, worlds: ['board'], combat: ['turn-based', 'none'], progression: ['run-upgrades'] },
  'tower-defense': { module: 'tower-defense', views: boardViews, worlds: ['board'], combat: ['auto'], progression: ['run-upgrades'] },
  'life-sim': { module: 'farming', views: boardViews, worlds: ['board', 'open-world'], combat: ['none'], progression: ['persistent'] },
  'turn-based-rpg': { module: 'rpg', views: boardViews, combat: ['turn-based'], progression: ['persistent', 'run-upgrades', 'loot'] },
  tactics: { module: 'tactics', views: boardViews, worlds: ['board'], combat: ['turn-based'] },
  management: { module: 'management', views: boardViews, combat: ['none'], progression: ['persistent'] },
  horror: exploration,
  racing: { module: 'racing', views: ['first-person-3d', 'third-person-3d', 'top-down-3d', 'isometric-3d'], worlds: ['arena', 'rooms', 'dungeon', 'open-world'] },
};

function selectKit(setup: GameProjectSetup): StarterKit | undefined {
  const genre = gameGenreId(setup.genre);
  if (genre && kits[genre]) return kits[genre];
  if (setup.perspective === 'first-person-3d' || setup.perspective === 'third-person-3d' ||
      setup.genre?.trim().toLowerCase() === 'exploration') return exploration;
  return undefined;
}

function compatibleKit(kit: StarterKit, setup: GameProjectSetup): boolean {
  const { world, combat, progression } = setup.architecture ?? {};
  return (!setup.perspective || kit.views.includes(setup.perspective)) &&
    (!world || !kit.worlds || kit.worlds.includes(world)) &&
    (!combat || !kit.combat || kit.combat.includes(combat)) &&
    (!progression || !kit.progression || kit.progression.includes(progression));
}

/** A plain web starter can run one compatible kit in addition to shared helpers. */
export function gameStarterKit(templateId: string, setup?: GameProjectSetup | null): GameKitId | undefined {
  if (!setup) return undefined;
  const kit = selectKit(setup);
  if (!kit || !compatibleKit(kit, setup)) return undefined;
  return templateId === GAME_MODULE_REGISTRY[kit.module].template ? kit.module : undefined;
}

/** Build from trusted presets and extra helpers, never from a raw kit ID in project data. */
function composition(setup: GameProjectSetup, kit?: GameKitId) {
  const { world, combat, progression } = setup.architecture ?? {};
  const genre = gameGenreId(setup.genre);
  const requested: GameModuleId[] = [];
  if (world === 'rooms' || world === 'dungeon' || world === 'board') requested.push('map');
  if (combat && combat !== 'none') requested.push('combat');
  if (progression === 'loot') requested.push('equipment');
  if (progression === 'run-upgrades') requested.push('progression');
  const extra = new Set(genre && genreHelpers[genre]);
  for (const id of setup.modules ?? []) {
    if (!isGameHelperId(id)) throw new RangeError('Expected a game helper ID');
    extra.add(id);
  }
  if (kit === 'action-rpg' && genre === 'roguelike') extra.add('runs');
  requested.push(...extra);
  if (kit) requested.push(kit);
  return { modules: resolveGameModules(requested), extra };
}

/** Preset routing never matches a pitch or notes. A check can apply even without a matching engine helper. */
export function planGameComposition(setup: GameProjectSetup): GameCompositionPlan {
  const { world, combat, progression } = setup.architecture ?? {};
  const kit = selectKit(setup);
  const compatible = !kit || compatibleKit(kit, setup);
  const { modules, extra } = composition(setup, compatible ? kit?.module : undefined);
  const checks: string[] = [];
  // Selection and scene changes need no assumption about a character or movement.
  if (setup.perspective && world !== 'board' && world !== 'scenes') checks.push(viewChecks[setup.perspective]);
  if (world) checks.push(worldChecks[world]);
  if (combat && combat !== 'none') checks.push(combatChecks[combat]);
  if (progression && progression !== 'none') checks.push(progressionChecks[progression]);
  for (const id of extra) {
    const check = GAME_MODULE_REGISTRY[id].check;
    if (!checks.includes(check)) checks.push(check);
  }
  if (!compatible) return { modules, checks };
  const genre = gameGenreId(setup.genre);
  if (genre === 'survivors' && (combat === 'none' || progression === 'none')) return { modules, checks };
  const preset = kit === exploration ? 'exploration'
    : kit === action && modules.includes('runs') ? 'roguelike' : setup.genre;
  const steps = [...new Set(gameAssertionsFor(preset).map(check => check.step))];
  if (steps.length) checks.push('verify the gameplay sequence ' + steps.join(' → '));
  return { modules, checks };
}

export function gameStarterModules(templateId: string, setup?: GameProjectSetup | null): GameModuleId[] {
  if (!setup || (templateId !== 'phaser3-vite' && templateId !== 'threejs-vite')) return [];
  return composition(setup, gameStarterKit(templateId, setup)).modules;
}
