import { createExploration, defaultMap } from '../exploration.ts';

function check(ok: unknown, message: string) {
  if (!ok) throw new Error(message);
}
const forward = { forward: 1, strafe: 0, turn: 0 };
const locked = createExploration();
check(locked.interact() === null && locked.state().interactions === 0, 'cannot pick up at a distance');
check(locked.camera(5).z < 10.25 && locked.camera(4).z === 10 && locked.camera(0).z === locked.state().z, 'camera sweep against rear wall');
locked.step(4, forward);
check(locked.state().z > -2 && locked.interact() === 'locked', 'closed door collision and inventory check');
locked.step(1, { ...forward, forward: -1 });
check(locked.state().z > 2, 'free to move after contact');
const game = createExploration();
game.step(1, forward);
check(game.state().distance === 4 && game.interact() === 'key', 'move and collect');
game.state().inventory.length = 0;
check(game.state().inventory.length === 1 && game.interact() === null, 'item collected once');
game.step(1, forward);
check(game.interact() === 'opened' && !game.state().inventory.length, 'use key');
game.step(1.25, forward);
check(game.interact() === 'escaped' && game.state().interactions === 3, 'exit');
const final = JSON.stringify(game.state());
game.step(1, forward);
check(game.interact() === null && JSON.stringify(game.state()) === final, 'exit is final');
const obstructed = createExploration({ ...defaultMap, key: { x: 0, z: 5 },
  walls: [{ x: 0, z: 5.5, width: 1, depth: 0.1 }] });
check(obstructed.interact() === null, 'cannot reach through a wall');
const diagonal = createExploration();
diagonal.step(0.25, { ...forward, strafe: 1 });
check(Math.abs(diagonal.state().distance - 1) < 1e-9, 'diagonal speed normalized');
console.log('Exploration rules passed');
