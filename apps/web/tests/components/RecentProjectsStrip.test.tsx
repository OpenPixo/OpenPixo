// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RecentProjectsStrip } from '../../src/components/RecentProjectsStrip';
import { fetchProjectFiles } from '../../src/providers/registry';
import type { Project } from '../../src/types';

vi.mock('../../src/providers/registry', () => ({
  fetchProjectFiles: vi.fn(async (projectId: string) => {
    if (projectId !== 'project-html' && projectId !== 'project-deck') return [];
    const mtime = projectId === 'project-html' ? 200 : 400;
    return [{ name: 'index.html', kind: 'html', mtime, size: 0, mime: 'text/html' }];
  }),
  projectFileUrl: (id: string, name: string) => '/api/projects/' + id + '/files/' + name,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(fetchProjectFiles).mockReset();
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

function projects(count: number): Project[] {
  return Array.from({ length: count }, (_, index) =>
    project({
      id: `project-${index + 1}`,
      name: `Project ${index + 1}`,
      updatedAt: count - index,
    }),
  );
}

function stubCoverProbe(status = 200, statusText = 'OK') {
  const fetchMock = vi.fn(async () => new Response(null, { status, statusText }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('RecentProjectsStrip', () => {
  it('lets a 16:9 project cover determine its grid-card height without a taller minimum', () => {
    const css = readFileSync(
      join(process.cwd(), 'src/styles/home/recent-projects.css'),
      'utf8',
    );
    const gridThumb = css.match(
      /\.recent-projects__row--grid \.recent-projects__card-thumb\s*\{([^}]*)\}/u,
    )?.[1];
    expect(gridThumb).toContain('min-height: 0');
    expect(gridThumb).not.toContain('min-height: 108px');
  });

  it('rescans updated covers, skips unchanged versions and ignores late results', async () => {
    const file = (name: string) => ({ name, kind: 'image' as const, mtime: 1, size: 10, mime: 'image/png' });
    let finish!: (value: ReturnType<typeof file>[]) => void;
    let firstSignal: AbortSignal | undefined;
    const read = vi.mocked(fetchProjectFiles);
    read.mockImplementationOnce((_id, options) => {
      firstSignal = options?.signal;
      return new Promise(resolve => { finish = resolve; });
    }).mockResolvedValueOnce([file('current.png')]).mockResolvedValueOnce([file('latest.png')]);
    const strip = (updatedAt: number) => (
      <RecentProjectsStrip space="drafts" projects={[project({ id: 'cover', updatedAt })]} onOpen={vi.fn()} />
    );
    const { container, rerender } = render(strip(1));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    rerender(strip(1));
    expect(read).toHaveBeenCalledTimes(1);
    rerender(strip(2));
    expect(firstSignal?.aborted).toBe(true);
    const cover = () => container.querySelector('img')?.getAttribute('src');
    await waitFor(() => expect(cover()).toContain('current.png'));
    await act(async () => { finish([file('old.png')]); });
    expect(cover()).toContain('current.png');
    rerender(strip(3));
    await waitFor(() => expect(cover()).toContain('latest.png'));
    expect(read).toHaveBeenCalledTimes(3);
    expect(read).toHaveBeenLastCalledWith('cover', expect.objectContaining({ fresh: true, requireAuthoritative: true }));
  });

  it('aborts an unresolved background cover read when Home unmounts for a reopen', async () => {
    let coverSignal: AbortSignal | undefined;
    vi.mocked(fetchProjectFiles).mockImplementation((_projectId, options) => {
      coverSignal = options?.signal;
      return new Promise((resolve) => {
        options?.signal?.addEventListener('abort', () => resolve([]), { once: true });
      });
    });

    const { unmount } = render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-reopen', name: 'Reopen project' })]}
        onOpen={() => {}}
        heading="All projects"
      />,
    );
    await waitFor(() => expect(fetchProjectFiles).toHaveBeenCalledTimes(1));

    unmount();

    expect(coverSignal).toBeDefined();
    expect(coverSignal?.aborted).toBe(true);
  });

  it('bounds a large cover scan and aborts it before opening a foreground project', async () => {
    const activeSignals = new Set<AbortSignal>();
    const startedSignals: AbortSignal[] = [];
    vi.mocked(fetchProjectFiles).mockImplementation((_projectId, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error('cover request must be cancellable');
      activeSignals.add(signal);
      startedSignals.push(signal);
      return new Promise((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            activeSignals.delete(signal);
            resolve([]);
          },
          { once: true },
        );
      });
    });
    const onOpen = vi.fn(() => {
      expect(activeSignals.size).toBe(0);
      expect(startedSignals.every((signal) => signal.aborted)).toBe(true);
    });

    render(
      <RecentProjectsStrip
        projects={projects(20)}
        limit={1000}
        onOpen={onOpen}
        heading="All projects"
      />,
    );

    await waitFor(() => expect(fetchProjectFiles).toHaveBeenCalled());
    expect(fetchProjectFiles).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTitle('Project 1'));

    expect(onOpen).toHaveBeenCalledWith('project-1');
    expect(activeSignals.size).toBe(0);
    await act(async () => {});
    expect(fetchProjectFiles).toHaveBeenCalledTimes(2);
  });

  it('resumes the bounded cover scan when opening a project fails', async () => {
    const activeSignals = new Set<AbortSignal>();
    vi.mocked(fetchProjectFiles).mockImplementation((_projectId, options) => {
      const signal = options?.signal;
      if (!signal) throw new Error('cover request must be cancellable');
      activeSignals.add(signal);
      return new Promise((resolve) => {
        signal.addEventListener(
          'abort',
          () => {
            activeSignals.delete(signal);
            resolve([]);
          },
          { once: true },
        );
      });
    });
    let finishOpen!: (opened: boolean) => void;
    const onOpen = vi.fn(() => new Promise<boolean>((resolve) => {
      finishOpen = resolve;
    }));

    render(
      <RecentProjectsStrip
        projects={projects(20)}
        limit={1000}
        onOpen={onOpen}
        heading="All projects"
      />,
    );
    await waitFor(() => expect(fetchProjectFiles).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByTitle('Project 1'));
    expect(activeSignals.size).toBe(0);
    expect(fetchProjectFiles).toHaveBeenCalledTimes(2);

    act(() => finishOpen(false));

    await waitFor(() => expect(fetchProjectFiles).toHaveBeenCalledTimes(4));
    expect(activeSignals.size).toBe(2);
  });

  it('keeps HTML cover probes inside the same bounded queue and aborts them before open', async () => {
    vi.mocked(fetchProjectFiles).mockImplementation(async (projectId) => [{
      name: 'index.html',
      path: 'index.html',
      kind: 'html',
      mtime: Number(projectId.replace('project-', '')),
      size: 1,
      mime: 'text/html',
    }]);
    const activeCoverSignals = new Set<AbortSignal>();
    const coverFetch = vi.fn<typeof fetch>((input, init) => {
      const signal = init?.signal;
      if (!signal) throw new Error('HTML cover probe must be cancellable');
      activeCoverSignals.add(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          activeCoverSignals.delete(signal);
          reject(new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      });
    });
    vi.stubGlobal('fetch', coverFetch);
    const onOpen = vi.fn(() => {
      expect(activeCoverSignals.size).toBe(0);
    });

    render(
      <RecentProjectsStrip
        projects={projects(20)}
        limit={1000}
        onOpen={onOpen}
        heading="All projects"
      />,
    );

    await waitFor(() => expect(activeCoverSignals.size).toBeGreaterThan(0));
    expect(coverFetch.mock.calls.filter(([input]) => String(input).includes('/api/projects/')))
      .toHaveLength(2);

    fireEvent.click(screen.getByTitle('Project 1'));

    expect(onOpen).toHaveBeenCalledWith('project-1');
    expect(activeCoverSignals.size).toBe(0);
    await act(async () => {});
    expect(coverFetch.mock.calls.filter(([input]) => String(input).includes('/api/projects/')))
      .toHaveLength(2);
  });

  

  it('shows seven projects when the row has room for a seventh card', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getRect(this: HTMLElement) {
      return {
        x: 0,
        y: 0,
        width: this.classList.contains('recent-projects__row') ? 1332 : 180,
        height: 100,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        toJSON: () => ({}),
      };
    });

    const { container } = render(
      <RecentProjectsStrip
        projects={projects(8)}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    await waitFor(() => {
      expect(container.querySelectorAll('.recent-projects__card')).toHaveLength(7);
    });
  });

  it('keeps six projects when the row is below the wide-card threshold', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getRect(this: HTMLElement) {
      return {
        x: 0,
        y: 0,
        width: this.classList.contains('recent-projects__row') ? 1331 : 180,
        height: 100,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        toJSON: () => ({}),
      };
    });

    const { container } = render(
      <RecentProjectsStrip
        projects={projects(8)}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    expect(container.querySelectorAll('.recent-projects__card')).toHaveLength(6);
  });

  it('remeasures when projects arrive after the initial empty render', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1400,
    });

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function getRect(this: HTMLElement) {
      return {
        x: 0,
        y: 0,
        width: this.classList.contains('recent-projects__row') ? 1331 : 180,
        height: 100,
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        toJSON: () => ({}),
      };
    });

    const { container, rerender } = render(
      <RecentProjectsStrip
        projects={[]}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    rerender(
      <RecentProjectsStrip
        projects={projects(8)}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    expect(container.querySelectorAll('.recent-projects__card')).toHaveLength(6);
  });

  

  

  it('renders HTML covers from the current file URL for current and retired project kinds', async () => {
    const fetchMock = stubCoverProbe();

    const { container } = render(
      <RecentProjectsStrip
        projects={[
          project({
            id: 'project-deck',
            name: 'Simple Deck',
            updatedAt: 4,
            metadata: { kind: 'deck' },
          }),
          project({
            id: 'project-html',
            name: 'Web Prototype',
            updatedAt: 3,
          }),
        ]}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    const deckCard = container.querySelector('[data-project-id="project-deck"]');
    const htmlCard = container.querySelector('[data-project-id="project-html"]');

    await waitFor(() => {
      expect(deckCard?.querySelector('iframe')?.getAttribute('src')).toBe(
        '/api/projects/project-deck/files/index.html?v=400&pixoMotionThumbnail=1',
      );
      expect(deckCard?.querySelector('.design-card-tag')?.textContent).toBe('Game');
      expect(htmlCard?.querySelector('iframe')?.getAttribute('src')).toBe(
        '/api/projects/project-html/files/index.html?v=200&pixoMotionThumbnail=1',
      );
      expect(deckCard?.querySelector('.recent-projects__card-glyph')).toBeNull();
      expect(htmlCard?.querySelector('.recent-projects__card-glyph')).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/projects/project-deck/files/index.html?v=400',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        method: 'HEAD',
      }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/projects/project-html/files/index.html?v=200',
      expect.objectContaining({
        cache: 'no-store',
        method: 'HEAD',
      }),
    );
  });

  it('falls back to the glyph and logs when an HTML cover is unavailable', async () => {
    stubCoverProbe(404, 'Not Found');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { container } = render(
      <RecentProjectsStrip
        projects={[
          project({
            id: 'project-html',
            name: 'Web Prototype',
            updatedAt: 3,
          }),
        ]}
        onOpen={() => {}}
        onViewAll={() => {}}
      />,
    );

    await waitFor(() => {
      const htmlThumb = container.querySelector('.recent-projects__card-thumb');
      expect(htmlThumb?.querySelector('iframe')).toBeNull();
      expect(htmlThumb?.querySelector('.recent-projects__card-glyph')?.textContent).toBe('W');
      expect(warn).toHaveBeenCalledWith(
        '[project-cover] HTML cover unavailable (404 Not Found):',
        'project-html:index.html',
      );
    });
  });
});

describe('recvqbipG9QDTt — a narrowing type filter stays visible and resettable', () => {
  it('offers only types in this library and resets a filter when the last matching game disappears', () => {
    const game = project({ id: 'solo', name: 'Only game' });
    const image = project({ id: 'art', name: 'Cover art', metadata: { kind: 'image' } });
    const video = project({ id: 'movie', name: 'Movie', metadata: { kind: 'video' } });
    const strip = (projects: Project[]) => <RecentProjectsStrip projects={projects} onOpen={vi.fn()} space="drafts" />;
    const { rerender } = render(strip([game]));
    expect(screen.queryByRole('button', { name: 'Any type' })).toBeNull();
    rerender(strip([game, image, video]));
    fireEvent.click(screen.getByRole('button', { name: 'Any type' }));
    const menu = within(screen.getByRole('menu'));
    expect(menu.queryByText('HyperFrames')).toBeNull();
    fireEvent.click(menu.getByText('Image'));
    expect(screen.getByText('Cover art')).toBeTruthy();
    expect(screen.queryByText('Only game')).toBeNull();
    rerender(strip([game, video]));
    expect(screen.getByText('Only game')).toBeTruthy();
    expect(screen.getByText('Movie')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Any type' })).toBeTruthy();
  });
});

describe('recvqaRqM0dv2x — per-card Duplicate menu item', () => {
  it('duplicates the chosen game', () => {
    const onDuplicate = vi.fn();
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDuplicate={onDuplicate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const duplicateItem = screen.getByRole('menuitem', { name: 'Duplicate project' });
    expect((duplicateItem as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(duplicateItem);
    expect(onDuplicate).toHaveBeenCalledWith('project-1');
  });

  it('says so when the copy failed', async () => {
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDuplicate={async () => { throw new Error('no space left'); }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate project' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Couldn\'t duplicate "My project"');
    expect(alert.textContent).toContain('no space left');
  });
});

describe('Project deletion confirmation', () => {
  it('names the game and keeps it when the user cancels', async () => {
    const onDelete = vi.fn();
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const dialog = screen.getByRole('alertdialog');
    await within(dialog).findByText("Permanently delete \"My project\" and all its files? This can't be undone.");
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByRole('button', { name: /Delete/ })).toBeEnabled();
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onDelete).not.toHaveBeenCalled();
  });
});

describe('recvqbh189zBY6 — single-card delete confirmation', () => {
  // commitDelete used to await onDelete and drop the result either way, so a
  // 403/network failure closed the confirm dialog exactly like a success —
  // the project stayed put with no signal anything had gone wrong.
  it('keeps the dialog open with a visible error when the delete request fails', async () => {
    const onDelete = vi.fn(async () => false);
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByText("Permanently delete \"My project\" and all its files? This can't be undone.");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith('project-1');
      expect(within(dialog).getByRole('alert')).toBeTruthy();
    });
    // The dialog is still open — nothing pretended the project was gone.
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('closes the dialog on a successful delete', async () => {
    const onDelete = vi.fn(async () => true);
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByText("Permanently delete \"My project\" and all its files? This can't be undone.");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith('project-1');
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('submits at most one delete while the request is pending', async () => {
    let resolveDelete!: (value: true) => void;
    const pendingDelete = new Promise<true>((resolve) => {
      resolveDelete = resolve;
    });
    const onDelete = vi.fn(() => pendingDelete);
    render(
      <RecentProjectsStrip
        projects={[project({ id: 'project-1', name: 'My project' })]}
        onOpen={() => {}}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));

    const dialog = await screen.findByRole('alertdialog');
    await within(dialog).findByText("Permanently delete \"My project\" and all its files? This can't be undone.");
    const deleteButton = within(dialog).getByRole('button', { name: 'Delete' });
    fireEvent.click(deleteButton);
    fireEvent.click(deleteButton);

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect((deleteButton as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(dialog.parentElement as HTMLElement);
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(within(dialog).getByText(/My project/)).toBeTruthy();

    await act(async () => resolveDelete(true));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });
});
