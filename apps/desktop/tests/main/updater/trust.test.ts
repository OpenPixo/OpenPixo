import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SIDECAR_SOURCES } from "@openpixo/sidecar-proto";
import { publicUpdateFeedUrl, updateSigningBytes } from "@openpixo/release";
import { createHash, sign } from "node:crypto";
import { createDesktopUpdater, resolveDesktopUpdaterConfig } from "../../../src/main/updater.js";

const packaged = {
  source: SIDECAR_SOURCES.PACKAGED, currentVersion: "1.1.0", platform: "win32", arch: "x64",
  env: { PIXO_UPDATE_METADATA_URL: publicUpdateFeedUrl("stable") },
};

const fixtureKeys = await vi.hoisted(async () => (await import("node:crypto")).generateKeyPairSync("ed25519"));
vi.mock("@openpixo/release", async (original) => ({
  ...await original<typeof import("@openpixo/release")>(),
  UPDATE_TRUST_ROOTS: [fixtureKeys.publicKey.export({ type: "spki", format: "der" }).toString("base64")],
}));

const installer = "fake-setup";
function offer(version: string, issuedAt: number, origin = "https://downloads.openpixo.com") {
  const url = `${origin}/releases/${version}/setup.exe`;
  const body = {
    channel: "stable", releaseVersion: version, version: 1, releaseState: "complete",
    platforms: { win: { channel: "stable", arch: "x64", enabled: true, signed: false, artifacts: { installer: {
      name: "setup.exe", url, sha256Url: url + ".sha256", sha256: createHash("sha256").update(installer).digest("hex"), size: installer.length,
    } } } },
  };
  const expiresAt = issuedAt + 10_000;
  const signature = sign(null, updateSigningBytes(body, issuedAt, expiresAt), fixtureKeys.privateKey).toString("base64");
  return { ...body, updateSignature: { issuedAt, expiresAt, signature } };
}

describe("packaged update trust", () => {
  it("refuses a replaced cached digest and expires a pending install", async () => {
    const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
    try {
      let time = Date.now();
      const signed = offer("1.1.2", time);
      const launchInstallerAfterQuit = vi.fn(async () => "");
      const makeUpdater = () => createDesktopUpdater({ ...packaged, runtimeBase }, {
        launchInstallerAfterQuit, now: () => new Date(time),
        fetch: async (resource, init) => {
          expect(init?.redirect).toBe("error");
          return String(resource) === publicUpdateFeedUrl("stable") ? Response.json(signed) : new Response(installer);
        },
      });
      const updater = makeUpdater();
      const result = await updater.checkForUpdates();
      expect(result.state).toBe("downloaded");
      const path = result.paths?.manifestPath;
      if (!path) throw new Error("Downloaded release missing its manifest");
      const manifest = JSON.parse(await readFile(path, "utf8"));
      manifest.active.checksum.value = "a".repeat(64);
      await writeFile(path, JSON.stringify(manifest));
      expect((await makeUpdater().status()).active).toBeUndefined();
      time += 10_001;
      expect((await updater.installUpdate()).state).toBe("error");
      expect(launchInstallerAfterQuit).not.toHaveBeenCalled();
    } finally {
      await rm(runtimeBase, { force: true, recursive: true });
    }
  });
  it("persists the watermark over restarts and rejects replay, forgery, expiry and origin changes", async () => {
    const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
    try {
      const time = Date.now();
      const check = async (body: unknown) => {
        const updater = createDesktopUpdater({ ...packaged, runtimeBase }, {
          now: () => new Date(time), fetch: async () => Response.json(body),
        });
        return (await updater.checkForUpdates({ autoDownload: false })).state;
      };
      const signed = offer("1.1.2", time);
      expect(await check(signed)).toBe("available");
      expect(await check(signed)).toBe("available");
      expect(await check(offer("1.1.1", time - 10))).toBe("error");
      expect(await check(offer("1.1.3", time - 10_000))).toBe("error");
      expect(await check(offer("1.1.3", time + 1, "https://other.example.test"))).toBe("error");
      expect(await check({ ...signed, releaseVersion: "1.1.3" })).toBe("error");
      expect(await check(offer("1.1.3", time + 2))).toBe("available");
    } finally {
      await rm(runtimeBase, { force: true, recursive: true });
    }
  });
  it("does not let launch environment replace the release identity or route", () => {
    const config = resolveDesktopUpdaterConfig({ ...packaged, env: {
      PIXO_UPDATE_CHANNEL: "beta", PIXO_UPDATE_METADATA_URL: "http://localhost:5555/metadata.json",
      PIXO_UPDATE_CURRENT_VERSION: "0.1.0-beta.1", PIXO_UPDATE_INSTALLED_VERSION: "0.1.0",
    } });
    expect(config).toMatchObject({ channel: "stable", currentVersion: "1.1.0", enabled: false });
    expect(config.installedVersionOverride).toBeUndefined();
  });

  it("refuses unsigned metadata before a floor or an artifact can be offered", async () => {
    const runtimeBase = await mkdtemp(join(tmpdir(), "pixo-feed-"));
    try {
      const fetch = vi.fn(async () => Response.json({
        channel: "stable", releaseVersion: "1.1.1", version: 1,
        control: { app: { version: { min: "1.1.1" } } },
        platforms: { win: { arch: "x64", enabled: true, signed: true, artifacts: { installer: {
          name: "setup.exe", url: "https://downloads.openpixo.com/releases/1.1.1/setup.exe", sha256: "b".repeat(64), size: 10,
        } } } },
      }));
      const updater = createDesktopUpdater({ ...packaged, runtimeBase }, { fetch });
      const result = await updater.checkForUpdates({ autoDownload: false });
      expect(result.state).toBe("error");
      expect(result.required).toBeUndefined();
      expect(result.artifact).toBeUndefined();
      expect(fetch).toHaveBeenCalledExactlyOnceWith(publicUpdateFeedUrl("stable"), expect.objectContaining({ redirect: "error" }));
    } finally {
      await rm(runtimeBase, { force: true, recursive: true });
    }
  });
});
