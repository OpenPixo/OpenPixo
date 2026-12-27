// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtStyle, GameProjectSetup } from '@openpixo/contracts';
import { GameSetupDialog } from '../../../src/components/project-start/GameSetupDialog';
import { saveGameSetup, uploadReferences } from '../../../src/components/new-game/game-setup-api';
import { listArtStyles } from '../../../src/providers/styles';
import { I18nProvider, tForLanguageTag } from '../../../src/i18n';

vi.mock('../../../src/components/new-game/game-setup-api', () => ({ saveGameSetup: vi.fn(), uploadReferences: vi.fn() }));
vi.mock('../../../src/providers/styles', async importOriginal => ({
  ...(await importOriginal<typeof import('../../../src/providers/styles')>()), listArtStyles: vi.fn(),
}));

const t = tForLanguageTag('en')!;
const pixel = { id: 'pixel-16-bit', title: '16-bit Pixel', description: '', dimension: ['2d'], medium: ['pixel'], previews: [], constraints: { pixelSize: 16 } } as unknown as ArtStyle;
const anime = { id: 'cel-anime', title: 'Cel Anime', description: '', dimension: ['2d'], medium: ['painted'], previews: [] } as unknown as ArtStyle;
const withReferences = (count: number): GameProjectSetup => ({
  genre: 'puzzle',
  art: { references: Array.from({ length: count }, (_, index) => `art/references/0${index + 1}-old.png`) },
});

let revoke: ReturnType<typeof vi.fn>;
beforeEach(() => {
  revoke = vi.fn();
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL: revoke });
  vi.mocked(listArtStyles).mockReset().mockResolvedValue([pixel, anime]);
  vi.mocked(saveGameSetup).mockReset().mockImplementation(async (_id, setup) => ({ setup, missingSteps: [] }));
  vi.mocked(uploadReferences).mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(setup: GameProjectSetup | null, handlers: { onClose?: () => void; onSaved?: () => void } = {}) {
  return render(
    <I18nProvider initial="en">
      <GameSetupDialog projectId="game" setup={setup} projectName="Lantern" onClose={handlers.onClose ?? vi.fn()} onSaved={handlers.onSaved ?? vi.fn()} />
    </I18nProvider>,
  );
}
const addPictures = (...names: string[]) => fireEvent.change(document.querySelector('input[type="file"]')!, {
  target: { files: names.map(name => new File(['png'], `${name}.png`, { type: 'image/png' })) },
});
const save = () => fireEvent.click(screen.getByTestId('game-setup-save'));
const saved = (call = 0) => vi.mocked(saveGameSetup).mock.calls[call]![1]!;
const more = () => fireEvent.click(screen.getByRole('button', { name: t('game.setup.more') }));

describe('GameSetupDialog', () => {
  it('can be saved as it opens, with what was filled in marked as suggested', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    open(null, { onSaved, onClose });
    save();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledOnce();
    expect(saved()).toMatchObject({ title: 'Lantern', scope: 'crafted', suggested: ['languages', 'display', 'controls'] });
    expect(saved()).not.toHaveProperty('art');
    expect(saved()).not.toHaveProperty('perspective');
  });

  it('can be skipped without saving anything', async () => {
    const onClose = vi.fn();
    open(null, { onClose });
    fireEvent.click(screen.getAllByRole('button', { name: t('game.setup.skip') })[1]!);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveGameSetup).not.toHaveBeenCalled();
  });

  it('keeps an older setup whole and saves looks to compare', async () => {
    open({ genre: 'platformer', art: { styleId: 'pixel-16-bit', palette: ['#182238'], pixelSize: 16 }, release: { stores: ['steam'], languages: ['ja'] } });
    expect((await screen.findByTestId('look-pixel-16-bit')).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('look-cel-anime'));
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(saved()).toMatchObject({
      genre: 'platformer', art: { styleOptions: ['pixel-16-bit', 'cel-anime'], palette: ['#182238'], pixelSize: 16 },
      release: { stores: ['steam'], languages: ['ja'] },
    });
  });

  it('suggests a screen for the picked look, takes the user\'s own with the arrow keys, and refuses half a custom size', async () => {
    open(null);
    fireEvent.click(await screen.findByTestId('look-pixel-16-bit'));
    more();
    const size = (name: RegExp) => screen.getByRole('radio', { name });
    expect(size(/^480 × 270/).getAttribute('aria-checked')).toBe('true');
    size(/^480 × 270/).focus();
    fireEvent.keyDown(size(/^480 × 270/), { key: 'ArrowRight' });
    expect(size(/^640 × 360/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(size(new RegExp(`^${t('game.wizard.resolutionCustom')}`)));
    save();
    expect((await screen.findByRole('alert')).textContent).toBe(t('game.wizard.problem.resolution'));
    expect(saveGameSetup).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(t('game.wizard.width')), { target: { value: '800' } });
    fireEvent.change(screen.getByLabelText(t('game.wizard.height')), { target: { value: '600' } });
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(saved()).toMatchObject({ display: { width: 800, height: 600 }, suggested: ['languages', 'controls'] });
  });

  it('says when the idea box is full, because this popup has no first message to carry the rest', async () => {
    open(null);
    const idea = screen.getByTestId('new-game-idea') as HTMLTextAreaElement;
    const full = t('game.setup.ideaFull', { max: '400' });
    expect(idea.maxLength).toBe(400);
    expect(screen.queryByText(full)).toBeNull();
    fireEvent.change(idea, { target: { value: 'a'.repeat(400) } });
    expect(screen.getByText(full)).toBeTruthy();
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(saved().pitch).toBe('a'.repeat(400));
  });

  it('clears the last gameplay system without touching the view', async () => {
    open({ genre: 'action RPG', perspective: 'isometric-3d', architecture: { combat: 'active' } });
    more();
    fireEvent.change(screen.getByLabelText(t('game.launcher.architecture.combat')), { target: { value: '' } });
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(saved().perspective).toBe('isometric-3d');
    expect(saved()).not.toHaveProperty('architecture');
  });
});

describe('GameSetupDialog references', () => {
  it('counts the pictures the game already has, and names the ones past the limit', async () => {
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/39-a.png', 'art/references/40-b.png'], documents: [], failed: [] });
    open(withReferences(38));
    addPictures('a', 'b', 'c');
    expect(screen.getByTestId('new-game-references-skipped').textContent).toContain('c.png');
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(vi.mocked(uploadReferences).mock.calls[0]![1]).toHaveLength(2);
  });

  it('names new pictures around the ones the game already has', async () => {
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/03-a.png'], documents: [], failed: [] });
    open(withReferences(2));
    addPictures('a');
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(uploadReferences).toHaveBeenCalledWith('game', [expect.objectContaining({ url: 'blob:a.png' })], ['art/references/01-old.png', 'art/references/02-old.png']);
    expect(saved().art?.references).toEqual(['art/references/01-old.png', 'art/references/02-old.png', 'art/references/03-a.png']);
  });

  it('adds a design, and keeps the ones the game has', async () => {
    vi.mocked(uploadReferences).mockResolvedValue({ paths: [], documents: ['references/rules.md'], failed: [] });
    open({ genre: 'puzzle', documents: ['references/design.md'] });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['# Rules'], 'rules.md')] } });
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(saved().documents).toEqual(['references/design.md', 'references/rules.md']);
    expect(saved()).not.toHaveProperty('art');
  });

  it('says so when a picture could not be added, keeps the ones that were, and stays open with the failed one', async () => {
    vi.mocked(uploadReferences).mockImplementation(async (_id, [a, b]) => (b ? { paths: ['art/references/02-a.png'], documents: [], failed: [b] } : { paths: ['art/references/03-b.png'], documents: [], failed: [] }));
    const onSaved = vi.fn();
    const onClose = vi.fn();
    open(withReferences(1), { onSaved, onClose });
    addPictures('a', 'b');
    save();
    expect((await screen.findByRole('alert')).textContent).toBe(t('game.setup.referencesFailed', { count: '1' }));
    expect(saved().art?.references).toEqual(['art/references/01-old.png', 'art/references/02-a.png']);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByAltText('a.png')).toBeNull();
    expect(screen.getByAltText('b.png')).toBeTruthy();
    expect(revoke).toHaveBeenCalledWith('blob:a.png');
    expect(revoke).not.toHaveBeenCalledWith('blob:b.png');

    // Trying again uploads only the picture that failed, next to the saved ones.
    save();
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalledTimes(2));
    expect(uploadReferences).toHaveBeenLastCalledWith('game', [expect.objectContaining({ url: 'blob:b.png' })], ['art/references/01-old.png', 'art/references/02-a.png']);
    expect(saved(1).art?.references).toEqual(['art/references/01-old.png', 'art/references/02-a.png', 'art/references/03-b.png']);
  });

  it('lets go of the picture previews when closed without saving', async () => {
    const view = open(withReferences(0));
    addPictures('a');
    view.unmount();
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:a.png'));
  });
});
