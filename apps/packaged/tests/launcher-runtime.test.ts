import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";

import {
  LAUNCHER_SCHEMA_VERSION,
  resolveLauncherVersionPaths,
  type LauncherDesktopHandoffDescriptor,
} from "@openpixo/launcher-proto";
import { describe, expect, it } from "vitest";

import type { PackagedConfig } from "../src/config.js";
import {
  confirmPackagedLauncherRuntime,
  sameExecutablePath,
  type PackagedLauncherRuntime,
  resolvePackagedLauncherRuntime,
} from "../src/launcher-runtime.js";
import { resolvePackagedNamespacePaths } from "../src/paths.js";

function fakeConfig(root: string, appVersion = "1.2.3-beta.4"): PackagedConfig {
  return {
    appVersion,
    daemonCliEntry: null,
    daemonSidecarEntry: null,
    namespace: "release-beta",
    namespaceBaseRoot: join(root, "namespaces"),
    nodeCommand: null,
    resourceRoot: join(root, "installed", "resources", "openpixo"),
    services: {},
    webOutputMode: "server",
    webSidecarEntry: null,
    webStandaloneRoot: null,
  };
}

async function writeActiveMacPayloadFixture(
  root: string,
  config: PackagedConfig,
  baked: Record<string, string | undefined> = {},
): Promise<void> {
  const version = "1.2.3-beta.5";
  const versionPaths = resolveLauncherVersionPaths({
    channel: "beta",
    namespace: config.namespace,
    root,
    version,
  });
  const appRoot = join(versionPaths.payloadRoot, "OpenPixo Beta.app");
  const resourcesPath = join(appRoot, "Contents", "Resources");
  await mkdir(join(appRoot, "Contents", "MacOS"), { recursive: true });
  await mkdir(resourcesPath, { recursive: true });
  await writeFile(join(appRoot, "Contents", "MacOS", "OpenPixo Beta"), "");
  await writeFile(
    join(resourcesPath, "openpixo-config.json"),
    `${JSON.stringify({
      appVersion: version,
      ...baked,
      webOutputMode: "server",
    })}\n`,
  );
  await writeFile(
    versionPaths.manifestPath,
    `${JSON.stringify({
      channel: "beta",
      entry: {
        cwd: "payload/OpenPixo Beta.app",
        executable: "payload/OpenPixo Beta.app/Contents/MacOS/OpenPixo Beta",
      },
      namespace: config.namespace,
      payloadRoot: "payload",
      platform: "darwin",
      schemaVersion: LAUNCHER_SCHEMA_VERSION,
      version,
    })}\n`,
  );
  const namespaceRoot = join(
    root,
    "launcher",
    "channels",
    "beta",
    "namespaces",
    config.namespace,
  );
  await mkdir(namespaceRoot, { recursive: true });
  await writeFile(
    join(namespaceRoot, "runtime.json"),
    `${JSON.stringify({
      active: { generation: 1, version },
      channel: "beta",
      lastSuccessful: { generation: 0, version: config.appVersion },
      namespace: config.namespace,
      schemaVersion: LAUNCHER_SCHEMA_VERSION,
    })}\n`,
  );
}

describe("resolvePackagedLauncherRuntime", () => {
  it.each(["present", "missing", "undeclared"] as const)(
    "uses only the selected payload's daemon CLI (%s), never the installed outer CLI",
    async (state) => {
      const root = await mkdtemp(join(tmpdir(), "pixo-payload-cli-"));
      try {
        const config = fakeConfig(root);
        config.daemonCliEntry = join(root, "installed", "old-daemon-cli.mjs");
        await writeActiveMacPayloadFixture(root, config);
        const versionPaths = resolveLauncherVersionPaths({
          channel: "beta", namespace: config.namespace, root, version: "1.2.3-beta.5",
        });
        const resources = join(versionPaths.payloadRoot, "OpenPixo Beta.app", "Contents", "Resources");
        const cli = join(resources, "app", "prebundled", "daemon", "daemon-cli.mjs");
        if (state === "present") {
          await mkdir(dirname(cli), { recursive: true });
          await writeFile(cli, "// selected payload CLI");
        }
        const configPath = join(resources, "openpixo-config.json");
        const raw = JSON.parse(await readFile(configPath, "utf8"));
        if (state !== "undeclared") raw.daemonCliEntryRelative = "app/prebundled/daemon/daemon-cli.mjs";
        await writeFile(configPath, JSON.stringify(raw));
        const runtime = await resolvePackagedLauncherRuntime(config, resolvePackagedNamespacePaths(config));
        expect(runtime.source).toBe("payload");
        expect(runtime.config.daemonCliEntry).toBe(state === "present" ? cli : null);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  );

  it("recognizes the same executable through a symlinked root", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-executable-identity-"));
    try {
      const physicalRoot = join(root, "physical");
      const aliasRoot = join(root, "alias");
      const executable = join(physicalRoot, "OpenPixo.app", "Contents", "MacOS", "OpenPixo");
      await mkdir(dirname(executable), { recursive: true });
      await writeFile(executable, "");
      await symlink(physicalRoot, aliasRoot, process.platform === "win32" ? "junction" : "dir");

      await expect(sameExecutablePath(
        join(aliasRoot, "OpenPixo.app", "Contents", "MacOS", "OpenPixo"),
        executable,
      )).resolves.toBe(true);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  const OUTER = "https://outer.example.test";
  const PAYLOAD = "https://payload.example.test";
  it.each([
    { name: "uses a payload address when the installed app has none", outer: {}, payload: { usageEventsUrl: PAYLOAD }, expected: { usageEventsUrl: PAYLOAD } },
    { name: "lets a payload address replace the installed one", outer: { updateMetadataUrl: OUTER }, payload: { updateMetadataUrl: PAYLOAD }, expected: { updateMetadataUrl: PAYLOAD } },
    { name: "keeps the installed address when the payload omits it", outer: { usageEventsUrl: OUTER }, payload: {}, expected: { usageEventsUrl: OUTER } },
    { name: "keeps the installed address when the payload's is blank", outer: { usageEventsUrl: OUTER }, payload: { usageEventsUrl: "   " }, expected: { usageEventsUrl: OUTER } },
    {
      name: "takes the payload's cloud as a whole",
      outer: { cloudUrl: OUTER, cloudAnonKey: "old", cloudCharacterUrl: OUTER },
      payload: { cloudUrl: PAYLOAD, cloudAnonKey: "new" },
      expected: { cloudUrl: PAYLOAD, cloudAnonKey: "new" },
    },
  ])("$name", async ({ expected, outer, payload }) => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-services-"));
    try {
      const config = { ...fakeConfig(root), services: outer };
      const paths = resolvePackagedNamespacePaths(config);
      await writeActiveMacPayloadFixture(root, config, payload);

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.source).toBe("payload");
      expect(runtime.config.services).toEqual(expected);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("initializes launcher runtime state without replacing the current installed package", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-runtime-"));
    try {
      const config = fakeConfig(root);
      const paths = resolvePackagedNamespacePaths(config);

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.source).toBe("current-package");
      expect(runtime.config).toBe(config);
      expect(runtime.electronNodeCommand).toBeNull();
      expect(runtime.installedLaunchPath).toEqual(expect.any(String));
      expect(runtime.launcherPaths.runtimePath).toBe(
        join(root, "launcher", "channels", "beta", "namespaces", "release-beta", "runtime.json"),
      );
      expect(JSON.parse(await readFile(runtime.launcherPaths.installPath, "utf8"))).toMatchObject({
        channel: "beta",
        launchPath: runtime.installedLaunchPath,
        namespace: "release-beta",
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
      });
      expect(JSON.parse(await readFile(runtime.launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 0, version: "1.2.3-beta.4" },
        channel: "beta",
        lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
        namespace: "release-beta",
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("uses the active launcher payload when runtime state and payload manifest are valid", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-payload-"));
    try {
      const config = fakeConfig(root, "1.2.3-beta.4");
      const paths = resolvePackagedNamespacePaths(config);
      const versionPaths = resolveLauncherVersionPaths({
        channel: "beta",
        namespace: config.namespace,
        root,
        version: "1.2.3-beta.5",
      });
      const resourcesPath = join(versionPaths.payloadRoot, "OpenPixo Beta.app", "Contents", "Resources");
      const payloadExecutablePath = join(
        versionPaths.payloadRoot,
        "OpenPixo Beta.app",
        "Contents",
        "MacOS",
        "OpenPixo Beta",
      );
      await mkdir(join(resourcesPath, "openpixo", "bin"), { recursive: true });
      await mkdir(join(versionPaths.payloadRoot, "OpenPixo Beta.app", "Contents", "MacOS"), { recursive: true });
      await mkdir(join(resourcesPath, "prebundled", "daemon"), { recursive: true });
      await mkdir(join(resourcesPath, "prebundled", "web"), { recursive: true });
      await writeFile(join(resourcesPath, "openpixo", "bin", "node"), "");
      await writeFile(payloadExecutablePath, "");
      await writeFile(join(resourcesPath, "prebundled", "daemon", "daemon-sidecar.mjs"), "");
      await writeFile(join(resourcesPath, "prebundled", "web", "web-sidecar.mjs"), "");
      await writeFile(
        join(resourcesPath, "openpixo-config.json"),
        `${JSON.stringify({
          appVersion: "1.2.3-beta.5",
          daemonSidecarEntryRelative: "prebundled/daemon/daemon-sidecar.mjs",
          nodeCommandRelative: "openpixo/bin/node",
          webOutputMode: "standalone",
          webSidecarEntryRelative: "prebundled/web/web-sidecar.mjs",
        })}\n`,
      );
      await writeFile(
        versionPaths.manifestPath,
        `${JSON.stringify({
          channel: "beta",
          entry: {
            cwd: "payload/OpenPixo Beta.app",
            executable: "payload/OpenPixo Beta.app/Contents/MacOS/OpenPixo Beta",
          },
          namespace: config.namespace,
          payloadRoot: "payload",
          platform: "darwin",
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          version: "1.2.3-beta.5",
        })}\n`,
      );
      await mkdir(join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace), { recursive: true });
      await writeFile(
        join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace, "runtime.json"),
        `${JSON.stringify({
          active: { generation: 1, version: "1.2.3-beta.5" },
          channel: "beta",
          lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );
      await writeFile(
        join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace, "install.json"),
        `${JSON.stringify({
          channel: "beta",
          launchPath: "/Applications/OpenPixo Beta.app",
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );

      const runtime = await resolvePackagedLauncherRuntime(config, paths, {
        // The launcher process runs from the stable installed app bundle, so
        // its stable launch path matches the persisted install descriptor and
        // the payload branch keeps the persisted entry untouched.
        currentExecutablePath: "/Applications/OpenPixo Beta.app",
      });

      expect(runtime.source).toBe("payload");
      expect(runtime.desktopExecutablePath).toBe(payloadExecutablePath);
      expect(runtime.electronNodeCommand).toBeNull();
      expect(runtime.installedLaunchPath).toBe("/Applications/OpenPixo Beta.app");
      expect(runtime.targetVersion).toBe("1.2.3-beta.5");
      expect(runtime.config.appVersion).toBe("1.2.3-beta.5");
      expect(runtime.config.resourceRoot).toBe(join(resourcesPath, "openpixo"));
      expect(runtime.config.daemonSidecarEntry).toBe(join(resourcesPath, "prebundled", "daemon", "daemon-sidecar.mjs"));
      expect(runtime.config.webSidecarEntry).toBe(join(resourcesPath, "prebundled", "web", "web-sidecar.mjs"));
      expect(runtime.config.webStandaloneRoot).toBe(join(resourcesPath, "openpixo-web-standalone"));
      expect(runtime.paths.resourceRoot).toBe(join(resourcesPath, "openpixo"));
      await expect(readFile(runtime.launcherPaths.attemptsPath, "utf8")).rejects.toThrow();

      const payloadRuntime = await resolvePackagedLauncherRuntime(config, paths, {
        currentExecutablePath: payloadExecutablePath,
      });
      expect(payloadRuntime.selection.reason).toBe("active");
      expect(JSON.parse(await readFile(payloadRuntime.launcherPaths.attemptsPath, "utf8"))).toMatchObject({
        channel: "beta",
        generation: 1,
        namespace: config.namespace,
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
        version: "1.2.3-beta.5",
      });

      const handoff: LauncherDesktopHandoffDescriptor = {
        channel: "beta",
        createdAt: "2026-07-15T01:00:00.000Z",
        handoffId: "f5d4a712-8ba9-4c28-bcad-6dbed5db2d7c",
        namespace: config.namespace,
        outer: {
          executablePath: process.execPath,
          pid: process.pid,
        },
        payloadExecutablePath,
        previous: { generation: 0, version: "1.2.3-beta.4" },
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
        source: { generation: 1, version: "1.2.3-beta.5" },
        state: "armed",
        target: { generation: 1, version: "1.2.3-beta.5" },
        updatedAt: "2026-07-15T01:00:00.000Z",
      };
      await writeFile(payloadRuntime.launcherPaths.handoffPath, `${JSON.stringify(handoff)}\n`);

      const resumedRuntime = await resolvePackagedLauncherRuntime(config, paths, {
        currentExecutablePath: payloadExecutablePath,
        resume: { handoffId: handoff.handoffId },
      });
      expect(resumedRuntime.selection.reason).toBe("active-resume");

      await confirmPackagedLauncherRuntime(resumedRuntime);
      await expect(readFile(resumedRuntime.launcherPaths.attemptsPath, "utf8")).rejects.toThrow();
      expect(JSON.parse(await readFile(resumedRuntime.launcherPaths.handoffPath, "utf8"))).toMatchObject({
        previous: { generation: 0, version: "1.2.3-beta.4" },
        source: { generation: 1, version: "1.2.3-beta.5" },
        state: "confirmed",
        target: { generation: 1, version: "1.2.3-beta.5" },
      });
      expect(JSON.parse(await readFile(resumedRuntime.launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 1, version: "1.2.3-beta.5" },
        lastSuccessful: { generation: 1, version: "1.2.3-beta.5" },
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("refreshes install.json launchPath to the current launcher executable when the persisted path is stale", async () => {
    // Issue #6494: the payload branch only READ the persisted install.json
    // launchPath (written by the cold-start current-package branch) and never
    // refreshed it, so after an update that moved the launcher executable
    // (0.17.0 Local\Programs\... → 0.18.0 launcher payload), the stale path
    // kept flowing into PIXO_MCP_BOOTSTRAP_COMMAND and /api/mcp/install-info.
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-install-refresh-"));
    try {
      const config = fakeConfig(root, "1.2.3-beta.4");
      const paths = resolvePackagedNamespacePaths(config);
      const versionPaths = resolveLauncherVersionPaths({
        channel: "beta",
        namespace: config.namespace,
        root,
        version: "1.2.3-beta.5",
      });
      const resourcesPath = join(versionPaths.payloadRoot, "OpenPixo Beta.app", "Contents", "Resources");
      const payloadExecutablePath = join(
        versionPaths.payloadRoot,
        "OpenPixo Beta.app",
        "Contents",
        "MacOS",
        "OpenPixo Beta",
      );
      await mkdir(join(resourcesPath, "openpixo", "bin"), { recursive: true });
      await mkdir(join(versionPaths.payloadRoot, "OpenPixo Beta.app", "Contents", "MacOS"), { recursive: true });
      await mkdir(join(resourcesPath, "prebundled", "daemon"), { recursive: true });
      await mkdir(join(resourcesPath, "prebundled", "web"), { recursive: true });
      await writeFile(join(resourcesPath, "openpixo", "bin", "node"), "");
      await writeFile(payloadExecutablePath, "");
      await writeFile(join(resourcesPath, "prebundled", "daemon", "daemon-sidecar.mjs"), "");
      await writeFile(join(resourcesPath, "prebundled", "web", "web-sidecar.mjs"), "");
      await writeFile(
        join(resourcesPath, "openpixo-config.json"),
        `${JSON.stringify({
          appVersion: "1.2.3-beta.5",
          daemonSidecarEntryRelative: "prebundled/daemon/daemon-sidecar.mjs",
          nodeCommandRelative: "openpixo/bin/node",
          webOutputMode: "standalone",
          webSidecarEntryRelative: "prebundled/web/web-sidecar.mjs",
        })}\n`,
      );
      await writeFile(
        versionPaths.manifestPath,
        `${JSON.stringify({
          channel: "beta",
          entry: {
            cwd: "payload/OpenPixo Beta.app",
            executable: "payload/OpenPixo Beta.app/Contents/MacOS/OpenPixo Beta",
          },
          namespace: config.namespace,
          payloadRoot: "payload",
          platform: "darwin",
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          version: "1.2.3-beta.5",
        })}\n`,
      );
      await mkdir(join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace), { recursive: true });
      await writeFile(
        join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace, "runtime.json"),
        `${JSON.stringify({
          active: { generation: 1, version: "1.2.3-beta.5" },
          channel: "beta",
          lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );
      // The persisted descriptor points at the previous install location
      // (e.g. the 0.17.0 Local\Programs\... exe), which no longer matches
      // the launcher executable that resolved this payload.
      const installPath = join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace, "install.json");
      await writeFile(
        installPath,
        `${JSON.stringify({
          channel: "beta",
          launchPath: "/Applications/OpenPixo Legacy.app",
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );

      const runtime = await resolvePackagedLauncherRuntime(config, paths, {
        currentExecutablePath: "/Applications/OpenPixo Beta.app",
      });

      expect(runtime.source).toBe("payload");
      expect(runtime.payloadDesktopProcess).toBe(false);
      expect(runtime.installedLaunchPath).toBe("/Applications/OpenPixo Beta.app");
      expect(JSON.parse(await readFile(installPath, "utf8"))).toMatchObject({
        channel: "beta",
        launchPath: "/Applications/OpenPixo Beta.app",
        namespace: config.namespace,
        schemaVersion: LAUNCHER_SCHEMA_VERSION,
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("refreshes a confirmed handoff with the current last-successful payload before advancing", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-handoff-refresh-"));
    try {
      const config = fakeConfig(root);
      const paths = resolvePackagedNamespacePaths(config);
      const currentPackageRuntime = await resolvePackagedLauncherRuntime(config, paths);
      const firstPayload = { generation: 1, version: "1.2.3-beta.5" };
      const secondPayload = { generation: 2, version: "1.2.3-beta.6" };
      const secondPayloadExecutablePath = join(
        root,
        "launcher",
        "channels",
        "beta",
        "namespaces",
        config.namespace,
        "versions",
        secondPayload.version,
        "payload",
        "OpenPixo Beta.app",
        "Contents",
        "MacOS",
        "OpenPixo Beta",
      );
      await mkdir(currentPackageRuntime.launcherPaths.stateRoot, { recursive: true });
      await writeFile(
        currentPackageRuntime.launcherPaths.handoffPath,
        `${JSON.stringify({
          channel: "beta",
          createdAt: "2026-07-15T01:00:00.000Z",
          handoffId: "f5d4a712-8ba9-4c28-bcad-6dbed5db2d7c",
          namespace: config.namespace,
          outer: {
            executablePath: process.execPath,
            pid: process.pid,
          },
          payloadExecutablePath: join(root, "payload-v1"),
          previous: { generation: 0, version: "1.2.3-beta.4" },
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          source: firstPayload,
          state: "confirmed",
          target: firstPayload,
          updatedAt: "2026-07-15T02:00:00.000Z",
        } satisfies LauncherDesktopHandoffDescriptor)}\n`,
      );
      const secondPayloadRuntime = {
        ...currentPackageRuntime,
        desktopExecutablePath: secondPayloadExecutablePath,
        descriptor: {
          ...currentPackageRuntime.descriptor,
          active: secondPayload,
          lastSuccessful: firstPayload,
        },
        payloadDesktopProcess: true,
        selection: {
          pointer: secondPayload,
          reason: "active",
          selected: true,
        },
        source: "payload",
        targetVersion: secondPayload.version,
      } satisfies PackagedLauncherRuntime;

      await confirmPackagedLauncherRuntime(secondPayloadRuntime);

      expect(JSON.parse(
        await readFile(secondPayloadRuntime.launcherPaths.handoffPath, "utf8"),
      )).toMatchObject({
        previous: firstPayload,
        source: secondPayload,
        state: "confirmed",
        target: secondPayload,
      });

      await confirmPackagedLauncherRuntime({
        ...secondPayloadRuntime,
        descriptor: {
          ...secondPayloadRuntime.descriptor,
          lastSuccessful: secondPayload,
        },
      });
      expect(JSON.parse(
        await readFile(secondPayloadRuntime.launcherPaths.handoffPath, "utf8"),
      )).toMatchObject({
        previous: firstPayload,
        source: secondPayload,
        state: "confirmed",
        target: secondPayload,
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("uses the Windows payload executable as the Electron-as-Node command when payload Node is absent", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-win-payload-"));
    try {
      const config = fakeConfig(root, "1.2.3-beta.4");
      const paths = resolvePackagedNamespacePaths(config);
      const versionPaths = resolveLauncherVersionPaths({
        channel: "beta",
        namespace: config.namespace,
        root,
        version: "1.2.3-beta.5",
      });
      const resourcesPath = join(versionPaths.versionRoot, "payload", "resources");
      const payloadExePath = join(versionPaths.versionRoot, "payload", "OpenPixo.exe");
      const webStandaloneRoot = join(resourcesPath, "openpixo-web-standalone");
      await mkdir(join(resourcesPath, "prebundled", "daemon"), { recursive: true });
      await mkdir(join(resourcesPath, "prebundled", "web"), { recursive: true });
      await mkdir(webStandaloneRoot, { recursive: true });
      await mkdir(join(versionPaths.versionRoot, "payload"), { recursive: true });
      await writeFile(payloadExePath, "");
      await writeFile(join(resourcesPath, "prebundled", "daemon", "daemon-sidecar.mjs"), "");
      await writeFile(join(resourcesPath, "prebundled", "web", "web-sidecar.mjs"), "");
      await writeFile(
        join(resourcesPath, "openpixo-config.json"),
        `${JSON.stringify({
          appVersion: "1.2.3-beta.5",
          daemonSidecarEntryRelative: "prebundled/daemon/daemon-sidecar.mjs",
          webOutputMode: "standalone",
          webSidecarEntryRelative: "prebundled/web/web-sidecar.mjs",
        })}\n`,
      );
      await writeFile(
        versionPaths.manifestPath,
        `${JSON.stringify({
          channel: "beta",
          entry: {
            cwd: "payload",
            executable: "payload/OpenPixo.exe",
          },
          namespace: config.namespace,
          payloadRoot: "payload",
          platform: "win32",
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          version: "1.2.3-beta.5",
        })}\n`,
      );
      await mkdir(join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace), { recursive: true });
      await writeFile(
        join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace, "runtime.json"),
        `${JSON.stringify({
          active: { generation: 1, version: "1.2.3-beta.5" },
          channel: "beta",
          lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.source).toBe("payload");
      expect(runtime.config.nodeCommand).toBeNull();
      if (process.platform === "win32") {
        expect(runtime.electronNodeCommand).not.toBe(payloadExePath);
        expect(runtime.electronNodeCommand).toContain(`${sep}en${sep}`);
        await expect(readFile(runtime.electronNodeCommand ?? "", "utf8")).resolves.toBe("");
        expect(runtime.config.webStandaloneRoot).not.toBe(webStandaloneRoot);
        expect(runtime.config.webStandaloneRoot).toContain(`${sep}ws${sep}`);
      } else {
        expect(runtime.electronNodeCommand).toBe(payloadExePath);
        expect(runtime.config.webStandaloneRoot).toBe(webStandaloneRoot);
      }
      expect(runtime.config.daemonSidecarEntry).toBe(join(resourcesPath, "prebundled", "daemon", "daemon-sidecar.mjs"));
      expect(runtime.config.webSidecarEntry).toBe(join(resourcesPath, "prebundled", "web", "web-sidecar.mjs"));
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("falls back to lastSuccessful when the active payload attempt was not confirmed", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-fallback-"));
    try {
      const config = fakeConfig(root, "1.2.3-beta.4");
      const paths = resolvePackagedNamespacePaths(config);
      const namespaceRoot = join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace);
      await mkdir(join(namespaceRoot, "state"), { recursive: true });
      await writeFile(
        join(namespaceRoot, "runtime.json"),
        `${JSON.stringify({
          active: { generation: 1, version: "1.2.3-beta.5" },
          channel: "beta",
          lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );
      await writeFile(
        join(namespaceRoot, "state", "attempt.json"),
        `${JSON.stringify({
          channel: "beta",
          generation: 1,
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          version: "1.2.3-beta.5",
        })}\n`,
      );

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.selection).toMatchObject({
        pointer: { generation: 0, version: "1.2.3-beta.4" },
        reason: "last-successful",
        selected: true,
      });
      expect(runtime.source).toBe("current-package");
      expect(runtime.config.appVersion).toBe("1.2.3-beta.4");
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("lets a newer installed package supersede stale persisted payload runtime state before target selection", async () => {
    const root = await mkdtemp(join(tmpdir(), "pixo-packaged-launcher-installed-newer-"));
    try {
      const config = fakeConfig(root, "1.2.3-beta.6");
      const paths = resolvePackagedNamespacePaths(config);
      const namespaceRoot = join(paths.installationRoot, "launcher", "channels", "beta", "namespaces", config.namespace);
      await mkdir(join(namespaceRoot, "state"), { recursive: true });
      await writeFile(
        join(namespaceRoot, "runtime.json"),
        `${JSON.stringify({
          active: { generation: 1, version: "1.2.3-beta.5" },
          channel: "beta",
          lastSuccessful: { generation: 0, version: "1.2.3-beta.4" },
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
        })}\n`,
      );
      await writeFile(
        join(namespaceRoot, "state", "attempt.json"),
        `${JSON.stringify({
          channel: "beta",
          generation: 1,
          namespace: config.namespace,
          schemaVersion: LAUNCHER_SCHEMA_VERSION,
          version: "1.2.3-beta.5",
        })}\n`,
      );

      const runtime = await resolvePackagedLauncherRuntime(config, paths);

      expect(runtime.source).toBe("current-package");
      expect(runtime.config.appVersion).toBe("1.2.3-beta.6");
      expect(JSON.parse(await readFile(runtime.launcherPaths.runtimePath, "utf8"))).toMatchObject({
        active: { generation: 0, version: "1.2.3-beta.6" },
        lastSuccessful: { generation: 0, version: "1.2.3-beta.6" },
      });
      await expect(readFile(runtime.launcherPaths.attemptsPath, "utf8")).rejects.toThrow();
      expect(JSON.parse(await readFile(runtime.launcherPaths.cleanupPath, "utf8"))).toMatchObject({
        currentVersion: "1.2.3-beta.6",
        versions: expect.arrayContaining([
          expect.objectContaining({ reason: "older-than-bound-package", state: "deprecated", version: "1.2.3-beta.5" }),
          expect.objectContaining({ reason: "older-than-bound-package", state: "deprecated", version: "1.2.3-beta.4" }),
          expect.objectContaining({ reason: "current-bound-package", state: "retained", version: "1.2.3-beta.6" }),
        ]),
      });
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});
