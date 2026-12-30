import { describe, expect, it } from 'vitest';
import { checkedGameWalkReport, GAME_WALK_LIMITS, gameWalkLines, gameWalkReport, parseGamePlaytestRequest, parseGameWalkTrace, type GameWalkTrace } from '../src/index.js';
import { host, page, run } from './fast-page-fixture.js';

/** A game of pictures that decides in its own code what is solid, as ten of the twelve 2D games of the test round of 2026-12-29 did. */
const WORLD = `
  window.openpixoState = () => ({}); window.innerWidth = 1280; window.innerHeight = 720; const keys = new Set(); window.presses = [];
  window.onKey = (key, down) => { if (down) { keys.add(key); presses.push(key); } else keys.delete(key); };
  // (x, y) is the middle of the foot, as a painted figure stands.
  const thing = (key, x, y, w, h, more = {}) => ({ type: 'Image', visible: true, alpha: 1, blendMode: 0, scrollFactorX: 1, scrollFactorY: 1, texture: { key }, frame: { name: '__BASE' }, width: w, height: h,
    displayOriginX: w / 2, displayOriginY: h, x, y, getWorldTransformMatrix() { return { a: 1, b: 0, c: 0, d: 1, e: this.x, f: this.y }; }, ...more });
  const camera = () => ({ x: 0, y: 0, width: 1280, height: 720, zoomX: 1, zoomY: 1, scrollX: 0, scrollY: 0, originX: 0.5, originY: 0.5 });
  const scene = (list, view = camera()) => ({ sys: { settings: { visible: true } }, children: { list }, cameras: { main: view } });
  const scenes = []; window.__pixoPhaserGames = [{ canvas: { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) }, scale: { width: 1280, height: 720 }, scene: { getScenes: () => scenes } }];
  const every = tick => { let last = performance.now(); requestAnimationFrame(function loop(t) { const dt = Math.min(0.05, (t - last) / 1000); last = t; tick(dt); requestAnimationFrame(loop); }); };
  const axis = (minus, plus) => (keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0);
`;
/** A room seen from above. \`SOLID\` holds what stops the feet, as [left, top, right, bottom]. */
const ROOM = `${WORLD}
  const hero = thing('hero_walk_3', 640, 600, 40, 80), props = [thing('table', 400, 420, 160, 110), thing('rock', 900, 420, 160, 110), thing('rug', 640, 300, 200, 90)];
  const walls = [100, 150, 1180, 700]; let SOLID = [[820, 370, 980, 420]], speed = 420;
  scenes.push(scene([thing('floor', 640, 720, 1280, 720), ...props, hero]), scene([thing('coin-counter', 100, 60, 90, 50)]));
  const free = (x, y) => x > walls[0] && y > walls[1] && x < walls[2] && y < walls[3] && !SOLID.some(([l, t, r, b]) => x > l && y > t && x < r && y < b);
  window.move = dt => { const dx = axis('A', 'D') * speed * dt, dy = axis('W', 'S') * speed * dt; if (free(hero.x + dx, hero.y)) hero.x += dx; if (free(hero.x, hero.y + dy)) hero.y += dy; };
`;

const walk = async (game: string, more: object = {}) => {
  const world = page(game, 0), hands = host(world.evaluate), result = await run({ walk: true, ...more }, hands.value);
  expect(world.errors).toEqual([]);
  const trace = parseGameWalkTrace(result.walk);
  expect(trace).not.toBeNull();
  return { trace: trace!, frames: hands.frames.map(([, label]) => label).filter(label => label?.startsWith('pixo-')), evaluate: world.evaluate };
};
const names = (things: { name: string }[]) => things.map(({ name }) => name).sort();
const trail = (trace: GameWalkTrace) => trace.trail.filter(at => at !== null);

// night-shop, 2026-12-29: people walked through three of its four painted tables, and its own report and players said all was well.
describe('a walk over everything a hero can reach', { timeout: 60_000 }, () => {
  it('says which painted things the feet went through and which stopped them, whatever the game says', async () => {
    const { trace, frames } = await walk(`${ROOM} every(move);`);
    expect(trace).toMatchObject({ ended: 'everywhere', way: 'all', hero: { name: 'hero_walk', size: [40, 80] } });
    expect(names(trace.crossed)).toEqual(['rug', 'table']);
    expect(names(trace.stoppedBy)).toEqual(['rock']);
    expect(trace.views).toEqual([{ picture: 'pixo-walk#0', at: [1 / 1280, 0, 1 / 720, 0].map(value => expect.closeTo(value, 6)) }]);
    expect(frames).toEqual(['pixo-walk#0']);
    // Into every corner of the room, never into the rock, and the rock's front is marked.
    const xs = trail(trace).map(([x]) => x), ys = trail(trace).map(([, y]) => y);
    expect([Math.min(...xs) < 150, Math.max(...xs) > 1130, Math.min(...ys) < 200, Math.max(...ys) > 650]).toEqual([true, true, true, true]);
    expect(trail(trace).some(([x, y]) => x > 825 && x < 975 && y > 375 && y < 415)).toBe(false);
    expect(trace.stops.some(([x, y, , dy]) => x > 820 && x < 980 && y >= 419 && y < 430 && dy === -1)).toBe(true);
  });

  it('finds an invisible wall in the open', async () => {
    const { trace } = await walk(`${ROOM} SOLID.push([500, 480, 780, 520]); every(move);`);
    expect(trace.stops.some(([x, y]) => x > 500 && x < 780 && y > 515 && y < 530)).toBe(true);
    expect(trail(trace).some(([x, y]) => x > 505 && x < 775 && y > 485 && y < 515)).toBe(false);
  });

  it('finds a thin wall between two places it reaches from both sides', async () => {
    const { trace } = await walk(`${ROOM} SOLID.push([400, 560, 1000, 562]); speed = 260; every(move);`);
    expect(trace.ended).toBe('everywhere');
    expect(trace.stops.some(([x, y]) => x > 400 && x < 1000 && y > 555 && y < 567)).toBe(true);
  });

  it('works out where the keys lead in an isometric game, also when it starts against a wall', async () => {
    const { trace } = await walk(`${ROOM} hero.x = 640; hero.y = 690; walls.splice(0, 4, 0, 0, 1280, 720);
      const inside = (x, y) => Math.abs(x - 640) / 520 + Math.abs(y - 440) / 260 < 1; hero.y = 696;
      every(dt => { const a = axis('A', 'D') * 260 * dt, d = axis('W', 'S') * 260 * dt, dx = a - d, dy = (a + d) / 2; if (inside(hero.x + dx, hero.y + dy)) { hero.x += dx; hero.y += dy; } });`);
    expect(trace.ended).toBe('everywhere');
    const xs = trail(trace).map(([x]) => x);
    expect([Math.min(...xs) < 200, Math.max(...xs) > 1080]).toEqual([true, true]);
  });

  it('tells the cursor of a menu from a hero, and gets past a title by itself', async () => {
    const { trace } = await walk(`${WORLD}
      const cursor = thing('cursor', 600, 300, 60, 60), hero = thing('hero', 640, 500, 40, 80); let playing = false; scenes.push(scene([cursor]));
      const known = window.onKey; window.onKey = (key, down) => { known(key, down); if (!down || playing) return; if (key === 'D') cursor.x += 80; if (key === 'A') cursor.x -= 80; if (key === 'S') cursor.y += 80; if (key === 'W') cursor.y -= 80;
        if (key === 'Enter') { playing = true; scenes.splice(0, 1, scene([hero])); } };
      every(dt => { if (playing) { hero.x = Math.min(900, Math.max(300, hero.x + axis('A', 'D') * 250 * dt)); hero.y = Math.min(700, Math.max(400, hero.y + axis('W', 'S') * 250 * dt)); } });`);
    expect(trace).toMatchObject({ ended: 'everywhere', hero: { name: 'hero' } });
  });

  it('lets the project\'s player answer the menus and nothing else', async () => {
    const menu = `${ROOM} let asked = false, frames = 0; every(dt => { frames++; if (frames === 900) asked = true; if (!asked) move(dt); });
      const known = window.onKey; window.onKey = (key, down) => { known(key, down); if (down && key === 'X') asked = false; }; window.openpixoState = () => ({ asked });`;
    const answered = page(menu, 0), hands = host(answered.evaluate);
    hands.value.evaluate = async code => code.includes('.load(') ? answered.evaluate(`window.__openpixoClock.play(window.__pixoWalk.with(s => s.asked ? { press: 'X' } : { hold: ['D'], done: true })), ''`) : answered.evaluate(code);
    const trace = parseGameWalkTrace((await run({ walk: true, player: 'checks/menus.js' }, hands.value)).walk)!;
    expect(trace.ended).toBe('everywhere');
    // Nobody answers: the hero stands still, which is no wall.
    const alone = (await walk(menu, { durationMs: 40_000 })).trace;
    expect(alone.ended).toBe('keys-stopped');
    expect(alone.stops.length).toBeLessThan(trace.stops.length);
  });

  it('says that there is no hero, with what the game showed', async () => {
    const { trace, frames } = await walk(`${WORLD} const bird = thing('bird', 200, 200, 50, 50); scenes.push(scene([bird, thing('tree', 700, 500, 100, 200)])); every(dt => { bird.x += 60 * dt; });`, { durationMs: 60_000 });
    expect(trace).toMatchObject({ ended: 'no-hero', trail: [], views: [] });
    expect(trace.hero).toBeUndefined();
    expect(frames).toEqual(['pixo-walk#0']);
    expect(gameWalkLines(gameWalkReport(trace))).toEqual([expect.stringMatching(/^No hero found: .*--script.*--player/)]);
  });
});

// escape-run, 2026-12-29: a hole that no jump could cross, and thorns that burnt the fox well above their picture.
it('runs through a side view, jumps where it was lost before and marks every loss', { timeout: 60_000 }, async () => {
  const { trace, frames } = await walk(`${WORLD}
    const hero = thing('fox', 200, 500, 60, 50), view = camera(); let fall = 0, dead = 0; scenes.push(scene([hero, thing('mushroom', 420, 500, 90, 60)], view));
    const hole = x => (x > 900 && x < 1100) || (x > 2000 && x < 2600);
    every(dt => { if (dead) { if (keys.has('E')) { dead = 0; hero.visible = true; hero.x = 200; hero.y = 500; fall = 0; } return; }
      hero.x = Math.min(3000, Math.max(40, hero.x + axis('A', 'D') * 400 * dt)); const floor = hole(hero.x) ? 2000 : 500;
      if (hero.y >= 500 && floor === 500 && (keys.has('W') || keys.has('Space'))) fall = -700; fall += 1500 * dt; hero.y += fall * dt; if (hero.y >= floor && hero.y < 560) { hero.y = floor; fall = 0; }
      if (hero.y > 760) { dead = 1; hero.visible = false; } view.scrollX = Math.max(0, hero.x - 640); });`);
  expect(trace).toMatchObject({ way: 'sides', hero: { name: 'fox' }, crossed: [], stoppedBy: [] });
  // The first hole takes it once. The second is wider than its jump, so it is lost there again and again.
  expect(trace.lost.filter(([x]) => x > 900 && x < 1300)).toHaveLength(1);
  expect(trace.lost.filter(([x]) => x > 2000 && x < 2600).length).toBeGreaterThan(2);
  // Every place it was lost at has a picture, though it may lie below its edge.
  expect(frames).toEqual(trace.views.map(view => view.picture));
  for (const [x] of trace.lost) expect(trace.views.some(({ at }) => x * at[0] + at[1] < 1 && x * at[0] + at[1] > 0)).toBe(true);
});

// boss-duel, 2026-12-29: the boss rammed a knight through the whole hall and it cost him nothing.
describe('what touches the hero and what it costs', { timeout: 60_000 }, () => {
  const FIGHT = `${ROOM} let hp = 90; window.openpixoState = () => ({ bossHp: 500, player: { name: 'a', hp } });
    const near = (a, b) => Math.abs(a.x - b.x) < 60 && Math.abs(a.y - b.y) < 60; let wait = 0;`;
  it('names what cost health, what pushed it for free, and health lost to nothing that is drawn', async () => {
    const { trace, frames } = await walk(`${FIGHT} const wasp = thing('wasp_fly_1', 300, 600, 60, 60), boss = thing('boss', 1100, 600, 120, 160); let t = 0, way = -1; scenes[0].children.list.push(wasp, boss);
      every(dt => { t += dt; wait -= dt; move(dt); wasp.x = 640 + Math.sin(t / 2) * 500; wasp.y = 450 + Math.cos(t / 3) * 230; if (t > 8) boss.x += way * 500 * dt; if (boss.x < 160) way = 1; if (boss.x > 1120) { way = -1; boss.y = hero.y; }
        if (near(boss, hero)) hero.x = Math.min(1170, Math.max(110, boss.x + way * 70));
        if (wait < 0 && near(wasp, hero)) { hp -= 5; wait = 1; } if (wait < 0 && !near(boss, hero) && Math.abs(hero.x - 200) < 60 && hero.y > 500) { hp -= 1; wait = 1; } });`);
    expect(trace.health).toBe('player.hp');
    const by = Object.fromEntries(trace.touched.map(touch => [touch.name, touch]));
    expect(by.wasp_fly!.lost).toBeGreaterThan(0);
    expect(by.wasp_fly!.pushed).toBeLessThan(by.boss!.pushed / 2);
    expect(by.boss!.pushed).toBeGreaterThan(300);
    expect(trace.lostApart).toBeGreaterThan(0);
    expect(trace.hits.find(hit => hit.by[0] === 'boss' && hit.lost === 0)).toBeTruthy();
    expect(trace.hits.find(hit => hit.by.length === 0 && hit.lost === 1)).toBeTruthy();
    expect(frames).toEqual(expect.arrayContaining(trace.hits.map(hit => hit.picture)));
    const said = gameWalkLines(gameWalkReport(trace)).join('\n');
    expect(said).toMatch(/boss .* once pushed it \d+ without costing health/);
    expect(said).toMatch(/Lost \d+ health while no moving picture touched it/);
  });

  it('follows the hero and not the thing that runs after it, reads the health the request names, and says when the game tells none', async () => {
    const game = `${ROOM} let left = 6; const wasp = thing('wasp', 640, 560, 90, 90); scenes[0].children.list.push(wasp); let t = 0, wait = 0; window.openpixoState = () => ({ hero: { candles: left } });
      every(dt => { t += dt; wait -= dt; move(dt); { const dx = hero.x - wasp.x, dy = hero.y - wasp.y, far = Math.hypot(dx, dy) || 1, by = Math.min(far, 200 * dt); wasp.x += dx / far * by; wasp.y += dy / far * by; } if (wait < 0 && Math.abs(wasp.x - hero.x) < 40 && Math.abs(wasp.y - hero.y) < 60) { left--; wait = 2; } });`;
    const unnamed = (await walk(game, { durationMs: 30_000 })).trace;
    expect(unnamed.health).toBeUndefined();
    expect(gameWalkLines(gameWalkReport(unnamed)).join('\n')).toMatch(/names no health .*--health/);
    const { trace } = await walk(game, { durationMs: 30_000, health: 'hero.candles' });
    expect(trace).toMatchObject({ hero: { name: 'hero_walk' }, health: 'hero.candles', touched: [{ name: 'wasp' }] });
    expect(trace.touched[0]!.lost).toBeGreaterThan(0);
  });
});

describe('the request and the report of a walk', () => {
  it('brings the fast clock and three minutes with it', () => {
    expect(parseGamePlaytestRequest({ walk: true })).toMatchObject({ walk: true, fast: true, durationMs: GAME_WALK_LIMITS.durationMs });
    expect(parseGamePlaytestRequest({ walk: true, durationMs: 60_000, health: 'player.candles', player: 'checks/menus.js' })).toMatchObject({ health: 'player.candles', durationMs: 60_000, player: 'checks/menus.js' });
    expect(parseGamePlaytestRequest({ walk: false })).not.toHaveProperty('walk');
    for (const wrong of [{ walk: 'yes' }, { health: 'hp' }, { walk: true, health: 'hp;alert()' }, { walk: true, health: '' }]) expect(() => parseGamePlaytestRequest(wrong), JSON.stringify(wrong)).toThrow();
  });

  const trace: GameWalkTrace = { ended: 'everywhere', hero: { name: 'hero', size: [40, 80] }, way: 'all', views: [{ picture: 'pixo-walk#0', at: [0.001, 0, 0.001, 0] }], trail: [[1, 2], null, [3, 4]], stops: [[1, 2, 1, 0]], lost: [[3, 4]],
    hits: [{ picture: 'pixo-hit#0', box: [0, 0, 1, 1], lost: 2, by: ['wasp'] }], crossed: [{ name: 'table', count: 2 }], stoppedBy: [{ name: 'rock', count: 1 }], health: 'hp', touched: [{ name: 'wasp', seconds: 1, lost: 2, pushed: 0 }], lostApart: 0, unseen: 0 };
  it('takes only what a walk writes from a page that is not trusted', () => {
    expect(parseGameWalkTrace(JSON.stringify({ ...trace, extra: '<script>' }))).toEqual(trace);
    for (const wrong of [null, 'x', '{}', 'null', JSON.stringify({ ...trace, ended: 'won' }), JSON.stringify({ ...trace, trail: [[1, 'a']] }), JSON.stringify({ ...trace, views: [{ picture: '../a', at: [0, 0, 0, 0] }] }),
      JSON.stringify({ ...trace, crossed: [{ name: 'x'.repeat(200), count: 1 }] }), JSON.stringify({ ...trace, stops: Array(900).fill([0, 0, 0, 0]) }), JSON.stringify({ ...trace, unseen: 3 })]) expect(parseGameWalkTrace(wrong), String(wrong).slice(0, 80)).toBeNull();
    const report = gameWalkReport(trace);
    expect(report).toMatchObject({ steps: 2, stops: 1, lost: 1 });
    expect(report).not.toHaveProperty('trail');
    expect(checkedGameWalkReport({ ...report, note: 'x' } as never)).toEqual(report);
    expect(checkedGameWalkReport({ ...report, steps: -1 })).toBeNull();
    // What the maps say about the walk comes along, in words only and not without end.
    const mapped = gameWalkReport(trace, {}, ['hall: The hero walked through what the map calls solid.']);
    expect(checkedGameWalkReport(mapped)).toEqual(mapped);
    expect(checkedGameWalkReport({ ...mapped, maps: [7, '', 'x'.repeat(900), ...Array(40).fill('y')] } as never)!.maps).toHaveLength(GAME_WALK_LIMITS.maps);
  });

  it('follows a script, not a preset', () => {
    expect(parseGamePlaytestRequest({ walk: true, script: [{ key: 'Enter', press: true }] })).toMatchObject({ script: [{ key: 'Enter' }], durationMs: GAME_WALK_LIMITS.durationMs });
    expect(() => parseGamePlaytestRequest({ walk: true, preset: 'observe' })).toThrow(/--script/);
  });

  it('puts the findings in words', () => {
    expect(gameWalkLines(gameWalkReport({ ...trace, unseen: 0.2, ended: 'time' }))).toEqual(['Hero: hero, 40 x 80.', expect.stringMatching(/^Its feet went through: table \(2\)\. .*rug/), 'Stopped it: rock.', 'It was lost 1 time, marked in the picture.',
      'Touched it: wasp 1 s, 2 health lost.', 'It was outside of the picture 20% of the time.', expect.stringMatching(/^Time ran out/)]);
  });
});
