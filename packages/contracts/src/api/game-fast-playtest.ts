import { GAME_ASSERTION_LIMITS, isGameSnapshot, type GameSnapshot } from './game-assertions.js';
import type { GamePlaytestPoint, ParsedGamePlaytestRequest } from './game-project.js';
import type { GameViewport } from './game-viewport.js';

/**
 * A web playtest on the game's own clock, run as fast as the PC can draw.
 *
 * A playtest used to end after 30 real seconds, so nobody could see a whole round. On
 * 2026-12-23 an eight-minute game shipped in which a player who stood still nearly won and
 * three different sensible players all won with the same score. On this clock those eight
 * minutes take a few seconds, played by nobody, by an input script or by a small player
 * module of the project.
 *
 * Both capture hosts (the desktop window and the browser fallback) share this file. They
 * only add evaluating code, sending trusted input and taking a picture.
 */

/** Game time between two questions to the player: a quick person's reaction. */
const THINK_MS = 100;
/** Real time one slice may run before the host can look at its deadline. */
const SLICE_MS = 250;
/** Real time kept for the last picture and the reply. */
const RESERVE_MS = 6000;
/** Longest real wait for the first screen. Assets load in real time. */
const READY_MS = 25_000;
const MAX_HELD_KEYS = 6;
const MAX_STATE_FIELDS = 48;

/** The plain fields of `openpixoState()` at one moment of a fast run. */
export interface GameFastState { atMs: number; state: Record<string, string | number | boolean | null> }

export interface GameFastRun {
  /** Game time reached. */
  durationMs: number;
  /** False when the real time ran out before the asked game time was reached. */
  completed: boolean;
  /** Any key or pointer input was sent, by the script or by the player. */
  played: boolean;
  states: GameFastState[];
  snapshots: GameSnapshot[];
}

/** What a capture host has to do for a fast run. */
export interface GameFastHost {
  evaluate(code: string): Promise<unknown>;
  key(name: string, down: boolean): Promise<void>;
  mouse(type: 'move' | 'down' | 'up', point: GamePlaytestPoint): Promise<void>;
  frame(atMs: number, label?: string): Promise<void>;
  delay(ms: number): Promise<void>;
  /** Game time moved on; the host stamps console messages with it. */
  at(ms: number): void;
  /** Real time left before the whole capture is cut off. */
  remainingMs(): number;
}

/**
 * Installed before the game's own scripts. Until `start()` every function passes through to
 * the browser, so loading works as usual. Afterwards frames, timers and all clocks advance
 * only inside `run()`. A message between two frames lets promises and input settle, as they
 * do between real frames. Sound keeps its own real-time clock.
 */
export const GAME_FAST_CLOCK = `(() => {
  const w = window, P = performance, D = Date;
  const native = { now: P.now.bind(P), date: D.now.bind(D), raf: w.requestAnimationFrame.bind(w),
    set: w.setTimeout.bind(w), every: w.setInterval.bind(w), clear: w.clearTimeout.bind(w) };
  const STEP = 1000 / 60, frames = new Map(), timers = new Map(), born = native.now(), gap = native.date() - native.now();
  let fast = false, now = 0, zero = 0, ids = 1e9, loads = 0, quietSince = born, player = null, think = 0, held = '[]';
  const clock = () => fast ? now : native.now();
  const call = (fn, value) => { try { fn(value); } catch (error) { if (w.reportError) w.reportError(error); else native.set(() => { throw error; }, 0); } };
  P.now = clock;
  D.now = () => Math.round(clock() + gap);
  const Clocked = new Proxy(D, {
    construct: (target, args, as) => Reflect.construct(target, args.length ? args : [D.now()], as === Clocked ? target : as),
    apply: () => new D(D.now()).toString() });
  w.Date = Clocked;
  const stamp = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp');
  if (stamp && stamp.get) Object.defineProperty(Event.prototype, 'timeStamp', { ...stamp, get() { return fast ? now : stamp.get.call(this); } });
  w.requestAnimationFrame = callback => {
    if (typeof callback !== 'function') return native.raf(callback);
    const id = ++ids; frames.set(id, callback);
    if (!fast) native.raf(time => { if (!fast && frames.delete(id)) callback(time); });
    return id;
  };
  w.cancelAnimationFrame = id => { frames.delete(id); };
  const timer = repeat => (callback, ms, ...args) => {
    if (typeof callback !== 'function') return repeat ? native.every(callback, ms) : native.set(callback, ms);
    const id = ++ids, wait = Math.max(repeat ? 1 : 0, Number(ms) || 0);
    const t = { run: () => callback.apply(w, args), due: clock() + wait, every: repeat ? wait : 0, handle: 0 };
    timers.set(id, t);
    if (!fast) t.handle = repeat ? native.every(() => { if (!fast) { t.due = clock() + wait; t.run(); } }, wait)
      : native.set(() => { if (!fast && timers.delete(id)) t.run(); }, wait);
    return id;
  };
  w.setTimeout = timer(false); w.setInterval = timer(true);
  w.clearTimeout = w.clearInterval = id => {
    const t = timers.get(id); native.clear(t ? t.handle : id); timers.delete(id);
  };
  const step = () => {
    const next = now + STEP;
    for (let guard = 0; guard < 5000; guard++) {
      let id = 0, first = null;
      for (const [key, t] of timers) if (t.due <= next && (!first || t.due < first.due)) { id = key; first = t; }
      if (!first) break;
      now = Math.max(now, first.due);
      if (first.every) first.due = now + first.every; else timers.delete(id);
      call(first.run);
    }
    now = next;
    for (const [id, callback] of [...frames]) if (frames.delete(id)) call(callback, now);
  };
  try { new PerformanceObserver(list => { loads += list.getEntries().length; quietSince = native.now(); }).observe({ type: 'resource', buffered: true }); } catch { /* Readiness then rests on the state hook. */ }
  const read = () => {
    if (typeof w.openpixoState !== 'function') return null;
    const state = w.openpixoState();
    if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.then === 'function') throw new Error('openpixoState() must return a synchronous JSON object');
    return state;
  };
  const ask = () => {
    const wish = player(read(), now - zero) || {};
    if (typeof wish !== 'object' || typeof wish.then === 'function') throw new Error('it must return a plain object at once, not a promise');
    const hold = Array.isArray(wish.hold) ? [...new Set(wish.hold)].sort() : [], same = JSON.stringify(hold) === held;
    if (same && wish.press === undefined && wish.click === undefined && wish.move === undefined && wish.done !== true) return null;
    held = JSON.stringify(hold);
    return { hold, press: wish.press, click: wish.click, move: wish.move, done: wish.done === true };
  };
  const channel = new MessageChannel(); let job = null;
  channel.port1.onmessage = () => { if (job) job(); };
  Object.defineProperty(w, '__openpixoClock', { value: Object.freeze({
    ready() {
      const age = native.now() - born, quiet = native.now() - quietSince;
      return document.readyState === 'complete' && quiet > 600
        && (typeof w.openpixoState === 'function' || age > (document.querySelector('canvas') ? 6000 : 9000));
    },
    async load(path) {
      const file = await import(new URL(path, document.baseURI).href);
      if (typeof file.default !== 'function') throw new Error('it has no default export that is a function');
      player = file.default;
    },
    start() {
      now = zero = think = native.now(); fast = true;
      for (const t of timers.values()) native.clear(t.handle);
    },
    state(whole) {
      const state = read();
      return state && JSON.stringify(whole ? state : Object.fromEntries(Object.entries(state)
        .filter(([, value]) => value === null || typeof value !== 'object').slice(0, 500)
        .map(([name, value]) => [name, typeof value === 'string' ? value.slice(0, 80) : value])));
    },
    run: (until, slice, playing) => new Promise(resolve => {
      const end = native.now() + slice;
      const finish = extra => { job = null; resolve(JSON.stringify({ now: now - zero, ...extra })); };
      job = () => {
        if (playing && player && now >= think) {
          think = now + ${THINK_MS};
          let wish; try { wish = ask(); } catch (error) { return finish({ error: String(error && error.message || error) }); }
          if (wish) return finish({ wish });
        }
        if (now - zero >= until - 0.001 || native.now() >= end) return finish();
        step(); channel.port2.postMessage(0);
      };
      job();
    }),
  }) });
})();`;

/** A module inside the project folder, as its dev server names it. */
export function parseGamePlayerPath(value: unknown): string {
  const path = typeof value === 'string' ? value.replaceAll('\\', '/').replace(/^\.\//, '') : '';
  if (path.length > 200 || !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:m?js|ts)$/.test(path)) {
    throw new Error('--player names a .js or .ts file inside the project folder, for example checks/player.js');
  }
  return path;
}

interface Wish { hold: string[]; press?: string; click?: GamePlaytestPoint; move?: GamePlaytestPoint; done: boolean }

/** The page answers for the project, so its wishes are checked like a script's steps. */
function checkedWish(value: unknown, viewport: GameViewport, keySupported: (key: string) => boolean): Wish {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const key = (name: unknown): string => {
    if (typeof name === 'string' && keySupported(name)) return name;
    throw new Error(`it asked for the key ${JSON.stringify(name) ?? 'undefined'}. Use playtest key names such as D, ArrowUp, Space or Enter`);
  };
  const point = (at: unknown): GamePlaytestPoint => {
    if (Array.isArray(at) && at.length === 2 && at.every(v => typeof v === 'number' && Number.isFinite(v))
      && at[0] >= 0 && at[0] < viewport.width && at[1] >= 0 && at[1] < viewport.height) return [at[0], at[1]];
    throw new Error(`it pointed at ${JSON.stringify(at) ?? 'undefined'}, outside the ${viewport.width}x${viewport.height} window`);
  };
  const hold = Array.isArray(input.hold) ? input.hold.map(key) : [];
  if (hold.length > MAX_HELD_KEYS) throw new Error(`it holds more than ${MAX_HELD_KEYS} keys`);
  return { hold, done: input.done === true, ...(input.press != null ? { press: key(input.press) } : {}),
    ...(input.click != null ? { click: point(input.click) } : {}), ...(input.move != null ? { move: point(input.move) } : {}) };
}

/** Numbers, short texts and flags only: lists of positions would fill an agent's conversation. */
export function gameFastStateFields(state: unknown): GameFastState['state'] {
  const fields: GameFastState['state'] = {};
  if (!state || typeof state !== 'object' || Array.isArray(state)) return fields;
  for (const [name, value] of Object.entries(state)) {
    if (Object.keys(fields).length >= MAX_STATE_FIELDS) break;
    if (!/^[\w$-]{1,64}$/.test(name)) continue;
    if (value === null || typeof value === 'boolean') fields[name] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) fields[name] = Math.round(value * 100) / 100;
    else if (typeof value === 'string') fields[name] = value.slice(0, 80);
  }
  return fields;
}

/** Play the script, then let the player (or nobody) carry on until the asked game time. */
export async function runGameFastPlaytest(request: ParsedGamePlaytestRequest, host: GameFastHost, options: {
  viewport: GameViewport; keySupported: (key: string) => boolean;
}): Promise<GameFastRun> {
  const states: GameFastState[] = [], snapshots: GameSnapshot[] = [], held = new Set<string>();
  const wantsSnapshots = Boolean(request.assertGenre || request.assertions), sampleMs = Math.max(1000, request.durationMs / 12);
  const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' s';
  let now = 0, base = 0, reloads = 0, played = false, done = false, outOfTime = false, nextFrame = request.captureIntervalMs, nextState = sampleMs;
  const playerError = (text: string) => new Error(`The player ${request.player} stopped at ${seconds(now)}: ${text}.`);
  const boot = async () => {
    const until = Math.min(READY_MS, host.remainingMs() - RESERVE_MS);
    // The page may still reload here: a dev server does that once its libraries are prepared.
    const ready = () => host.evaluate('window.__openpixoClock?.ready()').catch(() => false);
    for (let waited = 0; await ready() !== true; waited += 100) {
      if (waited >= until) throw new Error('The game did not finish loading in time for a fast playtest');
      await host.delay(100);
    }
    if (request.player) {
      const problem = await host.evaluate(`window.__openpixoClock.load(${JSON.stringify(request.player)}).then(() => '', error => String(error && error.message || error))`);
      if (problem !== '') throw new Error(`The player ${request.player} could not be loaded from the game's dev server: ${String(problem).slice(0, 300)}`);
    }
    await host.evaluate('window.__openpixoClock.start()');
  };
  const readState = async (label?: string) => {
    // Only a labelled check needs the whole state; a sample takes its plain fields.
    const whole = Boolean(label && wantsSnapshots);
    const json = await host.evaluate(`window.__openpixoClock.state(${whole})`);
    if (json === null || json === undefined) return;
    if (typeof json !== 'string' || (whole && new TextEncoder().encode(json).byteLength > GAME_ASSERTION_LIMITS.snapshotBytes)) throw new Error('Invalid or oversized playtest snapshot');
    const state: unknown = JSON.parse(json);
    if (whole) {
      const snapshot: unknown = { step: label, state };
      if (!isGameSnapshot(snapshot)) throw new Error('Invalid playtest snapshot');
      snapshots.push(snapshot);
    }
    states.push({ atMs: Math.round(now), state: gameFastStateFields(state) });
  };
  const key = async (name: string, down: boolean) => {
    played = true;
    if (down) held.add(name); else held.delete(name);
    await host.key(name, down);
  };
  const act = async (wish: Wish) => {
    for (const name of [...held]) if (!wish.hold.includes(name)) await key(name, false);
    for (const name of wish.hold) if (!held.has(name)) await key(name, true);
    if (wish.move) { played = true; await host.mouse('move', wish.move); }
    if (wish.press) { await key(wish.press, true); await advance(now + 80); await key(wish.press, false); }
    if (wish.click) {
      played = true;
      await host.mouse('move', wish.click); await host.mouse('down', wish.click); await advance(now + 50); await host.mouse('up', wish.click);
    }
    if (wish.done) done = true;
  };
  /** Advance game time; sample states and pictures on the way. Stops early when the real time is up. */
  const advance = async (target: number, playing = false): Promise<void> => {
    const until = Math.min(target, request.durationMs);
    while (now < until - 0.5 && !done && !outOfTime) {
      if (host.remainingMs() < RESERVE_MS) { outOfTime = true; return; }
      let reply: { now: number; wish?: unknown; error?: string };
      try {
        const json = await host.evaluate(`window.__openpixoClock.run(${Math.min(until, nextFrame, nextState) - base}, ${SLICE_MS}, ${playing})`);
        reply = JSON.parse(String(json));
      } catch (error) {
        // A game may reload its page, for example to start again. Its clock starts over with it.
        if (++reloads > 5 || host.remainingMs() < RESERVE_MS) throw error;
        for (const name of [...held]) await key(name, false);
        await boot(); base = now;
        continue;
      }
      now = base + reply.now;
      host.at(Math.round(now));
      if (reply.error) throw playerError(reply.error);
      const ending = now >= request.durationMs - 1;
      if (!ending && now >= nextState - 0.5) { nextState += sampleMs; await readState(); }
      if (!ending && now >= nextFrame - 0.5) { nextFrame += request.captureIntervalMs; await host.frame(Math.round(now)); }
      if (reply.wish) {
        let wish: Wish;
        try { wish = checkedWish(reply.wish, options.viewport, options.keySupported); } catch (error) { throw playerError((error as Error).message); }
        await act(wish);
      }
    }
  };

  await boot();
  await host.frame(0);
  for (const step of request.script) {
    if ('wait' in step) await advance(now + step.wait);
    else if ('key' in step) {
      if ('down' in step) await key(step.key, step.down);
      else { await key(step.key, true); await advance(now + (step.holdMs ?? 80)); await key(step.key, false); }
    } else if ('capture' in step) { await readState(step.capture); await host.frame(Math.round(now), step.capture); }
    else {
      played = true;
      if ('click' in step) { await host.mouse('move', step.click); await host.mouse('down', step.click); await advance(now + 50); await host.mouse('up', step.click); }
      else if ('move' in step) await host.mouse('move', step.move);
      else if ('mouseDown' in step) { await host.mouse('move', step.mouseDown); await host.mouse('down', step.mouseDown); }
      else if ('mouseUp' in step) { await host.mouse('move', step.mouseUp); await host.mouse('up', step.mouseUp); }
      else {
        const { from, to, durationMs = 300 } = step.drag, count = Math.max(1, Math.min(30, Math.round(durationMs / 33)));
        await host.mouse('move', from); await host.mouse('down', from);
        for (let i = 1; i <= count; i++) {
          await advance(now + durationMs / count);
          await host.mouse('move', [from[0] + (to[0] - from[0]) * i / count, from[1] + (to[1] - from[1]) * i / count]);
        }
        await host.mouse('up', to);
      }
    }
  }
  await advance(request.durationMs, Boolean(request.player));
  for (const name of [...held]) await key(name, false);
  await readState();
  await host.frame(Math.round(now), 'final');
  return { durationMs: Math.round(now), completed: done || now >= request.durationMs - 1, played, states, snapshots };
}
