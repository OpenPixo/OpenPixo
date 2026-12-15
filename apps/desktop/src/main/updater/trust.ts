import { createHash } from "node:crypto";
import { join } from "node:path";
import { isPublicReleaseChannel, isPublicReleaseVersion, OPENPIXO_DOWNLOADS_ORIGIN, UPDATE_TRUST_ROOTS, updateSigningBytes, verifyUpdateMetadata } from "@openpixo/release";
import type { DesktopUpdaterConfig } from "./config.js";
import { compareVersions, releaseKey, releaseMatchesCandidate, selectUpdateCandidate } from "./feed.js";
import type { UpdateReleaseRef } from "./store.js";
import { isRecord, readJsonStrict, writeJson } from "./support.js";

/** The original feed has no cryptographic identity. Check the pinned HTTPS
 * origin and retain the last accepted artifact digests across restarts.
 * Never treat a missing or invalid configured signature as this format. */
function legacyRecord(body: Record<string, unknown>, config: DesktopUpdaterConfig, now: Date) {
  if (!isPublicReleaseChannel(config.channel) || body.channel !== config.channel || body.version !== 1
    || body.releaseState !== "complete" || typeof body.releaseVersion !== "string"
    || !isPublicReleaseVersion(body.releaseVersion, config.channel)) {
    throw new Error("Invalid release channel or version");
  }
  const generatedAt = typeof body.generatedAt === "string" ? Date.parse(body.generatedAt) : NaN;
  const issuedAt = typeof body.updatedAt === "string" ? Date.parse(body.updatedAt) : generatedAt;
  if (!Number.isFinite(generatedAt) || !Number.isFinite(issuedAt) || generatedAt > issuedAt || issuedAt > now.getTime() + 300_000) {
    throw new Error("Invalid release timestamp");
  }
  const digest = (data: Record<string, unknown>) => createHash("sha256").update(updateSigningBytes(data, 0, 0)).digest("hex");
  return { issuedAt, signature: digest(body), version: body.releaseVersion, artifacts: digest({ platforms: body.platforms }) };
}

/** The watermark lives outside the disposable download cache. */
export async function authenticateFeed(
  body: Record<string, unknown>, config: DesktopUpdaterConfig, now: Date, record: boolean,
): Promise<"withdrawn" | undefined> {
  const legacy = UPDATE_TRUST_ROOTS.length === 0 && !("updateSignature" in body);
  const auth = legacy ? legacyRecord(body, config, now)
    : await verifyUpdateMetadata(body, config.channel, now.getTime(), UPDATE_TRUST_ROOTS);
  const win = isRecord(body.platforms) && body.platforms.win;
  if (config.platform !== "win32" || config.arch !== "x64" || !isRecord(win)
    || win.channel !== config.channel || win.arch !== config.arch || typeof win.signed !== "boolean"
    || (win.signed ? (legacy || typeof win.signer !== "string" || !win.signer.trim()) : win.signer != null)
    || win.enabled !== true || !isRecord(win.artifacts) || !isRecord(win.artifacts.installer)) {
    throw new Error("Invalid Windows update or signing status");
  }
  for (const item of Object.values(win.artifacts)) {
    if (!isRecord(item) || typeof item.name !== "string" || !/^[a-z0-9][a-z0-9._ -]*$/i.test(item.name)
      || item.url !== `${OPENPIXO_DOWNLOADS_ORIGIN}/releases/${body.releaseVersion}/${encodeURIComponent(item.name)}`
      || item.sha256Url !== `${item.url}.sha256` || typeof item.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(item.sha256)
      || item.sha512 != null || item.sha512Digest != null || !Number.isSafeInteger(item.size) || Number(item.size) <= 0) {
      throw new Error("Invalid update artifact or origin");
    }
  }
  const path = join(config.runtimeBase, `update-trust-${config.channel}.json`);
  const seen = await readJsonStrict<unknown>(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (seen !== undefined) {
    if (!isRecord(seen) || typeof seen.issuedAt !== "number" || !Number.isSafeInteger(seen.issuedAt)
      || auth.issuedAt < seen.issuedAt || (auth.issuedAt === seen.issuedAt && auth.signature !== seen.signature)) {
      throw new Error("Rejected stale update metadata");
    }
    // A deliberately repointed legacy feed withdraws pending bytes. Retain
    // the highest observed version and refuse replay of the withdrawn offer.
    if ("version" in auth && typeof seen.version === "string" && record && typeof body.updatedAt === "string"
      && compareVersions(auth.version, seen.version) < 0) {
      await writeJson(path, { ...seen, issuedAt: auth.issuedAt, signature: auth.signature });
      return "withdrawn";
    }
    if ("version" in auth && (typeof seen.version !== "string" || compareVersions(auth.version, seen.version) < 0
      || (auth.version === seen.version && auth.artifacts !== seen.artifacts))) {
      throw new Error("Rejected older release or changed immutable artifacts");
    }
    if (auth.issuedAt === seen.issuedAt) return;
  }
  if (!record) throw new Error("Check for updates again before applying the download");
  await writeJson(path, "version" in auth ? auth : { issuedAt: auth.issuedAt, signature: auth.signature });
}

/** The cache stores convenience copies of the version, checksum and artifact.
 * Reconstruct them from the accepted metadata before using any cached bytes. */
export async function authenticateCachedRelease(ref: UpdateReleaseRef, config: DesktopUpdaterConfig, now: Date): Promise<void> {
  await authenticateFeed(ref.metadata, config, now, false);
  const selected = selectUpdateCandidate(ref.metadata, config, ref.artifact.type === "payload");
  if (!selected.ok || !releaseMatchesCandidate(ref, selected.candidate)
    || selected.candidate.artifact.type !== ref.artifact.type
    || selected.candidate.artifact.name !== ref.artifact.name
    || releaseKey(selected.candidate, selected.candidate.checksum) !== ref.key
    || compareVersions(ref.version, config.currentVersion) < 0) {
    throw new Error("Cached release does not match the accepted update");
  }
}
