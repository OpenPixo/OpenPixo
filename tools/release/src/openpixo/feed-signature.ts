import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  OPENPIXO_DOWNLOADS_ORIGIN, UPDATE_SIGNATURE_LIFETIME_MS, UPDATE_TRUST_ROOTS,
  updateSigningBytes, verifyUpdateMetadata,
} from "@openpixo/release";
import type { ReleaseMetadata } from "./metadata.ts";

/** The metadata signer and Windows code signer are independent. Only public
 * verification keys ship. No release command accepts a key supplied by a feed. */
export async function verifyPublicFeed(metadata: ReleaseMetadata, now = Date.now()): Promise<void> {
  const win = metadata.platforms.win;
  if (win.arch !== "x64" || typeof win.signed !== "boolean" || (win.signed ? !win.signer : win.signer != null)) {
    throw new Error("Invalid Windows signing status");
  }
  for (const artifact of Object.values(win.artifacts)) {
    if (!/^[a-z0-9][a-z0-9._ -]*$/i.test(artifact.name) || artifact.size <= 0 ||
      artifact.url !== `${OPENPIXO_DOWNLOADS_ORIGIN}/releases/${metadata.releaseVersion}/${encodeURIComponent(artifact.name)}`) {
      throw new Error("Invalid public release artifact or origin");
    }
  }
  if (UPDATE_TRUST_ROOTS.length > 0 || "updateSignature" in metadata) {
    await verifyUpdateMetadata(metadata, metadata.channel, now, UPDATE_TRUST_ROOTS);
  }
}

export async function signPublicFeed(metadata: ReleaseMetadata, previousIssuedAt = 0): Promise<ReleaseMetadata> {
  const path = process.env.PIXO_UPDATE_SIGNING_KEY_FILE;
  if (!path && UPDATE_TRUST_ROOTS.length === 0 && !("updateSignature" in metadata)) {
    const next = { ...metadata, updatedAt: new Date().toISOString() };
    await verifyPublicFeed(next);
    return next;
  }
  if (!path) throw new Error("PIXO_UPDATE_SIGNING_KEY_FILE is required to sign update metadata");
  const key = createPrivateKey(readFileSync(path));
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Expected an Ed25519 update key");
  const issuedAt = Math.max(Date.now(), previousIssuedAt + 1);
  const expiresAt = issuedAt + UPDATE_SIGNATURE_LIFETIME_MS;
  const signature = sign(null, updateSigningBytes(metadata, issuedAt, expiresAt), key).toString("base64");
  const signed = { ...metadata, updateSignature: { issuedAt, expiresAt, signature } };
  await verifyPublicFeed(signed);
  return signed;
}
