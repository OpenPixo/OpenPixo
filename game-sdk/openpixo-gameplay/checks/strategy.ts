// Run with Node 24. These checks need no renderer, server or external packages.
import * as rpg from '../rpg.ts';
import * as tactics from '../tactics.ts';
import * as management from '../management.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}

function rejects(fn: () => void, label: string) {
  try { fn(); } catch (error) {
    if (error instanceof RangeError || error instanceof SyntaxError) return;
    throw error;
  }
  throw new Error(label);
}

for (const module of [rpg, tactics, management]) {
  const kit = module.createKit();
  const copy = module.createKit(JSON.parse(JSON.stringify(module.defaultConfig)));
  for (const id of module.demoSteps) {
    const before = kit.save();
    rejects(() => kit.act('unknown'), 'unavailable action');
    rejects(() => kit.load('{}'), 'empty save');
    check(kit.save() === before, 'failure leaves state alone');
    copy.load(before);
    check(copy.actions().some(action => action.id === id), kit.title + ' missing action ' + id);
    kit.act(id);
    copy.act(id);
    check(JSON.stringify(copy.state()) === JSON.stringify(kit.state()), 'replay after reload');
  }
}

const battle = rpg.createKit();
battle.act('encounter');
const first = battle.state();
rejects(() => battle.act('victory'), 'cannot bypass battle');
battle.act('ability');
check(battle.state().enemyHp < first.enemyHp && battle.state().burn > 0, 'status applied');
const heroHp = battle.state().hp;
battle.act('victory');
check(battle.state().enemyHp === 0 && battle.state().hp === heroHp, 'no retaliation after defeat');
battle.act('encounter');
check(battle.state().enemyHp > first.enemyHp && battle.state().level > first.level, 'encounters scale');
for (let i = 0; i < 12 && battle.state().phase !== 'won'; i++) {
  const available = battle.actions();
  const choice = available.find(a => a.id === 'victory') ?? available.find(a => a.id === 'ability') ?? available[0]!;
  battle.act(choice.id);
}
check(battle.state().phase === 'won' && battle.state().encounter === 3, 'RPG campaign');
rejects(() => battle.act('ability'), 'battle ended');
const fragile = rpg.createKit({ maxHp: 1 });
fragile.act('encounter');
fragile.act('ability');
check(fragile.state().phase === 'defeat', 'loss condition');
fragile.act('restart');
check(fragile.state().phase === 'camp', 'restart');

const squad = tactics.createKit();
squad.act('start');
const round = squad.state().turn;
squad.act('move');
check(squad.state().distance > 0 && squad.state().inCover, 'move into cover');
squad.act('enemy-turn');
check(squad.state().turn > round, 'AI turn');
squad.act('resolve');
check(squad.state().actions > 0 && squad.state().hp === 9 && squad.state().enemyHp === 3, 'cover and counterattack');
for (const id of ['hold', 'enemy-turn', 'resolve']) squad.act(id);
check(squad.state().phase === 'won', 'skirmish victory');
squad.act('restart');
check(squad.state().phase === 'setup' && squad.state().actions === 0, 'skirmish restart');
const maze = tactics.createKit({ terrain: ['P#E', '...'] });
maze.act('start');
rejects(() => maze.act('move'), 'no moving through walls');
maze.act('hold');
maze.act('enemy-turn');
check(maze.state().enemyY === 1, 'AI routes around wall');
rejects(() => tactics.createKit({ terrain: ['P#E'] }), 'unreachable objective');

const shop = management.createKit();
rejects(() => shop.act('sell'), 'no sale before production');
shop.act('produce');
const batch = shop.state();
shop.act('sell');
const sale = shop.state();
check(batch.stock > sale.stock && sale.coins > batch.coins, 'sale');
shop.act('reinvest');
check(shop.state().coins < sale.coins && shop.state().capacity > sale.capacity, 'capital investment');
shop.act('advance');
const demand = shop.state().demand;
shop.act('raise');
check(shop.state().demand < demand, 'price affects demand');
rejects(() => management.createKit({ capacity: 1.5 }), 'invalid capacity');
rejects(() => shop.load(battle.save()), 'wrong save format');
const season = management.createKit();
for (let i = 0; i < 7; i++) {
  if (i) season.act('buy');
  season.act('produce');
  while (season.state().demand > season.state().stock) season.act('raise');
  season.act('sell');
  while (season.state().price > management.defaultConfig.price) season.act('lower');
  season.act('advance');
}
check(season.state().phase === 'won' && season.state().coins === 69, 'season profit after rent');
const broke = management.createKit({ startingCoins: 1 });
broke.act('advance');
check(broke.state().phase === 'bankrupt', 'bankruptcy after unpaid rent');

console.log('OpenPixo strategy kit checks passed');
