import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { API } from "@typescript/native/unstable/sync";
import * as ts from "@typescript/native/unstable/ast";
import type { Node, SourceFile } from "@typescript/native/unstable/ast";
import { resolveLogFilePath, resolveRuntimeNamespaceRoot } from "@openpixo/sidecar";
import { APP_KEYS, OPENPIXO_SIDECAR_CONTRACT, SIDECAR_MODES } from "@openpixo/sidecar-proto";
import { describe, expect, it, vi } from "vitest";

import { resolvePackagedNamespacePaths } from "../src/paths.js";

const source = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
const file = fileURLToPath(new URL("../src/index.ts", import.meta.url));

function withSourceAst<T>(run: (ast: SourceFile) => T, sourceFile = file): T {
  const compiler = new API();
  try {
    using snapshot = compiler.updateSnapshot({ openFiles: [sourceFile] });
    const ast = snapshot.getDefaultProjectForFile(sourceFile)?.program.getSourceFile(sourceFile);
    if (!ast) throw new Error(`Native TypeScript could not parse ${sourceFile}`);
    return run(ast);
  } finally {
    compiler.close();
  }
}

function select(ast: SourceFile, predicate: (node: Node) => boolean): Node {
  let found: Node | undefined;
  function visit(node: Node) {
    if (predicate(node)) found = node;
    node.forEachChild(visit);
  }
  visit(ast);
  if (!found) throw new Error("startup wiring not found");
  return found;
}

function evaluate(code: string, globals: Record<string, unknown>) {
  return runInNewContext(stripTypeScriptTypes(code), globals);
}

describe("packaged daemon spawn wiring", () => {
  // Regression: deleting the retired cloud fields also dropped this spread, so every
  // packaged daemon started without PIXO_DAEMON_CLI_PATH and crashed resolving
  // '@openpixo/daemon/package.json' (and lost the desktop-auth gate).
  it("spawns the packaged daemon with exactly what the environment builder returns", () => {
    const sidecarsFile = fileURLToPath(new URL("../src/sidecars.ts", import.meta.url));
    const compiler = new API();
    try {
      using snapshot = compiler.updateSnapshot({ openFiles: [sidecarsFile] });
      const ast = snapshot.getDefaultProjectForFile(sidecarsFile)?.program.getSourceFile(sidecarsFile);
      if (!ast) throw new Error(`Native TypeScript could not parse ${sidecarsFile}`);
      const daemonSpawn = select(ast, (node) => ts.isCallExpression(node)
        && node.expression.getText(ast) === "spawnSidecarChild"
        && /app:\s*APP_KEYS\.DAEMON\b/.test(node.getText(ast)));
      expect(daemonSpawn.getText(ast)).toMatch(/env:\s*\(\)\s*=>\s*buildPackagedDaemonEnv\(paths,/);
    } finally {
      compiler.close();
    }
  });
});

describe("packaged launch timing wiring", () => {
  it("retains daemon/web phase edges and leaves launch delivery to the daemon-backed desktop reporter (OPEND-4220)", () => {
    const method = withSourceAst((ast) => {
      const node = select(ast, (candidate) => ts.isMethodDeclaration(candidate) && candidate.name.getText(ast) === "onPhase");
      if (!ts.isMethodDeclaration(node)) throw new Error("startup wiring not found");
      return node.getText(ast);
    });
    const mark = vi.fn();
    const setReporter = vi.fn();
    const reportPackagedLaunch = vi.fn();
    const markStartupStep = vi.fn();
    const onPhase = evaluate(`const options = { ${method} }; options.onPhase;`, {
      markStartupStep, packagedStartupTiming: { mark, setReporter }, reportPackagedLaunch, setSplashStage: vi.fn(), splash: null,
    }) as (phase: string) => void;
    for (const phase of ["daemon-spawning", "daemon-ready", "web-spawning", "web-ready"]) onPhase(phase);
    expect(mark.mock.calls.flat()).toEqual(["daemon_spawning", "daemon_ready", "web_spawning", "web_ready"]);
    // The same edges go to the local startup-steps log line.
    expect(markStartupStep.mock.calls.flat()).toEqual(["daemon_spawning", "daemon_ready", "web_spawning", "web_ready"]);
    // The direct packaged reporter would send client_launch_attempt before a
    // fresh install has an installation identity, silently dropping it.
    expect(setReporter).not.toHaveBeenCalled();
  });

  it("correlates an early failure and waits for bounded telemetry before the existing fatal exit", async () => {
    const handler = withSourceAst((ast) => {
      const node = select(ast, (candidate) => ts.isCallExpression(candidate) && ts.isPropertyAccessExpression(candidate.expression)
        && candidate.expression.name.text === "catch" && candidate.expression.expression.getText(ast) === "main()");
      if (!ts.isCallExpression(node)) throw new Error("startup wiring not found");
      return node.arguments[0]!.getText(ast);
    });
    const flush = Promise.withResolvers<void>();
    const timing = { context: () => ({ app_session_id: "session-1", launch_attempt_id: "launch-1" }), setReporter: vi.fn(), finish: vi.fn(), flush: vi.fn(() => flush.promise) };
    const exit = vi.fn();
    const reportFailure = vi.fn(async () => undefined);
    const run = evaluate(`const handler = ${handler}; handler;`, {
      packagedStartupTiming: timing, reportPackagedLaunch: vi.fn(),
      PackagedPathAccessError: class extends Error {},
      classifyStartupFailure: () => ({ failureKind: "daemon-start" }),
      packagedLogger: null, console: { error: vi.fn() },
      startupTelemetryContext: { namespace: "test", installationRoot: "test" },
      reportStartupFailure: reportFailure, resolveStartupDistinctId: () => "installation-1",
      process: { exit }, resolveSidecarLauncherExitCode: () => 1,
    }) as (error: Error) => Promise<void>;
    const pending = run(new Error("daemon failed"));
    expect(timing.finish).toHaveBeenCalledExactlyOnceWith("failed", "daemon-start");
    expect(reportFailure).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    flush.resolve();
    await pending;
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

// Starting the crash reporter holds the main process for 2 to 4.5 s on Windows. While both
// sidecars boot there is nothing else for it to do; after them, it kept the splash up.
describe("crash reporter wiring", () => {
  const sidecarsFile = fileURLToPath(new URL("../src/sidecars.ts", import.meta.url));

  it("reports both sidecars spawned once, when the daemon and the first web exist", async () => {
    const { announce, spawn } = withSourceAst((ast) => {
      const announceNode = select(ast, (node) => ts.isExpressionStatement(node) && node.getText(ast).includes("options.onSpawned?.()"));
      const spawnNode = select(ast, (node) => ts.isPropertyAssignment(node) && node.name.getText(ast) === "spawn");
      if (!ts.isPropertyAssignment(spawnNode)) throw new Error("startup wiring not found");
      return { announce: announceNode.getText(ast), spawn: spawnNode.initializer.getText(ast) };
    }, sidecarsFile);
    const daemonSpawning = Promise.withResolvers<void>();
    const webSpawned = Promise.withResolvers<void>();
    const onSpawned = vi.fn();
    const spawnSidecarChild = vi.fn(async () => "web child");
    evaluate(announce, { Promise, daemonSpawning: daemonSpawning.promise, webSpawned, options: { onSpawned } });
    const spawnWeb = evaluate(`let webPriorRetired = true; (${spawn});`, {
      spawnSidecarChild, webSpawned, APP_KEYS: { WEB: "web" }, channel: "stable", webSidecarEntry: "web.js",
      options: {}, config: {}, paths: {}, runtime: {},
    }) as () => Promise<unknown>;
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    expect(await spawnWeb()).toBe("web child");
    await settle();
    expect(onSpawned).not.toHaveBeenCalled();
    daemonSpawning.resolve();
    await settle();
    expect(onSpawned).toHaveBeenCalledOnce();
    // A web sidecar that comes back later is not another start of the app.
    await spawnWeb();
    await settle();
    expect(onSpawned).toHaveBeenCalledOnce();
  });

  it("sets the reporter up then, with the folder desktop main uses, and records the step", () => {
    const text = withSourceAst((ast) => {
      const node = select(ast, (candidate) => ts.isPropertyAssignment(candidate) && candidate.name.getText(ast) === "onSpawned");
      if (!ts.isPropertyAssignment(node)) throw new Error("startup wiring not found");
      return node.initializer.getText(ast);
    });
    const calls: unknown[] = [];
    const globals = {
      setUpDesktopCrashReporter: (dir: string) => calls.push(dir), markStartupStep: (step: string) => calls.push(step),
      paths: { desktopLogsRoot: join("root", "logs", "desktop") }, join,
    };
    (evaluate(`(${text})`, { ...globals, deferredHeadless: false }) as () => void)();
    expect(calls).toEqual([join("root", "logs", "desktop", "crashes"), "crash_reporter_ready"]);
    // A headless start has no window yet; opening one sets the reporter up.
    expect(evaluate(`(${text})`, { ...globals, deferredHeadless: true })).toBeUndefined();
  });

  it("names the same log folder as desktop main", () => {
    const paths = resolvePackagedNamespacePaths({ namespaceBaseRoot: resolve("data", "namespaces"), resourceRoot: "resources" } as never, "stable");
    expect(paths.desktopLogsRoot).toBe(dirname(resolveLogFilePath({
      app: APP_KEYS.DESKTOP, contract: OPENPIXO_SIDECAR_CONTRACT,
      runtimeRoot: resolveRuntimeNamespaceRoot({
        contract: OPENPIXO_SIDECAR_CONTRACT, runtimeMode: SIDECAR_MODES.RUNTIME,
        runtime: { base: paths.runtimeRoot, mode: SIDECAR_MODES.RUNTIME, namespace: "stable" },
      }),
    })));
  });
});

it("does not create a process launch for deferred restores, including a failed restore retry", async () => {
  const { launch, timing } = withSourceAst((ast) => {
    const launchNode = select(ast, (node) => ts.isPropertyAssignment(node) && node.name.getText(ast) === "launch");
    const timingNode = select(ast, (node) => ts.isPropertyAssignment(node) && node.name.getText(ast) === "startupTiming");
    if (!ts.isPropertyAssignment(launchNode) || !ts.isPropertyAssignment(timingNode)) throw new Error("startup wiring not found");
    return { launch: launchNode.initializer.getText(ast), timing: timingNode.initializer.getText(ast) };
  });
  const create = vi.fn();
  const launchDesktop = vi.fn().mockRejectedValueOnce(new Error("restore failed")).mockResolvedValueOnce("restored");
  const globals = {
    deferredHeadless: true, packagedStartupTiming: null, activeConfig: { appVersion: "1.0.0" },
    createDesktopStartupTiming: create, reportPackagedLaunch: vi.fn(),
    createSplashWindow: vi.fn(), splash: null, launchDesktop,
  };
  expect(evaluate(timing, globals)).toBeNull();
  const restore = evaluate(`(${launch})`, globals) as () => Promise<unknown>;
  await expect(restore()).rejects.toThrow("restore failed");
  await expect(restore()).resolves.toBe("restored");
  expect(create).not.toHaveBeenCalled();
});

it('passes the original Electron ready timestamp through the packaged desktop boundary', () => {
  const { ready, option } = withSourceAst((ast) => {
    const readyNode = select(ast, (node) => ts.isVariableDeclaration(node) && node.name.getText(ast) === 'electronReadyAtMs');
    const optionNode = select(ast, (node) => ts.isShorthandPropertyAssignment(node) && node.name.getText(ast) === 'electronReadyAtMs');
    if (!ts.isVariableDeclaration(readyNode) || !ts.isShorthandPropertyAssignment(optionNode)) throw new Error("startup wiring not found");
    return { ready: readyNode.initializer!.getText(ast), option: optionNode.getText(ast) };
  });
  const readyAt = evaluate(ready, { performance: { now: () => 10_000 } });
  const passed = evaluate(`({ ${option} })`, { electronReadyAtMs: readyAt });
  expect(passed).toEqual({ electronReadyAtMs: 10_000 });
  const readyIndex = source.indexOf('await app.whenReady()');
  const clockIndex = source.indexOf('const electronReadyAtMs');
  const sidecarsIndex = source.indexOf('await startPackagedSidecars');
  expect(readyIndex).toBeLessThan(clockIndex);
  expect(clockIndex).toBeLessThan(sidecarsIndex);
});
