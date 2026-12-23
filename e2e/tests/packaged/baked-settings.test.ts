/**
 * Follows every setting an installer bakes in, from the three `tools/pack`
 * writers through the file and the packaged launcher to the daemon that uses
 * it. Each end had its own tests while the usage-events address was dropped in
 * between, so installed apps never sent a count.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = async (path: string) => await import(new URL(`../../../${path}`, import.meta.url).href);

const { BAKED_CONFIG_KEYS } = await source("packages/launcher-proto/dist/index.mjs") as { BAKED_CONFIG_KEYS: readonly string[] };

const CLOUD = {
  url: "https://cloud.example.test",
  anonKey: "public-client-key",
  agentUrl: "https://agent.example.test/v1",
  characterUrl: "https://characters.example.test",
};

let root: string;
let resources: string;
const processWithResources = process as { resourcesPath?: string | undefined };
const originalResourcesPath = processWithResources.resourcesPath;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pixo-baked-settings-"));
  resources = join(root, "resources");
  processWithResources.resourcesPath = resources;
  const packagedRequire = createRequire(fileURLToPath(new URL("../../../apps/packaged/package.json", import.meta.url)));
  vi.doMock(packagedRequire.resolve("electron"), () => ({
    app: { getAppPath: () => resources, getPath: () => join(root, "user-data") },
  }));
  for (const name of ["PIXO_PACKAGED_NAMESPACE", "PIXO_PACKAGED_NAMESPACE_BASE_ROOT", "PIXO_DATA_DIR"]) vi.stubEnv(name, undefined);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  processWithResources.resourcesPath = originalResourcesPath;
  await rm(root, { force: true, recursive: true });
});

function packConfig(platform: "linux" | "mac" | "win") {
  return {
    appVersion: "1.2.3",
    cloud: CLOUD,
    namespace: "baked-settings",
    platform,
    portable: false,
    roots: { runtime: { namespaceBaseRoot: join(root, "namespaces") } },
    updateMetadataUrl: "https://updates.example.test/metadata.json",
    usageEventsUrl: "https://events.example.test",
    webOutputMode: platform === "linux" ? "server" : "standalone",
  };
}

const ENTRIES = {
  daemonCliEntryRelative: "app/prebundled/daemon/daemon-cli.mjs",
  daemonSidecarEntryRelative: "app/prebundled/daemon/daemon-sidecar.mjs",
  webSidecarEntryRelative: "app/prebundled/web/web-sidecar.mjs",
};

const WRITERS: Record<"linux" | "mac" | "win", () => Promise<string>> = {
  async win() {
    const { writePackagedConfigFile } = await source("tools/pack/src/win/manifest.ts");
    const file = join(root, "written.json");
    await writePackagedConfigFile(file, packConfig("win"), "1.2.3", ENTRIES);
    return await readFile(file, "utf8");
  },
  async mac() {
    const { renderMacPackagedConfig } = await source("tools/pack/src/mac/app.ts");
    return renderMacPackagedConfig({ appVersion: "1.2.3", config: packConfig("mac"), usePrebundledStandaloneWeb: true });
  },
  async linux() {
    const { renderLinuxPackagedConfig } = await source("tools/pack/src/linux.ts");
    return renderLinuxPackagedConfig(packConfig("linux"), "1.2.3");
  },
};

/** What each platform leaves to the launcher's defaults. Any other missing setting is a lost one. */
const NOT_BAKED = {
  win: ["nodeCommandRelative", "resourceRoot", "webStandaloneRoot"],
  mac: ["nodeCommandRelative", "resourceRoot", "webStandaloneRoot"],
  linux: ["daemonCliEntryRelative", "daemonSidecarEntryRelative", "resourceRoot", "webSidecarEntryRelative", "webStandaloneRoot"],
};

type Launched = { config: Record<string, unknown>; env: Record<string, string | undefined> };

/** Installs a config file with the files it names, and builds the daemon's environment from it. */
async function launch(text: string, parentEnv: Record<string, string> = {}): Promise<Launched> {
  const baked = JSON.parse(text) as Record<string, string>;
  for (const [key, value] of Object.entries(baked)) {
    if (!key.endsWith("Relative")) continue;
    await mkdir(dirname(join(resources, value)), { recursive: true });
    await writeFile(join(resources, value), "");
  }
  await mkdir(resources, { recursive: true });
  await writeFile(join(resources, "openpixo-config.json"), text);
  const { readPackagedConfig } = await source("apps/packaged/src/config.ts");
  const { resolvePackagedNamespacePaths } = await source("apps/packaged/src/paths.ts");
  const { buildPackagedDaemonEnv } = await source("apps/packaged/src/child-env.ts");
  const config = await readPackagedConfig();
  return { config, env: await buildPackagedDaemonEnv(resolvePackagedNamespacePaths(config), { config, parentEnv, requireDesktopAuth: true }) };
}

/** Where each setting ends up, and the value it must have there. A new setting needs a line here. */
const ARRIVES: Record<string, (launched: Launched, baked: Record<string, string>) => [unknown, unknown]> = {
  appVersion: ({ env }) => [env.PIXO_APP_VERSION, "1.2.3"],
  cloudUrl: ({ env }) => [env.PIXO_CLOUD_URL, CLOUD.url],
  cloudAnonKey: ({ env }) => [env.PIXO_CLOUD_ANON_KEY, CLOUD.anonKey],
  cloudAgentUrl: ({ env }) => [env.PIXO_AGENT_URL, CLOUD.agentUrl],
  cloudCharacterUrl: ({ env }) => [env.PIXO_CHARACTER_URL, CLOUD.characterUrl],
  updateMetadataUrl: ({ env }) => [env.PIXO_UPDATE_METADATA_URL, "https://updates.example.test/metadata.json"],
  usageEventsUrl: ({ env }) => [env.PIXO_USAGE_EVENTS_URL, "https://events.example.test"],
  daemonCliEntryRelative: ({ env }, baked) => [env.PIXO_DAEMON_CLI_PATH, join(resources, baked.daemonCliEntryRelative!)],
  daemonSidecarEntryRelative: ({ config }, baked) => [config.daemonSidecarEntry, join(resources, baked.daemonSidecarEntryRelative!)],
  namespace: ({ env }) => [env.PIXO_DATA_DIR, join(root, "namespaces", "baked-settings", "data")],
  namespaceBaseRoot: ({ env }) => [env.PIXO_DATA_DIR, join(root, "namespaces", "baked-settings", "data")],
  nodeCommandRelative: ({ env }, baked) => [env.PIXO_NODE_BIN, join(resources, baked.nodeCommandRelative!)],
  resourceRoot: ({ env }) => [env.PIXO_RESOURCE_ROOT, join(root, "other-resources")],
  webOutputMode: ({ config }, baked) => [config.webOutputMode, baked.webOutputMode],
  webSidecarEntryRelative: ({ config }, baked) => [config.webSidecarEntry, join(resources, baked.webSidecarEntryRelative!)],
  webStandaloneRoot: ({ config }) => [config.webStandaloneRoot, join(root, "other-web")],
};

describe("baked installer settings", () => {
  it("[P1] has a destination for every setting", () => {
    expect(Object.keys(ARRIVES).sort()).toEqual([...BAKED_CONFIG_KEYS].sort());
  });

  it.each(["win", "mac", "linux"] as const)("[P1] carries every setting the %s writer bakes to the daemon", async (platform) => {
    const text = await WRITERS[platform]();
    const baked = JSON.parse(text) as Record<string, string>;
    expect(BAKED_CONFIG_KEYS.filter((key) => !(key in baked)).sort()).toEqual(NOT_BAKED[platform]);

    const launched = await launch(text);
    for (const key of Object.keys(baked)) {
      const [actual, expected] = ARRIVES[key]!(launched, baked);
      expect(actual, key).toBe(expected);
    }
  });

  it("[P1] reads the settings no writer uses today, which older files may hold", async () => {
    const launched = await launch(JSON.stringify({ resourceRoot: join(root, "other-resources"), webStandaloneRoot: join(root, "other-web") }));
    for (const key of ["resourceRoot", "webStandaloneRoot"]) {
      const [actual, expected] = ARRIVES[key]!(launched, {});
      expect(actual, key).toBe(expected);
    }
  });

  it("[P1] gives the daemon addresses its own readers accept", async () => {
    const { env } = await launch(await WRITERS.win());
    const { readOpenPixoCloudConfig } = await source("apps/daemon/src/account/config.ts");
    const { readUsageEventsConfig } = await source("apps/daemon/src/analytics.ts");
    expect(readOpenPixoCloudConfig(env)).toEqual(CLOUD);
    expect(readUsageEventsConfig(env)).toMatchObject({ url: "https://events.example.test" });
  });

  it("[P1] lets the installed daemon find a Unity Hub editor, by its folders alone", async () => {
    const chosen = join(root, "editors");
    const editor = join(chosen, "6000.6.6f1", "Editor", "Unity.exe");
    await mkdir(join(dirname(editor), "Data"), { recursive: true });
    await writeFile(editor, "");
    await mkdir(join(root, "roaming", "UnityHub"), { recursive: true });
    await writeFile(join(root, "roaming", "UnityHub", "secondaryInstallPath.json"), JSON.stringify(chosen));
    const { env } = await launch(await WRITERS.win(), { APPDATA: join(root, "roaming"), ProgramFiles: join(root, "pf") });
    const { findInstalledUnityEditor } = await source("apps/daemon/src/game/unity-locate.ts");
    expect(findInstalledUnityEditor("6000.6.6f1", env, "win32")).toBe(editor);
  });

  it("[P1] starts from the file an installed 1.1.2 already has", async () => {
    // Key order and fields as tools/pack wrote them, with a retired telemetry relay from a private build.
    const { env } = await launch(`${JSON.stringify({
      appVersion: "1.1.2",
      namespace: "release-stable-win",
      telemetryRelayUrl: "https://relay.example.test",
      updateMetadataUrl: "https://updates.example.test/metadata.json",
      cloudUrl: CLOUD.url,
      cloudAnonKey: CLOUD.anonKey,
      cloudAgentUrl: CLOUD.agentUrl,
      usageEventsUrl: "https://events.example.test",
      webOutputMode: "standalone",
    }, null, 2)}\n`);
    expect(env).toMatchObject({
      PIXO_APP_VERSION: "1.1.2",
      PIXO_AGENT_URL: CLOUD.agentUrl,
      PIXO_CLOUD_URL: CLOUD.url,
      PIXO_DATA_DIR: join(root, "user-data", "namespaces", "release-stable-win", "data"),
      PIXO_USAGE_EVENTS_URL: "https://events.example.test",
    });
    expect(Object.values(env)).not.toContain("https://relay.example.test");
  });
});
