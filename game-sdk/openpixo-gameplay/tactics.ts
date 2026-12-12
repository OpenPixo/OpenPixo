/** Grid skirmish. P and E mark spawns, # blocks movement and + gives cover. */
export const defaultConfig = {
  terrain: ['..#..', 'P+.E.', '..#..', '.....'],
  hp: 10, enemyHp: 6, power: 3, enemyPower: 3, cover: 2,
};
export const demoSteps = ['start', 'move', 'enemy-turn', 'resolve'];

export function createKit(config: Record<string, unknown> = {}) {
  const { terrain, ...rules } = { ...defaultConfig, ...config };
  for (const [key, value] of Object.entries(rules)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 100_000) throw new RangeError(key);
  }
  if (!Array.isArray(terrain) || !terrain.length || terrain.length > 64
    || terrain.some(row => typeof row !== 'string' || row.length !== terrain[0]?.length || !/^[PE.#+]{1,64}$/.test(row))) {
    throw new RangeError('Invalid terrain');
  }
  const width = terrain[0]!.length;
  const cells = terrain.join('');
  const hero = cells.indexOf('P'), foe = cells.indexOf('E');
  if (hero < 0 || foe < 0 || cells.lastIndexOf('P') !== hero || cells.lastIndexOf('E') !== foe) {
    throw new RangeError('Expected one P and one E');
  }
  const floor = cells.replace(/[PE]/g, '.');
  const x = (p: number) => p % width;
  const y = (p: number) => Math.floor(p / width);
  const open = (p: number) => p >= 0 && p < floor.length && floor[p] !== '#';
  function moves(p: number) {
    return [
      { id: 'move', label: 'Move east', to: p + 1, available: x(p) < width - 1 },
      { id: 'west', label: 'Move west', to: p - 1, available: x(p) > 0 },
      { id: 'north', label: 'Move north', to: p - width, available: true },
      { id: 'south', label: 'Move south', to: p + width, available: true },
    ].filter(m => m.available && open(m.to));
  }

  // Uniform cost search gives a reproducible first step around obstacles.
  function firstStep(from: number, target: number) {
    const seen = new Set([from]);
    const queue = [{ p: from, first: from }];
    for (const { p, first } of queue) {
      for (const { to } of moves(p)) {
        if (seen.has(to)) continue;
        const step = p === from ? to : first;
        if (to === target) return step;
        seen.add(to);
        queue.push({ p: to, first: step });
      }
    }
    throw new RangeError('Units cannot reach each other');
  }
  firstStep(hero, foe);

  const fresh = () => ({
    phase: 'setup', player: hero, enemy: foe, hp: rules.hp, enemyHp: rules.enemyHp,
    turn: 0, actions: 0, distance: 0,
  });
  let s = fresh();
  const adjacent = () => Math.abs(x(s.player) - x(s.enemy)) + Math.abs(y(s.player) - y(s.enemy)) === 1;
  function state() {
    const board = floor.split('');
    if (s.hp) board[s.player] = 'P';
    if (s.enemyHp) board[s.enemy] = 'E';
    return { ...s, width, height: floor.length / width, board: board.join(''),
      playerX: x(s.player), playerY: y(s.player), enemyX: x(s.enemy), enemyY: y(s.enemy),
      inCover: floor[s.player] === '+' };
  }

  function actions() {
    if (s.phase === 'setup') return [{ id: 'start', label: 'Start skirmish' }];
    if (s.phase === 'move') return [
      ...moves(s.player).filter(m => m.to !== s.enemy).map(({ id, label }) => ({ id, label })),
      { id: 'hold', label: 'Hold position' },
    ];
    if (s.phase === 'enemy') return [{ id: 'enemy-turn', label: 'Enemy turn' }];
    if (s.phase === 'resolve') return [{ id: 'resolve', label: adjacent() ? 'Counterattack' : 'Regroup' }];
    return [{ id: 'restart', label: 'New skirmish' }];
  }

  function act(id: string) {
    if (!actions().some(a => a.id === id)) throw new RangeError('Unavailable action ' + id);
    if (id === 'restart') { s = fresh(); return; }
    if (id === 'start') { s.phase = 'move'; return; }
    if (id === 'enemy-turn') {
      s.turn++;
      if (!adjacent()) s.enemy = firstStep(s.enemy, s.player);
      if (adjacent()) {
        const protection = floor[s.player] === '+' ? rules.cover : 0;
        s.hp = Math.max(0, s.hp - Math.max(1, rules.enemyPower - protection));
      }
      s.phase = s.hp ? 'resolve' : 'defeat';
    } else if (id === 'resolve') {
      if (adjacent()) s.enemyHp = Math.max(0, s.enemyHp - rules.power);
      else s.hp = Math.min(rules.hp, s.hp + 1);
      s.actions++;
      s.phase = s.enemyHp ? 'move' : 'won';
    } else {
      if (id !== 'hold') {
        s.player = moves(s.player).find(m => m.id === id)!.to;
        s.distance++;
      }
      s.phase = 'enemy';
    }
  }

  function load(json: string) {
    const data = JSON.parse(json);
    const next = fresh();
    for (const key of ['player', 'enemy', 'hp', 'enemyHp', 'turn', 'actions', 'distance'] as const) {
      const value = data?.state?.[key];
      if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid ' + key);
      next[key] = value;
    }
    next.phase = data.state.phase;
    if (data.kit !== 'tactics/1' || !['setup', 'move', 'enemy', 'resolve', 'won', 'defeat'].includes(next.phase)
      || !open(next.player) || !open(next.enemy) || next.hp > rules.hp || next.enemyHp > rules.enemyHp
      || (!next.hp) !== (next.phase === 'defeat') || (!next.enemyHp) !== (next.phase === 'won')) {
      throw new RangeError('Invalid tactics save');
    }
    firstStep(next.player, next.enemy);
    s = next;
  }

  return { title: 'Grid tactics', state, actions, act,
    save: () => JSON.stringify({ kit: 'tactics/1', state: s }), load };
}
