// Node 24 runs these checks before the browser or Phaser is installed.
import { strict as assert } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { createView, readPerspective, type Point } from '../src/view.ts';
import { createBoardSession, selectedKit, type Rules } from '../src/kit.ts';
import { kitConfig } from '../src/kit-data.ts';
import { roomView } from '../src/action-board.ts';

const config = JSON.parse(readFileSync(new URL('../src/openpixo-view.json', import.meta.url), 'utf8').replace(/^\uFEFF/u, ''));
readPerspective(config.perspective);
const kit = selectedKit(config.modules);
const json = (file: string) => {
  const url = new URL(`../src/${file}.json`, import.meta.url);
  return existsSync(url) ? JSON.parse(readFileSync(url, 'utf8').replace(/^\uFEFF/u, '')) : undefined;
};
const modules = Object.fromEntries(await Promise.all((config.modules ?? []).map(async (id: string) => {
  assert.match(id, /^[a-z][a-z0-9-]*$/);
  return [id, await import(`../src/openpixo/${id}.ts`)];
})));
if (modules.platformer) {
  const options = kitConfig('platformer', json('kit-data'), json('openpixo-content'));
  const run = modules.platformer.createPlatformer(modules, options);
  const restored = modules.platformer.createPlatformer(modules, options);
  run.act('strike');
  run.tick(0.25);
  run.act('strike');
  assert.equal(run.state().kills, 1);
  run.act('jump');
  run.tick(0.1, 1);
  assert.equal(run.state().jumps, 1);
  restored.load(run.save());
  assert.deepEqual(restored.state(), run.state(), 'Restore the jump and combo');
  console.log('Platformer checks passed');
} else if (modules['action-rpg']) {
  const { createActionKit } = modules['action-rpg'];
  const options = kitConfig('action-rpg', json('kit-data'), json('openpixo-content'));
  const project = createActionKit(modules, options);
  const restored = createActionKit(modules, options);
  project.act('next');
  project.tick(1 / 60);
  restored.load(project.save());
  assert.deepEqual(restored.state(), project.state(), 'Action save should restore progress');

  const run = createActionKit(modules);
  for (const mode of ['top-down-2d', 'isometric-2d'] as const) {
    const map = roomView(createView(mode, 1280, 720), run.state().rows);
    for (const p of [run.state().player, run.state().enemy, run.state().exit]) same(map.unproject(map.project(p)), p);
    const right = map.direction({ x: 1, y: 0 });
    const origin = map.project({ x: 0, y: 0 }), moved = map.project(right);
    assert.ok(moved.x > origin.x && Math.abs(moved.y - origin.y) < 1e-7);
  }
  const room = run.state().room;
  for (const step of ['move', 'cast', 'collect', 'equip', 'exit', ...(modules.runs ? ['power'] : [])]) {
    assert.equal(run.state().next, step);
    assert.ok(run.act('next'), 'Missing action ' + step);
    for (let i = 0; i < (step === 'move' ? 30 : 15); i++) run.tick(1 / 60);
  }
  assert.ok(run.state().room > room && run.state().phase === 'playing', 'Reach the next room');
  console.log('Action checks passed');
} else if (kit) {
  const rules: Rules = modules[kit];
  const data = kitConfig(kit, json('kit-data'), json('openpixo-content'));
  const project = createBoardSession(rules, data, modules);
  function roundTrip(session: typeof project, config: Record<string, unknown>) {
    let saved = '';
    session.save({ setItem(_key, value) { saved = value; } }, 'test');
    const restored = createBoardSession(rules, config, modules);
    restored.load({ getItem: () => saved }, 'test');
    const { saves, loads, ...expected } = session.state();
    assert.deepEqual(restored.state(), { ...expected, saves: 0, loads: 1 }, 'Restore game and objectives in a new session');
    assert.deepEqual(restored.actions(), session.actions(), 'Restore the next suggested action');
  }
  assert.ok(project.actions().length, 'There should be a legal first action');
  project.act(project.actions()[0].id);
  roundTrip(project, data);

  // Exercise the reference loop separately so rebalancing a campaign can change its winning route.
  const run = createBoardSession(rules, {}, modules);
  for (const step of rules.demoSteps) {
    const [action] = run.actions();
    assert.equal(action?.id, step, `Missing action ${step}`);
    const before = run.state();
    run.act(step);
    assert.notDeepEqual(run.state(), before, `No progress after ${step}`);
    roundTrip(run, {});
  }
  if (modules.quests) assert.equal(run.state().quest?.seals, 1, 'Earn the quest reward once');
  console.log(`Starter ${kit} checks passed (rules only). Check the running scene with a playtest.`);
}
assert.equal(readPerspective(null), 'top-down-2d');
assert.equal(readPerspective('hd-2d'), 'top-down-2d');
assert.throws(() => readPerspective('isometric-3d'));

function same(actual: Point, expected: Point) {
  assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-7,
    JSON.stringify({ actual, expected }));
}

for (const mode of ['side-2d', 'top-down-2d', 'isometric-2d', 'ui-2d'] as const) {
  const view = createView(mode, 1280, 720);
  for (const point of [{ x: 0, y: 0 }, { x: 3.8, y: 2.3 }, view.limit]) {
    same(view.unproject(view.project(point)), point);
  }
  const origin = view.project({ x: 0, y: 0 });
  const right = view.project(view.worldVector({ x: 1, y: 0 }));
  same(right, { x: origin.x + 1, y: origin.y });
}
const iso = createView('isometric-2d', 1280, 720);
const axis = iso.worldVector({ x: 1, y: 0 });
assert.ok(axis.x > 0 && axis.x === -axis.y);
assert.ok(iso.project({ x: 5, y: 7 }).y > iso.project({ x: 4, y: 6 }).y);
same(iso.project({ x: iso.limit.x / 2, y: iso.limit.y / 2 }), { x: 640, y: 380 });
const side = createView('side-2d', 1280, 720);
assert.ok(side.worldVector({ x: 0, y: -1 }).y > 0);
const board = createView('ui-2d', 1280, 720);
assert.deepEqual(board.cellAt(board.project({ x: 7.5, y: 4.5 })), { x: 7, y: 4 });
assert.equal(board.cellAt({ x: 0, y: 0 }), null);
assert.equal(board.cellAt(board.project(board.limit)), null);
console.log('Phaser view checks passed');
