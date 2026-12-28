import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('electron', () => ({ BrowserWindow: mocks.create }));
import { captureGamePage } from '../../src/main/game-capture.js';
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); mocks.create.mockReset(); });
it('replays trusted keyboard/mouse input, captures labels, records early console/errors and measured fps, then disposes', async () => {
  vi.useFakeTimers();
  const events: string[] = [];
  let message!: (_event: unknown, method: string, params: unknown) => void;
  const debuggerApi = { attach: vi.fn(() => { events.push('attach'); }), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(),
    on: vi.fn((_event: string, callback: typeof message) => { message = callback; }), sendCommand: vi.fn(async () => ({})) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? [0, 10, 30, 50] : undefined),
    capturePage: vi.fn(async () => ({ getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') })) };
  const destroy = vi.fn();
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy,
    loadURL: async (url: string) => {
      events.push(url);
      if (url === 'about:blank') { await Promise.resolve(); events.push('renderer-ready'); return; }
      message({}, 'Runtime.consoleAPICalled', { type: 'warning', args: [{ value: 'fixture warning' }] });
      message({}, 'Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught fixture error' } });
    } }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0,
    playtest: { durationMs: 100, script: [{ key: 'ArrowRight', down: true }, { wait: 20 }, { key: 'Space', press: true, holdMs: 10 },
      { click: [10, 20] }, { capture: 'jump' },
      { key: 'Control', press: true, holdMs: 10 }, { key: 'Alt', press: true, holdMs: 10 },
      { key: 'Shift', press: true, holdMs: 10 }] } });
  await vi.runAllTimersAsync();
  const result = await promise;
  expect(events).toEqual(['about:blank', 'renderer-ready', 'attach', 'http://localhost:5199/']);
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ webPreferences: expect.objectContaining({ offscreen: true }) }));
  expect(contents.setFrameRate).toHaveBeenCalledExactlyOnceWith(60);
  expect(result).toMatchObject({ status: 'passed', playtest: { completed: true, fps: { min: 50, avg: 60 },
    console: [{ level: 'warning', text: 'fixture warning' }], pageErrors: ['Uncaught fixture error'],
    frames: expect.arrayContaining([expect.objectContaining({ label: 'jump', imageBase64: Buffer.from('jpeg').toString('base64') })]) } });
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchKeyEvent', expect.objectContaining({ type: 'keyDown', key: 'ArrowRight' }));
  for (const key of ['Control', 'Shift', 'Alt']) {
    for (const type of ['keyDown', 'keyUp']) {
      expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchKeyEvent',
        expect.objectContaining({ type, key, code: key + 'Left' }));
    }
  }
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchKeyEvent', expect.objectContaining({ type: 'keyUp', key: 'ArrowRight' }));
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchMouseEvent', expect.objectContaining({ type: 'mousePressed', x: 10, y: 20 }));
  expect(destroy).toHaveBeenCalledOnce(); expect(debuggerApi.detach).toHaveBeenCalledOnce();
});
it('rejects invalid scripts and malformed or remote URLs before creating a window', async () => {
  for (const url of ['not a URL', 'file:///tmp/game', 'http://example.com/']) {
    expect(await captureGamePage({ url, timeoutMs: 1000, waitMs: 0, playtest: {} })).toMatchObject({ status: 'failed' });
  }
  expect(await captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 1000, waitMs: 0, playtest: { durationMs: 30_001 } }))
    .toMatchObject({ status: 'failed' });
  expect(mocks.create).not.toHaveBeenCalled();
});
it('drives mouse move, hold and smooth drag gestures with the left button state, and releases a held button', async () => {
  vi.useFakeTimers();
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(), on: vi.fn(),
    sendCommand: vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({})) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? [0, 16, 32] : undefined),
    capturePage: vi.fn(async () => ({ getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') })) };
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: vi.fn(), loadURL: async () => {} }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 5000, waitMs: 0,
    playtest: { durationMs: 1000, script: [{ move: [5, 6] }, { drag: { from: [100, 100], to: [200, 300], durationMs: 160 } },
      { mouseDown: [50, 50] }, { move: [60, 70] }, { mouseUp: [60, 70] }, { click: [9, 9], button: 'right' }, { mouseDown: [7, 8] }] } });
  await vi.runAllTimersAsync();
  expect(await promise).toMatchObject({ status: 'passed' });
  const mouse = debuggerApi.sendCommand.mock.calls.filter(([method]) => method === 'Input.dispatchMouseEvent').map(([, params]) => params!);
  expect(mouse[0]).toEqual({ type: 'mouseMoved', x: 5, y: 6, button: 'none', buttons: 0 });
  const drag = mouse.slice(1, mouse.findIndex(event => event.type === 'mouseReleased') + 1);
  expect(drag[0]).toMatchObject({ type: 'mouseMoved', x: 100, y: 100 });
  expect(drag[1]).toMatchObject({ type: 'mousePressed', x: 100, y: 100, button: 'left', buttons: 1 });
  expect(drag.slice(2, -1)).toHaveLength(10);
  expect(drag.slice(2, -1).every(event => event.type === 'mouseMoved' && event.buttons === 1)).toBe(true);
  expect(drag.at(-2)).toMatchObject({ x: 200, y: 300 });
  expect(drag.at(-1)).toMatchObject({ type: 'mouseReleased', x: 200, y: 300, buttons: 0 });
  expect(mouse).toContainEqual({ type: 'mouseMoved', x: 60, y: 70, button: 'left', buttons: 1 });
  expect(mouse).toContainEqual({ type: 'mousePressed', x: 9, y: 9, button: 'right', buttons: 2, clickCount: 1 });
  expect(mouse).toContainEqual({ type: 'mouseReleased', x: 9, y: 9, button: 'right', buttons: 0, clickCount: 1 });
  // The script ended with the button held; teardown must release it at the last pointer position.
  expect(mouse.at(-1)).toMatchObject({ type: 'mouseReleased', x: 7, y: 8 });
});
// A fight was judged from pictures 25 seconds apart, so nobody saw it move (堕天, 2026-12-29).
it('films a burst while a button is held, beside the ordinary pictures and without stretching the script', async () => {
  vi.useFakeTimers();
  const sent: Array<[number, string]> = [];
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(), on: vi.fn(),
    sendCommand: vi.fn(async (method: string, params: Record<string, unknown> = {}) => { if (String(params.type).startsWith('mouse')) sent.push([Date.now(), String(params.type)]); return {}; }) };
  // Each picture takes real time, as it does in a painted game.
  const capturePage = vi.fn(async () => { await new Promise(done => setTimeout(done, 40)); return { getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') }; });
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? [0, 16, 33] : undefined), capturePage };
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: vi.fn(), loadURL: async () => {} }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 30_000, waitMs: 0,
    playtest: { durationMs: 5000, script: [{ wait: 500 }, { burst: 'swing' }, { mouseDown: [10, 20] }, { wait: 2000 }, { mouseUp: [10, 20] }, { capture: 'after' }] } });
  await vi.runAllTimersAsync();
  const result = await promise as { playtest: { completed: boolean; frames: Array<{ label?: string; atMs: number }> } };
  expect(result.playtest.completed).toBe(true);
  const film = result.playtest.frames.filter(frame => frame.label?.startsWith('swing#'));
  expect(film.map(frame => frame.label)).toEqual(Array.from({ length: 12 }, (_, index) => `swing#${index + 1}`));
  expect(film.at(-1)!.atMs - film[0]!.atMs).toBeGreaterThanOrEqual(1100);
  expect(film.at(-1)!.atMs - film[0]!.atMs).toBeLessThan(1400);
  expect(result.playtest.frames.map(frame => frame.label)).toContain('after');
  const down = sent.find(([, type]) => type === 'mousePressed')![0], up = sent.find(([, type]) => type === 'mouseReleased')![0];
  expect(up - down).toBeGreaterThan(1900);
  expect(up - down).toBeLessThan(2300);
});

it('finishes a script that fits its duration even when taking frames makes it run a little over', async () => {
  // A 30-second script ran 51 s and then threw everything away because its captures pushed it
  // past the duration by a moment (2026-11-16). Waits that fit on paper must not fail the playtest.
  vi.useFakeTimers();
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(), on: vi.fn(),
    sendCommand: vi.fn(async () => ({})) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? [0, 16, 32] : undefined),
    // A detailed frame takes a while to encode.
    capturePage: vi.fn(() => new Promise(resolve => setTimeout(() => resolve({ getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') }), 40))) };
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: vi.fn(), loadURL: async () => {} }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 5000, waitMs: 0,
    playtest: { durationMs: 1000, captureIntervalMs: 5000, script: [{ wait: 400 }, { capture: 'middle' }, { wait: 500 },
      { key: 'Enter', press: true, holdMs: 100 }, { capture: 'end' }] } });
  await vi.runAllTimersAsync();
  const result = await promise;
  expect(result).toMatchObject({ status: 'passed', playtest: { completed: true } });
  const labels = (result as { playtest: { frames: Array<{ label?: string }> } }).playtest.frames.map(frame => frame.label);
  expect(labels).toEqual(expect.arrayContaining(['middle', 'end']));
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchKeyEvent', expect.objectContaining({ type: 'keyDown', key: 'Enter' }));
});
// An endless loop in one callback used to cost every picture: the host waited for the page, first to let go of
// the keys, then for its visual check, until the whole capture was cut off.
it('hands back what it saw of a fast round when the game stops answering', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const never = new Promise<never>(() => {});
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(), on: vi.fn(),
    sendCommand: vi.fn((method: string, params: Record<string, unknown> = {}) => {
      if (calls > 12) return never;
      const code = method === 'Runtime.evaluate' ? String(params.expression) : '';
      if (code.includes('.run(') && ++calls > 12) return never;
      return Promise.resolve({ result: { value: code.includes('.run(') ? JSON.stringify({ now: calls * 1000 }) : code.includes('ready()') ? true : null } });
    }) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(), setAudioMuted: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() }, executeJavaScript: vi.fn(() => never),
    capturePage: vi.fn(async () => ({ getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') })) };
  const destroy = vi.fn();
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy, loadURL: async () => {} }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 90_000, waitMs: 0,
    playtest: { fast: true, durationMs: 60_000, script: [{ key: 'D', down: true }] } });
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await promise).toMatchObject({ status: 'passed', playtest: { completed: false, durationMs: 12_000,
    problem: expect.stringMatching(/stopped answering at 12\.0 s/), frames: [{ atMs: 0 }, { atMs: 10_000 }] } });
  // The browser holds the game back after every key and click until the next native frame (2026-12-25).
  expect(contents.setFrameRate).toHaveBeenLastCalledWith(240);
  expect(destroy).toHaveBeenCalledOnce();
});
it('sizes a playtest window from the playtest viewport so pointer steps land inside it', async () => {
  vi.useFakeTimers();
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(), on: vi.fn(),
    sendCommand: vi.fn(async (_method: string, _params?: Record<string, unknown>) => ({})) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn(),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? [0, 16, 32] : undefined),
    capturePage: vi.fn(async () => ({ getSize: () => ({ width: 540, height: 960 }), toJPEG: () => Buffer.from('jpeg') })) };
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: vi.fn(), loadURL: async () => {} }; });
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 5000, waitMs: 0,
    playtest: { durationMs: 500, viewport: { width: 540, height: 960 }, script: [{ click: [500, 900] }] } });
  await vi.runAllTimersAsync();
  expect(await promise).toMatchObject({ status: 'passed' });
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ width: 540, height: 960 }));
  expect(debuggerApi.sendCommand).toHaveBeenCalledWith('Input.dispatchMouseEvent', expect.objectContaining({ type: 'mousePressed', x: 500, y: 900 }));
});
