import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import {
  LAUNCHER_SCHEMA_VERSION,
  resolveLauncherPaths,
  type LauncherRuntimeDescriptor,
} from "@openpixo/launcher-proto";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PackagedConfig } from "../src/config.js";
import {
  confirmPackagedLauncherRuntime,
  type PackagedLauncherRuntime,
  resolvePackagedLauncherRuntime,
} from "../src/launcher-runtime.js";
import { resolvePackagedNamespacePaths } from "../src/paths.js";

/**
 * Fault injection for launcher state files. Only writes and renames that
 * target `runtime.json` (or a temporary file named after it) are affected,
 * so the rest of the launcher keeps using the real filesystem.
 */
const faults = vi.hoisted(() => ({
  /** Write half the bytes, then fail: a crash or power loss mid-write. */
  crashWritingRuntime: false,
  /** Rename failures still to inject, with the error code to throw. */
  renameFailures: [] as string[],
  renameCalls: [] as Array<{ from: string; to: string }>,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const touchesRuntime = (path: unknown) => typeof path === "string" && basename(path).startsWith("runtime.json");
  const writeFileFault: typeof actual.writeFile = async (path, data, options) => {
    if (faults.crashWritingRuntime && touchesRuntime(path) && typeof data === "string") {
      await actual.writeFile(path, data.slice(0, Math.floor(data.length / 2)), "utf8");
      throw Object.assign(new Error("simulated crash mid-write"), { code: "EIO" });
    }
    return actual.writeFile(path, data, options);
  };
  const renameFault: typeof actual.rename = async (from, to) => {
    if (touchesRuntime(to)) {
      faults.renameCalls.push({ from: String(from), to: String(to) });
      const code = faults.renameFailures.shift();
      if (code != null) throw Object.assign(new Error(`simulated rename failure ${code}`), { code });
    }
    return actual.rename(from, to);
  };
  return { ...actual, default: { ...actual, rename: renameFault, writeFile: writeFileFault }, rename: renameFault, writeFile: writeFileFault };
});

afterEach(() => {
  faults.crashWritingRuntime = false;
  faults.renameFailures = [];
  faults.renameCalls = [];
});

function fakeConfig(root: string, appVersion = "1.2.3-beta.4"): PackagedConfig {
  return {
    appVersion,
    cloud: null,
    daemonCliEntry: null,
    daemonSidecarEntry: null,
    namespace: "release-beta",
    namespaceBaseRoot: join(root, "namespaces"),
    nodeCommand: null,
    usageEventsUrl: null,
    resourceRoot: join(root, "installed", "resources", "openpixo"),
    telemetryRelayUrl: null,
    updateMetadataUrl: null,
    webOutputMode: "server",
    webSidecarEntry: null,
    webStandaloneRoot: null,
  };
}

async function withRoot(prefix: string, body: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  try {
    await body(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

const PERSISTED: LauncherRuntimeDescriptor = {
  active: { generation: 1, version: "1.2.3-beta.5" },
  channel: "beta",
  lastSuccessful: { generation: 1, version: "1.2.3-beta.5" },
  namespace: "release-beta",
  schemaVersion: LAUNCHER_SCHEMA_VERSION,
  updatedAt: "2026-12-01T00:00:00.000Z",
};

/** A payload desktop confirming its own launch: the step that rewrites runtime.json on every payload start. */
async function confirmingPayloadRuntime(root: string): Promise<PackagedLauncherRuntime> {
  const config = fakeConfig(root);
  const paths = resolvePackagedNamespacePaths(config);
  const launcherPaths = resolveLauncherPaths({ channel: "beta", namespace: config.namespace, root: paths.installationRoot });
  await mkdir(dirname(launcherPaths.runtimePath), { recursive: true });
  await writeFile(launcherPaths.runtimePath, `${JSON.stringify(PERSISTED, null, 2)}\n`, "utf8");
  const pointer = { generation: 2, version: "1.2.3-beta.6" };
  return {
    config,
    desktopExecutablePath: join(root, "payload", "OpenPixo.exe"),
    descriptor: PERSISTED,
    electronNodeCommand: null,
    installedLaunchPath: null,
    launcherPaths,
    paths,
    payloadDesktopProcess: true,
    selection: { pointer, reason: "active", selected: true },
    source: "payload",
    targetVersion: pointer.version,
  };
}

describe("launcher runtime.json durability", () => {
  it.each([
    { content: "", name: "empty" },
    { content: `{\n  "active": {\n    "generation": 1,\n    "vers`, name: "truncated" },
    { content: "\0\0\0\0\0\0\0\0", name: "zero-filled" },
  ])("still starts when runtime.json is $name, and rewrites it whole", async ({ content }) => {
    await withRoot("pixo-launcher-corrupt-runtime-", async (root) => {
      const config = fakeConfig(root);
      const paths = resolvePackagedNamespacePaths(config);
      const launcherPaths = resolveLauncherPaths({ channel: "beta", namespace: config.namespace, root: paths.installationRoot });
      await mkdir(dirname(launcherPaths.runtimePath), { recursive: true });
      await writeFile(launcherPaths.runtimePath, content, "utf8");

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.source).toBe("current-package");
      expect(runtime.config.appVersion).toBe("1.2.3-beta.4");
      expect(JSON.parse(await readFile(launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 0, version: "1.2.3-beta.4" },
        channel: "beta",
        lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
        namespace: "release-beta",
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
      });
    });
  });

  it("keeps refusing a readable runtime.json that belongs to another namespace", async () => {
    await withRoot("pixo-launcher-foreign-runtime-", async (root) => {
      const config = fakeConfig(root);
      const paths = resolvePackagedNamespacePaths(config);
      const launcherPaths = resolveLauncherPaths({ channel: "beta", namespace: config.namespace, root: paths.installationRoot });
      await mkdir(dirname(launcherPaths.runtimePath), { recursive: true });
      const foreign = `${JSON.stringify({ ...PERSISTED, namespace: "someone-else" })}\n`;
      await writeFile(launcherPaths.runtimePath, foreign, "utf8");

      await expect(resolvePackagedLauncherRuntime(config, paths)).rejects.toThrow(/namespace/);
      expect(await readFile(launcherPaths.runtimePath, "utf8")).toBe(foreign);
    });
  });

  it("leaves the previous runtime.json intact when a payload confirmation crashes mid-write", async () => {
    await withRoot("pixo-launcher-crash-write-", async (root) => {
      const runtime = await confirmingPayloadRuntime(root);
      const before = await readFile(runtime.launcherPaths.runtimePath, "utf8");
      faults.crashWritingRuntime = true;

      await expect(confirmPackagedLauncherRuntime(runtime)).rejects.toThrow(/simulated crash/);

      expect(await readFile(runtime.launcherPaths.runtimePath, "utf8")).toBe(before);
      expect(await readdir(dirname(runtime.launcherPaths.runtimePath))).toEqual(["runtime.json"]);
    });
  });

  it("replaces runtime.json by renaming a sibling temporary file over it", async () => {
    await withRoot("pixo-launcher-rename-", async (root) => {
      const runtime = await confirmingPayloadRuntime(root);

      await confirmPackagedLauncherRuntime(runtime);

      expect(faults.renameCalls).toHaveLength(1);
      expect(dirname(faults.renameCalls[0]!.from)).toBe(dirname(runtime.launcherPaths.runtimePath));
      expect(faults.renameCalls[0]!.to).toBe(runtime.launcherPaths.runtimePath);
      expect(JSON.parse(await readFile(runtime.launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 2, version: "1.2.3-beta.6" },
        lastSuccessful: { generation: 2, version: "1.2.3-beta.6" },
      });
      expect(await readdir(dirname(runtime.launcherPaths.runtimePath))).toEqual(["runtime.json"]);
    });
  });

  it("retries a rename that a short-lived Windows lock refuses", async () => {
    await withRoot("pixo-launcher-rename-retry-", async (root) => {
      const runtime = await confirmingPayloadRuntime(root);
      faults.renameFailures = ["EPERM", "EBUSY"];

      await confirmPackagedLauncherRuntime(runtime);

      expect(faults.renameCalls).toHaveLength(3);
      expect(JSON.parse(await readFile(runtime.launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 2, version: "1.2.3-beta.6" },
      });
      expect(await readdir(dirname(runtime.launcherPaths.runtimePath))).toEqual(["runtime.json"]);
    });
  });

  it("keeps the old runtime.json and removes the temporary file when the rename keeps failing", async () => {
    await withRoot("pixo-launcher-rename-fails-", async (root) => {
      const runtime = await confirmingPayloadRuntime(root);
      const before = await readFile(runtime.launcherPaths.runtimePath, "utf8");
      faults.renameFailures = Array.from({ length: 20 }, () => "EPERM");

      await expect(confirmPackagedLauncherRuntime(runtime)).rejects.toThrow(/simulated rename failure/);

      expect(await readFile(runtime.launcherPaths.runtimePath, "utf8")).toBe(before);
      expect(await readdir(dirname(runtime.launcherPaths.runtimePath))).toEqual(["runtime.json"]);
    });
  });
});
