// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { QuestionForm } from '../../src/artifacts/question-form';
import { QuestionFormView } from '../../src/components/QuestionForm';

afterEach(cleanup);

const options = ['Bunnies', 'Hedgehogs', 'Foxes'].map((name) => ({ label: name, value: name }));
const ask = (question: Partial<QuestionForm['questions'][number]>) => {
  const form = { id: 'visitors', title: 'Who comes?', questions: [{ id: 'who', label: 'Who would you love to meet?', type: 'checkbox', options, ...question }] } as QuestionForm;
  return render(<QuestionFormView form={form} interactive onSubmit={() => {}} />).container.querySelector('.qf-label')!.textContent;
};

// 2026-12-31: one answer and several look the same, round marks either way, so a first-time user picked one and went on.
describe('a question that takes several answers', () => {
  it('says so beside the question, with the limit when there is one', () => {
    expect(ask({})).toContain('pick any');
    cleanup();
    expect(ask({ maxSelections: 2 })).toContain('up to 2');
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0);
  });

  it('stays quiet where one answer is all there is', () => {
    expect(ask({ type: 'radio' })).toBe('Who would you love to meet?');
    cleanup();
    expect(ask({ maxSelections: 1 })).toBe('Who would you love to meet?');
  });
});
