import { expect, it } from 'vitest';
import { planGameArt } from '../src/api/game-art-plan.js';
import { GAME_PERSPECTIVES } from '../src/api/game-setup.js';

it('uses only structured art signals and never forwards project text', () => {
  expect(planGameArt({
    genre: 'custom story with combat', title: 'private', pitch: 'side-2d', art: { direction: 'fantasy' },
  })).toEqual({ assets: [], animations: [], checks: [] });
  const camera = { perspective: 'top-down-2d' } as const;
  const plan = planGameArt(camera);
  plan.assets.push('edited');
  expect(planGameArt({ ...camera, notes: 'private' }).assets).not.toContain('edited');
  expect(planGameArt({ ...camera, notes: 'private' })).toEqual(planGameArt(camera));
});

it.each(GAME_PERSPECTIVES)('plans visible assets, motion and a review check for %s', perspective => {
  const plan = planGameArt({ perspective });
  for (const items of [plan.assets, plan.animations, plan.checks]) {
    expect(items.length).toBeGreaterThan(0);
    expect(new Set(items).size).toBe(items.length);
  }
});

it('separates sprite alignment from 3D camera checks and includes requested systems', () => {
  const architecture = { world: 'rooms', combat: 'active', progression: 'loot' } as const;
  const flat = planGameArt({ perspective: 'isometric-2d', architecture });
  const spatial = planGameArt({ perspective: 'isometric-3d', architecture });
  expect(flat.assets.join(' ')).toMatch(/diamond/i);
  expect(flat.animations.join(' ')).toMatch(/direction|facing/i);
  expect(flat.checks.join(' ')).toMatch(/pivot/i);
  expect(spatial.assets.join(' ')).toMatch(/orthographic/i);
  expect(spatial.checks.join(' ')).toMatch(/occlusion|occlude/i);
  for (const { assets, animations, checks } of [flat, spatial]) {
    expect(assets.join(' ')).toMatch(/room/i);
    expect(assets.join(' ')).toMatch(/loot|equipment/i);
    expect(animations.join(' ')).toMatch(/action/i);
    expect([...assets, ...animations, ...checks].join(' ').length).toBeLessThan(950);
  }
});

it.each(GAME_PERSPECTIVES)('keeps board interaction in %s focused on cells even with a conflicting genre', perspective => {
  const plan = planGameArt({ perspective, genre: 'platformer', architecture: { world: 'board', combat: 'none', progression: 'none' } });
  const brief = JSON.stringify(plan);
  expect(brief).toMatch(/cell/);
  expect(plan.animations.join(' ')).toMatch(/select/i);
  expect(brief).not.toMatch(/walk|foot\b|feet|jump|combat|attack|hit |damage|loot|equip|run cycle/i);
});

it('adds only the explicitly selected combat and progression cues', () => {
  const base = { perspective: 'top-down-2d', genre: 'survivors' } as const;
  expect(planGameArt({ ...base, architecture: { combat: 'none', progression: 'none' } })).toEqual(planGameArt(base));
  const wave = planGameArt({ ...base, architecture: { combat: 'auto', progression: 'run-upgrades' } });
  expect(wave.animations.join(' ')).toMatch(/automatic/i);
  expect(wave.animations.join(' ')).toMatch(/reset/i);
  const saved = planGameArt({ ...base, architecture: { progression: 'persistent' } });
  expect(saved.assets.join(' ')).toMatch(/unlock/i);
  expect(saved.animations.join(' ')).not.toMatch(/reset|automatic/i);
});

it('distinguishes narrative, interface and explicit turn cues', () => {
  expect(planGameArt({ genre: 'visual novel' })).toEqual(planGameArt({ genre: 'visual-novel' }));
  expect(planGameArt({ genre: 'visual-novel' }).assets.join(' ')).toMatch(/portrait/i);
  const story = planGameArt({ perspective: 'top-down-2d', architecture: { world: 'scenes', progression: 'story' } });
  expect(story.animations.join(' ')).toMatch(/scene|expression/i);
  expect(JSON.stringify(story)).not.toMatch(/foot|walk|attack/i);
  const ui = planGameArt({ perspective: 'ui-2d', genre: 'platformer', architecture: { combat: 'turn-based' } });
  expect(ui.animations.join(' ')).toMatch(/turn/i);
  expect(JSON.stringify(ui)).not.toMatch(/jump|walk|foot/i);
});
