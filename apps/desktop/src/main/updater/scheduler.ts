import {
  DESKTOP_UPDATE_STATES,
  type DesktopUpdateStatusSnapshot,
} from "@openpixo/sidecar-proto";

import type { DesktopUpdater, DesktopUpdaterLogger } from "../updater.js";

/**
 * @module updater-scheduler
 *
 * Recurring auto-check scheduling for the desktop updater: initial delay,
 * per-channel polling interval, failure backoff, and the one-shot startup
 * silent payload update. Owns no updater state beyond timer bookkeeping.
 */

const MIN_SCHEDULED_POLL_DELAY_MS = 1000;

export type DesktopUpdaterScheduler = {
  isRunning(): boolean;
  start(): void;
  stop(reason?: string): void;
};

type StartupSilentPayloadUpdateOptions = {
  /**
   * Whether a silent restart is allowed right now (the user's preference and no
   * running task). Asked before the install starts and again right before it
   * commits to the restart.
   */
  isEnabled(): Promise<boolean>;
  requestQuit(): void;
};

export function createDesktopUpdaterScheduler(
  updater: DesktopUpdater,
  options: {
    backoffInitialMs: number;
    backoffMaxMs: number;
    initialDelayMs: number;
    intervalMs: number;
    logger?: DesktopUpdaterLogger;
    startupSilentPayloadUpdate?: StartupSilentPayloadUpdateOptions;
  },
): DesktopUpdaterScheduler {
  const logger = options.logger ?? console;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failureCount = 0;
  let tickRunning = false;
  let unsubscribe: (() => void) | null = null;
  let warnedZeroDelay = false;
  let startupTickPending = true;

  const clearTimer = () => {
    if (timer == null) return;
    clearTimeout(timer);
    timer = null;
  };

  const stop = (_reason?: string) => {
    if (!running && timer == null) return;
    running = false;
    clearTimer();
    unsubscribe?.();
    unsubscribe = null;
  };

  const normalizeScheduledDelay = (delayMs: number): number => {
    if (delayMs > 0) return delayMs;
    if (!warnedZeroDelay) {
      warnedZeroDelay = true;
      logger.warn(
        `[openpixo updater] refusing non-positive scheduled poll delay (${delayMs}ms); `
          + `using ${MIN_SCHEDULED_POLL_DELAY_MS}ms floor`,
      );
    }
    return MIN_SCHEDULED_POLL_DELAY_MS;
  };

  const nextDelay = (status: DesktopUpdateStatusSnapshot | null): number => {
    if (status != null && status.state !== DESKTOP_UPDATE_STATES.ERROR && status.error == null) {
      failureCount = 0;
      return options.intervalMs;
    }
    failureCount += 1;
    const backoff = options.backoffInitialMs * 2 ** Math.max(0, failureCount - 1);
    return Math.min(options.backoffMaxMs, backoff);
  };

  const schedule = (delayMs: number) => {
    if (!running || timer != null) return;
    const boundedDelayMs = normalizeScheduledDelay(delayMs);
    timer = setTimeout(() => {
      timer = null;
      void tick();
    }, boundedDelayMs);
    timer.unref?.();
  };

  const openedThisSession = () =>
    updater.snapshot().installResult != null && updater.restoredInstallerDelayMs?.() == null;

  const tick = async () => {
    if (!running || tickRunning) return;
    tickRunning = true;
    let status: DesktopUpdateStatusSnapshot | null = null;
    const startupTick = startupTickPending;
    startupTickPending = false;
    try {
      const startupReady = startupTick && options.startupSilentPayloadUpdate != null
        ? await updater.status()
        : null;
      status = await updater.checkForUpdates({ trigger: "silent" });
      if (
        startupTick
        && options.startupSilentPayloadUpdate != null
        && startupReady?.installResult == null
        && startupReady?.state === DESKTOP_UPDATE_STATES.DOWNLOADED
        && startupReady.artifact?.type === "payload"
        && startupReady.capabilities.canApplyInPlace
        && startupReady.downloadPath != null
        && startupReady.downloadPath === status.downloadPath
        && status.installResult == null
        && status.state === DESKTOP_UPDATE_STATES.DOWNLOADED
        && status.artifact?.type === "payload"
        && status.capabilities.canApplyInPlace
      ) {
        try {
          const silentUpdate = options.startupSilentPayloadUpdate;
          const enabled = await silentUpdate.isEnabled();
          if (enabled) {
            // Asked again once the archive is verified, just before the apply
            // commits to a restart: a task started meanwhile postpones it.
            status = await updater.installUpdate({ confirmApply: () => silentUpdate.isEnabled(), trigger: "silent" });
            if (status.installResult != null) {
              stop("silent-payload-installed");
              options.startupSilentPayloadUpdate.requestQuit();
              return;
            }
          }
        } catch (silentError) {
          logger.warn("[openpixo updater] startup silent payload update failed", silentError);
        }
      }
      if (status.installResult != null) {
        // A previous desktop may still be handing off to its installer.
        // Recheck when the guard expires even if this desktop stays open.
        const remaining = updater.restoredInstallerDelayMs?.();
        if (remaining == null) stop("installer-opened");
        else schedule(status.error == null ? Math.max(1, remaining) : nextDelay(status));
        return;
      }
    } catch (error) {
      logger.warn("[openpixo updater] scheduled update check failed", error);
    } finally {
      tickRunning = false;
    }
    if (running) schedule(nextDelay(status));
  };

  return {
    isRunning: () => running,
    start() {
      if (running) return;
      if (openedThisSession()) return;
      running = true;
      unsubscribe = updater.subscribe(() => {
        if (openedThisSession()) stop("installer-opened");
      });
      schedule(options.initialDelayMs);
    },
    stop,
  };
}
