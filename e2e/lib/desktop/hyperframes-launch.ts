/**
 * Only the isolated render daemon loads this fixture. Its launcher supplied
 * the peer credential for this generation. Start the test desktop with that
 * same credential before the daemon consumes its copy.
 */
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread } from 'node:worker_threads';
import { convergeSidecarLaunch, readCurrentSidecarStamp, SidecarFactory } from '@openpixo/sidecar';
import { APP_KEYS, SIDECAR_MODES, SIDECAR_SOURCES } from '@openpixo/sidecar-proto';
import { fixtureTarget } from '../vitest/consent-preload.ts';

if (isMainThread && process.env.PIXO_TEST_CONSENT_MODE === 'render' && fixtureTarget(process.env, process.argv)) {
  const stamp = readCurrentSidecarStamp();
  const root = process.env.PIXO_TEST_CONSENT_ROOT!;
  const dataRoot = join(root, 'data');
  if (stamp.app !== APP_KEYS.DAEMON || stamp.mode !== SIDECAR_MODES.DEV || stamp.source !== SIDECAR_SOURCES.TOOLS_DEV
    || stamp.namespace !== basename(dirname(root)) || !stamp.namespace.startsWith('e2e-hyperframes-runtime-render-')
    || process.env.PIXO_DATA_DIR !== dataRoot) throw new Error('Unexpected HyperFrames fixture scope');
  const runtimeRoot = join(dataRoot, 'runtime');
  await convergeSidecarLaunch({
    args: ['--import', 'tsx', fileURLToPath(new URL('./hyperframes-sidecar.ts', import.meta.url))],
    command: process.execPath,
    env: {
      ...SidecarFactory.newGenerationEnvironment(),
      PIXO_TEST_CAPTURED_FRAME_DOCUMENT: join(dataRoot, 'captured-frame-document.html'),
      PIXO_TEST_SIDECAR_DATA_ROOT: dataRoot,
      PIXO_TEST_SIDECAR_RUNTIME_ROOT: runtimeRoot,
    },
    logFd: null,
    resources: { dataRoot, ownerPid: null, port: 0, runtimeRoot },
    stamp: { ...stamp, app: APP_KEYS.DESKTOP },
  }, { stabilityMs: 100, timeoutMs: 10_000 });
}
