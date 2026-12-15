import { createKit, demoSteps } from '../survival-craft.ts';
import { createPlatformer } from '../platformer.ts';
import * as inventory from '../inventory.ts';
import * as building from '../building.ts';
import * as crafting from '../crafting.ts';
import * as world from '../world.ts';
import * as persistence from '../persistence.ts';
import * as controller from '../controller.ts';
import * as combat from '../combat.ts';
import * as ai from '../enemy-ai.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}
function rejects(fn: () => unknown) {
  try { fn(); } catch (err) { if (err instanceof RangeError) return; throw err; }
  throw new Error('Expected invalid action or save to be rejected');
}

const camp = () => createKit({}, { inventory, building, crafting, world });
const first = camp();
rejects(() => first.act('build'));
for (const id of demoSteps) {
  if (id === 'build') {
    const before = first.save();
    rejects(() => first.act('build', 0));
    check(first.save() === before, 'blocked sites never cost materials');
    first.act('rotate');
    first.act('build', 2);
    check(first.state().occupied.join() === '2,7', 'rotated placement');
  } else first.act(id);
  const copy = camp();
  copy.load(first.save());
  check(JSON.stringify(copy.state()) === JSON.stringify(first.state()), 'camp round trip');
}
const saved = first.save();
const cabin = camp();
cabin.load(saved);
cabin.act('gather');
cabin.act('upgrade');
check(cabin.state().insulated && !cabin.state().wood, 'pay for insulation once');
rejects(() => cabin.act('upgrade'));
const bad = JSON.parse(saved);
bad.turns.push({ id: 'craft' });
rejects(() => first.load(JSON.stringify(bad)));
check(first.save() === saved, 'bad turn cannot replace live camp');
for (let i = 0; i < 20 && first.state().phase === 'camp'; i++) first.act(first.actions()[0]!.id);
check(first.state().phase === 'won', 'survive with a camp');
const outside = camp();
for (let i = 0; i < 3 && outside.state().phase === 'camp'; i++) outside.act('sleep');
check(outside.state().phase === 'defeated', 'unprotected nights cost health');
outside.act('restart');
check(outside.state().nights === 0, 'fresh camp');

check(ai.patrolAxis(3, 1, 32, 0, 10).position === 5 && ai.patrolAxis(3, 1, 32, 0, 10).direction === -1, 'patrol reflection');
check(ai.bossStage(3, 10, [0.7, 0.3]) === 3, 'boss threshold');
rejects(() => ai.bossStage(1, 3, [0.25, 0.75]));
const make = () => createPlatformer({ 'enemy-ai': ai, persistence, combat, controller });
const game = make();
const moveTo = (x: number) => game.tick(Math.max(0, x - game.state().x) / 360, 1);
function fight() {
  for (let i = 0; game.state().enemyHp && i < 6; i++) {
    check(game.act('strike') && !game.act('strike'), 'strike cooldown');
    game.tick(0.2);
  }
  check(game.state().enemyHp === 0, 'clear the ledge');
}
for (let level = 1; level <= 3; level++) {
  check(game.state().level === level, 'advance after reaching the flag');
  if (level === 1) fight();
  for (const [index, platform] of game.state().ledges.entries()) {
    if (index === 0) continue;
    const edge = game.state().ledges[index - 1]![1]!;
    moveTo(edge - 55);
    game.act('jump');
    game.tick(0.35, 1);
    const copy = make();
    copy.load(game.save());
    game.act('jump');
    game.tick(0.35, 1);
    copy.tick(0.35, 1);
    game.tick(0.5);
    copy.tick(0.5);
    check(copy.save() === game.save(), 'midair restore and no double jump');
    check(game.state().grounded && game.state().y === platform[2], 'one-way landing');
    if (level === 2 && index === 1 || level === 3 && index === 3) fight();
  }
  moveTo(1190);
}
check(game.state().phase === 'won' && game.state().kills === 3, 'clear all three passes');
const forged = JSON.parse(game.save());
forged.modules.session.hp = 99;
rejects(() => game.load(JSON.stringify(forged)));
check(game.state().phase === 'won', 'preserve current state on a bad load');
game.act('restart');
game.tick(1.4, 1);
check(game.state().falls === 1 && game.state().hp === 4, 'fall and respawn');
const defeat = make();
defeat.act('strike');
defeat.tick(10);
check(defeat.state().phase === 'defeated', 'enemy attack ends the game');
console.log('Camp and action platformer checks passed');
