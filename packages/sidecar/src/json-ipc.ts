/**
 * @module json-ipc
 *
 * Newline-delimited JSON IPC over a unix socket / Windows named pipe. Provides a
 * server that decodes one JSON frame per connection (UTF-8 safe across chunk
 * boundaries), runs a handler, and replies `{ok,result}`/`{ok:false,error}`, plus
 * a client request with timeout. Includes opt-in structured tracing (gated by
 * `PIXO_JSON_IPC_TRACE`) and stale-socket cleanup before binding. The trace
 * sequence counter is module-private singleton state. Depends on `node:fs`,
 * `node:net`, `node:path`, the shared net close helper,
 * the IPC-path recognizer, and the public IPC types.
 */

import { chmod, lstat, mkdir, rm } from "node:fs/promises";
import { createConnection, createServer as createNetServer, type Socket } from "node:net";
import { dirname } from "node:path";

import { isWindowsNamedPipePath } from "./ipc-path.js";
import { closeServer } from "./net.js";
import type { JsonIpcHandler, JsonIpcServerHandle } from "./types.js";

type UnixSocketIdentity = Readonly<{ dev: number; ino: number }>;

// Allow large HTML exports and image replies. A peer may lower either cap.
const MAX_FRAME_BYTES = 64 * 1024 * 1024;
const FRAME_DEADLINE_MS = 15_000;

class FrameTooLarge extends Error {
  constructor() { super("IPC frame too large"); }
}

function checkFrameLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > MAX_FRAME_BYTES) throw new Error("invalid IPC byte limit");
}

/** Scan only new bytes. Keep split UTF-8 code points intact across reads. */
function frameReader(limit: number) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  return (chunk: Buffer): string | null => {
    const newline = chunk.indexOf(10);
    const body = newline === -1 ? chunk : chunk.subarray(0, newline);
    bytes += body.length;
    if (bytes > limit) throw new FrameTooLarge();
    text += decoder.decode(body, { stream: newline === -1 });
    if (newline === -1) return null;
    const frame = text;
    text = "";
    return frame;
  };
}

async function readUnixSocketIdentity(socketPath: string): Promise<UnixSocketIdentity | null> {
  if (isWindowsNamedPipePath(socketPath)) return null;
  const entry = await lstat(socketPath).catch(() => null);
  return entry?.isSocket() ? { dev: entry.dev, ino: entry.ino } : null;
}

async function removeOwnedUnixSocket(socketPath: string, owned: UnixSocketIdentity | null): Promise<void> {
  if (owned == null) return;
  const current = await readUnixSocketIdentity(socketPath);
  if (current?.dev === owned.dev && current.ino === owned.ino) await rm(socketPath, { force: true });
}

let jsonIpcTraceSeq = 0;

/**
 * @internal Whether JSON-IPC tracing is enabled via `PIXO_JSON_IPC_TRACE`.
 */
function jsonIpcTraceEnabled(): boolean {
  const value = process.env.PIXO_JSON_IPC_TRACE;
  return value === "1" || value === "true" || value === "yes";
}

/**
 * @internal Allocate a per-connection trace id.
 */
function nextJsonIpcTraceId(): string {
  jsonIpcTraceSeq += 1;
  return `ipc-${process.pid}-${jsonIpcTraceSeq}`;
}

/**
 * @internal Elapsed milliseconds since `startedAt` (an hrtime bigint).
 */
function jsonIpcTraceDurationMs(startedAt: bigint): number {
  return Number((process.hrtime.bigint() - startedAt) / 1_000_000n);
}

/**
 * @internal Produce a compact, PII-light summary of a message for tracing.
 */
function summarizeJsonIpcMessage(message: unknown): Record<string, unknown> {
  if (message == null || typeof message !== "object") return { type: typeof message };
  const input = message as { input?: unknown; type?: unknown };
  const summary: Record<string, unknown> = { type: typeof input.type === "string" ? input.type : typeof input.type };
  if ("input" in input) {
    summary.hasInput = true;
    if (input.input != null && typeof input.input === "object") {
      summary.inputKeys = Object.keys(input.input as Record<string, unknown>).sort();
    } else {
      summary.inputType = typeof input.input;
    }
  }
  return summary;
}

/**
 * @internal Emit a trace line to stderr when tracing is enabled.
 */
function traceJsonIpc(event: string, details: Record<string, unknown>): void {
  if (!jsonIpcTraceEnabled()) return;
  console.error("[openpixo sidecar] json ipc trace", { event, ...details });
}

/**
 * @internal Extract a Node error `code` string from an unknown thrown value.
 */
function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error == null || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return code == null ? null : String(code);
}

/**
 * @internal Extract a human-readable message from an unknown thrown value.
 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @internal Shape an unknown error into the `{code?,message}` IPC error payload.
 */
function jsonIpcError(error: unknown): { code?: string; message: string } {
  return {
    ...(errorCode(error) == null ? {} : { code: errorCode(error) as string }),
    message: errorMessage(error),
  };
}

/**
 * @internal Decide whether a unix socket path is a stale (dead) endpoint safe to
 * unlink: it exists as a socket but refuses/ENOENTs on connect.
 */
async function staleUnixSocketExists(socketPath: string): Promise<boolean> {
  try {
    const stat = await lstat(socketPath);
    if (!stat.isSocket()) return false;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }

  return await new Promise<boolean>((resolveStale, rejectStale) => {
    const socket = createConnection(socketPath);
    let settled = false;
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      callback();
    };

    socket.once("connect", () => settle(() => resolveStale(false)));
    socket.once("error", (error) => {
      const code = errorCode(error);
      if (code === "ENOENT" || code === "ECONNREFUSED") {
        settle(() => resolveStale(true));
        return;
      }
      settle(() => rejectStale(error));
    });
  });
}

/**
 * @internal Prepare a socket path for binding: ensure the parent dir exists and
 * unlink a stale socket (no-op for Windows named pipes).
 */
async function prepareIpcPath(socketPath: string): Promise<void> {
  if (isWindowsNamedPipePath(socketPath)) return;
  await mkdir(dirname(socketPath), { mode: 0o700, recursive: true });
  await chmod(dirname(socketPath), 0o700);
  if (await staleUnixSocketExists(socketPath)) await rm(socketPath, { force: true });
}

/**
 * Start a newline-delimited JSON IPC server on a unix socket / named pipe: each
 * connection carries one JSON request, the handler's result is written back as
 * `{ok:true,result}` (or `{ok:false,error}` on parse/handler failure).
 * @returns A handle whose `close()` stops the server and unlinks the socket.
 */
export async function createJsonIpcServer({
  handler,
  socketPath,
  maxRequestBytes = MAX_FRAME_BYTES,
}: {
  handler: JsonIpcHandler;
  socketPath: string;
  maxRequestBytes?: number;
}): Promise<JsonIpcServerHandle> {
  checkFrameLimit(maxRequestBytes);
  await prepareIpcPath(socketPath);
  const reading = new Set<Socket>();
  let pendingBytes = 0;
  const server = createNetServer((socket) => {
    const readFrame = frameReader(maxRequestBytes);
    reading.add(socket);
    let bufferedBytes = 0;
    // Absolute deadline, so trickling bytes cannot hold the connection open.
    const deadline = setTimeout(() => socket.destroy(), FRAME_DEADLINE_MS);
    deadline.unref();
    const finishRead = () => {
      clearTimeout(deadline);
      if (reading.delete(socket)) pendingBytes -= bufferedBytes;
    };
    socket.once("close", finishRead);
    function reply(payload: unknown) {
      // The handler can be long-running. Bound socket lifetime only once
      // its reply is ready, even if the requester stops reading.
      const frame = JSON.stringify(payload);
      const flushDeadline = setTimeout(() => socket.destroy(), FRAME_DEADLINE_MS);
      flushDeadline.unref();
      socket.once("close", () => clearTimeout(flushDeadline));
      socket.end(`${frame}\n`);
    }
    const traceId = nextJsonIpcTraceId();
    const startedAt = process.hrtime.bigint();
    traceJsonIpc("server.connection", { socketPath, traceId });
    socket.on("error", (error) => {
      traceJsonIpc("server.socket_error", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        error: error instanceof Error ? error.message : String(error),
        socketPath,
        traceId,
      });
    });
    socket.on("close", () => {
      traceJsonIpc("server.socket_close", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        socketPath,
        traceId,
      });
    });
    socket.on("data", async (chunk) => {
      if (!reading.has(socket)) return;
      traceJsonIpc("server.data", {
        bytes: chunk.byteLength,
        durationMs: jsonIpcTraceDurationMs(startedAt),
        socketPath,
        traceId,
      });
      let frame: string | null = null;
      let message: unknown;
      try {
        bufferedBytes += chunk.length;
        pendingBytes += chunk.length;
        if (pendingBytes > 2 * MAX_FRAME_BYTES) throw new FrameTooLarge();
        frame = readFrame(chunk);
        if (frame === null) return;
        finishRead();
        message = JSON.parse(frame);
      } catch (error) {
        finishRead();
        // SyntaxError messages can include private frame contents.
        const failure = error instanceof FrameTooLarge ? error : new Error("invalid IPC request");
        traceJsonIpc("server.frame_parse_failed", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          error: failure.message,
          socketPath,
          traceId,
        });
        reply({ ok: false, error: jsonIpcError(failure) });
        return;
      }
      const messageSummary = summarizeJsonIpcMessage(message);
      traceJsonIpc("server.frame_parsed", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        frameBytes: Buffer.byteLength(frame),
        message: messageSummary,
        socketPath,
        traceId,
      });
      try {
        traceJsonIpc("server.handler_start", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          message: messageSummary,
          socketPath,
          traceId,
        });
        const result = await handler(message);
        traceJsonIpc("server.handler_success", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          message: messageSummary,
          socketPath,
          traceId,
        });
        reply({ ok: true, result });
      } catch (error) {
        traceJsonIpc("server.handler_failed", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          error: error instanceof Error ? error.message : String(error),
          message: messageSummary,
          socketPath,
          traceId,
        });
        reply({ ok: false, error: jsonIpcError(error) });
      }
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(socketPath, () => {
      server.off("error", rejectListen);
      resolveListen();
    });
  });
  if (!isWindowsNamedPipePath(socketPath)) await chmod(socketPath, 0o600);
  const ownedSocket = await readUnixSocketIdentity(socketPath);

  return {
    async close() {
      await removeOwnedUnixSocket(socketPath, ownedSocket);
      const closing = closeServer(server);
      for (const socket of reading) socket.destroy();
      await closing;
    },
  };
}

/**
 * Send one newline-delimited JSON request over a unix socket / named pipe and
 * resolve with the server's `result`, rejecting on error response or timeout.
 * @returns The server's `result` payload.
 */
export async function requestJsonIpc<T = any>(
  socketPath: string,
  payload: unknown,
  { timeoutMs = 1500, maxResponseBytes = MAX_FRAME_BYTES }: { timeoutMs?: number; maxResponseBytes?: number } = {},
): Promise<T> {
  checkFrameLimit(maxResponseBytes);
  // Serialize before opening a socket. Cyclic payloads must reject the promise.
  const frame = `${JSON.stringify(payload)}\n`;
  return await new Promise<T>((resolveRequest, rejectRequest) => {
    const socket = createConnection(socketPath);
    const traceId = nextJsonIpcTraceId();
    const startedAt = process.hrtime.bigint();
    let settled = false;
    const readFrame = frameReader(maxResponseBytes);
    const messageSummary = summarizeJsonIpcMessage(payload);
    traceJsonIpc("client.connect_start", { message: messageSummary, socketPath, timeoutMs, traceId });
    const settle = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      callback();
    };
    const timeout = setTimeout(() => {
      traceJsonIpc("client.timeout", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        message: messageSummary,
        socketPath,
        timeoutMs,
        traceId,
      });
      socket.destroy();
      settle(() => rejectRequest(new Error(`IPC request timed out: ${socketPath}`)));
    }, timeoutMs);

    socket.on("connect", () => {
      traceJsonIpc("client.connected", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        message: messageSummary,
        socketPath,
        traceId,
      });
      traceJsonIpc("client.write_start", {
        bytes: Buffer.byteLength(frame),
        durationMs: jsonIpcTraceDurationMs(startedAt),
        message: messageSummary,
        socketPath,
        traceId,
      });
      const flushed = socket.write(frame, () => {
        traceJsonIpc("client.write_callback", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          message: messageSummary,
          socketPath,
          traceId,
        });
      });
      if (!flushed) {
        socket.once("drain", () => {
          traceJsonIpc("client.drain", {
            durationMs: jsonIpcTraceDurationMs(startedAt),
            message: messageSummary,
            socketPath,
            traceId,
          });
        });
      }
    });
    socket.on("data", (chunk) => {
      if (settled) return;
      traceJsonIpc("client.data", {
        bytes: chunk.byteLength,
        durationMs: jsonIpcTraceDurationMs(startedAt),
        message: messageSummary,
        socketPath,
        traceId,
      });
      let response: { error?: { message?: string }; ok: boolean; result?: T };
      try {
        const data = readFrame(chunk);
        if (data === null) return;
        response = JSON.parse(data);
        if (typeof response?.ok !== "boolean") throw new Error("invalid IPC status");
      } catch (error) {
        socket.destroy();
        settle(() => rejectRequest(error instanceof FrameTooLarge ? error : new Error("invalid IPC response")));
        return;
      }
      socket.destroy();
      settle(() => {
        if (!response.ok) {
          const message = typeof response.error?.message === "string" ? response.error.message : "IPC request failed";
          traceJsonIpc("client.response_error", {
            durationMs: jsonIpcTraceDurationMs(startedAt),
            error: message,
            message: messageSummary,
            socketPath,
            traceId,
          });
          rejectRequest(new Error(message));
          return;
        }
        traceJsonIpc("client.response_success", {
          durationMs: jsonIpcTraceDurationMs(startedAt),
          message: messageSummary,
          socketPath,
          traceId,
        });
        resolveRequest(response.result as T);
      });
    });
    socket.on("error", (error) => {
      traceJsonIpc("client.socket_error", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        error: error instanceof Error ? error.message : String(error),
        message: messageSummary,
        socketPath,
        traceId,
      });
      settle(() => rejectRequest(error));
    });
    socket.on("close", () => {
      settle(() => rejectRequest(new Error("IPC connection closed before a complete response")));
      traceJsonIpc("client.socket_close", {
        durationMs: jsonIpcTraceDurationMs(startedAt),
        message: messageSummary,
        socketPath,
        traceId,
      });
    });
  });
}
