import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createJsonIpcServer, requestJsonIpc } from "../src/json-ipc.js";
import { closeServer } from "../src/net.js";

describe("one bounded JSON frame per sidecar connection", () => {
  let root: string;
  let socketPath: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "pixo-frame-"));
    socketPath = process.platform === "win32" ? `\\\\.\\pipe\\pixo-${randomUUID()}` : join(root, "ipc.sock");
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(root, { recursive: true, force: true });
  });

  it.each([
    ["non-boolean status", '{"ok":"true","result":42}\n', /invalid IPC response/],
    ["invalid JSON", 'broken\n', /invalid IPC response/],
    ["truncated JSON", '{"ok":true', /closed before/],
    ["oversized response", '{"ok":true,"result":"字字字字"}\n', /too large/],
  ] as const)("rejects %s without throwing from a socket callback", async (_label, body, error) => {
    const peer = createServer(socket => socket.once("data", () => socket.end(body)));
    peer.listen(socketPath);
    await once(peer, "listening");
    try {
      await expect(requestJsonIpc(socketPath, {}, { maxResponseBytes: 30 })).rejects.toThrow(error);
    } finally {
      await closeServer(peer);
    }
  });

  it("counts request bytes before dispatch and accepts exactly the limit", async () => {
    const handler = vi.fn(() => true);
    const server = await createJsonIpcServer({ socketPath, handler, maxRequestBytes: 8 });
    try {
      await expect(requestJsonIpc(socketPath, "字字")).resolves.toBe(true);
      await expect(requestJsonIpc(socketPath, "字字a")).rejects.toThrow(/too large/);
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      await server.close();
    }
  });

  it.each(["timeout", "shutdown"])("retires an incomplete request on %s without dispatch", async reason => {
    const handler = vi.fn();
    const server = await createJsonIpcServer({ socketPath, handler });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const socket = createConnection(socketPath);
    const closed = new Promise<void>(resolve => socket.once("close", () => resolve()));
    socket.on("error", () => { /* A discarded partial frame may reset the pipe. */ });
    try {
      await once(socket, "connect");
      socket.write("{");
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      if (reason === "timeout") await vi.advanceTimersByTimeAsync(15_000);
      else await server.close();
      await closed;
      expect(handler).not.toHaveBeenCalled();
    } finally {
      socket.destroy();
      await server.close();
    }
  });

  it("drops a second frame while the first handler is running", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const handler = vi.fn(async () => {
      entered.resolve();
      await release.promise;
      return true;
    });
    const server = await createJsonIpcServer({ socketPath, handler });
    const socket = createConnection(socketPath);
    try {
      socket.write("1\n");
      await entered.promise;
      // Acknowledge the second write before releasing the first handler.
      await new Promise<void>(resolve => socket.write("2\n", () => resolve()));
      const end = once(socket, "end");
      socket.resume();
      release.resolve();
      await end;
      expect(handler).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      socket.destroy();
      await server.close();
    }
  });
});
