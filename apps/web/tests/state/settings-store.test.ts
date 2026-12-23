import type { AppConfigPrefs } from '@openpixo/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_CONFIG } from '../../src/state/config';
import {
  dismissRefusedSettings,
  hasUnsavedSettings,
  loadSettings,
  readSettings,
  settingsChanges,
  settingsToHandOver,
  settingsTrouble,
  updateSettings,
} from '../../src/state/settings-store';
import type { AppConfig } from '../../src/types';

const KEYS = { claude: { ANTHROPIC_API_KEY: 'claude-key' }, codex: { OPENAI_API_KEY: 'codex-key' } };

/** Answers `/api/app-config` like the daemon: a sent setting replaces that setting, null clears it. */
function fakeDaemon(saved: AppConfigPrefs) {
  const daemon = {
    config: { ...saved } as Record<string, unknown>,
    reads: 0,
    writes: [] as Record<string, unknown>[],
    /** What the next requests get: a status, or 'offline'. Empty: they work. */
    readFailures: [] as (number | 'offline')[],
    writeFailures: [] as (number | 'offline')[],
    beforeWrite: null as null | (() => Promise<void>),
  };
  const fail = (failure: number | 'offline') => {
    if (failure === 'offline') throw new TypeError('Failed to fetch');
    return new Response('{}', { status: failure });
  };
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'PUT') {
      daemon.reads += 1;
      const failure = daemon.readFailures.shift();
      return failure ? fail(failure) : Response.json({ config: structuredClone(daemon.config) });
    }
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    daemon.writes.push(body);
    await daemon.beforeWrite?.();
    const failure = daemon.writeFailures.shift();
    if (failure) return fail(failure);
    for (const [key, value] of Object.entries(body)) {
      if (value === null) delete daemon.config[key];
      else daemon.config[key] = value;
    }
    return Response.json({ config: daemon.config });
  });
  return daemon;
}

const config = (part: Partial<AppConfig> = {}): AppConfig => ({ ...DEFAULT_CONFIG, ...part });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('updateSettings', () => {
  it('sends only the settings that changed', async () => {
    const daemon = fakeDaemon({ agentId: 'claude', agentCliEnv: KEYS });

    await expect(updateSettings({ agentId: 'codex' })).resolves.toBe('saved');

    expect(daemon.writes).toEqual([{ agentId: 'codex' }]);
    expect(daemon.config).toEqual({ agentId: 'codex', agentCliEnv: KEYS });
  });

  it('sends nothing for a patch that names no setting', async () => {
    const daemon = fakeDaemon({});

    await expect(updateSettings({ agentId: undefined })).resolves.toBe('saved');

    expect(daemon.reads + daemon.writes.length).toBe(0);
  });

  it('clears a setting with null, and leaves alone what is not named', async () => {
    const daemon = fakeDaemon({ customInstructions: 'Be brief', agentCliEnv: KEYS, skillId: 'pixel-art' });

    await updateSettings({ customInstructions: null, agentCliEnv: {} });

    expect(daemon.writes).toEqual([{ customInstructions: null, agentCliEnv: {} }]);
    expect(daemon.config.skillId).toBe('pixel-art');
  });

  it('keeps a change made before the first read, and sends it once the read works', async () => {
    const daemon = fakeDaemon({ agentId: 'claude', agentCliEnv: KEYS });
    daemon.readFailures = ['offline', 503, 500];

    await expect(updateSettings({ agentId: 'codex' })).resolves.toBe('waiting');
    expect(hasUnsavedSettings()).toBe(true);
    expect(daemon.writes).toEqual([]);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(daemon.writes).toEqual([{ agentId: 'codex' }]);
    expect(daemon.config.agentCliEnv).toEqual(KEYS);
    expect(hasUnsavedSettings()).toBe(false);
  });

  it('applies an edit of a map to what the daemon holds when it is sent', async () => {
    const daemon = fakeDaemon({ agentCliEnv: KEYS });
    await readSettings();
    // `pixo config` changes another entry in the meantime.
    daemon.config.agentCliEnv = { ...KEYS, opencode: { OPENROUTER_API_KEY: 'other' } };

    await updateSettings({ agentCliEnv: (held) => ({ ...held, codex: { OPENAI_API_KEY: 'new' } }) });

    expect(daemon.config.agentCliEnv).toEqual({
      claude: { ANTHROPIC_API_KEY: 'claude-key' },
      codex: { OPENAI_API_KEY: 'new' },
      opencode: { OPENROUTER_API_KEY: 'other' },
    });
  });

  it('keeps a change the daemon could not save, and says so until it is saved', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    await readSettings();
    daemon.writeFailures = ['offline', 500, 503];

    await expect(updateSettings({ agentId: 'codex' })).resolves.toBe('waiting');
    await vi.advanceTimersByTimeAsync(1_500);
    expect(settingsTrouble()).toBe('unsaved');

    await vi.advanceTimersByTimeAsync(10_000);
    expect(daemon.config.agentId).toBe('codex');
    expect(settingsTrouble()).toBeNull();
  });

  it('saves changes in the order they were made, the waiting ones in one request', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    daemon.readFailures = ['offline'];

    await updateSettings({ agentId: 'codex', skillId: 'pixel-art' });
    await updateSettings({ agentId: 'opencode' });

    expect(daemon.writes).toEqual([{ agentId: 'opencode', skillId: 'pixel-art' }]);
  });

  it('does not ask again after a refusal, and reports it', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    daemon.writeFailures = [403];

    await expect(updateSettings({ agentId: 'codex' })).resolves.toBe('failed');
    await vi.advanceTimersByTimeAsync(60_000);

    expect(daemon.writes).toHaveLength(1);
    expect(settingsTrouble()).toBe('refused');
    dismissRefusedSettings();
    expect(settingsTrouble()).toBeNull();
  });

  it('gives up at once on a change its caller takes back, and keeps the others', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    daemon.readFailures = ['offline', 'offline'];

    const kept = updateSettings({ agentId: 'codex' });
    const dropped = updateSettings({ allowSilentUpdates: true }, { retry: false });

    await expect(dropped).resolves.toBe('failed');
    await expect(kept).resolves.toBe('waiting');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(daemon.writes).toEqual([{ agentId: 'codex' }]);
  });

  it('leaves a refusal to the caller that takes its change back', async () => {
    const daemon = fakeDaemon({});
    daemon.writeFailures = [403];

    await expect(updateSettings({ allowSilentUpdates: true }, { retry: false })).resolves.toBe('failed');

    expect(settingsTrouble()).toBeNull();
  });
});

describe('reading', () => {
  it('reads again until the daemon answers, and says that settings are unread', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    daemon.readFailures = ['offline', 'offline', 'offline'];

    const loaded = loadSettings(new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    expect(settingsTrouble()).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settingsTrouble()).toBe('unread');

    await vi.advanceTimersByTimeAsync(10_000);
    await expect(loaded).resolves.toEqual({ agentId: 'claude' });
    expect(settingsTrouble()).toBeNull();
  });

  it('stops when the screen that asked is gone', async () => {
    const daemon = fakeDaemon({});
    daemon.readFailures = Array(20).fill('offline');
    const screen = new AbortController();

    const loaded = loadSettings(screen.signal);
    await vi.advanceTimersByTimeAsync(100);
    screen.abort();
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(loaded).resolves.toBeNull();
    expect(daemon.reads).toBe(1);
  });

  it('shows a waiting change over what the daemon still holds', async () => {
    const daemon = fakeDaemon({ agentId: 'claude', skillId: 'pixel-art' });
    await readSettings();
    daemon.writeFailures = [500];
    await updateSettings({ agentId: 'codex' });

    await expect(readSettings()).resolves.toEqual({ agentId: 'codex', skillId: 'pixel-art' });
  });

  it('reads again when a save finished while it was reading', async () => {
    const daemon = fakeDaemon({ agentId: 'claude' });
    await readSettings();
    let finish!: () => void;
    daemon.beforeWrite = () => new Promise((resolve) => { finish = resolve; });
    const saved = updateSettings({ agentId: 'codex' });
    await vi.advanceTimersByTimeAsync(0);
    const realFetch = globalThis.fetch;
    // This read leaves before the save lands and arrives after it.
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const answer = await realFetch(url, init);
      vi.stubGlobal('fetch', realFetch);
      finish();
      await saved;
      return answer;
    });

    await expect(readSettings()).resolves.toEqual({ agentId: 'codex' });
  });
});

describe('settingsChanges', () => {
  /** What the daemon holds after `patch`, without the queue in between. */
  async function applied(held: AppConfigPrefs, before: AppConfig, after: AppConfig) {
    const daemon = fakeDaemon(held);
    await updateSettings(settingsChanges(before, after));
    return daemon;
  }

  it('finds nothing to send when only a setting of this window changed', () => {
    expect(settingsChanges(config({ theme: 'light' }), config({ theme: 'dark' }))).toEqual({});
  });

  it('takes an empty setting and a missing one for the same', () => {
    expect(settingsChanges(config({ agentApprovalModes: {}, customInstructions: '' }),
      config({ agentApprovalModes: undefined, customInstructions: '' }))).toEqual({});
  });

  it('never sends the keys and usage choice this window has not read', async () => {
    const held = { agentCliEnv: KEYS, telemetry: { metrics: true }, installationId: 'id', privacyDecisionAt: 5 };
    const daemon = await applied(held, config(), config({ agentId: 'codex' }));

    expect(daemon.writes).toEqual([{ agentId: 'codex' }]);
    expect(daemon.config).toEqual({ ...held, agentId: 'codex' });
  });

  it('adds one key to keys this window has not read', async () => {
    const daemon = await applied({ agentCliEnv: KEYS }, config(),
      config({ agentCliEnv: { codex: { OPENAI_BASE_URL: 'https://proxy.example' } } }));

    expect(daemon.config.agentCliEnv).toEqual({
      claude: { ANTHROPIC_API_KEY: 'claude-key' },
      codex: { OPENAI_API_KEY: 'codex-key', OPENAI_BASE_URL: 'https://proxy.example' },
    });
  });

  it('clears a key that was removed, and the setting with its last key', async () => {
    const one = await applied({ agentCliEnv: KEYS }, config({ agentCliEnv: KEYS }),
      config({ agentCliEnv: { claude: KEYS.claude } }));
    expect(one.config.agentCliEnv).toEqual({ claude: KEYS.claude });

    const last = await applied({ agentCliEnv: { claude: KEYS.claude } }, config({ agentCliEnv: { claude: KEYS.claude } }),
      config({ agentCliEnv: {} }));
    expect(last.writes).toEqual([{ agentCliEnv: {} }]);
  });

  it('turns one skill off without turning others on', async () => {
    const daemon = await applied({ disabledSkills: ['a', 'b'] }, config(), config({ disabledSkills: ['c'] }));

    expect(daemon.config.disabledSkills).toEqual(['a', 'b', 'c']);
  });

  it('sends a privacy choice whole', () => {
    const before = config({ installationId: 'id', telemetry: { metrics: true }, privacyDecisionAt: 5 });
    const after = { ...before, telemetry: { metrics: false }, privacyDecisionAt: 6 };

    expect(settingsChanges(before, after))
      .toEqual({ installationId: 'id', telemetry: { metrics: false }, privacyDecisionAt: 6 });
  });

  it('finishes onboarding and never starts it again', () => {
    expect(settingsChanges(config(), config({ onboardingCompleted: true }))).toEqual({ onboardingCompleted: true });
    expect(settingsChanges(config({ onboardingCompleted: true }), config({ onboardingCompleted: false }))).toEqual({});
  });
});

describe('settingsToHandOver', () => {
  it('names only what the daemon does not have', () => {
    expect(settingsToHandOver(config({ agentId: 'claude', customInstructions: 'Be brief' }), { agentId: 'claude' }))
      .toEqual({ customInstructions: 'Be brief' });
  });

  it('does not pass a default off as a choice', () => {
    expect(settingsToHandOver(config(), {})).toEqual({});
  });
});
