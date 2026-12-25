// @vitest-environment jsdom
/**
 * 2026-11-10 beginner audit: the game's 「导出」 menu offered 「导出为 PDF / 导出为图片 /
 * 导出为独立 HTML」 from the design tool, and nothing that runs outside OpenPixo. On a
 * web game's own page the menu now offers the playable export instead.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewer } from '../../src/components/FileViewer';
import type { ProjectFile } from '../../src/types';

const seam = vi.hoisted(() => ({ exportPlayable: vi.fn(), status: vi.fn() }));
vi.mock('../../src/runtime/exports', async () => ({
  ...await vi.importActual('../../src/runtime/exports'),
  exportPlayableGame: seam.exportPlayable,
  fetchGameExportStatus: seam.status,
}));

const page = (name: string): ProjectFile => ({
  name, path: name, type: 'file', size: 100, mtime: 1, kind: 'html', mime: 'text/html',
  artifactManifest: { version: 1, kind: 'html', title: 'Page', entry: name, renderer: 'html', exports: ['html'] },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ deployments: [] }), { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

async function openMenu(file: ProjectFile) {
  render(<FileViewer projectId="game" projectKind="prototype" file={file} liveHtml="<html><body><canvas></canvas></body></html>" />);
  await waitFor(() => expect(seam.status).toHaveBeenCalledWith('game', expect.anything()));
  fireEvent.click(await screen.findByRole('button', { name: /^Export$/ }));
}

describe('the export menu on a web game', () => {
  it('offers the playable game instead of PDF, image and standalone HTML', async () => {
    seam.status.mockResolvedValue({ available: true, entry: 'index.html' });
    seam.exportPlayable.mockResolvedValue('download');
    await openMenu(page('index.html'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export playable game' }));
    await waitFor(() => expect(seam.exportPlayable).toHaveBeenCalledWith({ projectId: 'game', fallbackTitle: expect.any(String) }));
    fireEvent.click(await screen.findByRole('button', { name: /^Export$/ }));
    expect(screen.queryByRole('menuitem', { name: /Export as PDF/i })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Export as standalone HTML/i })).toBeNull();
  });

  it('names the files that stop the export until the user closes the message', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { exportPlayableGame } = await vi.importActual<typeof import('../../src/runtime/exports')>('../../src/runtime/exports');
    seam.status.mockResolvedValue({ available: true, entry: 'index.html' });
    seam.exportPlayable.mockImplementation(exportPlayableGame);
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => String(url).endsWith('/game/export')
      ? Response.json({ error: { code: 'VALIDATION_FAILED', message: 'refused', details: { refusedFiles: ['art/hero.psd', 'questions/history.json'] } } }, { status: 422 })
      : Response.json({ deployments: [] })));
    await openMenu(page('index.html'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export playable game' }));
    expect(await screen.findByText(/art\/hero\.psd, questions\/history\.json/)).toBeTruthy();
    expect(screen.queryByText('This export did not complete. Please try again.')).toBeNull();
    // Other messages leave after two seconds. These names have to be read and passed on to the agent.
    act(() => { vi.advanceTimersByTime(60_000); });
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reviews a static game ZIP instead of sending a full project backup', async () => {
    seam.status.mockResolvedValue({ available: true, entry: 'index.html', requiresFileReview: true });
    seam.exportPlayable.mockResolvedValue('download');
    const files = ['index.html', 'level.json', 'notes.json'].map(path => ({ path, size: 11, sha256: 'a'.repeat(64) }));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ files })));
    await openMenu(page('index.html'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export game ZIP for hosting' }));
    const level = await screen.findByRole('checkbox', { name: /level\.json/ });
    expect((level as HTMLInputElement).checked).toBe(false);
    expect(fetch).toHaveBeenCalledWith('/api/projects/game/game/export?review=export', expect.anything());
    expect(seam.exportPlayable).not.toHaveBeenCalled();
    fireEvent.click(level);
    fireEvent.click(screen.getByRole('button', { name: 'Export game ZIP for hosting' }));
    await waitFor(() => expect(seam.exportPlayable).toHaveBeenCalledWith({
      projectId: 'game', fallbackTitle: expect.any(String), format: 'zip', publicFiles: files.slice(0, 2), onRootPaths: expect.any(Function),
    }));
  });

  it.each([
    ['says when the ZIP only plays at the top of a site', () => new Response('zip', { headers: { 'x-openpixo-export-root-paths': '1' } }), /In a subfolder, as on itch\.io, the game may stay blank/],
    ['says to run a game whose packages could not be installed', () => Response.json({ error: { code: 'GAME_EXPORT_PACKAGES_MISSING', message: 'npm install' } }, { status: 422 }), /Press Run and wait until you can play it/],
  ])('%s', async (_name, answer, text) => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:game', revokeObjectURL: () => {} }));
    const { exportPlayableGame } = await vi.importActual<typeof import('../../src/runtime/exports')>('../../src/runtime/exports');
    seam.status.mockResolvedValue({ available: true, entry: 'index.html' });
    seam.exportPlayable.mockImplementation(exportPlayableGame);
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => String(url).endsWith('/game/export') ? answer() : Response.json({ deployments: [] })));
    await openMenu(page('index.html'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Export game ZIP for hosting' }));
    expect(await screen.findByText(text)).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(text)).toBeNull();
  });

  it('keeps the document exports for other pages, and for projects that are not web games', async () => {
    seam.status.mockResolvedValue({ available: true, entry: 'index.html' });
    await openMenu(page('docs/design.html'));
    expect(await screen.findByRole('menuitem', { name: /Export as standalone HTML/i })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Export playable game' })).toBeNull();
    cleanup();
    seam.status.mockResolvedValue({ available: false, message: 'Godot games cannot be exported' });
    await openMenu(page('index.html'));
    expect(await screen.findByRole('menuitem', { name: /Export as standalone HTML/i })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Export playable game' })).toBeNull();
  });
});
