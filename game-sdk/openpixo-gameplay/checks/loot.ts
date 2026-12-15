import { addItem, createInventory, exchangeItems, itemCount, moveStack, removeItem, useItem } from '../inventory.ts';
import { rollEquipment, rollLoot } from '../loot.ts';
import { equip, statValue, unequip } from '../equipment.ts';

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error(label);
}

function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid inventory or loot input to be rejected');
}

const empty = createInventory(2, 3);
const herbs = addItem(empty, 'herb', 3)!;
const split = moveStack(herbs, 0, 1, 2)!;
check(split.stacks[0]!.quantity === 1 && split.stacks[1]!.quantity === 2 && herbs.stacks.length === 1, 'split a stack');
check(moveStack(split, 1, 0)!.stacks[0]!.quantity === 3 && !moveStack(split, 0, 2), 'merge within capacity');
const mixed = addItem(herbs, 'tea')!;
check(moveStack(mixed, 0, 1)?.stacks[0]?.itemId === 'tea' && !moveStack(mixed, 0, 1, 1), 'swap whole stacks');
check(!useItem(mixed, 'tea', 10, () => null) && !useItem(mixed, 'soup', 2, () => 4), 'no wasted consumables');
const healed = useItem(mixed, 'tea', 2, hp => hp + 2)!;
check(healed.state === 4 && !itemCount(healed.bag, 'tea'), 'apply item effect once');
const bag = addItem(empty, 'herb', 5);
check(bag && bag.stacks[0]?.quantity === 3 && bag.stacks[1]?.quantity === 2, 'split stack');
check(!empty.stacks.length, 'adding preserves original bag');
check(addItem(bag, 'herb', 2) === null && !addItem(bag, 'berry'), 'no room for all items');
check(removeItem(bag, 'herb', 6) === null && itemCount(bag, 'herb') === 5, 'insufficient stock is atomic');
const reduced = removeItem(bag, 'herb', 3);
check(reduced && reduced.stacks.length === 1 && itemCount(reduced, 'herb') === 2, 'remove across slots');
check(addItem(reduced, 'herb')?.stacks.length === 1, 'fill an existing stack first');
const cost = [{ itemId: 'herb', quantity: 2 }];
const tea = { itemId: 'tea', quantity: 1 };
check(!exchangeItems(bag, cost, [tea, { itemId: 'sugar', quantity: 1 }]), 'no partial reward');
check(!exchangeItems(bag, [...cost, ...cost, ...cost], [tea]), 'no double spending');
const crafted = exchangeItems(bag, cost, [tea]);
check(crafted && itemCount(crafted, 'tea') === 1 && itemCount(crafted, 'herb') === 3, 'reuse freed slot');
check(itemCount(bag, 'herb') === 5 && !itemCount(bag, 'tea'), 'transactions preserve input');
check(!addItem(createInventory(0), 'leaf'), 'zero slots');
rejects(() => createInventory(-1));
rejects(() => createInventory(3, 0));
rejects(() => addItem(empty, ' ', 1));
rejects(() => removeItem(bag, 'herb', 0.5));
rejects(() => addItem({ ...bag, stackLimit: 2 }, 'tea'));
rejects(() => addItem(JSON.parse('{"stacks":[],"stackLimit":1}'), 'tea'));

const rows = [
  { itemId: 'herb', chance: 1, quantity: 2 },
  { itemId: 'tea', chance: 0, quantity: 1 },
  { itemId: 'gem', chance: 0.6, quantity: 1 },
];
const drop = rollLoot(1, rows);
check(drop.seed === 2165703038 && drop.drops.length === 2 && drop.drops[1]?.itemId === 'gem', 'seeded independent loot');
const received = exchangeItems(empty, [], drop.drops);
check(received && itemCount(received, 'herb') === 2 && !itemCount(received, 'tea'), 'content drops fit inventory');
check(rollLoot(0, []).seed === 0, 'empty table leaves seed unchanged');
const first = rollLoot(1, rows.slice(0, 2));
const second = rollLoot(JSON.parse(JSON.stringify(first)).seed, rows.slice(2));
check(second.seed === drop.seed && second.drops[0]?.itemId === 'gem', 'resume a roll after saving');
rejects(() => rollLoot(-1, []));
rejects(() => rollLoot(2 ** 32, []));
rejects(() => rollLoot(0, [{ ...tea, chance: NaN }]));
rejects(() => rollLoot(0, [{ ...tea, chance: 1.01 }]));
rejects(() => rollLoot(0, [{ ...tea, chance: 1, quantity: 0 }]));

const base = { id: 'pin-01', slot: 'pin', power: 2 };
const triple = rollEquipment(12, base, { affixCount: 3 });
check(new Set(triple.item.affixes).size === 3 && triple.item.affix === triple.item.affixes[0], 'three unique modifiers');
check(triple.item.bonuses.speed === 1 && triple.item.bonuses.defense === 2, 'all rolled affixes contribute stats');
rejects(() => rollEquipment(1, base, { affixCount: 4 }));
const pair = equip(equip([], { ...triple.item, setId: 'fog' }), { id: 'ring', slot: 'finger', setId: 'fog', bonuses: {} });
const sets = [{ setId: 'fog', pieces: 2, bonuses: { speed: 3 } }];
check(statValue(5, 'speed', pair, sets) === 9 && statValue(5, 'speed', unequip(pair, 'finger'), sets) === 6, 'set breaks on removal');
const rarity = { id: 'rare', weight: 1, bonuses: { power: 3 } };
const custom = {
  rarities: [{ ...rarity, id: 'disabled', weight: 0 }, rarity],
  affixes: [{ id: 'bright', weight: 0.25, bonuses: { power: 1, speed: 2 } }],
};
const rolled = rollEquipment(drop.seed, base, custom);
check(rolled.item.rarity === 'rare' && rolled.item.affix === 'bright', 'weighted labels');
check(rolled.item.bonuses['speed'] === 2, 'custom stats are readable on the drop');
const equipped = equip([], rolled.item);
check(statValue(2, 'power', equipped) === 8 && statValue(0, 'speed', equipped) === 2, 'equipment adds both modifiers');
check(JSON.stringify(rolled) === JSON.stringify(rollEquipment(drop.seed, base, custom)), 'deterministic gear');
check(rollEquipment(0, base).item.rarity !== rollEquipment(1800, base).item.rarity, 'different seeds vary rarity');
rejects(() => rollEquipment(0, base, { rarities: [] }));
rejects(() => rollEquipment(0, base, { affixes: [{ ...rarity, weight: 0 }] }));
rejects(() => rollEquipment(0, base, { affixes: [{ ...rarity, weight: -1 }] }));
rejects(() => rollEquipment(0, base, { affixes: [{ ...rarity, bonuses: { power: Infinity } }] }));
console.log('Inventory and loot checks passed');
