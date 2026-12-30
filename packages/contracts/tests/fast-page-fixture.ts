import { createContext, runInContext } from 'node:vm';
import { GAME_FAST_CLOCK, runGameFastPlaytest, type GameFastHost } from '../src/api/game-fast-playtest.js';
import { gamePlaytestKey, parseGamePlaytestRequest } from '../src/api/game-project.js';

const viewport = { width: 1280, height: 720 };

/** A browser window that is just big enough for the clock. Its own frames, files and decoding take real time. */
export function page(game: string, frameMs = 16, extra: Record<string, unknown> = {}) {
  const timers = { setTimeout, setInterval, clearTimeout };
  const later = <T>(ms: number, value: T) => new Promise<T>(done => setTimeout(() => done(value), ms));
  const window: Record<string, unknown> = {
    performance: { now: () => performance.now() }, real: () => performance.now(), Event, EventTarget, CustomEvent, URL, console,
    document: { readyState: 'complete', querySelector: () => ({}), baseURI: 'http://127.0.0.1:5173/' },
    // Any file arrives after the milliseconds in its name, for example "/300.png".
    fetch: (url: string) => later(Number(/\d+/.exec(url)?.[0] ?? 0), { ok: true }),
    BaseAudioContext: class { decodeAudioData(ms: number) { return later(ms, {}); } },
    HTMLImageElement: class {
      complete = true; heard: Array<() => void> = [];
      addEventListener(type: string, listener: () => void) { if (type === 'load') this.heard.push(listener); }
      set src(url: string) { this.complete = false; void later(Number(/\d+/.exec(url)?.[0] ?? 0), 0).then(() => { this.complete = true; for (const listener of this.heard) listener(); }); }
    },
    requestAnimationFrame: (callback: (time: number) => void) => { setTimeout(() => callback(performance.now()), frameMs); return 0; },
    cancelAnimationFrame: () => {}, reportError: (error: unknown) => { errors.push(String(error)); },
    setTimeout: timers.setTimeout, setInterval: timers.setInterval, clearTimeout: timers.clearTimeout, clearInterval: timers.clearTimeout, addEventListener() {},
    MessageChannel: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => { setImmediate(() => this.port1.onmessage?.()); } }; },
  };
  const errors: string[] = [];
  Object.assign(window, extra); window.window = window;
  const context = createContext(window);
  runInContext(GAME_FAST_CLOCK, context);
  runInContext(game, context);
  return { errors, evaluate: async (code: string): Promise<unknown> => await runInContext(code, context) };
}

export function host(evaluate: GameFastHost['evaluate'], extra: Partial<GameFastHost> = {}) {
  const sent: string[] = [], frames: Array<[number, string | undefined]> = [];
  const value: GameFastHost = { evaluate, delay: ms => new Promise(resolve => setTimeout(resolve, ms)), remainingMs: () => 60_000, at() {}, reload: async () => { throw new Error('this browser opens a page only once'); },
    key: async (name, down) => { sent.push((down ? '+' : '-') + name); await evaluate(`window.onKey?.(${JSON.stringify(name)}, ${down})`); },
    mouse: async (type, point) => { sent.push(`${type} ${point.join(',')}`); }, frame: async (atMs, label) => { frames.push([atMs, label]); }, ...extra };
  return { value, sent, frames };
}
export const run = (input: unknown, value: GameFastHost) => runGameFastPlaytest(parseGamePlaytestRequest(input), value, { viewport, keyName: gamePlaytestKey });
