// @vitest-environment jsdom
//
// Outside the desktop app every settings write opens a system Yes/No dialog
// (`requireUserApproval`), so the boot write-back of the merged config opened
// one on every page load. A load writes only what the daemon does not hold yet.

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigPrefs } from '@openpixo/contracts';

import { App } from '../../src/App';
import type { AppConfig } from '../../src/types';
import { fetchDaemonConfig, loadConfig, syncConfigToDaemon } from '../../src/state/config';
import {
  daemonIsLive,
  fetchAgentsStream,
  fetchAppVersionInfo,
  fetchPromptTemplates,
  fetchSkills,
} from '../../src/providers/registry';
import { listProjects, listTemplates } from '../../src/state/projects';

vi.mock('../../src/router', () => ({
  navigate: vi.fn(),
  useRoute: () => ({ kind: 'home' as const, view: 'home' as const }),
}));

vi.mock('../../src/components/EntryView', () => ({
  EntryView: ({ config }: { config: AppConfig }) => (
    <>
      <div data-testid="agent-id">{config.agentId ?? 'none'}</div>
      <div data-testid="onboarding-completed">{String(config.onboardingCompleted)}</div>
    </>
  ),
}));

vi.mock('../../src/components/ProjectView', () => ({ ProjectView: () => null }));
vi.mock('../../src/components/SettingsDialog', () => ({ SettingsDialog: () => null }));

vi.mock('../../src/providers/registry', async () => ({
  ...await vi.importActual<typeof import('../../src/providers/registry')>('../../src/providers/registry'),
  daemonIsLive: vi.fn(),
  fetchAgentsStream: vi.fn(),
  fetchAppVersionInfo: vi.fn(),
  fetchPromptTemplates: vi.fn(),
  fetchSkills: vi.fn(),
}));

vi.mock('../../src/providers/daemon', async () => ({
  ...await vi.importActual<typeof import('../../src/providers/daemon')>('../../src/providers/daemon'),
  fetchAmrModels: vi.fn(),
}));

vi.mock('../../src/state/projects', async () => ({
  ...await vi.importActual<typeof import('../../src/state/projects')>('../../src/state/projects'),
  listProjects: vi.fn(),
  listTemplates: vi.fn(),
}));

vi.mock('../../src/state/config', async () => ({
  ...await vi.importActual<typeof import('../../src/state/config')>('../../src/state/config'),
  loadConfig: vi.fn(),
  saveConfig: vi.fn(),
  fetchDaemonConfig: vi.fn(),
  fetchMediaProvidersFromDaemon: vi.fn().mockResolvedValue({ status: 'ok', providers: null }),
  syncConfigToDaemon: vi.fn().mockResolvedValue(undefined),
  syncMediaProvidersToDaemon: vi.fn().mockResolvedValue(undefined),
}));

const claude = { id: 'claude', name: 'Claude Code', bin: 'claude', available: true, version: '1.0.0', models: [] };

function localConfig(): AppConfig {
  return {
    mode: 'daemon',
    apiKey: '',
    apiProtocol: 'anthropic',
    apiVersion: '',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-5',
    apiProviderBaseUrl: 'https://api.anthropic.com',
    apiProtocolConfigs: {},
    agentId: 'claude',
    skillId: null,
    onboardingCompleted: true,
    mediaProviders: {},
    agentModels: { claude: { model: 'sonnet' } },
    agentCliEnv: {},
  } as AppConfig;
}

/** What the daemon reads back after an earlier load wrote `localConfig()`, defaults included. */
function heldByDaemon(): AppConfigPrefs {
  return {
    onboardingCompleted: true,
    agentId: 'claude',
    skillId: null,
    agentModels: { claude: { model: 'sonnet' } },
    agentApprovalModes: {},
    gameEnginePaths: {},
    disabledSkills: [],
    telemetry: { metrics: false },
    privacyDecisionAt: 1778244000000,
    customInstructions: null,
    projectLocations: [],
    defaultProjectLocationId: 'default',
  };
}

/** Until the boot merge has run and the agent list has landed, then a little longer. */
async function settled(): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('onboarding-completed').textContent).toBe('true'));
  await waitFor(() => expect(vi.mocked(fetchAgentsStream)).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 50));
}

describe('App settings write-back on load', () => {
  beforeEach(() => {
    vi.mocked(daemonIsLive).mockResolvedValue(true);
    vi.mocked(fetchAgentsStream).mockResolvedValue([claude]);
    vi.mocked(fetchSkills).mockResolvedValue([]);
    vi.mocked(fetchPromptTemplates).mockResolvedValue([]);
    vi.mocked(fetchAppVersionInfo).mockResolvedValue(null);
    vi.mocked(listProjects).mockResolvedValue([]);
    vi.mocked(listTemplates).mockResolvedValue([]);
    vi.mocked(loadConfig).mockReturnValue(localConfig());
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('writes nothing when the daemon already holds these settings', async () => {
    vi.mocked(fetchDaemonConfig).mockResolvedValue(heldByDaemon());
    render(<App />);
    await settled();
    expect(screen.getByTestId('agent-id').textContent).toBe('claude');
    expect(vi.mocked(syncConfigToDaemon)).not.toHaveBeenCalled();
  });

  it('writes nothing when the daemon gave no answer, so it cannot overwrite what it holds', async () => {
    vi.mocked(fetchDaemonConfig).mockResolvedValue(null);
    render(<App />);
    await settled();
    expect(vi.mocked(syncConfigToDaemon)).not.toHaveBeenCalled();
  });

  it('writes once what the daemon does not hold yet', async () => {
    vi.mocked(fetchDaemonConfig).mockResolvedValue({ ...heldByDaemon(), onboardingCompleted: false });
    render(<App />);
    await settled();
    expect(vi.mocked(syncConfigToDaemon)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(syncConfigToDaemon).mock.calls[0]?.[0]).toMatchObject({ onboardingCompleted: true, agentId: 'claude' });
  });
});
