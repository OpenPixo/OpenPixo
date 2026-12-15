// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { LabsSection } from '../../src/components/LabsSection';
import { I18nProvider } from '../../src/i18n';

afterEach(cleanup);

it.each([
  ['en', "No experimental features are available in this version."],
  ['zh-CN', '当前版本没有可试用的实验功能。'],
] as const)('shows the empty Labs section in %s without writing settings', (locale, description) => {
  const autosave = { claim: vi.fn(), settle: vi.fn() };
  render(<I18nProvider initial={locale}><LabsSection autosave={autosave} /></I18nProvider>);

  expect(screen.getByText(description)).toBeTruthy();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(autosave.claim).not.toHaveBeenCalled();
  expect(autosave.settle).not.toHaveBeenCalled();
});
