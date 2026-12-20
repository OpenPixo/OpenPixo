import { spawn } from "node:child_process";
import { once } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SidecarFactory, type SidecarStamp, type SidecarStopReason } from "../src/index.js";

// A sidecar that stops by itself must say why, so an unexplained shutdown in a
// log (desktop D6) can be traced to its trigger.

const originalArgv = [...process.argv];
const originalEndpoint = process.env.PIXO_SIDECAR_CLIENT_ENDPOINT;
const originalSupervisedContext = process.env.PIXO_SIDECAR_SUPERVISED_CONTEXT;

function stampFor(label: string): SidecarStamp {
  return { app: "desktop", channel: "local", mode: "dev", namespace: `stop-reason-${label}-${process.pid}`, source: "tools-dev" };
}

function installCurrentProcess(stamp: SidecarStamp, generationPid = process.pid): void {
  process.argv = [process.execPath, "/tmp/sidecar-entry.js"];
  process.env.PIXO_SIDECAR_SUPERVISED_CONTEXT = JSON.stringify({
    generationPid,
    resources: { dataRoot: null, ownerPid: null, port: 0, runtimeRoot: "/tmp/openpixo-test-runtime" },
    stamp,
  });
}

function recordingClient(reasons: SidecarStopReason[]) {
  return SidecarFactory.create({
    lifecycle: {
      async start() { return {}; },
      status() { return {}; },
      async stop(_runtime, reason) { reasons.push(reason); },
    },
  });
}

async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore", windowsHide: true });
  const pid = child.pid;
  await once(child, "exit");
  if (pid == null) throw new Error("could not spawn a short-lived process");
  return pid;
}

afterEach(() => {
  vi.restoreAllMocks();
  process.argv = [...originalArgv];
  if (originalEndpoint == null) delete process.env.PIXO_SIDECAR_CLIENT_ENDPOINT;
  else process.env.PIXO_SIDECAR_CLIENT_ENDPOINT = originalEndpoint;
  if (originalSupervisedContext == null) delete process.env.PIXO_SIDECAR_SUPERVISED_CONTEXT;
  else process.env.PIXO_SIDECAR_SUPERVISED_CONTEXT = originalSupervisedContext;
});

describe("sidecar stop reason", () => {
  it("tells the lifecycle that a stop request arrived over IPC", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    installCurrentProcess(stampFor("ipc"));
    const reasons: SidecarStopReason[] = [];
    const client = recordingClient(reasons);
    await client.start();
    const connection = SidecarFactory.connectInherited(SidecarFactory.inheritedEnvironment());
    await expect(connection?.requestStop("desktop")).resolves.toEqual({ accepted: true });
    await client.waitUntilStopped();
    expect(reasons).toEqual(["stop-request"]);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  });

  it("tells the lifecycle that its supervisor process disappeared", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    installCurrentProcess(stampFor("supervisor"), await deadPid());
    const reasons: SidecarStopReason[] = [];
    const client = recordingClient(reasons);
    await client.start();
    await vi.waitFor(() => expect(reasons).toEqual(["supervisor-exited"]), { timeout: 5_000, interval: 100 });
    await client.waitUntilStopped();
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
  }, 10_000);

  it("keeps the first reason when stops overlap and names a direct stop", async () => {
    installCurrentProcess(stampFor("direct"));
    const reasons: SidecarStopReason[] = [];
    const client = recordingClient(reasons);
    await client.start();
    await Promise.all([client.stop(), client.stop("stop-request")]);
    expect(reasons).toEqual(["requested"]);
  });
});
