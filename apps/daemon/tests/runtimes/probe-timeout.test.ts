import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { execAgentFile } from '../../src/runtimes/invocation.js';
import { startableAgent } from '../helpers/fake-agent.js';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'pixo-probe-timeout-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const running = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// On Windows a CLI installed with npm is a `.cmd`: the child is cmd.exe, and the CLI is a process behind it.
test('a check that runs out of time stops the CLI itself, not only its wrapper', async () => {
  const pidFile = join(dir, 'pid');
  const script = join(dir, 'slow-cli.cjs');
  writeFileSync(script, `#!/usr/bin/env node
process.stdout.write('starting');
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);
`);
  await expect(execAgentFile(await startableAgent(script), ['--help'], { timeout: 4_000 }))
    .rejects.toMatchObject({ killed: true, stdout: 'starting' });
  const pid = Number(readFileSync(pidFile, 'utf8'));
  try {
    await expect.poll(() => running(pid), { timeout: 15_000, interval: 100 }).toBe(false);
  } finally {
    if (running(pid)) process.kill(pid, 'SIGKILL');
  }
}, 40_000);
