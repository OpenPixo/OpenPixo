import { afterEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('electron', () => ({ BrowserWindow: mocks.create }));
import { captureGamePage } from '../../src/main/game-capture.js';
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); mocks.create.mockReset(); });

// 2026-12-30: no playtest could come back to a game as the same player, so agents wrote their own browser script for it.

/** A window whose game keeps its coins, and takes `loadMs` to open again. */
function gameWindow(loadMs: number) {
  const sent: { method: string; params: Record<string, unknown>; at: number }[] = [], pictures: number[] = [], handlers = new Map<string, (event: { preventDefault: () => void }) => void>();
  let message!: (_event: unknown, method: string, params: unknown) => void, page = { score: 0, phase: 'title', opened: 0, left: false }, coins = 0, next: ReturnType<typeof setTimeout> | undefined;
  const state = () => ({ phase: page.phase, score: page.score, coins });
  const debuggerApi = { attach: vi.fn(), detach: vi.fn(), isAttached: () => true, removeListener: vi.fn(),
    on: vi.fn((_event: string, callback: typeof message) => { message = callback; }),
    sendCommand: vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
      sent.push({ method, params, at: Date.now() });
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown') { page.phase = 'play'; page.score += 10; coins += 5; }
      if (method === 'Page.reload') next = setTimeout(() => { page = { score: 0, phase: 'title', opened: Date.now(), left: false }; }, loadMs);
      const code = method === 'Runtime.evaluate' ? String(params.expression) : '';
      if (code.includes('__pixoLeft = true')) { const value = { state: state(), ahead: 0 }; page.left = true; return { result: { value } }; }
      if (code.includes('document.readyState')) return { result: { value: !page.left } };
      return code.includes('openpixoState') ? { result: { value: state() } } : {};
    }) };
  const contents = { debugger: debuggerApi, setFrameRate: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn((name: string, handler: never) => { handlers.set(name, handler); }),
    session: { webRequest: { onBeforeRequest: vi.fn() }, setPermissionRequestHandler: vi.fn() },
    executeJavaScript: vi.fn(async (script: string) => script.includes('.active = false') ? page.opened ? [500, 520] : [0, 10, 20]
      // Each page is busy while it opens, and once later on.
      : script.includes('__openpixoFreezes') ? [[(page.opened || Date.now()) + 100, 700], ...page.opened ? [[page.opened + 5000, 640]] : []] : script.includes('openpixoState') ? JSON.stringify(state()) : undefined),
    capturePage: vi.fn(async () => { pictures.push(Date.now()); return { getSize: () => ({ width: 1, height: 1 }), toJPEG: () => Buffer.from('jpeg') }; }) };
  mocks.create.mockImplementation(function () { return { webContents: contents, isDestroyed: () => false, destroy: () => clearTimeout(next), loadURL: async () => {} }; });
  return { sent, pictures, handlers, say: (method: string, params: unknown) => message({}, method, params) };
}
type Played = { status: string; playtest: { completed: boolean; durationMs: number; frames: { label?: string; atMs: number }[]; reloads?: unknown[]; problem?: string; freezes?: unknown[]; fps: { samples: number } | null; snapshots?: { step: string; state: unknown }[] } };
const SCRIPT = [{ key: 'd', down: true }, { wait: 300 }, { capture: 'before' }, { reload: true }, { capture: 'after' }, { wait: 200 }];
const assertions = [{ step: 'after', path: 'coins', op: 'same', from: 'before' }];

it('closes the game and opens it again as the same player, on a clock that stands still meanwhile', async () => {
  vi.useFakeTimers();
  const { sent, pictures } = gameWindow(2000);
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 60_000, waitMs: 0, playtest: { durationMs: 8000, script: SCRIPT, assertions } });
  await vi.runAllTimersAsync();
  const { status, playtest } = await promise as Played;
  expect({ status, completed: playtest.completed }).toEqual({ status: 'passed', completed: true });
  const reload = sent.findIndex(({ method }) => method === 'Page.reload'), up = sent.findIndex(({ params }) => params.type === 'keyUp');
  expect(up).toBeGreaterThan(0); expect(up).toBeLessThan(reload);
  expect(playtest.durationMs).toBeGreaterThanOrEqual(8000); expect(playtest.durationMs).toBeLessThan(8300);
  const at = (label: string) => playtest.frames.find(frame => frame.label === label)!.atMs;
  expect(at('after') - at('before')).toBeLessThan(50);
  // Nothing is photographed while there is no game.
  expect(pictures.filter(ms => ms > sent[reload]!.at && ms < sent[reload]!.at + 1900)).toEqual([]);
  expect(playtest.snapshots).toEqual([{ step: 'before', state: { phase: 'play', score: 10, coins: 5 } }, { step: 'after', state: { phase: 'title', score: 0, coins: 5 } }]);
  expect(playtest.reloads).toEqual([{ atMs: expect.any(Number), tookMs: expect.any(Number), still: 0, fields: [
    { name: 'coins', opened: 0, before: 5, after: 5 }, { name: 'phase', opened: 'title', before: 'play', after: 'title' }, { name: 'score', opened: 0, before: 10, after: 0 }] }]);
  // Two frames of the first page and one of the second, and none between them. Neither start counts as a freeze.
  expect(playtest.fps).toMatchObject({ samples: 3 });
  expect(playtest.freezes).toEqual([{ atMs: expect.any(Number), ms: 640 }]);
});

it('ends with a clear message when the game does not come back, and keeps its pictures', async () => {
  vi.useFakeTimers();
  gameWindow(1e9);
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 90_000, waitMs: 0, playtest: { durationMs: 8000, script: SCRIPT } });
  await vi.advanceTimersByTimeAsync(40_000);
  const { status, playtest } = await promise as Played;
  expect(status).toBe('passed');
  expect(playtest).toMatchObject({ completed: false, fps: null, problem: expect.stringMatching(/^The game did not come back after the reload at 0\.3 s\. It had not finished loading after 25 s\.$/) });
  expect(playtest.durationMs).toBeLessThan(500);
  expect(playtest.frames.map(({ label }) => label)).toEqual([undefined, 'before', 'final']);
  expect(playtest).not.toHaveProperty('reloads');
});

it('leaves a game that asks whether the player really wants to, and says no to every other question', async () => {
  vi.useFakeTimers();
  const { sent, handlers, say } = gameWindow(100);
  const promise = captureGamePage({ url: 'http://localhost:5199/', timeoutMs: 60_000, waitMs: 0, playtest: { durationMs: 1000, script: [] } });
  await vi.advanceTimersByTimeAsync(100);
  for (const type of ['beforeunload', 'confirm']) say('Page.javascriptDialogOpening', { type });
  await vi.runAllTimersAsync(); await promise;
  expect(sent.filter(({ method }) => method === 'Page.handleJavaScriptDialog').map(({ params }) => params.accept)).toEqual([true, false]);
  const preventDefault = vi.fn(); handlers.get('will-prevent-unload')!({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
});
