/** Deterministic wave simulation. Cell IDs are y * width + x, with the origin at top left. */
export const defaultConfig = {
  startGold: 12, baseHp: 6, towerCost: 5, upgradeCost: 4, damage: 2,
  range: 3, enemyHp: 3, enemiesPerWave: 3, waves: 4, bounty: 2,
};
export const demoSteps = ['build', 'target', 'clear'];
type Action = { id: string; label: string; cell?: number };
type Tower = { cell: number; level: number };
type Enemy = { id: number; hp: number; step: number };
type Priority = 'target' | 'strongest';
const width = 9, height = 5, entry = 18, exit = 26;
const sites = [22, 20, 24, 13, 31, 4, 40];

// Recompute the shortest lane after construction. A route is required at all times.
function route(blocked: Set<number>): number[] | null {
  const parent = new Map([[entry, -1]]);
  const queue = [entry];
  for (const cell of queue) {
    if (cell === exit) {
      const path: number[] = [];
      for (let at = exit; at !== -1; at = parent.get(at)!) path.push(at);
      return path.reverse();
    }
    for (const next of [cell + 1, cell - width, cell + width, cell - 1]) {
      if (next < 0 || next >= width * height || Math.abs(next % width - cell % width) > 1) continue;
      if (blocked.has(next) || parent.has(next)) continue;
      parent.set(next, cell);
      queue.push(next);
    }
  }
  return null;
}

function settings(input: Record<string, unknown>) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Invalid settings');
  const config = { ...defaultConfig };
  for (const [key, value] of Object.entries(input)) {
    const limit = key === 'waves' || key === 'enemiesPerWave' ? 100 : 1_000_000;
    if (!Object.hasOwn(config, key) || typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > limit) {
      throw new RangeError('Invalid tower-defense setting: ' + key);
    }
    config[key as keyof typeof config] = value;
  }
  if (config.startGold < config.towerCost) throw new RangeError('Cannot afford the first tower');
  return config;
}

function simulation(config: typeof defaultConfig) {
  let gold = config.startGold, hp = config.baseHp, wave = 1, kills = 0;
  const placements: Tower[] = [];
  let path = route(new Set())!;
  let enemies: Enemy[] = [];
  let priority: Priority = 'target';
  const history: string[] = [];
  const phase = () => hp === 0 ? 'lost' : wave > config.waves ? 'won' : enemies.length ? 'aim' : 'build';

  function choices() {
    const occupied = new Set(placements.map(t => t.cell));
    return sites.filter(cell => !occupied.has(cell) && route(new Set([...occupied, cell])));
  }

  function actions(): Action[] {
    if (phase() === 'aim') return [{ id: 'clear', label: 'Resolve wave' }];
    if (phase() !== 'build') return [];
    const options: Action[] = [];
    if (gold >= config.towerCost) choices().forEach((cell, i) => {
      options.push({ id: i === 0 ? 'build' : 'build-' + cell, cell, label: 'Build at ' + cell + ' (−' + config.towerCost + ')' });
    });
    if (gold >= config.upgradeCost) placements.forEach((tower, i) => {
      if (tower.level < 3) options.push({ id: i === 0 ? 'upgrade' : 'upgrade-' + i, cell: tower.cell, label: 'Upgrade ' + tower.cell + ' (−' + config.upgradeCost + ')' });
    });
    if (placements.length) options.push({ id: 'target', label: 'Focus front' }, { id: 'strongest', label: 'Focus strongest' });
    return options;
  }

  function target(tower: Tower) {
    let best: Enemy | undefined;
    for (const enemy of enemies) {
      const cell = path[enemy.step];
      if (cell === undefined || enemy.hp <= 0) continue;
      const distance = Math.hypot(cell % width - tower.cell % width, Math.floor(cell / width) - Math.floor(tower.cell / width));
      if (distance > config.range) continue;
      if (!best || (priority === 'strongest' ? enemy.hp > best.hp : enemy.step > best.step)) best = enemy;
    }
    return best;
  }

  function tick() {
    for (const tower of placements) {
      const enemy = target(tower);
      if (!enemy) continue;
      enemy.hp -= tower.level * config.damage;
      if (enemy.hp <= 0) { kills++; gold += config.bounty; }
    }
    enemies = enemies.filter(enemy => {
      if (enemy.hp <= 0) return false;
      enemy.step++;
      if (enemy.step < path.length) return true;
      hp = Math.max(0, hp - 1);
      return false;
    });
  }

  function act(id: string): void {
    const action = actions().find(option => option.id === id);
    if (!action) throw new Error('Unavailable tower-defense action');
    if (id === 'target' || id === 'strongest') {
      priority = id;
      enemies = Array.from({ length: config.enemiesPerWave }, (_, i) => ({
        id: i + 1, hp: config.enemyHp + wave - 1 + i % 2, step: -i,
      }));
      // Advance to first contact, even when the first tower is far from the entry.
      while (hp && enemies.length && !placements.some(target)) tick();
      if (hp && !enemies.length) wave++;
    } else if (id === 'clear') {
      while (enemies.length && hp) tick();
      if (hp) wave++;
    } else if (id.startsWith('build')) {
      placements.push({ cell: action.cell!, level: 1 });
      path = route(new Set(placements.map(t => t.cell)))!;
      gold -= config.towerCost;
    } else {
      placements.find(tower => tower.cell === action.cell)!.level++;
      gold -= config.upgradeCost;
    }
    history.push(id);
  }

  function state(): Record<string, unknown> {
    return {
      phase: phase(), wave, waves: config.waves, gold, hp, kills, priority,
      towers: placements.length, targets: placements.filter(target).length,
      grid: { width, height, entry, exit }, path: [...path],
      placements: placements.map(t => ({ ...t, targetId: target(t)?.id ?? null })),
      enemies: enemies.map(e => ({ ...e, cell: path[e.step] ?? null })),
    };
  }
  return { act, actions, state, config, history };
}

export function createKit(config: Record<string, unknown> = {}) {
  let run = simulation(settings(config));
  return {
    title: 'Tower defense',
    state: () => run.state(),
    actions: () => run.actions(),
    act: (id: string) => run.act(id),
    save: () => JSON.stringify({ version: 1, config: run.config, history: run.history }),
    load(json: string): void {
      const data = JSON.parse(json);
      // Seven sites with at most three levels each plus two actions per wave.
      if (data?.version !== 1 || !Array.isArray(data.history) || data.history.length > 3 * sites.length + 200) {
        throw new Error('Invalid tower-defense save');
      }
      const candidate = simulation(settings(data.config));
      for (const id of data.history) candidate.act(id);
      run = candidate;
    },
  };
}
