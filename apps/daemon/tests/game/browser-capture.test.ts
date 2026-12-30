import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { beforeEach, expect, it, vi } from 'vitest';
import { GAME_DRAWING_HOOK, GAME_DRAWING_PROBE, GAME_FREEZE_PROBE, GAME_FREEZE_READ, GAME_OWN_SIZE, GAME_POINTER_LOCK } from '@openpixo/contracts';

// No browser is started: the page below stands in for the one an installed Chrome or Edge would open.
const mocks = vi.hoisted(() => ({ launch: vi.fn() }));
vi.mock('playwright-core', () => ({ chromium: { launch: mocks.launch } }));
import { captureWithBrowserFallback } from '../../src/game/browser-capture.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom');

const url = 'http://127.0.0.1:5199/';
const said = (type: string, text: string, from = url) => ({ type: () => type, text: () => text, location: () => ({ url: from }) });
let page: EventEmitter, scripts: string[], load: () => void, canvas: () => Promise<void>;

beforeEach(() => {
  scripts = [];
  load = () => {};
  canvas = async () => {};
  page = Object.assign(new EventEmitter(), {
    setDefaultTimeout() {}, viewportSize: () => ({ width: 1280, height: 720 }),
    addInitScript: async (script: string) => { scripts.push(script); },
    goto: async () => { load(); },
    locator: () => ({ first: () => ({ waitFor: () => canvas() }) }),
    evaluate: async (code: string) => code.includes('__pixoTimes.slice') ? [0, 16, 32] : null,
    screenshot: async () => Buffer.from('picture'),
    mouse: { click: async () => {} },
  });
  mocks.launch.mockResolvedValue({ close: async () => {}, newContext: async () => ({ route: async () => {}, routeWebSocket: async () => {}, on: () => {}, newPage: async () => page }) });
});
const capture = (input: object = {}) => captureWithBrowserFallback(null)({ url, timeoutMs: 5000, waitMs: 0, ...input });

it('reports what the page got wrong with the picture, and with the reason when there is no canvas', async () => {
  load = () => {
    page.emit('pageerror', new Error('scene is undefined'));
    page.emit('console', said('error', 'Could not load hero.glb'));
    page.emit('console', said('warning', 'slow'));
  };
  const errorText = 'The game reported errors:\nscene is undefined\nCould not load hero.glb';
  expect(await capture()).toMatchObject({ status: 'passed', pngBase64: Buffer.from('picture').toString('base64'), errorText });
  canvas = async () => { throw new Error('Timeout 5000ms exceeded'); };
  expect(await capture()).toEqual({ status: 'failed', message: `Timeout 5000ms exceeded\n${errorText}` });
  load = () => {};
  canvas = async () => {};
  expect(await capture()).not.toHaveProperty('errorText');
});

it('measures the screen it photographs, and says nothing when the page has nothing to measure', async () => {
  expect(await capture()).not.toHaveProperty('drawing');
  expect(scripts).toContain(GAME_DRAWING_HOOK);
  Object.assign(page, { evaluate: async (code: string) => code === GAME_DRAWING_PROBE ? '{"width":1280}' : null });
  expect(await capture()).toMatchObject({ status: 'passed', drawing: '{"width":1280}' });
});

it('enlarges the window only when asked and only of a game that follows it, and keeps the picture whatever happens there', async () => {
  let size = [1280, 720], fits = true, opened = 0; const sizes: string[] = [], routed = vi.fn(async () => {});
  Object.assign(page, { evaluate: async (code: string) => code === GAME_OWN_SIZE ? size : null, close: async () => {}, setViewportSize: async ({ width, height }: { width: number; height: number }) => { sizes.push(`${width}x${height}`); if (!fits) size = [width, height]; } });
  mocks.launch.mockResolvedValue({ close: async () => {}, newContext: async () => ({ route: routed, routeWebSocket: routed, on: () => {}, close: async () => {}, newPage: async () => { if (++opened > 1) throw new Error('no more pages'); return page; } }) });
  const picture = { status: 'passed', pngBase64: Buffer.from('picture').toString('base64') };
  expect(await capture({ timeoutMs: 20_000 })).toMatchObject(picture);
  expect(sizes).toEqual([]);
  opened = 0;
  expect(await capture({ timeoutMs: 20_000, enlarge: true })).toMatchObject(picture);
  expect([sizes, opened]).toEqual([['520x820'], 1]);
  opened = 0; fits = false; routed.mockClear();
  const followed = await capture({ timeoutMs: 20_000, enlarge: true });
  expect(followed).toMatchObject(picture);
  expect(followed).not.toHaveProperty('enlarged');
  expect(opened).toBeGreaterThan(1);
  // Every one of these windows is held to the game's own server.
  expect(routed).toHaveBeenCalledTimes(2 * opened);
  // Too little time is left to begin with it.
  opened = 0; sizes.length = 0;
  expect(await capture({ timeoutMs: 5000, enlarge: true })).toMatchObject(picture);
  expect(sizes).toEqual([]);
});

it('says when the game stood still while it was played, but not while it started', async () => {
  Object.assign(page, { evaluate: async (code: string) => code.includes('__pixoTimes.slice') ? [0, 16, 32]
    : code === GAME_FREEZE_READ ? [[Date.now() - 100, 700], [Date.now() + 4000, 640]] : null });
  const played = await capture({ playtest: { durationMs: 100, script: [] } });
  expect(scripts).toContain(GAME_FREEZE_PROBE);
  expect(played).toMatchObject({ status: 'passed', playtest: { freezes: [{ ms: 640 }] } });
  Object.assign(page, { evaluate: async (code: string) => code.includes('__pixoTimes.slice') ? [0, 16, 32] : null });
  expect((await capture({ playtest: { durationMs: 100, script: [] } }) as { playtest: object }).playtest).not.toHaveProperty('freezes');
});

it('lets a walk see the pictures of the game, and hands back what it wrote down', async () => {
  let now = 0;
  Object.assign(page, { keyboard: { down: async () => {}, up: async () => {} }, evaluate: async (code: string) => {
    if (code.includes('__pixoWalk.trace()')) return '{"ended":"time"}';
    if (code.includes('__pixoWalk.play') || code.includes('.start()')) return undefined;
    if (code.includes('ready()')) return true;
    if (!code.includes('.run(')) return null;
    now = Math.min(Number(/run\(([\d.]+)/.exec(code)![1]), now + 60_000);
    return JSON.stringify({ now });
  } });
  expect(await capture({ playtest: { walk: true, durationMs: 180_000, script: [] }, timeoutMs: 60_000 })).toMatchObject({ status: 'passed', playtest: { walk: '{"ended":"time"}' } });
  expect(scripts).toContain(GAME_DRAWING_HOOK);
  scripts = [];
  await capture({ playtest: { fast: true, durationMs: 1000, script: [] }, timeoutMs: 60_000 });
  expect(scripts).not.toContain(GAME_DRAWING_HOOK);
});

it('does not blame the game for a file it does not need, and names one it does', async () => {
  load = () => page.emit('console', said('error', 'Failed to load resource: net::ERR_FAILED', 'https://fonts.example.com/title.woff2'));
  expect(await capture()).not.toHaveProperty('errorText');
  const played = await capture({ playtest: { durationMs: 100, script: [{ click: [10, 10] }] } });
  expect(played).toMatchObject({ status: 'passed', playtest: { completed: true, console: [{ level: 'warning' }] } });
  // A browser asks for this one by itself when the page names no icon.
  load = () => page.emit('console', said('error', 'Failed to load resource: 404', `${url}favicon.ico`));
  expect(await capture()).not.toHaveProperty('errorText');
  load = () => page.emit('console', said('error', 'Failed to load resource: 404', `${url}hero.png`));
  expect(await capture()).toMatchObject({ errorText: expect.stringContaining('404 /hero.png') });
});

// 2026-12-25: a hidden page refused every mouse lock, so a first-person game that works failed its playtest.
it('grants a first-person game its mouse lock the way a browser does', async () => {
  await capture({ playtest: { durationMs: 100, script: [{ click: [10, 10] }] } });
  expect(scripts[0]).toBe(GAME_POINTER_LOCK);

  const { window } = new JSDOM('<canvas></canvas>', { runScripts: 'dangerously' });
  window.eval(GAME_POINTER_LOCK);
  const { document } = window, canvasElement = document.querySelector('canvas')!;
  const changes: boolean[] = [], keys: string[] = [];
  document.addEventListener('pointerlockchange', () => changes.push(document.pointerLockElement === canvasElement));
  document.addEventListener('keydown', (event: { key: string }) => keys.push(event.key));
  const press = (key: string) => document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const asked = canvasElement.requestPointerLock();
  expect(document.pointerLockElement).toBeNull();
  await asked;
  await canvasElement.requestPointerLock();
  expect(changes).toEqual([true]);
  press('w');
  // Escape ends the lock and stays in the browser; the next one reaches the game.
  press('Escape');
  await Promise.resolve();
  expect(changes).toEqual([true, false]);
  expect(document.pointerLockElement).toBeNull();
  press('Escape');
  expect(keys).toEqual(['w', 'Escape']);
  await canvasElement.requestPointerLock();
  document.exitPointerLock();
  await Promise.resolve();
  expect(changes).toEqual([true, false, true, false]);
});

// 2026-12-30: "check saving and reloading" was a rule no command could follow.
it('opens the game again as the same player, in real time and on the fast clock', async () => {
  let current = { coins: 0, score: 0, left: false }, saved = 0, loads = 0, now = 0; const calls: string[] = [];
  const state = () => ({ coins: saved, score: current.score });
  Object.assign(page, { reload: async ({ waitUntil }: { waitUntil: string }) => { calls.push('reload ' + waitUntil); loads++; now = 0; current = { coins: saved, score: 0, left: false }; },
    addInitScript: async (script: string) => { scripts.push(script); if (script.startsWith('window.__pixoAhead')) calls.push(script); },
    keyboard: { down: async (name: string) => { calls.push('+' + name); current.score += 10; saved += 5; }, up: async (name: string) => { calls.push('-' + name); } },
    evaluate: async (code: string) => {
      if (code.includes('__pixoLeft = true')) { current.left = true; return { state: state(), ahead: 60_000 }; }
      if (code.includes('.ready()') || code.includes('document.readyState')) return !current.left;
      if (code.includes('.run(')) { now = Math.min(Number(/run\(([\d.]+)/.exec(code)![1]), now + 1000); return JSON.stringify({ now }); }
      if (code.includes('__pixoTimes.slice')) return [0, 16, 32];
      return code.includes('openpixoState') ? state() : null;
    } });
  const script = [{ key: 'd', down: true }, { wait: 100 }, { reload: true }, { capture: 'after' }];
  const reloads = [{ atMs: expect.any(Number), tookMs: expect.any(Number), still: 0, fields: [{ name: 'coins', opened: 0, before: 5, after: 5 }, { name: 'score', opened: 0, before: 10, after: 0 }] }];
  const played = await capture({ playtest: { durationMs: 300, script }, timeoutMs: 60_000 });
  expect(played).toMatchObject({ status: 'passed', playtest: { completed: true, reloads, fps: { samples: 4 } } });
  // The key is let go first, and nothing waits for a page that may never finish.
  expect(calls).toEqual(['+d', '-d', 'window.__pixoAhead = 60000;', 'reload commit']);
  calls.length = 0; saved = loads = 0; current = { coins: 0, score: 0, left: false };
  expect(await capture({ playtest: { fast: true, durationMs: 5000, script }, timeoutMs: 60_000 })).toMatchObject({ status: 'passed', playtest: { completed: true, played: true, reloads } });
  expect(calls).toEqual(['+d', '-d', 'window.__pixoAhead = 60000;', 'reload commit']);
});
