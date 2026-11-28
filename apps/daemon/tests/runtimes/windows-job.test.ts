// Windows agent process trees die with their agent CLI (runtimes/windows-job.ts).
// Real processes, never a real agent: the "agent" is a node script that starts
// a detached grandchild, which libuv's own job would let escape.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { agentProcessRecordPath, spawnAgentProcess } from '../../src/runtimes/agent-process.js';
import {
  agentProcessJobFor,
  closeAgentProcessJob,
  resetWindowsJobHelperForTests,
} from '../../src/runtimes/windows-job.js';

const onWindows = process.platform === 'win32';
const daemonRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureDaemon = path.join(daemonRoot, 'tests/runtimes/agent-process-daemon.fixture.ts');

/**
 * Starts a detached grandchild after FAKE_GRANDCHILD_AFTER_MS, reports its
 * PID, and exits FAKE_EXIT_AFTER_MS after that (never, if unset).
 */
const AGENT_SOURCE = `
const fs = require('node:fs');
const { spawn } = require('node:child_process');
setInterval(() => {}, 1000);
setTimeout(() => {
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
    detached: true, stdio: 'ignore', windowsHide: true,
  });
  grandchild.unref();
  fs.writeFileSync(process.env.FAKE_MARKER, JSON.stringify({ pid: process.pid, grandchildPid: grandchild.pid }));
  const exitAfter = process.env.FAKE_EXIT_AFTER_MS;
  if (exitAfter) setTimeout(() => process.exit(0), Number(exitAfter));
}, Number(process.env.FAKE_GRANDCHILD_AFTER_MS || 0));
`;

const roots: string[] = [];
const pids: number[] = [];

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor<T>(probe: () => T | null | undefined | false, timeoutMs: number, what: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

function readMarker(file: string): { pid: number; grandchildPid: number } | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function startAgent(env: Record<string, string>): { child: ChildProcess; runDir: string; marker: string; exited: Promise<unknown> } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixo-windows-job-'));
  roots.push(root);
  const script = path.join(root, 'agent.cjs');
  fs.writeFileSync(script, AGENT_SOURCE);
  const marker = path.join(root, 'marker.json');
  const runDir = path.join(root, 'runs', 'run-job');
  const { child } = spawnAgentProcess({
    command: process.execPath,
    args: [script],
    env: { ...process.env, FAKE_MARKER: marker, ...env },
    cwd: root,
    stdin: 'ignore',
    runDir,
    runId: 'run-job',
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (typeof child.pid === 'number') pids.push(child.pid);
  return { child, runDir, marker, exited };
}

async function grandchildOf(marker: string): Promise<number> {
  const { grandchildPid } = await waitFor(() => readMarker(marker), 10_000, 'the fake agent to start its grandchild');
  pids.push(grandchildPid);
  return grandchildPid;
}

afterEach(async () => {
  const leftovers = pids.splice(0);
  for (const pid of leftovers) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
  }
  // A live process keeps its working directory from being removed on Windows.
  await waitFor(() => leftovers.every((pid) => !alive(pid)), 5_000, 'test processes to exit');
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  vi.restoreAllMocks();
});

afterAll(() => resetWindowsJobHelperForTests());

describe.skipIf(!onWindows)('a Windows agent process tree dies with its agent', () => {
  // First in the file, so the helper is cold: the agent and its grandchild
  // both exist, and the agent has exited, before the tree is assigned.
  it('kills a grandchild the agent started before its tree was contained, once the agent exits', async () => {
    const { child, runDir, marker, exited } = startAgent({ FAKE_EXIT_AFTER_MS: '100' });
    const grandchildPid = await grandchildOf(marker);
    await exited;
    // The record goes only once the job has killed the tree.
    const recordPath = agentProcessRecordPath(runDir, child.pid!);
    await waitFor(() => !fs.existsSync(recordPath), 5_000, 'the agent record to be removed');
    expect(alive(grandchildPid), 'grandchild alive when the record was removed').toBe(false);
    expect(await agentProcessJobFor(child)?.settled).toBe('closed');
  });

  it('kills a grandchild started after the tree was contained, once the agent exits', async () => {
    const { child, marker, exited } = startAgent({ FAKE_GRANDCHILD_AFTER_MS: '300', FAKE_EXIT_AFTER_MS: '500' });
    const grandchildPid = await grandchildOf(marker);
    expect(alive(grandchildPid), 'precondition: the grandchild runs while the agent does').toBe(true);
    await exited;
    expect(await agentProcessJobFor(child)?.settled).toBe('closed');
    await waitFor(() => !alive(grandchildPid), 3_000, `grandchild ${grandchildPid} to die`);
  });

  it('kills the agent and its grandchild when the daemon dies', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixo-windows-job-'));
    roots.push(root);
    const agentScript = path.join(root, 'agent.cjs');
    fs.writeFileSync(agentScript, AGENT_SOURCE);
    const marker = path.join(root, 'marker.json');
    const runDir = path.join(root, 'runs', 'run-daemon');
    fs.mkdirSync(runDir, { recursive: true });
    // The stand-in daemon spawns the agent through spawnAgentProcess.
    const daemon = spawn(process.execPath, ['--import', 'tsx', fixtureDaemon], {
      cwd: daemonRoot,
      env: {
        ...process.env,
        PIXO_AGENT_PROCESS_FIXTURE_CONFIG: JSON.stringify({ agentScript, runDir, runId: 'run-daemon', env: { FAKE_MARKER: marker } }),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    daemon.stdout?.on('data', (chunk) => { stdout += chunk; });
    daemon.stderr?.resume();
    if (typeof daemon.pid === 'number') pids.push(daemon.pid);
    const { pid: agentPid, grandchildPid } = await waitFor(() => readMarker(marker), 20_000, 'the agent under the stand-in daemon to start');
    pids.push(agentPid, grandchildPid);
    await waitFor(() => stdout.includes('"contained":'), 15_000, 'the stand-in daemon to report the job');
    expect(stdout, 'the tree was put in a job').toContain('{"contained":true}');
    const daemonGone = new Promise((resolve) => daemon.once('exit', resolve));
    daemon.kill('SIGKILL');
    await daemonGone;
    await waitFor(() => !alive(agentPid) && !alive(grandchildPid), 5_000, 'the agent tree to die with its daemon');
  }, 40_000);

  it('kills the agent and its grandchild when the run closes the job', async () => {
    const { child, marker, exited } = startAgent({});
    const grandchildPid = await grandchildOf(marker);
    expect(await closeAgentProcessJob(child)).toBe('closed');
    await exited;
    await waitFor(() => !alive(grandchildPid), 3_000, `grandchild ${grandchildPid} to die`);
  });
});

describe.skipIf(!onWindows)('without a job helper', () => {
  it('runs the agent as before, removes its record on exit and warns once', async () => {
    resetWindowsJobHelperForTests({ command: path.join(os.tmpdir(), 'pixo-no-such-dir', 'powershell.exe') });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { child, runDir, marker, exited } = startAgent({ FAKE_EXIT_AFTER_MS: '50' });
        const job = agentProcessJobFor(child);
        await grandchildOf(marker);
        await exited;
        if (job) expect(await job.settled).toBe('not_contained');
        await waitFor(() => !fs.existsSync(agentProcessRecordPath(runDir, child.pid!)), 3_000, 'the record to go');
      }
      expect(warn.mock.calls.filter(([message]) => String(message).startsWith('[windows-job]'))).toHaveLength(1);
    } finally {
      resetWindowsJobHelperForTests();
    }
  });
});

describe.skipIf(onWindows)('off Windows', () => {
  it('makes no job: POSIX agents keep their process group', async () => {
    const { child, marker, exited } = startAgent({ FAKE_EXIT_AFTER_MS: '50' });
    expect(agentProcessJobFor(child)).toBeNull();
    await grandchildOf(marker);
    await exited;
  });
});
