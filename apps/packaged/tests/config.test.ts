import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  namespaceBaseRootFromPayloadExecutable,
  PACKAGED_CONFIG_PATH_ENV,
  PACKAGED_NAMESPACE_BASE_ROOT_ENV,
  readPackagedConfig,
  resolvePackagedNamespaceBaseRoot,
} from '../src/config.js';

vi.mock('electron', () => ({
  app: { getAppPath: () => join('C:', 'app'), getPath: () => join('C:', 'user-data') },
}));

describe('readPackagedConfig', () => {
  let root: string;
  const processWithResources = process as { resourcesPath?: string | undefined };
  const originalResourcesPath = processWithResources.resourcesPath;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'pixo-packaged-config-'));
    processWithResources.resourcesPath = root;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    processWithResources.resourcesPath = originalResourcesPath;
    await rm(root, { force: true, recursive: true });
  });

  async function readBaked(baked: Record<string, unknown>) {
    const file = join(root, 'openpixo-config.json');
    await writeFile(file, JSON.stringify(baked));
    vi.stubEnv(PACKAGED_CONFIG_PATH_ENV, file);
    return await readPackagedConfig();
  }

  it('reads the usage-events address the build baked in', async () => {
    const config = await readBaked({ namespace: 'release-stable-win', usageEventsUrl: 'https://events.test.invalid' });
    expect(config.services.usageEventsUrl).toBe('https://events.test.invalid');
  });

  it('has no usage-events address when the build baked none', async () => {
    const config = await readBaked({ namespace: 'release-stable-win' });
    expect(config.services).toEqual({});
  });
});

describe('resolvePackagedNamespaceBaseRoot', () => {
  it('lets a historical handoff preserve the already-resolved namespace base root', () => {
    const inheritedRoot = join('C:', 'tools-pack', 'runtime', 'namespaces');
    const bakedRoot = join('C:', 'Users', 'Sample', 'AppData', 'Roaming', 'OpenPixo', 'namespaces');

    expect(resolvePackagedNamespaceBaseRoot(bakedRoot, join('C:', 'fallback'), {
      [PACKAGED_NAMESPACE_BASE_ROOT_ENV]: inheritedRoot,
    })).toBe(resolve(inheritedRoot));
  });

  it('falls back to the payload config and then Electron userData', () => {
    const bakedRoot = join('C:', 'packaged', 'namespaces');
    const userDataRoot = join('C:', 'user-data');

    expect(resolvePackagedNamespaceBaseRoot(bakedRoot, userDataRoot, {})).toBe(resolve(bakedRoot));
    expect(resolvePackagedNamespaceBaseRoot(undefined, userDataRoot, {})).toBe(
      join(userDataRoot, 'namespaces'),
    );
  });

  it('keeps an update on the data of the install it updates, whatever the payload was built with', () => {
    const payloadExe = 'C:\\Users\\Dev\\runtime\\win\\launcher\\channels\\beta\\namespaces\\release-beta-win\\versions\\1.0.0-beta.4\\payload\\OpenPixo.exe';
    const installRoot = 'C:\\Users\\Dev\\runtime\\win\\namespaces';

    expect(namespaceBaseRootFromPayloadExecutable(payloadExe)).toBe(installRoot);
    // A public payload has no root of its own: it must not fall back to userData.
    expect(resolvePackagedNamespaceBaseRoot(undefined, 'C:\\Users\\Dev\\AppData\\Roaming\\OpenPixo', {}, payloadExe))
      .toBe(installRoot);
    expect(resolvePackagedNamespaceBaseRoot('C:\\elsewhere\\namespaces', 'C:\\user-data', {}, payloadExe))
      .toBe(installRoot);
  });

  it('leaves an installed outer app and a historical handoff to their own rules', () => {
    const outerExe = 'C:\\Users\\Dev\\AppData\\Local\\Programs\\OpenPixo\\OpenPixo.exe';
    const payloadExe = '/root/launcher/channels/beta/namespaces/ns/versions/1.0.0/payload/OpenPixo';

    expect(namespaceBaseRootFromPayloadExecutable(outerExe)).toBeNull();
    expect(namespaceBaseRootFromPayloadExecutable('payload/OpenPixo.exe')).toBeNull();
    expect(namespaceBaseRootFromPayloadExecutable(payloadExe)).toBe('/root/namespaces');
    expect(resolvePackagedNamespaceBaseRoot(undefined, join('C:', 'user-data'), {}, outerExe))
      .toBe(join('C:', 'user-data', 'namespaces'));
    expect(resolvePackagedNamespaceBaseRoot(undefined, join('C:', 'user-data'), {
      [PACKAGED_NAMESPACE_BASE_ROOT_ENV]: join('C:', 'handoff', 'namespaces'),
    }, payloadExe)).toBe(resolve(join('C:', 'handoff', 'namespaces')));
  });
});
