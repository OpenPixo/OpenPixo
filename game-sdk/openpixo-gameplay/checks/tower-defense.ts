import { createKit, defaultConfig, demoSteps } from '../tower-defense.ts';

function check(ok: boolean, message: string) {
  if (!ok) throw new Error('Tower defense check failed: ' + message);
}
function rejects(fn: () => unknown) {
  try { fn(); } catch { return; }
  throw new Error('Invalid input was accepted');
}
const kit = createKit();
const placement = createKit({ startGold: 100 });
for (const [id, cell] of [['build', 22], ['build-24', 24], ['upgrade', 22], ['upgrade-1', 24]] as const) {
  check(placement.actions().find(action => action.id === id)?.cell === cell, 'target cell for ' + id);
  placement.act(id);
}
check(placement.actions().find(action => action.id === 'build')?.cell === 20, 'default build follows next site');
for (const id of ['target', 'strongest']) {
  const action = placement.actions().find(action => action.id === id);
  check(!!action && !('cell' in action), 'no cell for ' + id);
}
placement.act('target');
check(placement.actions().every(action => !('cell' in action)), 'no cell for wave resolution');
const before = kit.state();
for (const step of demoSteps) {
  check(kit.actions().some(a => a.id === step), 'demo action available');
  kit.act(step);
  const state = kit.state();
  if (step === 'build') {
    check(state.towers === 1 && state.gold === defaultConfig.startGold - defaultConfig.towerCost, 'purchase');
    check((state.path as number[]).length > (before.path as number[]).length, 'route detour');
    rejects(() => kit.act('clear'));
  }
  if (step === 'target') {
    check(Number(state.targets) > 0, 'target selected');
    rejects(() => kit.act('build'));
  }
  const restored = createKit();
  restored.load(kit.save());
  check(JSON.stringify(restored.state()) === JSON.stringify(state), 'exact restore');
}
check(Number(kit.state().kills) > 0 && kit.state().wave === 2, 'wave resolution');
kit.act('upgrade');
check(Number(kit.state().gold) < defaultConfig.startGold + Number(kit.state().kills) * defaultConfig.bounty, 'upgrade cost');
const afterUpgrade = kit.save();
kit.act('strongest');
kit.act('clear');
const replay = createKit();
replay.load(afterUpgrade);
replay.act('strongest');
replay.act('clear');
check(JSON.stringify(replay.state()) === JSON.stringify(kit.state()), 'deterministic replay');
const saved = kit.save();
for (const bad of ['{', 'null', '{}', '[]', JSON.stringify({ ...JSON.parse(saved), history: ['clear'] })]) {
  rejects(() => kit.load(bad));
  check(saved === kit.save(), 'failed load is atomic');
}
rejects(() => kit.act('unknown'));
rejects(() => createKit({ damage: NaN }));
rejects(() => createKit({ enemyHp: -1 }));
const wall = createKit({ startGold: 100 });
for (const id of ['build', 'build-13', 'build-31', 'build-4']) wall.act(id);
const openGate = wall.save();
rejects(() => wall.act('build-40'));
check(openGate === wall.save(), 'blocking the last route spends no gold');
const lane = wall.state().path as number[];
check(lane.includes(40), 'path crosses the only remaining gap');
lane.length = 0;
check((wall.state().path as number[]).length > 0, 'snapshot is detached');
const copy = createKit();
copy.load(openGate);
check(copy.save() === openGate, 'custom config and placements survive a round trip');
const loss = createKit({ baseHp: 1, enemyHp: 500 });
const win = createKit({ waves: 1, damage: 100 });
for (const step of demoSteps) { loss.act(step); win.act(step); }
check(loss.state().phase === 'lost' && win.state().phase === 'won', 'both outcomes');
check(!loss.actions().length && !win.actions().length, 'terminal states');
console.log('Tower defense module checks passed.');
