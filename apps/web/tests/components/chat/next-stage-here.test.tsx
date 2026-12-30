// @vitest-environment jsdom

// r1 bench, 2026-12-30: a user talked about a second level in a new chat and said yes to it in the plan. The only way on
// was "Continue stage 2 of 2 in a new conversation", which left that talk behind.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextStageLine } from '../../../src/components/chat/NextStageLine';
import { I18nProvider, type Locale } from '../../../src/i18n';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the next stage in a chat that has built none', () => {
  it.each([
    ['en', 'Build stage 3 of 4', 'Build stage 3 of 4 of the approved plan now.'],
    ['zh-CN', '开始做阶段 3 / 共 4', '请按已批准的计划开始做阶段 3 / 共 4。'],
  ] as const)('starts right there (%s)', async (locale, label, message) => {
    const onStart = vi.fn(async () => true), onStartHere = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'ready' } })));
    render(<I18nProvider initial={locale as Locale}><NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={{ status: 'approved', startedAt: 1, approvedAt: 2 }}
      latestReply={'Stage 2 of 4: Enemies\n\nDone.\nStage complete.'} streaming={false} onStart={onStart} onStartHere={onStartHere} /></I18nProvider>);
    const start = screen.getByTestId('next-stage-start');
    expect(start.textContent).toBe(label);
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(onStartHere).toHaveBeenCalledWith(message));
    expect(onStart).not.toHaveBeenCalled();
  });
});
