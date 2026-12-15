/** Only helpers can be requested directly. The starter chooses the playable kit. */
export const GAME_HELPER_IDS = [
  'map', 'combat', 'equipment', 'progression', 'controller', 'abilities', 'status',
  'inventory', 'loot', 'enemy-ai', 'dungeon', 'runs', 'events', 'persistence',
  'quests', 'crafting', 'building', 'economy', 'world',
] as const;
export type GameHelperId = (typeof GAME_HELPER_IDS)[number];

export const GAME_MODULE_IDS = [
  ...GAME_HELPER_IDS,
  'deckbuilder', 'tower-defense', 'farming', 'rpg', 'tactics', 'management', 'exploration', 'racing', 'action-rpg',
  'survival-craft', 'platformer',
] as const;
export type GameModuleId = (typeof GAME_MODULE_IDS)[number];
export type GameKitId = Exclude<GameModuleId, GameHelperId>;

interface ModuleDefinition {
  /** Helpers shipped with the module for its default loop, including injected dependencies. */
  readonly requires: readonly GameHelperId[];
}

type ModuleRegistry = {
  readonly [Id in GameModuleId]: ModuleDefinition & (Id extends GameHelperId
    ? { readonly check: string }
    : { readonly template: 'phaser3-vite' | 'threejs-vite' });
};

/** Stable IDs are also SDK file names. Each engine starter receives at most one kit. */
export const GAME_MODULE_REGISTRY: ModuleRegistry = {
  map: { requires: [], check: 'find a route around a blocked cell' },
  combat: { requires: [], check: 'verify health and cooldowns after an action' },
  equipment: { requires: [], check: 'equip and remove an item and verify the stat changes' },
  progression: { requires: [], check: 'earn enough XP to cross a level threshold' },
  controller: { requires: [], check: 'move to a boundary and check collision response' },
  abilities: { requires: ['combat', 'status'], check: 'use an ability and check its cost and cooldown' },
  status: { requires: [], check: 'apply an effect and check that it expires on time' },
  inventory: { requires: [], check: 'add, remove and count items in the inventory' },
  loot: { requires: ['inventory', 'equipment'], check: 'collect a drop and verify its attributes' },
  'enemy-ai': { requires: ['map'], check: 'enter and leave detection range and check the response' },
  dungeon: { requires: ['map'], check: 'replay a seed and check the route to the exit' },
  runs: { requires: ['dungeon', 'progression', 'persistence'], check: 'start a new run and check what carries over' },
  events: { requires: [], check: 'trigger an event and verify its expected result occurs once' },
  persistence: { requires: [], check: 'save test progress, reload and verify the restored state' },
  quests: { requires: ['events', 'inventory'], check: 'complete an objective and claim its reward once' },
  crafting: { requires: ['inventory'], check: 'craft an item and verify the materials consumed' },
  building: { requires: ['map', 'inventory'], check: 'place a building and reject overlapping placement' },
  economy: { requires: ['inventory'], check: 'complete a trade and verify the balance and stock' },
  world: { requires: [], check: 'advance the world clock and verify a scheduled change' },
  deckbuilder: { requires: [], template: 'phaser3-vite' },
  'tower-defense': { requires: [], template: 'phaser3-vite' },
  farming: { requires: [], template: 'phaser3-vite' },
  rpg: { requires: [], template: 'phaser3-vite' },
  tactics: { requires: [], template: 'phaser3-vite' },
  management: { requires: [], template: 'phaser3-vite' },
  exploration: { requires: [], template: 'threejs-vite' },
  racing: { requires: [], template: 'threejs-vite' },
  'survival-craft': { requires: ['crafting', 'building', 'world', 'persistence'], template: 'phaser3-vite' },
  platformer: { requires: ['controller', 'combat', 'enemy-ai', 'persistence'], template: 'phaser3-vite' },
  'action-rpg': {
    requires: ['controller', 'abilities', 'loot', 'enemy-ai', 'events', 'persistence', 'progression'],
    template: 'phaser3-vite',
  },
};

const helperIds = new Set<string>(GAME_HELPER_IDS);
const moduleIds = new Set<string>(GAME_MODULE_IDS);

export function isGameHelperId(value: string): value is GameHelperId {
  return helperIds.has(value);
}

/** Dependency-first, preserving request order between independent modules. */
export function resolveGameModules(ids: readonly string[], registry: ModuleRegistry = GAME_MODULE_REGISTRY): GameModuleId[] {
  const ordered = new Set<GameModuleId>();
  const pending = new Set<GameModuleId>();
  function visit(value: string) {
    if (!moduleIds.has(value)) throw new RangeError('Unknown game module: ' + value);
    const id = value as GameModuleId;
    if (ordered.has(id)) return;
    if (pending.has(id)) throw new RangeError('Game module dependency cycle: ' + [...pending, id].join(' → '));
    pending.add(id);
    for (const dependency of registry[id].requires) visit(dependency);
    pending.delete(id);
    ordered.add(id);
  }
  for (const id of ids) visit(id);
  return [...ordered];
}
