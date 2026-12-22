// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RecentProjectsStrip } from '../../src/components/RecentProjectsStrip';
import { RailRecentRow } from '../../src/components/entry-nav-rail/RailRecentRow';
import { HomeContinue } from '../../src/components/home/HomeContinue';
import { I18nProvider } from '../../src/i18n';
import { listConversations } from '../../src/state/projects';
import type { Project } from '../../src/types';

vi.mock('../../src/components/home/useHomeProjectFacts', () => ({ useHomeProjectFacts: () => ({}) }));
vi.mock('../../src/components/quest/useQuestProgress', () => ({ useQuestProgress: () => ({}) }));

const games: Project[] = ['first game', 'second'].map(id => ({ id, name: id, createdAt: 1, updatedAt: 2, skillId: null }));
const first = games[0]!;
const second = games[1]!;
const endpoint = (game: Project) => '/api/projects/' + encodeURIComponent(game.id) + '/conversations';
const tick = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  // Keep thumbnail loading out of these request counts.
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ conversations: [{ id: 'session' }] })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('warms only the game the pointer settles on and shares its read with opening the project', async () => {
  const onOpen = vi.fn();
  render(<RecentProjectsStrip projects={games} space="drafts" onOpen={onOpen} />);
  await tick(500);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.pointerEnter(screen.getByTitle(first.name));
  await tick(119);
  fireEvent.pointerLeave(screen.getByTitle(first.name));
  const card = screen.getByTitle(second.name);
  fireEvent.pointerEnter(card);
  await tick(119);
  expect(fetch).not.toHaveBeenCalled();
  await tick(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(endpoint(second));
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.focus(card);
  expect(await listConversations(second.id)).toEqual([{ id: 'session' }]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('shares keyboard intent across Home and the sidebar, and isolates each game', async () => {
  const onOpen = vi.fn();
  render(<I18nProvider initial="en">
    <HomeContinue projects={[first]} templates={[]} onOpenProject={onOpen} />
    <RailRecentRow project={first} onOpen={onOpen} />
    <RailRecentRow project={second} onOpen={onOpen} />
  </I18nProvider>);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.focus(screen.getByRole('button', { name: 'Continue' }));
  expect(fetch).toHaveBeenCalledTimes(1);
  for (const row of screen.getAllByTestId('entry-nav-recent-item')) fireEvent.focus(row);
  expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([endpoint(first), endpoint(second)]);
  expect(onOpen).not.toHaveBeenCalled();
});

it('cancels pending intent if Home changes its latest project or leaves', async () => {
  const home = (game: Project) => <I18nProvider initial="en">
    <HomeContinue projects={[game]} templates={[]} onOpenProject={vi.fn()} />
  </I18nProvider>;
  const { rerender, unmount } = render(home(first));
  fireEvent.pointerEnter(screen.getByRole('button', { name: 'Run game' }));
  rerender(home(second));
  await tick(120);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.pointerEnter(screen.getByRole('button', { name: 'Continue' }));
  unmount();
  await tick(120);
  expect(fetch).not.toHaveBeenCalled();
});
