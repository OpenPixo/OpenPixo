import { createHash } from "node:crypto";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { publicUpdateFeedUrl, releaseNamespace } from "@openpixo/release";

import { ToolPackCache } from "../cache/index.js";
import type { ToolPackConfig } from "../config/index.js";
import {
  collectWorkspaceTarballs,
  createWinPackagedAppCacheKey,
  ensureWinWorkspaceBuild,
  prepareWinPackagedApp,
} from "./app.js";

import { pathExists } from "./fs.js";
import { assertMaterializedUnpackedVersionConsistency, materializeCachedUnpackedForInstaller, runElectronBuilder } from "./builder.js";
import {
  readBuiltAppManifest,
  readPackagedVersion,
} from "./manifest.js";
import { buildWinLauncherPayloadArchive, validateWinLauncherPayloadArchive } from "./payload.js";
import { assertWinReleaseSigning } from "./sign.js";
import { verifyWinDistribution } from "./signed-archive.js";
import { resolveWinPaths } from "./paths.js";
import {
  collectWinSizeReport,
  shouldBuildWinNsisInstaller,
  shouldBuildWinPortableZip,
} from "./report.js";
import { copyWinIcon, prepareResourceTree } from "./resources.js";
import type { WinPackResult, WinPackTiming, WinPaths } from "./types.js";

function logWinBuildProgress(message: string, fields: Record<string, unknown> = {}): void {
  const suffix = Object.entries(fields)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(" ");
  process.stderr.write(`[tools-pack win] ${message}${suffix.length === 0 ? "" : ` ${suffix}`}\n`);
}

async function writeLocalLatestYml(config: ToolPackConfig, paths: WinPaths): Promise<void> {
  if (!(await pathExists(paths.setupPath))) return;
  const packagedVersion = await readPackagedVersion(config);
  const setupPayload = await readFile(paths.setupPath);
  const setupMetadata = await stat(paths.setupPath);
  const sha512 = createHash("sha512").update(setupPayload).digest("base64");
  const setupName = basename(paths.setupPath);
  await writeFile(
    paths.latestYmlPath,
    [
      `version: ${JSON.stringify(packagedVersion)}`,
      "files:",
      `  - url: ${JSON.stringify(setupName)}`,
      `    sha512: ${JSON.stringify(sha512)}`,
      `    size: ${setupMetadata.size}`,
      `path: ${JSON.stringify(setupName)}`,
      `sha512: ${JSON.stringify(sha512)}`,
      `releaseDate: ${JSON.stringify(new Date().toISOString())}`,
      "",
    ].join("\n"),
    "utf8",
  );
}

export async function packWin(config: ToolPackConfig): Promise<WinPackResult> {
  assertWinReleaseSigning(config);
  if (config.releaseChannel != null && (
    config.namespace !== releaseNamespace(config.releaseChannel, "win")
    || config.updateMetadataUrl !== publicUpdateFeedUrl(config.releaseChannel)
    || !shouldBuildWinNsisInstaller(config.to)
  )) throw new Error("Public Windows builds require the channel's exact namespace, update feed and NSIS installer");
  const paths = resolveWinPaths(config);
  const cache = new ToolPackCache(config.roots.cacheRoot);
  const timings: WinPackTiming[] = [];
  const segments: WinPackTiming[] = [];
  const hasNsisTarget = shouldBuildWinNsisInstaller(config.to);
  const hasZipTarget = shouldBuildWinPortableZip(config.to);
  const hasLauncherPayloadTarget = hasNsisTarget || hasZipTarget;
  const runPhase = async <T>(phase: string, task: () => Promise<T>): Promise<T> => {
    const startedAt = Date.now();
    logWinBuildProgress("phase:start", { phase });
    try {
      const result = await task();
      logWinBuildProgress("phase:done", { durationMs: Date.now() - startedAt, phase });
      return result;
    } catch (error) {
      logWinBuildProgress("phase:failed", {
        durationMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
        phase,
      });
      throw error;
    } finally {
      timings.push({ durationMs: Date.now() - startedAt, phase });
    }
  };

  await runPhase("target-artifact-cleanup", async () => {
    // A full installer cache hit never materializes the intermediate archives.
    // Do not seed launcher updates from leftovers of a previous build.
    await rm(paths.installerBasePayloadPath, { force: true });
    await rm(paths.installerOverlayPayloadPath, { force: true });
    if (!hasNsisTarget) {
      await rm(paths.setupPath, { force: true });
      await rm(paths.latestYmlPath, { force: true });
    }
    if (!hasZipTarget) {
      await rm(paths.setupZipPath, { force: true });
    }
  });
  const workspaceBuildKey = await runPhase("workspace-build", async () => ensureWinWorkspaceBuild(config, cache));
  const resourceTree = await runPhase("resource-tree", async () =>
    prepareResourceTree(
      config,
      paths,
      cache,
      { materialize: config.to !== "dir" },
      workspaceBuildKey,
    )
  );
  await runPhase("win-icon", async () => {
    await copyWinIcon(paths);
  });
  const tarballs = await runPhase("workspace-tarballs", async () =>
    collectWorkspaceTarballs(config, paths, cache, workspaceBuildKey)
  );
  const packagedAppKey = await createWinPackagedAppCacheKey(config, tarballs.key, tarballs.tarballs);
  let packagedAppRoot: string | null = null;
  await runPhase("electron-builder", async () => {
    const builderSegments = await runElectronBuilder(config, paths, cache, packagedAppKey, async () => {
      if (packagedAppRoot != null) return packagedAppRoot;
      const packagedApp = await prepareWinPackagedApp(config, paths, tarballs, cache);
      packagedAppRoot = packagedApp.appRoot;
      return packagedAppRoot;
    }, resourceTree);
    segments.push(...builderSegments);
  });
  let builtApp = await readBuiltAppManifest(paths);
  if (hasLauncherPayloadTarget) {
    builtApp = await runPhase("payload-unpacked-materialize", async () => {
      if (builtApp == null) throw new Error("cannot build Windows launcher payload without a built app manifest");
      const packagedVersion = await readPackagedVersion(config);
      return builtApp.unpackedRoot === paths.unpackedRoot
        ? materializeCachedUnpackedForInstaller(paths, packagedVersion)
        : materializeCachedUnpackedForInstaller(builtApp.unpackedRoot, paths, packagedVersion);
    });
    const target = builtApp;
    await runPhase("verify-distribution", async () => {
      await verifyWinDistribution(paths, target, { nsis: hasNsisTarget, zip: hasZipTarget, signed: config.signed });
      await assertMaterializedUnpackedVersionConsistency(target.unpackedRoot, await readPackagedVersion(config));
    });
    await runPhase("payload-artifact", async () => {
      segments.push(...await buildWinLauncherPayloadArchive(config, paths, target, cache, {
        seedFromInstallerPayload: hasNsisTarget && !config.signed,
      }));
      await validateWinLauncherPayloadArchive({
        expectedVersion: await readPackagedVersion(config),
        namespace: config.namespace,
        payloadPath: paths.launcherPayloadPath,
        workspaceRoot: config.workspaceRoot,
        expectedApp: target,
        signed: config.signed,
      });
    });
  }
  await runPhase("latest-yml", async () => {
    await writeLocalLatestYml(config, paths);
  });
  const sizeReport = await runPhase("size-report", async () => collectWinSizeReport(config, paths, builtApp));
  return {
    blockmapPath: (await pathExists(paths.blockmapPath)) ? paths.blockmapPath : null,
    installerPath: hasNsisTarget && await pathExists(paths.setupPath) ? paths.setupPath : null,
    latestYmlPath: hasNsisTarget && await pathExists(paths.latestYmlPath) ? paths.latestYmlPath : null,
    outputRoot: config.roots.output.namespaceRoot,
    payloadPath: (await pathExists(paths.launcherPayloadPath)) ? paths.launcherPayloadPath : null,
    portableZipPath: hasZipTarget && await pathExists(paths.setupZipPath) ? paths.setupZipPath : null,
    resourceRoot: builtApp == null ? paths.resourceRoot : join(builtApp.unpackedRoot, "resources", "openpixo"),
    runtimeNamespaceRoot: config.roots.runtime.namespaceRoot,
    cacheReport: cache.report(),
    segments,
    sizeReport,
    timings,
    to: config.to,
    unpackedPath: builtApp?.unpackedRoot ?? ((await pathExists(paths.unpackedRoot)) ? paths.unpackedRoot : null),
    webStandaloneHookAuditPath: (await pathExists(paths.webStandaloneHookAuditPath)) ? paths.webStandaloneHookAuditPath : null,
  };
}
