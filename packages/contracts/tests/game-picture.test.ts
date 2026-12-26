import { describe, expect, it } from 'vitest';
import { isGamePictureName, parseGamePictureList } from '../src/index.js';

const list = (over: object = {}, part: object = {}) => ({ picture: 'concept/hero.png', layers: [
  { name: 'words', remove: 'the number on the coin counter' }, { name: 'cast', parts: [{ id: 'hero', what: 'the knight at the left', does: 'player', ...part }] }], ...over });

describe('the list of what is in a picture', () => {
  it('takes layers of parts and one of live writing', () => {
    expect(parseGamePictureList(list())).toEqual(list());
    expect(parseGamePictureList(list({ beyond: true }, { walks: 'two legs', count: 3 }))).toMatchObject({ beyond: true });
  });

  it('says what is wrong in words that name the entry', () => {
    for (const [wrong, says] of [
      [null, /"picture" must name/u], [list({ picture: ' ' }), /"picture" must name/u], [list({ layers: [] }), /1 to 8 layers/u],
      [list({ layers: [{ name: 'words' }] }), /words: give "parts"/u], [list({ layers: [{ name: 'words', remove: 'all' }] }), /at least one part/u],
      [list({}, { id: '1st' }), /cast: "id"/u], [list({}, { what: '' }), /hero: say in "what"/u], [list({}, { does: 'boss' }), /hero: "does" can be player,/u],
      [list({}, { count: 0 }), /hero: "count"/u], [list({}, { with: 'horse' }), /hero: "with" names horse/u],
      [list({ layers: [{ name: 'a', parts: Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, what: 'a part' })) }] }), /a: at most 16 names/u],
      [list({ layers: ['a', 'b'].map(name => ({ name, parts: [{ id: 'coin', what: 'the coin' }] })) }), /coin: use each id once/u],
    ] as const) expect(() => parseGamePictureList(wrong)).toThrow(says);
  });

  it('names a picture so that it can be a folder and a screen', () => {
    for (const name of ['battle', 'level-2', 'win_big']) expect(isGamePictureName(name)).toBe(true);
    for (const name of ['', '2nd', '../x', 'a/b', 'a.b', 'a'.repeat(41)]) expect(isGamePictureName(name)).toBe(false);
  });
});
