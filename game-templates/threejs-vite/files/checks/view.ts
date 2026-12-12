// Run headless with Node 24. No WebGL renderer or browser required.
import setup from '../src/openpixo-view.json' with { type: 'json' };
import { OrthographicCamera, PerspectiveCamera, Vector3 } from 'three';
import { createCamera, groundAt, parsePerspective, projectToClient, resizeCamera } from '../src/view.ts';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

const landscape = { left: 38, top: 91, width: 1200, height: 675 };
const portrait = { left: 13, top: 47, width: 390, height: 844 };
for (const view of ['first-person-3d', 'third-person-3d', 'top-down-3d', 'isometric-3d', 'hd-2d', null] as const) {
  const camera = createCamera(parsePerspective(JSON.stringify({ perspective: view })));
  const parallel = view === 'top-down-3d' || view === 'isometric-3d';
  check(parallel ? camera instanceof OrthographicCamera : camera instanceof PerspectiveCamera, 'camera ' + view);
  const original = camera.position.clone();
  for (const rect of [landscape, portrait]) {
    resizeCamera(camera, rect.width, rect.height);
    check(camera.position.equals(original), 'resizing moved camera');
    const world = new Vector3(0.4, 0, view === 'first-person-3d' ? -4 : -0.25);
    const pixel = projectToClient(camera, rect, world);
    check(pixel, 'point clipped ' + view);
    const hit = groundAt(camera, rect, pixel.x, pixel.y);
    check(hit && world.distanceTo(hit) < 1e-7, 'pick mismatch ' + view);
    const midX = rect.left + rect.width / 2, midY = rect.top + rect.height / 2;
    const center = groundAt(camera, rect, midX, midY);
    if (view === 'first-person-3d') {
      check(center === null && !groundAt(camera, rect, midX, midY - 15), 'sky or horizon hit the ground');
    } else if (parallel) {
      check(center && center.length() < 1e-7, 'parallel view is off center');
    }
    check(!groundAt(camera, rect, rect.left - 1, midY), 'pointer outside canvas');
    check(!groundAt(camera, { ...rect, width: 0 }, midX, midY), 'hidden canvas');
    check(!groundAt(camera, rect, NaN, midY), 'invalid pointer');
  }
}
const topView = createCamera('top-down-3d');
resizeCamera(topView, landscape.width, landscape.height);
const north = groundAt(topView, landscape, landscape.left + landscape.width / 2, landscape.top);
check(north && north.z < 0 && Math.abs(north.x) < 1e-7, 'top edge must point towards negative Z');
const iso = createCamera('isometric-3d').getWorldDirection(new Vector3());
check(Math.abs(iso.x - iso.y) < 1e-7 && Math.abs(iso.y - iso.z) < 1e-7, 'unequal isometric axes');
const oldCamera = createCamera(null);
check(oldCamera.position.equals(new Vector3(3, 2.4, 4.2)), 'unconfigured camera changed');
check(!projectToClient(createCamera('first-person-3d'), landscape, new Vector3(0, 1.65, 4)), 'behind camera');

// Exercise each installed kit without a browser, including its public playtest state.
for (const id of (setup as { modules?: string[] }).modules ?? []) {
  if (id === 'exploration') {
    const sdk = await import('../src/openpixo/' + id + '.ts');
    const game = sdk.createExploration({ ...sdk.defaultMap, spawn: sdk.defaultMap.key });
    check(game.interact() === 'key' && game.state().inventory.includes('key'), 'key interaction');
    check(game.state().interactions === 1 && game.interact() === null, 'one pickup per key');
  }
  if (id === 'racing') {
    const sdk = await import('../src/openpixo/' + id + '.ts');
    const race = sdk.createRace();
    for (let i = 0; i < 6000 && !race.state().lap; i++) race.step(0.05, { throttle: 1, steer: 0 });
    const lap = race.state();
    check(lap.lap === 1 && lap.checkpoints === race.track.gateCount, 'checkpoint sequence');
    check(lap.best > 0 && (lap.finished || lap.ghost), 'best lap and ghost');
  }
}
console.log('Three.js view and installed kit checks passed');
