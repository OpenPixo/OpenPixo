// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { PluginPreviewHero } from '../../src/components/plugin-details/PluginPreviewHero';

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

it('keeps the iframe and popout on the local plugin endpoint despite legacy workspace selection', () => {
  window.sessionStorage.setItem('pixo.workspaceSelection.v1', JSON.stringify({ workspaceId: 'a', workspaceMemberId: 'member-a' }));
  render(
    <PluginPreviewHero
      pluginId="deck-plugin"
      pluginTitle="Deck"
      examples={[
        { path: 'examples/overview.html', title: 'Overview' },
        { path: 'examples/more details.html', title: 'Details' },
      ]}
    />,
  );

  const checkNavigation = (expected: string) => {
    const iframe = screen.getByTestId('plugin-details-hero-iframe');
    const popout = screen.getByTestId('plugin-details-hero-popout');
    expect(iframe.getAttribute('src')).toBe(expected);
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(popout.getAttribute('href')).toBe(expected);
    expect(popout.getAttribute('target')).toBe('_blank');
    expect(popout.getAttribute('rel')).toBe('noreferrer');
  };
  checkNavigation('/api/plugins/deck-plugin/example/overview');

  // The local daemon owns these examples. Switching examples must not borrow
  // retired workspace credentials from session storage when loading a new frame.
  window.sessionStorage.setItem('pixo.workspaceSelection.v1', JSON.stringify({ workspaceId: 'b', workspaceMemberId: 'member-b' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
  checkNavigation('/api/plugins/deck-plugin/example/more%20details');
});
