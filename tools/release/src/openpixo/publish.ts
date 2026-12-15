import { requireReleaseEvidence } from "./release-evidence.ts";
import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { signPublicFeed, verifyPublicFeed } from "./feed-signature.ts";
import { join } from "node:path";
import { OPENPIXO_DOWNLOADS_ORIGIN } from "@openpixo/release";

import { contentType, storageConfigFromEnv } from "../storage/common.ts";
import { getStorageObject, putStorageObject, putStorageObjectWithStatus, type StorageConfig } from "../storage/s3-upload.ts";
import { verifyAuthenticode, type AuthenticodeVerifier } from "./authenticode.ts";
import { allowedUrl, compareVersions, sha256File, validateRelease } from "./common.ts";
import { CHECKSUMS_FILE, checksumText, parseMetadata, readMetadata, releaseOrigin, validateMinimumVersion, type MinimumVersion, type ReleaseMetadata } from "./metadata.ts";

const IMMUTABLE = "public, max-age=31536000, immutable";
const LATEST = "public, max-age=60, must-revalidate";
type ReleaseOptions = {
  artifactsDir: string;
  version: string;
  channel: string;
  /** Print the plan and public URLs without touching storage. The CLI defaults to this. */
  dryRun?: boolean;
  allowUnsigned?: boolean;
  verifySignature?: AuthenticodeVerifier;
};
export type Upload = { objectKey: string; bodyPath: string; cacheControl: string };
export type PublicUrls = { installer: string; checksums: string; metadata: string; feed: string };

function storageFromEnv(): StorageConfig {
  const storage = storageConfigFromEnv();
  allowedUrl(storage.endpointUrl);
  return storage;
}

export async function planPublish(options: ReleaseOptions): Promise<Upload[]> {
  const metadata = readMetadata(options.artifactsDir, options.version, options.channel);
  const artifacts = Object.values(metadata.platforms.win.artifacts);
  for (const artifact of artifacts) {
    const path = join(options.artifactsDir, artifact.name);
    if (statSync(path).size !== artifact.size || await sha256File(path) !== artifact.sha256
      || readFileSync(`${path}.sha256`, "utf8") !== `${artifact.sha256}\n`) {
      throw new Error(`artifact changed after metadata generation: ${artifact.name}`);
    }
  }
  if (readFileSync(join(options.artifactsDir, CHECKSUMS_FILE), "utf8") !== checksumText(artifacts)) {
    throw new Error(`${CHECKSUMS_FILE} does not match metadata`);
  }
  const names = artifacts.flatMap((artifact) => [artifact.name, `${artifact.name}.sha256`]);
  names.push(CHECKSUMS_FILE, "metadata.json");
  return [
    ...names.map((name) => ({ objectKey: `releases/${options.version}/${name}`, bodyPath: join(options.artifactsDir, name), cacheControl: IMMUTABLE })),
    { objectKey: `updates/${options.channel}/latest/metadata.json`, bodyPath: join(options.artifactsDir, "metadata.json"), cacheControl: LATEST },
  ];
}

export function publicUrls(metadata: ReleaseMetadata): PublicUrls {
  const origin = releaseOrigin(metadata);
  const release = `${origin}/releases/${metadata.releaseVersion}`;
  return {
    installer: metadata.platforms.win.artifacts.installer.url,
    checksums: `${release}/${CHECKSUMS_FILE}`,
    metadata: `${release}/metadata.json`,
    feed: `${origin}/updates/${metadata.channel}/latest/metadata.json`,
  };
}

/**
 * The installer on disk is re-verified at publish time
 * (not trusted from metadata), and metadata must record that same result, so
 * the feed and download page never claim a signature the bytes lack.
 */
export async function releaseSignature(options: ReleaseOptions, metadata: ReleaseMetadata): Promise<string | null> {
  const installer = join(options.artifactsDir, metadata.platforms.win.artifacts.installer.name);
  const signature = await (options.verifySignature ?? verifyAuthenticode)(installer);
  if (signature.signed !== metadata.platforms.win.signed) {
    throw new Error(`metadata records signed: ${metadata.platforms.win.signed} but the installer is ${signature.status}; regenerate metadata`);
  }
  if (!signature.signed) {
    if (options.allowUnsigned === true && signature.status === "NotSigned" && signature.signer == null && metadata.platforms.win.signer == null) return null;
    return `installer Authenticode status is ${signature.status}`;
  }
  if (!signature.signer || metadata.platforms.win.signer !== signature.signer ||
      signature.signer !== process.env.PIXO_WIN_SIGN_PUBLISHER) return "installer publisher does not match PIXO_WIN_SIGN_PUBLISHER";
  return null;
}

export async function publishRelease(options: ReleaseOptions): Promise<Upload[]> {
  const plan = await planPublish(options);
  const metadata = readMetadata(options.artifactsDir, options.version, options.channel);
  const urls = publicUrls(metadata);
  const unsignedReason = await releaseSignature(options, metadata);
  const unsigned = metadata.platforms.win.signed === false;
  const prefix = options.dryRun ? "[dry-run] " : "";
  if (releaseOrigin(metadata) !== OPENPIXO_DOWNLOADS_ORIGIN) {
    console.log(`${prefix}note: release builds read ${OPENPIXO_DOWNLOADS_ORIGIN}; this release is served from ${releaseOrigin(metadata)}`);
  }
  if (options.dryRun) {
    for (const upload of plan) console.log(`[dry-run] PUT ${upload.objectKey} <- ${upload.bodyPath}`);
    printUrls(urls, prefix);
    const blocked = unsignedReason ?? await verifyPublicFeed(metadata).then(() => null, () => "invalid or missing update signature");
    console.log(blocked == null
      ? unsigned ? "[dry-run] WARNING: unsigned Windows installer. Metadata and download page must report signed: false."
        : "[dry-run] installer verified. Execution also requires the release checks."
      : `[dry-run] --execute would be refused: ${blocked}`);
    return plan;
  }
  if (unsignedReason != null) {
    throw new Error(`refusing to publish an unsigned build or wrong publisher: ${unsignedReason}`);
  }
  await verifyPublicFeed(metadata);
  if (unsigned) console.warn("WARNING: publishing an unsigned Windows installer. Windows may show Unknown publisher. Metadata records signed: false.");
  const metadataBytes = readFileSync(join(options.artifactsDir, "metadata.json"));
  if (JSON.stringify(parseMetadata(metadataBytes, options.version, options.channel)) !== JSON.stringify(metadata)) {
    throw new Error("Release metadata changed during validation");
  }
  await requireReleaseEvidence(metadata, metadataBytes);
  const storage = storageFromEnv();
  const pointer = await forwardPointerCondition(storage, options);
  for (const upload of plan) {
    const body = upload.objectKey.endsWith("/metadata.json") ? metadataBytes : readFileSync(upload.bodyPath);
    const artifact = Object.values(metadata.platforms.win.artifacts).find((entry) => upload.objectKey.endsWith("/" + entry.name));
    if (artifact && createHash("sha256").update(body).digest("hex") !== artifact.sha256) {
      throw new Error("Artifact changed before upload");
    }
    const request = { ...storage, body, objectKey: upload.objectKey, cacheControl: upload.cacheControl, contentType: contentType(upload.bodyPath) };
    if (upload.cacheControl === IMMUTABLE) {
      const result = await putStorageObjectWithStatus({ ...request, headers: { "if-none-match": "*" } });
      if (!result.ok) {
        const existing = result.status === 412 ? await getStorageObject({ ...storage, objectKey: upload.objectKey }) : null;
        if (!existing?.bytes.equals(body)) throw new Error(`immutable upload failed (${result.status}): ${upload.objectKey}`);
      }
    } else if (pointer == null) {
      console.log(`${upload.objectKey} already points at ${options.version}; left unchanged`);
      continue;
    } else {
      await putStorageObject({ ...request, headers: pointer });
    }
    console.log(`published ${upload.objectKey}`);
  }
  printUrls(urls, prefix);
  return plan;
}

/**
 * Publish only ever moves a channel's feed forward. The live pointer is read
 * once, before anything is uploaded:
 * - an older version is refused; moving the feed backwards is `rollback`'s job;
 * - the same version leaves the pointer alone (a re-run after a crash keeps
 *   any floor `set-min-version` has put on it since), so this returns null;
 * - a newer version is written only over the exact pointer that was read
 *   (If-Match), or only while there is still none (If-None-Match), so a
 *   publish or rollback that lands in between fails this one instead of
 *   being overwritten.
 */
async function forwardPointerCondition(storage: StorageConfig, options: ReleaseOptions): Promise<Record<string, string> | null> {
  const objectKey = `updates/${options.channel}/latest/metadata.json`;
  const current = await getStorageObject({ ...storage, objectKey });
  if (!current) return { "if-none-match": "*" };
  const currentVersion = (JSON.parse(current.text) as { releaseVersion: string }).releaseVersion;
  parseMetadata(current.bytes, currentVersion, options.channel);
  const order = compareVersions(options.version, currentVersion);
  if (order < 0) {
    throw new Error(`refusing to publish ${options.version}: the ${options.channel} feed already serves ${currentVersion}; use "rollback --version ${options.version}" to move it back on purpose`);
  }
  if (order === 0) return null;
  if (!current.etag) throw new Error("latest metadata has no ETag; cannot safely replace the pointer");
  return { "if-match": current.etag };
}

function printUrls(urls: PublicUrls, prefix: string): void {
  console.log(`${prefix}installer: ${urls.installer}`);
  console.log(`${prefix}checksums: ${urls.checksums}`);
  console.log(`${prefix}metadata:  ${urls.metadata}`);
  console.log(`${prefix}feed:      ${urls.feed}`);
}

/**
 * Raises or clears the minimum usable version on the live feed without a new
 * build, for a problem found after the fixed release already went out. Only the
 * mutable feed changes; the release's own immutable metadata keeps what it shipped
 * with, so a later rollback to that release also drops this floor.
 */
export async function setMinimumVersion(options: {
  channel: string;
  /** null clears the floor. */
  minimumVersion: MinimumVersion | null;
  dryRun?: boolean;
}): Promise<void> {
  const storage = storageFromEnv();
  const objectKey = `updates/${options.channel}/latest/metadata.json`;
  const current = await getStorageObject({ ...storage, objectKey });
  if (!current) throw new Error(`missing current metadata: ${objectKey}`);
  const currentVersion = (JSON.parse(current.text) as { releaseVersion: string }).releaseVersion;
  const metadata = parseMetadata(current.bytes, currentVersion, options.channel);
  if (options.minimumVersion != null) validateMinimumVersion(options.minimumVersion, currentVersion, options.channel);
  const { control, ...rest } = metadata;
  const { app: _previous, ...otherControls } = control ?? {};
  const nextControl = { ...otherControls, ...(options.minimumVersion == null ? {} : { app: { version: options.minimumVersion } }) };
  const next: ReleaseMetadata = { ...rest, ...(Object.keys(nextControl).length === 0 ? {} : { control: nextControl }) };
  const description = options.minimumVersion == null ? "cleared" : options.minimumVersion.min;
  if (options.dryRun) {
    console.log(`[dry-run] PUT ${objectKey}: minimum version ${description} (latest release ${currentVersion})`);
    return;
  }
  if (!current.etag) throw new Error("latest metadata has no ETag; cannot safely replace the pointer");
  // Refresh even a recently expired pointer only after authenticating its original bytes.
  await verifyPublicFeed(metadata, metadata.updateSignature?.issuedAt);
  const signed = await signPublicFeed(next, metadata.updateSignature?.issuedAt);
  await putStorageObject({
    ...storage,
    objectKey,
    body: Buffer.from(`${JSON.stringify(signed, null, 2)}\n`),
    contentType: contentType(objectKey),
    cacheControl: LATEST,
    headers: { "if-match": current.etag },
  });
  console.log(`${objectKey}: minimum version ${description} (latest release ${currentVersion})`);
}

export async function rollbackRelease(options: { version: string; channel: string; dryRun?: boolean }): Promise<void> {
  validateRelease(options.version, options.channel);
  const storage = storageFromEnv();
  const objectKey = `updates/${options.channel}/latest/metadata.json`;
  const current = await getStorageObject({ ...storage, objectKey });
  if (!current) throw new Error(`missing current metadata: ${objectKey}`);
  const currentVersion = (JSON.parse(current.text) as { releaseVersion: string }).releaseVersion;
  const live = parseMetadata(current.bytes, currentVersion, options.channel);
  if (compareVersions(options.version, currentVersion) >= 0) throw new Error("rollback version must be earlier than latest");
  const sourceKey = `releases/${options.version}/metadata.json`;
  const source = await getStorageObject({ ...storage, objectKey: sourceKey });
  if (!source) throw new Error(`missing published metadata: ${sourceKey}`);
  const archived = parseMetadata(source.bytes, options.version, options.channel);
  if (options.dryRun) {
    console.log(`[dry-run] PUT ${objectKey} <- ${sourceKey} (${currentVersion} -> ${options.version})`);
    return;
  }
  if (!current.etag) throw new Error("latest metadata has no ETag; cannot safely replace the pointer");
  await verifyPublicFeed(live, live.updateSignature?.issuedAt);
  await verifyPublicFeed(archived, archived.updateSignature?.issuedAt);
  const withdrawn = await signPublicFeed(archived, live.updateSignature?.issuedAt);
  const body = Buffer.from(`${JSON.stringify(withdrawn, null, 2)}\n`);
  await putStorageObject({ ...storage, objectKey, body, contentType: contentType(objectKey), cacheControl: LATEST, headers: { "if-match": current.etag } });
  console.log(`rolled back ${objectKey}: ${currentVersion} -> ${options.version}`);
}
