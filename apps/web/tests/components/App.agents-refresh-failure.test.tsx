// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { App } from '../../src/App';
import { daemonIsLive, fetchAgentsStream, fetchAppVersionInfo, fetchSkills } from '../../src/providers/registry';
import { DEFAULT_CONFIG, saveConfig } from '../../src/state/config';
import { listProjects } from '../../src/state/projects';
import type { AgentInfo } from '../../src/types';

vi.mock('../../src/router', () => ({ navigate: vi.fn(), useRoute: () => ({ kind: 'home' as const, view: 'home' as const }) }));
vi.mock('../../src/components/EntryView', () => ({
  EntryView: ({ agents }: { agents: AgentInfo[] }) => <div data-testid="agents">{agents.map((agent) => agent.id).join(',')}</div>,
}));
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

const agent = (id: string): AgentInfo => ({ id, name: id, bin: id, available: true, version: '1.0.0', models: [] });

beforeEach(() => {
  localStorage.clear();
  saveConfig({ ...DEFAULT_CONFIG, onboardingCompleted: true, agentId: 'codex' });
  vi.mocked(daemonIsLive).mockResolvedValue(true);
  vi.mocked(fetchSkills).mockResolvedValue([]);
  vi.mocked(fetchAppVersionInfo).mockResolvedValue(null);
  vi.mocked(listProjects).mockResolvedValue([]);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(
    String(input) === '/api/app-config' ? { config: { onboardingCompleted: true, agentId: 'codex', privacyDecisionAt: 1 } } : {},
  )));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('keeps the agents it knows when one check on window focus fails', async () => {
  vi.mocked(fetchAgentsStream).mockResolvedValueOnce([agent('claude'), agent('codex')]).mockRejectedValue(new Error('HTTP 503'));
  render(<App />);
  await waitFor(() => expect(screen.getByTestId('agents').textContent).toBe('claude,codex'));

  // Focus checks run at most every ten seconds.
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 11_000);
  act(() => { window.dispatchEvent(new Event('focus')); });

  await waitFor(() => expect(fetchAgentsStream).toHaveBeenCalledTimes(2));
  await act(async () => { await Promise.resolve(); });
  expect(screen.getByTestId('agents').textContent).toBe('claude,codex');
});
