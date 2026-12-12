import { expect, it } from 'vitest';
import { GAME_GENRE_VALUES, gameGenreId, gameTemplateConflicts, gameTemplateMatchesSetup, parseGameProjectSetup } from '../src/api/game-setup.js';

it('describes all conflicting axes in stable order, keeping unspecified choices flexible', () => {
  const kit = { perspectives: ['top-down-2d'], architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' } } as const;
  const setup = { perspective: 'isometric-2d', architecture: { combat: 'active', progression: 'loot' } } as const;
  expect(gameTemplateConflicts(kit, setup)).toEqual([
    { field: 'perspective', requested: 'isometric-2d', supported: ['top-down-2d'] },
    { field: 'combat', requested: 'active', supported: ['auto'] },
    { field: 'progression', requested: 'loot', supported: ['run-upgrades'] },
  ]);
  expect(gameTemplateConflicts(kit, { architecture: { world: 'rooms' } })[0]?.field).toBe('world');
  expect(gameTemplateConflicts({}, setup)).toEqual([]);
  expect(gameTemplateConflicts(kit, undefined)).toEqual([]);
});

it('uses only known legacy dimensions when explicit camera metadata is absent', () => {
  const setup = { perspective: 'isometric-3d' } as const;
  expect(gameTemplateMatchesSetup({ name: 'Generic · 2D' }, setup)).toBe(false);
  expect(gameTemplateMatchesSetup({ engine: 'phaser' }, setup)).toBe(false);
  expect(gameTemplateMatchesSetup({ engine: 'godot' }, setup)).toBe(true);
  expect(gameTemplateMatchesSetup({ engine: 'threejs' }, { perspective: 'isometric-2d' })).toBe(false);
  expect(gameTemplateMatchesSetup({ name: 'Legacy · 2D', perspectives: ['isometric-3d'] }, setup)).toBe(true);
  expect(gameTemplateMatchesSetup({ name: 'Legacy · 2D' }, { perspective: 'hd-2d' })).toBe(true);
});

it('keeps architecture choices optional, precise and independent of the genre', () => {
  const setup = { perspective: 'isometric-3d', architecture: { world: 'rooms', combat: 'active', progression: 'loot' } };
  expect(parseGameProjectSetup(setup)).toEqual({ ok: true, setup });
  expect(parseGameProjectSetup({ architecture: {} })).toEqual({ ok: true, setup: {} });
  for (const architecture of [{ world: 'indoor' }, { combat: 'roguelike' }, { progression: 'unlimited' }, { other: 'none' }]) {
    expect(parseGameProjectSetup({ architecture }).ok).toBe(false);
  }
});

it('accepts additive game helpers and rejects raw starter names and paths', () => {
  expect(parseGameProjectSetup({ modules: [] })).toEqual({ ok: true, setup: {} });
  expect(parseGameProjectSetup({ modules: ['loot', 'inventory', 'loot'] })).toEqual({
    ok: true, setup: { modules: ['loot', 'inventory'] },
  });
  for (const modules of ['abilities', ['rpg'], ['action-rpg'], ['../controller'], ['__proto__'], ['combat', 1]]) {
    expect(parseGameProjectSetup({ modules }).ok).toBe(false);
  }
});

it('rejects a wrong camera or gameplay system, keeping plain starters and partial setups usable', () => {
  const kit = { perspectives: ['isometric-2d'], architecture: { world: 'rooms', combat: 'active', progression: 'loot' } } as const;
  expect(gameTemplateMatchesSetup(kit, { perspective: 'top-down-2d' })).toBe(false);
  expect(gameTemplateMatchesSetup(kit, { perspective: 'isometric-3d' })).toBe(false);
  expect(gameTemplateMatchesSetup(kit, { perspective: 'isometric-2d', architecture: { combat: 'active' } })).toBe(true);
  expect(gameTemplateMatchesSetup(kit, { architecture: { world: 'dungeon' } })).toBe(false);
  expect(gameTemplateMatchesSetup(kit, { architecture: { progression: 'none' } })).toBe(false);
  expect(gameTemplateMatchesSetup(kit, { architecture: { combat: 'auto' } })).toBe(false);
  expect(gameTemplateMatchesSetup(kit, null)).toBe(true);
  expect(gameTemplateMatchesSetup({}, { perspective: 'ui-2d', architecture: { world: 'board' } })).toBe(true);
});

it('recognizes exact preset ids, saved values and whole genre names, without interpreting the pitch', () => {
  for (const [id, value] of Object.entries(GAME_GENRE_VALUES)) {
    expect(gameGenreId(value)).toBe(id);
    expect(gameGenreId(id)).toBe(id);
  }
  expect(gameGenreId('  action RPG ')).toBe('action-rpg');
  expect(gameGenreId(' Farming simulator ')).toBe('life-sim');
  expect(gameGenreId('tactical RPG')).toBe('tactics');
  expect(gameGenreId('Management Simulator')).toBe('management');
  expect(gameGenreId('turn based RPG')).toBe('turn-based-rpg');
  expect(gameGenreId('action RPG with farming')).toBeUndefined();
  expect(gameGenreId('constructor')).toBeUndefined();
});
