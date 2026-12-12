import { createKit, defaultCards, demoSteps } from '../deckbuilder.ts';

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}
function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid deckbuilder input to be refused');
}

const kit = createKit();
rejects(() => kit.act('play'));
const snapshots = demoSteps.map(step => {
  kit.act(step);
  const resumed = createKit();
  resumed.load(kit.save());
  check(resumed.save() === kit.save(), 'round trip at ' + step);
  check(JSON.stringify(resumed.actions()) === JSON.stringify(kit.actions()), 'action choices after loading');
  return kit.state();
});
check(snapshots[0]!.hand > snapshots[1]!.hand, 'play a drawn card');
check(snapshots[2]!.discarded === 3 && snapshots[2]!.coins > snapshots[3]!.coins, 'cards discarded, reward spent');
check(snapshots[3]!.deckSize === 6 && snapshots[4]!.round === 2, 'add a card before round two');
for (const step of ['draw', 'play', 'play', 'play', 'discard', 'purchase-bloom', 'next-round', 'draw']) kit.act(step);
check(kit.state().handCards[0] === 'bloom', 'draw the purchased card first');
kit.state().handCards.length = 0;
check(kit.state().hand === 3, 'snapshot isolation');
for (const step of ['play', 'play', 'play', 'discard']) kit.act(step);
check(kit.state().phase === 'won', 'complete all encounters');
kit.act('restart');
check(kit.save() === createKit().save(), 'new deck');

const fail = createKit({ lives: 1 });
fail.act('draw');
fail.act('discard');
check(fail.state().phase === 'lost', 'miss the first goal');
const saved = fail.save();
rejects(() => fail.load('{"version":1,"run":{"phase":"shop"}}'));
check(fail.save() === saved, 'bad save rejected before mutation');
rejects(() => createKit({ handSize: 0 }));
rejects(() => createKit({ deck: ['absent'] }));
rejects(() => createKit({ cards: [...defaultCards, defaultCards[0]] }));
const custom = createKit({
  cards: [{ id: 'star', name: 'Star', points: 1, coins: 8, cost: 3 }],
  deck: ['star'], encounters: [{ name: 'Night', goal: 1, reward: 2 }],
});
for (const step of ['draw', 'play', 'discard']) custom.act(step);
check(custom.state().phase === 'won' && custom.state().coins === 10, 'custom deck, income and reward');
console.log('Deckbuilder checks passed');
