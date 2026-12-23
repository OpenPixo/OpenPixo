/**
 * The environment of the installed app's daemon and web process.
 *
 * Neither inherits the launcher's environment: provider keys must not reach
 * the web process, and an unlisted variable cannot change how the app behaves.
 * The cost is that a variable the daemon relies on must be listed here.
 */
import { access } from "node:fs/promises";
import { delimiter, join } from "node:path";

import { bakedDaemonEnv } from "@openpixo/launcher-proto";
import { mergeProxyAwareEnv, resolveSystemProxyEnv, wellKnownUserToolchainBins } from "@openpixo/platform";
import { SIDECAR_ENV } from "@openpixo/sidecar-proto";

import type { PackagedConfig } from "./config.js";
import type { PackagedNamespacePaths } from "./paths.js";

const PACKAGED_CHILD_ENV_ALLOWLIST = [
  "CODEX_HOME",
  "HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "LANG",
  "LC_ALL",
  "LOGNAME",
  "ALL_PROXY",
  "NODE_USE_ENV_PROXY",
  "NO_PROXY",
  "TMPDIR",
  "USER",
  "VP_HOME",
  "all_proxy",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "PIXO_ALLOWED_INTERNAL_HOSTS",
  "PIXO_JSON_IPC_TRACE",
] as const;

// The daemon owns the historical-outer compatibility handoff. Preserve the
// updater controls it needs to launch the replacement payload desktop with the
// same feed/test policy as the outer process, without broadening the packaged
// child environment allowlist.
const PACKAGED_DESKTOP_HANDOFF_ENV_KEYS = [
  "PIXO_UPDATE_ARCH",
  "PIXO_UPDATE_AUTO_CHECK",
  "PIXO_UPDATE_AUTO_DOWNLOAD",
  "PIXO_UPDATE_AUTO_OPEN",
  "PIXO_UPDATE_CHANNEL",
  "PIXO_UPDATE_CHECK_BACKOFF_INITIAL_MS",
  "PIXO_UPDATE_CHECK_BACKOFF_MAX_MS",
  "PIXO_UPDATE_CHECK_INITIAL_DELAY_MS",
  "PIXO_UPDATE_CHECK_INTERVAL_MS",
  "PIXO_UPDATE_CURRENT_VERSION",
  "PIXO_UPDATE_DOWNLOAD_ROOT",
  "PIXO_UPDATE_ENABLED",
  "PIXO_UPDATE_INSTALLED_VERSION",
  "PIXO_UPDATE_METADATA_URL",
  "PIXO_UPDATE_MODE",
  "PIXO_UPDATE_OPEN_DRY_RUN",
  "PIXO_UPDATE_PLATFORM",
] as const;

/**
 * Where Windows keeps programs and user files. The daemon looks for the user's
 * tools there (Unity Hub editors, Godot, Node.js, agent CLIs) and hands the
 * same folders to the agents it starts.
 *
 * `ComSpec` and `PATHEXT` are left out on purpose. Terminals open `ComSpec`
 * when it is set and PowerShell otherwise, and a broken inherited `PATHEXT`
 * hides every installed program.
 */
const PACKAGED_DAEMON_WINDOWS_FOLDER_KEYS = [
  "ALLUSERSPROFILE",
  "APPDATA",
  "CommonProgramFiles",
  "CommonProgramFiles(x86)",
  "CommonProgramW6432",
  "HOMEDRIVE",
  "HOMEPATH",
  "LOCALAPPDATA",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "PUBLIC",
  "SystemDrive",
  "SystemRoot",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "windir",
] as const;

// Windows treats `ProgramFiles` and `PROGRAMFILES` as one variable, and what
// started the app decides the spelling.
const PACKAGED_DAEMON_WINDOWS_FOLDERS = new Set<string>(
  PACKAGED_DAEMON_WINDOWS_FOLDER_KEYS.map((key) => key.toUpperCase()),
);

/** `forDaemon` adds the provider keys and Windows folders the web process never gets. */
function shouldForwardPackagedChildEnv(key: string, forDaemon = false): boolean {
  return (
    PACKAGED_CHILD_ENV_ALLOWLIST.includes(
      key as (typeof PACKAGED_CHILD_ENV_ALLOWLIST)[number],
    ) ||
    (forDaemon && (
      key.endsWith("_API_KEY")
      || key.endsWith("_TOKEN")
      || PACKAGED_DAEMON_WINDOWS_FOLDERS.has(key.toUpperCase())
    ))
  );
}

async function pathExists(path: string): Promise<boolean> {
  return await access(path).then(() => true, () => false);
}

// Hardcoded POSIX system bins the packaged daemon must always be able to
// reach even when the inherited PATH from launchd / a desktop launcher is
// stripped down to nothing. The user-toolchain portion of the search list
// (Homebrew, npm globals, nvm/fnm/mise, cargo, ...) lives in
// @openpixo/platform's wellKnownUserToolchainBins so the daemon
// resolver and this PATH builder cannot drift again. See issue #442.
const PACKAGED_POSIX_SYSTEM_BINS = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"] as const;

/**
 * `tools-pack` puts the official Node.js distribution here (see
 * `tools/pack/src/node-runtime.ts`). It is a tool for games and agent shells,
 * not the daemon's own runtime, which stays on Electron's Node.
 */
const PACKAGED_BUNDLED_NODE_PATH = ["bin", "libexec", "node"] as const;

/** The bundled Node directory, when this build ships one. */
export async function resolvePackagedBundledNodeDir(resourceRoot: string): Promise<string | null> {
  const dir = join(resourceRoot, ...PACKAGED_BUNDLED_NODE_PATH);
  return (await pathExists(join(dir, process.platform === "win32" ? "node.exe" : "node"))) ? dir : null;
}

/**
 * `fallbackDirs` go after everything else, so a Node.js the user installed
 * keeps winning and the bundled one only fills the gap when there is none.
 */
export function resolvePackagedPathEnv(basePath = process.env.PATH ?? "", fallbackDirs: readonly string[] = []): string {
  const candidates = [
    ...basePath.split(delimiter),
    ...wellKnownUserToolchainBins(),
    ...PACKAGED_POSIX_SYSTEM_BINS,
    ...fallbackDirs,
  ];
  return [...new Set(candidates.filter((entry) => entry.length > 0))].join(delimiter);
}

/** The listed variables of `env`. `forDaemon` adds what only the daemon may have. */
export function resolvePackagedChildBaseEnv(
  env: NodeJS.ProcessEnv = process.env,
  forDaemon = false,
  systemProxyEnv: NodeJS.ProcessEnv = resolveSystemProxyEnv(),
  includeSystemProxyEnv = true,
): NodeJS.ProcessEnv {
  const forwardedEnv: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value != null && value.length > 0 && shouldForwardPackagedChildEnv(key, forDaemon)) {
      forwardedEnv[key] = value;
    }
  }
  return includeSystemProxyEnv
    ? mergeProxyAwareEnv(process.platform, systemProxyEnv, forwardedEnv)
    : mergeProxyAwareEnv(process.platform, forwardedEnv);
}

export type PackagedDaemonEnvOptions = {
  config: Pick<PackagedConfig, "appVersion" | "daemonCliEntry" | "nodeCommand" | "services">;
  /** The environment that started the launcher. Only listed variables are taken from it. */
  parentEnv?: NodeJS.ProcessEnv;
  daemonPort?: string;
  processInstanceId?: string;
  launchContext?: { app_session_id: string; launch_attempt_id: string } | undefined;
  mcpBootstrapArgs?: readonly string[];
  mcpBootstrapCommand?: string | null;
  /**
   * PR #974 round-5 (lefarcen P2): only pin the daemon's import-folder
   * gate ON when the desktop runtime is actually being started in the
   * same packaged process group. Headless packaged deployments
   * (`tools-pack linux start --headless`) have no `shell.openPath`
   * surface, so leaving the gate dormant avoids the impossible-auth
   * state where the daemon waits forever for a registration that the
   * headless runtime can never deliver.
   */
  requireDesktopAuth: boolean;
};

/**
 * Everything the installed daemon is started with. Spawning adds only what the
 * process itself needs (its launch peer, and Electron running as Node.js).
 * `tests/child-env.test.ts` lists the result for Windows.
 */
export async function buildPackagedDaemonEnv(
  paths: PackagedNamespacePaths,
  options: PackagedDaemonEnvOptions,
): Promise<NodeJS.ProcessEnv> {
  const { config, parentEnv = process.env } = options;
  const bundledNodeDir = await resolvePackagedBundledNodeDir(paths.resourceRoot);
  return {
    // The daemon reads the system proxy itself when it needs one (`runtimes/env.ts`).
    ...resolvePackagedChildBaseEnv(parentEnv, true, {}, false),
    // Every address the installer baked in. A setting reaches the daemon by
    // being listed in the shared table (packages/launcher-proto/src/baked-config.ts).
    ...bakedDaemonEnv({ ...config.services, appVersion: config.appVersion }),
    // After the baked settings: an update feed named by the launching environment wins.
    ...pickPackagedDesktopHandoffEnv(parentEnv),
    [SIDECAR_ENV.DAEMON_PORT]: options.daemonPort ?? "0",
    ...(options.processInstanceId == null ? {} : { PIXO_DAEMON_PROCESS_INSTANCE_ID: options.processInstanceId }),
    ...(options.launchContext == null ? {} : {
      PIXO_APP_SESSION_ID: options.launchContext.app_session_id,
      PIXO_LAUNCH_ATTEMPT_ID: options.launchContext.launch_attempt_id,
    }),
    // Packaged daemon managed paths are deliberately delivered through
    // the sidecar launch environment. The daemon may keep its own default
    // fallback, but packaged runtime must not rely on path inference from
    // Electron userData, bundle names, or ports.
    PIXO_DATA_DIR: paths.dataRoot,
    PIXO_RESOURCE_ROOT: paths.resourceRoot,
    // Channel-root path. Lives one level above the namespaces directory so
    // the daemon can persist installationId (and any future fields that
    // must outlive a namespace-scoped data-dir reset) outside the
    // `<namespace>/data/` subtree. See `apps/daemon/src/installation.ts`.
    PIXO_INSTALLATION_DIR: paths.installationRoot,
    ...(config.daemonCliEntry == null ? {} : { [SIDECAR_ENV.DAEMON_CLI_PATH]: config.daemonCliEntry }),
    ...(config.nodeCommand ? { PIXO_NODE_BIN: config.nodeCommand } : {}),
    ...(options.mcpBootstrapCommand ? { PIXO_MCP_BOOTSTRAP_COMMAND: options.mcpBootstrapCommand } : {}),
    ...(options.mcpBootstrapArgs == null ? {} : { PIXO_MCP_BOOTSTRAP_ARGS: JSON.stringify(options.mcpBootstrapArgs) }),
    // PR #974 round-4 P1 + round-5 P2: pinned ON when a desktop is
    // being started, OFF for headless. The daemon-side flag refuses
    // tokenless imports even before the desktop main process has
    // finished registering, closing the daemon-restart-mid-session
    // bypass that a runtime-only handshake left open. Headless skips
    // it because there is no privileged shell.openPath surface and
    // no client to register a secret.
    ...(options.requireDesktopAuth ? { PIXO_REQUIRE_DESKTOP_AUTH: "1" } : {}),
    NODE_ENV: "production",
    // Only the daemon runs games and agents, so only it gets the bundled Node.js.
    PATH: resolvePackagedPathEnv(parentEnv.PATH ?? "", bundledNodeDir == null ? [] : [bundledNodeDir]),
  };
}

function pickPackagedDesktopHandoffEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const selected: NodeJS.ProcessEnv = {};
  for (const key of PACKAGED_DESKTOP_HANDOFF_ENV_KEYS) {
    const value = env[key];
    if (value != null && value.length > 0) selected[key] = value;
  }
  return selected;
}
