import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { publicUpdateFeedUrl } from "@openpixo/release";
import { SIDECAR_SOURCES } from "@openpixo/sidecar-proto";
import { createDesktopUpdater } from "../../../src/main/updater.js";

vi.mock("@openpixo/release", async (original) => ({
  ...await original<typeof import("@openpixo/release")>(), UPDATE_TRUST_ROOTS: [],
}));

const now = Date.now();
const installer = "fixture data";
function offer(releaseVersion: string, hash = "b".repeat(64), offset = 0) {
  const url = `https://downloads.openpixo.com/releases/${releaseVersion}/setup.exe`;
  return {
    version: 1, releaseVersion, channel: "stable", generatedAt: new Date(now + offset).toISOString(),
    releaseState: "complete", platforms: { win: {
      arch: "x64", enabled: true, channel: "stable", signed: false,
      artifacts: { installer: { name: "setup.exe", url, size: installer.length, sha256: hash, sha256Url: url + ".sha256" } },
    } },
  };
}

it.each(["1.0.18", "1.1.0"])("recovers an interrupted Windows installer on restart and checks for %s", async version => {
  const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
  let time = now;
  let offered = "1.0.18";
  const launchInstallerAfterQuit = vi.fn(async () => "");
  const feed = vi.fn(() => {
    const digest = createHash("sha256").update(installer).digest("hex");
    return Response.json(offer(offered, digest, offered === "1.0.18" ? 0 : 1));
  });
  const download = vi.fn(() => new Response(installer));
  const start = () => createDesktopUpdater({
    currentVersion: "1.0.16", runtimeBase, arch: "x64", platform: "win32",
    source: SIDECAR_SOURCES.PACKAGED, env: { PIXO_UPDATE_METADATA_URL: publicUpdateFeedUrl("stable") },
  }, {
    now: () => new Date(time), launchInstallerAfterQuit,
    fetch: async url => String(url) === publicUpdateFeedUrl("stable") ? feed() : download(),
  });
  try {
    const first = start();
    const ready = await first.checkForUpdates();
    expect(ready.active?.version).toBe("1.0.18");
    const path = ready.paths?.manifestPath;
    if (!path) throw new Error("Missing updater manifest");
    const manifest = () => readFile(path, "utf8").then(JSON.parse);
    await first.installUpdate();
    expect(await manifest()).toMatchObject({
      installFrozen: true, installResult: { path: ready.downloadPath, openedAt: new Date(now).toISOString() },
    });
    time += 24 * 60 * 60 * 1000;
    offered = version;
    await first.checkForUpdates();
    await first.installUpdate();
    expect(feed).toHaveBeenCalledTimes(1);
    expect(launchInstallerAfterQuit).toHaveBeenCalledTimes(1);

    const restarted = start();
    const restored = await restarted.status();
    expect(restored.installResult).toBeUndefined();
    expect(restored.downloadPath).toBe(ready.downloadPath);
    const store = await manifest();
    expect(store.installFrozen).toBeUndefined();
    expect(store.installResult).toBeUndefined();
    expect(store.active.version).toBe("1.0.18");
    const checked = await restarted.checkForUpdates();
    expect(feed).toHaveBeenCalledTimes(2);
    expect(checked.active?.version).toBe(version);
    expect(download).toHaveBeenCalledTimes(version === "1.0.18" ? 1 : 2);
    expect(launchInstallerAfterQuit).toHaveBeenCalledTimes(1);
    await restarted.installUpdate();
    expect(launchInstallerAfterQuit).toHaveBeenCalledTimes(2);
    expect(launchInstallerAfterQuit).toHaveBeenLastCalledWith(expect.objectContaining({ installerPath: checked.downloadPath }));
  } finally {
    await rm(runtimeBase, { recursive: true, force: true });
  }
});

it("uses the existing installer feed without pins and remembers accepted versions and hashes across restarts", async () => {
  const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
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
