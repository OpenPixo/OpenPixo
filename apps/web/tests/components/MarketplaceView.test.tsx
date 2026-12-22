// @vitest-environment jsdom

// Plan G4 — MarketplaceView jsdom smoke.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MarketplaceView } from '../../src/components/MarketplaceView';
import { invalidatePluginCatalogCache, listPlugins } from '../../src/state/projects';

const PLUGIN_ROW = {
  id: 'sample-plugin',
  title: 'Sample Plugin',
  version: '1.0.0',
  trust: 'restricted' as const,
  sourceKind: 'local' as const,
  source: '/tmp/sample',
  manifest: { description: 'A fixture' },
};

const MARKETPLACE_ROW = {
  id: 'mp-1',
  url: 'https://example.com/marketplace.json',
  trust: 'restricted',
  manifest: {
    name: 'Example marketplace',
    plugins: [{ name: 'sample-plugin', source: 'github:example-org/sample-plugin' }],
  },
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    if (url === '/api/plugins') {
      return new Response(JSON.stringify({ plugins: [PLUGIN_ROW] }), { status: 200 });
    }
    if (url === '/api/marketplaces') {
      return new Response(JSON.stringify({ marketplaces: [MARKETPLACE_ROW] }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

describe('MarketplaceView', () => {
  it('shows installed cards before a slow catalog panel finishes loading', async () => {
    let finish!: (response: Response) => void;
    const catalog = new Promise<Response>((resolve) => { finish = resolve; });
    fetchMock.mockResolvedValueOnce(Response.json({ plugins: [PLUGIN_ROW] }))
      .mockReturnValueOnce(catalog);
    render(<MarketplaceView />);
    expect(await screen.findByText('Sample Plugin')).toBeTruthy();
    expect(screen.queryByText('Example marketplace')).toBeNull();
    finish(Response.json({ marketplaces: [MARKETPLACE_ROW] }));
    expect(await screen.findByText('Example marketplace')).toBeTruthy();
  });

  it('paints the warm local list immediately and reconciles removals in the background', async () => {
    await listPlugins();
    fetchMock.mockResolvedValueOnce(Response.json({ plugins: [] }));
    render(<MarketplaceView />);
    expect(screen.getByText('Sample Plugin')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Sample Plugin')).toBeNull());
  });

  it('does not reuse an invalidated catalog or another account’s rows', async () => {
    await listPlugins();
    await listPlugins({ accountGeneration: 1 });
    invalidatePluginCatalogCache({ accountGeneration: 0 });
    fetchMock.mockResolvedValueOnce(Response.json({ plugins: [] }));
    render(<MarketplaceView />);
    expect(screen.queryByText('Sample Plugin')).toBeNull();
    await screen.findByText('Example marketplace');
    expect(screen.queryByText('Sample Plugin')).toBeNull();
  });

  it('lets the catalog scroll inside the fixed-height workspace', async () => {
    const css = readFileSync(resolve(__dirname, '../../src/styles/home/marketplace.css'), 'utf8');
    render(
      <div className="workspace-shell__body">
        <style>{css}</style>
        <MarketplaceView />
      </div>,
    );
    await screen.findByText('Example marketplace');
    const catalog = getComputedStyle(screen.getByTestId('marketplace-view'));
    expect(catalog.overflowY).toBe('auto');
    expect(catalog.height).toBe('100%');
    expect(catalog.boxSizing).toBe('border-box');
  });

  it('renders the installed plugins as cards and the configured catalogs', async () => {
    render(<MarketplaceView />);
    await waitFor(() => screen.getByTestId('marketplace-grid'));
    expect(screen.getByText('Sample Plugin')).toBeTruthy();
    expect(screen.getByText('A fixture')).toBeTruthy();
    expect(screen.getByText('Example marketplace')).toBeTruthy();
    expect(screen.getByText(/1 plugin\(s\)/)).toBeTruthy();
  });

  it('returns to settings without needing browser controls', async () => {
    window.history.replaceState(null, '', '/marketplace');
    render(<MarketplaceView />);
    await screen.findByText('Sample Plugin');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(window.location.pathname).toBe('/settings');
  });

  it('filters by trust tier when the user clicks Trusted', async () => {
    render(<MarketplaceView />);
    await waitFor(() => screen.getByText('Sample Plugin'));
    const trustedFilter = screen.getByText('Trusted', { selector: 'button' });
    trustedFilter.click();
    await waitFor(() => expect(screen.queryByText('Sample Plugin')).toBeNull());
    expect(
      screen.getByText(/No plugins installed yet|No plugins/, { exact: false }),
    ).toBeTruthy();
  });
});
