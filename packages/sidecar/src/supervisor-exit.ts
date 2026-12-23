import { constants } from "node:os";

/** Only ESRCH confirms death. On a denied or transient probe, try again next tick. */
export function ownerHasExited(pid: number, probe: (pid: number, signal: 0) => boolean = process.kill): boolean {
  try {
    probe(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ESRCH";
  }
}

/**
 * Exit status the supervisor reports for its target.
 *
 * Invariant: the supervisor's own exit must not hide how its target ended.
 * - A stop the supervisor forwarded (SIGINT/SIGTERM from its owner) is an
 *   orderly shutdown and exits 0.
 * - A target killed by any other signal (e.g. an external SIGKILL) exits with
 *   the POSIX shell convention 128 + signal number, so observers that only see
 *   the supervisor can still tell the target was killed.
 * - Otherwise the target's own exit code passes through (unknown → 1).
 */
export function supervisorExitCode(
  code: number | null,
  signal: NodeJS.Signals | null,
  forwardedSignal: NodeJS.Signals | null,
): number {
  if (forwardedSignal != null) return 0;
  if (signal != null) {
    const signalNumber = (constants.signals as Record<string, number | undefined>)[signal];
    return signalNumber != null ? 128 + signalNumber : 1;
  }
  return code ?? 1;
}

/**
 * Inverse of {@link supervisorExitCode} for observers of a supervisor process:
 * recovers the target's terminating signal from a 128 + N exit code.
 */
export function signalFromSupervisorExitCode(code: number | null): NodeJS.Signals | null {
  if (code == null || code <= 128) return null;
  const signalNumber = code - 128;
  for (const [name, value] of Object.entries(constants.signals)) {
    if (value === signalNumber) return name as NodeJS.Signals;
  }
  return null;
}

/** What had already asked the target to end when it did. */
export type TargetExitTrigger = "handoff" | "owner-exited" | NodeJS.Signals;

export type TargetExit = {
  app: string;
  code: number | null;
  endedAtMs: number;
  /** The process the supervisor started. A loader such as a TypeScript runner can sit between it and the app. */
  pid: number | null;
  signal: NodeJS.Signals | null;
  startedAtMs: number;
  /** Null when the supervisor asked for nothing: a stop over the private endpoint, or a crash. */
  trigger: TargetExitTrigger | null;
};

export const SUPERVISOR_LOG_PREFIX = "[sidecar supervisor]";

const WINDOWS_STATUS_NAMES: Readonly<Record<number, string>> = {
  0xC0000005: "access violation",
  0xC000001D: "illegal instruction",
  0xC00000FD: "stack overflow",
  0xC000013A: "console closed or interrupted",
  0xC0000374: "heap corruption",
  0xC0000409: "fail-fast abort",
};

function describeExitCode(code: number | null): string {
  if (code == null) return "none";
  // Node aborts (a fatal V8 or native check) with this code on Windows.
  if (code === 134) return `${code} (abort)`;
  // Windows ends a crashed process with its NTSTATUS, seen as a signed or an unsigned 32-bit value.
  const status = code >>> 0;
  if (status < 0xC0000000 || status === 0xFFFFFFFF) return String(code);
  const name = WINDOWS_STATUS_NAMES[status];
  return `${code} (0x${status.toString(16).toUpperCase()}${name == null ? "" : ` ${name}`})`;
}

/**
 * One log line for how a supervised target ended.
 *
 * A target that crashes in native code, or that another process terminates,
 * cannot write anything itself, and Windows keeps no crash record for a Node
 * process. The supervisor is its parent, so it alone learns the exit status.
 * It writes this line for every exit. If a log has none for a target that is
 * gone, the supervisor ended with it.
 */
export function describeTargetExit(exit: TargetExit): string {
  return [
    SUPERVISOR_LOG_PREFIX,
    new Date(exit.endedAtMs).toISOString(),
    exit.app,
    `pid=${exit.pid ?? "none"}`,
    "exited",
    `code=${describeExitCode(exit.code)}`,
    `signal=${exit.signal ?? "none"}`,
    `uptimeMs=${Math.max(0, Math.round(exit.endedAtMs - exit.startedAtMs))}`,
    `trigger=${exit.trigger ?? "none"}`,
  ].join(" ");
}
