import { describe, expect, it } from 'vitest';
import { checkedGameWatchReport, gameHiddenLines, gameHiddenOf, gameWalkLines, gameWalkReport, gameWatchLines, parseGameWalkTrace, type GameHiddenMoment } from '../src/index.js';
import { host, page, run } from './fast-page-fixture.js';

/** Pictures here are painted by a rule: how strong they are at (u, v), each from 0 to 1. */
const canvas = { createElement: () => {
  let from: { paint(u: number, v: number): number } | undefined;
  return { width: 1, height: 1, getContext: () => ({ drawImage(image: typeof from) { from = image; }, getImageData(_x: number, _y: number, wide: number, high: number) {
    const data = new Uint8ClampedArray(wide * high * 4); for (let i = 0; i < wide * high; i++) data[i * 4 + 3] = 255 * from!.paint((i % wide + 0.5) / wide, (Math.floor(i / wide) + 0.5) / high); return { data };
  } }) };
} };
// A yard seen from above, whose things are drawn by where their feet are. A tree with a wide crown, a pillar and a bush stand in it.
const YARD = `
  window.openpixoState = () => ({}); window.innerWidth = 1280; window.innerHeight = 720; const keys = new Set(), full = () => 1;
  window.onKey = (key, down) => { if (down) keys.add(key); else keys.delete(key); };
  const thing = (key, x, y, w, h, paint = full, more = {}) => ({ type: 'Image', visible: true, alpha: 1, blendMode: 0, scrollFactorX: 1, scrollFactorY: 1, texture: { key }, width: w, height: h, x, y, displayOriginX: w / 2, displayOriginY: h,
    frame: { name: '__BASE', source: { image: { paint } }, cutX: 0, cutY: 0, cutWidth: w, cutHeight: h, realWidth: w, realHeight: h }, getWorldTransformMatrix() { return { a: 1, b: 0, c: 0, d: 1, e: this.x, f: this.y }; }, ...more });
  const camera = () => ({ x: 0, y: 0, width: 1280, height: 720, zoomX: 1, zoomY: 1, scrollX: 0, scrollY: 0, originX: 0.5, originY: 0.5 }), scene = list => ({ sys: { settings: { visible: true } }, children: { list }, cameras: { main: camera() } });
  const hero = thing('hero', 640, 600, 40, 80), crown = (u, v) => v < 0.75 || Math.abs(u - 0.5) < 0.2 ? 1 : 0;
  const floor = thing('floor', 640, 720, 1280, 720), tree = thing('tree', 400, 430, 150, 190, crown), pillar = thing('pillar', 900, 430, 44, 210), bush = thing('bush', 640, 330, 150, 50);
  const list = [floor, tree, pillar, bush, hero], menu = []; window.__pixoPhaserGames = [{ canvas: { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) }, scale: { width: 1280, height: 720 }, scene: { getScenes: () => [scene(list), scene(menu)] } }];
  const every = tick => { let last = performance.now(); requestAnimationFrame(function loop(t) { const dt = Math.min(0.05, (t - last) / 1000); last = t; tick(dt); list.sort((a, b) => (a === floor ? -1 : b === floor ? 1 : (a.above || 0) - (b.above || 0) || a.y - b.y)); requestAnimationFrame(loop); }); };
  const axis = (minus, plus) => (keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0), feet = [tree, pillar, bush], free = (x, y) => x > 100 && x < 1180 && y > 150 && y < 700 && !feet.some(one => Math.abs(x - one.x) < one.width * 0.2 && y > one.y - 18 && y < one.y);
  const move = dt => { const dx = axis('A', 'D') * 300 * dt, dy = axis('W', 'S') * 300 * dt; if (free(hero.x + dx, hero.y)) hero.x += dx; if (free(hero.x, hero.y + dy)) hero.y += dy; };
  const under = one => hero.y < one.y && hero.y > one.y - one.height && Math.abs(hero.x - one.x) < one.width / 2;
`;
const walk = async (game: string, more: object = {}) => {
  const world = page(`Object.assign(document, canvas); ${YARD} ${game}`, 0, { canvas }), hands = host(world.evaluate), result = await run({ walk: true, durationMs: 60_000, ...more }, hands.value);
  expect(world.errors).toEqual([]);
  const trace = parseGameWalkTrace(result.walk);
  expect(trace?.hero).toMatchObject({ name: 'hero' });
  return { report: gameWalkReport(trace!), trace: trace!, frames: hands.frames.map(([, label]) => label).filter(label => label?.startsWith('pixo-hidden')) };
};

// swarm, 2026-12-30: in both rounds she was gone behind the trees and inside the Duke, and no check said so.
describe('a hero that nobody can see', { timeout: 60_000 }, () => {
  it('says behind what the hero is gone, and leaves alone what shows the head or lets them out with half a step', async () => {
    const { report, trace, frames } = await walk('every(move);');
    expect(report.hidden).toMatchObject([{ name: 'tree' }]);
    const { at, seconds } = report.hidden![0]!;
    expect([Math.abs(at[0] - 400) < 60, at[1] > 260 && at[1] < 430, seconds >= 1]).toEqual([true, true, true]);
    expect(frames).toEqual(['pixo-hidden#0']);
    expect(trace.hidden!.shots).toMatchObject([{ picture: 'pixo-hidden#0', name: 'tree' }]);
    expect(gameWalkLines(report).join('\n')).toMatch(/Nobody could see the hero for \d+(?:\.\d)? s behind tree \(at \d+, \d+\)/);
  });

  it('is content when what covers the hero turns see-through, or the hero shows through it', async () => {
    const fades = await walk('every(dt => { move(dt); const to = under(tree) ? 0.35 : 1; tree.alpha += Math.sign(to - tree.alpha) * Math.min(Math.abs(to - tree.alpha), dt * 2); });');
    expect(fades.report.hidden).toBeUndefined();
    const outline = await walk("const shape = { ...hero, above: 1, alpha: 0.4, visible: false }; list.push(shape); every(dt => { move(dt); shape.x = hero.x; shape.y = hero.y; shape.visible = under(tree); });");
    expect(outline.report.hidden).toBeUndefined();
  });

  it('counts a giant that stands on the hero, and no menu, curtain or light that comes up over them', async () => {
    const giant = "list.splice(list.indexOf(tree), 1); feet.shift(); const duke = thing('duke_walk_1', 1100, 200, 150, 200); list.push(duke);";
    const { report } = await walk(`${giant} every(dt => { move(dt); const dx = hero.x - duke.x, dy = hero.y + 30 - duke.y, far = Math.hypot(dx, dy), by = Math.min(far, 260 * dt); duke.x += dx / (far || 1) * by; duke.y += dy / (far || 1) * by; });`);
    expect(report.hidden).toMatchObject([{ name: 'duke_walk' }]);
    const shown = await walk(`${giant} list.pop(); let clock = 0; const card = thing('card', 0, 0, 400, 400), light = thing('light', 0, 0, 200, 200, full, { blendMode: 1, above: 2 }), dark = thing('dark', 640, 720, 1280, 720, full, { above: 3 }); list.push(light);
      every(dt => { clock += dt; menu.length = 0; if (clock % 9 < 3) { card.x = hero.x; card.y = hero.y + 150; menu.push(card); } else move(dt); if (clock % 7 < 1.5) menu.push(dark); light.x = hero.x; light.y = hero.y + 40; });`);
    expect(shown.report.hidden).toBeUndefined();
  });
});

// The Duke comes two and a half minutes into the round, where no walk gets to.
describe('a round in which nobody could see the hero', { timeout: 60_000 }, () => {
  const steps = (...keys: string[]) => keys.flatMap(key => [{ key, down: true }, { wait: 700 }, { key, down: false }, { wait: 300 }]);
  const round = async (game: string) => {
    const world = page(`Object.assign(document, canvas); ${YARD} list.splice(1, 3); feet.length = 0; ${game}`, 0, { canvas }), result = await run({ fast: true, durationMs: 12_000, script: steps('D', 'W', 'A', 'S', 'D', 'W', 'A', 'S', 'D', 'A') }, host(world.evaluate).value);
    expect(world.errors).toEqual([]);
    return result.watch!;
  };
  const after = (one: string, slack: number) => `const dx = hero.x - ${one}.x, dy = hero.y + ${slack} - ${one}.y, far = Math.hypot(dx, dy), by = Math.min(far, 260 * dt); ${one}.x += dx / (far || 1) * by; ${one}.y += dy / (far || 1) * by;`;
  it('takes for the hero who goes where the held keys point, and names the giant on top of them', async () => {
    const watch = await round(`const duke = thing('duke_walk_1', 1100, 200, 150, 200); list.push(duke); let clock = 0; every(dt => { move(dt); clock += dt; if (clock > 5) { ${after('duke', 30)} } });`);
    expect(watch.hidden).toMatchObject([{ name: 'duke_walk' }]);
    expect(gameWatchLines(watch).join('\n')).toMatch(/Nobody could see the hero for \d+(?:\.\d)? s behind duke_walk/);
    expect(checkedGameWatchReport(watch)).toEqual(watch);
    expect(checkedGameWatchReport({ ...watch, hidden: [{ name: 'duke' }] })).toBeNull();
  });
  it('says nothing when nobody answers to the keys, and nothing about whoever runs after the hero', async () => {
    expect((await round(`const orc = thing('orc', 300, 400, 40, 80), wall = thing('wall', 640, 520, 700, 400); list.splice(list.indexOf(hero), 1); list.push(orc, wall); let clock = 0; every(dt => { clock += dt; orc.x = 640 + Math.sin(clock) * 200; });`)).hidden).toBeUndefined();
    expect((await round(`const pet = thing('pet', 600, 500, 30, 50), bear = thing('bear', 600, 520, 120, 160, full, { above: 2 }); list.push(pet, bear); every(dt => { move(dt); pet.x += (hero.x - 150 - pet.x) * dt * 5; pet.y += (hero.y - 100 - pet.y) * dt * 5; bear.x = pet.x; bear.y = pet.y + 20; });`)).hidden).toBeUndefined();
  });
});

describe('what counts as hidden', () => {
  /** Every tenth of a second one moment. */
  const moments = (from: number, count: number, part: number, name = 'tree', x = 10): GameHiddenMoment[] => Array.from({ length: count }, (_, i) => [from + i * 100, part, name, x, 20]);
  it('needs a second at a stretch, names the worst first and forgets no other time', () => {
    expect(gameHiddenOf([...moments(0, 6, 0.95), ...moments(5000, 8, 0.9)])).toEqual([]);
    // Under a bar with gaps something of the hero shows again and again.
    expect(gameHiddenOf(Array.from({ length: 30 }, (_, i): GameHiddenMoment => [i * 100, i % 3 ? 0.74 : 0.86, 'slots', 10, 20]))).toEqual([]);
    // A leg that shows for a moment in between does not make it two times.
    const found = gameHiddenOf([...moments(0, 12, 0.9, 'tree'), ...moments(3000, 5, 0.9, 'tree'), ...moments(9000, 10, 0.95, 'duke', 70), ...moments(10_000, 2, 0.72, 'duke'), ...moments(10_200, 12, 0.9, 'duke')]);
    expect(found).toEqual([{ name: 'duke', seconds: 2.4, times: 1, at: [70, 20] }, { name: 'tree', seconds: 1.2, times: 2, at: [10, 20] }]);
    const [first, second] = gameHiddenLines(found, 'walk');
    expect(first).toMatch(/^Nobody could see the hero for 2\.4 s behind duke \(at 70, 20\)\. .*see-through.*outline/);
    expect(second).toBe('Nobody could see the hero for 1.2 s behind tree (at 10, 20), 2 times in this walk.');
  });
});
