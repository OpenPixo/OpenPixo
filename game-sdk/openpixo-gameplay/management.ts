/** A workshop turns supplies into stock, fills orders, and invests the proceeds. */
export const defaultConfig = {
  startingCoins: 18, capacity: 2, supplyCost: 2, unitCost: 1, price: 6, demand: 3,
  upgradeCost: 10, dailyRent: 3, days: 7, target: 60,
};
export const demoSteps = ['produce', 'sell', 'reinvest'];

export function createKit(config: Record<string, unknown> = {}) {
  const rules = { ...defaultConfig, ...config };
  for (const [key, value] of Object.entries(rules)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 10_000) throw new RangeError(key);
  }
  const fresh = () => ({
    day: 1, supplies: rules.capacity, stock: 0, capacity: rules.capacity, price: rules.price,
    produced: 0, sold: 0, revenue: 0, expenses: 0,
  });
  let s = fresh();

  function state() {
    const coins = rules.startingCoins + s.revenue - s.expenses;
    const phase = coins < 0 ? 'bankrupt' : s.day <= rules.days ? 'open' : coins >= rules.target ? 'won' : 'missed';
    // Price changes affect remaining demand, never reset the number already sold today.
    const demand = Math.max(0, rules.demand + ((s.day - 1) % 3) + rules.price - s.price - s.sold);
    const upgrade = rules.upgradeCost * (s.capacity - rules.capacity + 1);
    return { ...s, coins, phase, demand, upgrade, days: rules.days, target: rules.target };
  }

  function orders() {
    const { demand, coins } = state();
    return {
      buy: Math.min(s.capacity - s.supplies, Math.floor(coins / rules.supplyCost)),
      make: Math.min(s.supplies, s.capacity - s.produced, Math.floor(coins / rules.unitCost)),
      sell: Math.min(s.stock, demand),
    };
  }

  function actions() {
    const { coins, upgrade, phase } = state();
    if (phase !== 'open') return [{ id: 'restart', label: 'New season' }];
    const { buy, make, sell } = orders();
    const options = [];
    if (buy > 0) options.push({ id: 'buy', label: 'Buy supplies ×' + buy });
    if (make > 0) options.push({ id: 'produce', label: 'Produce ×' + make });
    if (sell > 0) options.push({ id: 'sell', label: 'Sell ×' + sell });
    if (coins >= upgrade) options.push({ id: 'reinvest', label: 'Expand · ' + upgrade });
    if (s.price < rules.price + rules.demand + 2) options.push({ id: 'raise', label: 'Raise price' });
    if (s.price > 1) options.push({ id: 'lower', label: 'Lower price' });
    options.push({ id: 'advance', label: 'Pay rent and end day' });
    return options;
  }

  function act(id: string) {
    if (!actions().some(a => a.id === id)) throw new RangeError('Unavailable action ' + id);
    const { buy, make, sell } = orders();
    switch (id) {
      case 'restart': s = fresh(); break;
      case 'buy':
        s.supplies += buy;
        s.expenses += rules.supplyCost * buy;
        break;
      case 'produce':
        s.supplies -= make;
        s.stock += make;
        s.produced += make;
        s.expenses += rules.unitCost * make;
        break;
      case 'sell':
        s.stock -= sell;
        s.sold += sell;
        s.revenue += s.price * sell;
        break;
      case 'reinvest':
        s.expenses += state().upgrade;
        s.capacity++;
        break;
      case 'raise': s.price++; break;
      case 'lower': s.price--; break;
      case 'advance':
        s.day++;
        s.sold = s.produced = 0;
        s.expenses += rules.dailyRent;
        break;
    }
  }

  function load(json: string) {
    const data = JSON.parse(json);
    const next = fresh();
    for (const key of Object.keys(next) as (keyof typeof next)[]) {
      const value = data?.state?.[key];
      if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid ' + key);
      next[key] = value;
    }
    if (data.kit !== 'management/1' || !next.day || next.day > rules.days + 1
      || next.capacity < rules.capacity || next.supplies > next.capacity || next.produced > next.capacity
      || !next.price || next.price > rules.price + rules.demand + 2
      || next.sold > rules.price + rules.demand + 1) throw new RangeError('Invalid workshop save');
    s = next;
  }

  return { title: 'Workshop management', state, actions, act,
    save: () => JSON.stringify({ kit: 'management/1', state: s }), load };
}
