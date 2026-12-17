import type { SidecarStopReason } from "@openpixo/sidecar";

/**
 * Why desktop main is shutting down. Every quit entry point passes one and the
 * shutdown log names it, so an orderly exit nobody expected (a desktop that
 * closed by itself during a long run) can be traced to its trigger.
 *
 * - `before-quit`: Electron quit from outside the shutdown path (the OS, a menu
 *   role, Electron itself).
 * - `window-all-closed`: the last window closed.
 * - `main-window-closed`: Windows and Linux; the main window was closed (its
 *   close button, a close message from another process, or the page).
 * - `update-install-quit`: the page asked to quit so a downloaded installer runs.
 * - `silent-update-restart`: the scheduler restarts into a downloaded update.
 * - `sidecar-*`: the sidecar client stopped the runtime; see `SidecarStopReason`.
 */
export type DesktopQuitReason =
  | "before-quit"
  | "window-all-closed"
  | "main-window-closed"
  | "update-install-quit"
  | "silent-update-restart"
  | `sidecar-${SidecarStopReason}`;

export function desktopQuitReasonForSidecarStop(reason: SidecarStopReason | undefined): DesktopQuitReason {
  return `sidecar-${reason ?? "requested"}`;
}
