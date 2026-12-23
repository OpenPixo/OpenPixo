import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_FAST_CLOCK, gameFastStateFields, parseGamePlayerPath, runGameFastPlaytest, type GameFastHost } from '../src/api/game-fast-playtest.js';
import { gamePlaytestKeySupported, parseGamePlaytestRequest } from '../src/api/game-project.js';

// On 2026-12-23 an eight-minute game shipped that a player who stands still nearly wins, because a
// playtest ended after 30 real seconds and nobody had ever seen minute eight.
const viewport = { width: 1280, height: 720 };

/** A browser window that is just big enough for the clock: no frame ever comes on its own. */
function page(game: string) {
  const timers = { setTimeout, setInterval, clearTimeout };
  const window: Record<string, unknown> = {
    performance: { now: () => performance.now() }, Event, URL, console,
    document: { readyState: 'complete', querySelector: () => ({}), baseURI: 'http://127.0.0.1:5173/' },
    requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, reportError: (error: unknown) => { errors.push(String(error)); },
    setTimeout: timers.setTimeout, setInterval: timers.setInterval, clearTimeout: timers.clearTimeout, clearInterval: timers.clearTimeout,
    MessageChannel: class { port1: { onmessage?: () => void } = {}; port2 = { postMessage: () => { setImmediate(() => this.port1.onmessage?.()); } }; },
  };
  const errors: string[] = [];
  window.window = window;
  const context = createContext(window);
  runInContext(GAME_FAST_CLOCK, context);
  runInContext(game, context);
  return { errors, evaluate: async (code: string): Promise<unknown> => await runInContext(code, context) };
}

function host(evaluate: GameFastHost['evaluate'], extra: Partial<GameFastHost> = {}) {
  const sent: string[] = [], frames: Array<[number, string | undefined]> = [];
  const value: GameFastHost = { evaluate, delay: ms => new Promise(resolve => setTimeout(resolve, ms)), remainingMs: () => 60_000, at() {},
    key: async (name, down) => { sent.push((down ? '+' : '-') + name); await evaluate(`window.onKey?.(${JSON.stringify(name)}, ${down})`); },
    mouse: async (type, point) => { sent.push(`${type} ${point.join(',')}`); }, frame: async (atMs, label) => { frames.push([atMs, label]); }, ...extra };
  return { value, sent, frames };
}
const run = (input: unknown, value: GameFastHost) => runGameFastPlaytest(parseGamePlaytestRequest(input), value, { viewport, keySupported: gamePlaytestKeySupported });

const GAME = `
  let last = performance.now(), hero = 0, dir = 0; const began = last, day = Date.now();
  const s = window.s = { seconds: 0, frames: 0, ticks: 0, naps: 0, longest: 0 };
  requestAnimationFrame(function loop(t) { const dt = t - last; last = t; s.frames++; s.seconds += dt / 1000; s.longest = Math.max(s.longest, dt); hero += dir * dt / 1000; requestAnimationFrame(loop); });
  setInterval(() => { s.ticks++; }, 1000);
  (async () => { for (;;) { await new Promise(done => setTimeout(done, 500)); s.naps++; } })();
  window.onKey = (key, down) => { if (key === 'D') dir = down ? 1 : 0; };
  window.openpixoState = () => ({ ...s, hero, clock: performance.now() - began, date: Date.now() - day, made: new Date() - day, foes: [[1, 2], [3, 4]], phase: hero > 20 ? 'won' : 'play' });
`;

describe('a playtest on the fast clock', () => {
  it('plays eight minutes of frames, timers, promises and dates in a moment, for a player who does nothing', async () => {
    const { evaluate, errors } = page(GAME), { value, sent, frames } = host(evaluate), started = Date.now();
    const result = await run({ fast: true, durationMs: 480_000 }, value);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(result).toMatchObject({ completed: true, durationMs: 480_000, played: false });
    const end = result.states.at(-1)!.state;
    expect(end.seconds).toBeGreaterThan(479.9); // Plus the short real wait before the clock started.
    expect(end.seconds).toBeLessThan(483);
    expect(end.frames).toBeGreaterThan(28_700);
    expect(end.longest).toBeLessThan(1200); // The only long step is the real wait before the clock started.
    expect(end.ticks).toBeGreaterThanOrEqual(479);
    expect(end.naps).toBeGreaterThan(900);
    for (const clock of ['clock', 'date', 'made']) expect(Number(end[clock]) / 1000).toBeCloseTo(480, -1);
    expect(end).not.toHaveProperty('foes');
    expect(result.states).toHaveLength(12);
    expect(frames).toEqual([[0, undefined], ...[1, 2, 3, 4, 5].map(i => [expect.closeTo(i * 80_000, -2), undefined]), [480_000, 'final']]);
    expect(sent).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('runs the script in game time, then lets the player module play with real keys until it is done', async () => {
    const { evaluate } = page(GAME + `window.__playerForTest = (state, ms) => state.phase === 'won' ? { done: true } : { hold: ms > 5000 ? ['D'] : [], ...(state.hero === 0 && ms > 4000 && ms < 4100 ? { press: 'Enter' } : {}) };`);
    const loads: string[] = [];
    const { value, sent } = host(async code => {
      // Node has no dev server to import from, so hand the module over here.
      if (code.includes('.load(')) { loads.push(code); return ''; }
      return evaluate(code);
    });
    await evaluate(`window.__openpixoClock.ready()`);
    const result = await run({ fast: true, durationMs: 60_000, script: [{ key: 'Space', press: true }, { wait: 2000 }, { capture: 'title' }], player: 'checks/player.js' }, value);
    expect(loads[0]).toContain('"checks/player.js"');
    // Without its module nobody presses D; the script still ran in order.
    expect(sent).toEqual(['+Space', '-Space']);
    expect(result).toMatchObject({ completed: true, played: true, durationMs: 60_000 });
  });

  it('sends only what the player changed and stops when the player is done', async () => {
    const wishes: unknown[] = [{ hold: ['D'], done: false }, { hold: ['D', 'W'], click: [10, 20], done: false }, { hold: [], done: true }];
    let now = 0;
    const { value, sent } = host(async code => {
      if (code.includes('ready()')) return true;
      if (code.includes('.load(')) return '';
      if (code.includes('.state(')) return JSON.stringify({ hp: 3 });
      if (!code.includes('.run(')) return null;
      now += 40;
      return JSON.stringify({ now, ...(code.endsWith('true)') && wishes.length ? { wish: wishes.shift() } : {}) });
    });
    const result = await run({ fast: true, durationMs: 600_000, player: 'checks/player.js' }, value);
    expect(sent).toEqual(['+D', '+W', 'move 10,20', 'down 10,20', 'up 10,20', '-D', '-W']);
    expect(result.completed).toBe(true);
    expect(result.durationMs).toBeLessThan(1000);
    expect(result.states.at(-1)!.state).toEqual({ hp: 3 });
  });

  it.each([
    [{ wish: { hold: ['Jump'], done: false } }, /checks\/player\.js stopped at 0\.0 s: it asked for the key "Jump"/],
    [{ wish: { hold: [], click: [5000, 5], done: false } }, /pointed at \[5000,5\], outside the 1280x720 window/],
    [{ error: "Cannot read properties of null (reading 'x')" }, /checks\/player\.js stopped at 0\.0 s: Cannot read/],
  ])('says what is wrong with a player %#', async (reply, message) => {
    const { value } = host(async code => code.includes('ready()') ? true : code.includes('.load(') ? '' : code.includes('.run(') ? JSON.stringify({ now: 16, ...reply }) : null);
    await expect(run({ fast: true, durationMs: 60_000, player: 'checks/player.js' }, value)).rejects.toThrow(message);
  });

  it('hands back what it reached when the real time runs out', async () => {
    let now = 0, left = 7000;
    const { value } = host(async code => code.includes('ready()') ? true : code.includes('.state(') ? JSON.stringify({ wave: 4 })
      : code.includes('.run(') ? (left -= 250, JSON.stringify({ now: now += 5000 })) : null, { remainingMs: () => left });
    const result = await run({ fast: true, durationMs: 600_000 }, value);
    expect(result.completed).toBe(false);
    expect(result.durationMs).toBeGreaterThan(10_000);
    expect(result.durationMs).toBeLessThan(60_000);
    expect(result.states.at(-1)!.state).toEqual({ wave: 4 });
  });

  // A horde game answers with the place of every enemy; only a labelled check needs all of it.
  it('samples a game whose state is far bigger than a snapshot may be', async () => {
    const { evaluate } = page(`window.openpixoState = () => ({ hp: 12, note: 'x'.repeat(50000), foes: Array.from({ length: 4000 }, (_, i) => [i, i]), skip: undefined });`);
    const { value } = host(evaluate);
    const result = await run({ fast: true, durationMs: 5000 }, value);
    expect(result.states.at(-1)!.state).toEqual({ hp: 12, note: 'x'.repeat(80) });
    await expect(run({ fast: true, durationMs: 5000, script: [{ capture: 'end' }], assertions: [{ step: 'end', path: 'hp', op: 'gt', value: 1 }] }, value)).rejects.toThrow(/oversized/);
  });

  // Vite prepares its libraries on the first visit and then reloads the page.
  it('keeps waiting when the page reloads while it is still loading', async () => {
    let asked = 0;
    const { value } = host(async code => {
      if (code.includes('ready()')) { if (++asked === 2) throw new Error('Execution context was destroyed'); return asked > 3; }
      return code.includes('.run(') ? JSON.stringify({ now: 5000 }) : null;
    });
    await expect(run({ fast: true, durationMs: 5000 }, value)).resolves.toMatchObject({ completed: true });
    expect(asked).toBe(4);
  });

  it('carries on after the game reloads its page, without a key stuck down', async () => {
    let boots = 0, calls = 0;
    const { value, sent } = host(async code => {
      if (code.includes('ready()')) return true;
      if (code.includes('start()')) { boots++; return null; }
      if (!code.includes('.run(')) return null;
      if (++calls === 3) throw new Error('Execution context was destroyed');
      return JSON.stringify({ now: calls < 3 ? calls * 1000 : (calls - 3) * 1000 });
    });
    const result = await run({ fast: true, durationMs: 6000, script: [{ key: 'D', down: true }] }, value);
    expect(boots).toBe(2);
    expect(sent).toEqual(['+D', '-D']);
    expect(result).toMatchObject({ completed: true, durationMs: 6000 });
  });
});

describe('the fast request', () => {
  it('allows a whole round only on the fast clock', () => {
    expect(parseGamePlaytestRequest({ fast: true, durationMs: 480_000, script: [{ wait: 470_000 }] })).toMatchObject({ fast: true, durationMs: 480_000, captureIntervalMs: 80_000 });
    expect(() => parseGamePlaytestRequest({ durationMs: 480_000 })).toThrow();
    expect(() => parseGamePlaytestRequest({ fast: true, durationMs: 1_200_001 })).toThrow();
    expect(() => parseGamePlaytestRequest({ fast: 'yes' })).toThrow();
    expect(parseGamePlaytestRequest({ fast: false })).not.toHaveProperty('fast');
  });
  it('takes a player from inside the project and only with the fast clock', () => {
    expect(parseGamePlaytestRequest({ fast: true, player: '.\\checks\\player.ts' }).player).toBe('checks/player.ts');
    expect(() => parseGamePlaytestRequest({ player: 'checks/player.js' })).toThrow(/--fast/);
    for (const path of ['../player.js', '/etc/player.js', 'C:/x/player.js', 'https://example.org/p.js', 'checks/player.html', 'a/..b/../p.js', '.env.js', '', 7]) {
      expect(() => parseGamePlayerPath(path), String(path)).toThrow(/inside the project folder/);
    }
  });
  it('keeps the plain fields of a state and leaves out lists, long texts and odd names', () => {
    expect(gameFastStateFields({ hp: 12.3456, name: 'x'.repeat(200), won: false, boss: null, foes: [1], pos: { x: 1 }, 'a b': 1, bad: Infinity }))
      .toEqual({ hp: 12.35, name: 'x'.repeat(80), won: false, boss: null });
    expect(gameFastStateFields(null)).toEqual({});
  });
});
