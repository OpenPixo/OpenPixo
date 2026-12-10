// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameProjectSetup } from '@openpixo/contracts';
import { GameSetupDialog } from '../../../src/components/project-start/GameSetupDialog';
import { saveGameSetup, uploadReferences } from '../../../src/components/new-game/game-setup-api';
import type { WizardReference } from '../../../src/components/new-game/wizard-state';
import { I18nProvider, tForLanguageTag } from '../../../src/i18n';

vi.mock('../../../src/components/new-game/game-setup-api', () => ({ saveGameSetup: vi.fn(), uploadReferences: vi.fn() }));

/**
 * The wizard's steps are covered elsewhere; here it is a stand-in that adds
 * pictures, saves and cancels, so the dialog's own save logic is what runs.
 */
vi.mock('../../../src/components/new-game/GameSetupWizard', () => ({
  GameSetupWizard: (props: {
    references: WizardReference[]; onReferencesChange: (next: WizardReference[]) => void;
    summary: { extraReferences?: number }; error: ReactNode; onFinish: () => void; onClosed: () => void;
  }) => (
    <div>
      <span data-testid="existing">{props.summary.extraReferences ?? 0}</span>
      <span data-testid="pending">{props.references.length}</span>
      <button type="button" onClick={() => props.onReferencesChange([...props.references, ...pictures.splice(0)])}>add</button>
      <button type="button" onClick={props.onFinish}>save</button>
      <button type="button" onClick={props.onClosed}>cancel</button>
      {props.error}
    </div>
  ),
}));

const t = tForLanguageTag('en')!;
let pictures: WizardReference[] = [];
const picture = (id: string): WizardReference => ({ id, file: new File(['png'], `${id}.png`, { type: 'image/png' }), url: `blob:${id}` });
const withReferences = (count: number): GameProjectSetup => ({
  genre: 'puzzle',
  art: { references: Array.from({ length: count }, (_, index) => `art/references/0${index + 1}-old.png`) },
});

let revoke: ReturnType<typeof vi.fn>;
beforeEach(() => {
  pictures = [];
  revoke = vi.fn();
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(), revokeObjectURL: revoke });
  vi.mocked(saveGameSetup).mockReset().mockImplementation(async (_id, setup) => ({ setup, missingSteps: [] }));
  vi.mocked(uploadReferences).mockReset();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function open(setup: GameProjectSetup, handlers: { onClose?: () => void; onSaved?: () => void } = {}) {
  return render(
    <I18nProvider initial="en">
      <GameSetupDialog projectId="game" setup={setup} onClose={handlers.onClose ?? vi.fn()} onSaved={handlers.onSaved ?? vi.fn()} />
    </I18nProvider>,
  );
}

describe('GameSetupDialog references', () => {
  it('writes nothing when the new pictures would take the game past the limit', async () => {
    open(withReferences(4));
    pictures = [picture('a'), picture('b'), picture('c'), picture('d')];
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(uploadReferences).not.toHaveBeenCalled();
    expect(saveGameSetup).not.toHaveBeenCalled();
  });

  it('names new pictures around the ones the game already has', async () => {
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/03-a.png'], failed: [] });
    open(withReferences(2));
    pictures = [picture('a')];
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalled());
    expect(uploadReferences).toHaveBeenCalledWith('game', [expect.objectContaining({ id: 'a' })], ['art/references/01-old.png', 'art/references/02-old.png']);
    expect(vi.mocked(saveGameSetup).mock.calls[0]![1]?.art?.references).toEqual(['art/references/01-old.png', 'art/references/02-old.png', 'art/references/03-a.png']);
  });

  it('says so when a picture could not be added, keeps the ones that were, and stays open with the failed one', async () => {
    const a = picture('a');
    const b = picture('b');
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/02-a.png'], failed: [b] });
    const onSaved = vi.fn();
    open(withReferences(1), { onSaved });
    pictures = [a, b];
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'save' }));

    expect((await screen.findByRole('alert')).textContent).toBe(t('game.setup.referencesFailed', { count: '1' }));
    expect(vi.mocked(saveGameSetup).mock.calls[0]![1]?.art?.references).toEqual(['art/references/01-old.png', 'art/references/02-a.png']);
    expect(onSaved).toHaveBeenCalledOnce();
    expect(screen.getByTestId('pending').textContent).toBe('1');
    expect(screen.getByTestId('existing').textContent).toBe('2');
    expect(revoke).toHaveBeenCalledWith('blob:a');
    expect(revoke).not.toHaveBeenCalledWith('blob:b');

    // Trying again uploads only the picture that failed, next to the saved ones.
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/03-b.png'], failed: [] });
    fireEvent.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => expect(saveGameSetup).toHaveBeenCalledTimes(2));
    expect(uploadReferences).toHaveBeenLastCalledWith('game', [b], ['art/references/01-old.png', 'art/references/02-a.png']);
    expect(vi.mocked(saveGameSetup).mock.calls[1]![1]?.art?.references)
      .toEqual(['art/references/01-old.png', 'art/references/02-a.png', 'art/references/03-b.png']);
  });

  it('lets go of the picture previews when closed without saving', () => {
    const view = open(withReferences(0));
    pictures = [picture('a')];
    fireEvent.click(screen.getByRole('button', { name: 'add' }));
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }));
    view.unmount();
    return waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:a'));
  });
});
