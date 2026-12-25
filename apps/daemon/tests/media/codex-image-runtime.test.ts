import { beforeEach, describe, expect, it, vi } from 'vitest';
import { codexImageProviderStatus, resolveCodexImageRuntime } from '../../src/media/codex-image-runtime.js';
import { detectAgent } from '../../src/runtimes/detection.js';
import { codexAgentDef } from '../../src/runtimes/defs/codex.js';

const mocks = vi.hoisted(() => ({
  detect: vi.fn(), cached: vi.fn(), readConfig: vi.fn(), launch: vi.fn(),
  spawnEnv: vi.fn(), applyEnv: vi.fn(),
}));
vi.mock('../../src/runtimes/detection.js', () => ({ detectAgent: mocks.detect, cachedAgent: mocks.cached }));
vi.mock('../../src/app-config.js', () => ({ readAppConfig: mocks.readConfig,
  agentCliEnvForAgent: (prefs: Record<string, Record<string, string>>, id: string) => prefs[id] ?? {},
}));
vi.mock('../../src/runtimes/launch.js', () => ({ resolveAgentLaunchAsync: mocks.launch, applyAgentLaunchEnvAsync: mocks.applyEnv }));
vi.mock('../../src/runtimes/env.js', () => ({ spawnEnvForAgentAsync: mocks.spawnEnv }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.readConfig.mockResolvedValue({ agentCliEnv: { codex: { CODEX_HOME: 'external-tool-home' } } });
  mocks.detect.mockResolvedValue({ id: 'codex', available: true, path: 'selected-codex.cmd', authStatus: 'ok' });
  mocks.cached.mockImplementation(mocks.detect);
  mocks.launch.mockResolvedValue({ launchPath: 'detected-native-codex.exe', childPathPrepend: [] });
  mocks.spawnEnv.mockResolvedValue({ CODEX_HOME: 'external-tool-home' });
  mocks.applyEnv.mockImplementation(async env => env);
});
describe('Codex image availability reuses runtime readiness', () => {
  it('uses the existing auth detector, configured environment and native launch resolver', async () => {
    const runtime = await resolveCodexImageRuntime('resolved-daemon-root');
    expect(detectAgent).toHaveBeenCalledWith(codexAgentDef, { CODEX_HOME: 'external-tool-home' });
    expect(mocks.readConfig).toHaveBeenCalledWith('resolved-daemon-root');
    expect(runtime).toMatchObject({ status: { available: true, keyless: true }, executable: 'detected-native-codex.exe' });
    expect(await codexImageProviderStatus('resolved-daemon-root')).toEqual({ available: true, keyless: true });
  });
  it('carries the Codex model picked in OpenPixo, and none for the CLI default', async () => {
    mocks.readConfig.mockResolvedValue({ agentCliEnv: {}, agentModels: { codex: { model: 'gpt-5.5', reasoning: 'high' } } });
    expect((await resolveCodexImageRuntime('root', { generating: true })).model).toBe('gpt-5.5');
    // 「CLI 默认设置」 is stored as `default`; the CLI then keeps its own config.toml model.
    for (const agentModels of [{ codex: { model: 'default' } }, { codex: {} }, { claude: { model: 'opus' } }, undefined]) {
      mocks.readConfig.mockResolvedValue({ agentCliEnv: {}, agentModels });
      expect(await resolveCodexImageRuntime('root', { generating: true })).not.toHaveProperty('model');
    }
  });
  it.each([
    [{ available: false }, 'CODEX_CLI_NOT_FOUND'],
    [{ available: true, path: 'codex', authStatus: 'missing' }, 'CODEX_CLI_AUTH_REQUIRED'],
    [{ available: true, path: 'codex', authStatus: 'unknown' }, 'CODEX_CLI_AUTH_UNKNOWN'],
  ])('reports an unavailable runtime with a localizable reason', async (agent, reasonCode) => {
    mocks.detect.mockResolvedValue(agent);
    expect(await codexImageProviderStatus()).toMatchObject({ available: false, keyless: true, reasonCode });
    expect(mocks.launch).not.toHaveBeenCalled();
  });
  // 2026-11-11 Sol roguelike run: the 10th image of a batch failed in 4 s with
  // CODEX_CLI_AUTH_UNKNOWN while the same login had made the previous nine.
  it('lets a generation through when the sign-in probe could not answer, but not when it says signed out', async () => {
    mocks.detect.mockResolvedValue({ id: 'codex', available: true, path: 'codex', authStatus: 'unknown' });
    expect(await resolveCodexImageRuntime('root', { generating: true })).toMatchObject({
      status: { available: true }, executable: 'detected-native-codex.exe' });
    expect((await resolveCodexImageRuntime('root')).status).toMatchObject({ available: false, reasonCode: 'CODEX_CLI_AUTH_UNKNOWN' });
    mocks.detect.mockResolvedValue({ id: 'codex', available: true, path: 'codex', authStatus: 'missing' });
    expect((await resolveCodexImageRuntime('root', { generating: true })).status).toMatchObject({ available: false, reasonCode: 'CODEX_CLI_AUTH_REQUIRED' });
  });
  // A full check starts Codex several times and takes seconds. Every picture ran one.
  it('generates on what is already known about Codex', async () => {
    mocks.cached.mockResolvedValue({ id: 'codex', available: true, path: process.execPath, authStatus: 'ok' });
    expect((await resolveCodexImageRuntime('root', { generating: true })).status.available).toBe(true);
    expect(detectAgent).not.toHaveBeenCalled();
  });
  it.each([
    ['signed out', { available: true, path: process.execPath, authStatus: 'missing' }],
    ['not installed', { available: false }],
    ['at a path that is gone', { available: true, path: 'C:/gone/codex.cmd', authStatus: 'ok' }],
  ])('looks again before it refuses a picture because Codex was %s', async (_name, stale) => {
    mocks.cached.mockResolvedValue({ id: 'codex', ...stale });
    expect((await resolveCodexImageRuntime('root', { generating: true })).status.available).toBe(true);
    expect(detectAgent).toHaveBeenCalledTimes(1);
  });
  it('passes on the models Codex lists, for a default it is refused', async () => {
    const models = [{ id: 'default', label: 'Default' }, { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' }];
    mocks.detect.mockResolvedValue({ id: 'codex', available: true, path: 'codex', authStatus: 'ok', models, modelsSource: 'live' });
    expect((await resolveCodexImageRuntime('root', { generating: true })).models).toEqual(['gpt-6.2-sol']);
    // The built-in list is a guess, not what this sign-in is offered.
    mocks.detect.mockResolvedValue({ id: 'codex', available: true, path: 'codex', authStatus: 'ok', models, modelsSource: 'fallback' });
    expect(await resolveCodexImageRuntime('root', { generating: true })).not.toHaveProperty('models');
  });
  it('does not fail the providers API if readiness checking fails', async () => {
    mocks.detect.mockRejectedValue(new Error('private CLI diagnostic'));
    expect(await codexImageProviderStatus()).toMatchObject({ available: false, reasonCode: 'CODEX_CLI_AUTH_UNKNOWN' });
  });
});
