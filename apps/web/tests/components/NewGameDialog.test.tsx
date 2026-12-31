// @vitest-environment jsdom
import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  gameFolderNameProblem,
  type ArtStyle,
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
import { fetchDaemonConfig } from '../../src/state/config';
import { listArtStyles } from '../../src/providers/styles';
import { resetStudioCacheForTests } from '../../src/components/studio/studio-cache';
import { fetchStoreCatalog, installStoreItem } from '../../src/state/store';
import { fetchMotionCharacters, installMotion } from '../../src/providers/motion';
import { saveGameSetup, uploadReferences } from '../../src/components/new-game/game-setup-api';
import { openExternalUrl } from '../../src/providers/registry';
import { confirmAsUser, resetUserConfirmationsForTests } from '../../src/providers/user-confirmation';
import { UserConfirmationHost } from '../../src/components/UserConfirmationHost';
import { en } from '../../src/i18n/locales/en';
import { zhCN } from '../../src/i18n/locales/zh-CN';

const localeState = vi.hoisted(() => ({ locale: 'en' as 'en' | 'zh-CN' }));
const account = (id: string | null) => ({ availability: 'available', signedIn: !!id, user: id ? { id } : null });
let session: ReturnType<typeof account>;
vi.mock('../../src/hooks/useOpenPixoAccount', () => ({
  useOpenPixoAccount: () => ({ status: session }),
}));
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
vi.mock('../../src/state/config', () => ({ fetchDaemonConfig: vi.fn() }));
vi.mock('../../src/providers/styles', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/providers/styles')>()),
  listArtStyles: vi.fn(),
}));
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

const look = (id: string, title: string, dimension: Array<'2d' | '3d'>, medium: string[]): ArtStyle =>
  ({ id, title, description: '', dimension, medium, previews: [] }) as unknown as ArtStyle;
const looks = [
  look('pixel-16-bit', '16-bit Pixel', ['2d'], ['pixel']), look('cel-anime', 'Cel Anime', ['2d'], ['painted']),
  look('low-poly-3d', 'Low-poly 3D', ['3d'], ['3d']), look('painted-fantasy', 'Painted Fantasy', ['2d'], ['painted']),
];

/** The engine row, once the starters and the suggested folder have loaded: Create does nothing before that. */
async function engineRow() {
  await waitFor(() => expect(screen.getByTestId('engine-now').querySelector('strong')).toBeTruthy());
  await act(async () => {});
  return screen.getByTestId('engine-now');
}
function selectedStarter() {
  return screen.getByTestId('engine-now').querySelector('strong')?.textContent;
}
async function showEngines() {
  await engineRow();
  fireEvent.click(screen.getByRole('button', { name: translate('game.engine.change') }));
}

beforeEach(() => {
  session = account('one');
  localStorage.clear();
  sessionStorage.clear();
  localeState.locale = 'en';
  vi.mocked(isOpenPixoHostAvailable).mockReturnValue(true);
  vi.mocked(fetchDaemonConfig).mockResolvedValue(null);
  vi.mocked(listArtStyles).mockResolvedValue(looks);
  vi.mocked(fetchStoreCatalog).mockResolvedValue({ items: [] });
  vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [], suggestions: [] });
  vi.mocked(fetchGameTemplates).mockResolvedValue({
    templates: [
      { id: 'phaser3-vite', name: 'Phaser 3 · 2D', engine: 'phaser', description: 'Starter' },
      { id: 'threejs-vite', name: 'Three.js · 3D', engine: 'threejs', description: 'Cube' },
      { id: 'godot4-2d', name: 'Godot 4 · 2D', engine: 'godot', description: 'Godot 2D' },
      { id: 'phaser3-story', name: 'Phaser story · 2D', engine: 'phaser', genres: ['visual-novel'], description: 'Story' },
      { id: 'godot4-story', name: 'Godot story · 2D', engine: 'godot', genres: ['visual-novel'], description: 'Story' },
      { id: 'phaser3-survivors', name: 'Phaser survivors · 2D', engine: 'phaser', genres: ['survivors'], description: 'Survivors',
        perspectives: ['top-down-2d'], architecture: { world: 'arena', combat: 'auto', progression: 'run-upgrades' } },
      { id: 'test-multi-genre', name: 'Custom kit · 2D', engine: 'phaser', genres: ['action-rpg', 'hack-slash', 'roguelike'], description: 'Custom kit',
        perspectives: ['isometric-2d'], architecture: { world: 'rooms', combat: 'active', progression: 'loot' } },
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
afterEach(() => { cleanup(); resetStudioCacheForTests(); vi.useRealTimers(); vi.resetAllMocks(); });

function DialogHost({ onCreated }: { onCreated: () => void }) {
  const [isOpen, setIsOpen] = useState(true);
  return isOpen ? <NewGameDialog onClose={() => setIsOpen(false)} onCreated={onCreated} /> : null;
}

describe('NewGameDialog (1-screen launcher)', () => {
  it('shares a pending library across reopen and never shows it after sign-out', async () => {
    let complete!: () => void;
    vi.mocked(fetchMotionCharacters).mockReturnValue(new Promise(resolve => {
      complete = () => resolve({ characters: [readyMotionChar], suggestions: [] });
    }));
    const dialog = () => <DialogHost onCreated={vi.fn()} />;
    render(dialog()).unmount();
    const view = render(dialog());
    await act(async () => { complete(); });
    expect(await screen.findByTestId('new-game-pick-motion')).toBeTruthy();
    expect(fetchMotionCharacters).toHaveBeenCalledTimes(1);
    session = account(null);
    view.rerender(dialog());
    expect(screen.queryByTestId('new-game-pick-motion')).toBeNull();
    expect(fetchMotionCharacters).toHaveBeenCalledTimes(1);
  });

  it('opens on one screen with nothing to fill in, and any engine one click away', async () => {
    const onCreated = vi.fn();
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<DialogHost onCreated={onCreated} />);

    expect(await screen.findByTestId('new-game-launcher')).toBeTruthy();
    expect((await engineRow()).textContent).toBe(`Phaser 3 · 2D${en['game.engine.auto']}`);
    expect(screen.queryByRole('radio', { name: 'Phaser 3 · 2D' })).toBeNull();
    await showEngines();
    const phaserRadio = screen.getByRole('radio', { name: 'Phaser 3 · 2D' });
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
        projectName: '3D cozy floating-island builder',
        setup: expect.objectContaining({
          // The first game: "3 to 15 days" stood marked here, and a beginner nearly left (2026-12-31).
          scope: 'quick',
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
    expect(localStorage.getItem('pixo:game-setup-closed:game-id')).toBe('1');
  });

  describe('genre kits', () => {
    async function openSettings(initialPack?: StoreCatalogItem) {
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} initialPack={initialPack} />);
      await showEngines();
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
      return screen.getByLabelText(en['game.launcher.optionalGenre']);
    }

    it('follows the matching kit until the user chooses a starter', async () => {
      const genre = await openSettings();
      fireEvent.change(genre, { target: { value: 'visual-novel' } });
      expect(selectedStarter()).toBe('Phaser story · 2D');
      fireEvent.change(genre, { target: { value: 'survivors' } });
      expect(selectedStarter()).toBe('Phaser survivors · 2D');
      fireEvent.change(genre, { target: { value: '' } });
      expect(selectedStarter()).toBe('Phaser 3 · 2D');
    });

    it('does not offer a flat arena to an isometric game even after an explicit kit choice', async () => {
      const genre = await openSettings();
      expect(screen.queryByText(/requires/)).toBeNull();
      fireEvent.change(genre, { target: { value: 'survivors' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Phaser survivors · 2D' }));
      const view = screen.getByLabelText(en['game.launcher.optionalPerspective']);
      fireEvent.change(view, { target: { value: 'isometric-2d' } });
      expect(screen.queryByRole('radio', { name: 'Phaser survivors · 2D' })).toBeNull();
      expect(selectedStarter()).toBe('Phaser 3 · 2D');
      expect(screen.getByText(/Phaser survivors · 2D requires Perspective \(2D top-down\)/)).toBeTruthy();
      fireEvent.change(genre, { target: { value: 'roguelike' } });
      expect(selectedStarter()).toBe('Custom kit · 2D');
      expect(screen.queryByText(/Phaser survivors · 2D requires/)).toBeNull();
      fireEvent.change(view, { target: { value: 'isometric-3d' } });
      expect(selectedStarter()).toBe('Three.js · 3D');
      fireEvent.change(view, { target: { value: 'top-down-2d' } });
      fireEvent.change(genre, { target: { value: 'survivors' } });
      expect(selectedStarter()).toBe('Phaser survivors · 2D');
    });

    it('resolves shared dependencies in the preview and submits just the selected helpers', async () => {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      await openSettings();
      fireEvent.click(screen.getByText(en['game.launcher.modules.customize']));
      const toggle = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement;
      fireEvent.click(toggle('loot'));
      expect(toggle('inventory').checked).toBe(true);
      expect(toggle('inventory').disabled).toBe(true);
      expect(toggle('equipment').disabled).toBe(true);
      fireEvent.click(toggle('crafting'));
      fireEvent.click(toggle('loot'));
      expect(toggle('equipment').checked).toBe(false);
      expect(toggle('inventory').checked).toBe(true);
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
      expect(vi.mocked(createGameFromTemplate).mock.calls[0]?.[0].setup?.modules).toEqual(['crafting']);
    });

    it('omits hidden helpers when the chosen starter cannot install them', async () => {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      const genre = await openSettings();
      fireEvent.click(screen.getByText(en['game.launcher.modules.customize']));
      fireEvent.click(screen.getByRole('checkbox', { name: 'loot' }));
      fireEvent.change(genre, { target: { value: 'visual-novel' } });
      expect(selectedStarter()).toBe('Phaser story · 2D');
      expect(screen.queryByText(en['game.launcher.modules.customize'])).toBeNull();
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
      expect(vi.mocked(createGameFromTemplate).mock.calls[0]?.[0].setup?.modules).toBeUndefined();
    });

    it('previews only the code modules the chosen starter will include', async () => {
      const genre = await openSettings();
      const set = (field: 'world' | 'combat' | 'progression', value: string) =>
        fireEvent.change(screen.getByLabelText(en[`game.launcher.architecture.${field}`]), { target: { value } });
      fireEvent.change(genre, { target: { value: 'puzzle' } });
      expect(screen.queryByText(/Includes code modules/)).toBeNull();
      set('world', 'rooms');
      set('combat', 'active');
      set('progression', 'loot');
      expect(screen.getByText('Includes code modules for maps, combat, and equipment.')).toBeTruthy();
      fireEvent.click(screen.getByRole('radio', { name: 'Godot 4 · 2D' }));
      expect(screen.queryByText(/Includes code modules/)).toBeNull();
      fireEvent.click(screen.getByRole('radio', { name: 'Three.js · 3D' }));
      expect(screen.getByText('Includes code modules for maps, combat, and equipment.')).toBeTruthy();
      set('world', '');
      set('combat', '');
      set('progression', 'run-upgrades');
      expect(screen.getByText('Includes code modules for progression.')).toBeTruthy();
      set('progression', 'persistent');
      expect(screen.queryByText(/Includes code modules/)).toBeNull();
      set('progression', 'run-upgrades');
      fireEvent.change(genre, { target: { value: 'survivors' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Phaser survivors · 2D' }));
      expect(screen.queryByText(/Includes code modules/)).toBeNull();
    });

    it('applies world, combat and progression independently and submits only explicit preferences', async () => {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      const genre = await openSettings();
      fireEvent.change(genre, { target: { value: 'action-rpg' } });
      expect(selectedStarter()).toBe('Custom kit · 2D');
      const world = screen.getByLabelText(en['game.launcher.architecture.world']);
      const combat = screen.getByLabelText(en['game.launcher.architecture.combat']);
      const progression = screen.getByLabelText(en['game.launcher.architecture.progression']);
      for (const [field, incompatible, compatible] of [
        [world, 'dungeon', 'rooms'], [combat, 'turn-based', 'active'], [progression, 'persistent', 'loot'],
      ] as const) {
        fireEvent.change(field, { target: { value: incompatible } });
        expect(selectedStarter()).toBe('Phaser 3 · 2D');
        expect(screen.queryByRole('radio', { name: 'Custom kit · 2D' })).toBeNull();
        const description = incompatible === 'turn-based' ? en['game.launcher.architecture.plain']
          : translate('game.launcher.architecture.kit', { features: en['game.launcher.modules.action-rpg'] });
        expect(screen.getByText(description)).toBeTruthy();
        expect(screen.getByText(/Custom kit · 2D requires/).textContent).toContain(field.querySelector(`option[value="${compatible}"]`)!.textContent);
        fireEvent.change(field, { target: { value: compatible } });
        expect(selectedStarter()).toBe('Custom kit · 2D');
        expect(screen.queryByText(/Custom kit · 2D requires/)).toBeNull();
      }
      fireEvent.change(combat, { target: { value: '' } });
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledOnce());
      const input = vi.mocked(createGameFromTemplate).mock.calls[0]![0];
      expect(input.templateId).toBe('test-multi-genre');
      expect(input.setup?.architecture).toStrictEqual({ world: 'rooms', progression: 'loot' });
      expect(input.setup?.perspective).toBeUndefined();
    });

    it('explains the chosen kit in Chinese and keeps an unsupported combination on a plain starter', async () => {
      localeState.locale = 'zh-CN';
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await showEngines();
      fireEvent.click(screen.getByRole('button', { name: zhCN['game.launcher.moreSettings'] }));
      fireEvent.change(screen.getByLabelText(zhCN['game.launcher.optionalGenre']), { target: { value: 'action-rpg' } });
      const features = [
        zhCN['game.wizard.perspective.isometric-2d'], zhCN['game.launcher.architecture.world.rooms'],
        zhCN['game.launcher.architecture.combat.active'], zhCN['game.launcher.architecture.progression.loot'],
      ].join(' · ');
      expect(screen.getByText(translate('game.launcher.architecture.kit', { features }))).toBeTruthy();
      fireEvent.click(screen.getByRole('radio', { name: 'Custom kit · 2D' }));
      fireEvent.change(screen.getByLabelText(zhCN['game.launcher.optionalPerspective']), { target: { value: 'isometric-3d' } });
      fireEvent.change(screen.getByLabelText(zhCN['game.launcher.architecture.world']), { target: { value: 'rooms' } });
      expect(screen.getByText('项目将附带地图模块的代码。')).toBeTruthy();
      fireEvent.change(screen.getByLabelText(zhCN['game.launcher.architecture.world']), { target: { value: 'dungeon' } });
      expect(screen.getByText(zhCN['game.launcher.architecture.plain'])).toBeTruthy();
      const combat = screen.getByLabelText(zhCN['game.launcher.architecture.combat']);
      fireEvent.change(combat, { target: { value: 'none' } });
      const explanation = screen.getByText(/Custom kit · 2D 仅支持/).textContent;
      expect(explanation).toContain(zhCN['game.wizard.perspective.isometric-2d']);
      expect(explanation).toContain(zhCN['game.launcher.architecture.world.rooms']);
      expect(explanation).not.toContain(zhCN['game.launcher.architecture.combat.active']);
      fireEvent.change(combat, { target: { value: '' } });
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledOnce());
      const input = vi.mocked(createGameFromTemplate).mock.calls[0]![0];
      expect(input).toMatchObject({
        templateId: 'threejs-vite', setup: { genre: 'action RPG', perspective: 'isometric-3d', controls: ['keyboard', 'mouse'] },
      });
      expect(input.setup?.architecture).toStrictEqual({ world: 'dungeon' });
    });

    it('submits the visible fallback when a genre change hides the chosen story kit', async () => {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      const genre = await openSettings();
      fireEvent.change(genre, { target: { value: 'visual-novel' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Phaser story · 2D' }));
      fireEvent.change(genre, { target: { value: 'platformer' } });
      expect(screen.queryByRole('radio', { name: 'Phaser story · 2D' })).toBeNull();
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
      expect(vi.mocked(createGameFromTemplate).mock.calls[0]?.[0]).toMatchObject({
        templateId: 'phaser3-vite', setup: { genre: 'platformer' },
      });
    });

    it('keeps an explicit choice across genres and only offers kits in a fitting perspective', async () => {
      const genre = await openSettings();
      fireEvent.click(screen.getByRole('radio', { name: 'Godot 4 · 2D' }));
      fireEvent.change(genre, { target: { value: 'survivors' } });
      expect(selectedStarter()).toBe('Godot 4 · 2D');
      fireEvent.change(screen.getByLabelText(en['game.launcher.optionalPerspective']), { target: { value: 'first-person-3d' } });
      expect(screen.queryByRole('radio', { name: 'Phaser survivors · 2D' })).toBeNull();
      expect(selectedStarter()).toBe('Three.js · 3D');
    });

    it('prefers a compatible kit for a Workshop pack and updates when the pack is removed', async () => {
      const genre = await openSettings({ ...cityNightPack, engines: ['godot'] });
      fireEvent.change(genre, { target: { value: 'visual-novel' } });
      expect(selectedStarter()).toBe('Godot story · 2D');
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.packRemove'] }));
      expect(selectedStarter()).toBe('Phaser story · 2D');
    });
  });

  describe('looks', () => {
    const setupSent = () => vi.mocked(createGameFromTemplate).mock.calls[0]![0].setup;
    async function open() {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      return { pixel: await screen.findByTestId('look-pixel-16-bit'), anime: screen.getByTestId('look-cel-anime'), lowPoly: screen.getByTestId('look-low-poly-3d') };
    }
    async function submit() {
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
    }

    it('sends one look as the starting point, and lets a click take it back', async () => {
      const { pixel, anime } = await open();
      fireEvent.click(pixel);
      fireEvent.click(anime);
      fireEvent.click(pixel);
      expect(pixel.getAttribute('aria-pressed')).toBe('false');
      await submit();
      expect(setupSent()?.art).toEqual({ styleId: 'cel-anime' });
    });

    it('sends several as looks to compare, with a written description beside them', async () => {
      const { pixel, anime } = await open();
      fireEvent.click(pixel);
      fireEvent.click(anime);
      fireEvent.change(screen.getByLabelText(en['game.look.describe']), { target: { value: 'warm evening light' } });
      await submit();
      expect(setupSent()?.art).toEqual({ styleOptions: ['pixel-16-bit', 'cel-anime'], direction: 'warm evening light' });
      expect(setupSent()?.art).not.toHaveProperty('pixelSize');
    });

    it('starts on a 3D engine for a 3D look, and only sizes the screen for pixels when every look is pixel art', async () => {
      const { pixel, lowPoly } = await open();
      fireEvent.click(lowPoly);
      expect(selectedStarter()).toBe('Three.js · 3D');
      fireEvent.click(pixel);
      expect(selectedStarter()).toBe('Phaser 3 · 2D');
      expect(screen.getByTestId('look-status').textContent).toContain(translate('game.look.is3d', { looks: 'Low-poly 3D' }));
      await submit();
      expect(setupSent()?.display).toMatchObject({ width: 1920, height: 1080 });
    });

    it('keeps a picked look in sight and in the setup whatever view is chosen after it', async () => {
      const { pixel } = await open();
      fireEvent.click(pixel);
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
      fireEvent.change(screen.getByLabelText(en['game.launcher.optionalPerspective']), { target: { value: 'first-person-3d' } });
      expect(screen.getByTestId('look-pixel-16-bit').getAttribute('aria-pressed')).toBe('true');
      await submit();
      expect(setupSent()).toMatchObject({ perspective: 'first-person-3d', art: { styleId: 'pixel-16-bit' } });
    });

    it('still makes the game when the looks cannot be loaded', async () => {
      vi.mocked(listArtStyles).mockRejectedValue(new Error('offline'));
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      expect(await screen.findByText(en['game.wizard.stylesFailed'])).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      await submit();
      expect(setupSent()).not.toHaveProperty('art');
    });
  });

  describe('engine and view disagree', () => {
    const view = () => screen.getByLabelText(en['game.launcher.optionalPerspective']) as HTMLSelectElement;
    async function open() {
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await showEngines();
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
    }

    it('opens the view again when the picked engine cannot do it, says so, and can undo just that', async () => {
      await open();
      fireEvent.change(view(), { target: { value: 'side-2d' } });
      fireEvent.click(screen.getByRole('radio', { name: 'Three.js · 3D' }));
      expect(selectedStarter()).toBe('Three.js · 3D');
      expect(view().value).toBe('');
      const notice = screen.getByTestId('engine-reopened');
      expect(notice.textContent).toContain(en['game.wizard.perspective.side-2d']);
      fireEvent.change(screen.getByTestId('new-game-idea'), { target: { value: 'typed after' } });
      fireEvent.click(within(notice).getByRole('button', { name: en['game.engine.undo'] }));
      expect(view().value).toBe('side-2d');
      expect(selectedStarter()).toBe('Phaser 3 · 2D');
      expect((screen.getByTestId('new-game-idea') as HTMLTextAreaElement).value).toBe('typed after');
      expect(screen.queryByTestId('engine-reopened')).toBeNull();
    });

    it('says when a view swaps out the engine the user picked, and can keep it', async () => {
      await open();
      fireEvent.click(screen.getByRole('radio', { name: 'Phaser 3 · 2D' }));
      fireEvent.change(view(), { target: { value: 'first-person-3d' } });
      expect(selectedStarter()).toBe('Three.js · 3D');
      const notice = screen.getByTestId('engine-replaced');
      expect(notice.textContent).toContain('Phaser 3 · 2D');
      fireEvent.click(within(notice).getByRole('button', { name: translate('game.engine.keep', { engine: 'Phaser 3 · 2D' }) }));
      expect(selectedStarter()).toBe('Phaser 3 · 2D');
      expect(view().value).toBe('');
      expect(screen.queryByTestId('engine-replaced')).toBeNull();
    });

    it('goes back to the automatic engine in one click', async () => {
      await open();
      fireEvent.click(screen.getByRole('radio', { name: 'Godot 4 · 2D' }));
      expect(screen.getByTestId('engine-now').textContent).toContain(en['game.engine.yours']);
      fireEvent.click(screen.getByRole('button', { name: en['game.engine.letAuto'] }));
      expect(screen.getByTestId('engine-now').textContent).toBe(`Phaser 3 · 2D${en['game.engine.auto']}`);
    });
  });

  it('starts on the engine the idea names, and says so', async () => {
    render(<NewGameDialog initialPrompt="照着附件的设计用 Godot 4 做这个游戏" onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    const line = () => screen.getByTestId('engine-now').textContent;
    expect(line()).toBe(`Godot 4 · 2D${en['game.engine.autoNamed']}`);
    // 2026-12-31: somebody waited for their game on the right half of the window, and it opened beside it.
    expect(screen.getByTestId('engine-window').textContent).toBe('A Godot game opens in its own window, not inside OpenPixo.');
    fireEvent.click(screen.getByRole('button', { name: en['game.engine.change'] }));
    fireEvent.click(screen.getByRole('radio', { name: 'Phaser 3 · 2D' }));
    expect(line()).toBe(`Phaser 3 · 2D${en['game.engine.yours']}`);
  });

  it('says that planning starts from the attached pictures instead of promising samples', async () => {
    render(<NewGameDialog initialPrompt="照着附件做" initialFiles={[new File(['x'], 'combat.png', { type: 'image/png' })]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    expect(screen.getByTestId('look-picker').textContent).toContain(en['game.look.pictures']);
    expect(screen.getByTestId('look-picker').textContent).not.toContain(en['game.look.none']);
  });

  describe('an idea that says 3D', () => {
    const write = (idea: string) => fireEvent.change(screen.getByTestId('new-game-idea'), { target: { value: idea } });
    const line = () => screen.getByTestId('engine-now').textContent;

    it('starts on the 3D engine and says why, until a view, a look or the user decides', async () => {
      render(<NewGameDialog initialPrompt="A small cosy 3D exploration game" onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      expect(line()).toBe(`Three.js · 3D${en['game.engine.autoFor3d']}`);

      write('A small cosy exploration game, not 3D');
      expect(line()).toBe(`Phaser 3 · 2D${en['game.engine.auto']}`);
      fireEvent.change(screen.getByLabelText(en['game.look.describe']), { target: { value: 'a real 3D world in soft colours' } });
      write('A small cosy exploration game');
      expect(line()).toBe(`Three.js · 3D${en['game.engine.autoFor3d']}`);

      // A picked look is the clearer answer, and so is a view.
      const pixel = await screen.findByTestId('look-pixel-16-bit');
      fireEvent.click(pixel);
      expect(line()).toBe(`Phaser 3 · 2D${en['game.engine.auto']}`);
      fireEvent.click(pixel);
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
      fireEvent.change(screen.getByLabelText(en['game.launcher.optionalPerspective']), { target: { value: 'side-2d' } });
      expect(line()).toBe(`Phaser 3 · 2D${en['game.engine.auto']}`);
    });

    it('never overrides the engine the user picked', async () => {
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await showEngines();
      fireEvent.click(screen.getByRole('radio', { name: 'Phaser 3 · 2D' }));
      write('一个 3D 的跑酷游戏');
      expect(line()).toBe(`Phaser 3 · 2D${en['game.engine.yours']}`);
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'phaser3-vite' }), undefined));
    });
  });

  it('lays the engines out at once for someone experienced', async () => {
    vi.mocked(fetchDaemonConfig).mockResolvedValue({ gameExperience: 'experienced' });
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    expect(await screen.findByRole('radio', { name: 'Three.js · 3D' })).toBeTruthy();
  });

  it('takes a genre that is not in the list, in the user\'s own words', async () => {
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
    fireEvent.change(screen.getByLabelText(en['game.launcher.optionalGenre']), { target: { value: 'custom' } });
    fireEvent.change(screen.getByLabelText(en['game.wizard.genreCustomPlaceholder']), { target: { value: 'rhythm fighter' } });
    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
    expect(vi.mocked(createGameFromTemplate).mock.calls[0]![0].setup?.genre).toBe('rhythm fighter');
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

  describe('a pack or character that could not be added', () => {
    const installedPack = {
      name: cityNightPack.name, pluginId: cityNightPack.name, version: cityNightPack.version,
      projectId: 'game-id', folder: 'assets/packs/city-night', warnings: [],
    };
    const installedSora = {
      characterId: readyMotionChar.id, slug: 'sora', name: 'Sora', file: 'assets/motion/sora.pxmo',
      engine: 'phaser' as const, player: [], playerState: 'written' as const, usage: '',
    };
    const sent = () => sessionStorage.getItem('pixo:auto-send-prompt:game-id') ?? '';
    async function make(onCreated = vi.fn()) {
      vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [readyMotionChar], suggestions: [] });
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog initialPack={cityNightPack} initialPrompt="A night city story" onClose={vi.fn()} onCreated={onCreated} />);
      await engineRow();
      fireEvent.click(await screen.findByTestId('new-game-pick-motion'));
      fireEvent.click(await screen.findByRole('button', { name: /Sora/ }));
      fireEvent.click(screen.getByTestId('new-game-submit'));
      return onCreated;
    }

    it('is named, and the agent is told only about what is there', async () => {
      vi.mocked(installStoreItem).mockRejectedValue(new Error('offline'));
      vi.mocked(installMotion).mockResolvedValue(installedSora);
      const onCreated = await make();
      expect((await screen.findByRole('alert')).textContent).toBe(translate('game.launcher.assetsFailed', { names: 'City Night Otome UI' }));
      expect(onCreated).not.toHaveBeenCalled();
      expect((screen.getByTestId('new-game-idea') as HTMLTextAreaElement).disabled).toBe(true);
      expect(screen.getByTestId('new-game-pack-banner').textContent).not.toContain(en['game.launcher.packAttached']);
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.openGame'] }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
      expect(sent()).toContain('A night city story');
      expect(sent()).toContain('Sora');
      expect(sent()).not.toContain('City Night');
    });

    it('can be tried again alone, and the game opens once it is there', async () => {
      vi.mocked(installStoreItem).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(installedPack);
      vi.mocked(installMotion).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(installedSora);
      const onCreated = await make();
      expect((await screen.findByRole('alert')).textContent).toBe(translate('game.launcher.assetsFailed', { names: 'City Night Otome UI and Sora' }));
      const again = () => fireEvent.click(screen.getByRole('button', { name: en['game.launcher.assetsRetry'] }));
      again();
      await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(translate('game.launcher.assetsFailed', { names: 'Sora' })));
      expect(onCreated).not.toHaveBeenCalled();
      again();
      await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
      expect(installStoreItem).toHaveBeenCalledTimes(2);
      expect(createGameFromTemplate).toHaveBeenCalledTimes(1);
      expect(sent()).toContain('assets/packs/city-night/PACK.md');
      expect(sent()).toContain('Sora');
    });

    it('never makes a second game when opening the first one fails', async () => {
      vi.mocked(installStoreItem).mockResolvedValue(installedPack);
      vi.mocked(installMotion).mockResolvedValue(installedSora);
      const onCreated = await make(vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined));
      expect((await screen.findByRole('alert')).textContent).toBe(en['store.action.openFailed']);
      expect(screen.queryByRole('button', { name: en['game.launcher.assetsRetry'] })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: en['game.launcher.openGame'] }));
      await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(2));
      expect(createGameFromTemplate).toHaveBeenCalledTimes(1);
    });

    it('says before the game is made that a pack needs a sign-in, and offers it', async () => {
      session = account(null);
      const view = render(<NewGameDialog initialPack={cityNightPack} onClose={vi.fn()} onCreated={vi.fn()} />);
      const banner = await screen.findByTestId('new-game-pack-banner');
      expect(banner.textContent).toContain(en['workshop.pack.signInHint']);
      expect(banner.textContent).not.toContain(en['game.launcher.packAttached']);
      fireEvent.click(within(banner).getByRole('button', { name: en['account.signIn'] }));
      expect(await screen.findByRole('dialog', { name: en['onboarding.accountTitle'] })).toBeTruthy();
      session = account('one');
      view.rerender(<NewGameDialog initialPack={cityNightPack} onClose={vi.fn()} onCreated={vi.fn()} />);
      expect(banner.textContent).toContain(en['game.launcher.packAttached']);
    });
  });

  it('takes only the moving characters the chosen engine can play, and says why the others stay out', async () => {
    const livingCg: MotionCharacter = { ...readyMotionChar, id: 'char_cg01', name: 'Night Rain', mode: 'living-cg' };
    vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [readyMotionChar, livingCg], suggestions: [] });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(installMotion).mockResolvedValue({ characterId: readyMotionChar.id, slug: 'sora', name: 'Sora', file: 'assets/characters/sora.pxmo', engine: 'godot', player: [], playerState: 'written', usage: '' });
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    // both go into the Phaser game that is offered first
    fireEvent.click(await screen.findByTestId('new-game-pick-motion'));
    for (const name of [/Sora/, /Night Rain/]) fireEvent.click(await screen.findByRole('button', { name }));
    expect(screen.queryByTestId('new-game-motion-unplayable')).toBeNull();
    // a Godot game cannot play the Living CG: it is said before the game is made
    await showEngines();
    fireEvent.click(await screen.findByRole('radio', { name: 'Godot 4 · 2D' }));
    const said = screen.getByTestId('new-game-motion-unplayable').textContent!;
    expect(said).toContain('Night Rain');
    expect(said).toContain('Godot games cannot play Living CGs yet. Works in web and Phaser games.');
    expect((within(screen.getByTestId('new-game-motion-drawer')).getByRole('button', { name: /Night Rain/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(installMotion).toHaveBeenCalled());
    expect(vi.mocked(createGameFromTemplate).mock.calls[0]![0]).toMatchObject({ templateId: 'godot4-2d', followUps: { characters: ['char_sora01'] } });
    expect(vi.mocked(installMotion).mock.calls).toEqual([['char_sora01', 'game-id']]);
    expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id') ?? '').not.toContain('Night Rain');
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
    expect((await engineRow()).textContent).toBe(sampleTemplate.name);
    expect(screen.queryByTestId('look-picker')).toBeNull();
  });

  it.each([false, true])('starts at the configured external default and lets the user return to the games folder (host: %s)', async host => {
    vi.mocked(isOpenPixoHostAvailable).mockReturnValue(host);
    localStorage.setItem('pixo:new-game-parent', 'C:\\Old');
    vi.mocked(fetchDaemonConfig).mockResolvedValue({
      projectLocations: [{ id: 'other', name: 'First', path: 'C:\\First' }, { id: 'chosen', name: 'Games', path: 'D:\\Games' }],
      defaultProjectLocationId: 'chosen',
    });
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
    expect(screen.getByTestId('new-game-target').textContent).toBe('D:\\Games\\my-game');
    fireEvent.click(screen.getByRole('button', { name: 'Use default games folder' }));
    expect(screen.getByTestId('new-game-target').textContent).toBe('C:\\Games\\my-game');
  });

  it('only remembers a successfully created parent and never the game folder or a cancelled edit', async () => {
    const previous = 'C:\\Old';
    const chosen = 'D:\\新游戏';
    localStorage.setItem('pixo:new-game-parent', previous);
    vi.mocked(pickHostWorkingDir).mockResolvedValue({ ok: true, baseDir: chosen, token: pickerToken });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
    fireEvent.change(screen.getByLabelText(en['game.dialog.location']), { target: { value: 'D:\\unfinished' } });
    expect(localStorage.getItem('pixo:new-game-parent')).toBe(previous);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['game.dialog.browse'] })); });
    expect(localStorage.getItem('pixo:new-game-parent')).toBe(previous);
    await act(async () => { fireEvent.click(screen.getByTestId('new-game-submit')); });
    expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ parentDir: chosen, name: 'my-game' }), pickerToken);
    expect(localStorage.getItem('pixo:new-game-parent')).toBe(chosen);
  });

  it('checks and authorizes a remembered desktop location before an immediate submit', async () => {
    vi.useFakeTimers();
    const parentDir = 'D:\\Games';
    localStorage.setItem('pixo:new-game-parent', parentDir);
    vi.mocked(checkGameTarget).mockImplementation(async (_input, token) => token ? { status: 'available' } : { status: 'picker-required' });
    vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: true, baseDir: parentDir, token: pickerToken });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    // Templates can be ready before the folder preference. Flush both without advancing the debounced location check.
    await act(async () => {});
    expect(selectedStarter()).toBe('Phaser 3 · 2D');
    expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(false);
    expect(checkGameTarget).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByTestId('new-game-submit')); });
    expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ parentDir }), pickerToken);
    expect(pickHostWorkingDir).not.toHaveBeenCalled();
  });

  it('does not submit an unconfirmed typed parent while the location check is pending', async () => {
    vi.useFakeTimers();
    vi.mocked(checkGameTarget).mockResolvedValue({ status: 'picker-required' });
    vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: false, reason: 'Choose this parent first' });
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText(en['game.dialog.location']), { target: { value: 'D:\\Unconfirmed' } });
    await act(async () => { fireEvent.click(screen.getByTestId('new-game-submit')); });
    expect(createGameFromTemplate).not.toHaveBeenCalled();
    expect(screen.getByText(en['game.dialog.locationPicker'])).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: en['game.dialog.browse'] }));
  });

  it.each([false, true])('refreshes a selected location after its one-use desktop token expires (suspended: %s)', async suspended => {
    vi.useFakeTimers({ now: new Date('2026-12-05T10:00:00Z') });
    const parentDir = 'D:\\Games';
    const first = 'old~2026-12-05T10:01:00Z~sig';
    const renewed = 'new~2026-12-05T10:02:00Z~sig';
    vi.mocked(pickHostWorkingDir).mockResolvedValue({ ok: true, baseDir: parentDir, token: first });
    vi.mocked(authorizeHostGameParent).mockResolvedValue({ ok: true, baseDir: parentDir, token: renewed });
    vi.mocked(checkGameTarget).mockImplementation(async (_input, token) => token ? { status: 'available' } : { status: 'picker-required' });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.moreSettings'] }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: en['game.dialog.browse'] })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    if (suspended) vi.setSystemTime(new Date('2026-12-05T10:01:01Z'));
    else await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    await act(async () => { fireEvent.click(screen.getByTestId('new-game-submit')); });
    expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ parentDir }), renewed);
    expect(pickHostWorkingDir).toHaveBeenCalledTimes(1);
  });

  it('can reopen the location from the footer after More settings was collapsed', async () => {
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    const toggle = screen.getByRole('button', { name: en['game.launcher.moreSettings'] });
    const saveTo = await screen.findByTitle('C:\\Games\\my-game');
    fireEvent.click(saveTo);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(saveTo);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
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
    await showEngines();
    fireEvent.click(screen.getByRole('radio', { name: 'Godot 4 · 2D' }));
    const panel = screen.getByTestId('engine-missing');
    expect(panel).toBeTruthy();
    expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: en['game.wizard.existingProjectOpen'] })).toBeNull();

    fireEvent.click(within(panel).getByRole('button', { name: /Download Godot/ }));
    expect(openExternalUrl).toHaveBeenCalledWith('https://godotengine.org/download/windows/');

    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: en['game.wizard.engineRecheck'] })); });
    expect(fetchGameTemplates).toHaveBeenCalledTimes(2);
    fireEvent.click(within(panel).getByRole('button', { name: /Use Phaser 3 instead/ }));
    expect(screen.queryByTestId('engine-missing')).toBeNull();
    expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(false);
  });

  it('uploads initial reference images and preserves Home prompt word for word', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL: vi.fn() });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/01-mood.png'], documents: [], failed: [] });
    vi.mocked(saveGameSetup).mockResolvedValue({ setup: {}, missingSteps: [] });

    render(<NewGameDialog initialPrompt="A neon stealth tactics game" initialFiles={[file]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    fireEvent.click(screen.getByTestId('new-game-submit'));

    await waitFor(() => expect(uploadReferences).toHaveBeenCalledWith('game-id', [expect.objectContaining({ file })]));
    expect(saveGameSetup).toHaveBeenCalledWith('game-id', expect.objectContaining({
      art: expect.objectContaining({ references: ['art/references/01-mood.png'] }),
    }));
    expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBe('A neon stealth tactics game');
  });

  // 2026-12-31: a maker added a design and five pictures, saw only the design in the message, and thought the pictures were lost.
  it('shows the pictures in the first message too, under the names they came with', async () => {
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockResolvedValue({ paths: ['art/references/01-1-play.png', 'references/look/night.png'], documents: ['references/design.md'], failed: [] });
    vi.mocked(saveGameSetup).mockResolvedValue({ setup: {}, missingSteps: [] });
    render(<NewGameDialog initialPrompt="Bring the boats home" initialFiles={[new File(['# Plan'], 'design.md'), new File(['x'], '1-play.png', { type: 'image/png' })]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    expect(screen.getByRole('img', { name: '1-play.png' }).getAttribute('title')).toBe('1-play.png');
    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBeTruthy());
    expect(JSON.parse(sessionStorage.getItem('pixo:auto-send-attachments:game-id')!)).toEqual([
      { path: 'references/design.md', name: 'design.md', kind: 'file' },
      { path: 'art/references/01-1-play.png', name: '1-play.png', kind: 'image' },
      { path: 'references/look/night.png', name: 'night.png', kind: 'image' },
    ]);
  });

  it('puts a design into the game, lists it in the setup and sends it with the first message', async () => {
    localeState.locale = 'en';
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockResolvedValue({ paths: [], documents: ['references/design.md'], failed: [] });
    vi.mocked(saveGameSetup).mockResolvedValue({ setup: {}, missingSteps: [] });
    render(<NewGameDialog initialFiles={[new File(['# Plan'], 'design.md')]} onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
    fireEvent.click(screen.getByTestId('new-game-submit'));
    await waitFor(() => expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBeTruthy());
    expect(vi.mocked(createGameFromTemplate).mock.calls[0]![0].followUps).toMatchObject({ documents: 1, setup: true });
    expect(vi.mocked(createGameFromTemplate).mock.calls[0]![0].followUps).not.toHaveProperty('references');
    expect(saveGameSetup).toHaveBeenCalledWith('game-id', expect.objectContaining({ documents: ['references/design.md'] }));
    expect(JSON.parse(sessionStorage.getItem('pixo:auto-send-attachments:game-id')!)).toEqual([
      { path: 'references/design.md', name: 'design.md', kind: 'file' },
    ]);
    // With no idea typed, the message asks for what the user attached, not for an open talk.
    expect(sessionStorage.getItem('pixo:auto-send-prompt:game-id')).toBe(translate('game.launcher.kickoffDesign'));
  });

  describe('a long idea', () => {
    const idea = `${'You carry a lantern through ten rooms of a dark temple and wake its guardians. '.repeat(8)}The end is a calm garden.`;
    const field = () => screen.getByTestId('new-game-idea') as HTMLTextAreaElement;
    const sent = () => sessionStorage.getItem('pixo:auto-send-prompt:game-id');
    async function submit() {
      await engineRow();
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalled());
      await waitFor(() => expect(sent()).toBeTruthy());
      return vi.mocked(createGameFromTemplate).mock.calls[0]![0].setup!.pitch!;
    }
    beforeEach(() => { vi.mocked(createGameFromTemplate).mockResolvedValue(created); });

    // 2026-12-25: 601 to 655 characters typed on Home were shown and stored as the first 400.
    it('typed on Home is shown and sent in full, and stored short', async () => {
      render(<NewGameDialog initialPrompt={idea} onClose={vi.fn()} onCreated={vi.fn()} />);
      expect(field().value).toBe(idea);
      const pitch = await submit();
      expect(sent()).toBe(idea);
      expect(pitch.length).toBeLessThanOrEqual(400);
      expect(pitch).toMatch(/guardians\. …$/);
    });

    it('typed in the window has no limit, and is sent in full', async () => {
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      expect(field().maxLength).toBe(-1);
      fireEvent.change(field(), { target: { value: idea } });
      await submit();
      expect(sent()).toBe(idea);
    });

    it('changed in the window is what the agent gets, not the text from Home', async () => {
      render(<NewGameDialog initialPrompt="A zombie shooter" onClose={vi.fn()} onCreated={vi.fn()} />);
      fireEvent.change(field(), { target: { value: 'A calm farming game' } });
      expect(await submit()).toBe('A calm farming game');
      expect(sent()).toBe('A calm farming game');
    });
  });

  it('says so when a reference image could not be added, before opening the game', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL: vi.fn() });
    vi.mocked(createGameFromTemplate).mockResolvedValue(created);
    vi.mocked(uploadReferences).mockImplementation(async (_id, references) => ({ paths: [], documents: [], failed: [...references] }));
    const onCreated = vi.fn();

    render(<NewGameDialog initialFiles={[file]} onClose={vi.fn()} onCreated={onCreated} />);
    await engineRow();
    fireEvent.click(screen.getByTestId('new-game-submit'));

    expect((await screen.findByRole('alert')).textContent).toBe(translate('game.launcher.referencesFailed', { count: '1' }));
    expect(onCreated).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: en['game.launcher.openGame'] }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ ok: true, projectId: 'game-id' })));
  });

  describe('reference image limit', () => {
    const pictures = (count: number, from = 1) =>
      Array.from({ length: count }, (_, index) => new File(['png'], `screen-${from + index}.png`, { type: 'image/png' }));
    const pick = (files: File[]) => {
      const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      fireEvent.change(input, { target: { files } });
    };
    beforeEach(() => {
      vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL: vi.fn() });
    });

    it('says what can be added, and names every picture that did not fit', async () => {
      localeState.locale = 'zh-CN';
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      expect(screen.getByTestId('new-game-files-hint').textContent).toBe(translate('game.launcher.filesHint'));

      pick(pictures(44));

      expect(screen.getAllByAltText(/^screen-\d+\.png$/u)).toHaveLength(40);
      const notice = screen.getByTestId('new-game-references-skipped');
      expect(notice.getAttribute('role')).toBe('status');
      expect(notice.textContent).toContain(translate('game.references.overLimit', { max: '40', names: '' }).replace(/[:：]\s*$/u, ''));
      for (const name of ['screen-41.png', 'screen-42.png', 'screen-43.png', 'screen-44.png']) expect(notice.textContent).toContain(name);
      expect(notice.textContent).not.toContain('screen-40.png');
    });

    it('names pictures that are too large, and clears the notice once dismissed', async () => {
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      const huge = new File(['png'], 'huge.png', { type: 'image/png' });
      Object.defineProperty(huge, 'size', { value: 9 * 1024 * 1024 });

      pick([huge, ...pictures(1)]);

      expect(screen.getAllByAltText(/^screen-\d+\.png$/u)).toHaveLength(1);
      const notice = screen.getByTestId('new-game-references-skipped');
      expect(notice.textContent).toContain('huge.png');
      fireEvent.click(within(notice).getByRole('button', { name: en['common.dismiss'] }));
      expect(screen.queryByTestId('new-game-references-skipped')).toBeNull();
    });

    it('says which pictures attached on Home were left out', async () => {
      render(<NewGameDialog initialFiles={pictures(42)} onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      expect(screen.getAllByAltText(/^screen-\d+\.png$/u)).toHaveLength(40);
      const notice = screen.getByTestId('new-game-references-skipped');
      expect(notice.textContent).toContain('screen-41.png');
      expect(notice.textContent).toContain('screen-42.png');
    });
  });

  describe('outside the desktop app, where the daemon asks in a system dialog', () => {
    const refusal = (reason: string, message: string) =>
      Response.json({ error: { code: 'USER_APPROVAL_INVALID', message, details: { reason } } }, { status: 403 });
    beforeEach(() => {
      vi.mocked(isOpenPixoHostAvailable).mockReturnValue(false);
      resetUserConfirmationsForTests();
    });
    afterEach(() => resetUserConfirmationsForTests());

    it('tells the user to answer the OpenPixo system dialog while creation waits, then retries a missed one', async () => {
      localeState.locale = 'zh-CN';
      const answers: Array<(response: Response) => void> = [];
      vi.mocked(createGameFromTemplate).mockImplementation(async () => {
        const response = await confirmAsUser(() => new Promise<Response>(resolve => answers.push(resolve)));
        const body = await response.json();
        if (!response.ok) throw new GameTemplateRequestError(body.error.message, response.status, body.error.code);
        return body as CreateGameFromTemplateResponse;
      });
      const onCreated = vi.fn();
      render(<><NewGameDialog onClose={vi.fn()} onCreated={onCreated} /><UserConfirmationHost /></>);
      await engineRow();
      fireEvent.click(screen.getByTestId('new-game-submit'));

      await waitFor(() => expect(screen.getByTestId('new-game-submit').textContent).toBe(zhCN['game.launcher.waitingForConfirmation']));
      expect(screen.getByTestId('user-confirmation-waiting').textContent).toContain(zhCN['approval.waiting.title']);

      await act(async () => { answers[0]!(refusal('timeout', 'The OpenPixo system dialog was not answered within 60 seconds.')); });
      const prompt = await screen.findByRole('alertdialog');
      expect(prompt.textContent).toContain(zhCN['approval.refused.timeout']);
      expect(prompt.textContent).toContain('The OpenPixo system dialog was not answered within 60 seconds.');
      fireEvent.click(within(prompt).getByRole('button', { name: zhCN['approval.refused.retry'] }));

      await waitFor(() => expect(answers).toHaveLength(2));
      await act(async () => { answers[1]!(Response.json(created)); });
      await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ ok: true, projectId: 'game-id' })));
    });

    it('shows the daemon reason in the dialog when the user gives up, and keeps Create available', async () => {
      vi.mocked(createGameFromTemplate).mockRejectedValue(
        new GameTemplateRequestError('You chose No in the OpenPixo system dialog.', 403, 'USER_APPROVAL_INVALID'));
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      fireEvent.click(screen.getByTestId('new-game-submit'));

      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toContain(en['game.dialog.confirmationRefused']);
      expect(alert.textContent).not.toBe(en['game.createFailed']);
      const reason = screen.getByText('You chose No in the OpenPixo system dialog.');
      expect(reason.closest('details')).toBeNull();
      await waitFor(() => expect((screen.getByTestId('new-game-submit') as HTMLButtonElement).disabled).toBe(false));
    });
  });

  it('keeps reference thumbnails under StrictMode and lets go of them on unmount', async () => {
    const file = new File(['png'], 'mood.png', { type: 'image/png' });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => 'blob:mood'), revokeObjectURL });
    const view = render(<StrictMode><NewGameDialog initialFiles={[file]} onClose={vi.fn()} onCreated={vi.fn()} /></StrictMode>);
    await engineRow();
    await act(async () => { await Promise.resolve(); });
    expect(revokeObjectURL).not.toHaveBeenCalled();
    view.unmount();
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:mood'));
  });

  describe('a folder name that is taken', () => {
    const taken = (...names: string[]) => vi.mocked(checkGameTarget).mockImplementation(async input => ({
      status: names.includes(input.name) ? 'exists' : 'available', target: `${input.parentDir}\\${input.name}`,
    }));
    const nameField = () => screen.getByLabelText(en['game.dialog.name']) as HTMLInputElement;

    it('takes the next free one by itself when the user typed none', async () => {
      taken('my-game', 'my-game-2');
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      await waitFor(() => expect(screen.getByTestId('new-game-target').textContent).toBe('C:\\Games\\my-game-3'));
      expect(screen.getByTestId('new-game-more').getAttribute('data-open')).not.toBe('true');
      expect(screen.queryByText(en['game.dialog.nameExists'])).toBeNull();
      expect(nameField().placeholder).toBe('my-game-3');
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-game-3' }), undefined));
    });

    it('also numbers a title used before, pressed before the check has answered', async () => {
      taken('Fox');
      vi.mocked(createGameFromTemplate).mockResolvedValue(created);
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      fireEvent.change(screen.getByLabelText(en['game.launcher.optionalTitle']), { target: { value: 'Fox' } });
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(createGameFromTemplate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Fox-2' }), undefined));
    });

    it('looks again when the free name is taken just before the game is made', async () => {
      const names: string[] = [];
      vi.mocked(createGameFromTemplate).mockImplementation(async input => {
        names.push(input.name);
        if (names.length > 1) return created;
        taken('my-game');
        throw new GameTemplateRequestError('Folder already exists', 409, 'TARGET_EXISTS');
      });
      const onCreated = vi.fn();
      render(<NewGameDialog onClose={vi.fn()} onCreated={onCreated} />);
      await engineRow();
      fireEvent.click(screen.getByTestId('new-game-submit'));
      await waitFor(() => expect(onCreated).toHaveBeenCalled());
      expect(names).toEqual(['my-game', 'my-game-2']);
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('still says so about a name the user typed', async () => {
      taken('Fox');
      render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
      await engineRow();
      fireEvent.change(nameField(), { target: { value: 'Fox' } });
      await waitFor(() => expect(screen.getByTestId('new-game-more').getAttribute('data-open')).toBe('true'));
      expect(screen.getByText(en['game.dialog.nameExists'])).toBeTruthy();
      fireEvent.click(screen.getByTestId('new-game-submit'));
      expect(createGameFromTemplate).not.toHaveBeenCalled();
    });
  });

  it('maps a daemon reason into Chinese and keeps unknown details in a disclosure', async () => {
    localeState.locale = 'zh-CN';
    vi.mocked(createGameFromTemplate).mockRejectedValue(new GameTemplateRequestError('disk full', 500, 'CREATE_FAILED'));
    render(<NewGameDialog onClose={vi.fn()} onCreated={vi.fn()} />);
    await engineRow();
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
