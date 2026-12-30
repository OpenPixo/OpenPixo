import type { WebContents } from 'electron';
import { GAME_ASSERTION_LIMITS, GAME_POINTER_LOCK, gameLoadFailure, isGameSnapshot, type GameSnapshot } from '@openpixo/contracts';
import { GAME_DRAWING_HOOK, GAME_FAST_CLOCK, GAME_FREEZE_PROBE, GAME_FREEZE_READ, gameFreezesSince, GAME_PLAYTEST_FRAME_QUALITY, GAME_PLAYTEST_LIMITS, gameBurstOf, gamePlaytestFps, gamePlaytestHostSteps, gamePlaytestKey, parseGameViewport, runGameFastPlaytest, type GamePlaytestConsole, type GamePlaytestPoint, type ParsedGamePlaytestRequest,
  type GameWebCaptureResult, type GameWebPlaytestFrame } from '@openpixo/contracts';

export const PLAYTEST_FRAME_PROBE = 'window.__openpixoPlaytest = {active:false,times:[]}; requestAnimationFrame(function tick(t) { const s=window.__openpixoPlaytest; if(s.active && s.times.length<10000)s.times.push(t); requestAnimationFrame(tick); });';
/**
 * Installed for new documents once the playtest has started. A game that reloads
 * itself mid-playtest (to prove a save survives) gets a fresh document whose probe
 * starts inactive, so it measured no frames and the daemon failed the whole
 * playtest for missing animation timing. Frames after the reload count instead.
 */
export const PLAYTEST_FRAME_PROBE_RESUME = 'if (window.__openpixoPlaytest) window.__openpixoPlaytest.active = true;';
const PROBE = PLAYTEST_FRAME_PROBE;
// This runs in the game's own isolated renderer. No step label, path or user
// expression ever becomes JavaScript. Return data by value before the next input.
const STATE_PROBE = `(() => {
  if (typeof window.openpixoState !== 'function') return null;
  const state = window.openpixoState();
  if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.then === 'function')
    throw new Error('openpixoState() must return a synchronous JSON object');
  const json = JSON.stringify(state);
  if (typeof json !== 'string' || new TextEncoder().encode(json).byteLength > ${GAME_ASSERTION_LIMITS.snapshotBytes})
    throw new Error('Invalid or oversized playtest snapshot');
  return json;
})()`;
const KEY_CODES: Record<string, number> = { ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Space: 32,
  Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Shift: 16, Control: 17, Alt: 18 };

/** Keep errors visible even if earlier warnings used the entire message budget. */
export function appendGameConsoleMessage(messages: GamePlaytestConsole[], message: GamePlaytestConsole): void {
  const bounded = { ...message, text: message.text.slice(0, GAME_PLAYTEST_LIMITS.messageLength) };
  if (messages.length < GAME_PLAYTEST_LIMITS.consoleMessages) messages.push(bounded);
  else if (message.level === 'error') messages[messages.length - 1] = bounded;
}

/** Encoded frame data one playtest reply may carry back to the daemon. */
export const PLAYTEST_FRAME_BYTES = 16 * 1024 * 1024;

/**
 * Whether one more encoded frame fits the reply. A painted 1280x720 frame is
 * about 0.4 MB of base64 JPEG, so all 24 fit; at a larger viewport they may not.
 * That used to throw away the whole playtest. Now a frame that does not fit is
 * dropped instead, periodic frames stop early enough to leave room (at this
 * frame's size) for the labelled frames the script asked for, and the daemon
 * names a labelled frame that is missing.
 */
export function playtestFrameFits(usedBytes: number, frameBytes: number, explicit: boolean,
  explicitStillToCome: number, limit = PLAYTEST_FRAME_BYTES): boolean {
  const reserve = explicit ? 0 : frameBytes * explicitStillToCome;
  return usedBytes + frameBytes + reserve <= limit;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, Math.max(0, ms));
    signal?.addEventListener('abort', done, { once: true });
    if (signal?.aborted) done();
  });
}

/** What a capture page logs and throws; `stop` detaches from it. */
export interface GamePageWatch { console: GamePlaytestConsole[]; pageErrors: string[]; stop: () => void }

/**
 * Listens to the page through CDP from before the game's first script, so an error while it loads
 * counts too. The window needs a renderer first: load `about:blank` before this and the game after.
 * The session is private to this capture window; no debugger/preload surface is exposed to the page.
 * `scripts`: fixed expressions of the host's own that run before the game's.
 */
export async function watchGamePage(contents: WebContents, atMs: () => number = () => 0, scripts: readonly string[] = []): Promise<GamePageWatch> {
  const consoleMessages: GamePlaytestConsole[] = [], pageErrors: string[] = [];
  const debuggerApi = contents.debugger;
  const message = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
    if (method === 'Runtime.consoleAPICalled') {
      const kind = String(params.type);
      const level: GamePlaytestConsole['level'] = kind === 'error' || kind === 'assert' ? 'error'
        : kind === 'warning' || kind === 'warn' ? 'warning' : kind === 'debug' || kind === 'info' ? kind : 'log';
      const args = Array.isArray(params.args) ? params.args as Array<{ value?: unknown; description?: string }> : [];
      const text = args.map(arg => String(arg.value ?? arg.description ?? '')).join(' ').slice(0, GAME_PLAYTEST_LIMITS.messageLength);
      appendGameConsoleMessage(consoleMessages, { level, text, atMs: atMs() });
    }
    if (method === 'Log.entryAdded') {
      const entry = params.entry as { level?: string; text?: string; url?: string } | undefined;
      const level = entry?.level === 'error' ? 'error' : entry?.level === 'warning' ? 'warning' : 'info';
      const text = String(entry?.text ?? '');
      appendGameConsoleMessage(consoleMessages, { level, text, ...gameLoadFailure(text, entry?.url ?? ''), atMs: atMs() });
    }
    if (method === 'Runtime.exceptionThrown' && pageErrors.length < GAME_PLAYTEST_LIMITS.pageErrors) {
      const detail = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
      pageErrors.push(String(detail?.exception?.description ?? detail?.text ?? 'Page exception').slice(0, GAME_PLAYTEST_LIMITS.messageLength));
    }
    if (method === 'Page.javascriptDialogOpening') void debuggerApi.sendCommand('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
  };
  const stop = () => {
    debuggerApi.removeListener('message', message);
    if (debuggerApi.isAttached()) debuggerApi.detach();
  };
  debuggerApi.attach('1.3');
  debuggerApi.on('message', message);
  try {
    await debuggerApi.sendCommand('Runtime.enable');
    await debuggerApi.sendCommand('Log.enable');
    await debuggerApi.sendCommand('Page.enable');
    for (const source of [GAME_POINTER_LOCK, ...scripts]) await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source });
  } catch (error) { stop(); throw error; }
  return { console: consoleMessages, pageErrors, stop };
}

/** Delivers trusted input to the hidden renderer through CDP and samples frames, state and frame timing. */
export async function captureGamePlaytest(contents: WebContents, request: ParsedGamePlaytestRequest,
  load: () => Promise<void>, remainingMs: () => number = () => request.durationMs): Promise<GameWebCaptureResult> {
  const frames: GameWebPlaytestFrame[] = [];
  const snapshots: GameSnapshot[] | undefined = request.assertGenre || request.assertions ? [] : undefined;
  let started = Date.now(), encodedBytes = 0, gameTime = 0;
  const atMs = () => request.fast ? gameTime : Math.min(request.durationMs, Math.max(0, Date.now() - started));
  const debuggerApi = contents.debugger;
  const held = new Set<string>();
  const key = async (name: string, down: boolean) => {
    if (down) held.add(name); else held.delete(name);
    const modifiers = (held.has('Alt') ? 1 : 0) | (held.has('Control') ? 2 : 0) | (held.has('Shift') ? 8 : 0);
    const value = name === 'Space' ? ' ' : name;
    // CDP needs a physical code for modifier keys. A bare "Control" yields an empty event.code.
    const code = name.length === 1 ? (/\d/.test(name) ? 'Digit' : 'Key') + name.toUpperCase()
      : name === 'Shift' || name === 'Control' || name === 'Alt' ? name + 'Left' : name;
    await debuggerApi.sendCommand('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', key: value, code, modifiers,
      windowsVirtualKeyCode: KEY_CODES[name] ?? name.toUpperCase().charCodeAt(0),
      ...(down && value.length === 1 && !held.has('Control') && !held.has('Alt') ? { text: value } : {}) });
  };
  // Tracked so moves during a press report the button held and a held button is always released.
  let pointer: GamePlaytestPoint = [0, 0];
  const pressed = new Set<'left' | 'right'>();
  const mouse = async (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', [x, y]: GamePlaytestPoint, button: 'left' | 'right' = 'left') => {
    pointer = [x, y];
    if (type === 'mousePressed') pressed.add(button); else if (type === 'mouseReleased') pressed.delete(button);
    const buttons = (pressed.has('left') ? 1 : 0) | (pressed.has('right') ? 2 : 0);
    await debuggerApi.sendCommand('Input.dispatchMouseEvent', type === 'mouseMoved'
      ? { type, x, y, button: pressed.has('left') ? 'left' : pressed.has('right') ? 'right' : 'none', buttons }
      : { type, x, y, button, buttons, clickCount: 1 });
  };
  /** Press, move in ~16 ms segments (at most 60) across the gesture duration, release at the target. */
  const drag = async ({ from, to, durationMs = 300 }: { from: GamePlaytestPoint; to: GamePlaytestPoint; durationMs?: number }) => {
    await mouse('mouseMoved', from); await mouse('mousePressed', from);
    const segments = Math.max(1, Math.min(60, Math.round(durationMs / 16)));
    for (let i = 1; i <= segments; i++) {
      await delay(durationMs / segments);
      await mouse('mouseMoved', [from[0] + (to[0] - from[0]) * i / segments, from[1] + (to[1] - from[1]) * i / segments]);
    }
    await mouse('mouseReleased', to);
  };
  let remainingExplicit = request.script.filter(step => 'capture' in step).length + 1;
  let shown = 0, filming = 0;
  let queue: Promise<void> = Promise.resolve();
  const capture = (label?: string, explicit = false) => {
    queue = queue.then(async () => {
      // The pictures of a burst become one image, so they take no room from the frames of the report.
      const film = gameBurstOf(label) !== null;
      if (explicit && !film) remainingExplicit--;
      if (!film && shown >= GAME_PLAYTEST_LIMITS.frames - (explicit ? 0 : remainingExplicit)) return;
      const image = await contents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      const imageBase64 = image.toJPEG(GAME_PLAYTEST_FRAME_QUALITY).toString('base64');
      if (!playtestFrameFits(encodedBytes, imageBase64.length, explicit && !film, remainingExplicit)) return;
      encodedBytes += imageBase64.length;
      if (!film) shown++;
      frames.push({ ...image.getSize(), imageBase64, atMs: atMs(), ...(label ? { label } : {}) });
    });
    return queue;
  };
  const periodicAbort = new AbortController();
  let periodic: Promise<void> | undefined;
  const page = await watchGamePage(contents, atMs, request.walk ? [GAME_DRAWING_HOOK] : []);
  try {
    await debuggerApi.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: request.fast ? GAME_FAST_CLOCK : PROBE + ';' + GAME_FREEZE_PROBE });
    if (request.fast) {
      // A round of sound effects would otherwise play from a hidden window in a few seconds.
      contents.setAudioMuted(true);
      await load();
      // After each key and click Chromium holds the page back until the next native frame. At 60 a
      // second that wait was a third of a whole round; the highest rate Electron allows ends it.
      contents.setFrameRate(240);
      const run = await runGameFastPlaytest(request, {
        // Through the debugger, so a page that reloads itself answers with an error instead of never.
        evaluate: async expression => {
          const reply = await debuggerApi.sendCommand('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }) as {
            result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } };
          if (reply.exceptionDetails) throw new Error(String(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text).slice(0, GAME_PLAYTEST_LIMITS.messageLength));
          return reply.result?.value;
        },
        key, delay, remainingMs, at: ms => { gameTime = ms; },
        mouse: (type, point, button) => mouse(type === 'move' ? 'mouseMoved' : type === 'down' ? 'mousePressed' : 'mouseReleased', point, button),
        frame: (at, label) => { gameTime = at; return capture(label, label !== undefined); },
      }, { viewport: parseGameViewport(request.viewport), keyName: gamePlaytestKey });
      if (!frames.length) throw new Error('No playtest frames captured');
      return { status: 'passed',
        playtest: { completed: run.completed, durationMs: run.durationMs, frames, console: page.console, pageErrors: page.pageErrors, fps: null, states: run.states, freezes: run.freezes,
          ...(run.bursts.length ? { bursts: run.bursts } : {}), ...(run.walk ? { walk: run.walk } : {}), ...(run.watch ? { watch: run.watch } : {}), ...(run.look ? { look: run.look } : {}), ...(run.played ? { played: true } : {}), ...(run.problem === undefined ? {} : { problem: run.problem }), ...(snapshots ? { snapshots: run.snapshots } : {}) } };
    }
    await load();
    await contents.executeJavaScript('window.__openpixoPlaytest.times = []; window.__openpixoPlaytest.active = true;');
    await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: PLAYTEST_FRAME_PROBE_RESUME });
    started = Date.now();
    await capture();
    periodic = (async () => {
      while (!periodicAbort.signal.aborted) {
        await delay(request.captureIntervalMs, periodicAbort.signal);
        if (!periodicAbort.signal.aborted) await capture();
      }
    })();
    // Attach a handler immediately so an asynchronous screenshot failure is never an unhandled rejection.
    const periodicFailure = periodic.then(() => new Promise<never>(() => {}));
    // A parsed script fits its duration: its waits, holds and drags add up to no more. Taking frames
    // and sending input take host time on top, so a script can reach its end a moment late. Waits are
    // cut to the time left and every step still runs; the outer capture timeout bounds the whole run.
    // Throwing here once discarded a whole 50-second playtest that overran by under a second.
    const replay = async () => {
      for (const step of gamePlaytestHostSteps(request.script)) {
        if ('wait' in step) {
          // Taking the pictures of a burst uses up the wait between them, or they would lie further apart than asked.
          const rest = Math.max(0, step.wait - filming);
          filming = Math.max(0, filming - step.wait);
          await delay(Math.min(rest, Math.max(0, request.durationMs - (Date.now() - started))));
        } else if ('picture' in step) {
          const began = Date.now();
          await capture(step.picture, true);
          filming += Date.now() - began;
        }
        else if ('key' in step) {
          if ('down' in step) await key(step.key, step.down);
          else { await key(step.key, true); await delay(step.holdMs ?? 80); await key(step.key, false); }
        } else if ('click' in step) {
          await mouse('mouseMoved', step.click); await mouse('mousePressed', step.click, step.button); await mouse('mouseReleased', step.click, step.button);
        } else if ('move' in step) await mouse('mouseMoved', step.move);
        else if ('mouseDown' in step) { await mouse('mouseMoved', step.mouseDown); await mouse('mousePressed', step.mouseDown, step.button); }
        else if ('mouseUp' in step) { await mouse('mouseMoved', step.mouseUp); await mouse('mouseReleased', step.mouseUp, step.button); }
        else if ('drag' in step) await drag(step.drag);
        else {
          if (snapshots) {
            const json: unknown = await contents.executeJavaScript(STATE_PROBE);
            if (json !== null) {
              if (typeof json !== 'string' || Buffer.byteLength(json) > GAME_ASSERTION_LIMITS.snapshotBytes) throw new Error('Invalid playtest snapshot');
              const snapshot: unknown = { step: step.capture, state: JSON.parse(json) };
              if (!isGameSnapshot(snapshot)) throw new Error('Invalid playtest snapshot');
              snapshots.push(snapshot);
            }
          }
          await capture(step.capture, true);
        }
      }
      await delay(Math.max(0, request.durationMs - (Date.now() - started)));
    };
    await Promise.race([replay(), periodicFailure]);
    periodicAbort.abort(); await periodic; await capture('final', true);
    const timestamps: unknown = await contents.executeJavaScript('window.__openpixoPlaytest.active = false; window.__openpixoPlaytest.times;');
    const fps = gamePlaytestFps(Array.isArray(timestamps) ? timestamps.slice(0, 10_000) : []);
    const freezes = gameFreezesSince(await contents.executeJavaScript(GAME_FREEZE_READ), started);
    if (!frames.length) throw new Error('No playtest frames captured');
    return { status: 'passed',
      playtest: { completed: true, durationMs: Math.max(0, Date.now() - started), frames, console: page.console, pageErrors: page.pageErrors, fps, ...(freezes ? { freezes } : {}),
        ...(snapshots ? { snapshots } : {}) } };
  } finally {
    periodicAbort.abort(); await periodic?.catch(() => {});
    // The fast run lets go of its keys itself. Asked again here, a page that hangs would never answer.
    if (!request.fast) {
      for (const name of [...held]) await key(name, false).catch(() => {});
      for (const button of [...pressed]) await mouse('mouseReleased', pointer, button).catch(() => {});
    }
    page.stop();
  }
}
