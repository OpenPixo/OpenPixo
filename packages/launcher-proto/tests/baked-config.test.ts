import { describe, expect, it } from "vitest";

import {
  BAKED_CONFIG_KEYS,
  BAKED_DAEMON_ENV,
  bakedDaemonEnv,
  bakedServices,
  bakedServicesFromEnv,
  mergeBakedServices,
  parseBakedConfig,
  renderBakedConfig,
  type BakedConfig,
} from "../src/index.js";

const everySetting = Object.fromEntries(BAKED_CONFIG_KEYS.map((key) => [key, `value-of-${key}`])) as BakedConfig;

describe("baked installer config", () => {
  it("reads back every setting it writes", () => {
    expect(parseBakedConfig(renderBakedConfig(everySetting))).toEqual(everySetting);
  });

  it("gives every daemon setting its own environment name", () => {
    const env = bakedDaemonEnv(everySetting);
    expect(Object.keys(env)).toHaveLength(Object.keys(BAKED_DAEMON_ENV).length);
    expect(env).toMatchObject({ PIXO_APP_VERSION: "value-of-appVersion", PIXO_USAGE_EVENTS_URL: "value-of-usageEventsUrl" });
    expect(bakedServicesFromEnv(env)).toEqual(bakedServices(everySetting));
  });

  it("leaves out settings the build does not have", () => {
    expect(JSON.parse(renderBakedConfig({ namespace: "local", usageEventsUrl: undefined, updateMetadataUrl: "  " })))
      .toEqual({ namespace: "local" });
    expect(bakedDaemonEnv({ appVersion: null })).toEqual({});
  });

  it("still reads a file from an older installer, without its retired settings", () => {
    // Shape written by 1.1.2 and earlier, plus fields that builds before it carried.
    const older = {
      amrProfile: null,
      appVersion: "1.1.2",
      cloudAnonKey: "public-key",
      cloudUrl: "https://cloud.example.test",
      namespace: "release-stable-win",
      posthogKey: "phc_retired",
      telemetryRelayUrl: "https://relay.example.test",
      webOutputMode: "standalone",
    };
    expect(parseBakedConfig(JSON.stringify(older))).toEqual({
      appVersion: "1.1.2",
      cloudAnonKey: "public-key",
      cloudUrl: "https://cloud.example.test",
      namespace: "release-stable-win",
      webOutputMode: "standalone",
    });
    expect(parseBakedConfig("{}")).toEqual({});
  });

  it("lets a downloaded update replace the installed services, and its cloud as a whole", () => {
    const installed = {
      cloudUrl: "https://old.example.test", cloudAnonKey: "old-key", cloudCharacterUrl: "https://old-characters.example.test",
      usageEventsUrl: "https://events.example.test",
    };
    expect(mergeBakedServices(installed, {})).toEqual(installed);
    expect(mergeBakedServices(installed, { cloudUrl: "https://new.example.test", cloudAnonKey: "new-key" })).toEqual({
      cloudUrl: "https://new.example.test", cloudAnonKey: "new-key", usageEventsUrl: "https://events.example.test",
    });
  });
});
