// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextStageLine } from '../../../src/components/chat/NextStageLine';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const approved = { status: 'approved' as const, startedAt: 1, approvedAt: 2 };
const reply = '阶段 2 / 共 4：敌人与升级\n\n做好了，按方向键试试。\n阶段完成。';

function renderLine(props: Partial<Parameters<typeof NextStageLine>[0]> = {}) {
  const onStart = vi.fn(async () => true);
  const review = vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'ready' } }));
  vi.stubGlobal('fetch', review);
  render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={onStart} {...props} />);
  return { onStart };
}

describe('the next-stage offer', () => {
  it('offers the stage after the finished one and opens it on click', async () => {
    const { onStart } = renderLine();
    expect(screen.getByTestId('next-stage-line').className).toContain('open');
    const start = screen.getByTestId('next-stage-start');
    expect(start.textContent).toBe('Continue stage 3 of 4 in a new conversation');
    await waitFor(() => expect(start.hasAttribute('disabled')).toBe(false));
    fireEvent.click(start);
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
  });

  it('shows a missing replay and keeps the stage unverified', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-replay' } })));
    const onStart = vi.fn(async () => true);
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={onStart} />);
    await screen.findByText(/passing input playtest/);
    fireEvent.click(screen.getByTestId('next-stage-start'));
    expect(onStart).not.toHaveBeenCalled();
  });

  // 合兵守堤 run, 2026-12-21: the button stayed disabled with a generic line after a later stage changed the first screen.
  it('says which first screen went stale and what changed, so the user knows what to ask for', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-comparison',
      firstScreen: { status: 'stale', screen: 'prepare', changed: ['inventory'] } } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    expect(await screen.findByText('The first screen (prepare) was compared before its entry in src/visuals.json changed, so that check no longer counts. '
      + 'Ask the agent to compare it again and replay an action on it. If the game opens on an intro, ask it to wait for that screen before the screenshot.')).toBeTruthy();
    expect(screen.getByTestId('next-stage-start').hasAttribute('disabled')).toBe(true);
  });

  it('keeps the plain comparison hint for a first screen never compared', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ stageReview: { messageId: 'turn', status: 'needs-comparison', firstScreen: { status: 'pending' } } })));
    render(<NextStageLine projectId="p1" conversationId="c1" messageId="turn" plan={approved} latestReply={reply} streaming={false} onStart={vi.fn(async () => true)} />);
    await screen.findByText(/Compare the first playable screen with its reference/);
  });

  it.each([
    ['while the agent works', { streaming: true }],
    ['for a viewer', { viewerOnly: true }],
    ['while planning', { plan: { status: 'planning' as const, startedAt: 1 } }],
    ['under a reply without a stage label', { latestReply: '剑光改亮了。' }],
    ['after the last stage', { latestReply: 'Stage 4 of 4: the boss' }],
    ['where the host cannot open a conversation', { onStart: undefined }],
  ])('stays closed %s', (_name, props) => {
    renderLine(props);
    expect(screen.getByTestId('next-stage-line').className).not.toContain(' open');
  });

  it('says so when the conversation could not be opened', async () => {
    renderLine({ onStart: vi.fn(async () => false) });
    await waitFor(() => expect(screen.getByTestId('next-stage-start').hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByTestId('next-stage-start'));
    await screen.findByRole('alert');
  });
});
