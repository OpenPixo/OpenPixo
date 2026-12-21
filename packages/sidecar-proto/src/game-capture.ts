export type DesktopGameCaptureInput = {
  url: string;
  timeoutMs: number;
  waitMs: number;
  // Opaque application payload. The desktop capture host validates the shared
  // game contract before it creates a window; the protocol only bounds the wire.
  playtest?: unknown;
  // Window size for the capture; the desktop parses it with the shared game contract.
  viewport?: unknown;
  // Opaque state condition to wait for before the screenshot; the desktop parses it with the shared game contract.
  waitFor?: unknown;
};

// The longest screenshot delay (`GAME_CAPTURE_WAIT_MAX_MS` in the game contract).
const GAME_CAPTURE_WAIT_MAX_MS = 30_000;

export function normalizeDesktopGameCaptureInput(value: unknown): DesktopGameCaptureInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid game capture input');
  const input = value as Record<string, unknown>;
  if (typeof input.url !== 'string' || typeof input.timeoutMs !== 'number' || !Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 120_000
    || typeof input.waitMs !== 'number' || !Number.isInteger(input.waitMs) || input.waitMs < 0 || input.waitMs > GAME_CAPTURE_WAIT_MAX_MS) throw new Error('invalid game capture input');
  const url = new URL(input.url);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('game capture requires a loopback HTTP URL');
  if (input.playtest !== undefined) {
    if (!input.playtest || typeof input.playtest !== 'object' || Array.isArray(input.playtest)) throw new Error('invalid game playtest input');
    let wire: string;
    try { wire = JSON.stringify(input.playtest); } catch { throw new Error('invalid game playtest input'); }
    if (!wire || wire.length > 32_768) throw new Error('game playtest input exceeds capture limit');
  }
  let viewport: { width: number; height: number } | undefined;
  if (input.viewport !== undefined) {
    const size = input.viewport as Record<string, unknown> | null;
    if (!size || typeof size !== 'object' || Array.isArray(size) || typeof size.width !== 'number' || typeof size.height !== 'number') throw new Error('invalid game capture viewport');
    viewport = { width: size.width, height: size.height };
  }
  let waitFor: unknown;
  if (input.waitFor !== undefined) {
    if (!input.waitFor || typeof input.waitFor !== 'object' || Array.isArray(input.waitFor)) throw new Error('invalid game capture condition');
    let wire: string;
    try { wire = JSON.stringify(input.waitFor); } catch { throw new Error('invalid game capture condition'); }
    if (!wire || wire.length > 1024) throw new Error('game capture condition exceeds capture limit');
    waitFor = JSON.parse(wire);
  }
  return { url: url.href, timeoutMs: input.timeoutMs, waitMs: input.waitMs, ...(input.playtest !== undefined ? { playtest: input.playtest } : {}),
    ...(viewport ? { viewport } : {}), ...(waitFor !== undefined ? { waitFor } : {}) };
}
