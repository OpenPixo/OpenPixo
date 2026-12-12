import type { GameCombat, GamePerspective, GameProgression, GameProjectSetup, GameWorld } from './game-setup.js';

/** Allowlisted helper names, in the order in which a new project receives them. */
export const GAME_MODULE_IDS = ['map', 'combat', 'equipment', 'progression'] as const;
export type GameModuleId = (typeof GAME_MODULE_IDS)[number];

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

/** Only explicit choices enable helpers. A requested check does not imply a helper exists for it. */
export function planGameComposition(setup: GameProjectSetup): GameCompositionPlan {
  const { world, combat, progression } = setup.architecture ?? {};
  const modules: GameModuleId[] = [];
  const checks: string[] = [];
  // Selection and scene changes need no assumption about a character or movement.
  if (setup.perspective && world !== 'board' && world !== 'scenes') checks.push(viewChecks[setup.perspective]);
  if (world) {
    if (world === 'rooms' || world === 'dungeon' || world === 'board') modules.push('map');
    checks.push(worldChecks[world]);
  }
  if (combat && combat !== 'none') {
    modules.push('combat');
    checks.push(combatChecks[combat]);
  }
  if (progression && progression !== 'none') {
    if (progression === 'loot') modules.push('equipment');
    if (progression === 'run-upgrades') modules.push('progression');
    checks.push(progressionChecks[progression]);
  }
  return { modules, checks };
}

export function gameStarterModules(templateId: string, setup?: Pick<GameProjectSetup, 'architecture'> | null): GameModuleId[] {
  if (!setup || (templateId !== 'phaser3-vite' && templateId !== 'threejs-vite')) return [];
  return planGameComposition(setup).modules;
}
