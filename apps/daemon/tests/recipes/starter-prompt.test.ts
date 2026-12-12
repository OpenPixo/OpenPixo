import path from 'node:path';
import { GAME_RECIPES_PROMPT_LIMIT, type GamePerspective, type ProjectMetadata } from '@openpixo/contracts';
import { expect, it } from 'vitest';
import { gameRecipePromptEntries } from '../../src/recipes/catalog.js';

const bundled = path.resolve(import.meta.dirname, '../../../../plugins/_official');
const phaser = { templateId: 'phaser3-vite', gamePlan: { status: 'approved', startedAt: 1 } } as const;
function starters(project: Pick<ProjectMetadata, 'templateId' | 'gameSetup' | 'gamePlan'>, engine = 'phaser') {
  return gameRecipePromptEntries(bundled, engine, 'en', project)
    .filter(entry => entry.category === 'starter').map(entry => entry.id);
}

it('fits matching starter references inside the recipe limit, retaining the top media presets and verification facts', () => {
  const entries = gameRecipePromptEntries(bundled, 'phaser', 'zh-CN', { ...phaser, gameSetup: { genre: 'deckbuilder' } });
  expect(entries).toHaveLength(GAME_RECIPES_PROMPT_LIMIT);
  expect(entries.filter(entry => entry.surface === 'code').map(entry => entry.id)).toEqual([
    'openpixo/starter-card-battler', 'openpixo/starter-deckbuilder-roguelite',
  ]);
  expect(entries.find(entry => entry.id === 'openpixo/starter-deckbuilder-roguelite'))
    .toMatchObject({ title: expect.stringMatching(/\p{Script=Han}/u), verified: false });
  const media = gameRecipePromptEntries(bundled, 'phaser', 'zh-CN');
  expect(entries.filter(entry => entry.surface !== 'code')).toEqual(media.slice(0, GAME_RECIPES_PROMPT_LIMIT - 2));
});

it.each([
  ['platformer', 'platformer'], ['shooter', 'topdown-shooter'], ['survivors-like (bullet heaven)', 'survivors'],
  ['roguelike', 'roguelike-dungeon'], ['tower defense', 'tower-defense'], ['farming and life sim', 'cozy-farm'],
  ['idle / incremental clicker', 'idle-incremental'], ['puzzle', 'match3'],
])('matches the stored setup genre "%s" on the plain Godot 2D starter', (genre, id) => {
  expect(starters({ ...phaser, templateId: 'godot4-2d', gameSetup: { genre } }, 'godot')).toEqual([`openpixo/starter-${id}`]);
});

it('offers the arena brief only when the camera and all selected systems fit', () => {
  const setup = { genre: 'survivors', perspective: 'top-down-2d',
    architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' } } as const;
  expect(starters({ ...phaser, gameSetup: setup })).toEqual(['openpixo/starter-survivors']);
  for (const mismatch of [
    { perspective: 'isometric-2d' }, { perspective: 'isometric-3d' },
    { architecture: { world: 'rooms' } }, { architecture: { combat: 'turn-based' } },
    { architecture: { combat: 'none' } }, { architecture: { progression: 'loot' } },
  ] as const) {
    expect(starters({ ...phaser, gameSetup: { ...setup, ...mismatch } }), JSON.stringify(mismatch)).toEqual([]);
  }
});

it('filters the two card briefs independently, including an explicit no-combat choice', () => {
  const gameSetup = { genre: 'deckbuilder', perspective: 'ui-2d' } as const;
  expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { combat: 'none' } } }))
    .toEqual(['openpixo/starter-deckbuilder-roguelite']);
  expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { combat: 'turn-based' } } }))
    .toEqual(['openpixo/starter-card-battler']);
  expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { world: 'open-world' } } })).toEqual([]);
});

it('keeps both dungeon time models and excludes incompatible combat and item progression', () => {
  const gameSetup = { genre: 'roguelike', perspective: 'top-down-2d' } as const;
  for (const combat of ['turn-based', 'active'] as const) {
    expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { world: 'dungeon', combat } } }))
      .toEqual(['openpixo/starter-roguelike-dungeon']);
  }
  expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { combat: 'none' } } })).toEqual([]);
  expect(starters({ ...phaser, gameSetup: { ...gameSetup, architecture: { progression: 'loot' } } })).toEqual([]);
});

it('keeps compatible grid references and distinguishes explicit systems from an omitted preference', () => {
  expect(starters({ ...phaser, gameSetup: { genre: 'life-sim', perspective: 'isometric-2d',
    architecture: { combat: 'none', progression: 'persistent' } } })).toEqual(['openpixo/starter-cozy-farm']);
  expect(starters({ ...phaser, gameSetup: { genre: 'tower-defense', architecture: { combat: 'none' } } })).toEqual([]);
  expect(starters({ ...phaser, gameSetup: { genre: 'idle', architecture: { progression: 'none' } } })).toEqual([]);
  expect(starters({ ...phaser, gameSetup: { genre: 'platformer', architecture: { combat: 'none' } } }))
    .toEqual(['openpixo/starter-platformer']);
  expect(starters({ ...phaser, gameSetup: { genre: 'shooter', perspective: 'isometric-2d' } })).toEqual([]);
});

it('ignores planning, existing games, kits, incompatible views and unrecognized genres', () => {
  const project = { ...phaser, gameSetup: { genre: 'shooter' } };
  expect(starters({ ...project, gamePlan: { status: 'planning', startedAt: 1 } })).toEqual([]);
  expect(starters({ templateId: project.templateId, gameSetup: project.gameSetup })).toEqual([]);
  expect(starters({ gameSetup: project.gameSetup, gamePlan: project.gamePlan })).toEqual([]);
  for (const templateId of ['phaser3-story', 'phaser3-survivors', 'phaser3-sample-platformer']) {
    expect(starters({ ...project, templateId }), templateId).toEqual([]);
  }
  expect(starters({ ...project, templateId: 'godot4-3d' }, 'godot')).toEqual([]);
  expect(starters(project, 'threejs')).toEqual([]);
  expect(starters(project, 'godot')).toEqual([]);
  for (const perspective of ['first-person-3d', 'top-down-3d', 'side-2d'] as GamePerspective[]) {
    expect(starters({ ...project, gameSetup: { genre: 'shooter', perspective } }), perspective).toEqual([]);
  }
  expect(starters({ ...phaser, gameSetup: { genre: 'arcade puzzle platformer', pitch: 'tower defense' } })).toEqual([]);
});
