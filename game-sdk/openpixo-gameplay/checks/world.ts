import { createInventory, exchangeItems, itemCount } from '../inventory.ts';
import { quoteTrade, trade } from '../economy.ts';
import { offlineProduction, worldAt } from '../world.ts';

function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw new Error(label);
}

function rejects(run: () => unknown) {
  try { run(); } catch (error) { if (error instanceof RangeError) return; throw error; }
  throw new Error('Expected invalid trade or clock to be rejected');
}

const bag = createInventory(2, 2);
const shop = { itemId: 'wool', basePrice: 8, demand: 5, stock: 5, merchantCoins: 3 };
const buy = trade(bag, 27, shop, 'buy', 3, exchangeItems);
check(buy && buy.total === 27 && buy.coins === 0 && buy.offer.merchantCoins === 30, 'pay for three units');
check(buy.offer.stock === 2 && itemCount(buy.bag, 'wool') === 3, 'move stock');
check(!bag.stacks.length && shop.stock === 5 && shop.merchantCoins === 3, 'preserve inputs');
check(quoteTrade(buy.offer, 'buy') === 11 && quoteTrade({ ...shop, demand: 7 }, 'buy') === 10, 'scarcity and demand');
const sell = trade(buy.bag, buy.coins, buy.offer, 'sell', 3, exchangeItems);
check(sell && !sell.bag.stacks.length && sell.coins === 27 && sell.offer.stock === 5, 'reverse trade');
check(!trade(bag, 26, shop, 'buy', 3, exchangeItems), 'insufficient coins');
check(!trade(bag, 100, shop, 'buy', 5, exchangeItems), 'insufficient slots');
check(!trade(buy.bag, 0, shop, 'sell', 1, exchangeItems), 'insufficient merchant funds');
check(!trade(buy.bag, 0, buy.offer, 'sell', 4, exchangeItems), 'insufficient items');
check(!trade(bag, 100, shop, 'buy', 6, exchangeItems), 'insufficient shop stock');
rejects(() => quoteTrade(shop, 'sell', -1));
rejects(() => quoteTrade(shop, 'buy', 0.5));
rejects(() => trade(bag, 30, { ...shop, merchantCoins: Number.MAX_SAFE_INTEGER }, 'buy', 1, exchangeItems));
for (let stock = 1; stock <= 40; stock++) {
  let sum = 0;
  for (let n = 1; n <= stock; n++) {
    sum += Math.max(1, shop.basePrice + shop.demand - (stock - n + 1));
    check(quoteTrade({ ...shop, stock }, 'buy', n) === sum, 'batch equals individual purchases');
    check(quoteTrade({ ...shop, stock: stock - n }, 'sell', n) === sum, 'same refund after any batch');
  }
}

check(!worldAt(359).daylight && worldAt(360).daylight && !worldAt(1080).daylight, 'dawn and dusk');
check(worldAt(1439).day === 1 && worldAt(1440).hour === 0 && worldAt(1440).day === 2, 'midnight');
check(worldAt(1440 * 7).season === 'Summer' && worldAt(1440 * 7).seasonDay === 1, 'season boundary');
check(worldAt(1440 * 8, 3, 2).year === 2 && worldAt(1440 * 8, 3, 2).season === 'Spring', 'year boundary');
const forecast = Array.from({ length: 28 }, (_, d) => worldAt(d * 1440, 7).weather);
check(new Set(forecast).size > 1 && forecast.some((w, d) => worldAt(d * 1440, 8).weather !== w), 'seeded weather');
check(forecast.every((w, d) => worldAt(d * 1440 + 1439, 7).weather === w), 'repeatable daily forecast');
rejects(() => worldAt(-1));
rejects(() => worldAt(0, 0, 0));

const start = { lastMs: 1000, progressMs: 250 };
const capped = offlineProduction(start, 20000, 1000, 2000);
check(capped.cycles === 2 && capped.clock.lastMs === 20000 && capped.clock.progressMs === 250, 'cap, keep remainder');
const rollback = offlineProduction(capped.clock, 9000, 1000, 2000);
check(rollback.cycles === 0 && rollback.clock.lastMs === 20000, 'clock rollback');
const resumed = offlineProduction(rollback.clock, 20750, 1000, 2000);
check(resumed.cycles === 1 && resumed.clock.progressMs === 0, 'cannot replay expired time');
check(offlineProduction(start, 5000, 1000, 0).cycles === 0 && start.lastMs === 1000, 'disable offline earnings');
rejects(() => offlineProduction(start, Infinity, 1000, 2000));
rejects(() => offlineProduction(start, 5000, 250, 2000));
rejects(() => offlineProduction(start, 5000, 1000, -1));
console.log('Shop, calendar and offline production checks passed');
