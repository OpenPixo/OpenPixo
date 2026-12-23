// @vitest-environment jsdom
//
// API keys for the agent programs and the usage choice live only in the daemon:
// `saveConfig` keeps them out of localStorage. When the first read of the
// daemon's settings fails, the page holds defaults for them, and saving one
// unrelated change must not write those defaults over what the daemon has.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigPrefs } from '@openpixo/contracts';

import { App } from '../../src/App';
import { navigate } from '../../src/router';
import type { AppConfig } from '../../src/types';
import { DEFAULT_CONFIG, saveConfig } from '../../src/state/config';
import { daemonIsLive, fetchAgentsStream, fetchAppVersionInfo, fetchSkills } from '../../src/providers/registry';
import { listProjects } from '../../src/state/projects';

const entry = vi.hoisted(() => ({
  changeAgent: null as null | ((agentId: string) => void),
  config: null as null | AppConfig,
}));

vi.mock('../../src/router', () => ({
  navigate: vi.fn(),
  useRoute: () => ({ kind: 'home' as const, view: 'home' as const }),
}));

vi.mock('../../src/components/EntryView', () => ({
  EntryView: ({ config, onAgentChange }: { config: AppConfig; onAgentChange: (agentId: string) => void }) => {
    entry.changeAgent = onAgentChange;
    entry.config = config;
    return <div data-testid="agent-id">{config.agentId ?? 'none'}</div>;
  },
}));

vi.mock('../../src/components/ProjectView', () => ({ ProjectView: () => null }));
vi.mock('../../src/components/SettingsDialog', () => ({ SettingsDialog: () => null }));

vi.mock('../../src/providers/registry', async () => ({
  ...await vi.importActual<typeof import('../../src/providers/registry')>('../../src/providers/registry'),
  daemonIsLive: vi.fn(),
  fetchAgentsStream: vi.fn(),
  fetchAppVersionInfo: vi.fn(),
  fetchSkills: vi.fn(),
}));

vi.mock('../../src/state/projects', async () => ({
  ...await vi.importActual<typeof import('../../src/state/projects')>('../../src/state/projects'),
  listProjects: vi.fn(),
}));

const SAVED_KEYS = {
  claude: { ANTHROPIC_API_KEY: 'sk-claude' },
  codex: { OPENAI_API_KEY: 'sk-codex', CODEX_HOME: 'C:/codex' },
};

/** `/api/app-config` as the daemon answers it: every key a write names is replaced, the rest stays. */
function fakeDaemon(failedReads: number) {
  const daemon = {
    failedReads,
    refuseWrites: false,
    reads: 0,
    writes: [] as AppConfigPrefs[],
    config: {
      onboardingCompleted: true,
      agentId: 'claude',
      agentCliEnv: SAVED_KEYS,
      agentCliEnvIntent: { claude: { apiKeyOverride: true }, codex: { apiKeyOverride: true } },
      installationId: 'install-1',
      telemetry: { metrics: true },
      privacyDecisionAt: 1778244000000,
    } as AppConfigPrefs,
  };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) !== '/api/app-config') return Response.json({});
    if (init?.method === 'PUT') {
      const write = JSON.parse(String(init.body)) as AppConfigPrefs;
      if (daemon.refuseWrites) return Response.json({ error: { code: 'USER_APPROVAL_DENIED' } }, { status: 403 });
      daemon.writes.push(write);
      daemon.config = { ...daemon.config, ...write };
      return Response.json({ config: daemon.config });
    }
    daemon.reads += 1;
    if (daemon.reads <= daemon.failedReads) return Response.json({ error: 'EBUSY' }, { status: 500 });
    return Response.json({ config: daemon.config });
  }));
  return daemon;
}

const agent = (id: string) => ({ id, name: id, bin: id, available: true, version: '1.0.0', models: [] });

describe('App when the first read of the saved settings fails', () => {
  beforeEach(() => {
    localStorage.clear();
    saveConfig({ ...DEFAULT_CONFIG, onboardingCompleted: true, agentId: 'claude' });
    vi.mocked(daemonIsLive).mockResolvedValue(true);
    vi.mocked(fetchAgentsStream).mockResolvedValue([agent('claude'), agent('codex')]);
    vi.mocked(fetchSkills).mockResolvedValue([]);
    vi.mocked(fetchAppVersionInfo).mockResolvedValue(null);
    vi.mocked(listProjects).mockResolvedValue([]);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('keeps the saved API keys and the usage choice when the user changes something else', async () => {
    const daemon = fakeDaemon(1);
    render(<App />);
    await waitFor(() => expect(daemon.reads).toBe(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

    act(() => entry.changeAgent?.('codex'));

    await waitFor(() => expect(daemon.config.agentId).toBe('codex'), { timeout: 5000 });
    expect(daemon.config.agentCliEnv).toEqual(SAVED_KEYS);
    expect(daemon.config.telemetry).toEqual({ metrics: true });
    expect(daemon.config.installationId).toBe('install-1');
    expect(screen.getByTestId('agent-id').textContent).toBe('codex');
  });

  it('does not pick an agent for the user before it knows which one they chose', async () => {
    // A browser that has never held this choice: only the daemon knows it.
    saveConfig({ ...DEFAULT_CONFIG, onboardingCompleted: true, agentId: null });
    const daemon = fakeDaemon(1);
    render(<App />);
    await waitFor(() => expect(daemon.reads).toBe(1));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });

    expect(daemon.config.agentId).toBe('claude');
    expect(daemon.config.agentCliEnv).toEqual(SAVED_KEYS);
  });

  it('says so while it keeps trying, then saves what was changed in the meantime', async () => {
    const daemon = fakeDaemon(Infinity);
    render(<App />);
    await screen.findByText(/can’t read your saved settings/, undefined, { timeout: 4000 });
    act(() => entry.changeAgent?.('codex'));
    expect(screen.getByTestId('agent-id').textContent).toBe('codex');
    expect(daemon.writes).toEqual([]);

    daemon.failedReads = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(daemon.writes).toEqual([{ agentId: 'codex' }]));
    await waitFor(() => expect(screen.queryByText(/can’t read your saved settings/)).toBeNull());
    expect(screen.getByTestId('agent-id').textContent).toBe('codex');
    expect(entry.config?.agentCliEnv).toEqual(SAVED_KEYS);
  });

  it('does not start first-run setup, or ask about usage data, before it knows both were answered', async () => {
    localStorage.clear();
    const daemon = fakeDaemon(Infinity);
    render(<App />);
    await screen.findByText(/can’t read your saved settings/, undefined, { timeout: 4000 });

    expect(screen.queryByTestId('agent-id')).toBeNull();
    expect(vi.mocked(navigate)).not.toHaveBeenCalled();

    daemon.failedReads = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect((await screen.findByTestId('agent-id')).textContent).toBe('claude');
    expect(vi.mocked(navigate)).not.toHaveBeenCalled();
    expect(daemon.config.telemetry).toEqual({ metrics: true });
  });

  it('shows what is really saved after a change the user refused', async () => {
    const daemon = fakeDaemon(0);
    render(<App />);
    await waitFor(() => expect(entry.config?.agentCliEnv).toEqual(SAVED_KEYS));
    daemon.refuseWrites = true;

    act(() => entry.changeAgent?.('codex'));

    await screen.findByText(/settings change was not saved/);
    await waitFor(() => expect(screen.getByTestId('agent-id').textContent).toBe('claude'));
  });
});
