import { describe, expect, it } from 'vitest';
import { appConfigWriteChanges, type AppConfigPrefs } from '../src/api/app-config.js';

// Outside the desktop app every settings write opens a system dialog, so the
// web makes one only when it would change what the daemon holds.
describe('appConfigWriteChanges', () => {
  const held: AppConfigPrefs = {
    onboardingCompleted: true,
    agentId: 'claude',
    skillId: null,
    agentModels: { claude: { model: 'sonnet' } },
    agentApprovalModes: {},
    gameEnginePaths: { godot: 'C:/Godot/godot.exe' },
    telemetry: { metrics: false },
    privacyDecisionAt: 1778244000000,
    customInstructions: null,
    projectLocations: [],
    defaultProjectLocationId: 'default',
  };

  it('finds no change when the write repeats what the daemon holds', () => {
    expect(appConfigWriteChanges({ ...held, agentModels: { claude: { model: 'sonnet' } } }, held)).toBe(false);
  });

  it('reads absent, null, an empty object and an empty list alike, as the daemon stores them', () => {
    expect(appConfigWriteChanges({
      agentCliEnv: {},
      agentCliEnvIntent: {},
      disabledSkills: [],
      installationId: null,
      allowSilentUpdates: undefined,
    }, held)).toBe(false);
    expect(appConfigWriteChanges({ customInstructions: null, projectLocations: [] }, {})).toBe(false);
  });

  it('ignores keys the write leaves out, since the daemon merges key by key', () => {
    expect(appConfigWriteChanges({ agentId: 'claude' }, held)).toBe(false);
  });

  it('finds a change in any value, however deep', () => {
    expect(appConfigWriteChanges({ agentId: 'codex' }, held)).toBe(true);
    expect(appConfigWriteChanges({ agentModels: { claude: { model: 'opus' } } }, held)).toBe(true);
    expect(appConfigWriteChanges({ agentModels: { claude: { model: 'sonnet' }, codex: { model: 'gpt' } } }, held)).toBe(true);
    expect(appConfigWriteChanges({ onboardingCompleted: true }, { onboardingCompleted: false })).toBe(true);
    expect(appConfigWriteChanges({ privacyDecisionAt: 1 }, {})).toBe(true);
    expect(appConfigWriteChanges({ projectLocations: [{ id: 'a', name: 'A', path: 'C:/A' }] }, held)).toBe(true);
    expect(appConfigWriteChanges({ telemetry: { metrics: true } }, held)).toBe(true);
  });
});
