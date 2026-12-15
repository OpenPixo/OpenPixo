import { expect, it } from 'vitest';
import {
  GAME_HELPER_IDS, GAME_MODULE_IDS, GAME_MODULE_REGISTRY, gameStarterKit, gameStarterModules,
  planGameComposition, resolveGameModules, type GameHelperId,
} from '../src/api/game-composition.js';
import { GAME_COMBATS, GAME_GENRE_VALUES, GAME_PERSPECTIVES, GAME_PROGRESSIONS, GAME_WORLDS } from '../src/api/game-setup.js';

it('orders transitive dependencies once and rejects cycles and unknown file names', () => {
  const ids = ['quests', 'runs', 'map', 'events', 'runs'];
  expect(resolveGameModules(ids)).toEqual(['events', 'inventory', 'quests', 'map', 'dungeon', 'progression', 'persistence', 'runs']);
  expect(resolveGameModules([])).toEqual([]);
  for (const name of ['constructor', '__proto__', '../equipment', 'loot.ts', '']) {
    expect(() => resolveGameModules([name])).toThrow(/unknown game module/i);
  }
  expect(() => resolveGameModules(['runs'], {
    ...GAME_MODULE_REGISTRY, map: { ...GAME_MODULE_REGISTRY.map, requires: ['dungeon'] },
  })).toThrow(/cycle.*dungeon.*map.*dungeon/i);
});

it('keeps the registry complete and every helper independent of the chosen starter', () => {
  expect(new Set(Object.keys(GAME_MODULE_REGISTRY))).toEqual(new Set(GAME_MODULE_IDS));
  const helpers = new Set<string>(GAME_HELPER_IDS);
  for (const id of GAME_MODULE_IDS) {
    const modules = resolveGameModules([id]);
    expect(modules.at(-1)).toBe(id);
    for (const [index, name] of modules.entries()) {
      for (const dep of GAME_MODULE_REGISTRY[name].requires) {
        expect(helpers.has(dep)).toBe(true);
        expect(modules.slice(0, index)).toContain(dep);
      }
    }
  }
  const setup = { modules: [...GAME_HELPER_IDS] };
  for (const id of ['threejs-vite', 'phaser3-vite']) {
    expect(new Set(gameStarterModules(id, setup))).toEqual(helpers);
  }
  expect(gameStarterModules('godot4-3d', setup)).toEqual([]);
  for (const name of ['action-rpg', 'racing', '../loot']) {
    expect(() => gameStarterModules('threejs-vite', { modules: [name as GameHelperId] })).toThrow(/helper ID/);
  }
});

it('adds extra helpers without replacing a compatible kit or repeating shared checks', () => {
  const setup = {
    genre: 'management', modules: ['crafting', 'building', 'persistence'] as GameHelperId[],
    architecture: { progression: 'persistent' as const },
  };
  const plan = planGameComposition(setup);
  expect(plan.modules).toEqual(['inventory', 'crafting', 'map', 'building', 'persistence', 'management']);
  expect(plan.modules).toEqual(gameStarterModules('phaser3-vite', setup));
  expect(plan.checks.join(' ')).toMatch(/craft an item.*place a building/);
  expect(plan.checks.filter(check => check.includes('reload'))).toHaveLength(1);
});

it.each(['action-rpg', 'hack-slash', 'roguelike'] as const)('installs a compatible %s action loop with its helpers', genre => {
  for (const perspective of ['top-down-2d', 'isometric-2d'] as const) {
    const setup = {
      genre: GAME_GENRE_VALUES[genre], perspective, architecture: { world: 'dungeon', combat: 'active', progression: 'loot' },
    } as const;
    const modules = gameStarterModules('phaser3-vite', setup);
    expect(modules).toEqual(planGameComposition(setup).modules);
    expect(modules.at(-1)).toBe('action-rpg');
    expect(modules).toEqual(expect.arrayContaining(['controller', 'combat', 'status', 'abilities', 'inventory',
      'equipment', 'loot', 'enemy-ai', 'map', 'events', 'persistence', 'progression']));
    expect(modules.includes('runs')).toBe(genre === 'roguelike');
    expect(modules.includes('dungeon')).toBe(genre === 'roguelike');
    expect(gameStarterModules('threejs-vite', setup)).toEqual(['map', 'combat', 'equipment']);
    expect(gameStarterModules('phaser3-vite', { ...setup, modules: ['runs'] })).toContain('runs');
  }
  for (const conflict of [
    { perspective: 'side-2d' }, { perspective: 'first-person-3d' }, { architecture: { combat: 'auto' } },
    { architecture: { combat: 'turn-based' } }, { architecture: { progression: 'none' } }, { architecture: { world: 'board' } },
  ] as const) {
    const setup = { genre, ...conflict };
    expect(gameStarterKit('phaser3-vite', setup)).toBeUndefined();
    expect(planGameComposition(setup).modules).not.toContain('action-rpg');
    expect(planGameComposition(setup).checks.join(' ')).not.toContain('gameplay sequence');
  }
});

it.each([
  ['city-builder', 'building'], ['automation', 'crafting'], ['idle', 'economy'],
] as const)('provides %s helpers on either web engine without forcing a kit', (genre, helper) => {
  const setup = { genre: GAME_GENRE_VALUES[genre] };
  const { modules } = planGameComposition(setup);
  expect(modules).toContain(helper);
  expect(modules).toContain('world');
  for (const id of ['threejs-vite', 'phaser3-vite']) {
    expect(gameStarterKit(id, setup)).toBeUndefined();
    expect(gameStarterModules(id, setup)).toEqual(modules);
  }
});

it('checks the added upgrade step for an action kit with opt-in runs', () => {
  const setup = { genre: 'action-rpg', perspective: 'isometric-2d' } as const;
  const plain = planGameComposition(setup);
  expect(plain.checks.at(-1)).toMatch(/move → cast → collect → equip → exit$/);
  const withRuns = planGameComposition({ ...setup, modules: ['runs'] });
  expect(withRuns.checks.at(-1)).toMatch(/exit → upgrade$/);
  expect(withRuns).toEqual(planGameComposition({ ...setup, genre: 'roguelike' }));
});

it('composes explicit systems in stable order and checks each observable outcome', () => {
  const setup = {
    perspective: 'isometric-2d', architecture: { world: 'rooms', combat: 'active', progression: 'loot' },
  } as const;
  const plan = planGameComposition(setup);
  expect(plan.modules).toEqual(['map', 'combat', 'equipment']);
  expect(plan.checks.join(' ')).toMatch(/depth.*room.*trigger an action.*equip a drop/);
  expect(planGameComposition(setup)).toEqual(plan);
});

it('selects the camp board or side action only when the requested architecture fits', () => {
  const camp = { genre: GAME_GENRE_VALUES['survival-craft'], perspective: 'isometric-2d' } as const;
  const side = { genre: 'platformer', perspective: 'side-2d' } as const;
  const helpers = ['inventory', 'crafting', 'map', 'building', 'world', 'persistence'];
  expect(gameStarterModules('phaser3-vite', camp)).toEqual([...helpers, 'survival-craft']);
  expect(gameStarterModules('threejs-vite', { genre: 'survival-craft' })).toEqual(helpers);
  expect(gameStarterModules('phaser3-vite', { ...camp, perspective: 'side-2d' })).toEqual(helpers);
  expect(gameStarterKit('phaser3-vite', { ...camp, architecture: { combat: 'active' } })).toBeUndefined();
  expect(gameStarterModules('phaser3-vite', side)).toEqual(['controller', 'combat', 'map', 'enemy-ai', 'persistence', 'platformer']);
  expect(gameStarterKit('phaser3-vite', { ...side, architecture: { combat: 'none' } })).toBeUndefined();
  expect(gameStarterKit('phaser3-vite', { ...side, perspective: 'top-down-2d' })).toBeUndefined();
  for (const setup of [camp, side]) {
    expect(planGameComposition(setup).modules).toEqual(gameStarterModules('phaser3-vite', setup));
    expect(gameStarterKit('threejs-vite', setup)).toBeUndefined();
    expect(gameStarterKit('godot4-2d', setup)).toBeUndefined();
  }
});

it('ignores free text and leaves unspecified gameplay systems open', () => {
  const blank = { modules: [], checks: [] };
  expect(planGameComposition({})).toEqual(blank);
  const survivors = planGameComposition({ genre: 'survivors', pitch: 'loot and combat', architecture: {} });
  expect(survivors.modules).toEqual([]);
  expect(survivors.checks.join(' ')).toMatch(/start.*kill.*upgrade.*next-wave/);
  for (const genre of ['../../management', 'a deckbuilder with farming', 'constructor', '__proto__']) {
    expect(planGameComposition({ genre, pitch: 'racing', notes: 'farming' })).toEqual(blank);
  }
  expect(planGameComposition({ architecture: { combat: 'none', progression: 'none' } })).toEqual(blank);
  for (const perspective of GAME_PERSPECTIVES) {
    const plan = planGameComposition({ perspective });
    expect(plan.modules).toEqual(['first-person-3d', 'third-person-3d'].includes(perspective) ? ['exploration'] : []);
    expect(plan.checks.length).toBeGreaterThan(0);
  }
});

it.each([
  ['deckbuilder', 'deckbuilder'],
  ['tower-defense', 'tower-defense'],
  ['life-sim', 'farming'],
  ['turn-based-rpg', 'rpg'],
  ['tactics', 'tactics'],
  ['management', 'management'],
  ['racing', 'racing'],
] as const)('selects the %s helper by preset id and stored wizard value', (genre, module) => {
  for (const value of [genre, GAME_GENRE_VALUES[genre], GAME_GENRE_VALUES[genre].toUpperCase()]) {
    const setup = { genre: value };
    expect(planGameComposition(setup).modules).toEqual([module]);
    const spatial = module === 'racing';
    expect(gameStarterModules('threejs-vite', setup)).toEqual(spatial ? [module] : []);
    expect(gameStarterModules('phaser3-vite', setup)).toEqual(spatial ? [] : [module]);
    expect(gameStarterModules('godot4-2d', setup)).toEqual([]);
    expect(gameStarterModules('phaser3-survivors', setup)).toEqual([]);
  }
});

it('adds compatible genre helpers after explicit systems and keeps camera roles distinct', () => {
  expect(gameStarterModules('phaser3-vite', {
    genre: 'tactics', perspective: 'isometric-2d', architecture: { world: 'board', combat: 'turn-based', progression: 'loot' },
  })).toEqual(['map', 'combat', 'equipment', 'tactics']);
  expect(gameStarterModules('threejs-vite', { genre: 'horror', perspective: 'first-person-3d' })).toEqual(['exploration']);
  expect(gameStarterModules('threejs-vite', { genre: 'racing', perspective: 'third-person-3d' })).toEqual(['racing']);
  expect(gameStarterModules('threejs-vite', {
    genre: 'management', perspective: 'third-person-3d', architecture: { world: 'board' },
  })).toEqual(['map']);
  expect(gameStarterModules('threejs-vite', { genre: 'horror' })).toEqual(['exploration']);
  expect(gameStarterModules('threejs-vite', { genre: 'exploration' })).toEqual(['exploration']);
});

it('leaves contradicting genre helpers out and preserves the requested architecture', () => {
  for (const genre of ['tower-defense', 'turn-based-rpg', 'tactics']) {
    expect(gameStarterModules('phaser3-vite', { genre, architecture: { combat: 'none' } })).toEqual([]);
    expect(gameStarterModules('phaser3-vite', { genre, architecture: { combat: 'active' } })).toEqual(['combat']);
  }
  expect(gameStarterModules('threejs-vite', {
    perspective: 'first-person-3d', architecture: { world: 'scenes', combat: 'none' },
  })).toEqual([]);
  expect(gameStarterModules('phaser3-vite', { genre: 'tower-defense', architecture: { progression: 'none' } })).toEqual([]);
  expect(gameStarterModules('phaser3-vite', { genre: 'life-sim', architecture: { combat: 'active' } })).toEqual(['combat']);
  expect(gameStarterModules('phaser3-vite', { genre: 'tactics', architecture: { world: 'dungeon' } })).toEqual(['map']);
  expect(gameStarterModules('threejs-vite', { genre: 'racing', architecture: { world: 'scenes' } })).toEqual([]);
  expect(gameStarterModules('phaser3-vite', { genre: 'deckbuilder', perspective: 'side-2d' })).toEqual([]);
});

it('uses the same ordered state checkpoints as the assertion runner and never suggests a conflicting loop', () => {
  const farm = planGameComposition({ genre: 'farming simulator' });
  expect(farm.modules).toEqual(['farming']);
  expect(farm.checks).toEqual(['verify the gameplay sequence plant → sleep → harvest → sell → save → reset → reload']);
  const tactics = planGameComposition({ genre: 'tactics', architecture: { combat: 'none', world: 'board' } });
  expect(tactics.checks.join(' ')).not.toMatch(/turn|enemy/);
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
    const wanted: Partial<Record<(typeof GAME_MODULE_IDS)[number], boolean>> = {
      map: ['rooms', 'dungeon', 'board'].includes(world),
      combat: combat !== 'none',
      equipment: progression === 'loot',
      progression: progression === 'run-upgrades',
    };
    expect(modules).toEqual(GAME_MODULE_IDS.filter(id => wanted[id]));
  }
});
