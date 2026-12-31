// @vitest-environment jsdom
import type { ProjectFile } from '@openpixo/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewer } from '../../src/components/FileViewer';

const image = (name: string, mtime: number): ProjectFile => ({
  name, path: name, type: 'file', size: 2048, mtime, kind: 'image', mime: 'image/png',
});
const FILES = [image('sprites/walk_1.png', 11), image('sprites/walk_2.png', 22), image('sprites/walk_3.png', 33)];
const NAMES = FILES.map(file => file.name);

class FixedResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe() { this.callback([{ contentRect: { width: 848, height: 648 } } as ResizeObserverEntry], this as unknown as ResizeObserver); }
  disconnect() {}
  unobserve() {}
}

/** The file pane: stepping opens the sibling in place of the shown image, as FileWorkspace does. */
function Pane({ start, names = NAMES }: { start: ProjectFile; names?: readonly string[] }) {
  const [file, setFile] = useState(start);
  return <FileViewer projectId="p1" projectKind="prototype" file={file} imageFileNames={names}
    onOpenFileReplacing={name => setFile(FILES.find(entry => entry.name === name)!)} />;
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FixedResizeObserver);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const lightbox = () => within(screen.getByTestId('image-lightbox'));

describe('file pane image lightbox', () => {
  it('stays open on the next image when the user steps in it', () => {
    render(<Pane start={FILES[0]!} />);
    fireEvent.click(screen.getByTestId('image-viewer-expand'));
    expect(lightbox().getByRole('heading', { name: 'walk_1.png' })).toBeTruthy();

    fireEvent.click(lightbox().getByRole('button', { name: 'Next image' }));
    expect(screen.getByTestId('image-lightbox')).toBeTruthy();
    expect(lightbox().getByRole('heading', { name: 'walk_2.png' })).toBeTruthy();
    expect(lightbox().getByText('2 of 3')).toBeTruthy();
    // The image shown is the stepped-to file, at its own version.
    const shown = lightbox().getAllByRole('img').map(element => element.getAttribute('src'));
    expect(shown.some(src => src?.includes('walk_2.png') && src.includes('v=22'))).toBe(true);
  });

  // 2026-12-31: the arrows stood after the file name and moved with its length, so a second click on one hit the other.
  it('keeps the arrows in front of the file name, where no name can move them', () => {
    render(<Pane start={FILES[0]!} />);
    fireEvent.click(screen.getByTestId('image-viewer-expand'));
    const heading = lightbox().getByRole('heading', { name: 'walk_1.png' });
    for (const name of ['Previous image', 'Next image']) {
      const arrow = lightbox().getByRole('button', { name });
      expect(arrow.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('shows the open image, not the folder\'s first, when the file list does not have it yet', () => {
    render(<Pane start={FILES[2]!} names={NAMES.slice(0, 2)} />);
    fireEvent.click(screen.getByTestId('image-viewer-expand'));
    expect(lightbox().getByRole('heading', { name: 'walk_3.png' })).toBeTruthy();
  });
});
