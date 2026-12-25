import { readdirSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import type { LiveMediaTask } from '../media/task-store.js';

/** However busy a run looks, it is stopped after this long without a word from the agent. */
export const MAX_SILENT_WORK_MS = 2 * 60 * 60 * 1000;

const MAX_ENTRIES = 10_000;
const GENERATED_DIRS = new Set(['node_modules', 'dist', 'build', 'library', 'temp', 'obj', 'target', '__pycache__']);

/** A file in the project that changed after `since`, or null. Stops at the first one it meets. */
export function projectFileChangedSince(rootDir: string, since: number): number | null {
  const dirs = [rootDir];
  for (let seen = 0; dirs.length > 0;) {
    const dir = dirs.pop()!;
    let entries: Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return null;
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!GENERATED_DIRS.has(entry.name.toLowerCase())) dirs.push(full);
      } else if (entry.isFile()) {
        try {
          const { mtimeMs } = statSync(full);
          if (mtimeMs > since) return mtimeMs;
        } catch { /* removed meanwhile */ }
      }
    }
  }
  return null;
}

/**
 * How long a run that printed nothing for `windowMs` may go on, or 0 when nothing shows that it works.
 *
 * Some agents (Antigravity 1.6) print nothing while one of their commands stays open: they wait for
 * pictures this daemon draws for them, or go on writing code. Their silence alone does not mean they hang.
 */
export function silentRunMayWaitMs(input: {
  runId: string;
  windowMs: number;
  /** The last output of the agent, or when it was started. */
  lastOutputAt: number;
  mediaTasks: Iterable<Pick<LiveMediaTask, 'runId' | 'status' | 'endedAt'>>;
  /** The last request the agent made to the daemon with its own token. */
  lastRequestAt: number | null;
  projectDir: string | null;
  now?: number;
}): number {
  const now = input.now ?? Date.now();
  const left = input.lastOutputAt + MAX_SILENT_WORK_MS - now;
  if (left <= 0) return 0;
  const since = now - input.windowMs;
  let last = input.lastRequestAt ?? 0;
  for (const task of input.mediaTasks) {
    if (task.runId !== input.runId) continue;
    last = Math.max(last, task.status === 'queued' || task.status === 'running' ? now : task.endedAt ?? 0);
  }
  if (last <= since && input.projectDir) last = projectFileChangedSince(input.projectDir, since) ?? 0;
  if (last <= since) return 0;
  return Math.min(left, input.windowMs - (now - Math.min(now, last)));
}
