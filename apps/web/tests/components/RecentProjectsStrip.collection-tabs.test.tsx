// @vitest-environment jsdom
//
// Local project browsing has no ownership collections or creator metadata.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RecentProjectsStrip } from '../../src/components/RecentProjectsStrip';
import type { Project } from '../../src/types';

vi.mock('../../src/providers/registry', () => ({
  fetchProjectFileText: vi.fn(async () => null),
  fetchProjectFiles: vi.fn(async () => []),
  projectFileUrl: (projectId: string, fileName: string) =>
    `/api/projects/${projectId}/files/${fileName}`,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function project(overrides: Partial<Project>): Project {
  return {
    id: 'project-1',
    name: 'Project',
    skillId: null,
    createdAt: 1,
    updatedAt: 2,
    status: { value: 'not_started' },
    ...overrides,
  };
}

const PROJECTS = [
  project({ id: 'p-newest', name: 'Newest game', updatedAt: 3 }),
  project({ id: 'p-middle', name: 'Middle game', updatedAt: 2 }),
  project({ id: 'p-older', name: 'Older game', updatedAt: 1 }),
];

function renderPage(props: Partial<React.ComponentProps<typeof RecentProjectsStrip>> = {}) {
  return render(
    <RecentProjectsStrip
      heading="All projects"
      space="drafts"
      projects={PROJECTS}
      onOpen={() => {}}
      {...props}
    />,
  );
}

describe('local project collections', () => {
  it('offers search instead of a single-option switch and never loses the controls', () => {
    renderPage();
    expect(screen.queryByRole('radio', { name: 'Recently viewed' })).toBeNull();
    const search = screen.getByRole('searchbox');
    fireEvent.change(search, { target: { value: 'middle' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText('Middle game')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'missing' } });
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    fireEvent.change(search, { target: { value: '' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(PROJECTS.length);
  });

  it('keeps the entire library accessible and refreshes only while active', async () => {
    vi.useFakeTimers();
    try {
      const onRefresh = vi.fn(async () => {});
      const projects = Array.from({ length: 20 }, (_, n) => project({ id: 'g' + n, name: 'Game ' + n }));
      const { unmount } = renderPage({ projects, onRefresh });
      expect(screen.getAllByRole('listitem')).toHaveLength(20);
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(onRefresh).toHaveBeenCalledTimes(2);
      unmount();
      renderPage({ isActive: false, onRefresh });
      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(onRefresh).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers a retry after a failed manual refresh', async () => {
    const onRefresh = vi.fn(async () => {});
    renderPage({ onRefresh });
    const refresh = await screen.findByRole('button', { name: 'Refresh' });
    onRefresh.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(refresh);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(refresh);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(onRefresh).toHaveBeenCalledTimes(3);
  });

  it('distinguishes removing an imported game from deleting files in a mixed selection', async () => {
    const onDelete = vi.fn(async () => true);
    const imported = project({ id: 'imported', name: 'My folder', metadata: { kind: 'prototype', baseDir: '/games/imported' } });
    const managed = project({ id: 'managed', name: 'My sample' });
    renderPage({ projects: [imported, managed], onDelete });
    const card = screen.getByText('My folder').closest('[role="listitem"]') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }));
    fireEvent.click(within(card).getByRole('button', { name: 'My folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove selected' }));
    let dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('My folder');
    expect(dialog.textContent).toContain('stay on disk');
    expect(dialog.textContent).not.toContain('permanently');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'My sample' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete and remove' }));
    dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('My folder');
    expect(dialog.textContent).toContain('My sample');
    expect(dialog.textContent).toContain('stay on disk');
    expect(dialog.textContent).toMatch(/permanently/i);
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete and remove' }));
    expect(await screen.findByText('Deleted 1. Removed 1 from OpenPixo.')).toBeTruthy();
    expect(onDelete).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending confirmation when a refresh changes which files would be kept', async () => {
    const onDelete = vi.fn(async () => true);
    const game = project({ id: 'local', name: 'Local game' });
    const strip = (item: Project) => <RecentProjectsStrip space="drafts" projects={[item]} onDelete={onDelete} onOpen={vi.fn()} />;
    const { rerender } = render(strip(game));
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }));
    fireEvent.click(screen.getByRole('button', { name: 'Local game' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    rerender(strip({ ...game, updatedAt: 9 }));
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    rerender(strip({ ...game, metadata: { kind: 'prototype', baseDir: '/games/external' } }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onDelete).not.toHaveBeenCalled();
  });

  it.each([true, false])('confirms selection and reports the result when deletion succeeds = %s', async success => {
    const onDelete = vi.fn(async (id: string) => id === 'p-newest' || success);
    const { container } = renderPage({ onDelete });
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }));
    const checks = container.querySelectorAll('.recent-projects__select-check');
    fireEvent.click(checks[0]!);
    fireEvent.click(checks[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete selected' }));
    expect(await screen.findByText(success ? 'Deleted 2.' : 'Deleted 1. 1 failed.')).toBeTruthy();
    expect(onDelete.mock.calls).toEqual([['p-newest'], ['p-middle']]);
  });

  it.each(['recent', 'drafts'] as const)('shows update times and kinds without creator badges in %s', space => {
    const { container } = renderPage({ space, heading: space === 'recent' ? undefined : 'All projects' });
    const cards = [...container.querySelectorAll('.recent-projects__card')];
    expect(cards).toHaveLength(PROJECTS.length);
    for (const card of cards) {
      const time = card.querySelector('.recent-projects__card-time');
      expect(time?.querySelector('.recent-projects__card-when')?.textContent?.trim()).toBeTruthy();
      expect(time?.querySelector('.recent-projects__card-owner')).toBeNull();
      expect(time?.querySelector('.recent-projects__card-creator')).toBeNull();
      expect(time?.querySelector('.recent-projects__card-sep')).toBeNull();
      expect(card.querySelector('.design-card-tag')?.textContent).toBe('Game');
    }
    expect(screen.queryByText('Created by Me')).toBeNull();
  });
});
