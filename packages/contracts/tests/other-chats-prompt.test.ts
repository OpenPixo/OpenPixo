import { describe, expect, it } from 'vitest';
import { renderOtherChatsTurnNote, type OtherChatWork } from '../src/prompts/other-chats';

const enemies: OtherChatWork = { title: 'Enemies', request: 'Add three kinds of enemies', files: ['src/enemy.ts', 'src/waves.ts'] };

describe('what an agent hears about the other chats of the game', () => {
  it('is what each was there for and which files it changed', () => {
    const note = renderOtherChatsTurnNote([enemies, { title: null, request: '', files: ['src/rain.ts'] }]);
    expect(note).toContain('while this message waited:\n- "Enemies", where the user asked: "Add three kinds of enemies". Changed: `src/enemy.ts`, `src/waves.ts`.\n- A chat without a title. Changed: `src/rain.ts`.');
    expect(note).toContain('Read those files again');
    expect(note).not.toContain('while you answer');
  });

  it('is nothing when there is no news', () => {
    expect(renderOtherChatsTurnNote([])).toBe('');
  });

  it('says so when one is still at it', () => {
    const note = renderOtherChatsTurnNote([{ ...enemies, files: [], underWay: true }]);
    expect(note).toContain('while you answer:\n- "Enemies", where the user asked: "Add three kinds of enemies". It has reported no changed file yet.');
    expect(note).toContain('not finished');
    expect(note).not.toContain('Read those files again');
  });

  it('keeps a long list of files short', () => {
    const files = Array.from({ length: 25 }, (_, index) => `art/${index}.png`);
    const note = renderOtherChatsTurnNote([{ ...enemies, files }]);
    expect(note).toContain('`art/19.png` and 5 more.');
    expect(note).not.toContain('art/20.png');
  });
});
