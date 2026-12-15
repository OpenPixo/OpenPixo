/** A bounded day-by-day expedition. The board supplies the selected helpers and owns storage. */
export const defaultConfig = { seed: 42, nights: 3 };
export const demoSteps = ['gather', 'craft', 'build', 'forage', 'eat', 'sleep'] as const;
const grid = { width: 5, height: 3, isBlocked: ({ x, y }: { x: number; y: number }) => x === 0 && y === 0 || x === 4 && y === 2 };
const wood = (quantity: number) => ({ itemId: 'wood', quantity });
const bundle = { itemId: 'kit', quantity: 1 };
const shelter = { id: 'shelter', footprint: [{ x: 0, y: 0 }, { x: 1, y: 0 }], cost: [bundle, wood(1)] };
const cell = (slot: number) => ({ x: slot % grid.width, y: Math.floor(slot / grid.width) });
type Turn = { id: string; slot?: number };
type Phase = 'camp' | 'won' | 'defeated';

export function createKit(config: Partial<typeof defaultConfig> = {}, modules: Record<string, unknown> = {}) {
  const { seed, nights: target } = { ...defaultConfig, ...config };
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !Number.isInteger(target) || target < 1 || target > 30) {
    throw new RangeError('Expected an unsigned seed and 1 to 30 nights');
  }
  const inventory = modules.inventory as typeof import('./inventory.js');
  const crafting = modules.crafting as typeof import('./crafting.js');
  const building = modules.building as typeof import('./building.js');
  const world = modules.world as typeof import('./world.js');
  if (!inventory || !crafting || !building || !world) throw new Error('Camp requires inventory, crafting, building and world');

  function expedition() {
    const turns: Turn[] = [];
    let bag = inventory.createInventory(4, 999);
    let buildings: import('./building.js').Building[] = [];
    let hp = 10, satiety = 7, nights = 0, hours = 0, rotation = 0;
    let fire = false;
    let phase: Phase = 'camp';
    const count = (id: string) => inventory.itemCount(bag, id);
    const calendar = () => world.worldAt(1440 * nights + (8 + hours) * 60, seed);
    const insulated = () => buildings[0]?.blueprint === 'cabin';
    const slots = () => Array.from({ length: grid.width * grid.height }, (_, i) => i)
      .filter(i => building.placementCells(grid, buildings, shelter.footprint, cell(i), rotation));
    const canBuild = () => !buildings.length && count('kit') > 0 && count('wood') > 0;
    function actions() {
      if (phase !== 'camp') return [{ id: 'restart', label: 'New expedition' }];
      const choices = [];
      if (hours < 12) {
        choices.push({ id: 'gather', label: 'Gather  +3 wood' }, { id: 'forage', label: 'Forage  +2 food' });
        if (!buildings.length && !count('kit') && count('wood') >= 2) choices.push({ id: 'craft', label: 'Craft shelter kit  −2 wood' });
        if (canBuild()) choices.push({ id: 'build', label: 'Pitch shelter  −1 kit, −1 wood' },
          { id: 'rotate', label: 'Rotate shelter' });
        if (!fire && count('wood') >= 2) choices.push({ id: 'fire', label: 'Light fire  −2 wood' });
        if (buildings.length && !insulated() && count('wood') >= 3) choices.push({ id: 'upgrade', label: 'Insulate cabin  −3 wood' });
        if (count('food') && satiety < 10) choices.push({ id: 'eat', label: 'Eat  +5 fullness' });
      }
      choices.push({ id: 'sleep', label: 'Sleep until morning' });
      const suggestion = !buildings.length ? canBuild() ? 'build' : count('wood') < 3 ? 'gather' : 'craft'
        : satiety <= 4 ? count('food') ? 'eat' : 'forage'
        : !fire ? count('wood') >= 2 ? 'fire' : 'gather' : 'sleep';
      return choices.sort((a, b) => Number(b.id === suggestion) - Number(a.id === suggestion));
    }

    function act(id: string, slot?: number) {
      if (id === 'restart' || !actions().some(a => a.id === id)) throw new RangeError('Unavailable camp action');
      if (id === 'rotate') {
        rotation = 1 - rotation;
        // Two consecutive quarter turns of the symmetric tent cancel each other.
        if (turns.at(-1)?.id === id) turns.pop();
        else turns.push({ id });
        return;
      }
      if (id === 'sleep') {
        const weather = calendar().weather;
        const cold = weather === 'storm' ? 3 : weather === 'rain' ? 2 : 1;
        const damage = (buildings.length ? 0 : 4) + (fire ? 0 : Math.max(0, cold - (insulated() ? 2 : 0))) + (satiety < 2 ? 4 : 0);
        hp = Math.max(0, Math.min(10, hp + (damage ? -damage : 2)));
        satiety = Math.max(0, satiety - 2);
        fire = false;
        hours = 0;
        nights++;
        if (!hp || nights === target && !buildings.length) phase = 'defeated';
        else if (nights === target) phase = 'won';
      } else {
        if (id === 'build') {
          const position = slot ?? 7;
          if (!Number.isInteger(position) || !slots().includes(position)) throw new RangeError('Invalid shelter placement');
          const result = building.placeBuilding(bag, inventory.exchangeItems, grid, buildings, shelter, cell(position), rotation);
          if (!result) throw new RangeError('Cannot pitch shelter');
          ({ bag, buildings } = result);
        } else if (id === 'upgrade') {
          const upgraded = building.upgradeBuilding(bag, inventory.exchangeItems, grid, buildings, 0, 'shelter',
            { ...shelter, id: 'cabin', cost: [wood(3)] });
          if (!upgraded) throw new RangeError('Cannot insulate cabin');
          ({ bag, buildings } = upgraded);
        } else if (id === 'eat') {
          const eaten = inventory.useItem(bag, 'food', satiety, n => n < 10 ? Math.min(10, n + 5) : null);
          if (!eaten) throw new RangeError('Cannot eat');
          bag = eaten.bag;
          satiety = eaten.state;
        } else {
          const next = id === 'gather' ? inventory.addItem(bag, 'wood', 3)
            : id === 'forage' ? inventory.addItem(bag, 'food', 2)
            : id === 'craft' ? crafting.craft(bag, { ingredients: [wood(2)], products: [bundle] }, inventory.exchangeItems)
            : inventory.removeItem(bag, 'wood', 2);
          if (!next) throw new RangeError('Insufficient supplies');
          bag = next;
          if (id === 'fire') fire = true;
        }
        if (id !== 'eat') {
          if (satiety) satiety--;
          else hp = Math.max(0, hp - 1);
        }
        if (!hp) phase = 'defeated';
        hours += 2;
      }
      turns.push(id === 'build' && slot !== undefined ? { id, slot } : { id });
    }
    function state() {
      const occupied = buildings.flatMap(b => b.cells.map(p => p.y * grid.width + p.x));
      return {
        ...calendar(), phase, target, hp, satiety, fire, nights, rotation, occupied,
        blocked: [0, 14], buildable: canBuild() && hours < 12 && phase === 'camp' ? slots() : [],
        shelters: buildings.length, insulated: insulated(), wood: count('wood'), kits: count('kit'), food: count('food'),
      };
    }
    return { act, actions, state, turns };
  }

  let run = expedition();
  return {
    title: 'Pinewatch',
    state: () => run.state(),
    actions: () => run.actions(),
    act(id: string, slot?: number) {
      if (id === 'restart') run = expedition();
      else run.act(id, slot);
    },
    save: () => JSON.stringify({ seed, target, turns: run.turns }),
    load(json: string) {
      const data = JSON.parse(json);
      // Six work actions, up to six rotations and one sleep per day. Replay before replacing any live state.
      if (data?.seed !== seed || data.target !== target || !Array.isArray(data.turns) || data.turns.length > target * 13) {
        throw new RangeError('Invalid expedition save');
      }
      const candidate = expedition();
      for (const turn of data.turns) {
        if (!turn || typeof turn.id !== 'string' || (turn.slot !== undefined && turn.id !== 'build')) throw new RangeError('Invalid turn');
        candidate.act(turn.id, turn.slot);
      }
      run = candidate;
    },
  };
}
