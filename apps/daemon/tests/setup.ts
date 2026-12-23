import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

import { isolateFromAgents } from '../../../packages/metatool/src/agent-isolation.js';

// No OS dialogs during route fixture tests. The authorization suite separately
// supplies refusals, failures and deliberately delayed confirmations.
vi.mock('../src/http/confirm-native-action.js', async importOriginal => ({
  ...await importOriginal<typeof import('../src/http/confirm-native-action.js')>(),
  confirmNativeAction: async () => true,
}));

const TEST_DATA_DIR_SYMBOL = Symbol.for('openpixo.daemon.vitestDataDir');

const globalState = globalThis as typeof globalThis & {
  [TEST_DATA_DIR_SYMBOL]?: string;
};

if (!globalState[TEST_DATA_DIR_SYMBOL]) {
  globalState[TEST_DATA_DIR_SYMBOL] = mkdtempSync(path.join(tmpdir(), 'pixo-daemon-vitest-'));

  process.once('exit', () => {
    rmSync(globalState[TEST_DATA_DIR_SYMBOL]!, { force: true, recursive: true });
  });
}

// Server paths are resolved at module import time. Force every daemon test
// process to use one isolated data directory before any test imports server.ts,
// so tests can never read or overwrite the developer's real repo `.pixo` data.
process.env.PIXO_DATA_DIR = globalState[TEST_DATA_DIR_SYMBOL];
// A shell can point at a folder with saved provider keys, which would win over the data directory.
delete process.env.PIXO_MEDIA_CONFIG_DIR;

// CLI-backed endpoints shell out through PIXO_NODE_BIN + PIXO_BIN (dist/cli.js). A test
// that lets them run checks that build with requireDaemonBuild() from helpers/daemon-build.ts.
process.env.PIXO_DAEMON_CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');

// Nothing a test starts can reach the agents or paid keys of the machine it runs on,
// however the daemon looks for them and however often it retries. A test that needs an
// agent puts the folder of its stand-in in front of PATH, or names it in a *_BIN setting.
const toolsDir = mkdtempSync(path.join(tmpdir(), 'pixo-daemon-vitest-tools-'));
process.once('exit', () => rmSync(toolsDir, { force: true, recursive: true }));
isolateFromAgents(process.env, toolsDir);
