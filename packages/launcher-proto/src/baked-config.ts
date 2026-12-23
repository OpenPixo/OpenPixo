/**
 * The settings an installer carries in `openpixo-config.json`.
 *
 * `tools/pack` writes the file, the packaged launcher reads it and hands part
 * of it to the daemon as environment variables. All three go through this
 * module, so a setting added to a table below reaches the daemon without being
 * copied by hand. Installed copies already hold these files: never rename a
 * key, and keep reading files that lack newer keys or hold retired ones.
 */

/** Settings the installed daemon receives, by the environment name it reads. None is a secret. */
export const BAKED_DAEMON_ENV = {
  appVersion: "PIXO_APP_VERSION",
  /** OpenPixo Cloud. The key is a public client key. */
  cloudUrl: "PIXO_CLOUD_URL",
  cloudAnonKey: "PIXO_CLOUD_ANON_KEY",
  cloudAgentUrl: "PIXO_AGENT_URL",
  cloudCharacterUrl: "PIXO_CHARACTER_URL",
  updateMetadataUrl: "PIXO_UPDATE_METADATA_URL",
  /** OpenPixo's usage-events Worker. Nothing is sent until the user agrees. */
  usageEventsUrl: "PIXO_USAGE_EVENTS_URL",
} as const;

/** Settings the launcher uses itself, to find its files and its namespace. */
export const BAKED_LAUNCHER_KEYS = [
  "daemonCliEntryRelative",
  "daemonSidecarEntryRelative",
  "namespace",
  "namespaceBaseRoot",
  "nodeCommandRelative",
  "resourceRoot",
  "webOutputMode",
  "webSidecarEntryRelative",
  "webStandaloneRoot",
] as const;

type BakedDaemonKey = keyof typeof BAKED_DAEMON_ENV;
export type BakedConfigKey = BakedDaemonKey | (typeof BAKED_LAUNCHER_KEYS)[number];
export type BakedConfig = { [Key in BakedConfigKey]?: string | undefined };
/** The addresses the app talks to: every daemon setting except the version. */
export type BakedServices = { [Key in Exclude<BakedDaemonKey, "appVersion">]?: string | undefined };

const DAEMON_KEYS = Object.keys(BAKED_DAEMON_ENV) as BakedDaemonKey[];
const SERVICE_KEYS = DAEMON_KEYS.filter((key) => key !== "appVersion");
const CLOUD_KEYS = ["cloudUrl", "cloudAnonKey", "cloudAgentUrl", "cloudCharacterUrl"] as const;
export const BAKED_CONFIG_KEYS: readonly BakedConfigKey[] = [...DAEMON_KEYS, ...BAKED_LAUNCHER_KEYS];

/** The listed settings that have a value, trimmed. Anything else in `source` is ignored. */
function pick<Key extends string>(source: Record<string, unknown>, keys: readonly Key[]): { [K in Key]?: string } {
  const picked: { [K in Key]?: string } = {};
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim().length > 0) picked[key] = value.trim();
  }
  return picked;
}

export function renderBakedConfig(config: BakedConfig): string {
  return `${JSON.stringify(pick(config, BAKED_CONFIG_KEYS), null, 2)}\n`;
}

/** Throws only when the text is not JSON. */
export function parseBakedConfig(text: string): BakedConfig {
  const raw: unknown = JSON.parse(text);
  return typeof raw === "object" && raw !== null ? pick(raw as Record<string, unknown>, BAKED_CONFIG_KEYS) : {};
}

export function bakedServices(config: BakedConfig): BakedServices {
  return pick(config, SERVICE_KEYS);
}

/**
 * The services of an installed app that runs a downloaded update. The update's
 * own settings win. Its cloud replaces the installed one as a whole, so a key
 * or gateway never ends up beside another cloud's address.
 */
export function mergeBakedServices(installed: BakedServices, update: BakedServices): BakedServices {
  const base = { ...installed };
  if (update.cloudUrl != null) for (const key of CLOUD_KEYS) delete base[key];
  return { ...base, ...update };
}

/** The environment variables that carry these settings to the daemon, or into a nested build. */
export function bakedDaemonEnv(settings: { [Key in BakedDaemonKey]?: string | null | undefined }): Record<string, string> {
  return Object.fromEntries(
    Object.entries(pick(settings, DAEMON_KEYS)).map(([key, value]) => [BAKED_DAEMON_ENV[key as BakedDaemonKey], value]),
  );
}

/** The reverse, for a launcher that has no baked file and takes its services from the environment. */
export function bakedServicesFromEnv(env: Record<string, string | undefined>): BakedServices {
  return pick(Object.fromEntries(SERVICE_KEYS.map((key) => [key, env[BAKED_DAEMON_ENV[key]]])), SERVICE_KEYS);
}
