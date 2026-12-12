/** Count identical items by catalogue ID. Use a unique instance ID for rolled equipment. */
export interface Stack {
  readonly itemId: string;
  readonly quantity: number;
}

export interface Inventory {
  readonly capacity: number;
  readonly stackLimit: number;
  readonly stacks: readonly Stack[];
}

function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

function checkSize(capacity: number, stackLimit: number) {
  if (!Number.isSafeInteger(capacity) || capacity < 0 || !positive(stackLimit)
    || !Number.isSafeInteger(capacity * stackLimit)) throw new RangeError('Invalid inventory size');
}

/** Capacity counts slots. A stack occupies one slot, even when partly full. */
export function createInventory(capacity = 16, stackLimit = 99): Inventory {
  checkSize(capacity, stackLimit);
  return { capacity, stackLimit, stacks: [] };
}

function checkStack(itemId: string, quantity: number) {
  if (typeof itemId !== 'string' || !itemId.trim() || !positive(quantity)) {
    throw new RangeError('Expected an item ID and a positive quantity');
  }
}

export function itemCount(bag: Inventory, itemId: string): number {
  return bag.stacks.reduce((total, stack) => stack.itemId === itemId ? total + stack.quantity : total, 0);
}

/** Pay costs first so freed slots can receive rewards. A failed trade leaves the original bag intact. */
export function exchangeItems(bag: Inventory, costs: readonly Stack[], rewards: readonly Stack[]): Inventory | null {
  const { capacity, stackLimit } = bag;
  checkSize(capacity, stackLimit);
  if (!Array.isArray(bag.stacks) || bag.stacks.length > capacity) throw new RangeError('Invalid inventory slots');
  const stacks = bag.stacks.map(({ itemId, quantity }) => {
    checkStack(itemId, quantity);
    if (quantity > stackLimit) throw new RangeError('Stack exceeds its limit');
    return { itemId, quantity };
  });
  for (const { itemId, quantity } of costs) {
    checkStack(itemId, quantity);
    let left = quantity;
    for (let i = stacks.length - 1; i >= 0 && left; i--) {
      const stack = stacks[i]!;
      if (stack.itemId !== itemId) continue;
      const used = Math.min(stack.quantity, left);
      stack.quantity -= used;
      left -= used;
      if (!stack.quantity) stacks.splice(i, 1);
    }
    if (left) return null;
  }
  for (const { itemId, quantity } of rewards) {
    checkStack(itemId, quantity);
    let left = quantity;
    for (const stack of stacks) {
      if (!left) break;
      if (stack.itemId !== itemId) continue;
      const added = Math.min(stackLimit - stack.quantity, left);
      stack.quantity += added;
      left -= added;
    }
    if (left > (capacity - stacks.length) * stackLimit) return null;
    while (left > 0) {
      const added = Math.min(stackLimit, left);
      stacks.push({ itemId, quantity: added });
      left -= added;
    }
  }
  return { capacity, stackLimit, stacks };
}

export function addItem(bag: Inventory, itemId: string, quantity = 1): Inventory | null {
  return exchangeItems(bag, [], [{ itemId, quantity }]);
}

export function removeItem(bag: Inventory, itemId: string, quantity = 1): Inventory | null {
  return exchangeItems(bag, [{ itemId, quantity }], []);
}
