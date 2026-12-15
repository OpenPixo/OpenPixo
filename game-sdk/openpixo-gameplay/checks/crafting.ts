import { placeBuilding, placementCells, upgradeBuilding } from '../building.ts';
import { advanceCrafts, craft, queueCraft } from '../crafting.ts';
import { createEventBus } from '../events.ts';
import { addItem, createInventory, exchangeItems, itemCount } from '../inventory.ts';
import { advanceQuest, chooseReply, claimQuest, readDialogue, startQuest, type Quest } from '../quests.ts';

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error(label);
}
function rejects(fn: () => unknown) {
  try { fn(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid rules to be rejected');
}

const bag = addItem(createInventory(1, 8), 'wood', 6)!;
const recipe = { ingredients: [{ itemId: 'wood', quantity: 3 }], products: [{ itemId: 'plank', quantity: 1 }] };
const job = queueCraft(bag, [], recipe, 500, exchangeItems)!;
const stuck = advanceCrafts(job.bag, job.queue, 600, exchangeItems);
check(stuck.blocked && stuck.queue[0]!.remainingMs === 0 && itemCount(stuck.bag, 'wood') === 3, 'defer delivery when full');
const secondJob = queueCraft(stuck.bag, stuck.queue, recipe, 400, exchangeItems)!;
check(!queueCraft(secondJob.bag, secondJob.queue, recipe, 400, exchangeItems), 'reserve ingredients once');
const midway = advanceCrafts(secondJob.bag, JSON.parse(JSON.stringify(secondJob.queue)), 250, exchangeItems);
check(!midway.blocked && midway.completed === 1 && midway.queue[0]!.remainingMs === 150, 'deliver after making space');
const ready = advanceCrafts(midway.bag, midway.queue, 150, exchangeItems);
check(ready.completed === 1 && !ready.queue.length && itemCount(ready.bag, 'plank') === 2, 'finish on deadline');
rejects(() => advanceCrafts(bag, [], -1, exchangeItems));
rejects(() => queueCraft(bag, [], recipe, 0, exchangeItems));
check(!craft(bag, recipe, exchangeItems), 'a partial batch would need an extra slot');
check(!craft(bag, recipe, exchangeItems, 3) && itemCount(bag, 'wood') === 6, 'missing materials preserve stock');
rejects(() => craft(bag, recipe, exchangeItems, 0));
rejects(() => craft(bag, recipe, exchangeItems, Number.MAX_SAFE_INTEGER));
rejects(() => craft(bag, { ...recipe, ingredients: [{ itemId: 'wood', quantity: 0.5 }] }, exchangeItems, 2));
const boards = craft(bag, recipe, exchangeItems, 2);
check(boards && itemCount(boards, 'plank') === 2 && itemCount(boards, 'wood') === 0, 'recycle freed slot for output');

const grid = { width: 3, height: 4, isBlocked: ({ x, y }: { x: number; y: number }) => x === 2 && y === 2 };
const footprint = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }];
const shed = { id: 'shed', footprint, cost: [{ itemId: 'plank', quantity: 1 }] };
const origin = { x: 1, y: 1 };
check(!placeBuilding(boards, exchangeItems, grid, [], shed, origin), 'outside map');
check(!placementCells(grid, [], footprint, origin, 1), 'rotated cell overlaps terrain');
check(!placeBuilding(bag, exchangeItems, grid, [], shed, origin, 3), 'missing construction materials');
const built = placeBuilding(boards, exchangeItems, grid, [], shed, origin, 3);
check(built && itemCount(built.bag, 'plank') === 1, 'rotate to fit beside terrain');
check(JSON.stringify(built.buildings[0]!.cells) === JSON.stringify([
  { x: 1, y: 3 }, { x: 1, y: 2 }, { x: 1, y: 1 }, { x: 2, y: 3 },
]), 'rotate around bounding box');
check(!placeBuilding(built.bag, exchangeItems, grid, built.buildings, shed, origin, 3), 'occupied cells');
const improved = upgradeBuilding(built.bag, exchangeItems, grid, built.buildings, 0, shed.id, { ...shed, id: 'workshop' });
check(improved && improved.buildings[0]?.rotation === 3 && improved.bag.stacks.length === 0, 'upgrade keeps orientation and pays once');
check(!upgradeBuilding(built.bag, exchangeItems, grid, improved.buildings, 0, shed.id, { ...shed, id: 'workshop' }), 'reject repeated upgrade');
check(itemCount(built.bag, 'plank') === 1 && built.buildings.length === 1, 'overlap preserves materials and buildings');
rejects(() => placementCells(grid, [], [...footprint, footprint[0]!], origin));
rejects(() => placementCells(grid, [], footprint, origin, -1));

const quest: Quest = {
  id: 'workshop', milestones: ['accept', 'build', 'report'],
  dialogue: [
    { id: 'offer', speaker: 'Finn', text: 'Can you build a shed?', replies: [
      { id: 'yes', label: 'Yes', next: 'working', event: 'accept' },
      { id: 'later', label: 'Later', next: 'offer' },
    ] },
    { id: 'working', speaker: 'Finn', text: 'Bring me a spare plank.', replies: [
      { id: 'done', label: 'It is ready', next: 'thanks', requires: 2, event: 'report' },
    ] },
    { id: 'thanks', speaker: 'Finn', text: 'Thank you!', replies: [] },
  ],
  costs: shed.cost, rewards: [{ itemId: 'gem', quantity: 1 }],
};
const initial = startQuest(quest);
check(chooseReply(quest, initial, 'later')?.progress === 0, 'decline branch');
const accepted = chooseReply(quest, initial, 'yes')!;
check(!readDialogue(quest, accepted).replies.length && !chooseReply(quest, accepted, 'done'), 'hide and refuse locked replies');
check(advanceQuest(quest, accepted, 'report') === accepted, 'ignore events out of order');
check(!claimQuest(quest, accepted, built.bag, exchangeItems), 'incomplete');
const completed = advanceQuest(quest, accepted, 'build');
check(advanceQuest(quest, completed, 'build') === completed, 'duplicate event');
const reported = chooseReply(quest, completed, 'done')!;
const events = createEventBus<{ claimed: string }>();
const claims: string[] = [];
events.on('claimed', id => claims.push(id));
const notify = (id: string) => events.emit('claimed', id);
check(!claimQuest(quest, reported, boards, exchangeItems, notify), 'full bag preserves reward');
const claimed = claimQuest(quest, reported, built.bag, exchangeItems, notify);
check(claimed && itemCount(claimed.bag, 'gem') === 1 && itemCount(claimed.bag, 'plank') === 0, 'trade plank for reward');
check(!claimQuest(quest, JSON.parse(JSON.stringify(claimed.state)), built.bag, exchangeItems, notify), 'already claimed after load');
check(claims.length === 1 && claims[0] === quest.id, 'one event on successful claim only');
rejects(() => claimQuest(quest, { ...reported, questId: 'other' }, built.bag, exchangeItems));
rejects(() => startQuest({ ...quest, dialogue: quest.dialogue.slice(0, 2) }));
console.log('Crafting, building and quest checks passed');
