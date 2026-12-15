import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build } from "esbuild";
import { describe, expect, it } from "vitest";

import {
  WIN_DAEMON_PREBUNDLE_ESM_REQUIRE_BANNER,
  WIN_PREBUNDLE_ESBUILD_TARGET,
  WIN_PREBUNDLE_POLICIES,
  WIN_PREBUNDLE_RUNTIME_DEPENDENCIES,
  WIN_PREBUNDLED_DAEMON_CLI_RELATIVE_PATH,
  WIN_PREBUNDLED_DAEMON_SIDECAR_RELATIVE_PATH,
  WIN_PREBUNDLED_WEB_SIDECAR_RELATIVE_PATH,
  assertWinPrebundleMetafile,
  findForbiddenWinPrebundleInputs,
  renderWinPackagedMainEntry,
  shouldInstallInternalPackageForWinPrebundle,
  shouldUseWinStandalonePrebundle,
} from "@/win/prebundle.js";

describe("win standalone prebundle policy", () => {
  it("ships the same native dependency versions the daemon imports", async () => {
    const daemon = JSON.parse(await readFile(join(process.cwd(), "../../apps/daemon/package.json"), "utf8"));
    expect(daemon.dependencies).toMatchObject(WIN_PREBUNDLE_RUNTIME_DEPENDENCIES);
  });

  it("leaves the browser fallback as a package import without bundling Playwright internals", async () => {
    const result = await build({
      bundle: true,
      external: [...WIN_PREBUNDLE_POLICIES.daemonSidecar.externals],
      format: "esm",
      logLevel: "silent",
      metafile: true,
      platform: "node",
      stdin: {
        contents: 'export const launch = async () => (await import("playwright-core")).chromium;',
        resolveDir: join(process.cwd(), "../../apps/daemon"),
      },
      target: WIN_PREBUNDLE_ESBUILD_TARGET,
      write: false,
    });
    expect(result.outputFiles[0]?.text).toContain('import("playwright-core")');
    expect(Object.keys(result.metafile.inputs).some(path => path.includes("playwright-core"))).toBe(false);
  });

  it("is enabled only for standalone web output", () => {
    expect(shouldUseWinStandalonePrebundle("standalone")).toBe(true);
    expect(shouldUseWinStandalonePrebundle("server")).toBe(false);
  });

  it("keeps server-mode package topology unchanged", () => {
    expect(
      shouldInstallInternalPackageForWinPrebundle({
        packageName: "@openpixo/web",
        webOutputMode: "server",
      }),
    ).toBe(true);
    expect(
      shouldInstallInternalPackageForWinPrebundle({
        packageName: "@openpixo/packaged",
        webOutputMode: "server",
      }),
    ).toBe(true);
  });

  it("excludes internal packages replaced by win standalone prebundles", () => {
    for (const packageName of [
      "@openpixo/daemon",
      "@openpixo/desktop",
      "@openpixo/packaged",
      "@openpixo/sidecar-proto",
      "@openpixo/web",
    ]) {
      expect(
        shouldInstallInternalPackageForWinPrebundle({
          packageName,
          webOutputMode: "standalone",
        }),
      ).toBe(false);
    }
    for (const packageName of [
      "@openpixo/contracts",
      "@openpixo/platform",
      "@openpixo/sidecar",
    ]) {
      expect(
        shouldInstallInternalPackageForWinPrebundle({ packageName, webOutputMode: "standalone" }),
      ).toBe(true);
    }
  });

  it("documents the explicit code-level bundle boundaries", () => {
    expect(WIN_PREBUNDLE_ESBUILD_TARGET).toBe("node24");
    expect(WIN_PREBUNDLE_POLICIES.packagedMain.externals).toEqual(["@openpixo/sidecar", "electron"]);
    expect(WIN_PREBUNDLE_POLICIES.daemonCli.externals).toEqual([
      "@ffmpeg-installer/ffmpeg",
      "@openpixo/sidecar",
      "better-sqlite3",
      "blake3-wasm",
      "hyperframes",
      "gsap",
      "node-pty",
      "playwright-core",
    ]);
    expect(WIN_PREBUNDLE_POLICIES.daemonSidecar.externals).toEqual([
      "@ffmpeg-installer/ffmpeg",
      "@openpixo/sidecar",
      "better-sqlite3",
      "blake3-wasm",
      "hyperframes",
      "gsap",
      "node-pty",
      "playwright-core",
    ]);
    expect(WIN_PREBUNDLE_POLICIES.webSidecar.externals).toEqual(["@openpixo/sidecar"]);
    expect(WIN_DAEMON_PREBUNDLE_ESM_REQUIRE_BANNER).toContain("createRequire");
    // Must match apps/daemon/package.json / the pnpm lockfile, or
    // electron-builder's collector drops the module from the shipped app and
    // the daemon dies at boot with ERR_MODULE_NOT_FOUND (issue #4638).
    expect(WIN_PREBUNDLE_RUNTIME_DEPENDENCIES).toEqual({
      "@ffmpeg-installer/ffmpeg": "1.1.0",
      "better-sqlite3": "12.10.0",
      "blake3-wasm": "2.1.5",
      "hyperframes": "0.8.1",
      "gsap": "3.14.2",
      "node-pty": "1.1.0",
      "playwright-core": "1.60.0",
      "sharp": "0.35.5",
    });
    expect(WIN_PREBUNDLED_DAEMON_CLI_RELATIVE_PATH).toBe("app/prebundled/daemon/daemon-cli.mjs");
    expect(WIN_PREBUNDLED_DAEMON_SIDECAR_RELATIVE_PATH).toBe("app/prebundled/daemon/daemon-sidecar.mjs");
    expect(WIN_PREBUNDLED_WEB_SIDECAR_RELATIVE_PATH).toBe("app/prebundled/web-sidecar.mjs");
  });
});

describe("findForbiddenWinPrebundleInputs", () => {
  it("matches forbidden dependency roots after path normalization", () => {
    expect(
      findForbiddenWinPrebundleInputs({
        forbiddenInputs: WIN_PREBUNDLE_POLICIES.webSidecar.forbiddenInputs,
        inputs: [
          "src/index.ts",
          "C:\\repo\\node_modules\\next\\dist\\server.js",
          "/repo/node_modules/openai/index.mjs",
        ],
      }),
    ).toEqual([
      "C:/repo/node_modules/next/dist/server.js",
      "/repo/node_modules/openai/index.mjs",
    ]);
  });
});

describe("assertWinPrebundleMetafile", () => {
  it("accepts a safe web sidecar metafile", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-prebundle-"));
    const metafilePath = join(root, "safe.json");

    try {
      await writeFile(
        metafilePath,
        JSON.stringify({ inputs: { "/repo/apps/web/sidecar/index.ts": {} } }),
        "utf8",
      );

      await expect(
        assertWinPrebundleMetafile({ metafilePath, policyName: "webSidecar" }),
      ).resolves.toBeUndefined();
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a packaged main metafile that pulled in web runtime closure", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-prebundle-"));
    const metafilePath = join(root, "unsafe.json");

    try {
      await writeFile(
        metafilePath,
        JSON.stringify({ inputs: { "/repo/node_modules/@openpixo/web/dist/sidecar/index.js": {} } }),
        "utf8",
      );

      await expect(
        assertWinPrebundleMetafile({ metafilePath, policyName: "packagedMain" }),
      ).rejects.toThrow(/packaged main prebundle included forbidden inputs/);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a daemon metafile that bundled wasm-backed runtime dependencies", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-prebundle-"));
    const metafilePath = join(root, "unsafe-daemon.json");

    try {
      await writeFile(
        metafilePath,
        JSON.stringify({ inputs: { "/repo/node_modules/blake3-wasm/dist/node/index.js": {} } }),
        "utf8",
      );

      await expect(
        assertWinPrebundleMetafile({ metafilePath, policyName: "daemonSidecar" }),
      ).rejects.toThrow(/daemon sidecar prebundle included forbidden inputs/);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("rejects a daemon metafile that bundled node-pty", async () => {
    const root = await mkdtemp(join(tmpdir(), "openpixo-win-prebundle-"));
    const metafilePath = join(root, "unsafe-native-daemon.json");

    try {
      await writeFile(
        metafilePath,
        JSON.stringify({ inputs: { "/repo/node_modules/node-pty/lib/index.js": {} } }),
        "utf8",
      );

      await expect(
        assertWinPrebundleMetafile({ metafilePath, policyName: "daemonSidecar" }),
      ).rejects.toThrow(/daemon sidecar prebundle included forbidden inputs/);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });
});

describe("renderWinPackagedMainEntry", () => {
  it("renders the prebundled runtime entry shim", () => {
    expect(renderWinPackagedMainEntry(true)).toContain("./prebundled/packaged-main.mjs");
    expect(renderWinPackagedMainEntry(true)).not.toContain("@openpixo/packaged");
  });

  it("renders the package entry shim for non-prebundled mode", () => {
    expect(renderWinPackagedMainEntry(false)).toContain("@openpixo/packaged");
    expect(renderWinPackagedMainEntry(false)).not.toContain("./prebundled/packaged-main.mjs");
  });
});
