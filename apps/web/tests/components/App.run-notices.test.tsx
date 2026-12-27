// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from '../../src/App';
import { RUNS_CHANGED_EVENT } from '../../src/providers/daemon';
import { daemonIsLive, fetchAgentsStream, fetchAppVersionInfo, fetchSkills } from '../../src/providers/registry';
import { DEFAULT_CONFIG, saveConfig } from '../../src/state/config';
import { listProjects } from '../../src/state/projects';
import type { Project } from '../../src/types';
import { playSound, showCompletionNotification } from '../../src/utils/notifications';

vi.mock('../../src/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/router')>()),
  navigate: vi.fn(), useRoute: () => ({ kind: 'home' as const, view: 'home' as const }),
}));
vi.mock('../../src/components/EntryView', () => ({ EntryView: () => <div data-testid="home" /> }));
vi.mock('../../src/components/ProjectView', () => ({ ProjectView: () => null }));
vi.mock('../../src/components/SettingsDialog', () => ({ SettingsDialog: () => null }));
vi.mock('../../src/providers/registry', async () => ({
  ...await vi.importActual<typeof import('../../src/providers/registry')>('../../src/providers/registry'),
  daemonIsLive: vi.fn(), fetchAgentsStream: vi.fn(), fetchAppVersionInfo: vi.fn(), fetchSkills: vi.fn(),
}));
vi.mock('../../src/state/projects', async () => ({
  ...await vi.importActual<typeof import('../../src/state/projects')>('../../src/state/projects'),
  listProjects: vi.fn(),
}));
vi.mock('../../src/utils/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/utils/notifications')>()),
  playSound: vi.fn(), showCompletionNotification: vi.fn(),
}));

let running = true;
let asking = false;
let activeReads = 0;
const run = () => ({ id: 'run-1', projectId: 'game', conversationId: 'chat', assistantMessageId: 'reply', agentId: 'codex', status: running ? 'running' : 'succeeded', createdAt: 1, updatedAt: 1, ...(asking ? { approvalWait: { since: 5, latest: 5 } } : {}) });

beforeEach(() => {
  localStorage.clear();
  running = true;
  asking = false;
  activeReads = 0;
  saveConfig({ ...DEFAULT_CONFIG, onboardingCompleted: true, agentId: 'codex' });
  vi.spyOn(document, 'hasFocus').mockReturnValue(false);
  vi.mocked(daemonIsLive).mockResolvedValue(true);
  vi.mocked(fetchAgentsStream).mockResolvedValue([]);
  vi.mocked(fetchSkills).mockResolvedValue([]);
  vi.mocked(fetchAppVersionInfo).mockResolvedValue(null);
  vi.mocked(listProjects).mockResolvedValue([{ id: 'game', name: 'Neon Garden', skillId: null, designSystemId: null, createdAt: 1, updatedAt: 1 } as Project]);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/runs?status=active') {
      activeReads += 1;
      return Response.json({ runs: running ? [run()] : [] });
    }
    if (url === '/api/runs/run-1') return Response.json(run());
    return Response.json(url === '/api/app-config' ? { config: { onboardingCompleted: true, agentId: 'codex', privacyDecisionAt: 1 } } : {});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('tells the user on Home that a game finished its turn', async () => {
  render(<App />);
  await screen.findByTestId('home');
  await waitFor(() => expect(activeReads).toBeGreaterThan(0));
  await act(async () => { await new Promise((resolve) => window.setTimeout(resolve, 20)); });
  expect(playSound).not.toHaveBeenCalled();

  running = false;
  act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
  await waitFor(() => expect(showCompletionNotification).toHaveBeenCalledTimes(1));
  expect(playSound).toHaveBeenCalledTimes(1);
  expect(vi.mocked(showCompletionNotification).mock.calls[0]![0].body).toContain('Neon Garden');
});

it('tells the user on Home that a game waits for an approval', async () => {
  render(<App />);
  await screen.findByTestId('home');
  await waitFor(() => expect(activeReads).toBeGreaterThan(0));
  asking = true;
  act(() => { window.dispatchEvent(new Event(RUNS_CHANGED_EVENT)); });
  await waitFor(() => expect(showCompletionNotification).toHaveBeenCalled());
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0]).toMatchObject({ body: expect.stringContaining('Neon Garden') });
  expect(vi.mocked(showCompletionNotification).mock.lastCall![0].title).not.toBe('Task completed');
});
