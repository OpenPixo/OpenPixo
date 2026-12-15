import { createKit, defaultCrops, demoSteps } from '../farming.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}
function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid farming input to be refused');
}

const kit = createKit();
const positioned = createKit();
positioned.act('plant', 2);
check(positioned.state().fields[0]!.slot === 2, 'plant on the selected plot');
rejects(() => positioned.act('plant', 2));
positioned.act('plant-berry', 1);
positioned.act('sleep');
positioned.act('harvest');
const continued = createKit();
continued.load(positioned.save());
check(continued.state().fields[0]!.slot === 1, 'harvesting another plot must not move growing crops');
const old = JSON.parse(continued.save());
delete old.farm.fields[0].slot;
continued.load(JSON.stringify(old));
check(continued.state().fields[0]!.slot === 0, 'old saves use array order for positions');
old.farm.fields[0].slot = 3;
rejects(() => continued.load(JSON.stringify(old)));
old.farm.fields[0].slot = 0;
old.farm.fields.push({ ...old.farm.fields[0] });
rejects(() => continued.load(JSON.stringify(old)));
rejects(() => kit.act('harvest'));
const snapshots = demoSteps.map(step => {
  kit.act(step);
  const resumed = createKit();
  resumed.load(kit.save());
  check(resumed.save() === kit.save(), 'round trip at ' + step);
  check(JSON.stringify(resumed.actions()) === JSON.stringify(kit.actions()), 'restore choices');
  return kit.state();
});
check(snapshots[0]!.planted === 1 && snapshots[1]!.day === 2, 'plant and sleep');
check(snapshots[2]!.harvested === 2 && snapshots[3]!.coins > snapshots[2]!.coins, 'harvest and sell');
const sold = kit.save();
kit.act('sleep');
kit.act('plant');
kit.act('reload');
check(snapshots[3]!.reloads === 0 && snapshots[4]!.reloads === 1, 'a sale alone cannot count as a restore');
const restored = kit.save();
check(restored === JSON.stringify({ ...JSON.parse(sold), reloads: 2 }), 'reload restores money, calendar, crops and stock');
kit.state().inventory[0]!.harvest = 99;
check(kit.state().harvested === 1, 'snapshot isolation');
const season = createKit({ daysPerSeason: 1, plots: 1 });
season.act('plant-berry');
check(season.state().coins === 1, 'pay for seeds');
rejects(() => season.act('plant'));
season.act('sleep');
rejects(() => season.act('harvest'));
season.act('sleep');
check(season.state().season === 'Autumn', 'advance seasons');
season.act('harvest');
season.act('craft');
check(season.state().crafted === 1 && !season.state().harvested, 'craft from seasonal stock');
season.act('sell');
check(season.state().coins === 19, 'crafted sales');
rejects(() => season.act('plant-berry'));
season.act('plant-root');
season.act('sleep');
season.act('sleep');
check(season.state().year === 2 && season.state().ready === 1, 'continue into next year');
rejects(() => kit.load('{"version":1,"farm":{}}'));
rejects(() => kit.load(JSON.stringify({ ...JSON.parse(sold), reloads: -1 })));
check(kit.save() === restored, 'bad save rejected before mutation');
rejects(() => createKit({ plots: -1 }));
rejects(() => createKit({ crops: [] }));
rejects(() => createKit({ crops: [{ ...defaultCrops[0], days: 0 }] }));
rejects(() => createKit({ crops: [...defaultCrops].reverse() }).load(sold));
console.log('Farming checks passed');
