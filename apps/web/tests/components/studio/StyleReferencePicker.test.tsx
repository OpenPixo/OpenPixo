// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ProjectAsset } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StyleReferencePicker } from '../../../src/components/studio/StyleReferencePicker';
import { setProjectStyleReference } from '../../../src/providers/styles';
import { uploadProjectFiles } from '../../../src/providers/registry';

vi.mock('../../../src/i18n', () => ({ useI18n: () => ({ locale: 'en', t: (key: string) => key }) }));
vi.mock('../../../src/providers/styles', () => ({ setProjectStyleReference: vi.fn() }));
vi.mock('../../../src/providers/registry', async importActual => ({
  ...await importActual<typeof import('../../../src/providers/registry')>(), uploadProjectFiles: vi.fn(),
}));

const asset = (relPath: string, kind: ProjectAsset['kind'] = 'image') => ({ relPath, kind } as ProjectAsset);

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(setProjectStyleReference).mockResolvedValue({ styleId: null, style: null, referenceImage: 'concept/style-2.png' });
});

describe('style reference picker', () => {
  it('offers only the game\'s images and saves the pick', async () => {
    render(<StyleReferencePicker projectId="game" current={null}
      assets={[asset('concept/style-2.png'), asset('audio/hit.wav', 'audio'), asset('art/notes.svg'), asset('assets/hero.webp')]} />);
    expect(screen.getByText('studio.styleReference.none')).toBeTruthy();
    const options = [...(screen.getByLabelText('studio.styleReference.none') as HTMLSelectElement).options].map(option => option.value);
    expect(options).toEqual(['', 'assets/hero.webp', 'concept/style-2.png']);
    fireEvent.change(screen.getByLabelText('studio.styleReference.none'), { target: { value: 'concept/style-2.png' } });
    expect(screen.getByRole('img', { name: 'concept/style-2.png' }).getAttribute('src')).toBe('/api/projects/game/raw/concept/style-2.png');
    expect(screen.getByLabelText('studio.styleReference.automatic')).not.toBeChecked();
    fireEvent.click(screen.getByText('studio.styleReference.set'));
    await waitFor(() => expect(setProjectStyleReference).toHaveBeenCalledWith('game', 'concept/style-2.png', false, 'en'));
  });

  it('leaves an advisory image manual until the user chooses to reuse it', async () => {
    render(<StyleReferencePicker projectId="game" current="art/anchor.png" assets={[]} />);
    const toggle = screen.getByLabelText('studio.styleReference.automatic');
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('studio.styleReference.set')).toBeDisabled();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByText('studio.styleReference.set'));
    await waitFor(() => expect(setProjectStyleReference).toHaveBeenCalledWith('game', 'art/anchor.png', true, 'en'));
  });

  it('lets users reconfirm an automatic file but requires a new opt-in on replacement', () => {
    render(<StyleReferencePicker projectId="game" current="art/anchor.png" autoReference assets={[asset('new.png')]} />);
    expect(screen.getByText('studio.styleReference.set')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'new.png' }));
    expect(screen.getByLabelText('studio.styleReference.automatic')).not.toBeChecked();
  });

  it('can stop automatic reuse while keeping the reference', async () => {
    render(<StyleReferencePicker projectId="game" current="art/anchor.png" autoReference assets={[]} />);
    fireEvent.click(screen.getByLabelText('studio.styleReference.automatic'));
    fireEvent.click(screen.getByText('studio.styleReference.set'));
    await waitFor(() => expect(setProjectStyleReference).toHaveBeenCalledWith('game', 'art/anchor.png', false, 'en'));
  });

  it('only imports on save and reuses the project path if a save has to be retried', async () => {
    const file = new File(['example'], 'style.png', { type: 'image/png' });
    vi.mocked(uploadProjectFiles).mockResolvedValue({ uploaded: [{ path: 'style_1.png', name: 'style.png', kind: 'image' }], failed: [] });
    vi.mocked(setProjectStyleReference).mockRejectedValueOnce(new Error('busy'));
    render(<StyleReferencePicker projectId="game" current={null} assets={[]} />);
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [file] } });
    expect(uploadProjectFiles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('studio.styleReference.importAndSet'));
    expect(await screen.findByRole('alert')).toHaveTextContent('studio.styleReference.saveFailed');
    expect(uploadProjectFiles).toHaveBeenCalledWith('game', [file]);
    fireEvent.click(screen.getByText('studio.styleReference.set'));
    await waitFor(() => expect(setProjectStyleReference).toHaveBeenCalledTimes(2));
    expect(setProjectStyleReference).toHaveBeenCalledWith('game', 'style_1.png', false, 'en');
    expect(uploadProjectFiles).toHaveBeenCalledTimes(1);
  });

  it('never replaces the current choice on a bad file or failed import', async () => {
    vi.mocked(uploadProjectFiles).mockResolvedValue({ uploaded: [], failed: [{ name: 'file.png' }] });
    render(<StyleReferencePicker projectId="game" current="style.jpg" autoReference assets={[]} />);
    const input = document.querySelector('input[type=file]')!;
    fireEvent.change(input, { target: { files: [new File(['example'], 'file.svg')] } });
    expect(screen.getByRole('alert')).toHaveTextContent('studio.styleReference.invalid');
    expect(uploadProjectFiles).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { files: [new File(['example'], 'file.png')] } });
    fireEvent.click(screen.getByText('studio.styleReference.importAndSet'));
    expect(await screen.findByRole('alert')).toHaveTextContent('studio.styleReference.uploadFailed');
    expect(setProjectStyleReference).not.toHaveBeenCalled();
  });

  it('shows the current reference and clears it', async () => {
    render(<StyleReferencePicker projectId="game" current="concept/style-2.png" assets={[asset('concept/style-2.png')]} />);
    expect(screen.getByText('studio.styleReference.current')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'concept/style-2.png' }).getAttribute('src')).toBe('/api/projects/game/raw/concept/style-2.png');
    fireEvent.click(screen.getByText('studio.styleReference.clear'));
    await waitFor(() => expect(setProjectStyleReference).toHaveBeenCalledWith('game', null, false, 'en'));
  });

  it('changes nothing for a viewer', () => {
    render(<StyleReferencePicker projectId="game" current="concept/style-2.png" assets={[asset('concept/style-2.png')]} disabled />);
    fireEvent.click(screen.getByText('studio.styleReference.clear'));
    expect(setProjectStyleReference).not.toHaveBeenCalled();
  });
});
