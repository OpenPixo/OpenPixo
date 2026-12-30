import { setTimeout as delay } from 'node:timers/promises';
import type { Browser, BrowserContext, Page } from 'playwright-core';
import { GAME_ASSERTION_LIMITS, GAME_DRAWING_HOOK, GAME_DRAWING_PROBE, GAME_ENLARGED, GAME_FAST_CLOCK, GAME_FREEZE_PROBE, GAME_FREEZE_READ, GAME_PLAYTEST_LIMITS as limits, GAME_POINTER_LOCK, GAME_SCREENSHOT_HOST_UNAVAILABLE, GAME_STATE_PROBE,
  GAME_PLAYTEST_FRAME_QUALITY, GAME_VISUAL_INPUT_PROBE, GAME_VISUAL_PROBE, GAME_VISUAL_TIMEOUT_MS, GameReloads, gameBurstOf, gameCaptureConditionDeadline, gameFollowsWindow, gameFreezesSince, gameLoadFailure, gamePageErrorText, gamePlaytestFps, gamePlaytestFreezes, gamePlaytestHostSteps, gamePlaytestKey, isGameSnapshot,
  parseGameCaptureCondition, parseGameCaptureWait, parseGamePlaytestRequest, waitForGameCaptureCondition,
  parseGameViewport, runGameEnlarged, runGameFastPlaytest, sameGameViewport, type GamePlaytestConsole, type GamePlaytestFreeze, type GameSnapshot, type GameWebPlaytestCapture,
  type GameViewport, type GameWindowPage, type ParsedGamePlaytestRequest, type GameWebCaptureResult } from '@openpixo/contracts';
import type { GameWebCapture } from './verify.js';
import { gameLocalUrl } from './verify-process.js';

export function captureWithBrowserFallback(desktop?: GameWebCapture | null, fallback: GameWebCapture = browserCapture): GameWebCapture {
  return async input => {
    if (!gameLocalUrl(input.url) || !Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 120_000) {
      return { status: 'failed', message: 'Invalid local capture request' };
    }
    try {
      parseGameCaptureWait(input.waitMs);
      if (input.waitFor !== undefined) {
        if (input.playtest !== undefined) throw new Error('A playtest capture cannot also wait for a condition');
        parseGameCaptureCondition(input.waitFor);
      }
    } catch (error) { return { status: 'failed', message: error instanceof Error ? error.message : String(error) }; }
    const timeoutMs = Math.min(GAME_VISUAL_TIMEOUT_MS, input.timeoutMs);
    const end = Date.now() + timeoutMs;
    if (desktop) {
      const result = await desktop({ ...input, timeoutMs });
      if (result.status !== 'unavailable' || result.reasonCode !== 'SCREENSHOT_HOST_UNAVAILABLE') return result;
    }
    const left = end - Date.now();
    if (left < 1) return { status: 'failed', message: 'Game capture timed out' };
    return fallback({ ...input, timeoutMs: left });
  };
}

// Use an installed browser only. No downloads, project-supplied executables, shared user profiles or extensions.
async function launch(end: number): Promise<Browser | undefined> {
  const { chromium } = await import('playwright-core');
  const channels = process.platform === 'win32' ? ['msedge', 'chrome', undefined] : ['chrome', 'msedge', undefined];
  for (const channel of channels) {
    if (Date.now() >= end) break;
    try {
      return await chromium.launch({ ...(channel ? { channel } : {}), headless: true, chromiumSandbox: true,
        timeout: Math.max(1, Math.min(6000, end - Date.now())), args: ['--disable-extensions'] });
    } catch { /* The channel may not be installed. */ }
  }
}

/** Kept free of the last check, so that it never costs the picture. */
const ENLARGE_REPLY_MS = 2000;

type PageWatch = Pick<GameWebPlaytestCapture, 'console' | 'pageErrors'>;

/** Listens from before the game's first script, so an error while it loads counts too. */
async function watchPage(page: Page, elapsed: () => number = () => 0): Promise<PageWatch> {
  const messages: GamePlaytestConsole[] = [], pageErrors: string[] = [];
  page.on('console', message => {
    const kind = message.type();
    const { level, text } = gameLoadFailure(message.text(), message.location().url)
      ?? { level: kind === 'error' || kind === 'assert' ? 'error' as const : kind === 'warning' ? 'warning' as const : 'log' as const, text: message.text() };
    if (messages.length < limits.consoleMessages || level === 'error') {
      messages[Math.min(messages.length, limits.consoleMessages - 1)] = { level, text: text.slice(0, limits.messageLength), atMs: elapsed() };
    }
  });
  page.on('pageerror', error => { if (pageErrors.length < limits.pageErrors) pageErrors.push(error.message.slice(0, limits.messageLength)); });
  await page.addInitScript(GAME_POINTER_LOCK);
  return { console: messages, pageErrors };
}

/** A new player's own storage, and requests only to the game's dev server. */
async function openContext(browser: Browser, origin: string, viewport: GameViewport): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', acceptDownloads: false, permissions: [] });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin && !url.username && !url.password ? route.continue() : route.abort();
  });
  await context.routeWebSocket('**/*', socket => {
    const url = new URL(socket.url());
    if (url.protocol === 'ws:' && url.host === new URL(origin).host) socket.connectToServer();
    else void socket.close();
  });
  return context;
}

const windowPage = (page: Page): GameWindowPage => ({
  evaluate: code => page.evaluate(code),
  resize: viewport => page.setViewportSize(viewport),
  picture: async () => (await page.screenshot({ type: 'jpeg', quality: GAME_PLAYTEST_FRAME_QUALITY })).toString('base64'),
  close: () => page.context().close(),
});

/** Whether the game loses something when its window grows. The picture is taken by now, so whatever goes wrong here costs nothing else. */
async function enlarge(browser: Browser, page: Page, url: string, remainingMs: () => number) {
  try {
    if (remainingMs() < GAME_ENLARGED.leastMs || !await gameFollowsWindow(windowPage(page))) return null;
    await page.close();
    return await runGameEnlarged({ delay, remainingMs, open: async (viewport, scripts) => {
      const opened = await (await openContext(browser, new URL(url).origin, viewport)).newPage();
      for (const script of scripts) await opened.addInitScript(script);
      await opened.goto(url, { waitUntil: 'commit' });
      return windowPage(opened);
    } });
  } catch { return null; }
}

const browserCapture: GameWebCapture = async input => {
  const end = Date.now() + input.timeoutMs;
  let browser: Browser | undefined, timer: ReturnType<typeof setTimeout> | undefined, watch: PageWatch | undefined;
  try {
    const script = input.playtest && parseGamePlaytestRequest(input.playtest);
    const viewport = parseGameViewport(input.viewport ?? script?.viewport);
    // On the fast clock the duration is game time; the replay watches the real deadline itself.
    if (script && ((!script.fast && script.durationMs >= input.timeoutMs) || (script.viewport && !sameGameViewport(viewport, script.viewport)))) {
      throw new Error('Playtest exceeds capture time or has a different viewport');
    }
    browser = await launch(end);
    if (!browser) return GAME_SCREENSHOT_HOST_UNAVAILABLE;
    const opened = browser, context = await openContext(browser, new URL(input.url).origin, viewport);
    const page = await context.newPage();
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}); });
    page.setDefaultTimeout(Math.max(1, end - Date.now()));
    const capture = async (): Promise<GameWebCaptureResult> => {
      if (script) {
        const playtest = await replay(page, input.url, script, () => end - Date.now());
        // No layout is checked on the fast clock, and a page that stopped answering would hold the reply.
        const visualProbe: unknown = script.fast || playtest.problem !== undefined ? null : await page.evaluate(GAME_VISUAL_INPUT_PROBE);
        return { status: 'passed', playtest, ...(typeof visualProbe === 'string' ? { visualProbe } : {}) };
      }
      watch = await watchPage(page);
      await page.addInitScript(GAME_DRAWING_HOOK);
      await page.goto(input.url);
      await page.locator('canvas').first().waitFor({ state: 'attached' });
      if (input.waitFor) {
        await waitForGameCaptureCondition(() => page.evaluate(GAME_STATE_PROBE), input.waitFor, gameCaptureConditionDeadline(end, input.waitMs));
      }
      await delay(input.waitMs);
      const visualProbe: unknown = await page.evaluate(GAME_VISUAL_PROBE);
      const drawing: unknown = await page.evaluate(GAME_DRAWING_PROBE);
      const pngBase64 = (await page.screenshot({ timeout: Math.max(1, end - Date.now()) })).toString('base64');
      const errorText = gamePageErrorText(watch);
      // A game that throws has other worries.
      const enlarged = input.enlarge && !errorText ? await enlarge(opened, page, input.url, () => end - Date.now() - ENLARGE_REPLY_MS) : null;
      return { status: 'passed', pngBase64, ...viewport, ...(typeof visualProbe === 'string' ? { visualProbe } : {}),
        ...(typeof drawing === 'string' ? { drawing } : {}), ...(errorText ? { errorText } : {}), ...(enlarged ? { enlarged } : {}) };
    };
    return await Promise.race([capture(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Game capture timed out')), Math.max(1, end - Date.now()));
    })]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { status: 'failed', message: [message, watch && gamePageErrorText(watch)].filter(Boolean).join('\n') };
  } finally { clearTimeout(timer); await browser?.close().catch(() => {}); }
};

async function replay(page: Page, url: string, script: ParsedGamePlaytestRequest, remainingMs: () => number): Promise<GameWebPlaytestCapture> {
  const snapshots: GameSnapshot[] = [];
  const frames: GameWebPlaytestCapture['frames'] = [];
  /** In real time the clock stands still while the game is closed. */
  let start = Date.now(), closedAt: number | null = null, bytes = 0, pending = 1 + script.script.filter(s => 'capture' in s).length;
  let gameTime = 0, shown = 0, filming = 0;
  const elapsed = () => script.fast ? gameTime : (closedAt ?? Date.now()) - start;
  const { console: messages, pageErrors } = await watchPage(page, elapsed);
  if (!script.fast) await page.addInitScript(GAME_FREEZE_PROBE);
  if (script.walk) await page.addInitScript(GAME_DRAWING_HOOK);
  await page.addInitScript(script.fast ? GAME_FAST_CLOCK
    : 'window.__pixoTimes=[]; requestAnimationFrame(function tick(t){if(window.__pixoTimes.length<10000)window.__pixoTimes.push(t);requestAnimationFrame(tick)})');
  await page.goto(url);
  if (!script.fast) await page.evaluate('window.__pixoTimes=[]');
  start = Date.now();
  const frame = async (label?: string) => {
    // The pictures of a burst become one image, so they take no room from the frames of the report.
    const film = gameBurstOf(label) !== null;
    if (!label && shown >= limits.frames - pending) return;
    const imageBase64 = (await page.screenshot({ type: 'jpeg', quality: GAME_PLAYTEST_FRAME_QUALITY })).toString('base64');
    if (label && !film) pending--;
    if (bytes + imageBase64.length * (label && !film ? 1 : pending + 1) > 16 * 1024 * 1024) return;
    bytes += imageBase64.length;
    if (!film) shown++;
    frames.push({ ...page.viewportSize()!, atMs: elapsed(), imageBase64, ...(label ? { label } : {}) });
  };
  const browser = { evaluate: (code: string) => page.evaluate(code), delay: (ms: number) => delay(ms), remainingMs, reload: async (first: string) => {
    if (first) await page.addInitScript(first);
    await page.reload({ waitUntil: 'commit' });
  } };
  if (script.fast) {
    const run = await runGameFastPlaytest(script, {
      ...browser,
      at: ms => { gameTime = ms; },
      key: (name, down) => page.keyboard[down ? 'down' : 'up'](name),
      mouse: (type, point, button) => type === 'move' ? page.mouse.move(...point) : page.mouse[type]({ button: button ?? 'left' }),
      frame: (atMs, label) => { gameTime = atMs; return frame(label); },
    }, { viewport: page.viewportSize()!, keyName: gamePlaytestKey });
    return { completed: run.completed, frames, durationMs: run.durationMs, fps: null, console: messages, pageErrors, states: run.states, freezes: run.freezes,
      ...(run.bursts.length ? { bursts: run.bursts } : {}), ...(run.reloads ? { reloads: run.reloads } : {}), ...(run.walk ? { walk: run.walk } : {}), ...(run.watch ? { watch: run.watch } : {}), ...(run.look ? { look: run.look } : {}), ...(run.played ? { played: true } : {}), ...(run.problem === undefined ? {} : { problem: run.problem }), ...(run.snapshots.length ? { snapshots: run.snapshots } : {}) };
  }
  let next = script.captureIntervalMs;
  const wait = async (ms: number) => {
    const until = Math.min(script.durationMs, elapsed() + ms);
    while (next < until) {
      await delay(Math.max(0, next - elapsed()));
      await frame();
      next = Math.max(next + script.captureIntervalMs, elapsed());
    }
    await delay(Math.max(0, until - elapsed()));
  };
  // Frame times and long tasks belong to one page, so they are read before it closes. A gap keeps the two apart.
  const times: number[] = [], stood: GamePlaytestFreeze[] = [], held = new Set<string>(); let openedAt = start, measured = false;
  const measure = async () => {
    const seen: unknown = await page.evaluate('window.__pixoTimes.slice(0,10000)');
    if (Array.isArray(seen)) times.push(...times.length ? [NaN] : [], ...seen);
    const freezes = gameFreezesSince(await page.evaluate(GAME_FREEZE_READ), start, openedAt);
    if (freezes) { measured = true; stood.push(...freezes); }
  };
  const key = async (name: string, down: boolean) => { if (down) held.add(name); else held.delete(name); await page.keyboard[down ? 'down' : 'up'](name); };
  const reloader = new GameReloads(browser);
  const reopen = async () => {
    for (const name of [...held]) await key(name, false);
    closedAt = Date.now();
    await measure(); await reloader.again(elapsed());
    openedAt = Date.now(); start += openedAt - closedAt; closedAt = null;
    await page.evaluate('window.__pixoTimes=[]');
  };
  const reloads = () => reloader.all.length ? { reloads: reloader.all } : {};
  if (script.script.some(step => 'reload' in step)) await reloader.begin();
  await frame();
  for (const step of gamePlaytestHostSteps(script.script)) {
    if ('wait' in step) {
      // Taking the pictures of a burst uses up the wait between them, or they would lie further apart than asked.
      const rest = Math.max(0, step.wait - filming);
      filming = Math.max(0, filming - step.wait);
      await wait(rest);
    } else if ('picture' in step) {
      const began = Date.now();
      await frame(step.picture);
      filming += Date.now() - began;
    }
    else if ('key' in step) {
      if ('down' in step) await key(step.key, step.down);
      else { await key(step.key, true); await wait(step.holdMs ?? 80); await key(step.key, false); }
    } else if ('click' in step) await page.mouse.click(...step.click, { button: step.button ?? 'left' });
    else if ('move' in step) await page.mouse.move(...step.move);
    else if ('reload' in step) {
      try { await reopen(); } catch (error) {
        if (!reloader.lost) throw error;
        // The page may never answer again. What was seen before is still worth something.
        await Promise.race([frame('final').catch(() => {}), delay(3000)]);
        return { completed: false, frames, durationMs: elapsed(), fps: null, console: messages, pageErrors, ...reloads(), problem: (error as Error).message, ...(snapshots.length ? { snapshots } : {}) };
      }
    }
    else if ('mouseDown' in step) { await page.mouse.move(...step.mouseDown); await page.mouse.down({ button: step.button ?? 'left' }); }
    else if ('mouseUp' in step) { await page.mouse.move(...step.mouseUp); await page.mouse.up({ button: step.button ?? 'left' }); }
    else if ('drag' in step) {
      const { from, to, durationMs = 300 } = step.drag;
      await page.mouse.move(...from); await page.mouse.down();
      const count = Math.max(1, Math.min(60, Math.round(durationMs / 16)));
      for (let i = 1; i <= count; i++) {
        await wait(durationMs / count);
        await page.mouse.move(from[0] + (to[0] - from[0]) * i / count, from[1] + (to[1] - from[1]) * i / count);
      }
      await page.mouse.up();
    } else {
      if (script.assertions || script.assertGenre) {
        const json: unknown = await page.evaluate(`(() => {
          if (typeof window.openpixoState !== 'function') return null;
          const state = window.openpixoState();
          if (!state || typeof state.then === 'function') throw Error('Expected synchronous game state');
          const text = JSON.stringify(state);
          if (text.length > ${GAME_ASSERTION_LIMITS.snapshotBytes}) throw Error('Oversized game state');
          return text;
        })()`);
        if (json !== null) {
          if (typeof json !== 'string' || Buffer.byteLength(json) > GAME_ASSERTION_LIMITS.snapshotBytes) throw new Error('Invalid snapshot');
          const snapshot: unknown = { step: step.capture, state: JSON.parse(json) };
          if (!isGameSnapshot(snapshot)) throw new Error('Invalid snapshot');
          snapshots.push(snapshot);
        }
      }
      await frame(step.capture);
    }
  }
  await wait(script.durationMs);
  await frame('final');
  await measure();
  return { completed: true, frames, durationMs: elapsed(), fps: gamePlaytestFps(times.slice(0, 10_000)),
    console: messages, pageErrors, ...(measured ? { freezes: gamePlaytestFreezes(stood, 0) } : {}), ...reloads(), ...(snapshots.length ? { snapshots } : {}) };
}
