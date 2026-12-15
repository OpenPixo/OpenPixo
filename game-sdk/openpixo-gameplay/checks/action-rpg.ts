import { createActionKit, demoSteps } from '../action-rpg.ts';
import * as abilities from '../abilities.ts';
import * as combat from '../combat.ts';
import * as controller from '../controller.ts';
import * as dungeon from '../dungeon.ts';
import * as enemy from '../enemy-ai.ts';
import * as equipment from '../equipment.ts';
import * as events from '../events.ts';
import * as inventory from '../inventory.ts';
import * as loot from '../loot.ts';
import * as map from '../map.ts';
import * as persistence from '../persistence.ts';
import * as progression from '../progression.ts';
import * as runs from '../runs.ts';
import * as status from '../status.ts';

const action = { abilities, combat, controller, 'enemy-ai': enemy, equipment, events, inventory, loot, map, persistence, progression, status };
const rogue = { ...action, dungeon, runs };
function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}
function rejects(fn: () => unknown, message: string) {
  try { fn(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error(message);
}

rejects(() => createActionKit({ ...action, runs }), 'runs require dungeon generation');
rejects(() => createActionKit(action, { seed: -1 }), 'invalid seed');
rejects(() => createActionKit(action, { cooldown: -1 }), 'negative cooldown');

for (const modules of [action, { ...action, dungeon }, rogue]) {
  const game = createActionKit(modules);
  const restored = createActionKit(modules);
  const observed: string[] = [];
  for (const id of ['defeatEnemy', 'collect', 'equip', 'enter'] as const) game.on(id, () => observed.push(id));
  check(!game.goTo({ x: 0, y: 0 }) && !game.act('collect') && !game.act('exit'), 'blocked cell or early reward');
  const start = game.state();
  for (const step of demoSteps) {
    check(game.state().next === step && game.act('next'), 'missing starter action ' + step);
    restored.load(game.save());
    const dt = step === 'move' ? 0.5 : 0.25;
    game.tick(dt);
    restored.tick(dt);
    check(restored.save() === game.save(), 'resume during ' + step);
    if (step === 'equip') check(game.state().power > start.power, 'equipped item affects stats');
  }
  if (modules === rogue) {
    check(game.state().phase === 'upgrade' && game.state().meta === 1, 'upgrade available after clearing');
    check(!game.act('exit') && game.act('vitality') && game.state().maxHp > start.maxHp, 'choose upgrade once');
  }
  check(observed.join() === 'defeatEnemy,collect,equip,enter', 'ordered gameplay events');
  check(game.state().room === 2 && game.state().phase === 'playing', 'second room');
  for (let i = 0; i < 120 && game.state().phase !== 'won'; i++) {
    const next = game.state().next;
    check(next !== 'restart', 'unexpected defeat');
    game.act('next');
    game.tick(0.5);
  }
  check(game.state().phase === 'won' && game.state().equipped === 3, 'clear all three rooms');
  restored.load(game.save());
  check(restored.act('restart') && restored.state().equipped === 0 && restored.state().hp === start.hp, 'restart after victory');
  if (modules === rogue) check(restored.state().meta === 3 && restored.state().attempts === 2, 'persistent run currency');
  if (modules === rogue) {
    check(game.state().canInvest && game.act('invest') && !game.act('invest'), 'pay once');
    restored.load(game.save());
    check(restored.act('restart') && restored.state().power === start.power + 1 && restored.state().meta === 1, 'legacy upgrade after reload');
  }
}

const defeat = createActionKit(rogue, { enemyAttack: 50 });
const dodge = createActionKit(action, { enemyHp: 100 });
dodge.act('move');
dodge.tick(0.5);
check(dodge.state().enemyPhase === 'windup' && dodge.act('dodge') && dodge.state().dodging, 'timed evasion');
dodge.tick(0.3);
check(!dodge.state().dodging && dodge.state().hp === dodge.state().maxHp, 'evasion expires');
defeat.tick(0.1, { x: 1, y: 0 });
defeat.tick(2);
check(defeat.state().phase === 'defeated' && !defeat.act('cast'), 'enemy attack ends a run');
check(defeat.act('restart') && defeat.state().attempts === 2, 'restart after defeat');

const caster = createActionKit(action, { enemyHp: 8 });
check(caster.act('cast') && !caster.act('cast') && caster.state().mana === 8, 'cooldown prevents double spending');
const burning = caster.save();
caster.tick(1);
check(caster.state().kills === 1 && caster.act('collect') && !caster.act('collect'), 'periodic damage and unique pickup');
caster.load(burning);
check(caster.act('dodge') && !caster.act('dodge'), 'dodge cooldown');
caster.tick(1);
check(caster.state().kills === 1, 'reload preserves timed damage');

function corrupt(save: string, changes: object) {
  const data = JSON.parse(save);
  Object.assign(data.modules.session, changes);
  return JSON.stringify(data);
}
const saved = caster.save();
for (const patch of [
  { player: { x: 0, y: 0 } }, { kills: 100 }, { equipped: 2 }, { phase: 'upgrade' },
  { ready: 1e9 }, { facing: { x: '1', y: 0 } }, { casts: -1 }, { enemyHp: 1 },
]) {
  rejects(() => caster.load(corrupt(saved, patch)), 'invalid save accepted ' + JSON.stringify(patch));
  check(caster.save() === saved, 'rejected save mutated the game');
}
const effects = JSON.parse(burning).modules.session.statuses;
effects[0].damage = 900;
rejects(() => caster.load(corrupt(burning, { statuses: effects })), 'forged effect');
rejects(() => caster.load(defeat.save()), 'incompatible settings');
rejects(() => caster.load('{'), 'invalid JSON');
console.log('Action RPG and roguelike checks passed');
