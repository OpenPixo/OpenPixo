import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { NtExecutable, NtExecutableResource, Resource } from "resedit";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ToolPackCache } from "@/cache/index.js";
import { resolveToolPackConfig, type ToolPackConfig } from "@/config/index.js";
import { winResources } from "@/resources/index.js";
import { runElectronBuilder } from "@/win/builder.js";
import { resolveWinPaths } from "@/win/paths.js";
import { buildWinLauncherPayloadArchive } from "@/win/payload.js";
import type { WinBuiltAppManifest } from "@/win/types.js";

// Every archive that ships `resources/openpixo-config.json` (update feed, cloud
// URL and key, usage-events URL, namespace root) must be keyed by that file.
// Otherwise a same-version rebuild with different settings reuses the old
// archive and ships the old settings.

const APP_VERSION = "1.2.3";
const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true });
});

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

async function createVersionedExecutable(): Promise<Buffer> {
  const executable = NtExecutable.createEmpty(false, false);
  const resource = NtExecutableResource.from(executable);
  const version = Resource.VersionInfo.createEmpty();
  version.lang = 1033;
  version.setFileVersion("0.5.0.0", 1033);
  version.setProductVersion("0.5.0.0", 1033);
  version.setStringValues({ codepage: 1200, lang: 1033 }, {
    FileDescription: "Electron",
    FileVersion: "0.5.0",
    ProductName: "Electron",
    ProductVersion: "0.5.0.0",
  });
  version.outputToResourceEntries(resource.entries);
  resource.outputResource(executable);
  return Buffer.from(executable.generate());
}

/** A cached `win.electron-builder-dir` entry that passes the runtime checks. */
async function writeFakeUnpackedApp(unpackedRoot: string): Promise<void> {
  const appRoot = join(unpackedRoot, "resources", "app");
  await mkdir(appRoot, { recursive: true });
  await writeFile(join(unpackedRoot, "OpenPixo.exe"), await createVersionedExecutable());
  await writeFile(join(appRoot, "package.json"), `${JSON.stringify({ name: "openpixo-packaged-app", version: "0.5.0" })}\n`);
  await writeFile(join(appRoot, "main.cjs"), "module.exports = {};\n");
  const ptyRoot = join(appRoot, "node_modules", "node-pty", "prebuilds", "win32-x64");
  await mkdir(ptyRoot, { recursive: true });
  for (const name of ["conpty.node", "conpty_console_list.node", "pty.node", "winpty-agent.exe", "winpty.dll"]) {
    await writeFile(join(ptyRoot, name), Buffer.alloc(64, 1));
  }
  for (const name of ["sidecar", "platform"]) {
    const packageRoot = join(appRoot, "node_modules", "@openpixo", name);
    await mkdir(packageRoot, { recursive: true });
    await writeFile(join(packageRoot, "package.json"), `${JSON.stringify({ main: "index.js", name: `@openpixo/${name}` })}\n`);
    await writeFile(join(packageRoot, "index.js"), "module.exports = {};\n");
  }
  await writeFile(join(appRoot, "node_modules", "@openpixo", "sidecar", "supervisor.mjs"), "export {};\n");
}

type CapturedKeys = Record<string, string>;

const STOP = new Error("archive-keys-captured");

/**
 * Drives the real `runElectronBuilder` with a cache that always serves the
 * fake electron-builder entry, records every other node key it is asked for
 * and stops once `stopAt` has been keyed.
 */
async function captureArchiveKeys(
  config: ToolPackConfig,
  builderEntryRoot: string,
  stopAt: string,
): Promise<CapturedKeys> {
  const keys: CapturedKeys = {};
  const paths = resolveWinPaths(config);
  await mkdir(dirname(paths.winIconPath), { recursive: true });
  await copyFile(winResources.icon, paths.winIconPath);
  const record = (node: { id: string; key: string }): void => {
    keys[node.id] = node.key;
    if (node.id === stopAt) throw STOP;
  };
  const cache = {
    acquire: async ({ node }: { node: { id: string; key: string } }) => {
      record(node);
      throw new Error(`unexpected acquire for ${node.id}`);
    },
    readHit: async ({ materialize, node }: {
      materialize: Array<{ from: string; to: string }>;
      node: { id: string; key: string };
    }) => {
      if (node.id === "win.electron-builder-dir") {
        for (const target of materialize) {
          await rm(target.to, { force: true, recursive: true });
          await mkdir(dirname(target.to), { recursive: true });
          await cp(join(builderEntryRoot, target.from), target.to, { recursive: true });
        }
        return { entryPath: builderEntryRoot };
      }
      record(node);
      return null;
    },
  } as unknown as ToolPackCache;

  await expect(runElectronBuilder(config, paths, cache, "packaged-app-key",
    async () => { throw new Error("must not build an app"); },
    { key: "resource-tree-key", resourceRoot: "unused" },
  )).rejects.toBe(STOP);
  return keys;
}

function configFor(dir: string, to: "nsis" | "zip", overrides: Partial<ToolPackConfig>): ToolPackConfig {
  return {
    ...resolveToolPackConfig("win", { appVersion: APP_VERSION, dir, namespace: "cfgkey", portable: true, signed: false, to }),
    cloud: undefined,
    updateMetadataUrl: undefined,
    usageEventsUrl: undefined,
    webOutputMode: "server",
    ...overrides,
  } as ToolPackConfig;
}

async function builderEntry(): Promise<string> {
  const entryRoot = await tempRoot("openpixo-win-builder-entry-");
  await writeFakeUnpackedApp(join(entryRoot, "builder", "win-unpacked"));
  return entryRoot;
}

const TEST_SETTINGS: Partial<ToolPackConfig> = { updateMetadataUrl: "http://127.0.0.1:47123/metadata.json" };
const RELEASE_SETTINGS: Partial<ToolPackConfig> = {
  updateMetadataUrl: "https://downloads.openpixo.com/updates/stable/latest/metadata.json",
};

describe("Windows archive cache keys follow the packaged config", () => {
  it("keys the NSIS overlay payload and installer by openpixo-config.json", async () => {
    const entryRoot = await builderEntry();
    const keysFor = async (settings: Partial<ToolPackConfig>) =>
      captureArchiveKeys(configFor(await tempRoot("openpixo-win-pack-"), "nsis", settings), entryRoot, "win.nsis-payload-overlay");

    const test = await keysFor(TEST_SETTINGS);
    const release = await keysFor(RELEASE_SETTINGS);
    expect(test["win.nsis-installer"]).toBeDefined();
    expect(test["win.nsis-payload-overlay"]).toBeDefined();
    expect(release["win.nsis-installer"]).not.toBe(test["win.nsis-installer"]);
    expect(release["win.nsis-payload-overlay"]).not.toBe(test["win.nsis-payload-overlay"]);
    // The base payload excludes openpixo-config.json, so it stays shared.
    expect(release["win.nsis-payload-base"]).toBe(test["win.nsis-payload-base"]);

    const cloud = await keysFor({ ...RELEASE_SETTINGS, cloud: { agentUrl: "https://agent.example.invalid", anonKey: "sb_publishable_other", url: "https://cloud.example.invalid" } });
    expect(cloud["win.nsis-installer"]).not.toBe(release["win.nsis-installer"]);
    const usage = await keysFor({ ...RELEASE_SETTINGS, usageEventsUrl: "https://usage.example.invalid/v1" });
    expect(usage["win.nsis-installer"]).not.toBe(release["win.nsis-installer"]);

    // Same settings in a different output directory: same keys.
    expect(await keysFor(RELEASE_SETTINGS)).toEqual(release);
  });

  it("keys the portable zip by openpixo-config.json", async () => {
    const entryRoot = await builderEntry();
    const keyFor = async (settings: Partial<ToolPackConfig>) =>
      (await captureArchiveKeys(configFor(await tempRoot("openpixo-win-pack-"), "zip", settings), entryRoot, "win.portable-zip"))["win.portable-zip"];

    const test = await keyFor(TEST_SETTINGS);
    expect(test).toBeDefined();
    expect(await keyFor(RELEASE_SETTINGS)).not.toBe(test);
    expect(await keyFor(TEST_SETTINGS)).toBe(test);
  });
});

describe("Windows launcher payload cache key", () => {
  it.runIf(process.platform === "win32")("binds both payload caches to signer and timestamp policy, ignoring unrelated host state", async () => {
    const config = configFor(await tempRoot("pack-sign-"), "zip", { signed: true });
    const paths = resolveWinPaths(config);
    await mkdir(dirname(paths.packagedConfigPath), { recursive: true });
    await writeFile(paths.packagedConfigPath, "{}");
    const keysFor = async () => {
      const keys: CapturedKeys = {};
      const cache = {
        acquire: async ({ node }: { node: { id: string; key: string } }) => {
          keys[node.id] = node.key;
          if (node.id === "win.launcher-payload") throw STOP;
          return { entryPath: "fake" };
        },
      } as unknown as ToolPackCache;
      const built = { cacheEntryPath: "fixture", unpackedRoot: "fixture" } as WinBuiltAppManifest;
      await expect(buildWinLauncherPayloadArchive(config, paths, built, cache)).rejects.toBe(STOP);
      return Object.values(keys);
    };
    vi.stubEnv("PIXO_WIN_SIGN_METHOD", "certificate");
    vi.stubEnv("PIXO_WIN_SIGN_PUBLISHER", "CN=Example");
    vi.stubEnv("PIXO_WIN_SIGN_CERT_SHA1", "aa".repeat(20));
    const before = await keysFor();
    expect(before).toHaveLength(2);
    vi.stubEnv("PIXO_WIN_SIGN_AZURE_CORRELATION_ID", "unrelated");
    expect(await keysFor()).toEqual(before);
    for (const [name, value] of Object.entries({
      PIXO_WIN_SIGN_PUBLISHER: "CN=Other",
      PIXO_WIN_SIGN_CERT_SHA1: "bb".repeat(20),
      PIXO_WIN_SIGN_TIMESTAMP_URL: "https://example.test/stamp",
    })) {
      const old = process.env[name];
      vi.stubEnv(name, value);
      const keys = await keysFor();
      expect(keys[0], name).not.toBe(before[0]);
      expect(keys[1], name).not.toBe(before[1]);
      vi.stubEnv(name, old);
    }
  });

  it.runIf(process.platform === "win32")("changes when only a dependency under node_modules changes", async () => {
    const keyFor = async (unpackedRoot: string): Promise<string> => {
      const dir = await tempRoot("openpixo-win-payload-");
      const config = configFor(dir, "zip", RELEASE_SETTINGS);
      const paths = resolveWinPaths(config);
      await mkdir(dirname(paths.packagedConfigPath), { recursive: true });
      await writeFile(paths.packagedConfigPath, `${JSON.stringify({ appVersion: APP_VERSION })}\n`);
      const builtApp: WinBuiltAppManifest = {
        appBuilderOutputRoot: dirname(unpackedRoot),
        cacheEntryPath: null,
        configPath: paths.packagedConfigPath,
        executablePath: join(unpackedRoot, "OpenPixo.exe"),
        source: "namespace",
        unpackedRoot,
        version: 1,
        webStandaloneHookAuditPath: null,
      };
      let key = "";
      const cache = {
        acquire: async ({ node }: { node: { key: string } }) => {
          key = node.key;
          throw STOP;
        },
      } as unknown as ToolPackCache;
      await expect(buildWinLauncherPayloadArchive(config, paths, builtApp, cache)).rejects.toBe(STOP);
      return key;
    };

    const unpackedRoot = join(await tempRoot("openpixo-win-unpacked-"), "win-unpacked");
    await writeFakeUnpackedApp(unpackedRoot);
    const dependencyRoot = join(unpackedRoot, "resources", "app", "node_modules", "some-dependency");
    await mkdir(dependencyRoot, { recursive: true });
    await writeFile(join(dependencyRoot, "index.js"), "module.exports = 1;\n");
    const before = await keyFor(unpackedRoot);
    expect(before).not.toBe("");
    expect(await keyFor(unpackedRoot)).toBe(before);

    await writeFile(join(dependencyRoot, "index.js"), "module.exports = 2;\n");
    expect(await keyFor(unpackedRoot)).not.toBe(before);
  });
});
