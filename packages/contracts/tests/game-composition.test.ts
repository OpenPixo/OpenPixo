import { expect, it } from 'vitest';
import { GAME_MODULE_IDS, gameStarterModules, planGameComposition } from '../src/api/game-composition.js';
import { GAME_COMBATS, GAME_PERSPECTIVES, GAME_PROGRESSIONS, GAME_WORLDS } from '../src/api/game-setup.js';

it('composes explicit systems in stable order and checks each observable outcome', () => {
  const setup = {
    perspective: 'isometric-2d', architecture: { world: 'rooms', combat: 'active', progression: 'loot' },
  } as const;
  const plan = planGameComposition(setup);
  expect(plan.modules).toEqual(['map', 'combat', 'equipment']);
  expect(plan.checks.join(' ')).toMatch(/depth.*room.*trigger an action.*equip a drop/);
  expect(planGameComposition(setup)).toEqual(plan);
});

it('uses neither free text nor genre to install or suggest gameplay', () => {
  const blank = { modules: [], checks: [] };
  expect(planGameComposition({})).toEqual(blank);
  expect(planGameComposition({ genre: 'survivors', pitch: 'loot and combat', architecture: {} })).toEqual(blank);
  expect(planGameComposition({ architecture: { combat: 'none', progression: 'none' } })).toEqual(blank);
  for (const perspective of GAME_PERSPECTIVES) {
    const plan = planGameComposition({ perspective });
    expect(plan.modules).toEqual([]);
    expect(plan.checks.length).toBeGreaterThan(0);
  }
});

it('limits automatic installation to plain supported web templates', () => {
  const setup = { architecture: { world: 'dungeon', combat: 'turn-based', progression: 'run-upgrades' } } as const;
  for (const id of ['phaser3-vite', 'threejs-vite']) {
    expect(gameStarterModules(id, setup)).toEqual(['map', 'combat', 'progression']);
    expect(gameStarterModules(id, null)).toEqual([]);
    expect(gameStarterModules(id)).toEqual([]);
  }
  for (const id of ['phaser3-story', 'phaser3-survivors', 'godot4-2d', 'godot4-3d', '../phaser3-vite', 'other']) {
    expect(gameStarterModules(id, setup)).toEqual([]);
  }
});

it('respects noncombat board selection, story and persistent progress without assuming XP or a character', () => {
  const board = planGameComposition({
    perspective: 'isometric-3d', architecture: { world: 'board', combat: 'none', progression: 'persistent' },
  });
  expect(board.modules).toEqual(['map']);
  expect(board.checks.join(' ')).toMatch(/select.*save.*reload/);
  const story = planGameComposition({ perspective: 'ui-2d', architecture: { world: 'scenes', progression: 'story' } });
  expect(story.modules).toEqual([]);
  expect(story.checks.join(' ')).toContain('story');
  expect([...board.checks, ...story.checks].join(' ')).not.toMatch(/walk|attack|XP|defeat|enemy|equip|upgrade/);
});

it('chooses just the supported helpers across all declared system combinations', () => {
  for (const world of GAME_WORLDS) for (const combat of GAME_COMBATS) for (const progression of GAME_PROGRESSIONS) {
    const { modules } = planGameComposition({ architecture: { world, combat, progression } });
    const wanted = {
      map: ['rooms', 'dungeon', 'board'].includes(world),
      combat: combat !== 'none',
      equipment: progression === 'loot',
      progression: progression === 'run-upgrades',
    };
    expect(modules).toEqual(GAME_MODULE_IDS.filter(id => wanted[id]));
  }
});
