import { describe, expect, it, vi } from "vitest";
import { LaunchPeer } from "../src/launch-peer.js";

describe("launch peers", () => {
  it("accepts only the intended peer, action and launch, once, and authenticates replies", async () => {
    const parent = LaunchPeer.create();
    const env = parent.environment();
    const peer = LaunchPeer.consume(env);
    expect(env).toEqual({});
    expect(() => LaunchPeer.consume(env)).toThrow();
    const handler = vi.fn(async (input) => ({ accepted: input }));
    const wrong = LaunchPeer.create();
    await expect(peer.receive("bind", { secret: "private" }, handler)).rejects.toThrow();
    await parent.call("bind", { secret: "private" }, async frame => {
      expect(JSON.stringify(frame)).not.toContain("private");
      await expect(wrong.receive("bind", frame, handler)).rejects.toThrow();
      await expect(peer.receive("other", frame, handler)).rejects.toThrow();
      const response = await peer.receive("bind", frame, handler);
      await expect(peer.receive("bind", frame, handler)).rejects.toThrow();
      return response;
    }).then(result => expect(result).toEqual({ accepted: { secret: "private" } }));
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(parent.call("bind", {}, async () => ({ accepted: true }))).rejects.toThrow();
  });

  it("expires a delivery before executing the request", async () => {
    vi.useFakeTimers();
    try {
      const parent = LaunchPeer.create();
      const peer = LaunchPeer.consume(parent.environment());
      const handler = vi.fn();
      await expect(parent.call("bind", {}, frame => {
        vi.advanceTimersByTime(60_000);
        return peer.receive("bind", frame, handler);
      })).rejects.toThrow();
      expect(handler).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

it("requires a reply from the launched generation before trusting a status URL", async () => {
  const { getSidecarStatus } = await import("../src/operations.js");
  const { resolvePrivateIpcPath } = await import("../src/stamp.js");
  const { createJsonIpcServer } = await import("../src/json-ipc.js");
  const stamp = { app: "fake", mode: "test", source: "test", namespace: "peer-" + process.pid, channel: "local" };
  const launcher = LaunchPeer.create();
  const peer = LaunchPeer.consume(launcher.environment());
  let attest = false;
  const server = await createJsonIpcServer({
    socketPath: resolvePrivateIpcPath(stamp),
    handler: async frame => {
      const status = { url: "http://127.0.0.1:9876" };
      if (!attest) return status;
      const { proof, type } = frame as { proof: unknown; type: string };
      return await peer.receive(type, proof, pid => {
        expect(pid).toBe(process.pid);
        return status;
      });
    },
  });
  try {
    await expect(getSidecarStatus(stamp, { peer: launcher, generationPid: process.pid })).rejects.toThrow();
    attest = true;
    await expect(getSidecarStatus(stamp, { peer: launcher, generationPid: process.pid })).resolves.toHaveProperty("url");
  } finally {
    await server.close();
  }
});
