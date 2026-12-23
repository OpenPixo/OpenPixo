import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pushRecentLinkedDir } from '../../src/providers/registry';
import { readSettings, resetSettingsStoreForTests } from '../../src/state/settings-store';

const HELD = ['D:/games/a', 'D:/games/b'];

/** A daemon with two recent folders. `down` names the requests it does not answer. */
function daemon(down: (method: string, url: string) => boolean = () => false) {
  const state = { recentLinkedDirs: [...HELD] };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (down(method, url)) return new Response('{}', { status: 503 });
    if (method === 'PUT') Object.assign(state, JSON.parse(String(init?.body)));
    return Response.json(url.endsWith('/recent-dirs') ? { dirs: state.recentLinkedDirs } : { config: structuredClone(state) });
  });
  return state;
}

beforeEach(() => { resetSettingsStoreForTests(); });
afterEach(() => { resetSettingsStoreForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('pushRecentLinkedDir', () => {
  it('puts the folder first, once, and keeps five', async () => {
    const state = daemon();
    await expect(pushRecentLinkedDir('D:/games/b')).resolves.toEqual(['D:/games/b', 'D:/games/a']);
    for (const name of ['c', 'd', 'e', 'f']) await pushRecentLinkedDir(`D:/games/${name}`);
    expect(state.recentLinkedDirs).toEqual(['f', 'e', 'd', 'c', 'b'].map((name) => `D:/games/${name}`));
  });

  it('keeps the other folders when the list could not be read', async () => {
    const state = daemon((_method, url) => url.endsWith('/recent-dirs'));
    await pushRecentLinkedDir('D:/games/new');
    expect(state.recentLinkedDirs).toEqual(['D:/games/new', ...HELD]);
  });

  it('says nothing was saved while the daemon is away, and adds the folder when it is back', async () => {
    vi.useFakeTimers();
    let away = true;
    const state = daemon(() => away);
    await expect(pushRecentLinkedDir('D:/games/new')).resolves.toBeNull();
    expect(state.recentLinkedDirs).toEqual(HELD);
    away = false;
    await readSettings();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(state.recentLinkedDirs).toEqual(['D:/games/new', ...HELD]);
  });
});
