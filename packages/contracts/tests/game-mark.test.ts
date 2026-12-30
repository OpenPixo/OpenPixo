import { describe, expect, it } from 'vitest';
import { gameMarkFileName, gameMarkNote } from '../src/api/game-mark.js';

const at = new Date(2026, 11, 3, 9, 5, 7);

describe('the name of a picture of the game', () => {
  it('says whether the user drew on it', () => {
    expect([gameMarkFileName(true, at), gameMarkFileName(false, at)]).toEqual(['marked-game-20261203-090507.png', 'shown-game-20261203-090507.png']);
    expect(gameMarkNote(gameMarkFileName(true, at))).toContain('red line');
    expect(gameMarkNote(gameMarkFileName(false, at))).toBe('the game as the user saw it.');
  });

  it('is known wherever the file lies, and with the number of a name that was taken', () => {
    for (const file of ['shots/marked-game-20261203-090507.png', 'shots\\marked-game-20261203-090507-2.png']) expect(gameMarkNote(file), file).toContain('red line');
  });

  it('is no other file', () => {
    for (const file of ['marked-game.png', 'my-marked-game-20261203-090507.png', 'marked-game-20261203-090507.png.txt', 'marked-game-20261203-090507/hero.png']) expect(gameMarkNote(file), file).toBeNull();
  });
});
