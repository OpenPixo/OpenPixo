/** Independent drop chances match the itemId, chance and quantity fields of a loot table. */
export interface LootRow {
  readonly itemId: string;
  readonly chance: number;
  readonly quantity: number;
}

export interface LootModifier {
  readonly id: string;
  readonly weight: number;
  readonly bonuses: Readonly<Record<string, number>>;
}

export interface EquipmentRollOptions {
  readonly rarities?: readonly LootModifier[];
  readonly affixes?: readonly LootModifier[];
}

const rarities: LootModifier[] = [
  { id: 'common', weight: 70, bonuses: {} },
  { id: 'rare', weight: 25, bonuses: { power: 2 } },
  { id: 'epic', weight: 5, bonuses: { power: 4 } },
];
const affixes: LootModifier[] = [
  { id: 'bright', weight: 5, bonuses: { power: 1 } },
  { id: 'sturdy', weight: 3, bonuses: { defense: 2 } },
  { id: 'swift', weight: 2, bonuses: { speed: 1 } },
];

// Same uint32 generator as the content editor. Store the returned seed with the run.
function checkSeed(seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Expected a uint32 loot seed');
}

function next(seed: number) {
  return (Math.imul(1664525, seed) + 1013904223) >>> 0;
}

function validId(id: string) {
  return typeof id === 'string' && !!id.trim();
}

/** Consume one random value per row, including guaranteed and disabled drops. */
export function rollLoot(seed: number, rows: readonly LootRow[]) {
  checkSeed(seed);
  const drops: { itemId: string; quantity: number }[] = [];
  for (const { itemId, chance, quantity } of rows) {
    if (!validId(itemId) || !Number.isFinite(chance) || chance < 0 || chance > 1
      || !Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('Invalid loot row');
    seed = next(seed);
    if (seed / 4294967296 < chance) drops.push({ itemId, quantity });
  }
  return { seed, drops };
}

function pick(seed: number, pool: readonly LootModifier[]) {
  let total = 0;
  for (const { id, weight, bonuses } of pool) {
    if (!validId(id) || !Number.isFinite(weight) || weight < 0 || !bonuses || typeof bonuses !== 'object'
      || Array.isArray(bonuses) || !Object.values(bonuses).every(Number.isFinite)) throw new RangeError('Invalid loot modifier');
    total += weight;
  }
  if (!total || !Number.isFinite(total)) throw new RangeError('Expected a positive total weight');
  const threshold = seed / 4294967296;
  let cumulative = 0;
  for (const modifier of pool) {
    cumulative += modifier.weight;
    if (threshold < cumulative / total) return modifier;
  }
  throw new RangeError('Invalid loot distribution');
}

/** Give each instance a unique ID. Pass the returned item directly to equip(). */
export function rollEquipment(seed: number, base: { id: string; slot: string; power: number }, options: EquipmentRollOptions = {}) {
  checkSeed(seed);
  if (!validId(base.id) || !validId(base.slot) || !Number.isFinite(base.power)) throw new RangeError('Invalid base equipment');
  const raritySeed = next(seed);
  const affixSeed = next(raritySeed);
  const rarity = pick(raritySeed, options.rarities ?? rarities);
  const affix = pick(affixSeed, options.affixes ?? affixes);
  const stats = new Map([['power', base.power]]);
  for (const modifier of [rarity, affix]) {
    for (const [stat, value] of Object.entries(modifier.bonuses)) {
      const sum = (stats.get(stat) ?? 0) + value;
      if (!Number.isFinite(sum)) throw new RangeError('Equipment bonus overflow');
      stats.set(stat, sum);
    }
  }
  const bonuses: Record<string, number> & { power: number } = { ...Object.fromEntries(stats), power: stats.get('power')! };
  return { seed: affixSeed, item: { id: base.id, slot: base.slot, rarity: rarity.id, affix: affix.id, bonuses } };
}
