import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('electron', () => ({ BrowserWindow: mocks.create }));
import { GAME_DRAWING_HOOK, GAME_DRAWING_PROBE, GAME_OWN_SIZE } from '@openpixo/contracts';
import { captureGamePage } from '../../src/main/game-capture.js';

afterEach(() => { vi.restoreAllMocks(); mocks.create.mockReset(); });

/** The capture page's debugger; `say` is what the page reports through it. */
function fakeDebugger() {
  const listeners: Array<(event: unknown, method: string, params: unknown) => void> = [];
  return { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(),
    on: (_name: string, listener: (typeof listeners)[number]) => { listeners.push(listener); },
    sendCommand: vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({})),
    say: (method: string, params: unknown) => { for (const listener of listeners) listener({}, method, params); } };
}

it('uses a hidden sandboxed window, waits for canvas, captures, and destroys it', async () => {
  const events: string[] = [];
  const contents = {
    debugger: fakeDebugger(), setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn(),
      closeAllConnections: vi.fn(async () => { events.push('disconnect'); }), clearStorageData: vi.fn(async () => { events.push('forget'); }), clearCache: vi.fn(async () => { events.push('empty'); }) },
    executeJavaScript: vi.fn(async (script: string) => {
      if (script.includes('window.openpixoVisuals')) { events.push('probe'); return '{"screen":"combat"}'; }
      if (script === GAME_DRAWING_PROBE) { events.push('measure'); return '{"width":1280}'; }
      events.push('canvas');
    }),
    capturePage: vi.fn(async () => { events.push('capture'); return { getSize: () => ({ width: 1280, height: 720 }), toPNG: () => Buffer.from('png') }; }),
  };
  mocks.create.mockImplementation(function () { return {
    webContents: contents, loadURL: async (url: string) => { events.push(url); }, isDestroyed: () => false, destroy: () => { events.push('destroy'); },
  }; });
  expect(await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 10 }))
    .toEqual({ status: 'passed', width: 1280, height: 720, visualProbe: '{"screen":"combat"}', drawing: '{"width":1280}', pngBase64: Buffer.from('png').toString('base64') });
  // It has to be in the page before the game's own scripts, or a bundled game cannot be measured.
  expect(contents.debugger.sendCommand).toHaveBeenCalledWith('Page.addScriptToEvaluateOnNewDocument', { source: GAME_DRAWING_HOOK });
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ show: false, webPreferences: expect.objectContaining({ offscreen: true, sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false }) }));
  expect(contents.setFrameRate).toHaveBeenCalledExactlyOnceWith(60);
  expect(contents.executeJavaScript.mock.calls[0]?.[0]).toContain("document.querySelector('canvas')");
  // Electron keeps a session until the app quits. A check that leaves its connections and cache behind
  // cost a long build thousands of sockets and a gigabyte, until the main window died.
  await vi.waitFor(() => expect(events).toEqual(['about:blank', 'http://localhost:5199/', 'canvas', 'capture', 'probe', 'measure', 'destroy', 'disconnect', 'forget', 'empty']));
});

// 2026-12-25: a Three.js game that made its canvas and then threw was a black picture and `passed`.
it('reports what the page got wrong with the picture, and with the reason when there is none', async () => {
  const debuggerApi = fakeDebugger();
  let canvas = true;
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => { if (!canvas && script.includes('MutationObserver')) throw new Error('No canvas appeared'); return null; }),
    capturePage: async () => ({ getSize: () => ({ width: 1280, height: 720 }), toPNG: () => Buffer.from('png') }) };
  const loaded: string[] = [];
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: () => {}, loadURL: async (url: string) => {
    loaded.push(url);
    if (url === 'about:blank') return;
    // Listening before the first script: a game that fails while it loads says why only once.
    expect(debuggerApi.attach).toHaveBeenCalled();
    debuggerApi.say('Runtime.exceptionThrown', { exceptionDetails: { exception: { description: 'TypeError: scene is undefined' } } });
    debuggerApi.say('Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'Could not load hero.glb' }] });
    debuggerApi.say('Runtime.consoleAPICalled', { type: 'warning', args: [{ value: 'slow' }] });
    // Without internet the game plays with another font.
    debuggerApi.say('Log.entryAdded', { entry: { level: 'error', text: 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED', url: 'https://fonts.example.com/title.woff2' } });
    debuggerApi.say('Log.entryAdded', { entry: { level: 'error', text: 'Failed to load resource: 404', url: 'http://localhost:5199/hero.glb' } });
  } }; });
  const errorText = 'The game reported errors:\nTypeError: scene is undefined\nCould not load hero.glb\nFailed to load resource: 404 /hero.glb';
  const request = { url: 'http://localhost:5199/', timeoutMs: 5000, waitMs: 0 };
  expect(await captureGamePage(request)).toMatchObject({ status: 'passed', pngBase64: Buffer.from('png').toString('base64'), errorText });
  expect(loaded).toEqual(['about:blank', 'http://localhost:5199/']);
  canvas = false;
  expect(await captureGamePage(request)).toEqual({ status: 'failed', message: `No canvas appeared\n${errorText}` });
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: () => {}, loadURL: async (url: string) => {
    if (url === 'about:blank') return;
    debuggerApi.say('Runtime.exceptionThrown', { exceptionDetails: { text: 'SyntaxError' } });
    await new Promise(() => {});
  } }; });
  expect(await captureGamePage({ ...request, timeoutMs: 50 })).toEqual({ status: 'failed', message: 'Game capture timed out\nThe game reported errors:\nSyntaxError' });
});

it('waits for the game state the request names before the delay and the screenshot', async () => {
  const events: string[] = [];
  const states = ['{"phaseName":"tide"}', '{"phaseName":"tide"}', '{"phaseName":"prepare"}'];
  const contents = {
    debugger: fakeDebugger(), setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => {
      if (script.includes('window.openpixoState')) { events.push('state'); return states.shift() ?? '{"phaseName":"prepare"}'; }
      if (script.includes('window.openpixoVisuals')) { events.push('probe'); return null; }
      if (script === GAME_DRAWING_PROBE) return null;
      events.push(script.includes('setTimeout(resolve, 0)') ? 'canvas-now' : 'canvas-delayed');
    }),
    capturePage: vi.fn(async () => { events.push('capture'); return { getSize: () => ({ width: 1280, height: 720 }), toPNG: () => Buffer.from('png') }; }),
  };
  mocks.create.mockImplementation(function () { return { webContents: contents, loadURL: async () => {}, isDestroyed: () => false, destroy: () => {} }; });
  expect(await captureGamePage({ url: 'http://localhost:5199/?layout=example', timeoutMs: 10_000, waitMs: 20,
    waitFor: { path: 'phaseName', equals: 'prepare' } })).toMatchObject({ status: 'passed' });
  expect(events).toEqual(['canvas-now', 'state', 'state', 'state', 'capture', 'probe']);
  states.push(...Array(200).fill('{"phaseName":"tide"}'));
  events.length = 0;
  const stuck = await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 3300, waitMs: 0, waitFor: { path: 'phaseName', equals: 'prepare' } });
  expect(stuck).toMatchObject({ status: 'failed', message: expect.stringMatching(/phaseName = "prepare"; the game last reported "tide"/) });
  expect(events).not.toContain('capture');
  for (const bad of [{ waitFor: 'phaseName' }, { waitMs: 30_001 }, { waitFor: { path: 'a' }, playtest: { script: [] } }]) {
    expect(await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0, ...bad })).toMatchObject({ status: 'failed' });
  }
});

it('enlarges only a game that follows its window, in hidden windows of their own, and closes every one of them', async () => {
  let follows = false, opened = 0; const open = new Set<number>(), muted: boolean[] = [], forgotten: number[] = [], sizes: string[] = [];
  mocks.create.mockImplementation(function ({ width, height }: { width: number; height: number }) {
    const id = ++opened; let size = [width, height]; open.add(id);
    const contents = { debugger: fakeDebugger(), setAudioMuted: (on: boolean) => { muted.push(on); }, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
      session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn(), closeAllConnections: async () => {}, clearStorageData: async () => {}, clearCache: async () => { forgotten.push(id); } },
      executeJavaScript: vi.fn(async (script: string) => { if (id > 1) throw new Error('The page is gone'); return script === GAME_OWN_SIZE ? size : null; }),
      capturePage: async () => ({ getSize: () => ({ width: 1280, height: 720 }), toPNG: () => Buffer.from('png') }) };
    return { webContents: contents, loadURL: async () => { if (id > 1) throw new Error('No renderer'); }, isDestroyed: () => !open.has(id), destroy: () => { open.delete(id); },
      setContentSize: (wide: number, high: number) => { sizes.push(`${wide}x${high}`); if (follows) size = [wide, high]; } };
  });
  const request = { url: 'http://localhost:5199/', timeoutMs: 20_000, waitMs: 0 }, picture = { status: 'passed', width: 1280, height: 720, pngBase64: Buffer.from('png').toString('base64') };
  expect(await captureGamePage(request)).toEqual(picture);
  expect([opened, sizes]).toEqual([1, []]);
  opened = 0;
  expect(await captureGamePage({ ...request, enlarge: true })).toEqual(picture);
  expect([opened, sizes]).toEqual([1, ['520x820']]);
  opened = 0; follows = true; forgotten.length = 0;
  // Whatever goes wrong in the other windows, the picture is there.
  expect(await captureGamePage({ ...request, enlarge: true })).toEqual(picture);
  expect(opened).toBeGreaterThan(1);
  expect(muted).toEqual(Array(opened - 1).fill(true));
  for (const [options] of mocks.create.mock.calls) expect(options).toMatchObject({ show: false, webPreferences: { offscreen: true, sandbox: true, nodeIntegration: false } });
  expect(new Set(mocks.create.mock.calls.map(([options]) => options.webPreferences.partition)).size).toBe(mocks.create.mock.calls.length);
  await vi.waitFor(() => expect([open.size, forgotten.length]).toEqual([0, opened]));
});

it('refuses non-local targets without creating a window', async () => {
  expect(await captureGamePage({ url: 'https://example.com/', timeoutMs: 1000, waitMs: 10 })).toMatchObject({ status: 'failed' });
  expect(mocks.create).not.toHaveBeenCalled();
});

it('opens the capture window at the requested viewport, or the playtest viewport, and refuses a mismatch', async () => {
  const contents = {
    debugger: fakeDebugger(), setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async () => {}),
    capturePage: vi.fn(async () => ({ getSize: () => ({ width: 540, height: 960 }), toPNG: () => Buffer.from('png') })),
  };
  mocks.create.mockImplementation(function () { return { webContents: contents, loadURL: async () => {}, isDestroyed: () => false, destroy: () => {} }; });
  expect(await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0, viewport: { width: 540, height: 960 } }))
    .toMatchObject({ status: 'passed', width: 540, height: 960 });
  expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({ width: 540, height: 960, useContentSize: true }));
  await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0 });
  expect(mocks.create).toHaveBeenLastCalledWith(expect.objectContaining({ width: 1280, height: 720 }));
  mocks.create.mockClear();
  for (const input of [{ viewport: { width: 100, height: 960 } }, { viewport: '540x960' },
    { viewport: { width: 1280, height: 720 }, playtest: { viewport: { width: 540, height: 960 } } }]) {
    expect(await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0, ...input })).toMatchObject({ status: 'failed' });
  }
  expect(mocks.create).not.toHaveBeenCalled();
});
