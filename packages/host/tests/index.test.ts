import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  authorizeHostGameParent,
  canRevealHostProjectFile,
  revealHostProjectFile,
  signHostUserApproval,
  OPENPIXO_HOST_GLOBAL,
  OPENPIXO_HOST_VERSION,
  clearHostBrowserData,
  checkHostUpdater,
  detectOpenPixoHostClientType,
  getLatestHostPreviewNavigationFailure,
  getHostUpdaterStatus,
  getOpenPixoHost,
  installHostUpdater,
  isOpenPixoHostAvailable,
  isOpenPixoHostBridge,
  normalizeOpenPixoHostProjectImportResult,
  openHostExternalUrl,
  pickAndImportHostProject,
  printHostPdf,
  openHostProjectPath,
  quitHostAfterUpdaterInstallerOpen,
  setHostUpdaterMenuLabels,
  subscribeHostUpdaterOpenDialog,
  subscribeHostUpdater,
  subscribeHostPreviewNavigationFailure,
} from "../src/index.js";
import { createMockOpenPixoHost, installMockOpenPixoHost } from "../src/testing.js";

const hostRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) return filesUnder(path);
    return /\.(ts|tsx|cts|mts)$/.test(path) ? [path] : [];
  });
}

describe("openpixo host contract", () => {
  it("stays independent from daemon/web contracts", () => {
    const pkg = JSON.parse(readFileSync(join(hostRoot, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
    };
    expect({
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.optionalDependencies,
      ...pkg.peerDependencies,
    }).not.toHaveProperty("@openpixo/contracts");

    const offenders = filesUnder(join(hostRoot, "src")).filter((path) =>
      readFileSync(path, "utf8").includes("@openpixo/contracts"),
    );
    expect(offenders).toEqual([]);
  });

  it("recognizes the canonical bridge shape", () => {
    const host = createMockOpenPixoHost();
    expect(isOpenPixoHostBridge(host)).toBe(true);
    expect(host.version).toBe(OPENPIXO_HOST_VERSION);
  });

  it("rejects legacy or incomplete bridge shapes", () => {
    expect(isOpenPixoHostBridge({ version: OPENPIXO_HOST_VERSION })).toBe(false);
    expect(isOpenPixoHostBridge({ ...createMockOpenPixoHost(), version: 1 })).toBe(false);
    expect(isOpenPixoHostBridge({
      ...createMockOpenPixoHost(),
      browser: {},
    })).toBe(false);
    expect(isOpenPixoHostBridge({
      ...createMockOpenPixoHost(),
      capture: {},
    })).toBe(false);
    expect(isOpenPixoHostBridge({
      ...createMockOpenPixoHost(),
      shell: { openExternal: async () => ({ ok: true }) },
    })).toBe(false);
    expect(isOpenPixoHostBridge({
      ...createMockOpenPixoHost(),
      updater: { status: async () => createMockOpenPixoHost().updater.status() },
    })).toBe(false);
    const { "clear-cache": _clearCache, ...updaterWithoutClearCache } = createMockOpenPixoHost().updater;
    expect(isOpenPixoHostBridge({
      ...createMockOpenPixoHost(),
      updater: updaterWithoutClearCache,
    })).toBe(false);
  });

  it("reads the bridge through the package-owned global accessor", () => {
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost();
    expect(getOpenPixoHost(scope)?.client.type).toBe("desktop");
    expect(isOpenPixoHostAvailable(scope)).toBe(true);
    expect(detectOpenPixoHostClientType(scope)).toBe("desktop");
  });

  it("falls back to web when no host is installed", () => {
    expect(getOpenPixoHost({})).toBeNull();
    expect(isOpenPixoHostAvailable({})).toBe(false);
    expect(detectOpenPixoHostClientType({})).toBe("web");
  });

  it("wraps host action throws into structured failures", async () => {
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      shell: {
        openPath: vi.fn(async () => {
          throw new Error("failed");
        }),
      },
    });

    await expect(openHostProjectPath("project-1", scope)).resolves.toEqual({
      ok: false,
      reason: "failed",
    });
  });

  it("normalizes privileged project-import results into host-owned identifiers", () => {
    const result = normalizeOpenPixoHostProjectImportResult({
      ok: true,
      response: {
        project: {
          id: "project-1",
          name: "Imported project",
          resolvedDir: "/private/path/that-must-not-cross",
        },
        conversationId: "conversation-1",
        entryFile: "index.html",
      },
    });

    expect(result).toEqual({
      ok: true,
      projectId: "project-1",
      conversationId: "conversation-1",
      entryFile: "index.html",
    });
    expect(JSON.stringify(result)).not.toContain("resolvedDir");
  });

  it("accepts imported folders with no detected entry file", () => {
    const result = normalizeOpenPixoHostProjectImportResult({
      ok: true,
      response: {
        project: {
          id: "project-1",
          name: "Imported source repo",
          resolvedDir: "/private/path/that-must-not-cross",
        },
        conversationId: "conversation-1",
        entryFile: null,
      },
    });

    expect(result).toEqual({
      ok: true,
      projectId: "project-1",
      conversationId: "conversation-1",
      entryFile: null,
    });
    expect(JSON.stringify(result)).not.toContain("resolvedDir");
  });

  it("preserves canceled and structured failure project-import results", () => {
    expect(normalizeOpenPixoHostProjectImportResult({ canceled: true, ok: false })).toEqual({
      canceled: true,
      ok: false,
    });
    expect(normalizeOpenPixoHostProjectImportResult({
      ok: false,
      reason: "daemon returned HTTP 500",
      details: { code: "boom" },
    })).toEqual({
      ok: false,
      reason: "daemon returned HTTP 500",
      details: { code: "boom" },
    });
  });

  it("rejects malformed successful project-import results before they reach web callers", () => {
    expect(normalizeOpenPixoHostProjectImportResult({
      ok: true,
      response: {
        project: { id: "project-1" },
        conversationId: "conversation-1",
      },
    })).toEqual({
      ok: false,
      reason: "daemon import response did not include host project identifiers",
      details: {
        project: { id: "project-1" },
        conversationId: "conversation-1",
      },
    });
  });

  it("routes all host actions through package-owned helpers", async () => {
    const openExternal = vi.fn(async () => ({ ok: true as const }));
    const openPath = vi.fn(async () => ({ ok: true as const }));
    const clearData = vi.fn(async () => ({ ok: true as const }));
    const pickAndImport = vi.fn(async () => ({
      ok: true as const,
      projectId: "project-2",
      conversationId: "conversation-2",
      entryFile: "app.html",
    }));
    const print = vi.fn(async () => ({ ok: true as const }));
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      browser: { clearData },
      shell: { openExternal, openPath },
      project: { pickAndImport },
      pdf: { print },
    });

    await expect(openHostExternalUrl("https://example.com", scope)).resolves.toEqual({ ok: true });
    await expect(openHostProjectPath("project-2", scope)).resolves.toEqual({ ok: true });
    await expect(clearHostBrowserData({ cookies: true }, scope)).resolves.toEqual({ ok: true });
    await expect(pickAndImportHostProject({ skillId: "skill-1" }, scope)).resolves.toMatchObject({
      ok: true,
      projectId: "project-2",
    });
    await expect(printHostPdf("<html></html>", "nonce", { deck: true }, scope)).resolves.toEqual({ ok: true });

    expect(openExternal).toHaveBeenCalledWith("https://example.com");
    expect(openPath).toHaveBeenCalledWith("project-2");
    expect(clearData).toHaveBeenCalledWith({ cookies: true });
    expect(pickAndImport).toHaveBeenCalledWith({ skillId: "skill-1" });
    expect(print).toHaveBeenCalledWith("<html></html>", "nonce", { deck: true });
  });

  it("selects one project file through showItemInFolder, and says when an older host cannot", async () => {
    const showItemInFolder = vi.fn(async () => ({ ok: true as const }));
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      shell: { openExternal: vi.fn(), openPath: vi.fn(), showItemInFolder },
    });
    expect(canRevealHostProjectFile(scope)).toBe(true);
    await expect(revealHostProjectFile("project-3", "art/hero.png", scope)).resolves.toEqual({ ok: true });
    expect(showItemInFolder).toHaveBeenCalledWith("project-3", "art/hero.png");

    const older: Record<string, unknown> = {};
    const olderHost = createMockOpenPixoHost();
    delete olderHost.shell.showItemInFolder;
    older[OPENPIXO_HOST_GLOBAL] = olderHost;
    expect(canRevealHostProjectFile(older)).toBe(false);
    await expect(revealHostProjectFile("project-3", "art/hero.png", older)).resolves.toMatchObject({ ok: false });
    expect(canRevealHostProjectFile({})).toBe(false);
  });

  it("routes updater status, actions, and subscriptions through package-owned helpers", async () => {
    const status = {
      arch: "arm64",
      availableVersion: "1.0.1-beta.1",
      capabilities: {
        canApplyInPlace: false,
        canDownload: true,
        canOpenInstaller: true,
        requiresManualInstall: true,
      },
      channel: "beta" as const,
      currentVersion: "1.0.0-beta.0",
      downloadPath: "/tmp/OpenPixo Beta.dmg",
      enabled: true,
      mode: "package-launcher" as const,
      platform: "darwin",
      state: "downloaded" as const,
      supported: true,
    };
    const check = vi.fn(async () => status);
    const install = vi.fn(async () => status);
    const quit = vi.fn(async () => ({ ok: true as const }));
    const statusFn = vi.fn(async () => status);
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const unsubscribeOpenDialog = vi.fn();
    const subscribeOpenDialog = vi.fn(() => unsubscribeOpenDialog);
    const setMenuLabels = vi.fn(async () => ({ ok: true as const }));
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      updater: { check, install, quit, setMenuLabels, status: statusFn, subscribe, subscribeOpenDialog },
    });

    await expect(getHostUpdaterStatus({ payload: { source: "mount" } }, scope)).resolves.toEqual({
      ok: true,
      status,
    });
    await expect(checkHostUpdater({ payload: { source: "button" } }, scope)).resolves.toEqual({
      ok: true,
      status,
    });
    await expect(installHostUpdater({ payload: { source: "popup" } }, scope)).resolves.toEqual({
      ok: true,
      status,
    });
    await expect(quitHostAfterUpdaterInstallerOpen({ payload: { source: "opened-popup" } }, scope)).resolves.toEqual({
      ok: true,
    });

    const listener = vi.fn();
    expect(subscribeHostUpdater(listener, scope)).toBe(unsubscribe);
    const openDialogListener = vi.fn();
    expect(subscribeHostUpdaterOpenDialog(openDialogListener, scope)).toBe(unsubscribeOpenDialog);
    await expect(setHostUpdaterMenuLabels({
      check: "Check for Updates…",
      checking: "Checking for Updates…",
      downloading: "Downloading Update…",
      install: "Install Update…",
      installing: "Installing Update…",
      restart: "Restart to Update OpenPixo…",
    }, scope)).resolves.toEqual({ ok: true });
    expect(statusFn).toHaveBeenCalledWith({ payload: { source: "mount" } });
    expect(check).toHaveBeenCalledWith({ payload: { source: "button" } });
    expect(install).toHaveBeenCalledWith({ payload: { source: "popup" } });
    expect(quit).toHaveBeenCalledWith({ payload: { source: "opened-popup" } });
    expect(subscribe).toHaveBeenCalledWith(listener);
    expect(subscribeOpenDialog).toHaveBeenCalledWith(openDialogListener);
    expect(setMenuLabels).toHaveBeenCalledOnce();
  });

  it("routes optional preview navigation failure subscriptions", () => {
    const failure = {
      errorCode: -3,
      eventId: 1,
      frameName: "pixo-artifact-preview-srcdoc-preview-host-1",
      occurredAtMs: 1234,
      validatedUrl: "about:srcdoc",
    };
    const unsubscribe = vi.fn();
    const subscribeNavigationFailure = vi.fn(() => unsubscribe);
    const getLatestNavigationFailure = vi.fn(() => failure);
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      preview: { getLatestNavigationFailure, subscribeNavigationFailure },
    });
    const listener = vi.fn();

    expect(getLatestHostPreviewNavigationFailure(scope)).toBe(failure);
    expect(getLatestNavigationFailure).toHaveBeenCalledOnce();
    expect(subscribeHostPreviewNavigationFailure(listener, scope)).toBe(unsubscribe);
    expect(subscribeNavigationFailure).toHaveBeenCalledWith(listener);
    expect(getLatestHostPreviewNavigationFailure({})).toBeNull();
    expect(subscribeHostPreviewNavigationFailure(listener, {})).toEqual(expect.any(Function));
  });

  it("wraps updater action throws into structured failures", async () => {
    const scope: Record<string, unknown> = {};
    scope[OPENPIXO_HOST_GLOBAL] = createMockOpenPixoHost({
      updater: {
        check: vi.fn(async () => {
          throw new Error("updater failed");
        }),
      },
    });

    await expect(checkHostUpdater(undefined, scope)).resolves.toEqual({
      ok: false,
      reason: "updater failed",
    });
  });

  it("installs and restores test hosts without exposing callers to the global key", () => {
    const scope: Record<string, unknown> = {};
    const restore = installMockOpenPixoHost({ scope });
    expect(getOpenPixoHost(scope)).not.toBeNull();
    restore();
    expect(getOpenPixoHost(scope)).toBeNull();
  });
});

it('requests exact game-parent authorization only from hosts supporting it', async () => {
  const approve = vi.fn(async () => ({ ok: true as const, baseDir: '/games', token: 'exact-token' }));
  const scope = { [OPENPIXO_HOST_GLOBAL]: createMockOpenPixoHost({ project: { authorizeGameParent: approve } }) };
  expect(await authorizeHostGameParent('/games', scope)).toEqual({ ok: true, baseDir: '/games', token: 'exact-token' });
  expect(approve).toHaveBeenCalledWith({ baseDir: '/games', createParent: true });
  expect(await authorizeHostGameParent('/games', { [OPENPIXO_HOST_GLOBAL]: createMockOpenPixoHost() })).toMatchObject({ ok: false });
  expect(await authorizeHostGameParent('/games', {})).toMatchObject({ ok: false });
});

it('asks the host to sign a user approval, and fails without a host that can', async () => {
  const sign = vi.fn(async () => ({ ok: true as const, token: 'nonce~exp~sig' }));
  const scope = { [OPENPIXO_HOST_GLOBAL]: createMockOpenPixoHost({ approval: { sign } }) };
  expect(await signHostUserApproval('game-plan-approve', 'p1', scope)).toEqual({ ok: true, token: 'nonce~exp~sig' });
  expect(sign).toHaveBeenCalledWith({ action: 'game-plan-approve', projectId: 'p1' });
  const refusing = { [OPENPIXO_HOST_GLOBAL]: createMockOpenPixoHost({ approval: { sign: async () => ({ ok: false as const, reason: 'no secret' }) } }) };
  expect(await signHostUserApproval('store-purchase', null, refusing)).toEqual({ ok: false, reason: 'no secret' });
  expect(await signHostUserApproval('store-purchase', null, { [OPENPIXO_HOST_GLOBAL]: createMockOpenPixoHost() })).toMatchObject({ ok: false });
  expect(await signHostUserApproval('store-purchase', null, {})).toMatchObject({ ok: false });
});