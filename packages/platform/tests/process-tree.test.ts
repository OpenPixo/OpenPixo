import { execFileSync, spawn } from "node:child_process";

import { describe, expect, it } from "vitest";

import {
  collectProcessTreePids,
  forceStopWindowsProcessTree,
  isProcessAlive,
  parseWindowsTreeSnapshot,
  selectWindowsTreeToStop,
  selectOwnedProcessTree,
  processCommandExactlyRunsExecutable,
  stopProcesses,
  type ProcessStampContract,
  type ProcessSnapshot,
  waitForProcessExit,
} from "../src/index.js";
import { parseWindowsProcessSnapshots, selectStampedProcessesAtInvocation } from "../src/process.js";

function snapshot(pid: number, ppid: number, command = `pid-${pid}`): ProcessSnapshot {
  return { command, pid, ppid };
}

type TestStamp = { namespace: string };

const stampContract: ProcessStampContract<TestStamp> = {
  normalizeStamp(input) {
    const namespace = (input as Partial<TestStamp>).namespace;
    if (typeof namespace !== "string" || namespace.length === 0) throw new Error("invalid namespace");
    return { namespace };
  },
  normalizeStampCriteria(input = {}) {
    const namespace = (input as Partial<TestStamp>).namespace;
    return namespace == null ? {} : { namespace };
  },
  stampFields: ["namespace"],
  stampFlags: { namespace: "--test-namespace" },
};

describe("collectProcessTreePids", () => {
  it("returns an empty array when no roots are supplied", () => {
    expect(collectProcessTreePids([snapshot(100, 1), snapshot(101, 100)], [])).toEqual([]);
    expect(collectProcessTreePids([], [null, undefined])).toEqual([]);
  });

  it("returns a single root with no descendants", () => {
    expect(collectProcessTreePids([snapshot(101, 1)], [100])).toEqual([100]);
  });

  it("walks two levels of descendants and sorts pids descending", () => {
    const processes = [
      snapshot(100, 1),
      snapshot(200, 100),
      snapshot(201, 100),
      snapshot(300, 200),
    ];
    expect(collectProcessTreePids(processes, [100])).toEqual([300, 201, 200, 100]);
  });

  it("returns the root even when no matching ppid exists in the process list", () => {
    expect(collectProcessTreePids([snapshot(500, 1)], [100])).toEqual([100]);
  });

  it("dedupes repeated root pids", () => {
    expect(collectProcessTreePids([snapshot(200, 100)], [100, 100])).toEqual([200, 100]);
  });

  it("terminates on parent-child cycles instead of looping forever", () => {
    const processes = [snapshot(100, 200), snapshot(200, 100)];
    expect(collectProcessTreePids(processes, [100])).toEqual([200, 100]);
  });

  // Windows keeps an orphan's parent PID after the parent exits and reuses PIDs: an orphan (Explorer,
  // a browser) whose dead parent's PID was later given to our process is not our child.
  const timed = (pid: number, ppid: number, startedAtMs?: number): ProcessSnapshot =>
    ({ command: `pid-${pid}`, pid, ppid, ...(startedAtMs === undefined ? {} : { startedAtMs }) });

  it("does not adopt a process created before the parent whose PID it names", () => {
    const processes = [timed(100, 1, 50), timed(200, 100, 10), timed(201, 200, 20), timed(300, 100, 60)];
    expect(collectProcessTreePids(processes, [100])).toEqual([300, 100]);
  });

  it("follows each generation of a reused PID only to its own children", () => {
    // Snapshots merged across captures: our child 300 exited and its PID went to a newer process;
    // an orphan older than both generations of 300 still names 300 as its parent.
    // 600 was created after the newer 300 existed, so it is that process's child, not ours.
    const processes = [timed(100, 1, 50), timed(300, 100, 60), timed(400, 300, 70), timed(300, 1, 90), timed(500, 300, 30),
      timed(600, 300, 95)];
    expect(collectProcessTreePids(processes, [100])).toEqual([400, 300, 100]);
  });

  it("keeps following links when either side has no creation time", () => {
    const processes = [timed(100, 1, 50), timed(200, 100), timed(300, 200, 10), timed(400, 1), timed(500, 400, 5)];
    expect(collectProcessTreePids(processes, [100, 400])).toEqual([500, 400, 300, 200, 100]);
  });
});

describe("selectStampedProcessesAtInvocation", () => {
  const command = "node fixture.js --test-namespace=alpha";

  it("keeps only matching Windows processes created before the invocation boundary", () => {
    expect(selectStampedProcessesAtInvocation([
      { command, pid: 100, ppid: 1, startedAtMs: 900 },
      { command, pid: 200, ppid: 1, startedAtMs: 1_100 },
      { command: "node unrelated.js", pid: 300, ppid: 1 },
    ], { namespace: "alpha" }, stampContract, 1_000, "win32")).toEqual([
      { command, pid: 100, ppid: 1, startedAtMs: 900 },
    ]);
  });

  it("quick-fails when a matching Windows process has an ambiguous creation boundary", () => {
    expect(() => selectStampedProcessesAtInvocation([
      { command, pid: 100, ppid: 1 },
    ], { namespace: "alpha" }, stampContract, 1_000, "win32")).toThrow(
      "cannot establish process generation boundary for pid 100",
    );

    expect(() => selectStampedProcessesAtInvocation([
      { command, pid: 200, ppid: 1, startedAtMs: 1_000 },
    ], { namespace: "alpha" }, stampContract, 1_000, "win32")).toThrow(
      "cannot establish process generation boundary for pid 200",
    );
  });

  it("does not require Windows creation metadata from unrelated processes", () => {
    expect(selectStampedProcessesAtInvocation([
      { command: "node unrelated.js", pid: 300, ppid: 1 },
    ], { namespace: "alpha" }, stampContract, 1_000, "win32")).toEqual([]);
  });

});

describe("parseWindowsProcessSnapshots", () => {
  it("retains the OS creation time used by the generation boundary", () => {
    expect(parseWindowsProcessSnapshots(JSON.stringify({
      CommandLine: "node fixture.js",
      ParentProcessId: 10,
      ProcessId: 20,
      StartedAtMs: "1724490000123",
    }))).toEqual([{
      command: "node fixture.js",
      pid: 20,
      ppid: 10,
      startedAtMs: 1_724_490_000_123,
    }]);
  });

  it("tells how much of the processor a process used, where Windows says so", () => {
    const record = { CommandLine: "node fixture.js", ParentProcessId: 10, ProcessId: 20 };
    expect(parseWindowsProcessSnapshots(JSON.stringify([{ ...record, CpuMs: 359.375 }, { ...record, CpuMs: null }])))
      .toEqual([{ command: "node fixture.js", pid: 20, ppid: 10, cpuMs: 359.375 }, { command: "node fixture.js", pid: 20, ppid: 10 }]);
  });

  it("leaves invalid creation metadata explicit for boundary quick-fail", () => {
    expect(parseWindowsProcessSnapshots(JSON.stringify({
      CommandLine: "node fixture.js",
      ParentProcessId: 10,
      ProcessId: 20,
      StartedAtMs: null,
    }))).toEqual([{ command: "node fixture.js", pid: 20, ppid: 10 }]);
  });
});

describe("processCommandExactlyRunsExecutable", () => {
  it("accepts exact POSIX and quoted Windows executable commands", () => {
    expect(processCommandExactlyRunsExecutable(
      "/Applications/OpenPixo.app/Contents/MacOS/OpenPixo",
      "/Applications/OpenPixo.app/Contents/MacOS/OpenPixo",
      "darwin",
    )).toBe(true);
    expect(processCommandExactlyRunsExecutable(
      '"C:\\Program Files\\OpenPixo\\OpenPixo.exe"',
      "C:\\Program Files\\OpenPixo\\OpenPixo.exe",
      "win32",
    )).toBe(true);
  });

  it("rejects arguments and lookalike executable prefixes", () => {
    const executable = "/Applications/OpenPixo.app/Contents/MacOS/OpenPixo";
    expect(processCommandExactlyRunsExecutable(`${executable} --inspect`, executable, "darwin")).toBe(false);
    expect(processCommandExactlyRunsExecutable(`${executable} Helper`, executable, "darwin")).toBe(false);

    const windowsExecutable = "C:\\Program Files\\OpenPixo\\OpenPixo.exe";
    expect(processCommandExactlyRunsExecutable(
      `"${windowsExecutable}" openpixo://project/123`,
      windowsExecutable,
      "win32",
    )).toBe(false);
    expect(processCommandExactlyRunsExecutable(
      `"${windowsExecutable}.old"`,
      windowsExecutable,
      "win32",
    )).toBe(false);
  });

  it("compares Windows executable paths case-insensitively", () => {
    expect(processCommandExactlyRunsExecutable(
      '"C:\\PROGRAM FILES\\OpenPixo\\OpenPixo.EXE"',
      "c:\\Program Files\\OpenPixo\\OpenPixo.exe",
      "win32",
    )).toBe(true);
  });
});

describe("stopProcesses", () => {
  it.runIf(process.platform === "win32")("rechecks the exact process handle before stopping a generation", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
    const pid = child.pid!;
    try {
      const when = Number(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        "([DateTimeOffset](Get-Process -Id " + pid + ").StartTime.ToUniversalTime()).ToUnixTimeMilliseconds()"],
      { windowsHide: true, timeout: 5000, encoding: "utf8" }));
      expect(when).toBeGreaterThan(0);
      const delivered: number[] = [];
      const stop = (start: number) => stopProcesses([pid], {
        expectedStarts: new Map([[pid, start]]), onSignal: target => delivered.push(target),
      });
      expect((await stop(when - 1)).stoppedPids).toEqual([]);
      expect(isProcessAlive(pid)).toBe(true);
      expect((await stop(when)).stoppedPids).toEqual([pid]);
      expect(delivered).toEqual([pid]);
      expect(await waitForProcessExit(pid, 1000)).toBe(true);
    } finally { child.kill("SIGKILL"); }
  }, 20_000);
  it.skipIf(process.platform === "win32")(
    "escalates to SIGKILL when a child ignores SIGTERM",
    async () => {
      const child = spawn(
        process.execPath,
        [
          "-e",
          "process.on('SIGTERM',()=>{});process.stdout.write('ready\\n');setInterval(()=>{},1000)",
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      const pid = child.pid;
      if (pid == null) throw new Error("test child did not start");
      await new Promise<void>((resolve, reject) => {
        child.once("error", reject);
        child.stdout?.once("data", () => resolve());
      });

      try {
        const result = await stopProcesses([pid], {
          termGraceMs: 100,
          killGraceMs: 1_000,
        });
        expect(result.forcedPids).toContain(pid);
        expect(result.remainingPids).toEqual([]);
        expect(result.stoppedPids).toContain(pid);
      } finally {
        child.kill("SIGKILL");
        await waitForProcessExit(pid, 1_000);
      }
    },
    5_000,
  );
});


describe("generation-fenced owned process trees", () => {
  const processAt = (pid: number, ppid: number, startedAtMs?: number): ProcessSnapshot => ({
    pid, ppid, command: "same executable", ...(startedAtMs === undefined ? {} : { startedAtMs }),
  });
  const root = processAt(10, 1, 100);
  const child = processAt(11, 10, 101);
  it("extends only a proven live ancestor and ignores same-name siblings", () => {
    expect(selectOwnedProcessTree([root], [root, child, processAt(12, 11, 102), processAt(20, 1, 101)])
      .map(entry => entry.pid)).toEqual([10, 11, 12]);
  });
  it("retains a known child after the wrapper exits, without trusting a reused wrapper PID", () => {
    const replacement = processAt(10, 1, 200);
    expect(selectOwnedProcessTree([root, child], [replacement, child, processAt(12, 11, 102), processAt(21, 10, 201)])
      .map(entry => entry.pid)).toEqual([11, 12]);
  });
  it("rejects a reused descendant PID and that replacement's children", () => {
    expect(selectOwnedProcessTree([root, child], [processAt(11, 1, 200), processAt(12, 11, 201)])).toEqual([]);
  });
  it("rejects unknown creation times and children older than their claimed parent", () => {
    expect(selectOwnedProcessTree([root], [root, processAt(11, 10), processAt(12, 10, 99)])).toEqual([root]);
    expect(selectOwnedProcessTree([processAt(10, 1)], [root, child])).toEqual([]);
  });
  it("does not discover an orphan from a root PID that was never captured", () => {
    expect(selectOwnedProcessTree([], [child])).toEqual([]);
    expect(selectOwnedProcessTree([root], [child])).toEqual([]);
  });
});

describe("stopProcesses onSignal", () => {
  it("reports only the PIDs a signal was delivered to", async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    const livePid = child.pid as number;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    // A PID far above any live one: process.kill answers ESRCH.
    const gonePid = 2 ** 22 - 7;
    const delivered: Array<[number, NodeJS.Signals]> = [];

    await stopProcesses([livePid, gonePid], {
      termGraceMs: 2000,
      killGraceMs: 2000,
      onSignal: (pid, signal) => delivered.push([pid, signal]),
    });
    await exited;

    expect(delivered).toEqual([[livePid, "SIGTERM"]]);
  });
});

describe("selectWindowsTreeToStop", () => {
  const at = (pid: number, ppid: number, startedAtMs: number | null) => ({ pid, ppid, startedAtMs });
  // 2026-11-15: tools-dev's launcher (pid 500) started the daemon's supervisor (600) and exited.
  // Hours later a game process the daemon spawned received pid 500 and exited; stopping its tree
  // walked parent PIDs, took the supervisor for its child, and the daemon left without a word.
  const launcherGoneSupervisor = at(600, 500, 1_000);
  const daemon = at(700, 600, 1_100);
  const reusedLauncherPid = at(500, 700, 50_000);
  const gameServer = at(800, 500, 50_100);
  const incident = [launcherGoneSupervisor, daemon, reusedLauncherPid, gameServer];

  it("a parent-PID walk alone reaches the daemon and its supervisor (the bug)", () => {
    expect(collectProcessTreePids(incident.map(({ pid, ppid }) => ({ pid, ppid, command: "" })), [500])).toEqual(expect.arrayContaining([600, 700]));
  });

  it("never selects the caller, its ancestors, or anything older than the spawn", () => {
    const selected = selectWindowsTreeToStop(incident, 500, { spawnedAtMs: 49_900, callerPid: 700 }).map(entry => entry.pid);
    expect(selected).toEqual([800, 500]);
  });

  it("stops the orphans of a root that already exited, created after the spawn", () => {
    expect(selectWindowsTreeToStop([daemon, at(801, 900, 50_100), at(802, 801, 50_200), at(803, 900, 40_000)], 900,
      { spawnedAtMs: 50_000, callerPid: 700 }).map(entry => entry.pid)).toEqual([802, 801]);
  });

  it("leaves a reused root PID and the newcomer's children alone, but not our root's orphans", () => {
    const newcomer = at(900, 1, 60_000);
    expect(selectWindowsTreeToStop([daemon, newcomer, at(801, 900, 50_100), at(802, 900, 60_100)], 900,
      { spawnedAtMs: 50_000, callerPid: 700 }).map(entry => entry.pid)).toEqual([801]);
  });

  it("does not follow a link to a child older than its parent, or a process with no creation time", () => {
    expect(selectWindowsTreeToStop([daemon, at(900, 700, 50_000), at(901, 900, 49_999), at(902, 900, null)], 900,
      { spawnedAtMs: 50_000, callerPid: 700 }).map(entry => entry.pid)).toEqual([900]);
  });

  it("parses the snapshot script's lines", () => {
    expect(parseWindowsTreeSnapshot("4 0 -\r\n700 600 1100\r\n\r\n")).toEqual([at(4, 0, null), at(700, 600, 1_100)]);
  });
});

describe.skipIf(process.platform !== "win32")("forceStopWindowsProcessTree", () => {
  it("stops the descendants of a root that already exited and leaves the caller running", async () => {
    const spawnedAtMs = Date.now();
    const root = spawn(process.execPath, ["-e", [
      "const { spawn } = require('node:child_process');",
      "const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });",
      "grandchild.unref(); process.stdout.write(String(grandchild.pid));",
    ].join("")], { stdio: ["ignore", "pipe", "ignore"] });
    const grandchildPid = await new Promise<number>((resolve, reject) => {
      root.once("error", reject);
      root.stdout!.once("data", (chunk) => resolve(Number(String(chunk).trim())));
    });
    await new Promise((resolve) => root.once("exit", resolve));
    try {
      await forceStopWindowsProcessTree(root.pid!, { spawnedAtMs });
      expect(await waitForProcessExit(grandchildPid, 5_000)).toBe(true);
      expect(isProcessAlive(process.pid)).toBe(true);
    } finally {
      try { process.kill(grandchildPid); } catch { /* already gone */ }
    }
  }, 30_000);
});
