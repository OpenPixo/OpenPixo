import type { UpdateLifecycleObservation } from "@openpixo/desktop/main";
import { randomUUID } from "node:crypto";
import { execFile, type ChildProcess } from "node:child_process";
import { access, appendFile, mkdir, open, rename, type FileHandle } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { APP_KEYS, SIDECAR_ENV, SIDECAR_MESSAGES, type AppKey, type DaemonStatusSnapshot, type RegisterWebUrlResult, type WebStatusSnapshot } from "@openpixo/sidecar-proto";
import {
  allocatePort,
  LaunchPeer,
  getSidecarStatus,
  invokeSidecar,
  signalFromSupervisorExitCode,
  spawnSidecar,
  stopSidecar,
  stopSidecars,
  type SpawnedSidecar,
  type SidecarStamp,
  type SidecarRuntimeContext,
} from "@openpixo/sidecar";
import { resolveSystemProxyEnvAsync, type ResolveSystemProxyEnvAsyncOptions } from "@openpixo/platform";
import { releaseChannelFromNamespace, releaseChannelFromVersion } from "@openpixo/release";

import {
  buildPackagedDaemonEnv,
  resolvePackagedBundledNodeDir,
  resolvePackagedChildBaseEnv,
  resolvePackagedPathEnv,
} from "./child-env.js";
import type { PackagedConfig } from "./config.js";
import type { PackagedNamespacePaths } from "./paths.js";
import {
  prewarmPackagedFiles,
  resolveDaemonPrewarmTargets,
  resolveWebPrewarmTargets,
} from "./prewarm.js";
import { markStartupStep } from "./startup-steps.js";
import { reportDaemonExit } from "./startup-telemetry.js";

const require = createRequire(import.meta.url);

export type PackagedSidecarHandle = {
  close(observe?: (event: UpdateLifecycleObservation) => Promise<void>): Promise<void>;
  /**
   * URL of the web sidecar that is live *right now*. `web` below is the
   * first-boot snapshot and goes stale as soon as the sidecar is
   * respawned on a fresh ephemeral port, so anything that dials the
   * sidecar per request must read this instead.
   */
  currentWebUrl(): string;
  daemon: DaemonStatusSnapshot;
  web: WebStatusSnapshot;
};

type ManagedSidecarChild = {
  app: AppKey;
  child: ChildProcess;
  peer: LaunchPeer;
  generation: SpawnedSidecar;
  logHandle: FileHandle;
  logPath: string;
  stamp: SidecarStamp;
  daemonExitObserver?: ReturnType<typeof observeDaemonExit>;
};


function resolveSidecarEntry(packageName: string, exportName: string): string {
  return require.resolve(`${packageName}/${exportName}`);
}

function logPathFor(paths: PackagedNamespacePaths, app: AppKey): string {
  return join(paths.logsRoot, app, "latest.log");
}

async function appendSidecarLifecycleLog(logPath: string, message: string): Promise<void> {
  await mkdir(dirname(logPath), { recursive: true });
  await appendFile(logPath, `${message}\n`, "utf8").catch(() => undefined);
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function resolvePackagedElectronNodeCommand(
  execPath = process.execPath,
  platform = process.platform,
): Promise<string> {
  if (platform !== "darwin") return execPath;

  const executableName = execPath.split("/").pop();
  if (executableName == null || executableName.length === 0) return execPath;

  const marker = "/Contents/MacOS/";
  const markerIndex = execPath.lastIndexOf(marker);
  if (markerIndex === -1) return execPath;

  const appPath = execPath.slice(0, markerIndex);
  const helperName = `${executableName} Helper`;
  const helperPath = join(
    appPath,
    "Contents",
    "Frameworks",
    `${helperName}.app`,
    "Contents",
    "MacOS",
    helperName,
  );

  return (await pathExists(helperPath)) ? helperPath : execPath;
}

/**
 * Open a sidecar's latest.log for a fresh session, preserving the prior
 * session's log as previous.log.
 *
 * INVARIANT: starting a new session must not destroy the previous session's
 * log. latest.log is opened with mode "w" (each session's log starts clean),
 * which used to erase the one log that matters after an incident-triggered
 * relaunch — support bundles then held only the ~70 lines written since the
 * restart while the incident-time daemon log was gone. Rotating the prior
 * file aside keeps exactly ONE previous session (rename overwrites the older
 * previous.log), so retention stays bounded while the diagnostics export
 * (apps/daemon/src/diagnostics-export.ts) can bundle the pre-restart window.
 *
 * Rotation is best-effort: ENOENT on first launch is the normal case, and an
 * exotic filesystem refusal must never block sidecar startup. Best-effort must
 * not degrade INTO the data loss it prevents, though, so a failed rotation
 * falls back to appending: a merged two-session log is recoverable, an erased
 * one is not. Persistent rotation failure therefore trades bounded growth for
 * retention, and the diagnostics export reads a bounded tail either way.
 *
 * Exported for tests; production callers go through the spawn path.
 */
export async function openLog(path: string): Promise<FileHandle> {
  await mkdir(dirname(path), { recursive: true });
  const priorLogIsSafeToDiscard = await rotatePriorLogAside(path);
  return await open(path, priorLogIsSafeToDiscard ? "w" : "a");
}

/**
 * Move a prior session's log aside, reporting whether the caller may safely
 * truncate the path.
 *
 * Truncating is only safe once the prior session's bytes live somewhere else:
 * moved to previous.log, or never written at all (ENOENT on first launch). Any
 * other rename failure — a Windows share-lock on previous.log, a read-only or
 * exotic filesystem — leaves the prior log at `path`, where "w" would destroy
 * exactly the incident-time log this rotation exists to preserve.
 */
async function rotatePriorLogAside(path: string): Promise<boolean> {
  try {
    await rename(path, join(dirname(path), "previous.log"));
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

const DAEMON_STATUS_TIMEOUT_MS = 35_000;
// Windows first launches routinely blow past the 35s POSIX budget: Defender
// real-time scanning of the freshly-written packaged binaries inflates the
// daemon cold start (native better-sqlite3 load + first SQLite open/migrate +
// status-pipe bind) well past 35s. PostHog on the packaged_runtime_failed
// status-timeout bucket showed ~90% of affected devices DID open the app on a
// later launch — the daemon was merely slow, not dead — so a wider win32 budget
// lets that first launch succeed instead of failing to a recovery screen and
// forcing a manual relaunch.
const WIN32_STATUS_TIMEOUT_MS = 90_000;
// Linux AppImage launches remount a fresh FUSE squashfs every time, so the
// VFS page cache for the packaged payload is cold on EVERY launch — the
// daemon demand-pages its 124 MB bundled node binary through FUSE while the
// Electron main process faults through the same mount, and the 35s POSIX
// baseline is unreachable on mid-range hardware (issue #5835). The prewarm
// pass in startPackagedSidecars cuts the usual case to a few seconds; this
// widened budget is the safety net for slow devices, mirroring the win32
// rationale above (same "slow, not dead" failure class as #5515).
const LINUX_STATUS_TIMEOUT_MS = 90_000;
// Packaged 0.18.1 macOS cold starts on Apple Silicon can exceed the 35s
// baseline: the daemon sidecar needs extra time to finish initialization
// before the desktop's status timeout fires. Widening the darwin budget
// to 90s matches the win32/linux safety net for "slow, not dead" first
// launches and prevents the timeout cascade that leaves the desktop on a
// stale web URL (issue #6637).
const DARWIN_STATUS_TIMEOUT_MS = 90_000;

// Poll cadence for waitForStatus: start tight so a fast daemon is detected
// promptly, then back off geometrically (capped) so a not-yet-bound pipe is not
// hammered with connect attempts that add CPU/AV contention to an already-slow
// cold start.
const STATUS_POLL_INITIAL_MS = 150;
const STATUS_POLL_MAX_MS = 1500;

// Status wait budget by platform. win32 gets the wider AV-scan headroom, linux gets the
// same headroom for AppImage FUSE cold starts; darwin gets the same headroom
// for packaged 0.18.1+ cold starts on Apple Silicon; every other OS keeps the
// 35s baseline.
function baseStatusTimeoutMs(platform: NodeJS.Platform = process.platform): number {
  if (platform === "win32") return WIN32_STATUS_TIMEOUT_MS;
  if (platform === "linux") return LINUX_STATUS_TIMEOUT_MS;
  if (platform === "darwin") return DARWIN_STATUS_TIMEOUT_MS;
  return DAEMON_STATUS_TIMEOUT_MS;
}

export type RestartPolicy = { allow(nowMs: number): boolean };

/**
 * Sliding-window cap on sidecar respawns.
 *
 * A sidecar that dies once should come back; a sidecar that crashes
 * during boot must not respawn forever, because each attempt spends a
 * full Next.js boot and would pin a core indefinitely.
 *
 * ponytail: a plain array of timestamps pruned by filter — the window
 * holds single digits of entries, so a ring buffer would be more code
 * for no measurable gain.
 */
export function createRestartPolicy(
  options: { maxRestarts?: number; windowMs?: number } = {},
): RestartPolicy {
  const maxRestarts = options.maxRestarts ?? 5;
  const windowMs = options.windowMs ?? 60_000;
  let attempts: number[] = [];
  return {
    allow(nowMs: number): boolean {
      attempts = attempts.filter((at) => nowMs - at < windowMs);
      if (attempts.length >= maxRestarts) return false;
      attempts.push(nowMs);
      return true;
    },
  };
}

/**
 * Owns the packaged web sidecar across initial boot, bounded crash recovery,
 * and shutdown. Dependencies are injected so lifecycle races can be exercised
 * deterministically without spawning real Electron children in unit tests.
 */
export function createWebSidecarSupervisor<
  TChild,
  TStatus extends { url: string | null },
>(options: {
  closeChild: (child: TChild) => Promise<void>;
  hasExited: (child: TChild) => boolean;
  now?: () => number;
  onExit: (child: TChild, listener: () => void) => void;
  policy?: RestartPolicy;
  registerUrl: (url: string) => Promise<void>;
  spawn: () => Promise<TChild>;
  waitUntilReady: (child: TChild) => Promise<TStatus>;
}): {
  close(): Promise<void>;
  currentUrl(): string;
  start(): Promise<TStatus>;
} {
  const policy = options.policy ?? createRestartPolicy();
  const now = options.now ?? Date.now;
  const children = new Set<TChild>();
  const closedChildren = new Set<TChild>();
  let closing = false;
  let closeTask: Promise<void> | null = null;
  let currentUrl = "";
  let pendingExitedChild: TChild | null = null;
  let restartTask: Promise<void> | null = null;

  const closeChildOnce = async (child: TChild): Promise<void> => {
    if (closedChildren.has(child)) return;
    closedChildren.add(child);
    children.delete(child);
    await options.closeChild(child);
  };

  const spawnAndPromote = async (): Promise<TStatus> => {
    const child = await options.spawn();
    children.add(child);
    let promoted = false;
    let exited = options.hasExited(child);

    // Install supervision before readiness. A replacement that exits during
    // boot is retried by restartUntilReady below; a promoted child schedules a
    // fresh restart cycle when it later exits.
    options.onExit(child, () => {
      exited = true;
      if (promoted && !closing) scheduleRestart(child);
    });

    try {
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      const status = await options.waitUntilReady(child);
      if (status.url == null) throw new Error("web did not report a URL");
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      if (exited || options.hasExited(child)) {
        throw new Error("web exited before its ready status could be promoted");
      }

      await options.registerUrl(status.url);
      if (closing) throw new Error("packaged web sidecar supervisor is closing");
      if (exited || options.hasExited(child)) {
        throw new Error("web exited while its ready status was being registered");
      }

      // These assignments are synchronous: once promoted is true, any later
      // exit event schedules another restart instead of being mistaken for a
      // boot failure owned by the current restart loop.
      promoted = true;
      currentUrl = status.url;
      return status;
    } catch (error) {
      await closeChildOnce(child).catch(() => undefined);
      throw error;
    }
  };

  const restartUntilReady = async (): Promise<void> => {
    while (!closing) {
      if (!policy.allow(now())) {
        console.error("packaged web sidecar restart budget exhausted; not respawning");
        return;
      }
      try {
        await spawnAndPromote();
        return;
      } catch (error: unknown) {
        if (closing) return;
        console.error("failed to restart packaged web sidecar", error);
      }
    }
  };

  function scheduleRestart(exitedChild: TChild): void {
    pendingExitedChild = exitedChild;
    if (restartTask != null || closing) return;

    const task = (async () => {
      while (!closing && pendingExitedChild != null) {
        const childToClose = pendingExitedChild;
        pendingExitedChild = null;
        await closeChildOnce(childToClose).catch((error: unknown) => {
          console.error("failed to close exited packaged web sidecar", error);
        });
        await restartUntilReady();
      }
    })();
    restartTask = task;
    void task
      .finally(() => {
        if (restartTask === task) restartTask = null;
        if (!closing && pendingExitedChild != null) scheduleRestart(pendingExitedChild);
      })
      .catch((error: unknown) => {
        console.error("packaged web sidecar supervisor failed", error);
      });
  }

  return {
    async close(): Promise<void> {
      if (closeTask != null) return await closeTask;
      closing = true;
      pendingExitedChild = null;
      closeTask = (async () => {
        // Close children already known to the supervisor first. Then await an
        // in-flight deferred spawn: spawnAndPromote re-checks closing as soon as
        // it resolves and closes that late child before returning. The final
        // pass covers a child added between the first snapshot and the await.
        for (const child of [...children].reverse()) {
          await closeChildOnce(child).catch(() => undefined);
        }
        await restartTask?.catch(() => undefined);
        for (const child of [...children].reverse()) {
          await closeChildOnce(child).catch(() => undefined);
        }
      })();
      return await closeTask;
    },
    currentUrl: () => currentUrl,
    start: spawnAndPromote,
  };
}

export function resolveDaemonStatusTimeoutMs(
  platform: NodeJS.Platform = process.platform,
): number {
  return baseStatusTimeoutMs(platform);
}

/**
 * Waits for the sidecar to report a ready status over IPC.
 *
 * When `watch` is provided, the polling loop also races the spawned
 * child's `exit` event so a daemon that throws at startup surfaces
 * immediately instead of waiting for a process that already exited.
 * The error message includes the daemon log path
 * so the user can read the actual failure reason.
 */
export async function waitForStatus<T>(
  probe: { label: string; read(timeoutMs: number): Promise<T> },
  isReady: (status: T) => boolean,
  timeoutMs = DAEMON_STATUS_TIMEOUT_MS,
  watch: { child: { exitCode: number | null; pid?: number; signalCode: NodeJS.Signals | null; once: (event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void) => void; off: (event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void) => void }; logPath: string } | null = null,
): Promise<T> {
  const startedAt = Date.now();
  let lastError: unknown;
  let pollDelayMs = STATUS_POLL_INITIAL_MS;
  let childExited: { code: number | null; signal: NodeJS.Signals | null } | null = null;

  // Cover the race between spawn-resolved and now: if the child has
  // already exited by the time we got here, the 'exit' event is gone,
  // so seed childExited from the synchronous status fields.
  if (watch != null && watch.child.exitCode !== null) {
    childExited = { code: watch.child.exitCode, signal: watch.child.signalCode };
  }

  const onChildExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    childExited = { code, signal };
  };
  watch?.child.once('exit', onChildExit);

  try {
    while (Date.now() - startedAt < timeoutMs) {
      if (childExited !== null) {
        throw new Error(
          `daemon exited before reporting status (code=${childExited.code}, signal=${childExited.signal ?? 'none'}); see ${watch?.logPath ?? '<no log path>'} for details`,
        );
      }
      try {
        const status = await probe.read(800);
        if (isReady(status)) return status;
      } catch (error) {
        lastError = error;
      }
      // Keep timeoutMs a hard-ish upper bound: never sleep past the deadline, so
      // the widened win32 budget can't be overshot by a full backoff interval on
      // a slow/dead sidecar. The in-flight client request timeout is the only
      // residual overshoot; the while-condition re-checks the deadline next tick.
      const remaining = timeoutMs - (Date.now() - startedAt);
      if (remaining <= 0) break;
      await sleep(Math.min(pollDelayMs, remaining));
      pollDelayMs = Math.min(pollDelayMs * 2, STATUS_POLL_MAX_MS);
    }

    throw new Error(
      `timed out waiting for ${probe.label} sidecar status${
        lastError instanceof Error ? ` (${lastError.message})` : ""
      }`,
    );
  } finally {
    watch?.child.off('exit', onChildExit);
  }
}

export async function retireExistingSidecar(
  stamp: SidecarStamp,
  logPath: string,
  deps: {
    stop?: typeof stopSidecar;
  } = {},
): Promise<void> {
  await appendSidecarLifecycleLog(
    logPath,
    `[openpixo packaged] retiring prior ${stamp.app} generation before launch`,
  );
  try {
    const stopped = await (deps.stop ?? stopSidecar)(stamp, { termGraceMs: 2_500 });
    if (stopped.remainingPids.length > 0) {
      throw new Error(`generation remains: ${stopped.remainingPids.join(", ")}`);
    }
  } catch (error) {
    await appendSidecarLifecycleLog(
      logPath,
      `[openpixo packaged] existing sidecar shutdown failed app=${stamp.app} error=${error instanceof Error ? error.message : String(error)}`,
    );
    throw error;
  }
}

/** A free loopback port for the daemon, chosen before it starts (see startPackagedSidecars). */
export async function reservePackagedDaemonPort(allocate: typeof allocatePort = allocatePort): Promise<string> {
  return String((await allocate({ label: "daemon" })).port);
}

/**
 * The web sidecar proxies to the port it was given at spawn, so a daemon on
 * any other port would leave every /api request failing. Fail the start
 * instead, while the cause is still visible.
 */
export function assertDaemonOnReservedPort(daemonUrl: string, reservedPort: string): void {
  const port = extractPort(daemonUrl);
  if (port !== reservedPort) {
    throw new Error(`daemon reported ${daemonUrl}, not its reserved port ${reservedPort}`);
  }
}

/**
 * Retires what a previous session left of several sidecars at once. Each
 * retirement takes a Windows process-table snapshot, and that snapshot is the
 * slow part (about 1.8 s on its own, about 3 s during startup, measured
 * 2026-11-10); one batch costs the same as one sidecar. A generation that will
 * not stop blocks the launch, as it does for a single sidecar.
 */
export async function retireExistingSidecars(
  sidecars: ReadonlyArray<{ stamp: SidecarStamp; logPath: string }>,
  deps: { stop?: typeof stopSidecars } = {},
): Promise<void> {
  for (const { stamp, logPath } of sidecars) {
    await appendSidecarLifecycleLog(logPath, `[openpixo packaged] retiring prior ${stamp.app} generation before launch`);
  }
  let failure: unknown = null;
  try {
    const stopped = await (deps.stop ?? stopSidecars)(
      sidecars.map(({ stamp }) => ({ stamp, options: { termGraceMs: 2_500 } })),
    );
    if (stopped.remainingPids.length > 0) failure = new Error(`generation remains: ${stopped.remainingPids.join(", ")}`);
  } catch (error) {
    failure = error;
  }
  if (failure == null) return;
  for (const { stamp, logPath } of sidecars) {
    await appendSidecarLifecycleLog(
      logPath,
      `[openpixo packaged] existing sidecar shutdown failed app=${stamp.app} error=${failure instanceof Error ? failure.message : String(failure)}`,
    );
  }
  throw failure;
}

function extractPort(url: string): string {
  const parsed = new URL(url);
  return parsed.port || (parsed.protocol === "https:" ? "443" : "80");
}

/**
 * The Node.js that runs each sidecar's supervisor. The supervisor only spawns
 * and watches the daemon or web process, so it needs no Electron. Starting the
 * packaged Electron executable costs about 2 s on Windows (measured 2026-11-10,
 * before any JavaScript runs; plain Node.js about 0.8 s on the same machine),
 * and startup pays it once per supervisor. Without a bundled Node.js the
 * supervisor stays on the Electron executable.
 */
export async function resolvePackagedSupervisorCommand(resourceRoot: string): Promise<string | null> {
  const dir = await resolvePackagedBundledNodeDir(resourceRoot);
  return dir == null ? null : join(dir, process.platform === "win32" ? "node.exe" : "node");
}

function runSystemProxyQuery(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: "utf8", killSignal: "SIGKILL", timeout: 2_000, windowsHide: true }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });
}

/**
 * The OS proxy settings, read without holding the launcher's main thread.
 *
 * On Windows these are three `reg query` processes. Run one after another
 * they held the main thread for about 100 ms; side by side about 18 ms
 * (measured 2026-11-28). The lookup runs in this thread, not in the worker
 * `resolveSystemProxyEnvAsync` uses by default: the launcher is prebundled
 * into one file, so a worker started from the module's URL would run the
 * whole launcher again.
 */
export async function lookupPackagedSystemProxyEnv(
  options: ResolveSystemProxyEnvAsyncOptions = {},
): Promise<NodeJS.ProcessEnv> {
  return await resolveSystemProxyEnvAsync({ runCommand: runSystemProxyQuery, ...options }).catch(() => ({}));
}

export function packagedChildStamp(
  app: AppKey,
  channel: string,
  runtime: SidecarRuntimeContext<SidecarStamp>,
): SidecarStamp {
  return {
    app,
    channel,
    mode: runtime.mode,
    namespace: runtime.namespace,
    source: runtime.source,
  };
}

async function spawnSidecarChild(options: {
  app: AppKey;
  channel: string;
  electronNodeCommand: string | null;
  entryPath: string;
  /** Built once the previous generation is gone. */
  env: () => Promise<NodeJS.ProcessEnv>;
  nodeCommand: string | null;
  paths: PackagedNamespacePaths;
  peer?: LaunchPeer;
  /** The caller already retired this sidecar's previous generation (see retireExistingSidecars). */
  priorRetired?: boolean;
  runtime: SidecarRuntimeContext<SidecarStamp>;
}): Promise<ManagedSidecarChild> {
  const stamp = packagedChildStamp(options.app, options.channel, options.runtime);
  const logPath = logPathFor(options.paths, options.app);
  const logHandle = await openLog(logPath);
  if (options.priorRetired !== true) await retireExistingSidecar(stamp, logPath);
  markStartupStep(`${options.app}_prior_retired`);
  const usesElectronAsNode = options.nodeCommand == null;
  const command = options.nodeCommand
    ?? options.electronNodeCommand
    ?? await resolvePackagedElectronNodeCommand();
  // A fresh web peer on every spawn prevents a stale generation from supplying a trusted URL.
  const peer = options.peer ?? LaunchPeer.create();
  const childEnv: NodeJS.ProcessEnv = {
    ...await options.env(),
    ...peer.environment(),
    ...(usesElectronAsNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };
  const generation = await spawnSidecar({
    args: [options.entryPath],
    command,
    supervisorCommand: await resolvePackagedSupervisorCommand(options.paths.resourceRoot),
    cwd: options.paths.runtimeRoot,
    env: childEnv,
    logFd: logHandle.fd,
    resources: {
      dataRoot: options.paths.dataRoot,
      ownerPid: process.pid,
      port: Number(childEnv[
        options.app === APP_KEYS.DAEMON ? SIDECAR_ENV.DAEMON_PORT : SIDECAR_ENV.WEB_PORT
      ] ?? 0),
      runtimeRoot: options.paths.runtimeRoot,
    },
    stamp,
  });
  markStartupStep(`${options.app}_spawned`);

  return { app: options.app, child: generation.process, generation, logHandle, logPath, stamp, peer };
}

export function createPackagedSidecarSpawnOptions(input: {
  env: NodeJS.ProcessEnv;
  logFd: number;
  paths: Pick<PackagedNamespacePaths, "runtimeRoot">;
}): {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdio: ["ignore", number, number];
  windowsHide: true;
} {
  return {
    cwd: input.paths.runtimeRoot,
    env: input.env,
    stdio: ["ignore", input.logFd, input.logFd],
    windowsHide: true,
  };
}

/** Attach before readiness; intentional shutdown is marked before requesting stop. */
export function observeDaemonExit(
  child: { exitCode: number | null; signalCode: NodeJS.Signals | null;
    once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown },
  report: (exit: { exit_code: number | null; signal: NodeJS.Signals | null; intentional: boolean; occurred_at: string; reason: 'killed' | 'crash' | 'clean-exit' | 'unknown' }) => Promise<void>,
) {
  let ready = false;
  let intentional = false;
  let exited = child.exitCode !== null || child.signalCode !== null;
  let delivery = Promise.resolve();
  child.once('exit', (code, signal) => {
    if (exited) return;
    exited = true;
    if (!ready) return;
    // The observed child is the sidecar supervisor; it encodes a target killed
    // by a signal it did not forward as 128 + N (see supervisorExitCode).
    const targetSignal = signal ?? signalFromSupervisorExitCode(code);
    const reason = intentional ? 'clean-exit' : targetSignal ? 'killed' : code === 0 ? 'clean-exit' : code !== null ? 'crash' : 'unknown';
    const exit = { exit_code: code, signal: targetSignal, intentional, occurred_at: new Date().toISOString(), reason } as const;
    // Invoke synchronously so the reporter can persist before yielding to network I/O.
    try { delivery = report(exit).catch(() => undefined); } catch {}
  });
  return {
    markReady(): boolean {
      if (exited || child.exitCode !== null || child.signalCode !== null) return false;
      ready = true;
      return true;
    },
    beginShutdown(): void { intentional = true; },
    flush(): Promise<void> { return delivery; },
  };
}

export async function closeManagedChild(child: ManagedSidecarChild, observe?: (event: UpdateLifecycleObservation) => Promise<void>): Promise<void> {
  child.daemonExitObserver?.beginShutdown();
  const startedAt = Date.now();
  const appendLifecycleLog = async (message: string): Promise<void> => appendSidecarLifecycleLog(child.logPath, message);
  try {
    await appendLifecycleLog(`[openpixo packaged] shutdown requested app=${child.app} pid=${child.child.pid ?? "unknown"}`);
    // A daemon may briefly hold shutdown while committing a desktop handoff.
    // The sidecar generation boundary still owns escalation; packaged only
    // supplies a bounded grace appropriate for that lifecycle operation.
    const stop = await child.generation.stop({ termGraceMs: child.app === APP_KEYS.DAEMON ? 30_000 : 5_000 });
    try {
      await observe?.({ stage: child.app === APP_KEYS.DAEMON ? "cleanup_daemon" : "cleanup_web",
        outcome: stop.remainingPids.length > 0 ? "failed" : stop.forcedPids.length > 0 ? "forced" : "completed",
        duration_ms: Date.now() - startedAt, forced_process_count: stop.forcedPids.length, remaining_process_count: stop.remainingPids.length });
    } catch {}
    if (stop.forcedPids.length > 0) {
      await appendLifecycleLog(`[openpixo packaged] graceful shutdown timed out app=${child.app} pid=${child.child.pid ?? "unknown"}; forced=${stop.forcedPids.join(",")}`);
    }
    if (stop.remainingPids.length > 0) {
      throw new Error(`failed to stop packaged ${child.app} sidecar processes: ${stop.remainingPids.join(", ")}`);
    }
    await appendLifecycleLog(`[openpixo packaged] exited app=${child.app} pid=${child.child.pid ?? "unknown"} code=${child.child.exitCode ?? "unknown"} signal=${child.child.signalCode ?? "none"}`);
  } finally {
    await child.logHandle.close().catch(() => undefined);
  }
}

export async function registerPackagedWebUrl(
  daemonStamp: SidecarStamp,
  webUrl: string,
  peer: LaunchPeer,
  invoke: typeof invokeSidecar = invokeSidecar,
): Promise<void> {
  const action = SIDECAR_MESSAGES.REGISTER_WEB_URL;
  const result = await peer.call<RegisterWebUrlResult>(action, { url: webUrl },
    frame => invoke(daemonStamp, action, frame, { timeoutMs: 1_200 }));
  if (result.accepted !== true) {
    throw new Error("daemon rejected packaged web URL registration");
  }
}

export async function startPackagedSidecars(
  runtime: SidecarRuntimeContext<SidecarStamp>,
  paths: PackagedNamespacePaths,
  options: {
    peer?: LaunchPeer;
    launchContext?: { app_session_id: string; launch_attempt_id: string } | undefined;
    /** Passed whole, so a setting cannot be lost between the launcher and the daemon. */
    config: PackagedConfig;
    electronNodeCommand: string | null;
    mcpBootstrapCommand: string | null;
    mcpBootstrapArgs: readonly string[];
    /**
     * PR #974 round-5 (lefarcen P2): caller asserts whether a desktop
     * runtime is being started in this packaged process group. The
     * Electron entry passes `true`; `headless.ts` passes `false` so the
     * daemon's import-folder gate stays dormant in headless mode where
     * there is no `shell.openPath` surface and no client to register a
     * secret. Required (no default) so a future packaged caller cannot
     * silently regress the gate by omitting it.
     */
    requireDesktopAuth: boolean;
    /**
     * Boot-progress hook, fired at each sidecar bring-up boundary: the
     * `"-spawning"` edge just before a child is spawned, and the `"-ready"`
     * edge once it reports a usable URL. The Electron entry forwards these to
     * the splash status line so a slow cold boot shows which phase is underway
     * (and visibly advances the step counter the moment each long native wait
     * clears) instead of a frozen frame; headless callers omit it.
     */
    onPhase?: (phase: "daemon-spawning" | "daemon-ready" | "web-spawning" | "web-ready") => void;
    /** Once, when both programs run and only their readiness is waited for: the moment for work that blocks. */
    onSpawned?: () => void;
  },
): Promise<PackagedSidecarHandle> {
  const { config } = options;
  const peer = options.peer ?? LaunchPeer.create();
  const channel = releaseChannelFromVersion(config.appVersion)
    ?? releaseChannelFromNamespace(runtime.namespace, "default")
    ?? "stable";
  await mkdir(paths.namespaceRoot, { recursive: true });
  await mkdir(paths.cacheRoot, { recursive: true });
  await mkdir(paths.dataRoot, { recursive: true });
  await mkdir(paths.logsRoot, { recursive: true });
  await mkdir(paths.desktopLogsRoot, { recursive: true });
  await mkdir(paths.runtimeRoot, { recursive: true });
  await mkdir(paths.updateRoot, { recursive: true });
  await mkdir(paths.electronUserDataRoot, { recursive: true });
  await mkdir(paths.electronSessionDataRoot, { recursive: true });

  const children: ManagedSidecarChild[] = [];
  let shutdownObserver: ((event: UpdateLifecycleObservation) => Promise<void>) | undefined;
  let webSupervisor: { close(): Promise<void> } | null = null;
  let daemonSpawn: Promise<ManagedSidecarChild> | null = null;

  const daemonSidecarEntry =
    config.daemonSidecarEntry ?? resolveSidecarEntry("@openpixo/daemon", "sidecar");
  const webSidecarEntry =
    config.webSidecarEntry ?? resolveSidecarEntry("@openpixo/web", "sidecar");
  const prewarmLog = (message: string): void => {
    void appendSidecarLifecycleLog(join(paths.logsRoot, "launcher", "latest.log"), message);
  };

  try {
    // Issue #5835: on Linux AppImage the payload lives on a fresh FUSE mount
    // with a cold page cache. Read the daemon's cold-start set (bundled node
    // binary + daemon dist) into the page cache BEFORE spawning, so the
    // timed status window covers real daemon work instead of demand-paging
    // ~145 MB through FUSE page fault by page fault. Best-effort and gated
    // to linux+FUSE inside prewarmPackagedFiles; plain-file installs skip.
    await prewarmPackagedFiles(
      resolveDaemonPrewarmTargets({
        nodeCommand: config.nodeCommand,
        daemonSidecarEntry,
        resourceRoot: paths.resourceRoot,
      }),
      { log: prewarmLog },
    );

    // The daemon's port is reserved before it starts so the web sidecar,
    // which proxies to it, can boot at the same time instead of after it.
    // Every sidecar start costs seconds on Windows (2026-11-10: about 2 s per
    // Electron executable launch before any JavaScript runs), so starting the
    // two side by side takes the whole web boot off the critical path. Only
    // the web's URL registration waits for the daemon (see `registerUrl`).
    const daemonPort = await reservePackagedDaemonPort();
    options.onPhase?.("daemon-spawning");
    // The first web spawn takes this lookup; it runs while the previous
    // generations are retired below instead of after them.
    let firstWebSystemProxyEnv: Promise<NodeJS.ProcessEnv> | undefined = lookupPackagedSystemProxyEnv();
    // Both previous generations go in one process-table snapshot; the first
    // web spawn below then skips its own. A later web respawn retires as usual.
    await retireExistingSidecars([APP_KEYS.DAEMON, APP_KEYS.WEB].map((app) => ({
      stamp: packagedChildStamp(app, channel, runtime),
      logPath: logPathFor(paths, app),
    })));
    let webPriorRetired = true;
    const processInstanceId = randomUUID();
    const daemonStamp = packagedChildStamp(APP_KEYS.DAEMON, channel, runtime);
    // Spawned without waiting: the web spawn below starts in the same moment.
    // Each child is pushed to `children` as soon as it exists, so the catch
    // below can close it; `daemonSpawn` is also awaited there in case the web
    // failed while the daemon was still spawning.
    const daemonSpawning = spawnSidecarChild({
      app: APP_KEYS.DAEMON,
      channel,
      entryPath: daemonSidecarEntry,
      env: () => buildPackagedDaemonEnv(paths, {
        config,
        daemonPort,
        processInstanceId,
        launchContext: options.launchContext,
        mcpBootstrapArgs: options.mcpBootstrapArgs,
        mcpBootstrapCommand: options.mcpBootstrapCommand,
        requireDesktopAuth: options.requireDesktopAuth,
      }),
      peer,
      electronNodeCommand: options.electronNodeCommand,
      nodeCommand: config.nodeCommand,
      paths,
      priorRetired: true,
      runtime,
    }).then((daemon) => {
      const daemonExitObserver = observeDaemonExit(daemon.child, (exit) => reportDaemonExit({
        dataRoot: paths.dataRoot, installationRoot: paths.installationRoot, namespace: runtime.namespace,
        usageEventsUrl: config.services.usageEventsUrl ?? null, logPath: daemon.logPath,
        observation: { process_instance_id: processInstanceId,
          app_session_id: options.launchContext?.app_session_id ?? null,
          launch_attempt_id: options.launchContext?.launch_attempt_id ?? null,
          app_version: config.appVersion, occurred_at: exit.occurred_at,
          exit_code: exit.exit_code, signal: exit.signal,
          reason: exit.reason,
          delivered: false },
      }));
      const observed = Object.assign(daemon, { daemonExitObserver });
      children.push(observed);
      return observed;
    });
    daemonSpawn = daemonSpawning;
    // The web prewarm overlaps the daemon's boot wait: its read set (web
    // sidecar dist, .next/server chunks, Next framework code) is disjoint
    // from the daemon's already-warm working set, so the FUSE server stays
    // busy on sequential reads while the daemon does CPU/SQLite work.
    const webPrewarm = prewarmPackagedFiles(
      resolveWebPrewarmTargets({
        webSidecarEntry,
        webStandaloneRoot: config.webStandaloneRoot,
      }),
      { log: prewarmLog },
    );
    const daemonReady = (async () => {
      const daemon = await daemonSpawning;
      const status = await waitForStatus<DaemonStatusSnapshot>(
        {
          label: APP_KEYS.DAEMON,
          read: async (timeoutMs) => await getSidecarStatus<DaemonStatusSnapshot>(daemon.stamp, {
            generationPid: daemon.generation.process.pid,
            peer: daemon.peer,
            timeoutMs,
          }),
        },
        (candidate) => candidate.url != null,
        resolveDaemonStatusTimeoutMs(),
        // Surface a startup failure as soon as the daemon child exits.
        { child: daemon.child, logPath: logPathFor(paths, APP_KEYS.DAEMON) },
      );
      if (status.url == null) throw new Error("daemon did not report a URL");
      assertDaemonOnReservedPort(status.url, daemonPort);
      daemon.daemonExitObserver.markReady();
      return status;
    })();

    const webSpawned = Promise.withResolvers<void>();
    void Promise.all([daemonSpawning, webSpawned.promise]).then(() => options.onSpawned?.()).catch(() => undefined);
    const supervisor = createWebSidecarSupervisor<ManagedSidecarChild, WebStatusSnapshot>({
      closeChild: (child) => closeManagedChild(child, shutdownObserver),
      hasExited: (web) => web.child.exitCode !== null || web.child.signalCode !== null,
      onExit: (web, listener) => web.child.once("exit", listener),
      // The web may be ready first; the daemon learns its URL once it is up.
      registerUrl: async (url) => {
        await daemonReady;
        await registerPackagedWebUrl(daemonStamp, url, peer);
      },
      spawn: async () => await spawnSidecarChild({
        priorRetired: (() => { const retired = webPriorRetired; webPriorRetired = false; return retired; })(),
        app: APP_KEYS.WEB,
        channel,
        entryPath: webSidecarEntry,
        env: async () => {
          const systemProxyEnv = firstWebSystemProxyEnv ?? lookupPackagedSystemProxyEnv();
          firstWebSystemProxyEnv = undefined;
          return {
            ...resolvePackagedChildBaseEnv(process.env, false, await systemProxyEnv),
            [SIDECAR_ENV.DAEMON_PORT]: daemonPort,
            [SIDECAR_ENV.WEB_PORT]: "0",
            ...(config.webStandaloneRoot == null ? {} : { PIXO_WEB_STANDALONE_ROOT: config.webStandaloneRoot }),
            PIXO_WEB_OUTPUT_MODE: config.webOutputMode,
            PORT: "0",
            NODE_ENV: "production",
            PATH: resolvePackagedPathEnv(),
          };
        },
        electronNodeCommand: options.electronNodeCommand,
        nodeCommand: config.nodeCommand,
        paths,
        runtime,
      }).then((web) => {
        webSpawned.resolve();
        return web;
      }),
      waitUntilReady: async (web) => await waitForStatus<WebStatusSnapshot>(
        {
          label: APP_KEYS.WEB,
          read: async (timeoutMs) => await getSidecarStatus<WebStatusSnapshot>(web.stamp, {
            generationPid: web.generation.process.pid,
            peer: web.peer,
            timeoutMs,
          }),
        },
        (candidate) => candidate.url != null,
        // AV scanning can also slow the web sidecar's first bind.
        baseStatusTimeoutMs(),
        { child: web.child, logPath: logPathFor(paths, APP_KEYS.WEB) },
      ),
    });
    webSupervisor = supervisor;
    const webReady = (async () => {
      // The web payload must be in the page cache before the web sidecar
      // enters its own timed status window.
      await webPrewarm;
      return await supervisor.start();
    })();
    // Awaited below, after the daemon; a web failure while the daemon is
    // still booting must not count as unhandled meanwhile.
    webReady.catch(() => undefined);

    // Phase callbacks drive the splash screen, so they keep their order
    // (daemon, then web) although both boots now overlap, and they stay on
    // the first-boot path only: a mid-session respawn must not rewind the
    // user's splash back to "web-spawning".
    const daemonStatus = await daemonReady;
    const daemon = await daemonSpawning;
    options.onPhase?.("daemon-ready");
    options.onPhase?.("web-spawning");
    const webStatus = await webReady;
    options.onPhase?.("web-ready");

    return {
      daemon: daemonStatus,
      web: webStatus,
      currentWebUrl: supervisor.currentUrl,
      async close(observe) {
        daemon.daemonExitObserver?.beginShutdown();
        shutdownObserver = observe;
        const closeErrors: unknown[] = [];
        await supervisor.close().catch((error: unknown) => {
          closeErrors.push(error);
          console.error("failed to close packaged web sidecar", error);
        });
        for (const child of [...children].reverse()) {
          await closeManagedChild(child, observe).catch((error: unknown) => {
            closeErrors.push(error);
            console.error(`failed to close packaged ${child.app} sidecar`, error);
          });
        }
        if (closeErrors.length > 0) {
          throw new AggregateError(closeErrors, "failed to close packaged sidecars");
        }
      },
    };
  } catch (error) {
    // A daemon still spawning when the web failed joins `children` first.
    await daemonSpawn?.catch(() => undefined);
    for (const child of children) child.daemonExitObserver?.beginShutdown();
    await webSupervisor?.close().catch(() => undefined);
    for (const child of [...children].reverse()) {
      await closeManagedChild(child).catch(() => undefined);
    }
    throw error;
  }
}
