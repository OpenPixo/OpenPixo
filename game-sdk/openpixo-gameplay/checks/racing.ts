import { createRace } from '../racing.ts';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
const gas = { throttle: 1, steer: 0 };
const race = createRace({ laps: 2 });
const start = race.state();
check(start.x === race.track.radius && start.z === 0 && start.heading === 0, 'start faces north');
check(start.lap === 0 && start.checkpoints === 0 && start.ghost === null, 'empty grid');
race.step(1, { throttle: 0, steer: 1 });
check(race.state().time === 0 && race.state().x === start.x, 'stationary car');
race.step(1, gas);
const moving = race.state();
check(moving.z < 0 && moving.speed > 0, 'accelerate');
const highFps = createRace();
for (let i = 0; i < 144; i++) highFps.step(1 / 144, gas);
check(highFps.state().z === moving.z && highFps.state().time === moving.time, 'frame rate independent');
highFps.step(1, { throttle: -1, steer: 0 });
check(highFps.state().speed === 0, 'braking cannot reverse through a gate');
const shoulder = createRace();
shoulder.step(3, { throttle: 1, steer: 1 });
const edge = shoulder.state();
const offset = Math.hypot(edge.x, edge.z) - shoulder.track.radius;
check(offset > 0 && offset <= shoulder.track.halfWidth + 1e-8, 'lane boundary');
check(edge.speed < moving.speed, 'shoulder slows the car');

let gates = 0;
for (let frame = 0; frame < 1200 && race.state().lap === 0; frame++) {
  race.step(1 / 60, gas);
  const state = race.state();
  check(state.checkpoints === gates || state.checkpoints === gates + 1, 'gates in order');
  gates = state.checkpoints;
}
const first = race.state();
check(first.lap === 1 && gates === race.track.gateCount && first.best === first.time, 'first lap');
check(first.ghost?.x === start.x, 'replay at lap start');
race.step(1, { throttle: -1, steer: 0 });
check(race.state().ghost?.z === moving.z, 'ghost follows recorded input even while braking');
race.step(20, gas);
const finish = race.state();
check(finish.finished && finish.lap === 2 && finish.checkpoints === gates * 2, 'finish after two laps');
check(finish.best !== null && finish.best <= first.time, 'preserve best time');
race.step(1, gas);
check(JSON.stringify(finish) === JSON.stringify(race.state()), 'finish freezes state');
for (const bad of [{ radius: 1 }, { gateCount: 1.5 }, { laps: 0 }, { maxSpeed: NaN }]) {
  let rejected = false;
  try { createRace(bad); } catch { rejected = true; }
  check(rejected, 'invalid track accepted');
}
console.log('Racing checks passed');
