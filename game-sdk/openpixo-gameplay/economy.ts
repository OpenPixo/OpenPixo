/** One item listing. Stock, demand and the merchant's budget are whole units. */
export interface Offer {
  itemId: string;
  basePrice: number;
  stock: number;
  demand: number;
  merchantCoins: number;
}

type Side = 'buy' | 'sell';
type Stack = { itemId: string; quantity: number };
type Exchange<Bag> = (bag: Bag, costs: readonly Stack[], rewards: readonly Stack[]) => Bag | null;

function count(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid shop amount');
  return value;
}

/**
 * Quote from the player's perspective. Each unit costs basePrice + demand - stock
 * (minimum one coin) just before it leaves the shop. Selling reverses that path.
 * Splitting an order into single trades therefore gives the same total.
 */
export function quoteTrade(offer: Offer, side: Side, quantity = 1): number | null {
  if (typeof offer.itemId !== 'string' || !offer.itemId.trim() || !count(offer.basePrice) || !count(quantity)
    || (side !== 'buy' && side !== 'sell')) throw new RangeError('Invalid trade');
  const stock = count(offer.stock);
  if (side === 'buy' && quantity > stock) return null;
  const highestStock = side === 'buy' ? stock : count(stock + quantity);
  const first = count(offer.basePrice + count(offer.demand)) - highestStock;
  // Sum the flat portion and the arithmetic progression in constant time.
  const flat = Math.min(quantity, Math.max(0, 1 - first));
  const rising = quantity - flat;
  return count(flat + rising * Math.max(1, first) + rising * (rising - 1) / 2);
}

/** Pass inventory.exchangeItems. Replace all three values only when the result is non-null. */
export function trade<Bag>(bag: Bag, coins: number, offer: Offer, side: Side, quantity: number, exchange: Exchange<Bag>) {
  const total = quoteTrade(offer, side, quantity);
  count(coins);
  count(offer.merchantCoins);
  if (total === null) return null;
  const buying = side === 'buy';
  if (total > (buying ? coins : offer.merchantCoins)) return null;
  const payment = buying ? total : -total;
  const nextCoins = count(coins - payment);
  const merchantCoins = count(offer.merchantCoins + payment);
  const items = [{ itemId: offer.itemId, quantity }];
  const nextBag = buying ? exchange(bag, [], items) : exchange(bag, items, []);
  if (nextBag === null) return null;
  const stock = offer.stock + (buying ? -quantity : quantity);
  return { bag: nextBag, coins: nextCoins, offer: { ...offer, stock, merchantCoins }, total };
}
