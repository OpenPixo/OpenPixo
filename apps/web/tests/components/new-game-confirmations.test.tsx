// @vitest-environment jsdom
//
// Outside the desktop app nothing signs, so the daemon opens a system Yes/No
// dialog for every protected request (`requireUserApproval`). Making a game
// sent one such request for the game and one for each follow-up, so the user
// answered a dialog per reference image, for the setup, the pack and every
// moving character. Making a game asks once.

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostActionScope, type MotionCharacter, type StoreCatalogItem } from '@openpixo/contracts';
import { isOpenPixoHostAvailable } from '@openpixo/host';
import { NewGameDialog } from '../../src/components/NewGameDialog';
import { checkGameTarget, fetchGameTemplates } from '../../src/state/game-templates';
import { fetchDaemonConfig } from '../../src/state/config';
import { fetchStoreCatalog } from '../../src/state/store';
import { fetchMotionCharacters } from '../../src/providers/motion';
import { en } from '../../src/i18n/locales/en';

function translate(key: keyof typeof en, vars?: Record<string, string>) {
  return en[key].replace(/\{(\w+)\}/g, (_, name: string) => vars?.[name] ?? `{${name}}`);
}

vi.mock('../../src/i18n', () => ({ useT: () => translate, useI18n: () => ({ t: translate, locale: 'en' }) }));
vi.mock('../../src/state/projects', () => ({ pickLocalFolderPath: vi.fn() }));
vi.mock('../../src/state/config', () => ({ fetchDaemonConfig: vi.fn() }));
vi.mock('../../src/state/store', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/state/store')>()),
  fetchStoreCatalog: vi.fn(),
}));
vi.mock('../../src/providers/motion', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/providers/motion')>()),
  fetchMotionCharacters: vi.fn(),
}));
vi.mock('../../src/providers/registry', () => ({ openExternalUrl: vi.fn() }));
vi.mock('@openpixo/host', () => ({ isOpenPixoHostAvailable: vi.fn(), pickHostWorkingDir: vi.fn(), authorizeHostGameParent: vi.fn() }));
vi.mock('../../src/state/game-templates', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/state/game-templates')>()),
  checkGameTarget: vi.fn(),
  fetchGameTemplates: vi.fn(),
}));

const pack: StoreCatalogItem = {
  name: 'openpixo/otome-city-night-ui',
  title: 'City Night Otome UI',
  description: 'UI kit.',
  kind: 'asset-pack',
  version: '1.0.0',
  engines: ['any'],
  pricing: { type: 'free' },
  license: 'LicenseRef-OpenPixo-Asset',
  tags: [],
};

const sora: MotionCharacter = {
  id: 'char_sora01', name: 'Sora', state: 'ready', mode: 'bust', portraitId: 'port_sora01', file: null,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', job: null,
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * The daemon as a browser meets it: every protected request opens one system
 * dialog, answered Yes here, and is then served.
 */
function browserDaemon() {
  const asked: string[] = [];
  const send = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), 'http://127.0.0.1:7456');
    const method = (init.method ?? 'GET').toUpperCase();
    let body: unknown;
    if (typeof init.body === 'string') body = JSON.parse(init.body);
    const scope = hostActionScope(method, url.pathname, body);
    if (scope) asked.push(`${scope.action} ${scope.projectId ?? '-'}`);
    if (url.pathname === '/api/projects/game-from-template') {
      return json({ project: { id: 'game-id', name: 'my-game', skillId: null, createdAt: 1, updatedAt: 1 }, conversationId: 'c1', entryFile: 'index.html' });
    }
    if (url.pathname === '/api/projects/game-id/files') {
      return json({ file: { name: (init.body as FormData).get('name') } });
    }
    if (url.pathname === '/api/projects/game-id/game-setup') return json({ setup: {}, missingSteps: [] });
    if (url.pathname === '/api/store/install') {
      return json({ name: pack.name, pluginId: pack.name, version: pack.version, projectId: 'game-id', folder: 'assets/packs/city-night', warnings: [] });
    }
    if (url.pathname === `/api/motion/characters/${sora.id}/install`) {
      return json({ characterId: sora.id, slug: 'sora', name: 'Sora', file: 'assets/motion/sora.pxmo', engine: 'phaser', player: [], playerState: 'written', usage: '' });
    }
    return json({ error: { code: 'NOT_FOUND', message: url.pathname } }, 404);
  });
  return { asked, send };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn((file: File) => `blob:${file.name}`), revokeObjectURL: vi.fn() }));
  vi.mocked(isOpenPixoHostAvailable).mockReturnValue(false);
  vi.mocked(fetchDaemonConfig).mockResolvedValue(null);
  vi.mocked(fetchStoreCatalog).mockResolvedValue({ items: [pack] });
  vi.mocked(fetchMotionCharacters).mockResolvedValue({ characters: [sora], suggestions: [] });
  vi.mocked(fetchGameTemplates).mockResolvedValue({
    templates: [{ id: 'phaser3-vite', name: 'Phaser 3 · 2D', engine: 'phaser', description: 'Starter' }],
    defaultParentDir: 'C:\\Games',
  });
  vi.mocked(checkGameTarget).mockImplementation(async input => ({ status: 'available', target: `${input.parentDir}\\${input.name}` }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); });

describe('making a game outside the desktop app', () => {
  it('asks once for the game, its reference images, setup, pack and moving characters', async () => {
    const daemon = browserDaemon();
    vi.stubGlobal('fetch', daemon.send);
    const pictures = [1, 2, 3].map(n => new File(['png'], `mood-${n}.png`, { type: 'image/png' }));
    const onCreated = vi.fn();

    render(<NewGameDialog initialPrompt="A neon stealth game" initialFiles={pictures} initialPack={pack} onClose={vi.fn()} onCreated={onCreated} />);
    await screen.findByRole('radio', { name: 'Phaser 3 · 2D' });
    fireEvent.click(await screen.findByTestId('new-game-pick-motion'));
    fireEvent.click(await screen.findByRole('button', { name: /Sora/ }));
    fireEvent.click(screen.getByTestId('new-game-submit'));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ ok: true, projectId: 'game-id' })));
    expect(daemon.asked).toEqual(['project-create -']);
  });
});
