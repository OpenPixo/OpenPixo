import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, it, vi } from "vitest";

import { winResources } from "@/resources/index.js";
import { checkDistributionConfig } from "@/win/distribution-files.js";
import { verifyWinPublisher } from "@/win/sign.js";
import { verifyArchivedApp, verifyWinDistribution } from "@/win/signed-archive.js";
import type { WinBuiltAppManifest, WinPaths } from "@/win/types.js";

vi.mock("@/win/sign.js", () => ({ verifyWinPublisher: vi.fn() }));

it.each([".env", ".ENV.production.local", ".npmrc"])("rejects %s even when a dependency ships it in both trees", async (name) => {
  const root = await mkdtemp(join(tmpdir(), "pack-config-"));
  try {
    const unpackedRoot = join(root, "unpacked");
    const dependency = join(unpackedRoot, "resources/app/node_modules/@fixture/tool");
    const app = { executablePath: join(unpackedRoot, "OpenPixo.exe"), unpackedRoot } as WinBuiltAppManifest;
    await mkdir(dependency, { recursive: true });
    await writeFile(app.executablePath, "fixture");
    await writeFile(join(dependency, name), "FIXTURE=unused");
    const archiveRoot = join(root, "extracted");
    await cp(unpackedRoot, archiveRoot, { recursive: true });
    await expect(verifyArchivedApp(archiveRoot, app, false)).rejects.toThrow("Private configuration");
    await expect(checkDistributionConfig(unpackedRoot, "reject")).rejects.toThrow("Private configuration");
    expect(await readFile(join(dependency, name), "utf8")).toBe("FIXTURE=unused");
    await writeFile(join(dependency, ".environment.js"), "keep");
    await checkDistributionConfig(unpackedRoot, "strip");
    await expect(readFile(join(dependency, name))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(join(dependency, ".environment.js"), "utf8")).toBe("keep");
    await expect(checkDistributionConfig(unpackedRoot, "reject")).resolves.toBeUndefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.runIf(process.platform === "win32")("compares full archive contents and recovers opt-in signed overlay bytes on cold and warm reads", async () => {
  const root = await mkdtemp(join(tmpdir(), "pack-archive-"));
  const archive = async (cwd: string, destination: string) => {
    await promisify(execFile)(winResources.sevenZipExe, ["a", "-t7z", destination, ".\\*"], { cwd, windowsHide: true });
  };
  try {
    const overlay = join(root, "overlay");
    const base = join(root, "base");
    const setup = join(root, "setup");
    const unpackedRoot = join(root, "unpacked");
    const paths = { setupPath: join(root, "setup.exe") } as WinPaths;
    const app = { executablePath: join(unpackedRoot, "OpenPixo.exe"), unpackedRoot } as WinBuiltAppManifest;
    await mkdir(join(overlay, "resources/app"), { recursive: true });
    await writeFile(join(overlay, "OpenPixo.exe"), "signed fixture");
    await writeFile(join(overlay, "resources/app/package.json"), "{}");
    await writeFile(join(overlay, "resources/openpixo-config.json"), '{"namespace":"fixture"}');
    await cp(overlay, unpackedRoot, { recursive: true });
    await mkdir(join(base, "resources/app/node_modules/fixture"), { recursive: true });
    await writeFile(join(base, "resources/app/node_modules/fixture/native.node"), "built native dependency");
    await cp(base, unpackedRoot, { recursive: true });
    await mkdir(join(setup, "$PLUGINSDIR"), { recursive: true });
    await archive(base, join(setup, "$PLUGINSDIR/payload-base.7z"));
    await archive(overlay, join(setup, "$PLUGINSDIR/payload-overlay.7z"));
    await archive(setup, paths.setupPath);
    await cp(base, overlay, { recursive: true });

    const verify = vi.mocked(verifyWinPublisher);
    verify.mockResolvedValue(undefined);
    await verifyWinDistribution(paths, app, { nsis: true, zip: false, signed: false });
    expect(verify).not.toHaveBeenCalled();
    await writeFile(app.executablePath, "different build");
    await expect(verifyWinDistribution(paths, app, { nsis: true, zip: false, signed: false })).rejects.toThrow("differs");
    expect(await readFile(app.executablePath, "utf8")).toBe("different build");
    await writeFile(app.executablePath, "signed fixture");
    const native = join(unpackedRoot, "resources/app/node_modules/fixture/native.node");
    await writeFile(native, "unexpected dependency");
    await expect(verifyWinDistribution(paths, app, { nsis: true, zip: false, signed: false })).rejects.toThrow("resources");
    await writeFile(native, "built native dependency");
    for (const scenario of ["cold", "warm"]) {
      await writeFile(app.executablePath, "unsigned " + scenario);
      verify.mockClear();
      await verifyWinDistribution(paths, app, { nsis: true, zip: false, signed: true });
      expect(verify).toHaveBeenCalledWith(paths.setupPath);
      expect(verify).toHaveBeenCalledWith(app.executablePath);
      expect(verify).toHaveBeenCalledTimes(3);
      expect(await readFile(app.executablePath, "utf8")).toBe("signed fixture");
      await expect(verifyArchivedApp(overlay, app, true)).resolves.toBeUndefined();
    }
    verify.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("invalid publisher"));
    await expect(verifyWinDistribution(paths, app, { nsis: true, zip: false, signed: true })).rejects.toThrow("invalid publisher");
    await writeFile(join(overlay, "OpenPixo.exe"), "other signed fixture");
    await expect(verifyArchivedApp(overlay, app, true)).rejects.toThrow("differs");
    await writeFile(join(overlay, "resources/openpixo-config.json"), "{}");
    await expect(verifyArchivedApp(overlay, app, true)).rejects.toThrow("archive mismatch");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
