import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";

import { describe, expect, test, vi } from "vitest";

import { RendererCrashLoopBreaker } from "../../src/main/renderer-crash-loop.js";
import { resolveRendererRecoveryUrl } from "../../src/main/renderer-recovery-url.js";

// A renderer crash mid-run (seen in three long agent runs: the window "jumped to
// Home by itself" while the agent kept working) must put the user back on the
// page they were on. The recovery reload used to load the discovered app root,
// which is Home, so the chat was lost and typed text went to the Home composer.

const runtimeSource = readFileSync(new URL("../../src/main/runtime.ts", import.meta.url), "utf8");
const crashHandlerBlock = /window\.webContents\.on\("render-process-gone",[\s\S]*?\n {2}\}\);/.exec(runtimeSource)![0];
const tickBlock = /const tick = async \(\) => \{[\s\S]*?\n {2}\};/.exec(runtimeSource)![0];

const APP_URL = "http://127.0.0.1:58982";
const CHAT_URL = `${APP_URL}/projects/p1/conversations/c1`;

function bootRecoveryLoop(options: { locationAtCrash: string; discoveredUrl?: string }) {
  const loadURL = vi.fn(async (_url: string) => undefined);
  let crashHandler!: (_event: unknown, details: { reason: string; exitCode?: number }) => void;
  const context: Record<string, unknown> = {
    window: {
      isDestroyed: () => false,
      loadURL,
      webContents: {
        isDestroyed: () => false,
        getURL: () => options.locationAtCrash,
        on: (_name: string, fn: typeof crashHandler) => {
          crashHandler = fn;
        },
      },
    },
    console: { error() {}, warn() {}, info() {} },
    options: { discoverUrl: async () => options.discoveredUrl ?? APP_URL },
    rendererCrashLoop: new RendererCrashLoopBreaker(),
    reportRendererCrash: vi.fn(),
    showRendererCrashScreen: vi.fn(),
    // The poll loop's own failure handler: flag the renderer for a reload.
    markRendererFailed: () => {
      context.rendererFailed = true;
    },
    resolveRendererRecoveryUrl,
    schedule: vi.fn(),
    revealWhenReady: vi.fn(),
    showWindowButtons: vi.fn(),
    revealed: true,
    stopped: false,
    ticking: false,
    rendererFailed: false,
    rendererRecoveryAttempts: 0,
    rendererRecoveryLocation: null,
    // The app had loaded its root before the user moved into the chat.
    currentUrl: APP_URL,
    pendingUrl: null,
    PENDING_POLL_MS: 1,
    RUNNING_POLL_MS: 1,
  };
  runInNewContext(
    `${stripTypeScriptTypes(crashHandlerBlock)}\n${stripTypeScriptTypes(tickBlock)}\nglobalThis.__tick = tick;`,
    context,
  );
  return {
    loadURL,
    context,
    crash: (reason = "crashed") => crashHandler(null, { reason, exitCode: -1073741819 }),
    tick: () => (context.__tick as () => Promise<void>)(),
  };
}

describe("renderer crash recovery keeps the user's page", () => {
  test("a crash while a conversation is open reloads that conversation, not Home", async () => {
    const loop = bootRecoveryLoop({ locationAtCrash: CHAT_URL });
    loop.crash();
    await loop.tick();
    expect(loop.loadURL).toHaveBeenCalledOnce();
    expect(loop.loadURL).toHaveBeenCalledWith(CHAT_URL);
    // The poll loop still tracks the discovered app root, not the restored page.
    expect(loop.context.currentUrl).toBe(APP_URL);
  });

  test("a page process that exits cleanly under an open window comes back too", async () => {
    // Seen in a long build: reason clean-exit, exit code 0, window alive. It stayed blank until a restart.
    const loop = bootRecoveryLoop({ locationAtCrash: CHAT_URL });
    loop.crash("clean-exit");
    await loop.tick();
    expect(loop.loadURL).toHaveBeenCalledWith(CHAT_URL);
  });

  test("the restored page is tried once; a second failure falls back to the app root", async () => {
    const loop = bootRecoveryLoop({ locationAtCrash: CHAT_URL });
    loop.crash();
    await loop.tick();
    // The restored load came back as an error document (did-navigate 5xx).
    loop.context.rendererFailed = true;
    await loop.tick();
    expect(loop.loadURL.mock.calls.map((call) => call[0])).toEqual([CHAT_URL, APP_URL]);
  });

  test("a crash on a page outside the app reloads the app root", async () => {
    const loop = bootRecoveryLoop({ locationAtCrash: "chrome-error://chromewebdata/" });
    loop.crash();
    await loop.tick();
    expect(loop.loadURL).toHaveBeenCalledWith(APP_URL);
  });

  test("when the app moved to a new address, recovery follows the new address", async () => {
    const loop = bootRecoveryLoop({ locationAtCrash: CHAT_URL, discoveredUrl: "http://127.0.0.1:60001" });
    loop.crash();
    await loop.tick();
    expect(loop.loadURL).toHaveBeenCalledWith("http://127.0.0.1:60001");
  });
});

describe("resolveRendererRecoveryUrl", () => {
  test("keeps a same-origin in-app location, including its query and hash", () => {
    expect(resolveRendererRecoveryUrl(APP_URL, `${CHAT_URL}?tab=files#x`)).toBe(`${CHAT_URL}?tab=files#x`);
    expect(resolveRendererRecoveryUrl(`${APP_URL}/`, CHAT_URL)).toBe(CHAT_URL);
  });

  test("keeps a location under the packaged app scheme", () => {
    expect(resolveRendererRecoveryUrl("openpixo://app/", "openpixo://app/projects/p1/conversations/c1")).toBe(
      "openpixo://app/projects/p1/conversations/c1",
    );
  });

  test("falls back to the app root for anything else", () => {
    for (const location of [
      null,
      "",
      "not a url",
      "about:blank",
      "data:text/html,crash",
      "chrome-error://chromewebdata/",
      "http://127.0.0.1:60001/projects/p1",
      "https://example.com/projects/p1",
      "file:///C:/game/index.html",
    ]) {
      expect(resolveRendererRecoveryUrl(APP_URL, location)).toBe(APP_URL);
    }
  });
});
