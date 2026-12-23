import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  describeTargetExit,
  type TargetExit,
} from "../src/supervisor-exit.js";
import { SIDECAR_STAMP_FIELDS, SIDECAR_STAMP_FLAGS } from "../src/index.js";

const startedAtMs = Date.UTC(2026, 0, 2, 3, 0, 0);
const exit = (overrides: Partial<TargetExit> = {}): TargetExit => ({
  app: "worker",
  code: 0,
  endedAtMs: startedAtMs + 3_723_500,
  pid: 4321,
  signal: null,
  startedAtMs,
  trigger: null,
  ...overrides,
});

describe("describeTargetExit", () => {
  it("names the target, when it ended and how long it ran", () => {
    expect(describeTargetExit(exit())).toBe(
      "[sidecar supervisor] 2026-01-02T04:02:03.500Z worker pid=4321 exited code=0 signal=none uptimeMs=3723500 trigger=none",
    );
  });

  it.each([
    [3_221_225_477, "code=3221225477 (0xC0000005 access violation)"],
    [3_221_225_501, "code=3221225501 (0xC000001D illegal instruction)"],
    [3_221_226_356, "code=3221226356 (0xC0000374 heap corruption)"],
    [3_221_226_505, "code=3221226505 (0xC0000409 fail-fast abort)"],
    [3_221_225_725, "code=3221225725 (0xC00000FD stack overflow)"],
    [3_221_225_786, "code=3221225786 (0xC000013A console closed or interrupted)"],
    // An NTSTATUS nobody named here is still worth showing in the form people search for.
    [3_221_225_794, "code=3221225794 (0xC0000142)"],
    // The same status read as a signed 32-bit integer.
    [-1_073_741_819, "code=-1073741819 (0xC0000005 access violation)"],
    [134, "code=134 (abort)"],
    [1, "code=1 signal"],
  ])("explains exit code %s", (code, expected) => {
    expect(describeTargetExit(exit({ code }))).toContain(expected);
  });

  it("reports a signal and what the supervisor had already asked for", () => {
    expect(describeTargetExit(exit({ code: null, signal: "SIGSEGV" }))).toContain("code=none signal=SIGSEGV");
    expect(describeTargetExit(exit({ trigger: "owner-exited" }))).toContain("trigger=owner-exited");
    expect(describeTargetExit(exit({ trigger: "handoff" }))).toContain("trigger=handoff");
    expect(describeTargetExit(exit({ trigger: "SIGTERM" }))).toContain("trigger=SIGTERM");
  });
});

type Supervised = { code: number | null; signal: NodeJS.Signals | null; stderr: string };

/** Runs the real supervisor entry around `target` until both have ended. */
async function supervise(targetArgs: string[], options: { ownerPid?: number } = {}): Promise<Supervised> {
  const stamp = {
    app: "worker",
    channel: "local",
    mode: "test",
    namespace: `supervisor-exit-log-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
    source: "test-suite",
  };
  const child = spawn(process.execPath, [
    "--import", "tsx",
    fileURLToPath(new URL("../src/supervisor.ts", import.meta.url)),
    ...SIDECAR_STAMP_FIELDS.map((field) => `${SIDECAR_STAMP_FLAGS[field]}=${stamp[field]}`),
  ], {
    env: {
      ...process.env,
      PIXO_SIDECAR_RESOURCES: JSON.stringify({
        dataRoot: null,
        ownerPid: options.ownerPid ?? null,
        port: 0,
        runtimeRoot: "unused-by-this-test",
      }),
      PIXO_SIDECAR_SUPERVISOR_TARGET: JSON.stringify({ args: targetArgs, command: process.execPath }),
    },
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  return await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, stderr }));
  });
}

const exitLines = (stderr: string): string[] =>
  stderr.split(/\r?\n/).filter((line) => line.startsWith("[sidecar supervisor]"));

describe("supervisor exit log", () => {
  it("records a native crash its target could not report itself", async () => {
    const result = await supervise([
      "--expose-internals",
      "--eval",
      "require('internal/test/binding').internalBinding('process_methods').causeSegfault()",
    ]);
    const lines = exitLines(result.stderr);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ worker pid=\d+ exited code=\S+.* signal=\S+ uptimeMs=\d+ trigger=none$/);
    if (process.platform === "win32") {
      expect(lines[0]).toContain("(0xC0000005 access violation)");
      expect(result.code).toBe(0xC0000005);
    } else {
      expect(lines[0]).toContain("signal=SIGSEGV");
    }
  }, 30_000);

  it("records an orderly exit too, so a missing line has one meaning", async () => {
    const result = await supervise(["--eval", "process.exit(0)"]);
    expect(result.code).toBe(0);
    expect(exitLines(result.stderr)).toEqual([expect.stringContaining(" exited code=0 signal=none ")]);
  }, 30_000);

  it("says that it stopped the target because the owner was gone", async () => {
    const owner = spawn(process.execPath, ["--eval", ""], { stdio: "ignore", windowsHide: true });
    await new Promise((resolve) => owner.once("exit", resolve));
    const result = await supervise(["--eval", "setTimeout(() => {}, 60_000)"], { ownerPid: owner.pid });
    const lines = exitLines(result.stderr);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain(`worker pid=`);
    expect(lines[0]).toContain(`stopping: owner process ${owner.pid} is gone`);
    expect(lines[1]).toContain("trigger=owner-exited");
  }, 60_000);
});
