import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { publicUpdateFeedUrl } from "@openpixo/release";
import { SIDECAR_SOURCES } from "@openpixo/sidecar-proto";
import { createDesktopUpdater } from "../../../src/main/updater.js";

vi.mock("@openpixo/release", async (original) => ({
  ...await original<typeof import("@openpixo/release")>(), UPDATE_TRUST_ROOTS: [],
}));

it("uses the existing installer feed without pins and remembers accepted versions and hashes across restarts", async () => {
  const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
  const now = Date.now();
  const offer = (releaseVersion: string, hash = "b".repeat(64), offset = 0) => {
    const url = `https://downloads.openpixo.com/releases/${releaseVersion}/setup.exe`;
    return {
      version: 1, releaseVersion, channel: "stable", generatedAt: new Date(now + offset).toISOString(),
      releaseState: "complete", platforms: { win: {
        arch: "x64", enabled: true, channel: "stable", signed: false,
        artifacts: { installer: { name: "setup.exe", url, size: 12, sha256: hash, sha256Url: url + ".sha256" } },
      } },
    };
  };
  const check = async (metadata: unknown) => {
    const updater = createDesktopUpdater({
      currentVersion: "1.0.18", runtimeBase, arch: "x64", platform: "win32",
      source: SIDECAR_SOURCES.PACKAGED, env: { PIXO_UPDATE_METADATA_URL: publicUpdateFeedUrl("stable") },
    }, { now: () => new Date(now), fetch: async () => Response.json(metadata) });
    return (await updater.checkForUpdates({ autoDownload: false })).state;
  };
  try {
    expect(await check(offer("1.1.0"))).toBe("available");
    expect(await check(offer("1.1.0"))).toBe("available");
    expect(await check(offer("1.0.19", undefined, 1))).toBe("error");
    expect(await check(offer("1.1.0", "a".repeat(64), 2))).toBe("error");
    expect(await check({ ...offer("1.1.1"), updateSignature: null })).toBe("error");
    const wrongOrigin = offer("1.1.1");
    wrongOrigin.platforms.win.artifacts.installer.url = "https://other.example.test/setup.exe";
    expect(await check(wrongOrigin)).toBe("error");
    expect(await check(offer("1.1.1", undefined, 4))).toBe("available");
    const withdrawal = { ...offer("1.1.0"), updatedAt: new Date(now + 6).toISOString() };
    expect(await check(withdrawal)).toBe("not-available");
    expect(await check(offer("1.1.1", undefined, 4))).toBe("error");
    expect(await check(offer("1.1.2", undefined, 8))).toBe("available");
  } finally {
    await rm(runtimeBase, { recursive: true, force: true });
  }
});
