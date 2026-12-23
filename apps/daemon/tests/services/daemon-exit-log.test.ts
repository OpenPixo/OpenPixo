import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { previousDaemonExitNotice } from '../../src/services/daemon-exit-log.js';
import { createDaemonHealth, daemonHealthPaths } from '../../src/services/daemon-health.js';

const MODULE_URL = pathToFileURL(path.resolve(import.meta.dirname, '../../src/services/daemon-exit-log.ts')).href;

/** Runs `script` in a real process with the exit log installed as `exitLog`. */
async function run(script: string): Promise<{ code: number | null; lines: string[]; stderr: string }> {
  const child = spawn(process.execPath, [
    '--import', 'tsx', '--input-type=module', '--eval',
    `import { installDaemonExitLog } from ${JSON.stringify(MODULE_URL)};\nconst exitLog = installDaemonExitLog();\n${script}`,
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  return { code, lines: stderr.split(/\r?\n/).filter((line) => line.startsWith('[daemon exit]')), stderr };
}

/** What the daemon installs once telemetry is up: ends the process without printing the error. */
const SILENT_FATAL_HANDLERS = `
  process.on('uncaughtException', () => process.exit(1));
  process.on('unhandledRejection', () => process.exit(1));
`;

describe('daemon exit log', () => {
  it('says why the daemon is stopping and that it then exited', async () => {
    const result = await run(`exitLog.stopping('stop-request'); process.exit(0);`);
    expect(result.lines).toEqual([
      expect.stringMatching(/^\[daemon exit\] \S+Z pid=\d+ stopping reason=stop-request$/),
      expect.stringMatching(/^\[daemon exit\] \S+Z pid=\d+ exiting code=0 uptimeMs=\d+$/),
    ]);
  });

  it('records an exit nobody asked for, such as an empty event loop', async () => {
    const result = await run('');
    expect(result.lines).toEqual([expect.stringContaining(' exiting code=0 ')]);
  });

  it.each([
    ['uncaught exception', `setTimeout(() => { throw new TypeError('boom'); }, 1);`],
    ['unhandled rejection', `void Promise.reject(new TypeError('boom'));`],
  ])('records an %s that the fatal handlers end the process for', async (kind, script) => {
    const result = await run(`${SILENT_FATAL_HANDLERS}\n${script}`);
    expect(result.code).toBe(1);
    expect(result.lines).toEqual([
      expect.stringContaining(` ${kind}: TypeError: boom`),
      expect.stringContaining(' exiting code=1 '),
    ]);
    expect(result.stderr).toMatch(/\n\s+at /);
  });

  it('keeps an unhandled rejection fatal when nothing else handles it', async () => {
    const result = await run(`void Promise.reject(new Error('boom')); setTimeout(() => {}, 20_000);`);
    expect(result.code).not.toBe(0);
    expect(result.lines.filter((line) => line.includes('Error: boom'))).toHaveLength(1);
  });

  it('keeps secrets and long messages out of the log', async () => {
    const result = await run(`${SILENT_FATAL_HANDLERS}
      setTimeout(() => { throw new Error('token=abcdef123456 ' + 'x'.repeat(5_000)); }, 1);`);
    expect(result.lines[0]).toContain('token=[REDACTED]');
    expect(result.lines[0]!.length).toBeLessThan(500);
    expect(result.stderr).not.toContain('abcdef123456');
  });
});

describe('previous daemon exit', () => {
  let dataRoot: string;
  const startedAt = Date.UTC(2026, 0, 2, 3, 0, 0);

  beforeEach(() => { dataRoot = mkdtempSync(path.join(tmpdir(), 'daemon-exit-log-')); });
  afterEach(() => { rmSync(dataRoot, { force: true, recursive: true }); });

  /** The checkpoint a real session of another process leaves behind. */
  function previousSession(end?: (health: ReturnType<typeof createDaemonHealth>) => void): void {
    let now = startedAt;
    const health = createDaemonHealth({ dataRoot, instrumentProcess: false, now: () => now, pid: 4321 });
    now += 90_000;
    health.sampleNow();
    end?.(health);
  }

  it('reports a daemon that stopped without a word, and when it was last active', () => {
    previousSession();
    expect(previousDaemonExitNotice(dataRoot)).toBe(
      'previous daemon process 4321 ended without a clean shutdown; '
      + 'last activity at 2026-01-02T03:01:30.000Z, started at 2026-01-02T03:00:00.000Z, '
      + 'no exit code recorded (native crash, or ended from outside)',
    );
  });

  it('reports the exit code when the process recorded one', () => {
    previousSession();
    const checkpointPath = daemonHealthPaths(dataRoot).current;
    writeFileSync(checkpointPath, JSON.stringify({
      schemaVersion: 1, pid: 4321, startedAt, updatedAt: startedAt + 90_000, state: 'running', exitCode: 1,
    }));
    expect(previousDaemonExitNotice(dataRoot)).toContain(', exit code 1');
  });

  it('stays quiet after a clean shutdown, on a first start and on an unreadable checkpoint', () => {
    expect(previousDaemonExitNotice(dataRoot)).toBeNull();
    previousSession((health) => health.markCleanShutdown());
    expect(previousDaemonExitNotice(dataRoot)).toBeNull();
    writeFileSync(daemonHealthPaths(dataRoot).current, '{"schemaVersion":1,"state":"run');
    expect(previousDaemonExitNotice(dataRoot)).toBeNull();
    writeFileSync(daemonHealthPaths(dataRoot).current, '{"schemaVersion":1,"state":"running","pid":"x"}');
    expect(previousDaemonExitNotice(dataRoot)).toBeNull();
  });

  it('does not report this process to itself when the server starts twice in it', () => {
    createDaemonHealth({ dataRoot, instrumentProcess: false });
    expect(previousDaemonExitNotice(dataRoot)).toBeNull();
  });
});
