import { expect, it } from 'vitest';
import { composeOpenPixoGamePrompt, type GameProjectPromptInput } from '../src/prompts/openpixo-game.js';

const game: GameProjectPromptInput = { baseDir: 'C:/game', gamePlan: { status: 'approved', approvedPlan: '## Stages\n\nStage 1: The gate' } };
const lines = (prompt: string) => prompt.split('\n').filter(line => line.includes(' font add <style>'));

it.each([['the lean rules', true], ['the detailed rules', false]])('names the font command once in %s, before an agent downloads one by itself', (_name, lean) => {
  // 堕天 (2026-12-29) stopped for a download the user could not judge, the third build in a row.
  const [rule, ...more] = lines(composeOpenPixoGamePrompt({ ...game, lean }));
  expect(more).toEqual([]);
  expect(rule).toContain('"$PIXO_NODE_BIN" "$PIXO_BIN" font add <style> --text');
  expect(rule).toMatch(/The user is not asked/u);
  // English games need a font as much: the same command, and the words choose.
  expect(rule).toMatch(/words decide between a Chinese font .+ and an English one/u);
  expect(rule).toMatch(/Do not download a font with a command of your own/u);
  expect(rule).toContain('`references/fonts.md` of the `game-ui-hud` skill');
  expect(rule).not.toMatch(/signed (in|out)/iu);
});

it('leaves it out where nothing can be added: while planning, in a review and without tools', () => {
  for (const lean of [true, false]) {
    expect(lines(composeOpenPixoGamePrompt({ baseDir: 'C:/game', lean, gamePlan: { status: 'planning' } }))).toEqual([]);
    expect(lines(composeOpenPixoGamePrompt({ ...game, lean, streamFormat: 'plain' }))).toEqual([]);
  }
});
