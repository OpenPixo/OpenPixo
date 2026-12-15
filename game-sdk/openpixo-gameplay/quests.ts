import type { exchangeItems, Inventory, Stack } from './inventory.js';

export interface Reply {
  readonly id: string;
  readonly label: string;
  readonly next: string;
  /** Show after this many milestones. Choosing the reply can complete the next milestone. */
  readonly requires?: number;
  readonly event?: string;
}

export interface Dialogue {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
  readonly replies: readonly Reply[];
}

export interface Quest {
  readonly id: string;
  readonly milestones: readonly string[];
  /** The first dialogue is the entry point. */
  readonly dialogue: readonly Dialogue[];
  readonly costs?: readonly Stack[];
  readonly rewards: readonly Stack[];
}

export interface QuestState {
  readonly questId: string;
  readonly node: string;
  readonly progress: number;
  readonly claimed: boolean;
}

function distinct(ids: readonly string[]) {
  return ids.every(id => id.trim()) && new Set(ids).size === ids.length;
}

export function startQuest(quest: Quest): QuestState {
  const entry = quest.dialogue[0];
  const ids = quest.dialogue.map(node => node.id);
  if (!entry || !quest.id.trim() || !distinct(ids) || !quest.milestones.length || !distinct(quest.milestones)) {
    throw new RangeError('Expected quest ID, distinct milestones and dialogue nodes');
  }
  for (const node of quest.dialogue) {
    if (!distinct(node.replies.map(reply => reply.id))) throw new RangeError('Invalid reply IDs');
    for (const reply of node.replies) {
      const count = reply.requires ?? 0;
      if (!ids.includes(reply.next) || !Number.isInteger(count) || count < 0 || count > quest.milestones.length
        || (reply.event !== undefined && !quest.milestones.includes(reply.event))) {
        throw new RangeError('Invalid reply branch');
      }
    }
  }
  return { questId: quest.id, node: entry.id, progress: 0, claimed: false };
}

/** Only the current milestone advances. A repeated notification cannot skip objectives. */
export function advanceQuest(quest: Quest, state: QuestState, event: string): QuestState {
  readDialogue(quest, state);
  return quest.milestones[state.progress] === event ? { ...state, progress: state.progress + 1 } : state;
}

export function readDialogue(quest: Quest, state: QuestState): Dialogue {
  const node = quest.dialogue.find(entry => entry.id === state.node);
  if (!node || state.questId !== quest.id || !Number.isInteger(state.progress) || state.progress < 0
    || state.progress > quest.milestones.length || typeof state.claimed !== 'boolean'
    || (state.claimed && state.progress !== quest.milestones.length)) throw new RangeError('Invalid quest state');
  return { ...node, replies: node.replies.filter(reply => (reply.requires ?? 0) <= state.progress) };
}

export function chooseReply(quest: Quest, state: QuestState, id: string): QuestState | null {
  const reply = readDialogue(quest, state).replies.find(candidate => candidate.id === id);
  if (!reply) return null;
  const next = reply.event ? advanceQuest(quest, state, reply.event) : state;
  return { ...next, node: reply.next };
}

/** Supply exchangeItems and keep both returned values. Failure leaves the reward claimable. */
export function claimQuest(quest: Quest, state: QuestState, bag: Inventory, exchange: typeof exchangeItems,
  onClaim?: (questId: string) => void): { state: QuestState; bag: Inventory } | null {
  readDialogue(quest, state);
  if (state.claimed || state.progress !== quest.milestones.length) return null;
  const paid = exchange(bag, quest.costs ?? [], quest.rewards);
  if (!paid) return null;
  onClaim?.(quest.id);
  return { state: { ...state, claimed: true }, bag: paid };
}

/** An optional first quest for a board starter. Each game owns its listeners and reward bag. */
export function createBoardQuest(milestones: readonly string[], modules: Record<string, unknown>, saved?: unknown) {
  const events = modules.events as typeof import('./events.js');
  const inventory = modules.inventory as typeof import('./inventory.js');
  if (!events || !inventory) throw new Error('Board quests require events and inventory');
  const bus = events.createEventBus<{ action: string }>();
  const quest: Quest = {
    id: milestones.join('/'), milestones,
    dialogue: [{ id: 'start', speaker: 'Guild', text: 'Complete the objectives to earn a guild seal.', replies: [] }],
    rewards: [{ itemId: 'guild-seal', quantity: 1 }],
  };
  let state = startQuest(quest);
  let bag = inventory.createInventory(1, 1);
  function advance(action: string) {
    const next = milestones[state.progress];
    // A different crop, tower cell or card still counts for the corresponding objective.
    if (!next || (action !== next && !action.startsWith(next + '-'))) return;
    state = advanceQuest(quest, state, next);
    const reward = claimQuest(quest, state, bag, inventory.exchangeItems);
    if (reward) ({ state, bag } = reward);
  }
  const seals = () => inventory.itemCount(bag, 'guild-seal');
  if (saved !== undefined) {
    const data = saved as { questId: string; progress: number; seals: number };
    if (data?.questId !== quest.id || !Number.isSafeInteger(data.progress) || data.progress < 0
      || data.progress > milestones.length) throw new RangeError('Invalid quest progress');
    // Reconstruct the deterministic reward in a fresh bag before accepting the save.
    for (const action of milestones.slice(0, data.progress)) advance(action);
    if (data.seals !== seals()) throw new RangeError('Invalid quest reward');
  }
  bus.on('action', advance);
  return {
    act: (action: string) => bus.emit('action', action),
    state: () => ({ progress: state.progress, total: milestones.length, next: milestones[state.progress] ?? null,
      claimed: state.claimed, seals: seals() }),
    save: () => ({ questId: quest.id, progress: state.progress, seals: seals() }),
  };
}
