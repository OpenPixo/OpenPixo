import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../../src/styles/viewer/theater.css', import.meta.url), 'utf8');
const rule = (selector: string) => css.split(`${selector} {`)[1]?.split('\n}')[0] ?? '';

/** Beside a game the chat is 380 px wide. The words, the sentence, the button and the time stood in four narrow columns there (2026-12-31). */
describe('the row under a turn that was stopped', () => {
  it('lets the sentence and the button go to lines of their own', () => {
    expect(rule('.assistant-footer:has(> .assistant-label-detail)')).toMatch(/flex-wrap:\s*wrap;/);
  });
  it('shows the way to go on as a button before the mouse is over it', () => {
    expect(rule('.assistant-continue-remaining')).toMatch(/border:\s*1px solid var\(--border\);/);
    expect(rule('.assistant-continue-remaining')).toMatch(/color:\s*var\(--text\);/);
  });
});
