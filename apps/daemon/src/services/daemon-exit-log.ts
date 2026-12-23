// Why the daemon process ended, in its own log.
//
// Every end the process takes part in writes a line here. A log that stops
// without one therefore means a crash in native code or a process that was
// ended from outside. For those two the supervisor's line has the exit code,
// and the next start names the last sign of life from the health checkpoint.

import { readFileSync, writeSync } from 'node:fs';
import { userInfo } from 'node:os';

import { redactText } from '@openpixo/diagnostics';

import { daemonHealthPaths } from './daemon-health.js';

const PREFIX = '[daemon exit]';
const MAX_ERROR_LENGTH = 300;
const MAX_STACK_FRAMES = 20;
/** The process lives on briefly while telemetry flushes. Later errors are usually fallout. */
const MAX_LOGGED_ERRORS = 3;

/** Synchronous, because most callers run while the process is ending. */
function write(text: string): void {
  try {
    writeSync(2, `${PREFIX} ${new Date().toISOString()} pid=${process.pid} ${text}\n`);
  } catch {
    // No log to write to.
  }
}

function currentUsername(): string | undefined {
  try {
    return userInfo().username;
  } catch {
    return undefined;
  }
}

function describeError(error: unknown): string {
  const summary = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
  const frames = stack.split('\n').filter((line) => /^\s+at /.test(line)).slice(0, MAX_STACK_FRAMES);
  // An error message can quote whatever the failing code was handling.
  return redactText(
    [summary.replace(/\s+/g, ' ').slice(0, MAX_ERROR_LENGTH), ...frames].join('\n'),
    { username: currentUsername() },
  );
}

export type DaemonExitLog = {
  /** Records why an orderly stop begins. */
  stopping(reason: string): void;
};

/** Call once, at the start of a daemon process. */
export function installDaemonExitLog(): DaemonExitLog {
  let loggedErrors = 0;
  const writeError = (kind: string, error: unknown): void => {
    loggedErrors += 1;
    if (loggedErrors > MAX_LOGGED_ERRORS) return;
    try {
      write(`${kind}: ${describeError(error)}`);
    } catch {
      write(`${kind}: (could not be described)`);
    }
  };

  // The fatal telemetry handlers end the process without printing the error,
  // and their presence turns off Node's own report. The monitor only observes.
  process.on('uncaughtExceptionMonitor', (error) => writeError('uncaught exception', error));
  process.on('unhandledRejection', (reason) => {
    // This listener alone would keep the process running. Rethrown, the
    // rejection stays fatal and reaches the monitor above.
    if (process.listenerCount('unhandledRejection') === 1) throw reason;
    writeError('unhandled rejection', reason);
  });
  process.on('exit', (code) => write(`exiting code=${code} uptimeMs=${Math.round(process.uptime() * 1_000)}`));

  return { stopping: (reason) => write(`stopping reason=${reason}`) };
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(new Date(value).getTime());

/**
 * Describes the previous daemon if it left without a clean shutdown.
 *
 * Reads the health checkpoint that process kept, so call it before
 * `beginDaemonHealthSession` replaces the file, and with the data writer lock
 * held, which proves that the process is gone.
 */
export function previousDaemonExitNotice(dataRoot: string): string | null {
  let checkpoint: Record<string, unknown> | null;
  try {
    checkpoint = JSON.parse(readFileSync(daemonHealthPaths(dataRoot).current, 'utf8')) as Record<string, unknown> | null;
  } catch {
    return null; // First start, or a checkpoint cut off while it was written.
  }
  if (checkpoint == null || checkpoint.state !== 'running') return null;
  const { exitCode, pid, startedAt, updatedAt } = checkpoint;
  if (typeof pid !== 'number' || pid === process.pid || !isTime(startedAt) || !isTime(updatedAt)) return null;
  const ending = typeof exitCode === 'number'
    ? `exit code ${exitCode}`
    : 'no exit code recorded (native crash, or ended from outside)';
  return `previous daemon process ${pid} ended without a clean shutdown; `
    + `last activity at ${new Date(updatedAt).toISOString()}, started at ${new Date(startedAt).toISOString()}, ${ending}`;
}

export function logPreviousDaemonExit(dataRoot: string): void {
  const notice = previousDaemonExitNotice(dataRoot);
  if (notice != null) write(notice);
}
