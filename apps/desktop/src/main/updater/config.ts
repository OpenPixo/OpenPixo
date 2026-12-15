import { isAbsolute, join, resolve } from "node:path";
import { isUpstreamHost } from "@openpixo/contracts";

import {
  DESKTOP_UPDATE_CHANNELS,
  DESKTOP_UPDATE_MODES,
  SIDECAR_SOURCES,
  type DesktopUpdateChannel,
  type DesktopUpdateMode,
  type SidecarSource,
} from "@openpixo/sidecar-proto";
import { isPublicReleaseChannel, isPublicReleaseVersion, isReleaseChannel, publicUpdateFeedUrl, releaseChannelFromVersion } from "@openpixo/release";

/**
 * @module updater-config
 *
 * Env-driven configuration resolution for the desktop updater plus the
 * capability derivation shared with snapshot construction. Pure input→value
 * logic only: no filesystem access, no updater state.
 */

export const DESKTOP_UPDATE_ENV = Object.freeze({
  ARCH: "PIXO_UPDATE_ARCH",
  AUTO_CHECK: "PIXO_UPDATE_AUTO_CHECK",
  AUTO_DOWNLOAD: "PIXO_UPDATE_AUTO_DOWNLOAD",
  AUTO_OPEN: "PIXO_UPDATE_AUTO_OPEN",
  CHECK_BACKOFF_INITIAL_MS: "PIXO_UPDATE_CHECK_BACKOFF_INITIAL_MS",
  CHECK_BACKOFF_MAX_MS: "PIXO_UPDATE_CHECK_BACKOFF_MAX_MS",
  CHECK_INITIAL_DELAY_MS: "PIXO_UPDATE_CHECK_INITIAL_DELAY_MS",
  CHECK_INTERVAL_MS: "PIXO_UPDATE_CHECK_INTERVAL_MS",
  CHANNEL: "PIXO_UPDATE_CHANNEL",
  CURRENT_VERSION: "PIXO_UPDATE_CURRENT_VERSION",
  DOWNLOAD_ROOT: "PIXO_UPDATE_DOWNLOAD_ROOT",
  ENABLED: "PIXO_UPDATE_ENABLED",
  INSTALLED_VERSION: "PIXO_UPDATE_INSTALLED_VERSION",
  METADATA_URL: "PIXO_UPDATE_METADATA_URL",
  MODE: "PIXO_UPDATE_MODE",
  OPEN_DRY_RUN: "PIXO_UPDATE_OPEN_DRY_RUN",
  PLATFORM: "PIXO_UPDATE_PLATFORM",
} as const);

const BETA_POLL_INTERVAL_MS = 15 * 60 * 1000;
const STABLE_POLL_INTERVAL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_POLL_INITIAL_DELAY_MS = 5000;
const DEFAULT_POLL_BACKOFF_INITIAL_MS = 60 * 1000;
const DEFAULT_POLL_BACKOFF_MAX_MS = 30 * 60 * 1000;

export type DesktopUpdaterConfigInput = {
  /** Explicit injection for isolated updater tests. No process variable enables it. */
  fixture?: true;
  appVersion?: string | null;
  arch?: string;
  currentVersion?: string | null;
  downloadRoot?: string | null;
  env?: NodeJS.ProcessEnv;
  launcherLaunchPath?: string | null;
  launcherRoot?: string | null;
  launcherPayloadExtractorPath?: string | null;
  installerObservationRoot?: string | null;
  launcherRuntimePath?: string | null;
  mode?: DesktopUpdateMode;
  namespace?: string | null;
  platform?: string;
  runtimeBase?: string | null;
  source: SidecarSource;
};

export type DesktopUpdaterConfig = {
  verifyPublicUpdates: boolean;
  arch: string;
  autoCheck: boolean;
  autoDownload: boolean;
  autoOpen: boolean;
  checkBackoffInitialMs: number;
  checkBackoffMaxMs: number;
  checkInitialDelayMs: number;
  checkIntervalMs: number;
  channel: DesktopUpdateChannel;
  currentVersion: string;
  downloadRoot: string;
  enabled: boolean;
  installedVersionOverride?: string;
  installerObservationRoot?: string;
  launcherLaunchPath?: string;
  launcherRoot?: string;
  launcherPayloadExtractorPath?: string;
  launcherRuntimePath?: string;
  metadataUrl: string;
  mode: DesktopUpdateMode;
  namespace?: string;
  openDryRun: boolean;
  platform: string;
  runtimeBase: string;
  source: SidecarSource;
};

function isTruthyEnv(value: string | undefined): boolean | null {
  if (value == null || value.length === 0) return null;
  if (value === "1" || value === "true" || value === "yes") return true;
  if (value === "0" || value === "false" || value === "no") return false;
  throw new Error(`boolean env value must be one of 1/0/true/false/yes/no, got ${value}`);
}

function normalizeMode(value: string | undefined, fallback: DesktopUpdateMode): DesktopUpdateMode {
  if (value == null || value.length === 0) return fallback;
  if (value === DESKTOP_UPDATE_MODES.PACKAGE_LAUNCHER || value === DESKTOP_UPDATE_MODES.JS_INCREMENTAL) return value;
  throw new Error(`unsupported desktop update mode: ${value}`);
}

function normalizeChannel(value: string | undefined, fallback: DesktopUpdateChannel): DesktopUpdateChannel {
  if (value == null || value.length === 0) return fallback;
  if (isDesktopUpdateChannel(value)) return value;
  throw new Error(`unsupported desktop update channel: ${value}`);
}

export function isDesktopUpdateChannel(value: unknown): value is DesktopUpdateChannel {
  return isReleaseChannel(value);
}

function isForkUpdateFeed(value: string): boolean {
  try {
    const url = new URL(value);
    const upstream = isUpstreamHost(url.hostname);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return !upstream && !url.username && !url.password
      && (url.protocol === "https:" || (url.protocol === "http:" && loopback));
  } catch {
    return false;
  }
}

export function normalizeDownloadRoot(value: string): string {
  if (value.includes("\0")) throw new Error("update download root must not contain null bytes");
  if (!isAbsolute(value)) throw new Error(`update download root must be absolute: ${value}`);
  return resolve(value);
}

function normalizeOptionalRoot(value: string | null | undefined, label: string): string | undefined {
  if (value == null || value.length === 0) return undefined;
  if (value.includes("\0")) throw new Error(`${label} must not contain null bytes`);
  if (!isAbsolute(value)) throw new Error(`${label} must be absolute: ${value}`);
  return resolve(value);
}

function normalizeOptionalNonEmpty(value: string | null | undefined): string | undefined {
  if (value == null) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function durationEnv(value: string | undefined, fallback: number, name: string): number {
  if (value == null || value.length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${name} must be a non-negative number of milliseconds`);
  return parsed;
}

function positiveDurationEnv(value: string | undefined, fallback: number, name: string): number {
  const parsed = durationEnv(value, fallback, name);
  if (parsed === 0) throw new Error(`${name} must be greater than 0 milliseconds`);
  return parsed;
}

function defaultPollIntervalMs(channel: DesktopUpdateChannel): number {
  return channel === DESKTOP_UPDATE_CHANNELS.STABLE ? STABLE_POLL_INTERVAL_MS : BETA_POLL_INTERVAL_MS;
}

export function defaultChannelForVersion(version: string): DesktopUpdateChannel {
  const channel = releaseChannelFromVersion(version);
  return channel ?? DESKTOP_UPDATE_CHANNELS.STABLE;
}

export function resolveDesktopUpdaterConfig(input: DesktopUpdaterConfigInput): DesktopUpdaterConfig {
  const launchEnv = input.env ?? process.env;
  const verifyPublicUpdates = input.source === SIDECAR_SOURCES.PACKAGED && !input.fixture;
  // A public build accepts only the baked channel feed. Never take identity,
  // install path, platform, or apply behavior from the launching process.
  const env: NodeJS.ProcessEnv = verifyPublicUpdates ? {
    [DESKTOP_UPDATE_ENV.METADATA_URL]: launchEnv[DESKTOP_UPDATE_ENV.METADATA_URL],
    [DESKTOP_UPDATE_ENV.ENABLED]: launchEnv[DESKTOP_UPDATE_ENV.ENABLED],
  } : launchEnv;
  const mode = normalizeMode(env[DESKTOP_UPDATE_ENV.MODE], input.mode ?? DESKTOP_UPDATE_MODES.PACKAGE_LAUNCHER);
  const runtimeBase = resolve(input.runtimeBase == null ? process.cwd() : input.runtimeBase);
  const downloadRoot = normalizeDownloadRoot(
    env[DESKTOP_UPDATE_ENV.DOWNLOAD_ROOT] ??
      input.downloadRoot ??
      join(resolve(runtimeBase), "updates"),
  );
  const currentVersion =
    env[DESKTOP_UPDATE_ENV.CURRENT_VERSION] ??
    input.currentVersion ??
    input.appVersion ??
    "0.0.0";
  const channel = normalizeChannel(env[DESKTOP_UPDATE_ENV.CHANNEL], defaultChannelForVersion(currentVersion));
  const supplied = env[DESKTOP_UPDATE_ENV.METADATA_URL]?.trim() ?? "";
  const metadataUrl = !verifyPublicUpdates || (isPublicReleaseChannel(channel)
    && isPublicReleaseVersion(currentVersion, channel) && supplied === publicUpdateFeedUrl(channel)) ? supplied : "";
  const enabled = (isTruthyEnv(env[DESKTOP_UPDATE_ENV.ENABLED]) ?? input.source === SIDECAR_SOURCES.PACKAGED)
    && isForkUpdateFeed(metadataUrl);
  const installedVersionOverride = normalizeOptionalNonEmpty(env[DESKTOP_UPDATE_ENV.INSTALLED_VERSION]);
  const installerObservationRoot = normalizeOptionalRoot(input.installerObservationRoot, "installer observation root");
  const launcherLaunchPath = normalizeOptionalNonEmpty(input.launcherLaunchPath);
  const launcherRoot = normalizeOptionalRoot(input.launcherRoot, "launcher root");
  const launcherPayloadExtractorPath = normalizeOptionalRoot(input.launcherPayloadExtractorPath, "launcher payload extractor path");
  const launcherRuntimePath = normalizeOptionalRoot(input.launcherRuntimePath, "launcher runtime path");
  const namespace = normalizeOptionalNonEmpty(input.namespace);

  return {
    verifyPublicUpdates,
    arch: env[DESKTOP_UPDATE_ENV.ARCH] ?? input.arch ?? process.arch,
    autoCheck: enabled && (isTruthyEnv(env[DESKTOP_UPDATE_ENV.AUTO_CHECK]) ?? true),
    autoDownload: isTruthyEnv(env[DESKTOP_UPDATE_ENV.AUTO_DOWNLOAD]) ?? true,
    autoOpen: isTruthyEnv(env[DESKTOP_UPDATE_ENV.AUTO_OPEN]) ?? false,
    checkBackoffInitialMs: positiveDurationEnv(
      env[DESKTOP_UPDATE_ENV.CHECK_BACKOFF_INITIAL_MS],
      DEFAULT_POLL_BACKOFF_INITIAL_MS,
      DESKTOP_UPDATE_ENV.CHECK_BACKOFF_INITIAL_MS,
    ),
    checkBackoffMaxMs: positiveDurationEnv(
      env[DESKTOP_UPDATE_ENV.CHECK_BACKOFF_MAX_MS],
      DEFAULT_POLL_BACKOFF_MAX_MS,
      DESKTOP_UPDATE_ENV.CHECK_BACKOFF_MAX_MS,
    ),
    checkInitialDelayMs: durationEnv(
      env[DESKTOP_UPDATE_ENV.CHECK_INITIAL_DELAY_MS],
      DEFAULT_POLL_INITIAL_DELAY_MS,
      DESKTOP_UPDATE_ENV.CHECK_INITIAL_DELAY_MS,
    ),
    checkIntervalMs: positiveDurationEnv(
      env[DESKTOP_UPDATE_ENV.CHECK_INTERVAL_MS],
      defaultPollIntervalMs(channel),
      DESKTOP_UPDATE_ENV.CHECK_INTERVAL_MS,
    ),
    channel,
    currentVersion,
    downloadRoot,
    enabled,
    ...(installedVersionOverride == null ? {} : { installedVersionOverride }),
    ...(installerObservationRoot == null ? {} : { installerObservationRoot }),
    ...(launcherLaunchPath == null ? {} : { launcherLaunchPath }),
    ...(launcherRoot == null ? {} : { launcherRoot }),
    ...(launcherPayloadExtractorPath == null ? {} : { launcherPayloadExtractorPath }),
    ...(launcherRuntimePath == null ? {} : { launcherRuntimePath }),
    metadataUrl,
    mode,
    ...(namespace == null ? {} : { namespace }),
    openDryRun: isTruthyEnv(env[DESKTOP_UPDATE_ENV.OPEN_DRY_RUN]) ?? false,
    platform: env[DESKTOP_UPDATE_ENV.PLATFORM] ?? input.platform ?? process.platform,
    runtimeBase,
    source: input.source,
  };
}

export function isSupportedPackageLauncherPlatform(platform: string): boolean {
  return platform === "darwin" || platform === "win32";
}

export function capabilitiesFor(status: { artifactType?: string; mode: DesktopUpdateMode; platform: string; supported: boolean }) {
  const packageLauncher =
    status.mode === DESKTOP_UPDATE_MODES.PACKAGE_LAUNCHER &&
    isSupportedPackageLauncherPlatform(status.platform) &&
    status.supported;
  const payloadUpdate = status.artifactType === "payload";
  const hasSelectedArtifact = status.artifactType != null && status.artifactType.length > 0;
  const manualInstaller = packageLauncher && (!hasSelectedArtifact || !payloadUpdate);
  return {
    canApplyInPlace: packageLauncher && payloadUpdate,
    canDownload: packageLauncher,
    canOpenInstaller: manualInstaller,
    requiresManualInstall: manualInstaller,
  };
}
