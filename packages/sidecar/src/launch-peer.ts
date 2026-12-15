import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_ENV = "PIXO_SIDECAR_PEER_KEY";
const TTL_MS = 30_000;

type Wire = { iv: string; body: string; tag: string };
const denied = () => new Error("untrusted sidecar peer");

/**
 * One launcher and one child. A fresh key is delivered to the child at
 * spawn, never via the discoverable endpoint, argv, status, or runtime
 * paths. Seal the input before sending to an endpoint whose owner is
 * unknown. Bind each authenticated reply to its unique request.
 */
export class LaunchPeer {
  readonly #seen = new Map<string, number>();
  readonly #key: Buffer;
  private constructor(key: Buffer) { this.#key = key; }

  static create(): LaunchPeer {
    return new LaunchPeer(randomBytes(32));
  }

  environment(): Record<string, string> {
    return { [KEY_ENV]: this.#key.toString("base64url") };
  }

  static consumeOptional(env: NodeJS.ProcessEnv = process.env): LaunchPeer | undefined {
    return env[KEY_ENV] == null ? undefined : LaunchPeer.consume(env);
  }

  static consume(env: NodeJS.ProcessEnv = process.env): LaunchPeer {
    const value = env[KEY_ENV];
    delete env[KEY_ENV];
    if (!value || !/^[a-zA-Z0-9_-]{43}$/.test(value)) throw denied();
    return new LaunchPeer(Buffer.from(value, "base64url"));
  }

  #seal(context: string[], input: unknown): Wire {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify(context)));
    const body = Buffer.concat([cipher.update(JSON.stringify({ time: Date.now(), input })), cipher.final()]);
    return { iv: iv.toString("base64url"), tag: cipher.getAuthTag().toString("base64url"), body: body.toString("base64url") };
  }

  #open(context: string[], wire: unknown): { iv: string; input: unknown } {
    try {
      const { iv, tag, body } = wire as Wire;
      if (typeof iv !== "string" || typeof tag !== "string" || typeof body !== "string") throw denied();
      const nonce = Buffer.from(iv, "base64url");
      if (nonce.length !== 12 || nonce.toString("base64url") !== iv) throw denied();
      const decipher = createDecipheriv("aes-256-gcm", this.#key, nonce, { authTagLength: 16 });
      decipher.setAAD(Buffer.from(JSON.stringify(context)));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      const { time, input } = JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8"));
      const now = Date.now();
      if (!Number.isSafeInteger(time) || time > now + 1000 || time + TTL_MS <= now) throw denied();
      for (const [id, expires] of this.#seen) if (expires <= now) this.#seen.delete(id);
      if (this.#seen.has(iv) || this.#seen.size >= 4096) throw denied();
      this.#seen.set(iv, time + TTL_MS);
      return { iv, input };
    } catch {
      throw denied();
    }
  }

  async call<T>(action: string, input: unknown, send: (frame: unknown) => Promise<unknown>): Promise<T> {
    const frame = this.#seal(["request", action], input);
    return this.#open(["response", action, frame.iv], await send(frame)).input as T;
  }

  async receive(action: string, wire: unknown, handler: (input: unknown) => unknown): Promise<unknown> {
    const { iv, input } = this.#open(["request", action], wire);
    return this.#seal(["response", action, iv], await handler(input));
  }
}
