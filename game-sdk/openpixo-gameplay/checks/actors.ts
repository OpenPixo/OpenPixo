import { dodgeActor, moveActor, stepJump } from '../controller.ts';
import { decideEnemy, type EnemyPhase } from '../enemy-ai.ts';

function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}
function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Invalid actor input was accepted');
}

const origin = Object.freeze({ x: 0, y: 0 });
const east = { x: 1, y: 0 };
const free = () => false;
const diagonal = moveActor(origin, { x: 1, y: 1 }, 8, 0.5, free);
check(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 4) < 1e-9, 'diagonal speed capped');
check(moveActor(origin, { x: 0.5, y: 0 }, 8, 0.5, free).x === 2, 'analog movement');
check(moveActor(origin, east, 10, 0, free).x === 0, 'paused simulation');
const wall = ({ x }: { x: number }) => x >= 1 && x < 1.5;
const slide = moveActor(origin, { x: 3, y: 4 }, 10, 1, wall);
check(slide.x > 0 && slide.x < 1 && Math.abs(slide.y - 8) < 1e-9, 'slide along a thin wall');
check(dodgeActor(origin, { x: 0.1, y: 0 }, 4, free).x === 4, 'dodge distance independent of stick tilt');
check(dodgeActor(origin, east, 4, wall).x < 1, 'dodge respects obstacles');
check(dodgeActor(origin, origin, 4, free).x === 0, 'zero direction stays put');
check(moveActor(origin, east, 4, 1, p => p.x >= 1 && p.x <= 1.05, 0.025).x < 1, 'custom collision resolution');
rejects(() => moveActor(origin, east, 4, -1, free));
rejects(() => moveActor(origin, east, 4, 1, free, 0));
rejects(() => moveActor(origin, { x: NaN, y: 1 }, 4, 1, free));
rejects(() => dodgeActor(origin, east, Number.MAX_VALUE, free));

const jump = stepJump({ height: 0, velocity: 0 }, true, 0.25, 10, 20);
const apex = stepJump(jump, true, 0.25, 10, 20);
check(apex.height === 2.5 && apex.velocity === 0, 'no second impulse in midair');
const landed = stepJump(apex, false, 1, 10, 20);
check(landed.height === 0 && landed.velocity === 0, 'landing clamps to the floor');

let phase: EnemyPhase = 'idle';
for (const [distance, elapsed, next, hit] of [
  [9, 0, 'idle', false], [8, 0, 'chase', false], [1, 2, 'windup', false],
  [1, 0.44, 'windup', false], [1, 0.45, 'recover', true], [1, 0.74, 'recover', false],
  [1, 0.75, 'windup', false], [2, 0.45, 'recover', false], [9, 1, 'idle', false],
] as const) {
  const result = decideEnemy(distance, elapsed, phase);
  check(result.phase === next && result.hit === hit, phase + ' to ' + next);
  phase = result.phase;
}
const fast = { sense: 4, reach: 2, windup: 0.2, recovery: 0.5 };
check(decideEnemy(2, 0.2, 'windup', fast).hit, 'custom timing and reach');
check(decideEnemy(5, 0.5, 'recover', fast).phase === 'idle', 'custom detection range');
rejects(() => decideEnemy(-1, 0, 'idle'));
rejects(() => decideEnemy(1, Infinity, 'chase'));
rejects(() => decideEnemy(1, 0, 'windup', { sense: 2, reach: 3 }));
console.log('Actor movement and AI checks passed');
