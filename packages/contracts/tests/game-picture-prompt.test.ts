import { expect, it } from 'vitest';
import { renderGamePictureBuildRules } from '../src/prompts/game-picture.js';
import { renderGamePlanBlock } from '../src/prompts/openpixo-game.js';
import type { EngineProfile } from '../src/index.js';

const profile = (engine: string) => ({ engine, commands: {}, evidence: [], tools: [] }) as unknown as EngineProfile;
const block = (status: 'drafting' | 'approved', engine: string, templateId: string) => renderGamePlanBlock({ status } as never, profile(engine), true, null, null, true, { templateId });

it('names the guide and the command where a flat game is built, and counts the edits in its plan', () => {
  for (const [engine, starter] of [['phaser', 'phaser3-vite'], ['godot', 'godot4-2d']] as const) {
    const build = block('approved', engine, starter);
    expect(build).toContain('`references/picture-parts.md`');
    expect(build).toMatch(/In a 2D Phaser or Godot game[^\n]+game picture <screen>[^\n]+in Godot a scene that opens as the picture/u);
    expect(build).toContain('game map <name> --over <picture>');
    expect(block('drafting', engine, starter)).toMatch(/2D Phaser or Godot game[^\n]+5 to 14 picture edits/u);
  }
});

it('leaves a 3D game without a word of it', () => {
  for (const status of ['approved', 'drafting'] as const) expect(block(status, 'threejs', 'threejs-vite')).not.toMatch(/game picture|picture edits|--over/u);
  expect(renderGamePictureBuildRules('pixo', false).join('\n')).toContain('screen breakdown');
});

it('orders no style samples when the user gave the picture the game should look like', () => {
  const plan = block('drafting', 'phaser', 'phaser3-vite');
  expect(plan).toContain('that picture is the look. Make no samples');
  expect(plan).toContain('**Look**');
  expect(plan.indexOf('that picture is the look')).toBeGreaterThan(plan.indexOf('**Look**'));
  expect(plan.indexOf('that picture is the look')).toBeLessThan(plan.indexOf('**Engine**'));
  expect(block('approved', 'phaser', 'phaser3-vite')).toContain('When the look is a picture the user gave, make no samples');
});

it('looks at a given picture as a screen in play before the plan, and tells the user what changes', () => {
  const plan = block('drafting', 'godot', 'godot4-2d');
  expect(plan).toMatch(/not always one that can be played[^\n]+what does it then cover[^\n]+keep its look[^\n]+above the notes, one line for each change/u);
  expect(block('approved', 'godot', 'godot4-2d')).not.toContain('not always one that can be played');
});
