// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ContextIndicator } from '../../../src/components/chat/ContextIndicator';
import { I18nProvider } from '../../../src/i18n';

afterEach(cleanup);

// 堕天, 2026-12-29: "161k / 258k 62%" beside "step 5 of 6" read as the build's progress, and fell from 95% to 30%.
it.each([['zh-CN', 'AI 记忆'], ['en', 'AI memory']] as const)('names the memory bar and keeps the token counts for the tooltip (%s)', (locale, name) => {
  render(<I18nProvider initial={locale}><ContextIndicator usage={{ usedTokens: 161_000, limitTokens: 258_000, percent: 62,
    autoCompactAtTokens: null, autoCompactPercent: null, untilCompactTokens: null, parts: {}, compactions: 1 }} /></I18nProvider>);
  const indicator = screen.getByTestId('context-indicator'), tooltip = screen.getByTestId('context-indicator-tooltip');
  expect(within(tooltip).getByText(/161k .*258k/)).toBeTruthy();
  tooltip.remove();
  expect(indicator.textContent).toBe(`${name}62%`);
});

// A first-time user (2026-12-30) held the mouse on "AI 记忆 92%", clicked it, and never saw a word about it: the layer around
// the message box takes no mouse, and what stands in it has to ask for it.
it('opens its explanation under the mouse', () => {
  const css = readFileSync(resolve(import.meta.dirname, '../../../src/components/chat/ContextIndicator.module.css'), 'utf8');
  expect(/\.root \{[^}]*\}/u.exec(css)![0]).toContain('pointer-events: auto');
});
