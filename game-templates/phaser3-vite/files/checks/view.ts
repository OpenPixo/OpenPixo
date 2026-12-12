// Node 24 runs these checks before the browser or Phaser is installed.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createView, readPerspective, type Point } from '../src/view.ts';

const config = JSON.parse(readFileSync(new URL('../src/openpixo-view.json', import.meta.url), 'utf8'));
readPerspective(config.perspective);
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
