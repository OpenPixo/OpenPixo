export const EXACT_RELEASE_NAME_PATTERN = /^[a-z0-9]{1,12}$/;
export const RESERVED_RELEASE_NAMES = Object.freeze(["local"] as const);

/** Counted lanes are prerelease or a data-defined exact release name. */
export type CountedReleaseChannel = string;
export type ReleaseChannel = CountedReleaseChannel | "stable";
export type ReleasePlatform = "mac" | "macIntel" | "win" | "linux";

export type ParsedReleaseVersion =
  | {
      baseVersion: string;
      channel: CountedReleaseChannel;
      number: number;
      releaseVersion: string;
    }
  | {
      baseVersion: string;
      channel: "stable";
      releaseVersion: string;
    };

export type ReleaseBaseVersionTuple = readonly [number, number, number];

export type ReleaseChannelDescriptor = {
  appId: string;
  baseVersionField: "baseVersion";
  channel: ReleaseChannel;
  counterField: "releaseNumber" | null;
  displayLabel: string;
  githubReleaseEnabled: boolean;
  internal: boolean;
  productName: string;
  releaseVersionField: "releaseVersion";
  storagePrefix: ReleaseChannel;
};

export type ReleaseInstallIdentity = {
  appId: string;
  executableName: string;
  productName: string;
};

export const RELEASE_CHANNELS = Object.freeze({
  BETA: "beta",
  PRERELEASE: "prerelease",
  STABLE: "stable",
} as const);

export const RELEASE_PLATFORM_NAMESPACE_SUFFIXES = Object.freeze({
  linux: "linux",
  mac: "",
  macIntel: "intel",
  win: "win",
} as const satisfies Record<ReleasePlatform, string>);

const PRODUCT_NAME = "OpenPixo";
const DEFAULT_NAMESPACE = "openpixo";

const descriptors: Record<"prerelease" | "stable", ReleaseChannelDescriptor> = {
  prerelease: {
    appId: "io.openpixo.desktop.prerelease",
    baseVersionField: "baseVersion",
    channel: "prerelease",
    counterField: "releaseNumber",
    displayLabel: "Prerelease",
    githubReleaseEnabled: false,
    internal: true,
    productName: `${PRODUCT_NAME} Prerelease`,
    releaseVersionField: "releaseVersion",
    storagePrefix: "prerelease",
  },
  stable: {
    appId: "io.openpixo.desktop",
    baseVersionField: "baseVersion",
    channel: "stable",
    counterField: null,
    displayLabel: "Stable",
    githubReleaseEnabled: true,
    internal: false,
    productName: PRODUCT_NAME,
    releaseVersionField: "releaseVersion",
    storagePrefix: "stable",
  },
};

export function isReleaseChannel(value: unknown): value is ReleaseChannel {
  return typeof value === "string"
    && value !== "local"
    && (value === "stable" || value === "prerelease" || EXACT_RELEASE_NAME_PATTERN.test(value));
}

export function releaseChannelDescriptor(channel: string): ReleaseChannelDescriptor {
  if (!isReleaseChannel(channel)) {
    throw new Error(`RELEASE_CHANNEL must be stable, prerelease, or a non-reserved exact name matching [a-z0-9]{1,12}; got ${channel}`);
  }
  if (channel === "stable" || channel === "prerelease") return descriptors[channel];
  const displayLabel = channel[0]!.toUpperCase() + channel.slice(1);
  return {
    appId: `io.openpixo.desktop.${channel}`,
    baseVersionField: "baseVersion",
    channel,
    counterField: "releaseNumber",
    displayLabel,
    githubReleaseEnabled: false,
    internal: true,
    productName: `${PRODUCT_NAME} ${displayLabel}`,
    releaseVersionField: "releaseVersion",
    storagePrefix: channel,
  };
}

export function releaseChannelFromVersion(version: string | null | undefined): ReleaseChannel | null {
  if (version == null || version.length === 0) return null;
  const match = /^\d+\.\d+\.\d+-([a-z0-9]{1,12})\.\d+$/.exec(version);
  if (isReleaseChannel(match?.[1])) return match[1];
  // Development builds such as `beta-internal.N` are not public exact
  // versions, but they still inherit the corresponding updater feed.
  if (/(?:^|[-.])beta(?:[-.]|$)/i.test(version)) return "beta";
  if (/(?:^|[-.])prerelease(?:[-.]|$)/i.test(version)) return "prerelease";
  return null;
}

export function releaseChannelFromNamespace(namespace: string, defaultNamespace = DEFAULT_NAMESPACE): ReleaseChannel | null {
  if (namespace === defaultNamespace || isReleaseChannelNamespace(namespace, "stable")) return "stable";
  const match = /^release-([a-z0-9]{1,12})(?:$|[-_.])/.exec(namespace);
  return isReleaseChannel(match?.[1]) ? match[1] : null;
}

export function isReleaseChannelNamespace(namespace: string, channel: ReleaseChannel): boolean {
  return new RegExp(`^release-${channel}(?:$|[-_.])`, "i").test(namespace);
}

export function releaseNamespace(channel: ReleaseChannel, platform: ReleasePlatform = "mac"): string {
  const suffix = RELEASE_PLATFORM_NAMESPACE_SUFFIXES[platform];
  return suffix.length === 0 ? `release-${channel}` : `release-${channel}-${suffix}`;
}

export function releaseInstallIdentity(channel: ReleaseChannel): ReleaseInstallIdentity {
  const descriptor = releaseChannelDescriptor(channel);
  return {
    appId: descriptor.appId,
    executableName: descriptor.productName,
    productName: descriptor.productName,
  };
}

export function parseCountedReleaseVersion(
  value: string,
  channel: CountedReleaseChannel,
): { baseVersion: string; number: number; releaseVersion: string } | null {
  const match = new RegExp(`^(\\d+\\.\\d+\\.\\d+)-${channel}\\.(\\d+)$`).exec(value);
  if (match?.[1] == null || match[2] == null) return null;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return { baseVersion: match[1], number, releaseVersion: value };
}

export function parseStableReleaseVersion(value: string): { baseVersion: string; releaseVersion: string } | null {
  return /^\d+\.\d+\.\d+$/.test(value) ? { baseVersion: value, releaseVersion: value } : null;
}

export function parseReleaseBaseVersion(value: string): ReleaseBaseVersionTuple | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (match?.[1] == null || match[2] == null || match[3] == null) return null;
  const parsed: ReleaseBaseVersionTuple = [Number(match[1]), Number(match[2]), Number(match[3])];
  return parsed.every((part) => Number.isSafeInteger(part) && part >= 0) ? parsed : null;
}

export function compareReleaseBaseVersions(left: ReleaseBaseVersionTuple, right: ReleaseBaseVersionTuple): number {
  for (let index = 0; index < 3; index += 1) {
    const leftPart = left[index] ?? 0;
    const rightPart = right[index] ?? 0;
    if (leftPart > rightPart) return 1;
    if (leftPart < rightPart) return -1;
  }
  return 0;
}

export function parseReleaseVersion(value: string, channel: ReleaseChannel): ParsedReleaseVersion {
  if (channel === "stable") {
    const parsed = parseStableReleaseVersion(value);
    if (parsed == null) throw new Error(`stable release version must be x.y.z; got ${value}`);
    return { ...parsed, channel };
  }
  const parsed = parseCountedReleaseVersion(value, channel);
  if (parsed == null) throw new Error(`${channel} release version must be x.y.z-${channel}.N; got ${value}`);
  return { ...parsed, channel };
}

export function formatReleaseVersion(channel: CountedReleaseChannel, baseVersion: string, number: number): string {
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error(`${channel} release number must be a positive integer; got ${String(number)}`);
  }
  return `${baseVersion}-${channel}.${number}`;
}

export function releaseMetadataVersionFields(channel: ReleaseChannel, releaseVersion: string): Record<string, unknown> {
  const descriptor = releaseChannelDescriptor(channel);
  const parsed = parseReleaseVersion(releaseVersion, channel);
  const baseVersion = parsed.baseVersion;
  if (!("number" in parsed)) {
    return {
      [descriptor.baseVersionField]: baseVersion,
      releaseVersion,
      stableVersion: baseVersion,
    };
  }
  if (descriptor.counterField == null) {
    throw new Error(`${channel} release channel is missing a counter field`);
  }
  return {
    [descriptor.baseVersionField]: baseVersion,
    [descriptor.counterField]: parsed.number,
    releaseVersion,
  };
}

/**
 * OpenPixo public distribution (ADR 0005): an R2 bucket served through the
 * `downloads` custom domain on the openpixo.com Cloudflare zone. Immutable
 * release files live under `releases/<version>/`; each public channel's
 * mutable update feed is `updates/<channel>/latest/metadata.json`.
 */
export const OPENPIXO_DOWNLOADS_ORIGIN = "https://downloads.openpixo.com";

/** The only channels with a hosted public feed. Other descriptors stay test identities. */
export const PUBLIC_RELEASE_CHANNELS = Object.freeze(["stable", "beta"] as const);
export type PublicReleaseChannel = (typeof PUBLIC_RELEASE_CHANNELS)[number];

export function isPublicReleaseChannel(value: unknown): value is PublicReleaseChannel {
  return value === "stable" || value === "beta";
}

/** True when `version` is the exact public version form of `channel` (x.y.z or x.y.z-beta.N). */
export function isPublicReleaseVersion(version: string, channel: PublicReleaseChannel): boolean {
  return channel === "stable"
    ? parseStableReleaseVersion(version) != null
    : parseCountedReleaseVersion(version, channel) != null;
}

export function publicUpdateFeedUrl(channel: PublicReleaseChannel, origin: string = OPENPIXO_DOWNLOADS_ORIGIN): string {
  if (!isPublicReleaseChannel(channel)) throw new Error(`no public update feed for channel ${String(channel)}`);
  return `${origin.replace(/\/+$/, "")}/updates/${channel}/latest/metadata.json`;
}

/** Ed25519 SPKI (DER, base64). Provision public keys via a reviewed source
 * change. Without pins, public releases retain the legacy HTTPS feed. */
export const UPDATE_TRUST_ROOTS: readonly string[] = Object.freeze([]);
export const UPDATE_SIGNATURE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1_000;

export type UpdateSignature = {
  issuedAt: number;
  expiresAt: number;
  signature: string;
};

/** Sign all JSON fields, including both version floors, the content digests,
 * and timestamps. Object order and presentation whitespace are immaterial. */
export function updateSigningBytes(metadata: Record<string, unknown>, issuedAt: number, expiresAt: number): Uint8Array<ArrayBuffer> {
  const { updateSignature: _old, ...body } = metadata;
  const text = JSON.stringify(["openpixo-update/1", issuedAt, expiresAt, body], (_key, value: unknown) => {
    if (value == null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  });
  return new TextEncoder().encode(text);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

/** Only callers handling an authenticated, immutable archive (for renewal)
 * may use the issued time as the verification clock. Never trust feed keys. */
export async function verifyUpdateMetadata(
  metadata: Record<string, unknown>,
  channel: string,
  now: number,
  roots: readonly string[] = UPDATE_TRUST_ROOTS,
): Promise<UpdateSignature> {
  const auth = metadata.updateSignature as UpdateSignature | undefined;
  if (!auth || !Number.isSafeInteger(auth.issuedAt) || !Number.isSafeInteger(auth.expiresAt)
    || typeof auth.signature !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(auth.signature)) {
    throw new Error("Missing or malformed update signature");
  }
  if (!Number.isSafeInteger(now) || auth.issuedAt > now + 300_000 || auth.expiresAt <= now
    || auth.expiresAt <= auth.issuedAt || auth.expiresAt - auth.issuedAt > UPDATE_SIGNATURE_LIFETIME_MS) {
    throw new Error("Expired or invalid update signature lifetime");
  }
  if (!isPublicReleaseChannel(channel) || metadata.channel !== channel || metadata.version !== 1
    || metadata.releaseState !== "complete" || typeof metadata.releaseVersion !== "string"
    || !isPublicReleaseVersion(metadata.releaseVersion, channel)) {
    throw new Error("Update does not match this release channel");
  }
  const data = updateSigningBytes(metadata, auth.issuedAt, auth.expiresAt);
  const signature = fromBase64(auth.signature);
  for (const root of roots) {
    const key = await crypto.subtle.importKey("spki", fromBase64(root), "Ed25519", false, ["verify"]);
    if (await crypto.subtle.verify("Ed25519", key, signature, data)) return auth;
  }
  throw new Error("Untrusted update signature");
}
