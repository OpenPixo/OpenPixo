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
