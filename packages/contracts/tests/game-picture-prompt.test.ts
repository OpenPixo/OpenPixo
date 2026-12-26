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
  expect(block('drafting', 'phaser', 'phaser3-vite')).toContain('5 to 14 picture edits');
});

it('leaves a 3D game without a word of it', () => {
  for (const status of ['approved', 'drafting'] as const) expect(block(status, 'threejs', 'threejs-vite')).not.toMatch(/game picture|picture edits/u);
  expect(renderGamePictureBuildRules('pixo', false).join('\n')).toContain('screen breakdown');
});
