// Run with Node 24, without Phaser, assets, timers or an installed package tree.
import { Run, runSeed } from './model.ts';

function check(ok: boolean, name: string) {
  if (!ok) throw new Error('SURVIVORS CHECK failed: ' + name);
}

const frame = 1 / 60;

// Two starts must differ. Only a seed in the address repeats a run.
check(runSeed('', () => 0.25) !== runSeed('', () => 0.5), 'new shuffle per run');
check(runSeed('?seed=7') === 7 && runSeed('?seed=0') === 0 && runSeed('?seed=x', () => 0) === 0, 'seed from the address');

// Replay at different display rates with the same seed and diagonal input.
const slow = new Run(23), fast = new Run(23);
for (let i = 0; i < 30; i++) slow.step(1 / 30, 1, -1);
for (let i = 0; i < 120; i++) fast.step(1 / 120, 1, -1);
check(Math.abs(Math.hypot(slow.x - 640, slow.y - 380) - slow.moveSpeed) < 0.001, 'diagonal speed');
check(JSON.stringify(slow.enemies) === JSON.stringify(fast.enemies) && slow.kills === fast.kills, 'seeded chase');
slow.paused = true;
const beforePause = JSON.stringify(slow.enemies);
slow.step(8, -1, 0);
check(slow.elapsed === 1 && JSON.stringify(slow.enemies) === beforePause, 'manual pause');

// A single large gem pays for two levels. Old clicks must not spend queued levels.
const levels = new Run();
Object.assign(levels.gems[0], { x: levels.x, y: levels.y, value: 10 });
levels.step(frame);
check(levels.level === 2 && levels.xp === 7 && !levels.gems[0].active, 'gem and XP overflow');
const beforeUpgrade = JSON.stringify([levels.enemies, levels.sparks, levels.gems, levels.elapsed]);
levels.step(3, 1, 0);
check(JSON.stringify([levels.enemies, levels.sparks, levels.gems, levels.elapsed]) === beforeUpgrade, 'upgrade pause');
const firstId = levels.offerId;
for (let i = 0; i < 2; i++) {
  check(levels.phase === 'upgrade' && levels.offers.length === 3 && new Set(levels.offers).size === 3, 'unique offers');
  if (i === 1) check(!levels.choose(levels.offers[0], firstId), 'stale card');
  check(levels.choose(levels.offers[0], levels.offerId), 'current card');
}
levels.step(frame);
check(levels.phase === 'playing' && levels.level === 3 && levels.xp === 2, 'one pickup, two levels');
check(Object.values(levels.ranks).reduce((a, b) => a + b, 0) === 2, 'one upgrade per level');

// Make one easy target. Its slot must be safe to use again on the next spawn.
const recycle = new Run(42, { pickupRadius: 120 });
const slot = recycle.enemies[0];
for (const e of recycle.enemies) e.active = e === slot;
Object.assign(slot, { x: recycle.x + 55, y: recycle.y });
recycle.step(0.5);
check(!slot.active && recycle.kills === 1 && recycle.xp === 1, 'one kill, one gem');
recycle.step(0.25);
check(slot.active && slot.hp > 0 && slot.flash === 0 && slot.age < 0.1 && recycle.kills === 1, 'enemy reuse');

const pressure = new Run(7, { maxHp: 100, spawnRate: 1000, fireInterval: 999, pickupRadius: 0 });
const opening = pressure.enemies.filter(e => e.active).length;
pressure.step(1);
check(pressure.enemies.filter(e => e.active).length <= opening + 12, 'spawn rate cap');
pressure.step(24);
check(pressure.enemies.length === 96 && pressure.enemies.every(e => e.active) && pressure.wave === 2, 'horde cap');

const timeout = new Run(3, { duration: 1 });
timeout.step(1 - frame);
check(timeout.phase === 'playing', 'one tick before dawn');
timeout.step(frame);
check(timeout.phase === 'won' && timeout.events.some(event => event.kind === 'won'), 'victory');
timeout.step(1);
check(timeout.elapsed === 1 && timeout.events.length === 0, 'end of run');

const hit = new Run(1, { maxHp: 1 });
Object.assign(hit.enemies[0], { x: hit.x, y: hit.y, hp: 99 });
hit.step(frame);
check(hit.hp === 0 && hit.phase === 'lost' && hit.events.some(event => event.kind === 'lost'), 'lethal collision');
levels.xp = levels.nextXp * 3;
levels.step(frame);
levels.restart();
check(levels.phase === 'playing' && levels.kills === 0 && levels.elapsed === 0 && levels.hp === levels.maxHp, 'restart');
check(levels.level === 1 && !levels.xp && !levels.offers.length && Object.values(levels.ranks).every(rank => !rank), 'reset progression');
check(!levels.sparks.some(s => s.active) && levels.gems.filter(g => g.active).length === 2, 'reset pickups and sparks');

console.log('SURVIVORS CHECK passed');
