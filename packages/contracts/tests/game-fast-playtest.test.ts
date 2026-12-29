import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { GAME_FAST_CLOCK, gameFastStateFields, parseGamePlayerPath, runGameFastPlaytest, type GameFastHost } from '../src/api/game-fast-playtest.js';
import { gamePlaytestKey, parseGamePlaytestRequest } from '../src/api/game-project.js';

// On 2026-12-23 an eight-minute game shipped that a player who stands still nearly wins, because a
// playtest ended after 30 real seconds and nobody had ever seen minute eight.
const viewport = { width: 1280, height: 720 };

/** A browser window that is just big enough for the clock. Its own frames, files and decoding take real time. */
function page(game: string) {
  const timers = { setTimeout, setInterval, clearTimeout };
  const later = <T>(ms: number, value: T) => new Promise<T>(done => setTimeout(() => done(value), ms));
  const window: Record<string, unknown> = {
    performance: { now: () => performance.now() }, real: () => performance.now(), Event, EventTarget, CustomEvent, URL, console,
    document: { readyState: 'complete', querySelector: () => ({}), baseURI: 'http://127.0.0.1:5173/' },
    // Any file arrives after the milliseconds in its name, for example "/300.png".
    fetch: (url: string) => later(Number(/\d+/.exec(url)?.[0] ?? 0), { ok: true }),
    BaseAudioContext: class { decodeAudioData(ms: number) { return later(ms, {}); } },
    HTMLImageElement: class {
      complete = true; heard: Array<() => void> = [];
      addEventListener(type: string, listener: () => void) { if (type === 'load') this.heard.push(listener); }
      set src(url: string) { this.complete = false; void later(Number(/\d+/.exec(url)?.[0] ?? 0), 0).then(() => { this.complete = true; for (const listener of this.heard) listener(); }); }
    },
    requestAnimationFrame: (callback: (time: number) => void) => { setTimeout(() => callback(performance.now()), 16); return 0; },
    cancelAnimationFrame: () => {}, reportError: (error: unknown) => { errors.push(String(error)); },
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
/** Game time from the start of the clock to a moment, straight from the page. */
const advance = async (evaluate: GameFastHost['evaluate'], ms: number, playing = false, hold: string[] = []): Promise<{ now: number; wish?: unknown }> => {
  for (;;) {
    const reply = JSON.parse(String(await evaluate(`window.__openpixoClock.run(${ms}, 250, ${playing}, ${JSON.stringify({ hold, at: null })}, 0)`))) as { now: number; wish?: unknown };
    if (reply.now >= ms - 0.5 || reply.wish) return reply;
  }
};
const run = (input: unknown, value: GameFastHost) => runGameFastPlaytest(parseGamePlaytestRequest(input), value, { viewport, keyName: gamePlaytestKey });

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

  it('says when one moment of the game takes so long that a player sees it hang', async () => {
    // 堕天, 2026-12-29: every return to the town took three quarters of a second, and no replay said so.
    const { evaluate } = page(GAME + `
      const busy = ms => { const end = window.real() + ms; while (window.real() < end); };
      setTimeout(() => busy(300), 4000);
      setTimeout(async () => { await null; busy(260); }, 8000);
      setTimeout(() => busy(60), 6000);
      setTimeout(() => busy(400), 300);`);
    const { value } = host(evaluate);
    const result = await run({ fast: true, durationMs: 10_000 }, value);
    // The game's clock starts once the page is loaded, a moment after these timers were set.
    const [first, second] = result.freezes!;
    expect(result.freezes).toHaveLength(2);
    expect(first!.atMs).toBeGreaterThan(2500);
    expect(second!.atMs - first!.atMs).toBeCloseTo(4000, -2);
    expect(first!.ms).toBeGreaterThanOrEqual(290);
    const calm = await run({ fast: true, durationMs: 5000 }, host(page(GAME).evaluate).value);
    expect(calm.freezes).toEqual([]);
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
      return JSON.stringify({ now, ...(code.includes(', true, ') && wishes.length ? { wish: wishes.shift() } : {}) });
    });
    const result = await run({ fast: true, durationMs: 600_000, player: 'checks/player.js' }, value);
    expect(sent).toEqual(['+D', '+W', 'move 10,20', 'down 10,20', 'up 10,20', '-D', '-W']);
    expect(result.completed).toBe(true);
    expect(result.durationMs).toBeLessThan(1000);
    expect(result.states.at(-1)!.state).toEqual({ hp: 3 });
  });

  // A player that saw the busiest fight of an eight-minute round could not show it: the next picture came 40 seconds later.
  it('films the moment its player picks, once, and goes on playing while it films', async () => {
    const { evaluate } = page(GAME);
    let wished = 0;
    const { value, sent, frames } = host(async code => {
      if (code.includes('.load(')) return '';
      const reply = await evaluate(code);
      if (code.includes('start()')) await evaluate(`window.__openpixoClock.play((state, ms) => ({ hold: ['D'], done: ms > 60000, ...(state.hero > 30 ? { burst: 'crowd', seconds: 2, zoom: 3 } : {}) }))`);
      if (code.includes('.run(') && String(reply).includes('"burst"')) wished++;
      return reply;
    });
    const result = await run({ fast: true, durationMs: 300_000, player: 'checks/player.js', script: [{ burst: 'start' }] }, value);
    const film = frames.filter(([, label]) => label?.startsWith('crowd#')).map(([at]) => at);
    expect(result).toMatchObject({ completed: true, bursts: [{ burst: 'crowd', seconds: 2, zoom: 3 }] });
    expect(film).toHaveLength(12);
    expect(film[0]).toBeGreaterThanOrEqual(30_000);
    expect(film.at(-1)! - film[0]!).toBeGreaterThan(1900);
    expect(film.at(-1)! - film[0]!).toBeLessThan(2300);
    expect(frames.filter(([, label]) => label?.startsWith('start#'))).toHaveLength(12);
    expect(sent).toEqual(['+D', '-D']);
    // It answers the same for thirty seconds, and the page is stopped for it only once.
    expect(wished).toBe(1);
  });

  it('presses the right button for a player who asks for it', async () => {
    const pressed: unknown[] = [];
    const wishes: unknown[] = [{ hold: [], click: [10, 20], button: 'right', done: false }, { hold: [], done: true }];
    let now = 0;
    const { value } = host(async code => {
      if (code.includes('ready()')) return true;
      if (!code.includes('.run(')) return code.includes('.load(') ? '' : null;
      now += 40;
      return JSON.stringify({ now, ...(code.includes(', true, ') && wishes.length ? { wish: wishes.shift() } : {}) });
    }, { mouse: async (type, point, button) => { pressed.push([type, point, button]); } });
    await run({ fast: true, durationMs: 60_000, player: 'checks/player.js' }, value);
    expect(pressed).toContainEqual(['down', [10, 20], 'right']);
    expect(pressed).toContainEqual(['up', [10, 20], 'right']);
  });

  it.each([
    [{ wish: { hold: [], burst: 'crowd', seconds: 90, done: false } }, /checks\/player\.js stopped at 0\.0 s: .*"seconds" from/],
    [{ wish: { hold: ['Jump'], done: false } }, /checks\/player\.js stopped at 0\.0 s: it asked for the key "Jump"/],
    [{ wish: { hold: [], click: [5000, 5], done: false } }, /pointed at \[5000,5\], outside the 1280x720 window/],
    [{ error: "Cannot read properties of null (reading 'x')" }, /checks\/player\.js stopped at 0\.0 s: Cannot read/],
  ])('says what is wrong with a player %#', async (reply, message) => {
    const { value, frames } = host(async code => code.includes('ready()') ? true : code.includes('.load(') ? '' : code.includes('.run(') ? JSON.stringify({ now: 16, ...reply }) : null);
    const result = await run({ fast: true, durationMs: 60_000, player: 'checks/player.js' }, value);
    expect(result).toMatchObject({ completed: false, problem: expect.stringMatching(message) });
    expect(frames).toEqual([[0, undefined], [16, 'final']]);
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
    expect(await run({ fast: true, durationMs: 5000, script: [{ capture: 'end' }], assertions: [{ step: 'end', path: 'hp', op: 'gt', value: 1 }] }, value))
      .toMatchObject({ completed: false, problem: expect.stringMatching(/oversized/) });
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

// An independent review on 2026-12-23 found rounds that the first version reported as complete although
// they had gone wrong, and runs that lost every picture to one error.
describe('what a real game does to the fast clock', () => {
  const started = (game: string) => { const window = page(game); return window.evaluate('window.__openpixoClock.start()').then(() => window); };

  it.each([
    ['a file', `await fetch('/400.png')`],
    ['a picture', `await new Promise(done => { const image = new HTMLImageElement(); image.addEventListener('load', done); image.src = '/400.png'; })`],
    ['decoding', `await new BaseAudioContext().decodeAudioData(400)`],
  ])('keeps real time while a scene waits for %s, so its round is not used up', async (_name, wait) => {
    const { evaluate } = await started(`
      let phase = 'title'; const state = () => ({ phase, at: performance.now() - began }); const began = performance.now(); let playing = 0;
      window.openpixoState = state;
      window.onKey = async (key, down) => { if (!down) return; phase = 'loading'; delete window.openpixoState; ${wait}; phase = 'play'; playing = performance.now() - began; window.openpixoState = () => ({ ...state(), playing }); };`);
    await evaluate(`void window.onKey('Enter', true)`); // Not awaited: the scene loads while the clock runs.
    await advance(evaluate, 20_000);
    const { phase, playing } = JSON.parse(String(await evaluate('window.__openpixoClock.state(false)')));
    expect(phase).toBe('play');
    expect(playing).toBeLessThan(900); // It was 11,000 and more: the clock raced on while nothing could happen.
  });

  it('does not start the round while the first screen is still decoding', async () => {
    const { evaluate } = page(`window.openpixoState = () => ({ ready: !!window.done }); new BaseAudioContext().decodeAudioData(1500).then(() => { window.done = true; });`);
    const { value } = host(evaluate);
    expect((await run({ fast: true, durationMs: 2000, script: [{ capture: 'title' }] }, value)).states[0]!.state).toEqual({ ready: true });
  });

  it('goes on when a file never arrives', async () => {
    const { evaluate } = await started(`window.fetch('/99999999.png'); window.openpixoState = () => ({ at: performance.now() });`);
    // Real time for ten seconds, then fast again. Here the ten seconds are over at once.
    const real = performance.now.bind(performance), late = real();
    performance.now = () => real() + (real() - late > 60 ? 11_000 : 0);
    try { const begun = Date.now(); await advance(evaluate, 60_000); expect(Date.now() - begun).toBeLessThan(8000); } finally { performance.now = real; }
  });

  it.each([
    ['a frame', `requestAnimationFrame(think)`], ['a timer', `setTimeout(think, 20)`],
    ['a promise', `(async () => { await new Promise(done => setTimeout(done, 20)); think(); })()`], ['a key', `window.onKey = think`],
  ])('ends a search with a time limit that runs in %s', async (_name, begin) => {
    const { evaluate } = await started(`let turns = 0;
      function think() { for (const clock of [() => performance.now(), () => Date.now(), () => +new Date()]) { const until = clock() + 40; while (clock() < until) turns++; } }
      ${begin}; window.openpixoState = () => ({ turns });`);
    await evaluate(`window.onKey?.('Enter', true)`);
    await advance(evaluate, 500);
    expect(JSON.parse(String(await evaluate('window.__openpixoClock.state(false)'))).turns).toBeGreaterThan(100);
  }, 10_000);

  it('runs timers and what waits for them in the order of a browser', async () => {
    const { evaluate } = await started(`
      const sleep = ms => new Promise(done => setTimeout(done, ms)); let cancelled = false, order = [], naps = 0, spins = 0, ticks = 0;
      (async () => { await sleep(3); cancelled = true; order.push('first'); })(); setTimeout(() => order.push(cancelled ? 'skipped' : 'fired'), 12);
      (async () => { for (;;) { await sleep(20); naps++; } })(); (function spin() { spins++; setTimeout(spin, 0); })(); setInterval(() => { ticks++; }, 0);
      window.openpixoState = () => ({ order: order.join(' '), naps, spins, ticks });`);
    await advance(evaluate, 10_000);
    const state = JSON.parse(String(await evaluate('window.__openpixoClock.state(false)')));
    expect(state.order).toBe('first skipped');
    expect(state.naps).toBeGreaterThan(490);
    expect(state.naps).toBeLessThanOrEqual(500);
    // A browser keeps a chain of timers 4 ms apart. The clock ran such a chain 5,000 times in every frame.
    for (const count of [state.spins, state.ticks]) { expect(count).toBeGreaterThan(2000); expect(count).toBeLessThan(2700); }
  });

  it('refuses to drive a page that was loaded again, so the round is set up anew', async () => {
    const { evaluate } = page(`window.openpixoState = () => ({ hp: 3 });`);
    await expect(evaluate(`window.__openpixoClock.run(1000, 250, false, {"hold":[],"at":null}, 0)`)).rejects.toThrow(/loaded again/);
  });

  it('notices a page that was loaded again while a picture was taken', async () => {
    let current = page(GAME), boots = 0;
    const { value } = host(async code => { if (code.includes('start()')) boots++; return current.evaluate(code); });
    const frame = value.frame; value.frame = async (atMs, label) => { if (label === 'restart') current = page(GAME); await frame(atMs, label); };
    const result = await run({ fast: true, durationMs: 60_000, script: [{ wait: 30_000 }, { capture: 'restart' }] }, value);
    expect(boots).toBe(2);
    expect(result).toMatchObject({ completed: true, durationMs: 60_000 });
    // Both clocks of the new page counted the second half and nothing else.
    const end = result.states.at(-1)!.state;
    expect(end.seconds).toBeGreaterThan(29);
    expect(end.seconds).toBeLessThan(33);
    expect(Number(end.clock) / 1000).toBeCloseTo(Number(end.seconds), 0);
  });

  it('keeps the round when the state hook breaks for a while, and says so in the states', async () => {
    const { evaluate } = page(`const began = performance.now(); let hero = { hp: 9 }; window.openpixoState = () => { const at = (performance.now() - began) / 1000; if (at > 20 && at < 40) hero = null; else hero = { hp: 9 }; return { hp: hero.hp }; };`);
    const { value, frames } = host(evaluate);
    const result = await run({ fast: true, durationMs: 60_000 }, value);
    expect(result).toMatchObject({ completed: true });
    expect(frames.length).toBeGreaterThan(4);
    expect(result.states.find(({ atMs }) => atMs === 30_000)!.state.openpixoState).toMatch(/^failed: Cannot read properties of null/);
    expect(result.states.at(-1)!.state).toEqual({ hp: 9 });
  });

  it('hands back the pictures and states when the player breaks in the middle', async () => {
    let now = 0;
    const { value, frames } = host(async code => code.includes('ready()') ? true : code.includes('.load(') ? '' : code.includes('.state(') ? JSON.stringify({ wave: 2 })
      : code.includes('.run(') ? JSON.stringify((now += 1000) > 30_000 ? { now, error: 'boss is undefined' } : { now }) : null);
    const result = await run({ fast: true, durationMs: 60_000, player: 'checks/player.js' }, value);
    expect(result).toMatchObject({ completed: false, problem: 'The player checks/player.js stopped at 31.0 s: boss is undefined.' });
    expect(frames.map(([atMs]) => atMs)).toEqual([0, 10_000, 20_000, 30_000, 31_000]);
    expect(result.states).toHaveLength(7);
  });

  it('gives a player an empty state while the game has none, instead of null', async () => {
    const { evaluate } = await started(`window.seen = [];`);
    await evaluate(`window.__openpixoClock.play((state, ms) => { window.seen.push(state.phase === undefined, ms); return {}; })`);
    await advance(evaluate, 250, true);
    expect(await evaluate('JSON.stringify(window.seen.slice(0, 2))')).toBe('[true,0]');
  });

  it('says that the game hangs and keeps what it saw before', async () => {
    let calls = 0;
    const { value, frames } = host(code => code.includes('ready()') ? Promise.resolve(true) : code.includes('.run(')
      ? ++calls > 12 ? new Promise(() => {}) : Promise.resolve(JSON.stringify({ now: calls * 1000 })) : Promise.resolve(null), { delay: () => new Promise(resolve => setTimeout(resolve, 1)) });
    const result = await run({ fast: true, durationMs: 60_000 }, value);
    expect(result).toMatchObject({ completed: false, durationMs: 12_000, problem: expect.stringMatching(/stopped answering at 12\.0 s/) });
    expect(frames).toEqual([[0, undefined], [10_000, undefined]]);
  });

  it('presses a held key again after a press of the same key, and lets go of a key the script left down', async () => {
    const { evaluate } = page(GAME), wishes: unknown[] = [{ hold: ['D', 'Space'], press: 'Space', done: false }];
    const seen: string[] = [];
    const { value, sent } = host(async code => {
      if (code.includes('.load(')) return '';
      if (!code.includes('.run(') || !code.includes(', true, ')) return evaluate(code);
      const { hold } = JSON.parse(/\{.*\}/.exec(code)![0]) as { hold: string[] }; seen.push(hold.join('+'));
      const answer = JSON.parse(String(await evaluate(code)));
      const wish = wishes.shift() ?? (hold.join('+') === 'D+Space' ? undefined : { hold: ['D', 'Space'], done: false });
      return JSON.stringify({ ...answer, ...(wish ? { wish } : {}) });
    });
    await run({ fast: true, durationMs: 5000, script: [{ key: 'W', down: true }], player: 'checks/player.js' }, value);
    expect(seen[0]).toBe('W');
    expect(sent.slice(0, 7)).toEqual(['+W', '-W', '+D', '+Space', '+Space', '-Space', '+Space']);
    expect(seen.at(-1)).toBe('D+Space');
  });

  it('tells the player only of a change: a mouse that already points there is left alone', async () => {
    const { evaluate } = await started(`window.openpixoState = () => ({});`);
    await evaluate(`window.__openpixoClock.play(() => ({ move: [10, 20] }))`);
    expect(JSON.parse(String(await evaluate(`window.__openpixoClock.run(500, 250, true, {"hold":[],"at":[10,20]}, 0)`)))).not.toHaveProperty('wish');
    expect(JSON.parse(String(await evaluate(`window.__openpixoClock.run(900, 250, true, {"hold":[],"at":[10,21]}, 0)`)))).toMatchObject({ wish: { move: [10, 20] } });
  });

  it('points the mouse again on a page that was loaded again', async () => {
    let current = page(GAME); const { value, sent } = host(async code => {
      if (code.includes('.load(')) return '';
      if (code.includes('start()')) { const answer = await current.evaluate(code); await current.evaluate(`window.__openpixoClock.play(() => ({ move: [10, 20] }))`); return answer; }
      return current.evaluate(code);
    });
    const frame = value.frame; let reloaded = false;
    value.frame = async (atMs, label) => { if (atMs === 10_000 && !reloaded) { reloaded = true; current = page(GAME); } await frame(atMs, label); };
    await run({ fast: true, durationMs: 60_000, player: 'checks/player.js' }, value);
    expect(sent.filter(entry => /10,20/.test(entry))).toHaveLength(2);
  });

  it('does not blame the game when only the time for the last picture ran out', async () => {
    let left = 20_000;
    const { value, frames } = host(async code => {
      if (code.includes('.run(')) { left -= left <= 6000 ? 4000 : 1000; return JSON.stringify({ now: (20_000 - left) * 10 }); }
      return code.includes('ready()') ? true : null;
    }, { remainingMs: () => left });
    const frame = value.frame; value.frame = async (atMs, label) => { left -= 4000; await frame(atMs, label); };
    const result = await run({ fast: true, durationMs: 1_200_000, captureIntervalMs: 100_000 }, value);
    expect(result).toMatchObject({ completed: false });
    expect(result).not.toHaveProperty('problem');
    expect(frames.length).toBeGreaterThan(1);
  });

  it('gives console messages the second they were written in, and pictures the moment they show', async () => {
    const { evaluate } = page(GAME), order: string[] = [], at: number[] = [];
    const { value } = host(async code => { if (code.includes('painted()')) order.push('drawn'); return evaluate(code); }, { at: ms => { at.push(ms); } });
    const frame = value.frame; value.frame = async (atMs, label) => { order.push('picture'); await frame(atMs, label); };
    await run({ fast: true, durationMs: 60_000 }, value);
    expect(Math.max(...at.map((ms, i) => ms - (at[i - 1] ?? 0)))).toBeLessThanOrEqual(1100);
    expect(order).toEqual(Array.from({ length: order.length / 2 }, () => ['drawn', 'picture']).flat());
  });

  // On 2026-12-25 a 3D game that promised 30 minutes got through 5 of them before the time for one
  // playtest ran out, so its agent judged the game by a model of its own that always won.
  describe('in a three.js game', () => {
    const THREE = GAME + `
      const s3 = window.s3 = { renders: 0, moved: 0, baked: 0, shown: 0 }; let target = null;
      const renderer = window.renderer = { getRenderTarget: () => target, render() { s3.renders++; if (target) s3.baked++; else s3.shown = s.frames; } };
      window.__THREE_DEVTOOLS__?.dispatchEvent(new CustomEvent('observe', { detail: { isScene: true } }));
      window.__THREE_DEVTOOLS__?.dispatchEvent(new CustomEvent('observe', { detail: renderer }));
      const scene = { matrixWorldAutoUpdate: true, updateMatrixWorld() { s3.moved++; } }, camera = { parent: null, matrixWorldAutoUpdate: true, updateMatrixWorld() { s3.moved++; } };
      requestAnimationFrame(function draw() { renderer.render(scene, camera); if (s.frames % 600 === 0) { target = {}; renderer.render(scene, camera); target = null; } requestAnimationFrame(draw); });
      window.openpixoState = () => ({ ...s, ...s3 });`;
    const lag = (evaluate: GameFastHost['evaluate']) => evaluate('s.frames - s3.shown');

    it('renders only the frames before a picture, and every picture shows its own moment', async () => {
      const { evaluate, errors } = page(THREE), lags: unknown[] = [];
      const { value } = host(evaluate, { frame: async () => { lags.push(await lag(evaluate)); } });
      const result = await run({ fast: true, durationMs: 600_000, script: [{ wait: 20_000 }, { capture: 'title' }] }, value);
      const end = result.states.at(-1)!.state;
      expect(end.frames).toBeGreaterThan(35_900);
      expect(Number(end.renders)).toBeLessThan(400);
      expect(end.baked).toBeGreaterThanOrEqual(59); // A picture drawn once for later use is never left out.
      expect(end.moved).toBeGreaterThan(70_000); // Aiming and collisions read these places.
      expect(lags).toHaveLength(8);
      for (const frames of lags) expect(frames).toBeLessThanOrEqual(1);
      expect(errors).toEqual([]);
    });

    it('shows the last moment when the player ends the round', async () => {
      const { evaluate } = page(THREE), lags: unknown[] = [];
      await evaluate(`window.__openpixoClock.play(state => ({ done: state.frames > 3000 }))`);
      const { value } = host(async code => code.includes('.load(') ? '' : evaluate(code), { frame: async () => { lags.push(await lag(evaluate)); } });
      const result = await run({ fast: true, durationMs: 600_000, player: 'checks/player.js' }, value);
      expect(result.completed).toBe(true);
      expect(Number(result.states.at(-1)!.state.renders)).toBeLessThan(60);
      expect(lags.at(-1)).toBeLessThanOrEqual(1);
    });

    it('draws a scene that is only rendered when something changes', async () => {
      const { evaluate } = page(GAME + `
        let shown = 0, wanted = 0; const renderer = { getRenderTarget: () => null, render() { shown = wanted; } };
        window.__THREE_DEVTOOLS__?.dispatchEvent(new CustomEvent('observe', { detail: renderer }));
        setTimeout(() => { wanted = 7; requestAnimationFrame(() => renderer.render({}, { parent: null })); }, 5000);
        window.seen = () => shown;`), seen: unknown[] = [];
      const { value } = host(evaluate, { frame: async () => { seen.push(await evaluate('seen()')); } });
      await run({ fast: true, durationMs: 60_000 }, value);
      expect(seen).toEqual([0, 7, 7, 7, 7, 7, 7]);
    });
  });
});

describe('the fast request', () => {
  it('allows a whole round only on the fast clock', () => {
    expect(parseGamePlaytestRequest({ fast: true, durationMs: 480_000, script: [{ wait: 470_000 }] })).toMatchObject({ fast: true, durationMs: 480_000, captureIntervalMs: 80_000 });
    expect(() => parseGamePlaytestRequest({ durationMs: 480_000 })).toThrow();
    expect(() => parseGamePlaytestRequest({ fast: true, durationMs: 3_600_001 })).toThrow(/one hour/);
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
