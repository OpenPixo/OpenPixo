import { describe, expect, it } from 'vitest';
import { nameFromIdea } from '../../src/components/new-game/idea-name';

describe('the name of a game nobody titled', () => {
  it.each([
    ['我想要一个小猫在夜市里接小鱼干的游戏', '小猫在夜市里接小鱼干'],
    ['帮我做一款关于太空钓鱼的小游戏，要可爱', '太空钓鱼'],
    ['像素风塔防', '像素风塔防'],
    ['请给我做个三消游戏。要有道具。', '三消'],
    ['我想玩在海底经营一家很大很大的旅馆并且接待各种鱼类客人的游戏', '在海底经营一家很大很大的旅馆'],
    ['Make me a cozy fishing game.', 'Cozy fishing game'],
    ['I want to build a game about a cat catching fish at a night market', 'Cat catching fish at a night market'],
    ["I'd like a small game where you run a noodle shop in the rain with your grandmother", 'Run a noodle shop in the rain'],
    ['A 3D cozy floating-island builder', '3D cozy floating-island builder'],
  ])('%s → %s', (idea, name) => expect(nameFromIdea(idea)).toBe(name));

  it.each(['', '   ', '我想做一个游戏', 'Make me a game', '按附件里的设计文档来做', 'Build the game from the attached design.md'])('leaves "%s" without one', (idea) => {
    expect(nameFromIdea(idea)).toBe('');
  });
});
