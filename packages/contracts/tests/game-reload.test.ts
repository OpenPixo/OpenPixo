import { describe, expect, it } from 'vitest';
import { checkedGameReloads, evaluateGameAssertions, GAME_HEARD_FLAGS, GAME_RELOAD, GAME_RELOAD_STATE, gameReloadLines, GameReloads, GameListener, GameLooker, parseGamePlaytestRequest, type GamePlaytestReload } from '../src/index.js';
import { host, page, run } from './fast-page-fixture.js';

// 2026-12-30: "check saving and reloading" was a rule no command could follow. Two builds wrote a browser script of their
// own for it, and stood still for half an hour until somebody allowed it.

/** Keeps its coins and its volume, and forgets the running round. */
const GAME = `
  let phase = 'title', score = 0, coins = Number(localStorage.coins ?? 0), volume = Number(localStorage.volume ?? 1); const day = Date.now(), savedAt = Number(localStorage.at ?? 0);
  window.onKey = (key, down) => { if (!down) return; if (key === 'Enter') phase = 'play'; if (key === 'M') localStorage.volume = volume = 0.3;
    if (key === 'Space') { score += 10; coins += 5; localStorage.coins = coins; localStorage.at = Date.now(); } };
  requestAnimationFrame(function loop() { requestAnimationFrame(loop); });
  window.openpixoState = () => ({ phase, score, coins, settings: { volume, music: true }, away: savedAt ? day - savedAt : 0, foes: [[1, 2]] });`;

/** A browser that opens the game again. Only what it saved outlives the page. */
function browser(game = GAME, next: { game?: string; extra?: Record<string, unknown> } = {}) {
  const localStorage: Record<string, unknown> = {}, opened: string[] = [];
  let current = page(game, 16, { localStorage });
  return { opened, evaluate: (code: string) => current.evaluate(code),
    reload: async (before: string) => { opened.push(before); current = page(`${before};${next.game ?? game}`, 16, { localStorage, ...next.extra }); } };
}
const SCRIPT = [{ key: 'Enter', press: true }, { key: 'M', press: true }, { key: 'Space', press: true }, { wait: 2000 }, { capture: 'before' }, { reload: true }, { capture: 'after' }, { key: 'Enter', press: true }, { wait: 500 }];

describe('the step that closes the game and opens it again', () => {
  it('is a step like the others, as often as anybody needs it', () => {
    expect(parseGamePlaytestRequest({ script: SCRIPT }).script[5]).toEqual({ reload: true });
    for (const reload of [false, 1, 'yes', null]) expect(() => parseGamePlaytestRequest({ script: [{ reload }] })).toThrow(/\{"reload":true\}/);
    expect(() => parseGamePlaytestRequest({ script: [{ reload: true, wait: 5 }] })).toThrow();
    expect(() => parseGamePlaytestRequest({ script: [{ mouseDown: [1, 1] }, { reload: true }, { mouseUp: [1, 1] }] })).toThrow(/left button is still down/);
    expect(() => parseGamePlaytestRequest({ script: [{ mouseDown: [1, 1], button: 'right' }, { reload: true }] })).toThrow(/right button is still down/);
    const often = Array.from({ length: GAME_RELOAD.perPlaytest }, () => ({ reload: true }));
    expect(parseGamePlaytestRequest({ script: often }).script).toHaveLength(often.length);
    expect(() => parseGamePlaytestRequest({ script: [...often, { reload: true }] })).toThrow(/up to 5 times/);
  });

  it('goes on as the same player: what was saved is there, and the running round is gone', async () => {
    const game = browser(), { value, sent, frames } = host(game.evaluate, { reload: game.reload });
    const assertions = [{ step: 'after', path: 'coins', op: 'same', from: 'before' }, { step: 'after', path: 'settings.volume', op: 'eq', value: 0.3 }, { step: 'after', path: 'score', op: 'eq', value: 0 }] as const;
    const result = await run({ fast: true, durationMs: 5000, script: SCRIPT, assertions }, value);
    expect(result).toMatchObject({ completed: true, durationMs: 5000, played: true });
    expect(game.opened).toHaveLength(1);
    expect(evaluateGameAssertions(result.snapshots, [...assertions]).ok).toBe(true);
    // It takes no time of the round, and the script goes on in the new page.
    const [before, after] = ['before', 'after'].map(name => frames.find(([, label]) => label === name)![0]);
    expect(after).toBe(before);
    expect(sent.at(-1)).toBe('-Enter');
    expect(result.states.at(-1)!.state).toMatchObject({ phase: 'play', score: 0, coins: 5 });
    expect(result.reloads).toEqual([{ atMs: before, tookMs: expect.any(Number), still: 2, fields: [
      { name: 'coins', opened: 0, before: 5, after: 5 }, { name: 'settings.volume', opened: 1, before: 0.3, after: 0.3 },
      { name: 'phase', opened: 'title', before: 'play', after: 'title' }, { name: 'score', opened: 0, before: 10, after: 0 },
      expect.objectContaining({ name: 'away', opened: 0, before: 0 })] }]);
    expect(result).not.toHaveProperty('problem');
  });

  it('lets the date run on, so that a save does not lie in the future', async () => {
    const game = browser(), { value } = host(game.evaluate, { reload: game.reload });
    const result = await run({ fast: true, durationMs: 400_000, script: [{ key: 'Space', press: true }, { wait: 300_000 }, { reload: true }, { capture: 'after' }] }, value);
    const away = Number(result.states.at(-1)!.state.away);
    expect(away).toBeGreaterThan(299_000);
    expect(away).toBeLessThan(306_000);
  });

  it('says so when the game does not come back, and keeps what was seen before', async () => {
    // Its files never arrive, its server does not answer at all, or it refuses.
    const loading = browser(GAME, { extra: { document: { readyState: 'loading', querySelector: () => null, baseURI: 'http://127.0.0.1:5173/' } } }), silent = browser(), refused = browser();
    for (const [game, reload, why] of [[loading, loading.reload, 'It had not finished loading after 25 s.'], [silent, () => new Promise<void>(() => {}), 'It had not finished loading after 25 s.'],
      [refused, async () => { throw new Error('net::ERR_CONNECTION_REFUSED'); }, 'net::ERR_CONNECTION_REFUSED']] as const) {
      const { value, frames } = host(game.evaluate, { reload });
      // Once the round has begun, a tenth of a second of waiting for a page is over at once.
      const wait = value.delay; let begun = false; value.at = () => { begun = true; }; value.delay = ms => begun && ms === 100 ? new Promise(resolve => { setImmediate(resolve); }) : wait(ms);
      const result = await run({ fast: true, durationMs: 5000, script: SCRIPT }, value);
      expect(result).toMatchObject({ completed: false, played: true, problem: expect.stringMatching(/^The game did not come back after the reload at 2\.\d s\./) });
      expect(result.problem).toContain(why);
      expect(frames.map(([, label]) => label)).toEqual(expect.arrayContaining(['before', 'final']));
      expect(frames.map(([, label]) => label)).not.toContain('after');
      expect(result).not.toHaveProperty('reloads');
    }
  });

  it('does not count what a game does while it opens as a moment in which it hangs', async () => {
    const heavy = `${GAME}; requestAnimationFrame(() => setTimeout(() => { const end = window.real() + 300; while (window.real() < end); }, 1200));`;
    const game = browser(heavy), { value } = host(game.evaluate, { reload: game.reload });
    const result = await run({ fast: true, durationMs: 6000, script: [{ wait: 3000 }, { reload: true }] }, value);
    expect(result).toMatchObject({ completed: true, freezes: [] });
  });

  it('takes the first state each page shows, also of a game that says nothing before its round begins', async () => {
    const game = browser(`setTimeout(() => { ${GAME} }, 120);`), { value } = host(game.evaluate, { reload: game.reload }), reloader = new GameReloads(value);
    const play = async (key: string) => { await value.delay(300); await game.evaluate(`window.onKey('${key}', true)`); }, open = { ready: async () => true };
    const coins = { name: 'coins', opened: 0, before: 5, after: 5 }, phase = { name: 'phase', opened: 'title', before: 'play', after: 'title' };
    await reloader.begin(); await play('Enter'); await play('Space');
    await reloader.again(5000, open);
    expect(reloader.all).toEqual([{ atMs: 5000, tookMs: expect.any(Number), still: 0, fields: expect.not.arrayContaining([coins]) }]);
    await play('Enter'); await reloader.again(8000, open);
    expect(reloader.all[0]!.fields).toEqual(expect.arrayContaining([coins, phase]));
    await value.delay(300); await reloader.end();
    // The coins were there from the start this time, so they are no news.
    expect(reloader.all[1]).toMatchObject({ atMs: 8000, fields: [phase, expect.objectContaining({ name: 'away' })] });
    expect(reloader.all).toHaveLength(2);
  });

  it('is also there for a player, once', async () => {
    const game = browser(); let boots = 0;
    const { value } = host(async code => {
      if (code.includes('.load(')) { boots++; await game.evaluate(`window.__openpixoClock.play(state => state.phase === 'title' && !state.coins ? { press: 'Enter' } : state.coins ? { reload: true, done: state.coins > 5 } : { press: 'Space' })`); return ''; }
      return game.evaluate(code);
    }, { reload: game.reload });
    const result = await run({ fast: true, durationMs: 20_000, player: 'checks/player.js' }, value);
    expect(boots).toBe(2);
    expect(result).toMatchObject({ completed: true, reloads: [{ fields: expect.arrayContaining([{ name: 'coins', opened: 0, before: 5, after: 5 }]) }] });
    expect(result).not.toHaveProperty('problem');
  });
});

describe('what is told of it', () => {
  const field = (name: string, opened?: unknown, before?: unknown, after?: unknown) => ({ name, ...(opened === undefined ? {} : { opened }), ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) }) as GamePlaytestReload['fields'][number];
  const one = (fields: GamePlaytestReload['fields'], still = 2): GamePlaytestReload => ({ atMs: 12_400, tookMs: 1640, fields, still });

  it('is what is still there, what began anew and what is different', () => {
    expect(gameReloadLines([one([field('coins', 0, 12, 12), field('phase', 'title', 'play', 'title'), field('score', 0, 40, 0), field('time', 0, 12.4, 0.2), field('wave', undefined, 3, undefined)])])).toEqual([
      'Closed at 12.4 s and opened again as the same player, there after 1.6 s. Still as the player left it: coins 12 (0 when the game opened). Back to how the game opened: phase "play" -> "title", score 40 -> 0. Different: time 12.4 -> 0.2. Not in the state of the screen it opens with, so compare on one that has it: wave.']);
    expect(gameReloadLines([one([field('score', 0, 40, 0)])])[0]).toContain('Nothing that had changed was still there. Back to');
  });
  it('says when there is nothing to compare', () => {
    expect(gameReloadLines([one([])])[0]).toContain('No plain field of openpixoState() had changed before it, so this shows nothing about saving.');
    expect(gameReloadLines([one([], 0)])[0]).toContain('The game has no openpixoState(), so only the pictures show what came back.');
    expect(gameReloadLines([one([field('coins', 0, 12), field('phase', 'title', 'play')], 0)])[0]).toContain('openpixoState() was not there again.');
    expect(gameReloadLines([])).toEqual([]);
  });
  it('is copied field by field from a report', () => {
    const good = [one([field('coins', 0, 12, 12), field('wave', undefined, 3)])];
    expect(checkedGameReloads(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(checkedGameReloads([{ ...good[0], more: 1 }])).toEqual(good);
    for (const wrong of [{}, 'x', Array.from({ length: 9 }, () => good[0]), [{ ...good[0], atMs: -1 }], [{ ...good[0], tookMs: 'x' }], [{ ...good[0], still: 0.5 }], [{ ...good[0], fields: [{ name: 'a\nb' }] }], [{ ...good[0], fields: [{ name: 'a', before: { x: 1 } }] }], [null]]) expect(checkedGameReloads(wrong)).toBeNull();
  });
});

describe('the state it compares', () => {
  const fieldsOf = (state: string) => page(`window.openpixoState = () => (${state});`).evaluate(GAME_RELOAD_STATE) as Promise<Record<string, unknown>>;
  it('has the plain fields of what lies deeper, too, and lists by what is in them', async () => {
    expect(await fieldsOf(`{ hp: 3.14159, name: 'x'.repeat(200), none: null, hero: { pos: { x: 1 }, items: ['key', 'map'] }, foes: [{ hp: 1 }, { hp: 2 }], bad: NaN, f() {} }`)).toEqual({
      hp: 3.14, name: 'x'.repeat(80), none: null, 'hero.items': '["key","map"]', 'foes.length': 2, 'hero.pos.x': 1 });
    expect(await fieldsOf(`(() => { throw new Error('no hero'); })()`)).toEqual({ openpixoState: 'failed: no hero' });
    expect(Object.keys(await fieldsOf(`Object.fromEntries(Array.from({ length: 500 }, (_, i) => ['f' + i, i]))`))).toHaveLength(GAME_RELOAD.fields);
  });
});

describe('what is seen from outside over it', () => {
  it('lets the sounds of the closed game end, and is no silence of the game', () => {
    const files = [[1, 60, String.fromCharCode(80).repeat(600), String.fromCharCode(108).repeat(600)]];
    /** One loop that starts with each page. */
    const heard = (...pages: { opened?: number; from: number }[]) => {
      const listener = new GameListener({ width: 1280, height: 720 });
      for (const { opened, from } of pages) {
        if (opened !== undefined) listener.again(opened);
        listener.add([['h'], ['k', 1, 'theme.ogg', 0], ['a', 1, 1, from, -1, 0, 1, GAME_HEARD_FLAGS.loop], ['v', 1, from, 0.32]]); listener.files({ files });
      }
      return listener.report(40_000);
    };
    const alone = heard({ from: 0 });
    // The second game waits for the first key before it plays anything.
    expect(heard({ from: 0 }, { opened: 10_000, from: 24_000 })).toEqual(alone);
    // Or it begins at once, while its page is still loading. Never do both play.
    expect(heard({ from: 0 }, { opened: 10_000, from: 8000 })).toEqual(alone);
    // Silence that comes later is one.
    const listener = new GameListener({ width: 1280, height: 720 }), blow = (from: number) => [['k', 1, 'blow.mp3', 0], ['a', 1, 1, from, from + 500, 0, 1, 0], ['v', 1, from, 1]];
    listener.add([['h'], ...blow(0)]); listener.again(1000); listener.add([['h'], ...blow(20_000)]);
    expect(listener.report(40_000).hush).toMatchObject({ atMs: 20_500, ms: 19_500 });
  });
  it('knows a sound again that was heard before', () => {
    const listener = new GameListener({ width: 1280, height: 720 });
    listener.add([['h'], ['k', 1, 'blow.mp3', 0], ['a', 1, 1, 0, 500, 0, 1, 0], ['v', 1, 0, 1]]); listener.again(1000); listener.add([['h']]);
    listener.files({ files: [], unheard: ['blow.mp3', 'horn.mp3'] });
    expect(listener.report(5000).unheard).toEqual(['horn.mp3']);
  });

  it('keeps the pictures of both pages apart', () => {
    const looker = new GameLooker(), on = (name: string) => ({ words: 'HP', ink: 1, at: [1, 2], stood: 500, plate: { name, copy: 1, x: [0, 1, 2, 3], y: [0, 1, 2, 3], slice: [0, 1, 0, 1], unit: 1, grows: [false, false], font: [28, 1], pin: [0, 1], wraps: false } });
    looker.add({ texts: [on('scroll')], copies: [[1, 'QUFB']] }, 1000); looker.again();
    looker.add({ texts: [on('banner')], copies: [[1, 'QkJC']] }, 5000);
    const { notes, copies } = looker.seen()!, copyOf = (name: string) => copies.find(([id]) => id === notes.flatMap(note => note.texts).find(({ plate }) => plate!.name === name)!.plate!.copy)![1];
    expect([copyOf('scroll'), copyOf('banner')]).toEqual(['QUFB', 'QkJC']);
  });
});
