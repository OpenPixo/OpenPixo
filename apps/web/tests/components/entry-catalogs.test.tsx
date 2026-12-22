// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EntryCatalogProvider } from '../../src/components/EntryCatalogs';
import { EntryNavRail } from '../../src/components/EntryNavRail';
import { HomeDashboard } from '../../src/components/home/HomeDashboard';
import { StoreView } from '../../src/components/store/StoreView';
import { resetStudioCacheForTests } from '../../src/components/studio/studio-cache';
import { resetOpenPixoAccountStoreForTests, setOpenPixoAccountStatus } from '../../src/hooks/useOpenPixoAccount';
import { DEFAULT_CONFIG } from '../../src/state/config';

const wrapper = ({ children }: { children: ReactNode }) =>
  <EntryCatalogProvider config={DEFAULT_CONFIG} prefetch={false}>{children}</EntryCatalogProvider>;

const starter = { id: 'phaser3-vite', name: 'Phaser 3 · 2D', engine: 'phaser', description: 'Starter' };
const pack = { name: 'openpixo/forest', title: 'Forest', kind: 'asset-pack', description: 'Forest pack',
  version: '1.0.0', pricing: { type: 'free' }, engines: ['any'], license: 'MIT' };

function network(catalog = async () => Response.json({ items: [pack] })) {
  const requests: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url, 'http://localhost').pathname;
    requests.push(path);
    if (path === '/api/game-templates') return Response.json({ templates: [starter], defaultParentDir: 'C:\\Games' });
    if (path === '/api/store/catalog') return catalog();
    if (path.startsWith('/api/store/items/')) return Response.json({ ...pack, previews: [], versions: ['1.0.0'], requires: {} });
    if (path === '/api/styles') return Response.json({ styles: [] });
    if (path === '/api/recipes') return Response.json([]);
    if (path === '/api/store/install') return Response.json({ version: '1.0.0', warnings: [] });
    return Response.json({});
  }));
  return (path: string) => requests.filter(url => url === path).length;
}

afterEach(() => {
  cleanup();
  resetOpenPixoAccountStoreForTests();
  resetStudioCacheForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const home = <HomeDashboard projects={[]} onOpenProject={vi.fn()} onImportFolderResponse={vi.fn()}>{null}</HomeDashboard>;

it('opens New game with the engines Home already read and reuses the packs in Workshop', async () => {
  const count = network();
  const view = render(home, { wrapper });
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'New game' }));
  expect(count('/api/game-templates')).toBe(1);
  expect(count('/api/app-config')).toBe(0);
  expect(screen.getByTestId('engine-now').textContent).toContain(starter.name);
  await act(async () => {});
  view.rerender(<StoreView />);
  expect(count('/api/store/catalog')).toBe(1);
  expect(screen.getByRole('button', { name: pack.title })).toBeTruthy();
});

it('renders the shelf immediately when going back to Workshop', async () => {
  const count = network();
  const view = render(<StoreView />, { wrapper });
  await screen.findByRole('button', { name: pack.title });
  view.rerender(null);
  view.rerender(<StoreView />);
  expect(count('/api/store/catalog')).toBe(1);
  expect(screen.getByRole('button', { name: pack.title })).toBeTruthy();
});

it('recovers from a failed Home read when opening the launcher without retaining the error', async () => {
  const count = network();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({}, { status: 503 }));
  render(home, { wrapper });
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'New game' }));
  await waitFor(() => expect(screen.getByTestId('engine-now').textContent).toContain(starter.name));
  expect(count('/api/game-templates')).toBe(1);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('waits for idle before warming Workshop and Studio, then paints a focused item without a second read', async () => {
  const coverUrl = '/api/store/items/openpixo%2Fforest/cover';
  const count = network(async () => Response.json({ items: [
    { ...pack, coverUrl }, { ...pack, name: 'other', title: 'Other', coverUrl: 'https://example.test/cover.png' },
  ] }));
  const covers: string[] = [];
  vi.stubGlobal('Image', class { set src(url: string) { covers.push(url); } });
  let idle!: () => void;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; return 1; });
  const view = render(<EntryCatalogProvider config={DEFAULT_CONFIG} prefetch>{null}</EntryCatalogProvider>);
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => idle());
  expect(covers).toEqual([coverUrl]);
  for (const path of ['/api/store/catalog', '/api/recipes', '/api/styles']) expect(count(path)).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  view.rerender(<EntryCatalogProvider config={DEFAULT_CONFIG} prefetch><StoreView /></EntryCatalogProvider>);
  const title = screen.getByRole('button', { name: pack.title });
  await act(async () => { fireEvent.focus(title); });
  view.rerender(<EntryCatalogProvider config={DEFAULT_CONFIG} prefetch><StoreView itemName={pack.name} /></EntryCatalogProvider>);
  expect(screen.getByRole('heading', { name: pack.title })).toBeTruthy();
  expect(count('/api/store/items/' + encodeURIComponent(pack.name))).toBe(1);
});

it('skips cards the pointer only passes over', async () => {
  const count = network();
  render(<StoreView />, { wrapper });
  const card = await screen.findByRole('button', { name: pack.title });
  const path = '/api/store/items/' + encodeURIComponent(pack.name);
  vi.useFakeTimers();
  fireEvent.pointerEnter(card);
  fireEvent.pointerLeave(card);
  await act(async () => vi.advanceTimersByTimeAsync(120));
  expect(count(path)).toBe(0);
  fireEvent.pointerEnter(card);
  await act(async () => vi.advanceTimersByTimeAsync(119));
  expect(count(path)).toBe(0);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(count(path)).toBe(1);
});

it('joins the pending rail request even if navigation unmounts the rail', async () => {
  let finish!: (response: Response) => void;
  const count = network(() => new Promise(resolve => { finish = resolve; }));
  const view = render(<EntryNavRail view="home" open onViewChange={vi.fn()} onNewProject={vi.fn()} />, { wrapper });
  fireEvent.pointerEnter(screen.getByTestId('entry-nav-store'));
  expect(count('/api/store/catalog')).toBe(1);
  view.rerender(<StoreView />);
  await act(async () => finish(Response.json({ items: [pack] })));
  expect(count('/api/store/catalog')).toBe(1);
  expect(screen.getByRole('button', { name: pack.title })).toBeTruthy();
});

it('keeps the shelf visible during revalidation and ignores an older read after install', async () => {
  const skill = { ...pack, kind: 'skill' };
  const response = () => Response.json({ items: [skill] });
  let finish!: (response: Response) => void;
  const load = vi.fn(async () => response()).mockResolvedValueOnce(response())
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  network(load);
  vi.useFakeTimers({ toFake: ['Date'] });
  const now = Date.now();
  const view = render(<StoreView />, { wrapper });
  await screen.findByRole('button', { name: 'Install Forest' });
  view.rerender(null);
  vi.setSystemTime(now + 29_999);
  view.rerender(<StoreView />);
  expect(load).toHaveBeenCalledOnce();
  view.rerender(null);
  vi.setSystemTime(now + 30_000);
  view.rerender(<StoreView />);
  expect(load).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: 'Install Forest' }));
  await screen.findByText('Installed');
  await act(async () => finish(response()));
  view.rerender(null);
  view.rerender(<StoreView />);
  expect(screen.getByText('Installed')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});

it('drops owned items on sign-out even if the previous account read finishes last', async () => {
  let finish!: (response: Response) => void;
  const load = vi.fn(async () => Response.json({ items: [] }))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  network(load);
  setOpenPixoAccountStatus({ availability: 'available', signedIn: true, user: {
    id: 'player', provider: 'email', email: 'player@example.test', avatarUrl: null, displayName: null,
  } });
  render(<StoreView />, { wrapper });
  await act(async () => setOpenPixoAccountStatus({ availability: 'available', signedIn: false, user: null }));
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => finish(Response.json({ items: [{ ...pack, owned: true }] })));
  expect(screen.queryByRole('button', { name: pack.title })).toBeNull();
});
