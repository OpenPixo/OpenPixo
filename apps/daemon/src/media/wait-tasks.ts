import { MEDIA_OVERVIEW_MAX_TASKS, type MediaOverviewResponse } from '@openpixo/contracts';
import { mediaStillRunningMessage } from './wait-hint.js';

/** How long `media generate` waits for its file before it hands the task back. */
export const MEDIA_GENERATE_WAIT_SECONDS = 25;
/** How long one `media wait` blocks: just under the 2 minutes several agents' shells allow a command by default. */
export const MEDIA_WAIT_SECONDS = 110;
const MAX_WAIT_SECONDS = 3600;
const OVERVIEW_TIMEOUT_MS = 30_000;

/** `--wait <seconds>` of `media generate` and `media wait`. */
export function parseMediaWaitSeconds(value: string | undefined, fallback: number, min = 0): number {
  if (value === undefined) return fallback;
  const seconds = /^\d+(?:\.\d+)?$/u.test(value.trim()) ? Number(value) : Number.NaN;
  if (!Number.isFinite(seconds) || seconds < min || seconds > MAX_WAIT_SECONDS) {
    throw new Error(`--wait must be ${min} to ${MAX_WAIT_SECONDS} seconds`);
  }
  return seconds;
}

interface TaskSnapshot {
  status?: string;
  nextSince?: number;
  file?: { providerError?: unknown; warnings?: unknown; name?: unknown };
  error?: Record<string, unknown>;
}

/**
 * The small copies of what these tasks made (`routes/media-overview.ts`), or none: a command that has its
 * pictures never fails for want of a copy. Outside a run nobody says which game it is.
 */
export async function mediaOverview(input: { daemonUrl: string; projectId?: string | undefined; taskIds: readonly string[]; headers?: Record<string, string> | undefined; fetchImpl?: typeof fetch | undefined }): Promise<string[]> {
  if (!input.projectId || !input.taskIds.length) return [];
  try {
    const response = await (input.fetchImpl ?? fetch)(`${input.daemonUrl.replace(/\/$/u, '')}/api/projects/${encodeURIComponent(input.projectId)}/media/overview`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...input.headers },
      body: JSON.stringify({ taskIds: input.taskIds.slice(0, MEDIA_OVERVIEW_MAX_TASKS) }), signal: AbortSignal.timeout(OVERVIEW_TIMEOUT_MS),
    });
    const { pictures } = response.ok ? await response.json() as Partial<MediaOverviewResponse> : {};
    return Array.isArray(pictures) ? pictures.filter((file) => typeof file === 'string') : [];
  } catch { return []; }
}

export interface MediaTasksWaitInput {
  daemonUrl: string;
  taskIds: readonly string[];
  /** The game the pictures belong to; without it there is no overview. */
  projectId?: string | undefined;
  waitMs: number;
  headers?: Record<string, string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
}

/**
 * Wait for several pictures in one command and return its exit code.
 *
 * Measured on two full Codex builds (2026-12-27): about a quarter of everything the agent
 * re-read went to requests that only asked whether one picture was finished. An agent that
 * ordered six pictures now asks once. Each task prints one line when it ends, always with its
 * `taskId`, so the chat can put every outcome on the right picture. Progress lines are left
 * out: they would only be read again with every later request. The last line names small copies of all
 * that was finished, so that the agent opens those and not every file (`overview.ts`).
 *
 * 0: every file is written. 2: some are still being made. 3: the daemon cannot be reached.
 * 5: nothing is running any more and at least one failed.
 */
export async function waitForMediaTasks(input: MediaTasksWaitInput): Promise<number> {
  const send = input.fetchImpl ?? fetch;
  const base = `${input.daemonUrl.replace(/\/$/u, '')}/api/media/tasks`;
  const startedAt = Date.now();
  const deadline = startedAt + input.waitMs;
  const taskIds = [...new Set(input.taskIds)];
  const unfinished = new Set<string>(), made = new Set<string>();
  let failed = 0, unreachable = false;
  const print = (value: Record<string, unknown>) => input.stdout(`${JSON.stringify(value)}\n`);

  await Promise.all(taskIds.map(async taskId => {
    const fail = (status: string, error: Record<string, unknown>) => { failed++; print({ taskId, status, error }); };
    let since = 0;
    while (!unreachable) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      let response: Response;
      try {
        response = await send(`${base}/${encodeURIComponent(taskId)}/wait`, {
          method: 'POST', headers: { 'content-type': 'application/json', ...input.headers },
          body: JSON.stringify({ since, timeoutMs: Math.max(500, Math.min(4_000, left)) }),
        });
      } catch { unreachable = true; return; }
      if (response.status === 404) return fail('failed', { code: 'TASK_NOT_FOUND', message: 'task not found (expired or never queued)' });
      if (!response.ok) return fail('failed', { code: 'WAIT_FAILED', message: `daemon ${response.status}: ${(await response.text()).slice(0, 500)}` });
      const task = await response.json() as TaskSnapshot;
      if (typeof task.nextSince === 'number') since = task.nextSince;
      if (task.status === 'done') {
        const file = task.file ?? {};
        for (const warning of Array.isArray(file.warnings) ? file.warnings : []) {
          if (typeof warning === 'string' && warning) input.stderr(`WARN ${taskId}: ${warning}\n`);
        }
        // A stand-in file is no result, whatever the task's status says.
        if (file.providerError) failed++;
        else made.add(taskId);
        print({ taskId, status: 'done', file });
        return;
      }
      if (task.status === 'failed' || task.status === 'interrupted') return fail(task.status, task.error ?? {});
    }
    unfinished.add(taskId);
  }));

  if (unreachable) {
    input.stderr('the OpenPixo daemon could not be reached\n');
    return 3;
  }
  // In the order asked for, not the order the last polls happened to return in.
  const running = taskIds.filter(taskId => unfinished.has(taskId));
  for (const taskId of running) print({ taskId, status: 'running' });
  const overview = await mediaOverview({ ...input, taskIds: taskIds.filter(taskId => made.has(taskId)) });
  if (overview.length) print({ overview });
  if (!running.length) return failed ? 5 : 0;
  input.stderr(`${mediaStillRunningMessage({
    taskId: running.join(' '), elapsedSeconds: Math.round((Date.now() - startedAt) / 1000),
    stillRunningExitCode: 2, platform: input.platform ?? process.platform,
  })}\n`);
  return 2;
}
