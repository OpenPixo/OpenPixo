// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SkillDetail, SkillSummary } from '@openpixo/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/providers/registry', () => ({
  fetchSkill: vi.fn(),
}));

import { I18nProvider } from '../../src/i18n';
import { SkillDetailsModal } from '../../src/components/SkillDetailsModal';
import { fetchSkill } from '../../src/providers/registry';

const mockedFetchSkill = vi.mocked(fetchSkill);

const SUMMARY: SkillSummary = {
  id: 'brand-copy',
  name: 'Brand Copy',
  description: 'Writes brand copy.',
  triggers: ['copy'],
  mode: 'prototype',
  previewType: 'html',
  defaultFor: [],
  upstream: null,
  hasBody: true,
  examplePrompt: 'Write copy.',
  aggregatesExamples: false,
  source: 'built-in',
};

const DETAIL: SkillDetail = {
  ...SUMMARY,
  body: '# Brand Copy\n\nDetailed instructions.',
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SkillDetailsModal', () => {
  it('renders an error instead of a summary-only success when detail loading fails', async () => {
    mockedFetchSkill.mockResolvedValueOnce(null).mockResolvedValueOnce(DETAIL);

    render(
      <SkillDetailsModal
        skillId="brand-copy"
        summary={SUMMARY}
        onClose={() => undefined}
      />,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load skill details");
    expect(screen.queryByText('SKILL.md')).toBeNull();
    expect(screen.queryByText('Writes brand copy.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(mockedFetchSkill).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('SKILL.md')).toBeTruthy();
    expect(screen.getByText(/Detailed instructions/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  const topics = [
    { id: 'health-bars', file: 'references/health-bars.md', displayName: { en: 'Health bars', 'zh-CN': '血条设计' } },
    { id: 'minimap', file: 'references/minimap.md', displayName: { en: 'Minimap', 'zh-CN': '小地图' } },
  ];

  it('lists the topics in the interface language, with nothing to pick where no message is written', async () => {
    mockedFetchSkill.mockResolvedValue({ ...DETAIL, subSkills: topics });
    render(<I18nProvider initial="zh-CN"><SkillDetailsModal skillId="brand-copy" summary={SUMMARY} onClose={() => undefined} /></I18nProvider>);
    const section = await screen.findByTestId('skill-details-topics');
    expect(section.textContent).toContain('血条设计');
    expect(section.textContent).toContain('小地图');
    expect(section.querySelector('button')).toBeNull();
  });

  it('picks topics for the message being written', async () => {
    mockedFetchSkill.mockResolvedValue({ ...DETAIL, subSkills: topics });
    const onToggle = vi.fn();
    render(<SkillDetailsModal skillId="brand-copy" summary={SUMMARY} onClose={() => undefined} topicPick={{ files: [topics[1]!.file], onToggle }} />);
    expect((await screen.findByRole('button', { name: 'Minimap' })).getAttribute('aria-pressed')).toBe('true');
    const bars = screen.getByRole('button', { name: 'Health bars' });
    expect(bars.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(bars);
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'brand-copy' }), topics[0]);
  });
});
