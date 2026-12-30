import { GAME_ASSERTION_LIMITS, isGameSnapshot, type GameSnapshot } from './game-assertions.js';
import type { GamePlaytestButton, GamePlaytestPoint, ParsedGamePlaytestRequest } from './game-project.js';
import { GAME_BURST, gameBurstLabel, gameBurstTimes, gamePlaytestHostSteps, parseGameBurst, type GamePlaytestBurst } from './game-playtest-burst.js';
import { GAME_FREEZE_MS, GAME_FREEZE_START_MS, gamePlaytestFreezes, type GamePlaytestFreeze } from './game-freeze.js';
import { GAME_RELOAD, GameReloads, type GamePlaytestReload, type GameReloadHost } from './game-reload.js';
import type { GameViewport } from './game-viewport.js';
import { GAME_WALKER, GAME_WALK_LIMITS, isGameWalkPicture } from './game-walk.js';
import { GAME_DRAWING_HOOK } from './game-drawing.js';
import { GAME_BLIND_PLAYERS, checkedGameBlindRound, gameBlindPlayer, isGameBlindPlayer } from './game-blind-players.js';
import { GAME_HIDER } from './game-hidden-page.js';
import { GAME_WATCHER } from './game-watch-page.js';
import { GameWatcher, type GameWatchReport } from './game-watch.js';
import { GAME_LOOKER } from './game-look-page.js';
import { GAME_LOOK_LIMITS, GameLooker, type GameLookNotes } from './game-look.js';
import { GameListener } from './game-heard.js';
import { GAME_HEARD_HOOK, GAME_HEARD_NOTES } from './game-heard-page.js';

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
const RESERVE_MS = GAME_RELOAD.reserveMs;
/** Longest real wait for the first screen. Assets load in real time. */
const READY_MS = 25_000;
/** A file still on its way after this long no longer holds the clock: a request may be left open for good. */
const LOAD_MS = 10_000;
/** Real time one callback may run on a clock that stands still. */
const CALLBACK_MS = 50;
/** Real time without an answer after which a callback counts as endless. */
const SILENT_MS = 15_000;
/** How often a game may load its page again, for example to start the next round. */
const RELOADS = 20;
/** Game time drawn before each picture, so that trails and fades are in it. */
const SEEN_MS = 100;
const MAX_HELD_KEYS = 6;
const MAX_STATE_FIELDS = 48;

/** The plain fields of `openpixoState()` at one moment of a fast run. */
export interface GameFastState { atMs: number; state: Record<string, string | number | boolean | null> }

export interface GameFastRun {
  /** Game time reached. */
  durationMs: number;
  /** False when the real time ran out before the asked game time was reached, or when `problem` ended the run. */
  completed: boolean;
  /** What went wrong. Everything seen up to then is still here. */
  problem?: string;
  /** Any key or pointer input was sent, by the script or by the player. */
  played: boolean;
  states: GameFastState[];
  snapshots: GameSnapshot[];
  /** The moments the player asked to film. */
  bursts: GamePlaytestBurst[];
  /** When one frame took so much real time that a player sees the game hang. */
  freezes: GamePlaytestFreeze[];
  /** Every time the script or the player closed the game and opened it again. */
  reloads?: GamePlaytestReload[];
  /** What `GAME_WALKER` wrote down, as the page gave it. */
  walk?: string;
  /** What the round looked like beside what counted in it. */
  watch?: GameWatchReport;
  /** Where the pictures could show a line that nobody means. */
  look?: GameLookNotes;
}

/** What a capture host has to do for a fast run. */
export interface GameFastHost extends GameReloadHost {
  key(name: string, down: boolean): Promise<void>;
  mouse(type: 'move' | 'down' | 'up', point: GamePlaytestPoint, button?: GamePlaytestButton): Promise<void>;
  frame(atMs: number, label?: string): Promise<void>;
  /** Game time moved on; the host stamps console messages with it. */
  at(ms: number): void;
}

/**
 * Installed before the game's own scripts. Until `start()` every function passes through to
 * the browser, so loading works as usual. Afterwards frames, timers and all clocks advance
 * only inside `run()`. Every timer and frame callback gets a message of its own, so what it
 * resolved continues before the next one, as in a browser.
 *
 * A three.js game renders only the frames a picture can show. Preparing a frame for the graphics
 * card costs far more than the game's own rules. Measured 2026-12-25 on three games: 3 to 7 times
 * faster with a player, 9 to 70 times on a title screen. A 25-minute voyage took 46 seconds.
 *
 * Files and decoding still take real time. While the game waits for one the clock keeps real
 * time too, so a scene that loads does not use up its round. Workers always keep their own
 * real-time clock. Sound follows this one (`game-heard-page.ts`).
 */
export const GAME_FAST_CLOCK = `${GAME_DRAWING_HOOK}
${GAME_HEARD_HOOK}
(() => {
  const w = window, P = performance, D = Date;
  const native = { now: P.now.bind(P), date: D.now.bind(D), raf: w.requestAnimationFrame.bind(w),
    set: w.setTimeout.bind(w), every: w.setInterval.bind(w), clear: w.clearTimeout.bind(w) };
  const STEP = 1000 / 60, frames = new Map(), timers = new Map(), born = native.now(), gap = native.date() - native.now();
  let fast = false, now = 0, zero = 0, ids = 1e9, quietSince = born, player = null, think = 0;
  // The clock stands still while a callback runs. One that waits for it to move, such as a search with
  // a time limit, would never end, so after a moment it moves on with the real clock.
  let busy = 0; const idle = new MessageChannel(); idle.port1.onmessage = () => { busy = 0; };
  const clock = () => {
    const real = native.now(); if (!fast) return real;
    if (!busy) { busy = real; idle.port2.postMessage(0); }
    else if (real - busy > ${CALLBACK_MS}) { now += real - busy - ${CALLBACK_MS}; busy = real - ${CALLBACK_MS}; }
    return now;
  };
  const loads = new Set();
  const begin = () => { const load = { at: native.now() }; loads.add(load); return () => { loads.delete(load); quietSince = native.now(); }; };
  const loading = () => { for (const { at } of loads) if (native.now() - at < ${LOAD_MS}) return true; return false; };
  const follow = (owner, ...names) => { for (const name of names) {
    const own = owner && owner[name]; if (typeof own !== 'function') continue;
    owner[name] = function (...args) {
      const end = begin(), result = own.apply(this, args);
      if (!result || typeof result.then !== 'function') { end(); return result; }
      return result.then(value => { end(); return value; }, error => { end(); throw error; });
    };
  } };
  const proto = name => w[name] && w[name].prototype, xhr = proto('XMLHttpRequest'), image = proto('HTMLImageElement');
  follow(w, 'fetch', 'createImageBitmap'); follow(proto('Response'), 'arrayBuffer', 'blob', 'json', 'text');
  follow(proto('BaseAudioContext'), 'decodeAudioData'); follow(image, 'decode'); follow(proto('FontFace'), 'load');
  follow(w.WebAssembly, 'compile', 'compileStreaming', 'instantiate', 'instantiateStreaming');
  if (xhr) { const send = xhr.send; xhr.send = function (...args) { this.addEventListener('loadend', begin(), { once: true }); return send.apply(this, args); }; }
  const src = image && Object.getOwnPropertyDescriptor(image, 'src');
  if (src && src.set) Object.defineProperty(image, 'src', { ...src, set(url) {
    src.set.call(this, url); if (this.complete) return;
    const end = begin(); for (const type of ['load', 'error']) this.addEventListener(type, end, { once: true });
  } });
  const call = (fn, value) => { try { fn(value); } catch (error) { if (w.reportError) w.reportError(error); else native.set(() => { throw error; }, 0); } };
  P.now = clock;
  // Days go on over a reload: a round of minutes takes seconds, and what the last page saved would lie in the future.
  const date = () => clock() + gap + (w.__pixoAhead || 0);
  D.now = () => Math.round(date());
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
  let nesting = 0;
  const timer = repeat => (callback, ms, ...args) => {
    if (typeof callback !== 'function') return repeat ? native.every(callback, ms) : native.set(callback, ms);
    // Browsers keep a chain of timers at least 4 ms apart.
    const id = ++ids, chain = nesting + 1, wait = Math.max(repeat || chain > 5 ? 4 : 0, Number(ms) || 0);
    const t = { run: () => callback.apply(w, args), due: clock() + wait, every: repeat ? wait : 0, handle: 0, chain };
    timers.set(id, t);
    if (!fast) t.handle = repeat ? native.every(() => { if (!fast) { t.due = clock() + wait; t.run(); } }, wait)
      : native.set(() => { if (!fast && timers.delete(id)) t.run(); }, wait);
    return id;
  };
  w.setTimeout = timer(false); w.setInterval = timer(true);
  w.clearTimeout = w.clearInterval = id => {
    const t = timers.get(id); native.clear(t ? t.handle : id); timers.delete(id);
  };
  // three.js announces every renderer here. Only what an animation frame draws on screen is left out: a picture
  // baked once into a texture stays, and places in the world are still worked out for aiming and collisions.
  let seen = 0, drawing = false, unseen = [], unseenAt = -1;
  const tools = w.__THREE_DEVTOOLS__ || (w.EventTarget ? w.__THREE_DEVTOOLS__ = new w.EventTarget() : null);
  if (tools) tools.addEventListener('observe', ({ detail: renderer }) => {
    if (!renderer || typeof renderer.render !== 'function' || typeof renderer.getRenderTarget !== 'function') return;
    const render = renderer.render;
    renderer.render = function (scene, camera, ...rest) {
      if (now - zero >= seen) unseen = [];
      else if (drawing && !renderer.getRenderTarget()) {
        if (unseenAt !== now) { unseen = []; unseenAt = now; }
        unseen.push(() => render.call(this, scene, camera, ...rest));
        if (scene && scene.matrixWorldAutoUpdate && scene.updateMatrixWorld) scene.updateMatrixWorld();
        if (camera && !camera.parent && camera.matrixWorldAutoUpdate && camera.updateMatrixWorld) camera.updateMatrixWorld();
        return undefined;
      }
      return render.call(this, scene, camera, ...rest);
    };
  });
  // One frame: its due timers, then its animation callbacks. Each call runs one of them; next is 0 between frames.
  let next = 0, turn = null, fired = 0;
  // Real time the current frame has taken, with everything that waited for its callbacks.
  let spent = 0; const stalls = [];
  const step = () => {
    if (!next) { next = now + STEP; fired = 0; }
    if (!turn) {
      let id = 0, first = null;
      for (const [key, t] of timers) if (t.due <= next && (!first || t.due < first.due)) { id = key; first = t; }
      if (first && ++fired < 5000) {
        now = Math.max(now, first.due); nesting = first.chain;
        if (first.every) first.due = now + first.every; else timers.delete(id);
        return call(first.run);
      }
      now = Math.max(now, next); turn = [...frames.keys()];
    }
    const id = turn.shift(), callback = frames.get(id);
    if (!turn.length) { turn = null; next = 0; }
    if (callback) { frames.delete(id); drawing = fast; call(callback, now); drawing = false; }
  };
  try { new PerformanceObserver(() => { quietSince = native.now(); }).observe({ type: 'resource', buffered: true }); } catch { /* Readiness then rests on the state hook. */ }
  const read = () => {
    if (typeof w.openpixoState !== 'function') return null;
    const state = w.openpixoState();
    if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.then === 'function') throw new Error('openpixoState() must return a synchronous JSON object');
    return state;
  };
  const say = error => String(error && error.message || error);
  // A state hook that breaks for a moment, or is gone while a scene changes, must not cost the round.
  const peek = () => { try { return read() || {}; } catch (error) { return { openpixoState: 'failed: ' + say(error) }; } };
  /** What the player wants changed, given the keys and the mouse point the host has. */
  const ask = (hands, base, state) => {
    const ms = now - zero + base, wish = player(state || peek(), ms, w.__pixoWatch ? w.__pixoWatch.seen(ms) : { things: [], find: () => [], spot: () => null }) || {};
    if (typeof wish !== 'object' || typeof wish.then === 'function') throw new Error('it must return a plain object at once, not a promise');
    const hold = Array.isArray(wish.hold) ? [...new Set(wish.hold)].sort() : [];
    const move = wish.move == null || String(wish.move) === String(hands.at) ? undefined : wish.move;
    const film = wish.burst == null || !hands.filmed || hands.filmed.includes(wish.burst) ? undefined : wish.burst;
    const reload = wish.reload === true && !hands.reloaded;
    if (String(hold) === String(hands.hold) && wish.press == null && wish.click == null && move === undefined && film === undefined && wish.view == null && wish.done !== true && !reload) return null;
    return { hold, ...(reload ? { reload } : {}), press: wish.press, click: wish.click, button: wish.button, move, done: wish.done === true, ...(wish.view == null ? {} : { view: wish.view }),
      ...(film === undefined ? {} : { burst: film, seconds: wish.seconds, around: wish.around, zoom: wish.zoom, moment: wish.moment }) };
  };
  const channel = new MessageChannel(); let job = null;
  channel.port1.onmessage = () => { if (job) job(); };
  Object.defineProperty(w, '__openpixoClock', { value: Object.freeze({
    /** The computer's own clock, for whoever measures what something costs. */
    real: native.now,
    /** How far the date of the round is ahead of the real one. */
    ahead: () => date() - native.date(),
    /** Nothing is on its way any more. */
    quiet: () => document.readyState === 'complete' && native.now() - quietSince > 600 && !loading(),
    ready() {
      const age = native.now() - born;
      return this.quiet()
        && (typeof w.openpixoState === 'function' || age > (document.querySelector('canvas') ? 6000 : 9000));
    },
    async load(path) {
      const file = await import(new URL(path, document.baseURI).href);
      if (typeof file.default !== 'function') throw new Error('it has no default export that is a function');
      this.play(w.__pixoWalk ? w.__pixoWalk.with(file.default) : file.default);
    },
    play(module) { player = module; },
    start() {
      now = zero = think = native.now(); fast = true;
      for (const t of timers.values()) native.clear(t.handle);
      if (w.__pixoHeard) w.__pixoHeard.start();
    },
    /** The whole state for a check, or its plain fields as a sample. */
    state(whole) {
      if (typeof w.openpixoState !== 'function') return null;
      return JSON.stringify(whole ? read() : Object.fromEntries(Object.entries(peek())
        .filter(([, value]) => value === null || ['string', 'number', 'boolean'].includes(typeof value)).slice(0, 500)
        .map(([name, value]) => [name, typeof value === 'string' ? value.slice(0, 80) : value])));
    },
    /** Settles once the window shows this moment: what a callback drew is on screen two native frames later. */
    async painted() {
      // The last frame was left out when the round ends without notice. A few more show it; a game that
      // renders only on a change draws none, so its last one is made up for.
      if (unseen.length) await this.run(now - zero + 50, ${SLICE_MS}, false, null, 0, 0);
      for (const render of unseen.splice(0)) call(render);
      return new Promise(resolve => { native.raf(() => native.raf(() => resolve(true))); native.set(() => resolve(false), 250); });
    },
    /** Frames before the game time \`from\` are not rendered. */
    run: (until, slice, playing, hands, base, from = 0, watched = false) => new Promise(resolve => {
      if (!fast) throw new Error('The page was loaded again');
      seen = from;
      const end = native.now() + slice; let since = 0;
      const finish = extra => { job = null; const notes = [...w.__pixoWatch ? w.__pixoWatch.notes() : [], ...w.__pixoHeard && hands ? w.__pixoHeard.notes(zero - base) : []]; resolve(JSON.stringify({ now: now - zero, ...extra, ...(stalls.length ? { stalls: stalls.splice(0) } : {}), ...(watched && notes.length ? { notes } : {}) })); };
      job = () => {
        busy = nesting = 0;
        if (since) spent += native.now() - since;
        since = 0;
        if (!next) {
          if (spent >= ${GAME_FREEZE_MS} && stalls.length < 200) stalls.push([now - zero, spent]);
          spent = 0;
          // It looks while the clock stands still, and what goes wrong in it is not the game's concern.
          let state = null; if (watched && w.__pixoWatch) try { state = w.__pixoWatch.look(now - zero + base, peek); if (w.__pixoHidden) w.__pixoHidden.follow(now - zero + base, hands.hold); } catch { /* This moment is not in the report. */ }
          // Frames add up to a hair more or less than a tenth of a second. Rounding must not decide whether it is asked now or a frame later.
          if (playing && player && now >= think - 0.5) {
            think = now + ${THINK_MS};
            let wish; try { wish = ask(hands, base, state); } catch (error) { return finish({ error: say(error) }); }
            if (wish) return finish({ wish });
          }
          if (now - zero >= until - 0.001 || native.now() >= end) return finish();
        }
        since = native.now();
        step();
        // Waiting for a file is not the game's own time.
        if (!next && loading()) { spent += native.now() - since; since = 0; native.set(() => channel.port2.postMessage(0), STEP); } else channel.port2.postMessage(0);
      };
      job();
    }),
  }) });
})();`;

/** A file inside the project folder: a module as the dev server of a web game names it, or a script of a Godot game. A name without an ending is one of the players that come with the playtest. */
export function parseGamePlayerPath(value: unknown): string {
  const path = typeof value === 'string' ? value.replaceAll('\\', '/').replace(/^\.\//, '') : '';
  if (isGameBlindPlayer(path)) return path;
  if (path.length > 200 || !/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:m?js|ts|gd)$/.test(path)) {
    throw new Error('--player names a .js or .ts file (.gd for a Godot game) inside the project folder, for example checks/player.js, or one of ' + Object.keys(GAME_BLIND_PLAYERS).join(', '));
  }
  return path;
}

interface Wish { hold: string[]; press?: string; click?: GamePlaytestPoint; button?: GamePlaytestButton; move?: GamePlaytestPoint; burst?: GamePlaytestBurst; view?: string; reload?: true; done: boolean }

/** The page answers for the project, so its wishes are checked like a script's steps. */
function checkedWish(value: unknown, viewport: GameViewport, keyName: (key: unknown) => string | null): Wish {
  const input = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const key = (name: unknown): string => {
    const known = keyName(name);
    if (known) return known;
    throw new Error(`it asked for the key ${JSON.stringify(name) ?? 'undefined'}. Use playtest key names such as D, ArrowUp, Space or Enter`);
  };
  const point = (at: unknown): GamePlaytestPoint => {
    if (Array.isArray(at) && at.length === 2 && at.every(v => typeof v === 'number' && Number.isFinite(v))
      && at[0] >= 0 && at[0] < viewport.width && at[1] >= 0 && at[1] < viewport.height) return [at[0], at[1]];
    throw new Error(`it pointed at ${JSON.stringify(at) ?? 'undefined'}, outside the ${viewport.width}x${viewport.height} window`);
  };
  const hold = Array.isArray(input.hold) ? input.hold.map(key) : [];
  if (hold.length > MAX_HELD_KEYS) throw new Error(`it holds more than ${MAX_HELD_KEYS} keys`);
  const wrong = (why: string): never => { throw new Error(why.replace(/\.$/, '')); };
  return { hold, done: input.done === true, ...(input.reload === true ? { reload: true } : {}), ...(typeof input.view === 'string' && isGameWalkPicture(input.view) ? { view: input.view } : {}), ...(input.burst != null ? { burst: parseGameBurst(input, point, wrong) } : {}), ...(input.button === 'right' ? { button: 'right' } : {}), ...(input.press != null ? { press: key(input.press) } : {}),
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
  viewport: GameViewport; keyName: (key: unknown) => string | null;
}): Promise<GameFastRun> {
  const states: GameFastState[] = [], snapshots: GameSnapshot[] = [], stalls: GamePlaytestFreeze[] = [], held = new Set<string>();
  const wantsSnapshots = Boolean(request.assertGenre || request.assertions), sampleMs = Math.max(1000, request.durationMs / 12);
  const seconds = (ms: number) => (ms / 1000).toFixed(1) + ' s';
  let now = 0, base = 0, reloads = 0, played = false, done = false, outOfTime = false, silent = false, problem: string | undefined;
  let pointer: GamePlaytestPoint | null = null, nextFrame = request.captureIntervalMs, nextState = sampleMs;
  /** What the player films: the pictures still to take, and every burst it asked for. */
  const film: { at: number; label: string }[] = [], bursts: GamePlaytestBurst[] = [];
  const filmed = request.script.flatMap(step => 'burst' in step ? [step.burst] : []);
  const reloader = new GameReloads({ ...host, evaluate: code => evaluate(code) });
  /** A player asks for it again and again while its reason lasts, and forgets that it did. A walk would lose its trace. */
  let reopened = Boolean(request.walk);
  let scripted = true; // A picture may follow each step of the script. The player's round has only the regular ones.
  /** A round nobody plays has nothing to compare, and a walk makes its own notes. */
  const watcher = !request.walk && (request.player || request.script.length) ? new GameWatcher(options.viewport) : null, listener = watcher && new GameListener(options.viewport);
  /** Without the watcher's list of what is drawn there is nothing to look for. */
  const looker = watcher && new GameLooker();
  let nextLook = 0;
  /** A player that sees nothing presses in vain by design. */
  const inputs = () => scripted || !isGameBlindPlayer(request.player) ? watcher : null;
  const playerError = (text: string) => new Error(`The player ${request.player} stopped at ${seconds(now)}: ${text}.`);
  /** A callback that never ends keeps the page silent. Waiting for it would lose everything seen before. */
  const evaluate = async (code: string): Promise<unknown> => {
    let open = true;
    const silence = (async () => {
      for (let waited = 0; open; waited += 500) {
        if (waited >= SILENT_MS || host.remainingMs() < RESERVE_MS / 2) {
          silent = true;
          throw new Error(`The game stopped answering at ${seconds(now)}. One of its callbacks does not end.`);
        }
        await host.delay(500);
      }
      return undefined;
    })();
    try { return await Promise.race([host.evaluate(code), silence]); } finally { open = false; }
  };
  const boot = async () => {
    const until = Math.min(READY_MS, host.remainingMs() - RESERVE_MS);
    // The page may still reload here: a dev server does that once its libraries are prepared.
    const ready = () => evaluate('window.__openpixoClock?.ready()').catch(error => { if (silent) throw error; return false; });
    for (let waited = 0; await ready() !== true; waited += 100) {
      if (waited >= until) throw new Error('The game did not finish loading in time for a fast playtest');
      await host.delay(100);
    }
    if (watcher || request.player || request.walk) await evaluate(GAME_WATCHER);
    if (watcher || request.walk) await evaluate(GAME_HIDER);
    if (looker) await evaluate(GAME_LOOKER);
    if (request.walk) await evaluate(`${GAME_WALKER}; window.__pixoWalk.health = ${JSON.stringify(request.health ?? '')}; window.__openpixoClock.play(window.__pixoWalk.play)`);
    if (isGameBlindPlayer(request.player)) {
      await evaluate(`window.__pixoBlind = ${gameBlindPlayer(request.player)}; window.__openpixoClock.play(window.__pixoWalk ? window.__pixoWalk.with(window.__pixoBlind) : window.__pixoBlind)`);
    } else if (request.player) {
      const refusal = await evaluate(`window.__openpixoClock.load(${JSON.stringify(request.player)}).then(() => '', error => String(error && error.message || error))`);
      if (refusal !== '') throw new Error(`The player ${request.player} could not be loaded from the game's dev server: ${String(refusal).slice(0, 300)}`);
    }
    await evaluate('window.__openpixoClock.start()');
  };
  /** The page is a new one, and its clock begins anew. */
  const reboot = async () => { await boot(); base = now; pointer = null; watcher?.again(); listener?.again(now); looker?.again(); };
  /** How loud the files of this page are, and whether they were too much at once. Without it the rest is still told. */
  const listen = async () => {
    if (listener?.listening && !silent && host.remainingMs() > RESERVE_MS + GAME_HEARD_NOTES.measureMs) try {
      listener.files(JSON.parse(String(await evaluate('window.__pixoHeard.files()'))));
      listener.mixed(JSON.parse(String(await evaluate(`window.__pixoHeard.mix(${JSON.stringify(listener.crowded(now))})`))));
    } catch { /* The page closed. */ }
  };
  const reload = async () => {
    for (const name of [...held]) await key(name, false);
    await listen();
    await reloader.again(now, { open: reboot, ready: () => evaluate('window.__pixoLeft ? false : window.__openpixoClock?.ready()').catch(error => { if (silent) throw error; return false; }) });
  };
  const readState = async (label?: string) => {
    // Only a labelled check needs the whole state; a sample takes its plain fields.
    const whole = Boolean(label && wantsSnapshots);
    const json = await evaluate(`window.__openpixoClock.state(${whole})`).catch(error => {
      if (silent) throw error;
      if (whole) throw new Error(`The state at ${label} could not be read: ${(error as Error).message}`);
      return null; // The page is just being loaded again.
    });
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
  const picture = async (label?: string) => {
    await evaluate('window.__openpixoClock?.painted()').catch(error => { if (silent) throw error; });
    looker?.add(await lines(true), Math.round(now), true);
    await host.frame(Math.round(now), label);
  };
  /** Where a line could stand in the window now. A page that cannot say it costs the round nothing. */
  const lines = async (pictured = false): Promise<unknown> => {
    try { return JSON.parse(String(await evaluate(`window.__pixoLook ? window.__pixoLook.see(${now}, ${pictured}) : null`))); } catch (error) { if (silent) throw error; return null; }
  };
  const glance = async () => {
    if (!looker || now < nextLook) return;
    nextLook = now + GAME_LOOK_LIMITS.everyMs;
    const wanted = looker.wants(looker.add(await lines(), Math.round(now), false)); if (wanted) await picture(wanted);
  };
  const takeFilm = async () => { while (film.length && now >= film[0]!.at - 0.5) await picture(film.shift()!.label); };
  const press = async (name: string, ms: number) => {
    inputs()?.input(now, 'press', name);
    await key(name, true); await advance(now + ms); await key(name, false);
  };
  const key = async (name: string, down: boolean) => {
    played = true;
    if (down) held.add(name); else held.delete(name);
    await host.key(name, down);
  };
  const mouse = async (type: 'move' | 'down' | 'up', point: GamePlaytestPoint, button?: GamePlaytestButton) => {
    played = true; pointer = point;
    await host.mouse(type, point, button);
  };
  const click = async (point: GamePlaytestPoint, button?: GamePlaytestButton) => {
    if (inputs()) watcher!.input(now, 'click', point, await evaluate(`window.__pixoWatch?.under(${point[0]}, ${point[1]})`).catch(() => null));
    await mouse('move', point); await mouse('down', point, button); await advance(now + 50); await mouse('up', point, button);
  };
  const act = async (wish: Wish) => {
    // Asked again and again while the moment lasts, so a name counts once.
    if (wish.burst) {
      const { burst } = wish.burst, began = now;
      bursts.push(wish.burst); filmed.push(burst); listener?.film(wish.burst.moment, began, wish.burst.seconds ?? GAME_BURST.seconds);
      await readState();
      film.push(...gameBurstTimes(wish.burst).map((ms, index) => ({ at: began + ms, label: gameBurstLabel(burst, index) })));
      film.sort((a, b) => a.at - b.at);
      await takeFilm();
    }
    if (wish.view && request.walk) await picture(wish.view);
    for (const name of [...held]) if (!wish.hold.includes(name)) await key(name, false);
    for (const name of wish.hold) if (!held.has(name)) await key(name, true);
    if (wish.move) await mouse('move', wish.move);
    if (wish.press) await press(wish.press, 80);
    if (wish.click) await click(wish.click, wish.button);
    if (wish.reload) { reopened = true; await reload(); }
    if (wish.done) done = true;
  };
  /** Advance game time; sample states and pictures on the way. Stops early when the real time is up. */
  const advance = async (target: number, playing = false): Promise<void> => {
    const until = Math.min(target, request.durationMs);
    while (now < until - 0.5 && !done && !outOfTime) {
      if (host.remainingMs() < RESERVE_MS) { outOfTime = true; return; }
      let reply: { now: number; wish?: unknown; error?: string; stalls?: [number, number][]; notes?: unknown };
      try {
        // At most a second at once: console messages get the time of the slice they arrive in.
        const shot = Math.min(nextFrame, film[0]?.at ?? Infinity), goal = Math.min(until, shot, nextState, now + 1000) - base;
        // Null once it filmed all it may: a wish for another is no news then.
        const hands = JSON.stringify({ hold: [...held].sort(), at: pointer, filmed: filmed.length < GAME_BURST.perPlaytest ? filmed : null, reloaded: reopened });
        reply = JSON.parse(String(await evaluate(`window.__openpixoClock.run(${goal}, ${SLICE_MS}, ${playing}, ${hands}, ${base}, ${(scripted ? Math.min(until, shot) : shot) - SEEN_MS - base}, ${watcher !== null})`)));
      } catch (error) {
        // A game may load its page again, for example to start over. Its clock starts over with it.
        if (silent || host.remainingMs() < RESERVE_MS) throw error;
        if (++reloads > RELOADS) throw new Error(`The page was loaded again more than ${RELOADS} times by ${seconds(now)}.`);
        for (const name of [...held]) await key(name, false);
        await reboot();
        continue;
      }
      now = base + reply.now;
      // The answer comes from the game's own page. What a page does while it opens is not the round.
      for (const [at, ms] of Array.isArray(reply.stalls) ? reply.stalls : []) if (at >= GAME_FREEZE_START_MS.fast && Number.isFinite(at) && Number.isFinite(ms)) stalls.push({ atMs: base + at, ms });
      host.at(Math.round(now));
      watcher?.add(reply.notes); listener?.add(reply.notes);
      if (reply.error) throw playerError(reply.error);
      const ending = now >= request.durationMs - 1;
      if (!ending && now >= nextState - 0.5) { nextState += sampleMs; await readState(); }
      if (!ending && now >= nextFrame - 0.5) { nextFrame += request.captureIntervalMs; await picture(); }
      await takeFilm();
      if (!ending) await glance();
      if (reply.wish) {
        let wish: Wish;
        try { wish = checkedWish(reply.wish, options.viewport, options.keyName); } catch (error) { throw playerError((error as Error).message); }
        await act(wish);
      }
    }
  };

  const playScript = async () => {
    for (const step of gamePlaytestHostSteps(request.script)) {
      if ('wait' in step) await advance(now + step.wait);
      else if ('picture' in step) await picture(step.picture);
      else if ('key' in step) {
        if ('down' in step) await key(step.key, step.down);
        else await press(step.key, step.holdMs ?? 80);
      } else if ('capture' in step) { await readState(step.capture); await picture(step.capture); }
      else if ('click' in step) await click(step.click, step.button);
      else if ('move' in step) await mouse('move', step.move);
      else if ('reload' in step) await reload();
      else if ('mouseDown' in step) { await mouse('move', step.mouseDown); await mouse('down', step.mouseDown, step.button); }
      else if ('mouseUp' in step) { await mouse('move', step.mouseUp); await mouse('up', step.mouseUp, step.button); }
      else {
        const { from, to, durationMs = 300 } = step.drag, count = Math.max(1, Math.min(30, Math.round(durationMs / 33)));
        await mouse('move', from); await mouse('down', from);
        for (let i = 1; i <= count; i++) {
          await advance(now + durationMs / count);
          await mouse('move', [from[0] + (to[0] - from[0]) * i / count, from[1] + (to[1] - from[1]) * i / count]);
        }
        await mouse('up', to);
      }
    }
  };

  await boot();
  await reloader.begin();
  await picture();
  // From here on an error ends the round, and what was seen of it is still handed back.
  const until = async (work: () => Promise<void>) => {
    try { await work(); } catch (error) { if (!outOfTime) problem ??= (error as Error).message; }
  };
  await until(async () => { await playScript(); scripted = false; await advance(request.durationMs, Boolean(request.player || request.walk)); });
  // A page that did not come back may never answer. Its picture is worth a moment and no more.
  if (reloader.lost) await Promise.race([host.frame(Math.round(now), 'final').catch(() => {}), host.delay(RESERVE_MS / 2)]);
  else if (!silent) await until(async () => {
    for (const name of [...held]) await key(name, false);
    await readState(); await picture('final');
  });
  silent ||= reloader.lost;
  if (!silent) await reloader.end();
  const walk = request.walk && !silent ? await evaluate('window.__pixoWalk ? window.__pixoWalk.trace() : null').catch(() => null) : null;
  if (watcher && isGameBlindPlayer(request.player) && !silent) {
    const told = await evaluate('JSON.stringify(window.__pixoBlind ? window.__pixoBlind.report() : null)').catch(() => null);
    try { watcher.round = checkedGameBlindRound(JSON.parse(String(told))) ?? undefined; } catch { /* The page closed. The states still say how far it got. */ }
  }
  // How loud the files are is measured when the round is over.
  await listen();
  return { durationMs: Math.round(now), completed: problem === undefined && (done || now >= request.durationMs - 1),
    ...(problem === undefined ? {} : { problem }), played, states, snapshots, bursts, ...(reloader.all.length ? { reloads: reloader.all } : {}), ...(typeof walk === 'string' && walk.length <= GAME_WALK_LIMITS.chars ? { walk } : {}), ...(watcher ? { watch: { ...watcher.report(), ...(listener?.listening ? { heard: listener.report(now) } : {}) } } : {}), ...(looker?.seen() ? { look: looker.seen()! } : {}), freezes: gamePlaytestFreezes(stalls, GAME_FREEZE_START_MS.fast) };
}
