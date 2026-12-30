import { expect, it } from 'vitest';
import { renderGamePictureBuildRules } from '../src/prompts/game-picture.js';
import { renderGamePlanBlock } from '../src/prompts/openpixo-game.js';
import type { EngineProfile } from '../src/index.js';

const profile = (engine: string) => ({ engine, commands: {}, evidence: [], tools: [] }) as unknown as EngineProfile;
const block = (status: 'drafting' | 'approved', engine: string, templateId: string) => renderGamePlanBlock({ status } as never, profile(engine), true, null, null, true, { templateId });

it('names the guide and the command where a flat game is built, and counts the edits in its plan', () => {
  const build = block('approved', 'phaser', 'phaser3-vite');
  expect(build).toContain('`references/picture-parts.md`');
  expect(build).toContain('game picture <screen>');
  expect(build).toContain('game map <name> --over <picture>');
  expect(block('drafting', 'phaser', 'phaser3-vite')).toContain('5 to 14 picture edits');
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
