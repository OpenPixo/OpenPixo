// @vitest-environment jsdom

// The plan a beginner approves is one page. What only the building agent needs (engine line, file paths, art list)
// stands below it, and the chat folds that part away.

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantMessage } from '../../src/components/AssistantMessage';
import { I18nProvider, type Locale } from '../../src/i18n';
import type { ChatMessage } from '../../src/types';

afterEach(cleanup);

const ENGLISH = 'Game plan: Still Water\n\nYou row out and fish until dark.\n\nStage 1: One evening\n\nCast, wait, pull.\n\nPictures: 6\nScreen target: The lake = concept/lake.png\n\n'
  + '## Notes for the builder\n\nEngine: Phaser\n\nReady for approval.';
const CHINESE = '游戏计划：河灯\n\n划船放灯。\n\n阶段 1：放第一盏灯\n\n图片：7\n\n## 制作备注\n\n引擎：Phaser\n\n等待批准。';

function show(text: string, locale: Locale, streaming = false) {
  // The agent marks where its answer begins. Before that mark a reply still counts as work on it.
  const content = `<pixo-done key="b8e4d02fe3c51672"/>${text}`;
  const message = { id: `plan-${locale}`, role: 'assistant', content, startedAt: 1, ...(streaming ? {} : { endedAt: 2 }), events: [{ kind: 'done_key', key: 'b8e4d02fe3c51672' }, { kind: 'text', text: content }] } as ChatMessage;
  return render(<I18nProvider initial={locale}><AssistantMessage message={message} streaming={streaming} projectId="project" projectFiles={[]} isLast /></I18nProvider>);
}

describe('a plan in the chat', () => {
  it.each([
    ['en', ENGLISH, 'Notes for the builder', 'Engine: Phaser', 'Ready for approval.'],
    ['zh-CN', CHINESE, '制作备注', '引擎：Phaser', '等待批准。'],
  ] as const)('folds the notes for the builder away and opens them on a click (%s)', (locale, content, label, technical, ending) => {
    const { container } = show(content, locale);
    const fold = screen.getByTestId('plan-builder-notes');
    expect(fold.textContent).toBe(label);
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain(technical);
    expect(container.textContent).not.toContain('Screen target');
    expect(container.textContent).toContain(ending);
    fireEvent.click(fold);
    expect(container.textContent).toContain(technical);
  });

  it('keeps them folded while they are still arriving', () => {
    const { container } = show(ENGLISH.slice(0, ENGLISH.indexOf('Phaser')), 'en', true);
    expect(screen.getByTestId('plan-builder-notes')).toBeTruthy();
    expect(container.textContent).not.toContain('Engine:');
  });

  it('shows a plan made with 1.1.4 as it was written', () => {
    const { container } = show('Step 4 of 5: Plan\n\nStage 1: Dive\n\nThe sea.\n\n## Art\n\nEngine: Phaser\n\nReady for approval.', 'en');
    expect(screen.queryByTestId('plan-builder-notes')).toBeNull();
    expect(container.textContent).toContain('Engine: Phaser');
  });
});
