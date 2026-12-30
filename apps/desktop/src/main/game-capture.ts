import { randomUUID } from 'node:crypto';
import { BrowserWindow, type Session } from 'electron';
import { GAME_DRAWING_HOOK, GAME_DRAWING_PROBE, GAME_ENLARGED, GAME_PLAYTEST_FRAME_QUALITY, GAME_STATE_PROBE, GAME_VISUAL_INPUT_PROBE, GAME_VISUAL_PROBE, gameCaptureConditionDeadline, gameFollowsWindow, gamePageErrorText, parseGameCaptureCondition, parseGameCaptureWait,
  runGameEnlarged, waitForGameCaptureCondition, type GameCaptureCondition, type GameEnlargedCapture, type GameWindowPage } from '@openpixo/contracts';
import { parseGamePlaytestRequest, parseGameViewport, sameGameViewport, type GameViewport, type GameWebCaptureRequest,
  type GameWebCaptureResult } from '@openpixo/contracts';
import { captureGamePlaytest, watchGamePage, type GamePageWatch } from './game-capture-playtest.js';

export type GameCaptureInput = Omit<GameWebCaptureRequest, 'playtest' | 'viewport' | 'waitFor'> & { playtest?: unknown; viewport?: unknown; waitFor?: unknown };

/** Electron keeps every session until the app quits. A check's own one must not keep its connections, storage and cache. */
async function emptySession(session: Session): Promise<void> {
  try { await session.closeAllConnections(); await session.clearStorageData(); await session.clearCache(); } catch { /* the app is quitting */ }
}

/** A hidden window that may show nothing but this game, with storage of its own. */
function gameWindow(viewport: GameViewport, origin: string): BrowserWindow {
  // A never-shown window produces no compositor frames on Windows: requestAnimationFrame never
  // fires and WebGL/canvas captures come back black. Offscreen rendering keeps the page painting.
  const window = new BrowserWindow({ show: false, width: viewport.width, height: viewport.height, useContentSize: true,
    webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true, sandbox: true, backgroundThrottling: false, partition: 'game-capture-' + randomUUID() } });
  const contents = window.webContents, { session } = contents;
  contents.setFrameRate(60);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const guard = (event: Electron.Event, target: string) => {
    try { if (new URL(target).origin === origin) return; } catch { /* refuse navigation */ }
    event.preventDefault();
  };
  // A game may ask whether the player really wants to leave. Electron takes silence for a no.
  contents.on('will-prevent-unload', event => { event.preventDefault(); });
  contents.on('will-navigate', guard); contents.on('will-redirect', guard);
  session.webRequest.onBeforeRequest((details, callback) => {
    try {
      const target = new URL(details.url);
      const safeScheme = ['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:'].includes(target.protocol);
      callback({ cancel: !safeScheme || (details.resourceType === 'mainFrame' && target.origin !== origin) });
    } catch { callback({ cancel: true }); }
  });
  session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  return window;
}
function closeGameWindow(window: BrowserWindow, page?: GamePageWatch): void {
  const session = window.isDestroyed() ? null : window.webContents.session;
  page?.stop(); if (!window.isDestroyed()) window.destroy();
  if (session) void emptySession(session);
}

const windowPage = (window: BrowserWindow, close: () => void = () => {}): GameWindowPage => ({
  evaluate: code => window.webContents.executeJavaScript(code),
  resize: async ({ width, height }) => { window.setContentSize(width, height); },
  picture: async () => (await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toJPEG(GAME_PLAYTEST_FRAME_QUALITY).toString('base64'),
  close: async () => close(),
});

/** Kept free of the last check, so that it never costs the picture. */
const ENLARGE_REPLY_MS = 2000;

/** Whether the game loses something when its window grows. The picture is taken by now, so whatever goes wrong here costs nothing else. */
async function enlarge(window: BrowserWindow, url: URL, remainingMs: () => number): Promise<GameEnlargedCapture | null> {
  const open = new Map<BrowserWindow, GamePageWatch | undefined>(), close = (one: BrowserWindow) => { closeGameWindow(one, open.get(one)); open.delete(one); };
  let ended = false;
  try {
    if (remainingMs() < GAME_ENLARGED.leastMs || !await gameFollowsWindow(windowPage(window))) return null;
    // This page has shown what it can. It only takes time from the others now.
    await window.loadURL('about:blank');
    return await runGameEnlarged({ remainingMs, delay: ms => new Promise(resolve => setTimeout(resolve, ms)), open: async (viewport, scripts) => {
      if (ended) throw new Error('The check is over');
      const one = gameWindow(viewport, url.origin); open.set(one, undefined);
      one.webContents.setAudioMuted(true);
      await one.loadURL('about:blank');
      open.set(one, await watchGamePage(one.webContents, undefined, scripts));
      await one.loadURL(url.href);
      return windowPage(one, () => close(one));
    } });
  } catch { return null; } finally { ended = true; for (const one of [...open.keys()]) close(one); }
}

/** Isolated, hidden Chromium capture. No preload, Node, shared cookies, or file navigation. */
export async function captureGamePage(input: GameCaptureInput): Promise<GameWebCaptureResult> {
  let url: URL, playtest: ReturnType<typeof parseGamePlaytestRequest> | undefined, viewport: GameViewport, waitFor: GameCaptureCondition | undefined;
  const end = Date.now() + (Number.isInteger(input.timeoutMs) ? input.timeoutMs : 0);
  try {
    url = new URL(input.url);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('Game capture requires a loopback HTTP URL');
    if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 1 || input.timeoutMs > 120_000) throw new Error('Invalid capture limits');
    parseGameCaptureWait(input.waitMs);
    if (input.waitFor !== undefined) {
      if (input.playtest !== undefined) throw new Error('A playtest capture cannot also wait for a condition');
      waitFor = parseGameCaptureCondition(input.waitFor);
    }
    if (input.playtest !== undefined) {
      playtest = parseGamePlaytestRequest(input.playtest);
      // On the fast clock the duration is game time; the replay watches the real deadline itself.
      if (!playtest.fast && playtest.durationMs >= input.timeoutMs) throw new Error('Capture timeout must exceed playtest duration');
    }
    // Playtest pointer steps were checked against the playtest's viewport, so the window must be that size.
    viewport = parseGameViewport(input.viewport ?? playtest?.viewport);
    if (playtest?.viewport && !sameGameViewport(viewport, playtest.viewport)) throw new Error('Capture viewport differs from the playtest viewport');
  } catch (error) { return { status: 'failed', message: error instanceof Error ? error.message : String(error) }; }
  const window = gameWindow(viewport, url.origin), contents = window.webContents;
  let timer: ReturnType<typeof setTimeout> | undefined, page: GamePageWatch | undefined;
  try {
    const capture = async (): Promise<GameWebCaptureResult> => {
      // CDP commands wait for a renderer; a fresh webContents has none until its first navigation.
      await window.loadURL('about:blank');
      if (playtest) {
        const result = await captureGamePlaytest(contents, playtest, async () => { await window.loadURL(url.href); }, () => end - Date.now());
        // The daemon checks no layout on the fast clock, and a page that stopped answering would hold the reply.
        if (result.status !== 'passed' || playtest.fast || result.playtest?.problem !== undefined) return result;
        const visualProbe: unknown = await contents.executeJavaScript(GAME_VISUAL_INPUT_PROBE);
        return typeof visualProbe === 'string' ? { ...result, visualProbe } : result;
      }
      page = await watchGamePage(contents, undefined, [GAME_DRAWING_HOOK]);
      await window.loadURL(url.href);
      // With a condition the delay comes after it holds, so the canvas wait itself does not delay.
      await contents.executeJavaScript("new Promise((resolve, reject) => { let observer; const finish = () => { if (!document.querySelector('canvas')) return; observer?.disconnect(); clearTimeout(timeout); setTimeout(resolve, " + (waitFor ? 0 : input.waitMs) + "); }; const timeout = setTimeout(() => { observer?.disconnect(); reject(new Error('No canvas appeared')); }, " + input.timeoutMs + "); observer = new MutationObserver(finish); observer.observe(document.documentElement, { childList: true, subtree: true }); finish(); })");
      if (waitFor) {
        await waitForGameCaptureCondition(() => contents.executeJavaScript(GAME_STATE_PROBE), waitFor, gameCaptureConditionDeadline(end, input.waitMs));
        await new Promise(resolve => setTimeout(resolve, input.waitMs));
      }
      const image = await contents.capturePage(undefined, { stayHidden: true, stayAwake: true });
      const visualProbe: unknown = await contents.executeJavaScript(GAME_VISUAL_PROBE);
      const drawing: unknown = await contents.executeJavaScript(GAME_DRAWING_PROBE);
      const errorText = gamePageErrorText(page);
      // A game that throws has other worries.
      const enlarged = input.enlarge && !errorText ? await enlarge(window, url, () => end - Date.now() - ENLARGE_REPLY_MS) : null;
      return { status: 'passed', pngBase64: image.toPNG().toString('base64'), ...image.getSize(),
        ...(typeof visualProbe === 'string' ? { visualProbe } : {}), ...(typeof drawing === 'string' ? { drawing } : {}), ...(errorText ? { errorText } : {}), ...(enlarged ? { enlarged } : {}) };
    };
    return await Promise.race([capture(), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('Game capture timed out')), input.timeoutMs); })]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // A game that never got as far as a canvas usually said why.
    return { status: 'failed', message: [message, page && gamePageErrorText(page)].filter(Boolean).join('\n') };
  }
  finally { clearTimeout(timer); closeGameWindow(window, page); }
}
