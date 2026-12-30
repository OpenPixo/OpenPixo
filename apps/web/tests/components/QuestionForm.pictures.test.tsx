// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { splitOnQuestionForms } from '../../src/artifacts/question-form';
import { QuestionFormView } from '../../src/components/QuestionForm';

afterEach(cleanup);

const form = (options: unknown[]) => {
  const reply = `<question-form id="look" title="选一张画风">${JSON.stringify({ questions: [{ id: 'look', type: 'radio', label: '哪一张更像你想要的？', options }] })}</question-form>`;
  const segment = splitOnQuestionForms(reply).find((part) => part.kind === 'form');
  if (segment?.kind !== 'form') throw new Error('no form');
  return segment.form;
};

// A first-time user of 2026-12-30 had to match "方案 A" and "方案 B" to two pictures without a letter.
it('shows the picture an option stands for, and picking the picture picks the option', () => {
  const onSubmit = vi.fn();
  render(<QuestionFormView form={form([{ label: '暖灯笼', picture: 'concept/style-1.png' }, { label: '霓虹雨夜', picture: 'concept/style-2.png' }])}
    interactive onSubmit={onSubmit} pictureSrc={(path) => `/raw/${path}`} />);
  const [first, second] = screen.getAllByRole('radio');
  expect(first!.querySelector('img')!.getAttribute('src')).toBe('/raw/concept/style-1.png');
  fireEvent.click(second!.querySelector('img')!);
  expect(second!.getAttribute('aria-checked')).toBe('true');
  expect(first!.getAttribute('aria-checked')).toBe('false');
});

it('leaves an option as words when its picture is not there, or nobody can load it', () => {
  const { rerender } = render(<QuestionFormView form={form([{ label: '暖灯笼', picture: 'concept/gone.png' }])} interactive pictureSrc={(path) => `/raw/${path}`} />);
  const option = screen.getByRole('radio', { name: '暖灯笼' });
  fireEvent.error(option.querySelector('img')!);
  expect(option.querySelector('img')).toBeNull();
  rerender(<QuestionFormView form={form([{ label: '暖灯笼', picture: 'concept/style-1.png' }])} interactive />);
  expect(screen.getByRole('radio', { name: '暖灯笼' }).querySelector('img')).toBeNull();
});

it('takes a picture of the project only', () => {
  const pictures = ['./concept/a.png', 'concept\\b.webp', 'https://example.com/a.png', '//example.com/a.png', '/etc/a.png', 'C:/a.png', '../a.png', 'concept/../../a.png', 'concept/a.svg', 'concept/a.png?x=1', 7];
  expect(form(pictures.map((picture, index) => ({ label: `${index}`, picture }))).questions[0]!.options!.map((option) => option.picture))
    .toEqual(['concept/a.png', 'concept/b.webp', ...Array(pictures.length - 2).fill(undefined)]);
});
