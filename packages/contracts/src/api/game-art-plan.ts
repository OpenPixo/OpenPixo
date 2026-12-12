import {
  gameGenreId,
  type GameCombat,
  type GamePerspective,
  type GameProgression,
  type GameProjectSetup,
  type GameWorld,
} from './game-setup.js';

/** Suggestions for the approved scope. No jobs, prices or free-form project text. */
export interface GameArtPlan {
  assets: string[];
  animations: string[];
  checks: string[];
}

// Camera constraints still apply when a board or a story replaces character movement.
const views: Record<GamePerspective, { asset: string; motion: string; check: string }> = {
  'side-2d': {
    asset: 'Side profiles and scenery layers at one pixel scale.',
    motion: 'Left and right travel with a fixed ground pivot.',
    check: 'Check baseline alignment and visible edges as layers overlap.',
  },
  'top-down-2d': {
    asset: 'Overhead sprites and terrain at one pitch and scale.',
    motion: 'Idle and movement loops for each supported facing, sharing a contact pivot.',
    check: 'Check silhouettes from above and depth order near tall props.',
  },
  'isometric-2d': {
    asset: 'Diamond tiles and props matching the projected grid angle and scale.',
    motion: 'Idle and travel frames for each supported direction with consistent ground contact.',
    check: 'Check pivot alignment at tile corners and depth order at overlaps.',
  },
  'ui-2d': {
    asset: 'Resizable panels, icons and distinct control states with room for text.',
    motion: 'Focus, press and confirmation transitions.',
    check: 'Check label fit, contrast and focus visibility at the smallest target size.',
  },
  'hd-2d': {
    asset: 'Sprite planes and 3D scenery with a consistent pixels-per-unit scale.',
    motion: 'Directional sprite loops anchored at a shared ground pivot.',
    check: 'Check sprite edges, shadows and depth intersections under scene lighting.',
  },
  'first-person-3d': {
    asset: 'Eye-level surfaces, close-up materials and interactable silhouettes at world scale.',
    motion: 'In-view interaction and return poses with a stable horizon.',
    check: 'Check near-camera clipping and visibility at the target field of view.',
  },
  'third-person-3d': {
    asset: 'Models with readable rear and side silhouettes at follow distance.',
    motion: 'Idle, travel and turn blends with consistent root and foot contact.',
    check: 'Check camera clearance and foreground occlusion during turns.',
  },
  'top-down-3d': {
    asset: 'Overhead meshes and ground markings legible across zoom levels.',
    motion: 'Turns and movement readable from above.',
    check: 'Check silhouettes and scale at the farthest camera distance.',
  },
  'isometric-3d': {
    asset: 'Modular meshes with matching footprints and scale at the angled orthographic view.',
    motion: 'Facing changes and ground contact visible from the fixed angle.',
    check: 'Check occlusion behind tall geometry and alignment of shadows with bases.',
  },
};

const environments: Record<GameWorld, string> = {
  arena: 'Arena boundaries and landmarks distinct from moving elements.',
  rooms: 'Reusable room sections with matching entrances and exits.',
  dungeon: 'Dungeon floor, wall, corner and junction pieces on one grid.',
  'open-world': 'Terrain transitions and landmarks readable at multiple distances.',
  board: 'Board cells, pieces and distinguishable selection states.',
  scenes: 'Scene backgrounds, speaker portraits and dialogue layouts.',
};

const combatCues: Record<Exclude<GameCombat, 'none'>, string> = {
  auto: 'Automatic action and impact cues distinguishable in crowds.',
  active: 'Action anticipation, impact and recovery timed to player input.',
  'turn-based': 'Turn handoff, target selection and resolution cues.',
};

const progressionCues: Record<Exclude<GameProgression, 'none'>, [asset: string, motion: string]> = {
  loot: ['Loot icons and equipped states.', 'Pickup and equipment change feedback.'],
  persistent: ['Locked and unlocked progress markers.', 'Unlock transitions with a stable final state.'],
  'run-upgrades': ['Upgrade choices and current rank indicators.', 'Upgrade confirmation and reset cues.'],
  story: ['Choice states and story milestones.', 'Choice confirmation and consequence reveals.'],
};

export function planGameArt(setup: GameProjectSetup): GameArtPlan {
  const { world, combat, progression } = setup.architecture ?? {};
  const genre = gameGenreId(setup.genre);
  const layout = world ?? (genre === 'visual-novel' ? 'scenes' : genre === 'tactics' ? 'board' : undefined);
  const view = setup.perspective && views[setup.perspective];
  const plan: GameArtPlan = { assets: [], animations: [], checks: [] };

  if (view) {
    plan.assets.push(view.asset);
    plan.checks.push(view.check);
  }
  if (layout) plan.assets.push(environments[layout]);
  if (layout === 'board') {
    plan.animations.push('Cell selection, move preview and placement feedback.');
    plan.checks.push('Check highlighted cells against input targets at the board edges.');
  } else if (layout === 'scenes') {
    plan.animations.push('Expression changes and scene transitions.');
    plan.checks.push('Keep speaker placement stable and text clear of portraits.');
  } else {
    if (view) plan.animations.push(view.motion);
    if ((genre === 'platformer' || genre === 'metroidvania') && setup.perspective !== 'ui-2d') {
      plan.animations.push('Takeoff, jump apex, fall and landing poses.');
    }
  }
  if (combat && combat !== 'none') plan.animations.push(combatCues[combat]);
  if (progression && progression !== 'none') {
    const [asset, motion] = progressionCues[progression];
    plan.assets.push(asset);
    plan.animations.push(motion);
  }
  return plan;
}
