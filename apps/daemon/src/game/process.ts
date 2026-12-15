import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { forceStopWindowsProcessTree } from '@openpixo/platform';
import { recordOwnedProcessUntilGroupExits } from '../runtimes/agent-process.js';
import { closeAgentProcessJob, containAgentProcessTree } from '../runtimes/windows-job.js';

/** Attach the same kill-on-close Windows job used for agents. Local CLI
 * checks can run inside an agent sandbox without writable daemon storage.
 * Game servers and daemon-owned installs also register for startup recovery. */
export function superviseGameProcess(child: ChildProcess, spawnedAtMs: number, launchPath: string, dataDir?: string): void {
  const spawnReturnedAtMs = Date.now();
  const job = containAgentProcessTree(child, { spawnedAtMs, spawnReturnedAtMs });
  if (!dataDir) return;
  recordOwnedProcessUntilGroupExits(child, {
    job, processGroupId: process.platform === 'win32' ? null : child.pid ?? null,
    runDir: path.join(dataDir, 'game-processes', 'active'), runId: randomUUID(),
    launchPath, spawnedAtMs, spawnReturnedAtMs,
  });
}

export async function stopGameProcess(child: ChildProcess, spawnedAtMs: number): Promise<void> {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    if (await closeAgentProcessJob(child) === 'closed') return;
    await forceStopWindowsProcessTree(child.pid, { spawnedAtMs });
    return;
  }
  try { process.kill(-child.pid, 'SIGKILL'); }
  catch { child.kill('SIGKILL'); }
}
