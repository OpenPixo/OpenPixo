// @vitest-environment jsdom
import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  gameFolderNameProblem,
  type CreateGameFromTemplateResponse,
  type GameTemplateSummary,
  type MotionCharacter,
  type StoreCatalogItem,
} from '@openpixo/contracts';
import { isOpenPixoHostAvailable, pickHostWorkingDir, authorizeHostGameParent } from '@openpixo/host';
import { NewGameDialog } from '../../src/components/NewGameDialog';
import {
  isAbsoluteFolderPath,
  pickerTokenExpiry,
  previewGameTarget,
  splitTemplateName,
} from '../../src/components/new-game-target';
import { checkGameTarget, fetchGameTemplates, GameTemplateRequestError } from '../../src/state/game-templates';
import { createGameFromTemplate } from '../../src/components/NewGameDialog.api';
import { fetchProjectLocations } from '../../src/state/project-locations';
import { fetchStoreCatalog, installStoreItem } from '../../src/state/store';
import { fetchMotionCharacters, installMotion } from '../../src/providers/motion';
import { saveGameSetup, uploadReferences } from '../../src/components/new-game/game-setup-api';
import { openExternalUrl } from '../../src/providers/registry';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';

const localeState = vi.hoisted(() => ({ locale: 'en' as 'en' | 'zh-CN' }));
function translate(key: keyof typeof en, vars?: Record<string, string>) {
  const dict = localeState.locale === 'zh-CN' ? zhCN : en;
  return dict[key].replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? `{${name}}`);
}

vi.mock('../../src/i18n', () => ({
  useT: () => translate,
  useI18n: () => ({ t: translate, locale: localeState.locale }),
}));
vi.mock('../../src/state/projects', () => ({ pickLocalFolderPath: vi.fn() }));
vi.mock('../../src/components/NewGameDialog.api', () => ({ createGameFromTemplate: vi.fn() }));
vi.mock('../../src/state/project-locations', () => ({ fetchProjectLocations: vi.fn() }));
vi.mock('../../src/state/store', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/state/store')>()),
  fetchStoreCatalog: vi.fn(),
  installStoreItem: vi.fn(),
}));
vi.mock('../../src/providers/motion', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/providers/motion')>()),
  fetchMotionCharacters: vi.fn(),
  installMotion: vi.fn(),
}));
vi.mock('../../src/components/new-game/game-setup-api', () => ({ saveGameSetup: vi.fn(), uploadReferences: vi.fn() }));
vi.mock('../../src/providers/registry', () => ({ openExternalUrl: vi.fn() }));
vi.mock('@openpixo/host', () => ({ isOpenPixoHostAvailable: vi.fn(), pickHostWorkingDir: vi.fn(), authorizeHostGameParent: vi.fn() }));
vi.mock('../../src/state/game-templates', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/state/game-templates')>()),
  checkGameTarget: vi.fn(),
  createGameFromTemplate: vi.fn(),
  fetchGameTemplates: vi.fn(),
}));

const created: CreateGameFromTemplateResponse = {
  project: { id: 'game-id', name: 'tiny-game', skillId: null, createdAt: 1, updatedAt: 1 },
  conversationId: 'conversation-id',
  entryFile: 'index.html',
  git: { status: 'skipped', reasonCode: 'GIT_MISSING' },
};
const pickerToken = `nonce~${new Date(Date.now() + 60_000).toISOString()}~sig`;

const sampleTemplate: GameTemplateSummary = {
  id: 'phaser3-sample-platformer',
  name: 'Sample: pixel platformer',
  nameZhCN: '示例：像素平台跳跃',
  engine: 'phaser',
  description: en['game.template.phaser3-sample-platformer'],
  descriptionZhCN: zhCN['game.template.phaser3-sample-platformer'],
};

const cityNightPack: StoreCatalogItem = {
  name: 'openpixo/otome-city-night-ui',
  title: 'City Night Otome UI',
  title_i18n: { 'zh-CN': '夜城心事 · 都市乙游 UI 全套' },
  description: 'Complete UI kit for night-city visual novels.',
  kind: 'asset-pack',
  version: '1.0.0',
  engines: ['any'],
  pricing: { type: 'free', listCredits: 200 },
  license: 'LicenseRef-OpenPixo-Asset',
  tags: ['otome', 'visual-novel', 'ui'],
};

const readyMotionChar: MotionCharacter = {
  id: 'char_sora01',
  name: 'Sora',
  state: 'ready',
  mode: 'bust',
  portraitId: 'port_sora01',
  file: null,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
  job: null,
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localeState.locale = 'en';
  vi.mocked(isOpenPixoHostAvailable).mockReturnValue(true);
  vi.mocked(fetchProjectLocations).mockResolvedValue([]);
  vi.mocked(fetchStoreCatalog).mockResolvedValue({ items: [] });
  vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [], suggestions: [] });
  vi.mocked(fetchGameTemplates).mockResolvedValue({
    templates: [
      { id: 'phaser3-vite', name: 'Phaser 3 · 2D', engine: 'phaser', description: 'Starter' },
      { id: 'threejs-vite', name: 'Three.js · 3D', engine: 'threejs', description: 'Cube' },
      { id: 'godot4-2d', name: 'Godot 4 · 2D', engine: 'godot', description: 'Godot 2D' },
      sampleTemplate,
    ],
    defaultParentDir: 'C:\\Games',
  });
  vi.mocked(pickHostWorkingDir).mockResolvedValue({ ok: true, baseDir: 'C:\\Games', token: pickerToken });
  vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: true, baseDir: 'C:\\Games', token: pickerToken });
  vi.mocked(checkGameTarget).mockImplementation(async input => ({
    status: 'available',
    target: `${input.parentDir}\\${input.name}`,
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetAllMocks(); });

function DialogHost({ onCreated }: { onCreated: () => void }) {
  const [isOpen, setIsOpen] = useState(true);
  return isOpen ? <NewGameDialog onClose={() => setIsOpen(false)} onCreated={onCreated} /> : null;
}

describe('NewGameDialog (1-screen launcher)', () => {
  it('opens immediately on one screen with both 2D and 3D engines visible and zero mandatory gate', async () => {
    const onCreated = vi.fn();
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<DialogHost onCreated={onCreated} />);

    expect(await screen.findByTestId('new-game-launcher')).toBeTruthy();
    const phaserRadio = await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    const threeRadio = screen.getByRole('radio', { name: 'Three.js · 3D' });
    expect(phaserRadio.getAttribute('aria-checked')).toBe('true');
    expect(threeRadio.getAttribute('aria-checked')).toBe('false');

    fireEvent.change(screen.getByTestId('new-game-idea'), { target: { value: 'A 3D cozy floating-island builder' } });
    fireEvent.click(threeRadio);
    expect(threeRadio.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledWith(
      expect.objectContaining({
        templateId: 'threejs-vite',
        parentDir: 'C:\\Games',
        name: 'my-game',
        setup: expect.objectContaining({
          scope: 'crafted',
          pitch: 'A 3D cozy floating-island builder',
        }),
      }),
      undefined,
    ));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith({
      ok: true,
      projectId: 'game-id',
      conversationId: 'conversation-id',
      entryFile: 'index.html',
    }));
    expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBe('A 3D cozy floating-island builder');
    expect(sessionStorage.getItem('pixo:game-setup-closed:game-id')).toBe('1');
  });

  it('starts from a Workshop asset pack and Pixo Motion characters, auto-installing both and noting them in kickoff', async () => {
    const onCreated = vi.fn();
    vi.mocked(fetchStoreCatalog).mockResolvedValue({ items: [cityNightPack] });
    vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [readyMotionChar], suggestions: [] });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(installStoreItem).mockResolvedValue({
      name: cityNightPack.name,
      pluginId: cityNightPack.name,
      version: cityNightPack.version,
      projectId: 'game-id',
      folder: 'assets/packs/otome-city-night-ui',
      warnings: [],
    });
    vi.mocked(installMotion).mockResolvedValue({
      characterId: readyMotionChar.id,
      slug: 'sora',
      name: readyMotionChar.name,
      file: 'assets/motion/sora.pxmo',
      engine: 'phaser',
      player: ['src/pixo-motion.min.js'],
      playerState: 'written',
      usage: '',
    });

    render(<NewGameDialog initialPack={cityNightPack} onClose={vi.fn()} onCreated={onCreated} />);

    expect(await screen.findByTestId('new-game-pack-banner')).toBeTruthy();
    // Collapsed by default; expand the Motion drawer on demand.
    expect(screen.queryByTestId('new-game-motion-drawer')).toBeNull();
    fireEvent.click(await screen.findByTestId('new-game-pick-motion'));
    const motionBtn = await screen.findByRole('button', { name: /Sora/ });
    fireEvent.click(motionBtn);
    expect(motionBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(installStoreItem).toHaveBeenCalledWith({
      name: cityNightPack.name,
      version: cityNightPack.version,
      projectId: 'game-id',
    }));
    expect(installMotion).toHaveBeenCalledWith('char_sora01', 'game-id');
    const prompt = sessionStorage.getItem('pixo:auto-send-prompt:game-id') ?? '';
    expect(prompt).toContain('City Night Otome UI');
    expect(prompt).toContain('assets/packs/otome-city-night-ui/PACK.md');
    expect(prompt).toContain('Sora');
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
  });

  it('shows the quick sample failure in the preselected fallback dialog', async () => {
    render(
      <NewGameDialog
        initialTemplateId={sampleTemplate.id}
        onClose={vi.fn()}
        onCreated={vi.fn()}
        initialError={new GameTemplateRequestError('disk full', 500, 'CREATE_FAILED')}
      />,
    );
    expect((await screen.findByRole('alert')).textContent).toBe(en['game.createFailed']);
    expect(screen.getByText('disk full').closest('details')?.open).toBe(false);
    expect((await screen.findByRole('radio', { name: sampleTemplate.name })).getAttribute('aria-checked')).toBe('true');
  });

  it.each([false, true])('automatically creates a missing daemon default parent (host: %s)', async hostMode => {
    vi.useFakeTimers();
    vi.mocked(isOpenPixoHostAvailable).mockReturnValue(hostMode);
    vi.mocked(fetchGameTemplates).mockResolvedValue({ templates: [sampleTemplate], defaultParentDir: 'C:\\Games' });
    vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: true, baseDir: 'C:\\Games', token: pickerToken });
    vi.mocked(checkGameTarget).mockImplementation(async input => input.createParent
      ? { status: 'available', target: 'C:\\Games\\Pixel Platformer' }
      : { status: 'invalid-parent', reasonCode: 'PARENT_NOT_FOUND' });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);

    render(<NewGameDialog initialTemplateId={sampleTemplate.id} onClose={vi.fn()} onCreated={vi.fn()} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect((screen.getByRole('checkbox', { name: 'Create this folder' }) as HTMLInputElement).checked).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(screen.getByText('Ready to create')).toBeTruthy();

    fireEvent.click(screen.getByTestId('new-game-submit'));
    await act(async () => {});
    expect(createGameFromTemplate).toHaveBeenCalledWith(
      expect.objectContaining({ parentDir: 'C:\\Games', createParent: true }),
      hostMode ? pickerToken : undefined,
    );
    if (hostMode) expect(authorizeHostGameParent).toHaveBeenCalledWith('C:\\Games');
  });

  it('auto-vouches for untouched default folder on desktop host picker-required', async () => {
    vi.useFakeTimers();
    const parentDir = 'C:\\Documents\\OpenPixo Games';
    vi.mocked(fetchGameTemplates).mockResolvedValue({ templates: [sampleTemplate], defaultParentDir: parentDir });
    vi.mocked(checkGameTarget).mockImplementation(async (_input, token) => token ? { status: 'available' } : { status: 'picker-required' });
    vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: true, baseDir: parentDir, token: pickerToken });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);

    render(<NewGameDialog initialTemplateId={sampleTemplate.id} onClose={vi.fn()} onCreated={vi.fn()} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(authorizeHostGameParent).toHaveBeenCalledWith(parentDir);
    expect(pickHostWorkingDir).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('new-game-submit'));
    await act(async () => {});
    expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ parentDir }), pickerToken);
  });

  it('treats a retyped default folder as the default again after its host confirmation lapsed', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z') });
    const parentDir = 'C:\\Documents\\OpenPixo Games';
    const tokenFor = (minute: number) => `n${minute}~${new Date(Date.parse('2026-12-05T10:00:00Z') + (minute + 1) * 60_000).toISOString()}~sig`;
    vi.mocked(fetchGameTemplates).mockResolvedValue({ templates: [sampleTemplate], defaultParentDir: parentDir });
    vi.mocked(checkGameTarget).mockImplementation(async (_input, token) => token ? { status: 'available' } : { status: 'picker-required' });
    vi.mocked(authorizeHostGameParent)
      .mockResolvedValueOnce({ ok: true, baseDir: parentDir, token: tokenFor(0) })
      .mockResolvedValueOnce({ ok: true, baseDir: parentDir, token: tokenFor(2) });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);

    render(<NewGameDialog initialTemplateId={sampleTemplate.id} onClose={vi.fn()} onCreated={vi.fn()} />);
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(authorizeHostGameParent).toHaveBeenCalledTimes(1);

    const parentInput = screen.getByLabelText(en['game.dialog.location']);
    fireEvent.change(parentInput, { target: { value: 'D:\\Elsewhere' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    expect(screen.getByText(en['game.dialog.locationPicker'])).toBeTruthy();

    // The silent host confirmation of the default lapses while the user looks elsewhere.
    await act(async () => { await vi.advanceTimersByTimeAsync(90_000); });
    fireEvent.change(parentInput, { target: { value: parentDir } });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });

    expect(screen.queryByText(en['game.dialog.locationExpired'])).toBeNull();
    expect(authorizeHostGameParent).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId('new-game-submit'));
    await act(async () => {});
    expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ parentDir }), tokenFor(2));
  });

  it('blocks Create when selected engine is missing, and offers download, recheck, locate and switch', async () => {
    const onOpenEngineSettings = vi.fn();
    vi.mocked(fetchGameTemplates).mockResolvedValue({
      templates: [
        { id: 'phaser3-vite', name: 'Phaser 3 · 2D', engine: 'phaser', description: 'Web' },
        { id: 'godot4-2d', name: 'Godot 4 · 2D', engine: 'godot', description: 'Godot' },
      ],
      engines: [
        { engine: 'phaser', name: 'Node / npm', templates: [{ id: 'phaser3-vite', name: 'Phaser 3 · 2D' }], available: true, missingTools: [] },
        { engine: 'godot', name: 'Godot 4', templates: [{ id: 'godot4-2d', name: 'Godot 4 · 2D' }], available: false, missingTools: ['godot'] },
      ],
      defaultParentDir: 'C:\\Games',
    });

    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} onOpenEngineSettings={onOpenEngineSettings} onOpenFolder={vi.fn()} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Godot 4 · 2D' }));
    const panel = screen.getByTestId('engine-missing');
    expect(panel).toBeTruthy();
    expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: en['game.wizard.existingProjectOpen'] })).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: /Download Godot/ }));
    expect(openExternalUrl).toHaveBeenCalledWith('https://godotengine.org/download/windows/');

    fireEvent.click(within(panel).getByRole('button', { name: /Use Phaser 3 instead/ }));
    expect(screen.queryByTestId('engine-missing')).toBeNull();
    expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(false);
  });

  it('uploads initial reference images and preserves Home prompt word for word', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL: vi.fn() });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/01-mood.png'], failed: [] });
    vi.mocked(saveGameSetup).mockResolvedValue({ setup: {}, missingSteps: [] });

    render(<NewGameDialog initialPrompt="A neon stealth tactics game" initialFiles={[file]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    fireEvent.click(screen.getByTestId('new-game-submit'));

    await waitFor(() => expect(uploadReferences).toHaveBeenCalledWith('game-id', [expect.objectContaining({ file })]));
    expect(saveGameSetup).toHaveBeenCalledWith('game-id', expect.objectContaining({
      art: expect.objectContaining({ references: ['art/references/01-mood.png'] }),
    }));
    expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBe('A neon stealth tactics game');
  });

  it('says so when a reference image could not be added, before opening the game', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL: vi.fn() });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockImplementation(async (_id, references) => ({ paths: [], failed: [...references] }));
    const onCreated = vi.fn();

    render(<NewGameDialog initialFiles={[file]} onClose={vi.fn()} onCreated={onCreated} />);
    await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    fireEvent.click(screen.getByTestId('new-game-submit'));

    expect((await screen.findByRole('alert')).textContent).toBe(translate('game.launcher.referencesFailed', { count: '1' }));
    expect(onCreated).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.openGame'] }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ ok: true, projectId: 'game-id' })));
  });

  it('keeps reference thumbnails under StrictMode and lets go of them on unmount', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL });
    const view = render(<StrictMode><NewGameDialog initialFiles={[file]} onClose={vi.fn()} onCreated={vi.fn()} /></StrictMode>);
    await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    await act(async () => { await Promise.resolve(); });
    expect(revokeObjectURL).not.toHaveBeenCalled();
    view.unmount();
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:mood'));
  });

  it('auto-reveals More Settings when the target folder already exists', async () => {
    vi.mocked(checkGameTarget).mockResolvedValue({ status: 'exists', target: 'C:\\Games\\my-game' });
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('new-game-more').getAttribute('data-open')).toBe('true'));
    expect(screen.getByText(en['game.dialog.nameExists'])).toBeTruthy();
  });

  it('maps a daemon reason into Chinese and keeps unknown details in a disclosure', async () => {
    localeState.locale = 'zh-CN';
    vi.mocked(createGameFromTemplate).mockRejectedValue(new GameTemplateRequestError('disk full', 500, 'CREATE_FAILED'));
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    fireEvent.click(screen.getByTestId('new-game-submit'));
    expect((await screen.findByRole('alert')).textContent).toBe(zhCN['game.createFailed']);
    expect(screen.getByText('disk full').closest('details')?.open).toBe(false);
  });
});

describe('new game target helpers', () => {
  it('previews in the parent separator style and keeps bare roots', () => {
    expect(previewGameTarget('C:\\Games\\\\', 'g')).toEqual({ parent: 'C:\\Games\\', name: 'g' });
    expect(previewGameTarget('C:\\', 'g')).toEqual({ parent: 'C:\\', name: 'g' });
    expect(previewGameTarget('/home/me/games/', 'g')).toEqual({ parent: '/home/me/games/', name: 'g' });
    expect(previewGameTarget('/', 'g')).toEqual({ parent: '/', name: 'g' });
  });

  it('recognises absolute paths, token expiry, and template labels', () => {
    expect(isAbsoluteFolderPath('C:\\x')).toBe(true);
    expect(isAbsoluteFolderPath('\\\\server\\share')).toBe(true);
    expect(isAbsoluteFolderPath('games')).toBe(false);
    expect(isAbsoluteFolderPath('C:games')).toBe(false);
    expect(pickerTokenExpiry('n~2026-01-01T00:00:00.000Z~s')).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
    expect(pickerTokenExpiry('garbage')).toBeNull();
    expect(splitTemplateName('Godot 4 · 3D')).toEqual({ engine: 'Godot 4', dimension: '3D' });
    expect(splitTemplateName('Custom')).toEqual({ engine: 'Custom', dimension: null });
  });

  it('shares the daemon folder-name rule', () => {
    expect(gameFolderNameProblem('my-game')).toBeNull();
    expect(gameFolderNameProblem('a\\b')).toBe('characters');
    expect(gameFolderNameProblem('a/b')).toBe('characters');
    expect(gameFolderNameProblem('a..b')).toBe('dots');
    expect(gameFolderNameProblem('game.')).toBe('trailing');
    expect(gameFolderNameProblem('LPT1.txt')).toBe('reserved');
  });
});
