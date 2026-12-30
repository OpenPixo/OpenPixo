/** One question, one card, also when the agent asks it twice in one reply. */
import { describe, expect, it } from 'vitest';
import { parseFormAnswers } from '../src/artifacts/pixo-card.js';
import { formatFormAnswers, keepLastQuestionForms } from '../src/artifacts/question-form.js';

const card = (id: string, title: string) =>
  `<question-form id="${id}" title="${title}">{"questions":[{"id":"ok","type":"radio","label":"Make it?","options":["Yes","No"]}]}</question-form>`;

describe('a card asked again in one reply', () => {
  // Bench rounds r1 (boon-room, escape-run): the art card stood in the reply, a background command
  // ended, and the agent asked again below it with the same id.
  it('keeps the last one and all the text around both', () => {
    const [first, second] = keepLastQuestionForms([
      `The art of stage 1: a boat, a lake.\n${card('stage1-art-approval', 'One')}`,
      `The install is done.\n${card('Stage1-Art-Approval ', 'Two')}`,
    ]);
    expect(first).toBe('The art of stage 1: a boat, a lake.\n');
    expect(second).toBe(`The install is done.\n${card('Stage1-Art-Approval ', 'Two')}`);
    expect(keepLastQuestionForms([`${card('a', 'One')} again ${card('a', 'Two')}`])).toEqual([` again ${card('a', 'Two')}`]);
  });

  it('leaves the complete card while the second one is still being written', () => {
    const texts = [card('a', 'One'), card('a', 'Two').slice(0, 60)];
    expect(keepLastQuestionForms(texts)).toEqual(texts);
  });

  it('leaves different questions, and text without a card, as they are', () => {
    const texts = [card('a', 'One'), '', card('b', 'Two'), 'plain'];
    expect(keepLastQuestionForms(texts)).toEqual(texts);
  });
});

describe('a user who leaves the rest to the agent', () => {
  it('says so above the answers, where no reader takes it for one', () => {
    const form = { id: 'play', title: 'Play', questions: [{ id: 'goal', label: 'Goal', type: 'text' as const }, { id: 'size', label: 'Size', type: 'text' as const }] };
    const sent = formatFormAnswers(form, { goal: 'Fish until dark' }, 'Decide the rest for me.');
    expect(sent).toBe('[form answers — play]\nDecide the rest for me.\n- Goal: Fish until dark\n- Size: (skipped)');
    expect(parseFormAnswers(sent)).toEqual({ id: 'play', pairs: [{ label: 'Goal', value: 'Fish until dark' }] });
    expect(formatFormAnswers(form, {})).toBe('[form answers — play]\n- Goal: (skipped)\n- Size: (skipped)');
  });
});
