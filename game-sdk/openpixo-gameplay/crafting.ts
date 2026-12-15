import type { exchangeItems, Inventory, Stack } from './inventory.js';

export interface Recipe {
  readonly ingredients: readonly Stack[];
  readonly products: readonly Stack[];
}

/** Supply exchangeItems from inventory.ts. A batch pays for every craft before receiving any products. */
export function craft(bag: Inventory, recipe: Recipe, exchange: typeof exchangeItems, batches = 1): Inventory | null {
  if (!Number.isSafeInteger(batches) || batches < 1 || !recipe.ingredients.length || !recipe.products.length) {
    throw new RangeError('Expected a positive batch count, ingredients and products');
  }
  const scale = ({ itemId, quantity }: Stack): Stack => {
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(quantity * batches)) {
      throw new RangeError('Invalid recipe quantity');
    }
    return { itemId, quantity: quantity * batches };
  };
  return exchange(bag, recipe.ingredients.map(scale), recipe.products.map(scale));
}

export interface CraftJob {
  readonly remainingMs: number;
  readonly products: readonly Stack[];
}

/** Reserve ingredients now and snapshot the output so a later recipe edit cannot change a paid job. */
export function queueCraft(bag: Inventory, queue: readonly CraftJob[], recipe: Recipe, durationMs: number,
  exchange: typeof exchangeItems) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 1 || !recipe.ingredients.length || !recipe.products.length) {
    throw new RangeError('Invalid craft duration or recipe');
  }
  const products = recipe.products.map(({ itemId, quantity }) => {
    if (!itemId.trim() || !Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('Invalid craft product');
    return { itemId, quantity };
  });
  const paid = exchange(bag, recipe.ingredients, []);
  return paid && { bag: paid, queue: [...queue, { remainingMs: durationMs, products }] };
}

/** Jobs run one at a time. A full inventory holds the finished job at zero until delivery succeeds. */
export function advanceCrafts(bag: Inventory, queue: readonly CraftJob[], dtMs: number, exchange: typeof exchangeItems) {
  if (!Number.isSafeInteger(dtMs) || dtMs < 0) throw new RangeError('Invalid crafting interval');
  let completed = 0;
  for (const job of queue) {
    if (!Number.isSafeInteger(job.remainingMs) || job.remainingMs < 0 || !job.products.length) throw new RangeError('Invalid craft job');
    const remainingMs = Math.max(0, job.remainingMs - dtMs);
    const next = remainingMs ? null : exchange(bag, [], job.products);
    if (!next) {
      return { bag, completed, blocked: remainingMs === 0,
        queue: [{ ...job, remainingMs }, ...queue.slice(completed + 1)] };
    }
    bag = next;
    dtMs -= job.remainingMs;
    completed++;
  }
  return { bag, queue: [], completed, blocked: false };
}
