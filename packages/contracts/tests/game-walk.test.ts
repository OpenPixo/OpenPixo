import { describe, expect, it } from 'vitest';
import { checkedGameWalkReport, GAME_WALK_LIMITS, gameWalkLines, gameWalkReport, gameWalkShortLines, parseGamePlaytestRequest, parseGameWalkTrace, type GameWalkTrace } from '../src/index.js';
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

  it('is the same walk however long the page took to open', async () => {
    // The clock counts on from the real one, so six frames could be a hair under a tenth of a second: the hero then seemed half as fast again, and half of the room was never tried.
    const opened = async (ms: number) => { const world = page(`${ROOM} every(move);`, 0, { performance: { now: () => performance.now() + ms } }), result = await run({ walk: true }, host(world.evaluate).value); return parseGameWalkTrace(result.walk)!; };
    const walks = await Promise.all([0, 1300, 5001, 9000, 17_500, 70_001].map(opened));
    expect(new Set(walks.map(({ trail: went }) => went.length)).size).toBe(1);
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

// escape-run, 2026-12-30: the walk passed with 0 stops and 0 lost after 16 of 360 steps, because the game put the same fox back at the start.
describe('a walk that saw only a small part', { timeout: 60_000 }, () => {
  const RUN = (holes: string, wide = 6000) => `${WORLD}
    const hero = thing('fox', 200, 500, 60, 50), view = Object.assign(camera(), { useBounds: true, getBounds: () => ({ x: 0, y: 0, width: ${wide}, height: 720 }) }); let fall = 0, wall = Infinity; scenes.push(scene([hero, thing('mushroom', 420, 500, 90, 60)], view));
    const hole = x => ${holes}, back = () => { hero.x = 200; hero.y = 500; fall = 0; };
    window.tick = dt => { hero.x = Math.min(${wide} - 40, wall, Math.max(40, hero.x + axis('A', 'D') * 400 * dt)); const floor = hole(hero.x) ? 2000 : 500;
      if (hero.y >= 500 && floor === 500 && (keys.has('W') || keys.has('Space'))) fall = -700; fall += 1500 * dt; hero.y += fall * dt; if (hero.y >= floor && hero.y < 560) { hero.y = floor; fall = 0; }
      if (hero.y > 760) back(); view.scrollX = Math.max(0, hero.x - 640); };`;

  it('says first how little it saw when the hero falls into the same hole again and again', async () => {
    const { trace } = await walk(`${RUN('x > 900 && x < 1900')} every(tick);`), report = gameWalkReport(trace), { short } = report;
    expect(trace.lost.length).toBeGreaterThan(5);
    expect(short).toMatchObject({ fell: true, part: expect.closeTo(0.17, 1) });
    expect([short!.at[0] > 900 && short!.at[0] < 1500, short!.times > 5]).toEqual([true, true]);
    expect(gameWalkShortLines(report)[0]).toMatch(/^The walk saw only \d+% of the place: the hero fell at \(\d+, \d+\) \d+ times and never got past it\..+--script.+--player/u);
  });

  it('walks on from where a script brought the hero, and then has seen the place', async () => {
    const { trace } = await walk(`${RUN('x > 900 && x < 1900')} every(dt => { if (keys.has('J')) hero.x = 2000; tick(dt); });`, { script: [{ key: 'J', down: true }, { wait: 200 }, { key: 'J', down: false }] });
    expect(Math.max(...trail(trace).map(([x]) => x))).toBeGreaterThan(5800);
    expect(gameWalkReport(trace).short).toBeUndefined();
  });

  it('jumps as late as it can where the hero fell, and once more in the air when that was too short', async () => {
    // A jump goes 373 far here, so one that starts early does not reach the other side.
    const { trace } = await walk(`${RUN('x > 900 && x < 1200', 3000)} every(tick);`);
    expect(Math.max(...trail(trace).map(([x]) => x))).toBeGreaterThan(2800);
    expect(gameWalkReport(trace).short).toBeUndefined();
  });

  it('says where it got no further when something stops the hero that no arrow key gets past', async () => {
    const { trace } = await walk(`${RUN('false')} wall = 900; let still = 0; every(dt => { const x = hero.x; tick(dt); still = hero.x === x ? still + dt : 0; if (still > 2) { back(); still = 0; } });`), report = gameWalkReport(trace);
    expect(report.short).toMatchObject({ fell: false, at: [900, 500] });
    expect(gameWalkShortLines(report)[0]).toMatch(/^The walk saw only \d+% of the place: the hero got no further than \(900, 500\)/u);
  });

  it('is quiet about a place that was walked whole, one the hero cannot leave, a world that goes round, and a knight who comes down fast', async () => {
    const quiet = async (game: string) => { const { trace } = await walk(game); return [gameWalkReport(trace).short, trace.lost.length]; };
    expect(await quiet(`${RUN('false', 3000)} every(tick);`)).toEqual([undefined, 0]);
    expect(await quiet(`${RUN('false', 1280).replace('-700', '-1500').replace('1500 * dt', '5000 * dt')} every(tick);`)).toEqual([undefined, 0]);
    expect(await quiet(`${ROOM} Object.assign(scenes[0].cameras.main, { useBounds: true, getBounds: () => ({ x: 0, y: 0, width: 5000, height: 4000 }) }); every(move);`)).toEqual([undefined, 0]);
    expect(await quiet(`${WORLD} const hero = thing('ship', 200, 500, 60, 50); scenes.push(scene([hero])); every(dt => { hero.x = (hero.x + axis('A', 'D') * 500 * dt + 1280) % 1280; });`)).toEqual([undefined, 0]);
  });

  it('takes no other word for it from a page or a report that is not trusted', () => {
    const trace = { ended: 'time', hero: { name: 'fox', size: [60, 50] }, way: 'sides', views: [], trail: [[0, 0], [100, 0]], stops: [], lost: [], hits: [], crossed: [], stoppedBy: [], touched: [], lostApart: 0, unseen: 0 } as unknown as GameWalkTrace;
    expect(parseGameWalkTrace(JSON.stringify({ ...trace, place: [0, 0, 'far', 1] }))).toBeNull();
    const report = gameWalkReport(parseGameWalkTrace(JSON.stringify({ ...trace, place: [0, 0, 1000, 720] }))!);
    // Nothing held it up, so more time is what helps.
    expect(gameWalkShortLines(report)[0]).toMatch(/^The walk saw only 10% of the place: time ran out at \(100, 0\)\..+--duration/u);
    expect(checkedGameWalkReport(report)).toEqual(report);
    expect(checkedGameWalkReport({ ...report, short: { at: [1, 2], times: 'often', fell: true } } as never)).toBeNull();
  });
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

// The second round, 2026-12-30: guests stood in the furniture for up to a third of their time (night-shop), followers walked through the
// kitchen (camp-day) and orcs beside their painted road (tower-path). The walk looked only at the hero, so no check noticed.
describe('everybody else who walks there', { timeout: 60_000 }, () => {
  /** Goes round its corners at \`speed\`, with the pictures of a walk. */
  const FOLK = `const folk = []; let clock = 0; const goes = (key, corners, speed, w = 40, h = 76, more) => { const one = thing(key + '_walk_1', ...corners[0], w, h, more); folk.push({ one, key, corners, next: 1, speed }); return one; };
    const others = dt => { clock += dt; for (const f of folk) { f.one.texture = { key: f.key + '_walk_' + (1 + Math.floor(clock * 8) % 6) }; const [x, y] = f.corners[f.next], dx = x - f.one.x, dy = y - f.one.y, far = Math.hypot(dx, dy), by = f.speed * dt;
      if (far <= by) { f.one.x = x; f.one.y = y; f.next = (f.next + 1) % f.corners.length; } else { f.one.x += dx / far * by; f.one.y += dy / far * by; } } };`;
  it('sees a guest go through a table, and takes nothing that falls, flies, shines or lies there for a guest', async () => {
    const { trace } = await walk(`${ROOM} ${FOLK} const list = scenes[0].children.list;
      list.push(goes('guest', [[180, 410], [620, 410], [620, 640], [180, 640]], 130), goes('guest', [[190, 408], [610, 408], [610, 630], [190, 630]], 110), goes('maid', [[1050, 250], [1050, 650], [1000, 650], [1000, 250]], 120));
      // The wings of a bat beat, a coin turns, a leaf and a ball only move, and a lamp only stands there.
      list.push(goes('bat', [[200, 200], [900, 640], [300, 640]], 200), goes('coin', [[300, 200], [500, 600]], 90, 20, 20));
      const leaf = thing('leaf', 300, 0, 34, 40), ball = thing('cannonball', 0, 420, 44, 44), lamp = goes('lamp', [[700, 200], [703, 200]], 20); list.push(leaf, ball, lamp);
      every(dt => { move(dt); others(dt); leaf.y = (leaf.y + 60 * dt) % 720; leaf.x = 300 + Math.sin(clock) * 40; ball.x = (ball.x + 700 * dt) % 1280; });`);
    expect(names(trace.others!)).toEqual(['guest_walk', 'maid_walk']);
    const [guest, maid] = ['guest_walk', 'maid_walk'].map(name => trace.others!.find(other => other.name === name)!);
    expect(guest).toMatchObject({ count: 2, through: [{ name: 'table' }] });
    // 96 of the 1340 units of their round lie inside of the table's foot.
    expect(guest!.through[0]!.part).toBeCloseTo(0.07, 1);
    expect(maid).toMatchObject({ count: 1, through: [] });
    expect(guest!.ways).toHaveLength(2);
    expect(guest!.ways[0]!.some(([x, y]) => x > 380 && x < 420 && y > 400 && y < 420)).toBe(true);
    expect(gameWalkLines(gameWalkReport(trace)).join('\n')).toMatch(/Others walked there too.*guest_walk \(2\).*maid_walk.*\n.*guest_walk went through table for \d+% of their way/);
  });

  it('does not take what is part of the hero for somebody else', async () => {
    const { trace } = await walk(`${ROOM} ${FOLK} const cape = goes('cape', [[0, 0], [0, 0]], 0, 50, 70), sword = goes('sword', [[0, 0], [0, 0]], 0, 60, 60); scenes[0].children.list.push(cape, sword);
      every(dt => { move(dt); others(dt); cape.x = hero.x; cape.y = hero.y - 4; sword.x = hero.x + 22; sword.y = hero.y - 9 + Math.sin(clock * 9) * 3; });`, { durationMs: 60_000 });
    expect(trace.others).toBeUndefined();
  });

  it('watches the others where no hero answers to the keys, and takes none of them for the hero', async () => {
    const { trace, frames } = await walk(`${WORLD} ${FOLK} const list = [thing('field', 640, 720, 1280, 720)]; scenes.push(scene(list));
      const road = [[80, 120], ...Array.from({ length: 14 }, (_, i) => [80 + 75 * Math.ceil((i + 1) / 2), 120 + 75 * Math.floor((i + 1) / 2)]), [1200, 645]]; let wait = 0, left = 60;
      every(dt => { wait -= dt; if (wait <= 0 && left-- > 0) { wait = 0.7; list.push(goes('orc', road, 80)); } others(dt); });`, { durationMs: 90_000 });
    expect(trace).toMatchObject({ ended: 'no-hero', trail: [], views: [{ picture: 'pixo-walk#0', at: [1 / 1280, 0, 1 / 720, 0].map(value => expect.closeTo(value, 6)) }], others: [{ name: 'orc_walk', through: [] }] });
    expect(trace.hero).toBeUndefined();
    expect(frames).toEqual(['pixo-walk#0']);
    const ways = trace.others![0]!.ways.flat();
    expect(ways.some(([x, y]) => x > 900 && y > 640)).toBe(true);
    expect(gameWalkLines(gameWalkReport(trace)).join('\n')).toMatch(/^No hero found.*\nOthers walked there too.*orc_walk/);
  });

  it('keeps a crowd small', async () => {
    const { trace } = await walk(`${ROOM} ${FOLK} const list = scenes[0].children.list; for (let i = 0; i < 300; i++) { const x = 120 + i * 37 % 1000, y = 170 + i * 53 % 500; list.push(goes('bones' + i % 20 + 'x', [[x, y], [x + 190, y], [x + 40, y + 60]], 60 + i % 40)); }
      every(dt => { move(dt); others(dt); });`, { durationMs: 40_000 });
    expect(trace.others!.length).toBeLessThanOrEqual(GAME_WALK_LIMITS.others);
    expect(trace.others!.flatMap(({ ways }) => ways).length).toBeLessThanOrEqual(GAME_WALK_LIMITS.ways);
    expect(JSON.stringify(trace.others).length).toBeLessThan(120_000);
  });

  // The walk follows sixty at once. A zombie that got its turn late had a line across the whole field to where it was first seen.
  it('starts the way of somebody it had no room for where it began to follow them', async () => {
    const { trace } = await walk(`${ROOM} ${FOLK} const list = scenes[0].children.list, crowd = Array.from({ length: 60 }, (_, i) => goes('bones', [[120 + i * 17, 200], [120 + i * 17, 330]], 70)); list.push(...crowd, goes('guest', [[150, 650], [1150, 650]], 60));
      every(dt => { move(dt); others(dt); if (clock > 16 && crowd.length) { list.splice(list.indexOf(crowd[0]), 60); crowd.length = 0; } });`, { durationMs: 40_000 });
    const guest = trace.others!.find(({ name }) => name === 'guest_walk')!;
    expect(guest.ways.flatMap(way => way.slice(1).map(([x, y], i) => Math.hypot(x - way[i]![0], y - way[i]![1]))).filter(step => step > 60)).toEqual([]);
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

  it('reads who else walked there, and a trace or a report from before without them', () => {
    const others = [{ name: 'guest', count: 2, through: [{ name: 'table', part: 0.22 }], ways: [[[1, 2], [3, 4]]] }], seen = { ...trace, others }, report = gameWalkReport(seen as GameWalkTrace);
    expect(parseGameWalkTrace(JSON.stringify({ ...trace, others: [{ ...others[0], extra: 1 }] }))).toEqual(seen);
    // The places stay behind with the trace.
    expect(report.others).toEqual([{ name: 'guest', count: 2, through: [{ name: 'table', part: 0.22 }] }]);
    expect(checkedGameWalkReport(report)).toEqual(report);
    expect(gameWalkReport(trace)).not.toHaveProperty('others');
    for (const wrong of ['all', [{ ...others[0], name: 7 }], [{ ...others[0], through: [{ name: 'table', part: 3 }] }], [{ ...others[0], ways: [[[1, 'x']]] }], [{ ...others[0], ways: [Array(GAME_WALK_LIMITS.steps + 1).fill([0, 0])] }], Array(GAME_WALK_LIMITS.others + 1).fill(others[0]), Array(2).fill({ ...others[0], ways: Array(GAME_WALK_LIMITS.ways).fill([[1, 2]]) })])
      expect(parseGameWalkTrace(JSON.stringify({ ...trace, others: wrong })), JSON.stringify(wrong).slice(0, 80)).toBeNull();
    expect(checkedGameWalkReport({ ...report, others: [{ name: 'guest' }] } as never)).toBeNull();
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
