import { describe, expect, it } from 'vitest';
import { parseFormAnswers } from '../src/artifacts/pixo-card.js';
import { formatFormAnswers, formAnswersDisplayBody, isFormAnswersMessage, type QuestionForm } from '../src/artifacts/question-form.js';

const form: QuestionForm = {
  id: 'art-choice',
  title: 'Art',
  questions: [
    { id: 'style', label: '画风', type: 'radio', options: [{ label: '水彩', value: 'watercolor' }] },
    { id: 'note', label: 'Notes', type: 'text' },
  ],
};
const message = formatFormAnswers(form, { style: 'watercolor', note: '' });
const body = '- 画风: 水彩 [value: watercolor]\n- Notes: (skipped)';

describe('form answer routing, display and profile capture', () => {
  it('round trips the shared web and CLI answer format', () => {
    expect(message).toBe('[form answers — art-choice]\n' + body);
    expect(isFormAnswersMessage(message)).toBe(true);
    expect(formAnswersDisplayBody(message)).toBe(body);
    expect(parseFormAnswers(message)).toEqual({ id: form.id, pairs: [{ label: '画风', value: '水彩' }] });
  });

  it('keeps brackets or line breaks in a generated ID out of the answer body', () => {
    const generated = formatFormAnswers({ ...form, id: 'art]\n- other: hello' }, { style: 'watercolor' });
    expect(formAnswersDisplayBody(generated)).toBe(body);
  });

  it.each(['[FORM ANSWERS - art-choice]', '[form answers -- art-choice]', '[Form Answers: art-choice]', '[form answers for art-choice]', '[form answers]'])(
    'accepts historical header %s after blank lines with CRLF', header => {
      const text = ' \r\n  ' + header + '  \r\n' + body;
      expect(isFormAnswersMessage(text)).toBe(true);
      expect(formAnswersDisplayBody(text)).toBe(body);
      expect(parseFormAnswers(text)).toEqual({ id: header === '[form answers]' ? '' : form.id, pairs: [{ label: '画风', value: '水彩' }] });
    });

  it.each(['[form answers', '[form answers — ]', '[form answers — bad\nid]', '[form answers] plus prose',
    '[form answers tomorrow]', 'Example\n[form answers — art-choice]'])('leaves ordinary or malformed input visible: %s', header => {
    const text = header + '\n' + body;
    expect(isFormAnswersMessage(text)).toBe(false);
    expect(formAnswersDisplayBody(text)).toBe(text);
    expect(parseFormAnswers(text)).toBeNull();
  });
});
