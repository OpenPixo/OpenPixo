import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { generateMetadata } from "../src/openpixo/metadata.ts";
import { verifyPublicFeed } from "../src/openpixo/feed-signature.ts";
import { publishRelease } from "../src/openpixo/publish.ts";
import { updateSiteManifest } from "../src/openpixo/site-manifest.ts";

const evidence = vi.hoisted(() => vi.fn());
vi.mock("../src/openpixo/release-evidence.ts", () => ({ requireReleaseEvidence: evidence }));
const storage = vi.hoisted(() => ({ getStorageObject: vi.fn(), putStorageObject: vi.fn(), putStorageObjectWithStatus: vi.fn() }));
vi.mock("../src/storage/s3-upload.ts", () => storage);
vi.mock("@openpixo/release", async (original) => ({
  ...await original<typeof import("@openpixo/release")>(), UPDATE_TRUST_ROOTS: [],
}));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

async function fixture() {
  const artifactsDir = mkdtempSync(join(tmpdir(), "pixo-unsigned-"));
  dirs.push(artifactsDir);
  writeFileSync(join(artifactsDir, "setup.exe"), "fixture installer");
  writeFileSync(join(artifactsDir, "payload.7z"), "fixture payload");
  vi.stubEnv("PIXO_UPDATE_SIGNING_KEY_FILE", "");
  for (const [name, value] of Object.entries({ ACCESS_KEY_ID: "fixture", SECRET_ACCESS_KEY: "fixture", BUCKET: "fixture", ENDPOINT: "https://storage.example.test", REGION: "auto" })) {
    vi.stubEnv("RELEASE_STORAGE_" + name, value);
  }
  const options = { version: "1.1.0", channel: "stable", artifactsDir, allowUnsigned: true };
  const metadata = await generateMetadata(options);
  return { metadata, options };
}

it("publishes a checked unsigned release only by explicit choice and marks the site unsigned", async () => {
  const { options, metadata } = await fixture();
  const manifestPath = join(options.artifactsDir, "site.json");
  await expect(updateSiteManifest({ ...options, allowUnsigned: false, manifestPath })).rejects.toThrow(/unsigned/);
  storage.getStorageObject.mockResolvedValue(null);
  storage.putStorageObjectWithStatus.mockResolvedValue({ ok: true, status: 200 });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  evidence.mockRejectedValueOnce(new Error("missing release evidence"));
  await expect(publishRelease(options)).rejects.toThrow(/release evidence/);
  expect(storage.getStorageObject).not.toHaveBeenCalled();
  await publishRelease(options);
  expect(evidence).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls.flat().join(" ")).toMatch(/unsigned/i);
  expect(metadata.platforms.win.signed).toBe(false);
  expect(metadata.updateSignature).toBeUndefined();
  expect(JSON.parse(storage.putStorageObject.mock.calls[0][0].body.toString())).toEqual(metadata);
  await updateSiteManifest({ ...options, manifestPath });
  expect(JSON.parse(readFileSync(manifestPath, "utf8")).current.signed).toBe(false);
});

it("rejects invalid signatures, false signing claims, origin changes and changed artifacts", async () => {
  const { options, metadata } = await fixture();
  await expect(verifyPublicFeed({ ...metadata, updateSignature: { issuedAt: 1, expiresAt: 2, signature: "invalid" } })).rejects.toThrow(/signature/);
  await expect(publishRelease({ ...options, verifySignature: async () => ({ signed: false, status: "HashMismatch" }) })).rejects.toThrow(/HashMismatch/);
  await expect(publishRelease({ ...options, verifySignature: async () => ({ signed: true, status: "Valid" }) })).rejects.toThrow(/regenerate/);
  metadata.platforms.win.artifacts.installer.url = "https://other.example.test/releases/1.1.0/setup.exe";
  await expect(verifyPublicFeed(metadata)).rejects.toThrow(/origin/);
  writeFileSync(join(options.artifactsDir, "payload.7z"), "changed");
  await expect(publishRelease(options)).rejects.toThrow(/artifact changed/);
  expect(storage.putStorageObject).not.toHaveBeenCalled();
  expect(storage.putStorageObjectWithStatus).not.toHaveBeenCalled();
});
