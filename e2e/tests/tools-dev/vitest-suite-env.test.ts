import { describe, expect, test } from 'vitest';

import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createFixtureConfirmation, fixtureTarget, getDesktopAuthSecret } from '@/vitest/consent-preload';
import { createSmokeSuite, resolveVitestToolsDevEnv } from '@/vitest/suite';

describe('Vitest tools-dev runtime environment', () => {
  test('pins the fake Codex transport while preserving explicit overrides', () => {
    expect(resolveVitestToolsDevEnv()).toMatchObject({
      PIXO_CODEX_TRANSPORT: 'exec-json',
    });
    expect(resolveVitestToolsDevEnv({ PIXO_CODEX_TRANSPORT: 'app-server' })).toMatchObject({
      PIXO_CODEX_TRANSPORT: 'app-server',
    });
  });
});


describe('isolated Vitest consent', () => {
  const root = join(process.cwd(), '.tmp', 'e2e', 'e2e-unit-12345-x', 'scratch');
  const entry = join(process.cwd(), 'apps', 'daemon', 'src', 'sidecar', 'index.ts');
  const env = {
    PIXO_DATA_DIR: join(root, 'data'),
    CODEX_HOME: join(root, 'codex-home'),
    PIXO_TEST_CONSENT_ROOT: root,
    PIXO_TEST_CONSENT_DATA: join(root, 'data'),
  };


  test('[P0] loads the consent double only at the verifier import in a disposable source daemon', async () => {
    const suite = await createSmokeSuite('consent-preload-check');
    let success = false;
    try {
      const src = join(suite.scratchDir, 'fake', 'apps', 'daemon', 'src');
      await mkdir(join(src, 'sidecar'), { recursive: true });
      await mkdir(join(src, 'http'));
      await writeFile(join(src, 'package.json'), '{"type":"module"}');
      const entry = join(src, 'sidecar', 'index.ts');
      await writeFile(entry, "import '../http/user-approval.js';");
      await writeFile(join(src, 'http', 'user-approval.ts'), [
        "import { confirmNativeAction } from './confirm-native-action.js';",
        "import { getDesktopAuthSecret } from '../desktop-auth.js';",
        "const admit = await confirmNativeAction({ action: 'project-create', projectId: null }, 'POST', { id: 'test' });",
        "const spend = await confirmNativeAction({ action: 'store-purchase', projectId: null }, 'POST', {});",
        "console.log(JSON.stringify([admit, spend, getDesktopAuthSecret()?.length, !!process.env.PIXO_TEST_RUN_KEY]));",
      ].join('\n'));
      const { stdout } = await promisify(execFile)(process.execPath, [createRequire(import.meta.url).resolve('tsx/cli'), entry], {
        env: {
          ...process.env,
          NODE_OPTIONS: '--import=' + new URL('../../lib/vitest/consent-preload.ts', import.meta.url).href,
          CODEX_HOME: suite.codexHomeDir, PIXO_DATA_DIR: suite.dataDir,
          PIXO_TEST_CONSENT_MODE: 'parallel-dialog', PIXO_TEST_RUN_KEY: '00'.repeat(32),
          PIXO_TEST_CONSENT_ROOT: suite.scratchDir, PIXO_TEST_CONSENT_DATA: suite.dataDir,
        },
      });
      expect(JSON.parse(stdout)).toEqual([true, false, 32, false]);
      success = true;
    } finally {
      await suite.finalize({ success });
    }
  });

  test('[P0] excludes other processes, arbitrary data roots and non-test daemons', () => {
    expect(getDesktopAuthSecret()).toBeNull();
    expect(fixtureTarget(env, ['node', entry])).toBe(true);
    expect(fixtureTarget(env, ['node', 'tsx', entry])).toBe(false);
    expect(fixtureTarget({ ...env, PIXO_DATA_DIR: process.cwd() }, ['node', entry])).toBe(false);
    expect(fixtureTarget({ ...env, PIXO_DATA_DIR: process.cwd(), PIXO_TEST_CONSENT_DATA: process.cwd() }, ['node', entry])).toBe(false);
    expect(fixtureTarget({}, ['node', entry])).toBe(false);
  });

  test('[P0] project fixtures cannot run agents, touch external folders or spend', async () => {
    const approve = createFixtureConfirmation('projects', root);
    expect(await approve({ action: 'project-create', projectId: null }, 'POST', { id: 'one' })).toBe(true);
    expect(await approve({ action: 'project-create', projectId: null }, 'POST', { metadata: { baseDir: root } })).toBe(false);
    for (const action of ['agent-start', 'media-generate', 'store-purchase', 'account-checkout', 'terminal-open', 'project-import']) {
      expect(await approve({ action, projectId: 'one' }, 'POST', { agentId: 'codex' })).toBe(false);
    }
  });

  test('[P0] allows importing only the two named games belonging to this suite', async () => {
    const games = join(process.cwd(), 'e2e-unit-12345-x-games-ABC123');
    const approve = createFixtureConfirmation('workspace', root, games);
    const request = { action: 'project-import', projectId: null };
    for (const name of ['game', 'second-game']) {
      expect(await approve(request, 'POST', { baseDir: join(games, name) })).toBe(true);
    }
    expect(await approve(request, 'POST', { baseDir: games })).toBe(false);
    expect(await approve(request, 'POST', { baseDir: join(root, 'game') })).toBe(false);
  });

  test('[P0] limits the extracted dialog artifact to the test project and expected filename', async () => {
    const approve = createFixtureConfirmation('dialog-artifact', root);
    const write = { action: 'project-write', projectId: 'game' };
    const body = { name: 'real-daemon-smoke.html' };
    expect(await approve(write, 'POST', body)).toBe(false);
    expect(await approve({ action: 'project-create', projectId: null }, 'POST', { id: 'game' })).toBe(true);
    expect(await approve(write, 'POST', body)).toBe(true);
    expect(await approve(write, 'POST', { name: 'other.html' })).toBe(false);
  });

  test('[P0] authorizes only the local HyperFrames model for the render project', async () => {
    const approve = createFixtureConfirmation('render', root);
    const projectId = 'hyperframes-render-12345';
    const scope = { action: 'media-generate', projectId };
    const body = { model: 'hyperframes-html', surface: 'video' };
    expect(await approve(scope, 'POST', body)).toBe(false);
    expect(await approve({ action: 'project-create', projectId: null }, 'POST', { id: projectId })).toBe(true);
    expect(await approve(scope, 'POST', body)).toBe(true);
    expect(await approve(scope, 'POST', { ...body, model: 'hosted' })).toBe(false);
    expect(await approve({ ...scope, projectId: 'other' }, 'POST', body)).toBe(false);
  });
});
