// @vitest-environment jsdom

import { act } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { $getSelection, $isRangeSelection } from 'lexical';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/components/home-hero/PlaceholderCarousel', () => ({
  PlaceholderCarousel: () => null,
}));

import * as HomeViewModule from '../../src/components/HomeView';
import { getHomeHeroEditor, homeHeroPromptText } from '../helpers/home-hero-lexical';

const { HomeView, seedHomeComposerPrompt } = HomeViewModule;

// A Home idea opens the new-game launcher and stays in the composer, so
// cancelling loses nothing. In the 暗影锻炉 run (2026-12-05) the idea was then
// pasted again after cancelling: the composer appended it to the kept draft,
// and the doubled text became the next game's first message word for word.
// Coming back from a cancelled launcher selects the kept draft, so a paste
// replaces it and the user sees that it is still there.
describe('Home composer after the new-game launcher is cancelled', () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('selects the whole kept draft so the next paste replaces it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (typeof url === 'string' && url === '/api/plugins') {
        return new Response(JSON.stringify({ plugins: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      throw new Error(`unexpected fetch ${url}`);
    }));
    render(<HomeView projects={[]} onSubmit={() => undefined} onOpenProject={() => undefined} />);
    await screen.findByTestId('home-hero-input');

    const idea = '暗影锻炉：自走棋锻造，三英雄，十二配方';
    act(() => { seedHomeComposerPrompt(idea); });
    await waitFor(() => expect(homeHeroPromptText()).toBe(idea));

    const selectDraft = (HomeViewModule as Record<string, unknown>).selectHomeComposerDraft;
    expect(typeof selectDraft).toBe('function');
    act(() => { (selectDraft as () => void)(); });

    await waitFor(() => {
      const selected = getHomeHeroEditor().getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection) ? selection.getTextContent() : null;
      });
      expect(selected).toBe(idea);
    });
    // The draft itself is kept.
    expect(homeHeroPromptText()).toBe(idea);
  });
});
