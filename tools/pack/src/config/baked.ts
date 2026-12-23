import { bakedDaemonEnv, renderBakedConfig, type BakedConfig, type BakedServices } from "@openpixo/launcher-proto";

import type { ToolPackConfig } from "./index.js";

/** What the build says about the addresses the installed app uses. */
function services(config: ToolPackConfig): BakedServices {
  return {
    cloudUrl: config.cloud?.url,
    cloudAnonKey: config.cloud?.anonKey,
    cloudAgentUrl: config.cloud?.agentUrl,
    cloudCharacterUrl: config.cloud?.characterUrl,
    updateMetadataUrl: config.updateMetadataUrl,
    usageEventsUrl: config.usageEventsUrl,
  };
}

/** Where this platform put the files the launcher starts. */
export type PackagedLayout = Pick<
  BakedConfig,
  "daemonCliEntryRelative" | "daemonSidecarEntryRelative" | "nodeCommandRelative" | "webSidecarEntryRelative"
>;

/** `openpixo-config.json` for any platform. */
export function renderPackagedConfig(config: ToolPackConfig, appVersion: string, layout: PackagedLayout = {}): string {
  return renderBakedConfig({
    ...layout,
    ...services(config),
    appVersion,
    namespace: config.namespace,
    namespaceBaseRoot: config.portable ? undefined : config.roots.runtime.namespaceBaseRoot,
    webOutputMode: config.webOutputMode,
  });
}

/** The same addresses for a build that runs in a container and resolves its own config there. */
export function nestedBuildEnv(config: ToolPackConfig): Record<string, string> {
  return bakedDaemonEnv(services(config));
}
