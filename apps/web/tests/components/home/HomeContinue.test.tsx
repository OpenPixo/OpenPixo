// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GameTemplateSummary, ProjectNextStepsResponse } from '@openpixo/contracts';
import type { Project } from '../../../src/types';
import { HomeContinue } from '../../../src/components/home/HomeContinue';
import { notifyStarterFactsChanged } from '../../../src/components/project-start/events';
import { I18nProvider } from '../../../src/i18n';
import { takeProjectGameStart } from '../../../src/state/game-start-request';

const progress = vi.hoisted(() => ({ data: null as ProjectNextStepsResponse | null }));
vi.mock('../../../src/components/quest/useQuestProgress', () => ({ useQuestProgress: () => progress }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); progress.data = null; });
const flush = async () => { await act(async () => {}); };
const template: GameTemplateSummary = { id: 'sample', engine: 'phaser', name: 'Platformer', description: 'Jump into a game', coverUrl: '/api/game-templates/sample/cover' };
function project(id: string, updatedAt: number): Project {
  return { id, name: id, createdAt: 1, updatedAt, skillId: null, metadata: { kind: 'prototype', templateId: template.id } };
}
function quest(done: number) {
  const ids = ['environment', 'run-game', 'agent-task', 'media-assets', 'verify'] as const;
  progress.data = { projectId: 'new game', engine: 'phaser', dismissed: false,
    steps: ids.map((id, i) => ({ id, status: i < done ? 'done' : 'todo', action: { kind: 'run-game', value: 'new game' } })) };
}
function home(projects: Project[] = [], onOpenProject = vi.fn(), loading = false) {
  return <I18nProvider initial="en"><HomeContinue projects={projects} templates={[template]} loading={loading}
    onOpenProject={onOpenProject} /></I18nProvider>;
}
function mockFacts() {
  return vi.fn(async (input: string | URL | Request, options?: RequestInit) => {
    const url = String(input);
    if (url.includes('/conversations')) return Response.json({ conversations: [{ id: '1' }, { id: '2' }, { id: '3' }] });
    if (url.includes('cursor=next')) return Response.json({ assets: [{ kind: 'audio' }], nextCursor: null });
    if (url.includes('/assets?')) return Response.json({ assets: [{ kind: 'image', relPath: 'cover.png', mtime: 1 }], nextCursor: 'next' });
    if (options?.method === 'POST') return new Response(null, { status: 404 });
    throw new Error(`Unexpected request: ${url}`);
  });
}

it('renders nothing and asks for nothing without a project', () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const { container } = render(home([]));
  expect(container.textContent).toBe('');
  expect(fetchMock).not.toHaveBeenCalled();
});

it('holds a placeholder while the projects load', () => {
  render(home([], vi.fn(), true));
  expect(screen.getByRole('status', { name: 'Loading your latest game' })).toBeTruthy();
});

it('requests only one image and reuses the in-flight and finished cover across Home visits', async () => {
  const fetchMock = mockFacts();
  vi.stubGlobal('fetch', fetchMock);
  const game = project('cached game', 1);
  render(home([game])).unmount();
  const second = render(home([game]));
  await flush();
  second.unmount();
  render(home([game]));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/projects/cached%20game/assets?kind=image&limit=1');
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=cover.png');
});

it('keeps the last cover during refresh and never reuses it for a different project version', async () => {
  const fetchMock = mockFacts();
  vi.stubGlobal('fetch', fetchMock);
  const { rerender } = render(home([project('changed game', 1)]));
  await flush();
  act(() => notifyStarterFactsChanged('other game'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockResolvedValueOnce(Response.json({ assets: [{ kind: 'image', relPath: 'new.png', mtime: 2 }] }));
  act(() => notifyStarterFactsChanged('changed game'));
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=cover.png');
  await flush();
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=new.png');
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  fireEvent.focus(window);
  await flush();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=new.png');
  rerender(home([project('changed game', 2)]));
  expect(document.querySelector('img')?.getAttribute('src')).toBe('/api/game-templates/sample/cover');
  await flush();
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=cover.png');
});

it('shows only the latest project with its real image, and no counters', async () => {
  quest(2);
  const fetchMock = mockFacts();
  const open = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(home([project('older', 1), project('new game', Date.now())], open));
  await flush();
  expect(screen.getByRole('heading', { name: 'Pick up where you left off' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'new game' })).toBeTruthy();
  expect(screen.queryByText('older')).toBeNull();
  expect(screen.getByText('Platformer · just now')).toBeTruthy();
  expect(document.querySelector('dl')).toBeNull();
  expect(screen.queryByText('Verification passed')).toBeNull();
  expect(document.querySelector('img')?.getAttribute('src')).toContain('/api/projects/new%20game/assets/thumb?');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(open).toHaveBeenCalledExactlyOnceWith('new game');
});

// First-time user, 2026-12-30: started from here, the project page read "not running" before the start had arrived,
// and showed the last picture of the game for 15 seconds as if it were the game.
it('shows verification only from completed facts, and leaves the start to the project page', async () => {
  quest(5);
  const fetchMock = mockFacts();
  const open = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(home([project('new game', Date.now())], open));
  await flush();
  expect(screen.getByText('Verification passed')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(takeProjectGameStart('new game')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Run game' }));
  expect(open.mock.calls).toEqual([['new game'], ['new game']]);
  await flush();
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/game/run'))).toBe(false);
  expect(takeProjectGameStart('new game')).toBe(true);
});

// 堕天, 2026-12-29: after 14 finished screens Home still showed one cropped skeleton, the first file by name.
it('shows what the game itself looks like once a check or a replay has pictured it', async () => {
  const facts = mockFacts();
  let latest: unknown = null;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, options?: RequestInit) =>
    String(input).endsWith('/game/verify/latest') ? Response.json(latest) : facts(input, options)));
  const game = (updatedAt: number): Project => ({ ...project('pictured game', updatedAt), metadata: { kind: 'prototype', templateId: template.id, engineProfile: { engine: 'godot' } as never } });
  const { rerender } = render(home([game(1)]));
  await flush(); await flush();
  expect(document.querySelector('img')?.getAttribute('src')).toContain('path=cover.png');
  latest = { status: 'passed', steps: [], screenshots: [{ ref: 'old' }], missingTools: [], picture: { ref: 'newest' } };
  rerender(home([game(2)]));
  await flush(); await flush();
  expect(document.querySelector('img')?.getAttribute('src')).toBe('/api/projects/pictured%20game/game/verify/newest');
});

it('falls back when the project image cannot load', async () => {
  const fetchMock = mockFacts();
  vi.stubGlobal('fetch', fetchMock);
  render(home([project('new game', Date.now())]));
  await flush();
  const image = document.querySelector('img')!;
  fireEvent.error(image);
  expect(image.getAttribute('src')).toBe('/api/game-templates/sample/cover');
});

// 2026-12-31: a castle game without a picture of its own stood there with a neon shooter, the preview of some art style.
it('never shows another game for one that has no picture yet', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ assets: [], nextCursor: null })));
  for (const templateId of ['phaser3-vite', undefined]) {
    const game = project(`bare ${templateId}`, 1);
    game.metadata!.templateId = templateId;
    const { container, unmount } = render(home([game]));
    await flush();
    expect(screen.getByRole('heading', { name: `bare ${templateId}` })).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    unmount();
  }
});

it('survives a malformed assets response without crashing the project row', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  render(home([project('new game', Date.now())]));
  await flush();
  expect(screen.getByRole('heading', { name: 'new game' })).toBeTruthy();
});

it('falls back through the project thumbnail, selected style and template cover when previews fail', async () => {
  vi.stubGlobal('fetch', mockFacts());
  const game = project('styled game', Date.now());
  game.metadata!.artStyleId = 'monochrome-1-bit';
  render(home([game]));
  await flush();
  const image = document.querySelector('img')!;
  expect(image.getAttribute('src')).toContain('/api/projects/styled%20game/assets/thumb?');
  fireEvent.error(image);
  expect(image.getAttribute('src')).toBe('/api/styles/monochrome-1-bit/previews/0');
  fireEvent.error(image);
  expect(image.getAttribute('src')).toBe('/api/game-templates/sample/cover');
  fireEvent.error(image);
  expect(document.querySelector('img')).toBeNull();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
});
