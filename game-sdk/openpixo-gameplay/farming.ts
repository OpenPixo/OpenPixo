/** Calendar and farming rules. A planted plot keeps growing when seasons change. */
export interface Crop {
  id: string;
  name: string;
  seasons: string[];
  days: number;
  seedCost: number;
  yield: number;
  price: number;
  recipe: { name: string; amount: number; price: number };
}

export const defaultConfig = { daysPerSeason: 7, startingCoins: 4, plots: 3 };
export const defaultSeasons = ['Spring', 'Summer', 'Autumn', 'Winter'];
export const defaultCrops: Crop[] = [
  { id: 'herb', name: 'Herb', seasons: defaultSeasons, days: 1, seedCost: 0, yield: 2, price: 2,
    recipe: { name: 'Tea', amount: 2, price: 6 } },
  { id: 'berry', name: 'Berry', seasons: ['Spring', 'Summer'], days: 2, seedCost: 3, yield: 3, price: 4,
    recipe: { name: 'Jam', amount: 3, price: 18 } },
  { id: 'root', name: 'Root', seasons: ['Autumn', 'Winter'], days: 2, seedCost: 2, yield: 3, price: 3,
    recipe: { name: 'Soup', amount: 2, price: 9 } },
];
export const demoSteps = ['plant', 'sleep', 'harvest', 'sell', 'reload'];

interface Plot { slot: number; crop: number; plantedOn: number }
interface Farm {
  day: number;
  coins: number;
  fields: Plot[];
  harvest: number[];
  goods: number[];
}

function count(value: unknown, min = 0): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
}

/** Override crops and seasons along with the numeric settings to change the calendar and recipes. */
export function createKit(config: Record<string, unknown> = {}) {
  const options = { ...defaultConfig, crops: defaultCrops, seasons: defaultSeasons, ...config };
  const { startingCoins, daysPerSeason, plots, crops, seasons } = structuredClone(options);
  if (!count(startingCoins) || !count(daysPerSeason, 1) || !count(plots, 1)
    || !Array.isArray(seasons) || !seasons.length || !seasons.every(s => typeof s === 'string' && s)
    || !Array.isArray(crops) || !crops.length
    || !crops.every(c => c && typeof c.id === 'string' && c.id && typeof c.name === 'string'
      && count(c.days, 1) && count(c.seedCost) && count(c.yield, 1) && count(c.price, 1)
      && Array.isArray(c.seasons) && c.seasons.length && c.seasons.every(s => seasons.includes(s))
      && c.recipe && typeof c.recipe.name === 'string' && count(c.recipe.amount, 1) && count(c.recipe.price, 1))
    || new Set(crops.map(c => c.id)).size !== crops.length) throw new RangeError('Invalid farming rules');
  let farm: Farm = {
    day: 1, coins: startingCoins, fields: [], harvest: crops.map(() => 0), goods: crops.map(() => 0),
  };
  let checkpoint: Farm | null = null;
  // This counter belongs to the run, outside the plot state restored at a sale.
  let reloads = 0;
  const season = () => seasons[Math.floor((farm.day - 1) / daysPerSeason) % seasons.length]!;
  const daysLeft = (p: Plot) => Math.max(0, crops[p.crop]!.days - (farm.day - p.plantedOn));

  function state(compact = false) {
    const inventory = crops.map((crop, i) => ({ id: crop.id, harvest: farm.harvest[i]!, goods: farm.goods[i]! }));
    return {
      day: farm.day, season: season(), year: Math.floor((farm.day - 1) / daysPerSeason / seasons.length) + 1,
      coins: farm.coins, planted: farm.fields.length, plots, ready: farm.fields.filter(p => !daysLeft(p)).length,
      harvested: farm.harvest.reduce((a, b) => a + b, 0), crafted: farm.goods.reduce((a, b) => a + b, 0),
      fields: farm.fields.map(p => ({ slot: p.slot, id: crops[p.crop]!.id, daysLeft: daysLeft(p) })),
      // Large catalogues can exceed the host capture limit. Keep the first row and every held item.
      inventory: compact && inventory.length > 100 ? inventory.filter((item, i) => !i || item.harvest || item.goods) : inventory,
      savedDay: checkpoint?.day ?? null, reloads,
    };
  }

  function harvest() {
    farm.fields = farm.fields.filter(plot => {
      if (daysLeft(plot)) return true;
      farm.harvest[plot.crop] = farm.harvest[plot.crop]! + crops[plot.crop]!.yield;
      return false;
    });
  }

  function choices(selected?: number) {
    const list: { id: string; label: string; apply: () => void }[] = [];
    function offer(action: string, key: string, label: string, apply: () => void) {
      const id = list.some(item => item.id === action) ? action + '-' + key : action;
      list.push({ id, label, apply });
    }
    if (farm.fields.some(p => !daysLeft(p))) list.push({ id: 'harvest', label: 'Harvest ripe plots', apply: harvest });
    function sale(stock: number[], i: number, key: string, name: string, price: number) {
      if (!stock[i]) return;
      offer('sell', key, `Sell ${name} · +${price} coins`, () => {
        stock[i] = stock[i]! - 1;
        farm.coins += price;
        checkpoint = structuredClone(farm);
      });
    }
    crops.forEach((crop, i) => {
      if (farm.fields.length < plots && crop.seasons.includes(season()) && farm.coins >= crop.seedCost) {
        offer('plant', crop.id, `Plant ${crop.name} · ${crop.seedCost} coins · ${crop.days}d`, () => {
          const occupied = new Set(farm.fields.map(plot => plot.slot));
          let slot = selected ?? 0;
          if (selected === undefined) while (occupied.has(slot)) slot++;
          if (!count(slot) || slot >= plots || occupied.has(slot)) throw new RangeError('Unavailable plot');
          farm.coins -= crop.seedCost;
          farm.fields.push({ slot, crop: i, plantedOn: farm.day });
        });
      }
      if (farm.harvest[i]! >= crop.recipe.amount) {
        offer('craft', crop.id, `Make ${crop.recipe.name} · ${crop.recipe.amount} ${crop.name}`, () => {
          farm.harvest[i] = farm.harvest[i]! - crop.recipe.amount;
          farm.goods[i] = farm.goods[i]! + 1;
        });
      }
      sale(farm.harvest, i, 'raw-' + crop.id, crop.name, crop.price);
      sale(farm.goods, i, 'goods-' + crop.id, crop.recipe.name, crop.recipe.price);
    });
    list.push({ id: 'sleep', label: 'Sleep until tomorrow', apply() { farm.day++; } });
    if (checkpoint) list.push({ id: 'reload', label: 'Reload last sale', apply() {
      farm = structuredClone(checkpoint!);
      reloads++;
    } });
    return list;
  }

  function valid(f: Farm): boolean {
    if (!f || !Array.isArray(f.fields) || f.fields.length > plots) return false;
    // Older saves used array order as plot position, including in the sale checkpoint.
    if (f.fields.every(p => p && typeof p === 'object' && p.slot === undefined)) {
      f.fields.forEach((p, index) => { p.slot = index; });
    }
    return count(f.day, 1) && count(f.coins)
      && f.fields.every(p => p && count(p.slot) && p.slot < plots)
      && new Set(f.fields.map(p => p.slot)).size === f.fields.length
      && f.fields.every(p => p && count(p.crop) && p.crop < crops.length && count(p.plantedOn, 1) && p.plantedOn <= f.day)
      && [f.harvest, f.goods].every(stock => Array.isArray(stock) && stock.length === crops.length && stock.every(n => count(n)));
  }
  // Crop IDs tie numeric inventory slots to the same data across save and load.
  const ids = crops.map(c => c.id);
  function load(json: string) {
    const data = JSON.parse(json);
    if (data?.version !== 1 || JSON.stringify(data.ids) !== JSON.stringify(ids)
      || (data.reloads !== undefined && !count(data.reloads))
      || !valid(data.farm) || (data.checkpoint !== null && !valid(data.checkpoint))) throw new RangeError('Invalid farming save');
    farm = data.farm;
    checkpoint = data.checkpoint;
    reloads = data.reloads ?? 0;
  }
  return {
    title: 'Farming', state,
    actions: () => choices().map(({ id, label }) => ({ id, label })),
    act(id: string, slot?: number) {
      const action = choices(slot).find(choice => choice.id === id);
      if (!action) throw new RangeError('Unavailable farming action ' + id);
      action.apply();
    },
    save: () => JSON.stringify({ version: 1, ids, farm, checkpoint, reloads }), load,
  };
}
