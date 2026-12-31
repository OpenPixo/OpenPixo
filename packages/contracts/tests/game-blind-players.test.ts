import { describe, expect, it } from 'vitest';
import { GAME_BLIND_PLAYERS, checkedGameBlindRound, gameBlindRoundText, isGameBlindPlayer, parseGamePlaytestRequest } from '../src/index.js';
import { host, page, run } from './fast-page-fixture.js';

/** A Phaser game as the watcher sees one: lists of pictures and texts. Every picture is painted in full. */
const PHASER = `
  window.innerWidth = 1280; window.innerHeight = 720; const keys = new Set(); window.presses = []; window.clicks = [];
  window.onKey = (key, down) => { if (down) { keys.add(key); presses.push(key); } else keys.delete(key); if (down && window.pressed) pressed(key); };
  document.querySelectorAll = () => [];
  document.createElement = () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4096).fill(255) }) }) });
  const it = (type, x, y, w, h, more) => ({ type, visible: true, alpha: 1, blendMode: 0, scrollFactorX: 1, scrollFactorY: 1, width: w, height: h, displayOriginX: w / 2, displayOriginY: h / 2, x, y, ...more });
  const image = (key, x, y, w = 80, h = 80, more = {}) => it('Image', x, y, w, h, { texture: { key }, frame: { name: '__BASE', source: { image: {} }, cutX: 0, cutY: 0, cutWidth: w, cutHeight: h, realWidth: w, realHeight: h }, ...more });
  const text = (words, x, y, more = {}) => it('Text', x, y, 120, 30, { text: words, ...more });
  const list = [], camera = { x: 0, y: 0, width: 1280, height: 720, zoomX: 1, zoomY: 1, scrollX: 0, scrollY: 0, originX: 0.5, originY: 0.5 };
  const show = (...things) => { list.splice(0, list.length, ...things); };
  window.__pixoPhaserGames = [{ canvas: { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) }, scale: { width: 1280, height: 720 },
    scene: { getScenes: () => [{ sys: { settings: { visible: true } }, children: { list }, cameras: { main: camera } }] } }];
  const hit = (thing, [x, y]) => Math.abs(x - thing.x) <= thing.width / 2 && Math.abs(y - thing.y) <= thing.height / 2;
  const every = tick => { let last = performance.now(); requestAnimationFrame(function loop(t) { tick(Math.min(0.05, (t - last) / 1000)); last = t; requestAnimationFrame(loop); }); };
`;
/** A title with a button, a choice of three cards, and then a round that lasts until \`over()\` says how it ended. */
const GAME = `${PHASER}
  let phase = 'title', hero = image('hero', 200, 500), seconds = 0;
  const start = text('开始游戏', 640, 500, { input: { enabled: true } }), sound = text('声音', 60, 40, { input: { enabled: true } });
  const cards = ['sword', 'shield', 'boots'].map((name, i) => image('card-' + name, 300 + i * 340, 360, 200, 300, { input: { enabled: true } }));
  show(image('sky', 640, 360, 1280, 720), start, sound);
  window.clicked = at => { clicks.push(at);
    if (phase === 'title' && hit(start, at)) { phase = 'perk_pick'; show(...cards); }
    else if (phase === 'perk_pick' && cards.some(card => hit(card, at))) { phase = 'playing'; show(image('sky', 640, 360, 1280, 720), hero); } };
  every(dt => { if (phase !== 'playing') return; seconds += dt; if (keys.has('D')) hero.x += 200 * dt; if (keys.has('A')) hero.x -= 200 * dt; const end = over(); if (end) phase = end; });
  window.openpixoState = () => ({ phase, seconds, x: hero.x });
`;
const play = async (game: string, request: object, player?: string) => {
  const world = page(game, 0), hands = host(world.evaluate, { mouse: async (type, at) => { if (type === 'down') await world.evaluate(`window.clicked?.([${at}])`); } });
  // Node has no dev server to import a player from.
  if (player) hands.value.evaluate = async code => code.includes('.load(') ? world.evaluate(`window.__openpixoClock.play(${player}), ''`) : world.evaluate(code);
  const result = await run({ fast: true, durationMs: 60_000, ...request }, hands.value);
  expect(world.errors).toEqual([]);
  return { result, sent: hands.sent, evaluate: world.evaluate };
};

describe('players that see nothing', { timeout: 60_000 }, () => {
  it('get past a title and a choice of three by themselves, and say how the round ended', async () => {
    const { result } = await play(`${GAME} const over = () => seconds > 20 ? 'victory' : '';`, { player: 'still' });
    expect(result).toMatchObject({ completed: true, watch: { round: { player: 'still', menus: 2, over: true, screen: 'victory' } } });
    expect(result.watch!.round!.playedMs).toBeGreaterThan(19_500);
    expect(result.durationMs).toBeLessThan(26_000);
    // Trying a menu in vain is no fault of the game.
    expect(result.watch).toMatchObject({ clicks: [], presses: [] });
  });
  it('do the one thing they are named after', async () => {
    const onward = await play(`${GAME} const over = () => hero.x > 1100 ? 'result' : '';`, { player: 'onward' });
    expect(onward.result.watch!.round).toMatchObject({ over: true, screen: 'result' });
    // Whatever else it pressed belonged to the menus before the round.
    expect(new Set(onward.sent.filter(entry => /^\+(?!Enter|Space|E|Digit1|1)/.test(entry)))).toEqual(new Set(['+D', '+ArrowRight']));
    const circles = await play(`${GAME} const over = () => seconds > 10 ? 'game_over' : '';`, { player: 'circles' });
    for (const key of ['D', 'S', 'A', 'W', 'ArrowUp']) expect(circles.sent).toContain('+' + key);
    const masher = await play(`${GAME} const over = () => seconds > 5 ? 'defeat' : '';`, { player: 'masher' });
    expect(masher.sent).toEqual(expect.arrayContaining(['+J', '+K', '+Space']));
  });
  it('say so when they never get in, or are still playing at the end', async () => {
    const shut = await play(`${PHASER} show(text('???', 640, 360)); window.openpixoState = () => ({ screen: 'title' });`, { player: 'still', durationMs: 8000 });
    expect(shut.result.watch!.round).toMatchObject({ playedMs: 0, over: false, screen: 'title' });
    expect(gameBlindRoundText(shut.result.watch!.round!)).toMatch(/never got into the game: it still stood at "title" after [78]\.\d s\. Lead it in with --script\./);
    const going = await play(`${GAME} const over = () => '';`, { player: 'still', durationMs: 9000 });
    expect(gameBlindRoundText(going.result.watch!.round!)).toMatch(/It was still going at "playing" when the time was up\./);
  });
  it('are known by their names, and a file of the project by its path', () => {
    for (const name of Object.keys(GAME_BLIND_PLAYERS)) expect(parseGamePlaytestRequest({ fast: true, player: name }).player).toBe(name);
    expect(parseGamePlaytestRequest({ fast: true, player: 'still.js' }).player).toBe('still.js');
    expect(isGameBlindPlayer('toString')).toBe(false);
    expect(() => parseGamePlaytestRequest({ fast: true, player: 'nobody' })).toThrow(/still, circles, onward, masher/);
    expect(() => parseGamePlaytestRequest({ player: 'still' })).toThrow(/--fast/);
    expect(checkedGameBlindRound({ player: 'still', menus: 1, playedMs: 5, over: true, screen: 'x'.repeat(81), atMs: 9 })).toBeNull();
  });
});

describe('what a player sees', { timeout: 60_000 }, () => {
  const YARD = `${PHASER} const raider = image('raider', 700, 300), wall = image('wall', 720, 300, 60, 200), far = image('raider', 2000, 300);
    show(image('sky', 640, 360, 1280, 720), raider, wall, far, image('raider', 100, 650, 24, 24), text('斧手 22/22', 700, 230)); window.openpixoState = () => ({ hp: 22 }); window.told = []; every(() => {});`;
  it('finds a painted thing by its name, where nothing covers it', async () => {
    const { evaluate, result } = await play(YARD, { player: 'checks/player.js', durationMs: 9000 }, `(state, ms, seen) => { told.push({ find: seen.find('RAIDER'), spot: seen.spot('raider'), words: seen.spot('斧手'), none: seen.spot('dragon'), first: seen.things[0].text }); return ms - (window.last ?? -1000) > 700 ? (window.last = ms, { click: seen.spot('raider') }) : null; }`);
    const told = JSON.parse(String(await evaluate('JSON.stringify(told[0])')));
    // The topmost first, and nothing from outside the window.
    expect(told.find).toEqual([{ name: 'raider', box: [88, 638, 24, 24], at: [100, 650] }, { name: 'raider', box: [660, 260, 80, 80], at: [700, 300] }]);
    // The big one, not its small picture in a list, and beside the wall in front of it.
    expect(told.spot[0]).toBeGreaterThanOrEqual(660); expect(told.spot[0]).toBeLessThan(690);
    expect(told).toMatchObject({ words: [700, 230], none: null, first: '斧手 22/22' });
    expect(result.watch!.clicks).toMatchObject([{ on: 'raider' }]);
  });
  it('is given to a player that takes two arguments too, which changes nothing for it', async () => {
    const { result } = await play(YARD, { player: 'checks/player.js', durationMs: 1000 }, `(state, ms) => { told.push(state.hp); return ms > 500 ? { done: true } : null; }`);
    expect(result).toMatchObject({ completed: true }); expect(result.problem).toBeUndefined();
  });
  it('hears of every key that a player of the game holds', async () => {
    const { result } = await play(`${GAME} const over = () => seconds > 12 ? 'victory' : ''; phase = 'playing';`, { player: 'checks/walker.js' },
      "(state, ms) => ({ hold: ms < 2000 ? ['D'] : ms < 9000 ? ['D', 'W'] : ms < 11000 ? ['A'] : [], done: state.phase === 'victory' })");
    const { presses, same } = result.watch!.course!;
    expect(presses).toHaveLength(3);
    expect(same!.ms).toBeGreaterThan(6500); expect(same!.ms).toBeLessThan(7500);
  });

  it('changes nothing in the game it watches', async () => {
    const PLAY = `${PHASER} let seed = 7; const dice = () => (seed = seed * 48271 % 2147483647) / 2147483647, balls = Array.from({ length: 30 }, (_, i) => image('ball', 40 * i, 300, 30, 30)); show(...balls);
      window.track = []; let began = false; every(dt => { if (!keys.has('G') && !began) return; began = true;
        for (const ball of balls) { ball.x = (ball.x + dice() * 300 * dt) % 1280; ball.y += keys.has('D') ? 1 : -1; } track.push(balls.map(ball => ball.x.toFixed(4)).join() + dt.toFixed(5)); });
      window.openpixoState = () => ({ frames: track.length });`;
    const player = `(state, ms) => ({ hold: ms < 500 ? [] : ms < 1000 ? ['G'] : ms % 1000 < 500 ? ['D'] : [] })`; // The first frames still end in real time.
    const track = async (blind: boolean) => {
      const world = page(PLAY, 0), hands = host(world.evaluate);
      hands.value.evaluate = async code => {
        const loads = code.includes('.load('), reply = await world.evaluate(loads ? `window.__openpixoClock.play(${player}), ''` : code);
        if (loads && blind) await world.evaluate('window.__pixoWatch.look = window.__pixoLook.see = () => null');
        return reply;
      };
      const result = await run({ fast: true, durationMs: 6000, player: 'checks/player.js' }, hands.value);
      return { looks: result.watch!.looks, frames: JSON.parse(String(await world.evaluate('JSON.stringify(track.slice(0, 300))'))) as string[] };
    };
    const [watched, alone] = [await track(false), await track(true)];
    expect(watched.looks).toBeGreaterThan(100); expect(alone.looks).toBe(0);
    expect(watched.frames).toHaveLength(300); expect(watched.frames).toEqual(alone.frames);
  });
  it('is not watched when nobody plays', async () => {
    expect((await play(YARD, { durationMs: 1000 })).result).not.toHaveProperty('watch');
  });
});
