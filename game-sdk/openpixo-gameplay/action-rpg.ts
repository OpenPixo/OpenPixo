/** A real-time starter assembled from the installed SDK modules. Time is in seconds and positions in world cells. */
type Point = { x: number; y: number };
type Phase = 'playing' | 'upgrade' | 'won' | 'defeated';
// The two optional modules are absent from a regular action project.
interface Run {
  seed: number; phase: Phase; floor: number; floors: number; power: number; vitality: number;
  meta: number; attempts: number;
  legacyPower?: number; forge?: number; spring?: number; treasury?: number;
}
export interface ActionModules {
  controller: typeof import('./controller.js');
  'enemy-ai': typeof import('./enemy-ai.js');
  map: typeof import('./map.js');
  combat: typeof import('./combat.js');
  progression: typeof import('./progression.js');
  abilities: typeof import('./abilities.js');
  status: typeof import('./status.js');
  loot: typeof import('./loot.js');
  inventory: typeof import('./inventory.js');
  equipment: typeof import('./equipment.js');
  persistence: typeof import('./persistence.js');
  events: typeof import('./events.js');
  dungeon?: { generateDungeon(seed: number, width: number, height: number): { rows: string[] } };
  runs?: {
    createRun(seed: number): Run;
    advanceRun(run: Run, action: 'clear' | 'power' | 'vitality' | 'event' | 'invest' | 'defeat' | 'restart'): Run;
    canInvest(run: Run): boolean;
    runEvent(run: Run): 'forge' | 'spring' | 'treasury' | null;
    isRunState(value: unknown): boolean;
  };
}

export const defaultConfig = { seed: 17, enemyHp: 6, enemyAttack: 3, startingPower: 6, cooldown: 0.45 };
export const demoSteps = ['move', 'cast', 'collect', 'equip', 'exit'];
const levels = [10, 20, 30];
const slots = ['charm', 'ring', 'crown'];
const relicSet = [{ setId: 'dawn', pieces: 2, bonuses: { power: 2 } }];
const burn = { id: 'burn', duration: 1, interval: 0.5, damage: 1, maxStacks: 2 };
const dodgeCooldown = 0.6;
const start = { x: 1.5, y: 1.5 };
const cell = (p: Point) => ({ x: Math.floor(p.x), y: Math.floor(p.y) });
const center = (p: Point) => ({ x: p.x + 0.5, y: p.y + 0.5 });
const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0;

export function createActionKit(m: ActionModules, config: Partial<typeof defaultConfig> = {}) {
  const { seed, enemyHp, enemyAttack, startingPower, cooldown } = { ...defaultConfig, ...config };
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || !nonnegative(cooldown) || cooldown > 3600
    || ![enemyHp, enemyAttack, startingPower].every(n => Number.isSafeInteger(n) && n > 0 && n <= 1e9)) {
    throw new RangeError('Invalid action RPG settings');
  }
  if (m.runs && !m.dungeon) throw new RangeError('A run requires the dungeon module');
  const events = m.events.createEventBus<{ defeatEnemy: number; collect: string; equip: string; enter: number }>();
  const health = (run: Run | null) => 24 + (run?.vitality ?? 0) * 6 + (run?.spring ?? 0) * 9;
  const foeHealth = (floor: number) => enemyHp + (floor - 1) * 6;
  function layout(key: number) {
    return m.dungeon?.generateDungeon(key, 15, 9).rows ?? [
      '###############', '#.............#', '#....#...#....#', '#...##...##...#', '#.............#',
      '#...##...##...#', '#....#...#....#', '#.............#', '###############',
    ];
  }
  function encounter(floor: number) {
    return {
      player: { ...start }, enemy: floor === 1 ? { x: 3.5, y: 1.5 } : { x: 13.5, y: 7.5 },
      enemyHp: foeHealth(floor), enemyPhase: 'idle' as import('./enemy-ai.js').EnemyPhase, elapsed: 0,
      statuses: [] as import('./status.js').Status[], route: [] as Point[], facing: { x: 1, y: 0 },
      mana: 10, now: 0, ready: 0, dodgeReady: 0, moved: false,
    };
  }
  function fresh(run: Run | null) {
    return {
      ...encounter(1), run, floor: 1, phase: 'playing' as Phase, hp: health(run), distance: 0, casts: 0,
      kills: 0, collected: 0, equipped: 0, bag: m.inventory.createInventory(1, 1),
    };
  }
  type Session = ReturnType<typeof fresh>;
  let s = fresh(m.runs?.createRun(seed) ?? null);
  let rows = layout(seed);
  const blocked = (p: Point) => rows[Math.floor(p.y)]?.[Math.floor(p.x)] !== '.';
  const grid = { width: 15, height: 9, isBlocked: blocked };
  const find = (a: Point, b: Point) => m.map.findPath(grid, cell(a), cell(b));
  // The rolled item is stable across a reload or floor change and uses one distinct slot per encounter.
  function reward(floor: number, session = s) {
    const key = (seed + floor * 7919 + (session.run?.attempts ?? 1)) >>> 0;
    const rolled = m.loot.rollEquipment(key, { id: 'relic-' + floor, slot: slots[floor - 1]!, power: floor },
      { affixCount: floor === 1 ? 1 : 2 });
    return { ...rolled.item, setId: 'dawn' };
  }
  function gear() {
    let items: import('./equipment.js').EquipmentItem[] = [];
    for (let i = 1; i <= s.equipped; i++) items = m.equipment.equip(items, reward(i));
    return items;
  }
  const power = () => m.equipment.statValue(startingPower + 2 * (s.run?.power ?? 0)
    + (s.run?.legacyPower ?? 0) + 3 * (s.run?.forge ?? 0), 'power', gear(), relicSet);
  const near = () => m.abilities.abilityTargets(s.player, [{ ...s.enemy, id: 'foe' }], 3,
    { visible: (a, b) => (find(a, b)?.length ?? Infinity) <= 4 }).length > 0;
  const dodging = () => s.dodgeReady - s.now > dodgeCooldown - 0.24;
  const enraged = () => s.floor === slots.length && s.enemyHp > 0
    && m['enemy-ai'].bossStage(s.enemyHp, foeHealth(s.floor)) > 1;
  function next() {
    if (s.phase === 'upgrade') return 'power';
    if (s.phase !== 'playing') return 'restart';
    if (!s.moved || !near()) return 'move';
    if (s.enemyHp) return 'cast';
    if (s.collected < s.floor) return 'collect';
    return s.equipped < s.floor ? 'equip' : 'exit';
  }
  function state() {
    const describe = (floor: number) => {
      const item = reward(floor);
      return item.rarity + ' ' + item.affixes.join(' + ') + ' ' + item.slot;
    };
    return {
      rows: [...rows], player: { ...s.player }, enemy: { ...s.enemy }, exit: { ...s.enemy },
      hp: s.hp, maxHp: health(s.run), mana: s.mana, maxMana: 10, cooldown: Math.max(0, s.ready - s.now),
      enemyHp: s.enemyHp, enemyMaxHp: foeHealth(s.floor), enemyPhase: s.enemyPhase,
      enraged: enraged(), dodging: dodging(), setActive: s.equipped >= 2,
      event: s.run ? m.runs!.runEvent(s.run) : null, legacyPower: s.run?.legacyPower ?? 0,
      canInvest: !!s.run && m.runs!.canInvest(s.run),
      phase: s.phase, next: next(), distance: s.distance, casts: s.casts, kills: s.kills, collected: s.collected,
      equipped: s.equipped, power: power(), room: s.floor + Number(s.phase === 'upgrade'),
      seed: s.run?.seed ?? seed, attempts: s.run?.attempts ?? 1, meta: s.run?.meta ?? 0, roguelike: !!s.run,
      drop: s.kills > s.collected ? describe(s.floor) : null, bag: s.bag.stacks.length ? describe(s.floor) : null,
      gear: s.equipped ? describe(s.equipped) : null, ...m.progression.progressAt(s.kills * 10, levels),
    };
  }
  function goTo(point: Point) {
    if (s.phase !== 'playing') return false;
    const path = find(s.player, point);
    if (!path) return false;
    s.route = path.slice(1).map(center);
    if (!s.route.length) s.route.push(center(cell(point)));
    return true;
  }
  function move(to: Point) {
    s.distance += distance(s.player, to);
    if (distance(s.player, to) > 0) {
      s.moved = true;
      s.facing = delta(s.player, to);
    }
    s.player = to;
  }
  function damage(amount: number) {
    s.enemyHp = m.combat.applyDamage(s.enemyHp, amount);
    if (!s.enemyHp) {
      s.enemyPhase = 'idle';
      s.statuses = [];
      events.emit('defeatEnemy', ++s.kills);
    }
  }
  function step(dt: number, input: Point) {
    s.now += dt;
    s.mana = m.combat.heal(s.mana, dt * 2, 10);
    const speed = m.equipment.statValue(5, 'speed', gear());
    if (input.x || input.y) {
      s.route = [];
      move(m.controller.moveActor(s.player, input, speed, dt, blocked));
    } else if (s.route.length) {
      const target = s.route[0]!;
      const d = distance(s.player, target);
      move(m.controller.dodgeActor(s.player, delta(s.player, target), Math.min(speed * dt, d), blocked));
      if (distance(s.player, target) < 1e-6) s.route.shift();
    }
    if (s.statuses.length) {
      const result = m.status.tickStatuses(s.statuses, dt);
      s.statuses = result.statuses;
      damage(result.damage);
    }
    if (!s.enemyHp || (!s.moved && s.enemyHp === foeHealth(s.floor))) return;
    const d = distance(s.player, s.enemy);
    const ai = m['enemy-ai'].decideEnemy(d, s.elapsed += dt, s.enemyPhase,
      enraged() ? { windup: 0.28, recovery: 0.45 } : {});
    if (ai.phase !== s.enemyPhase) s.elapsed = 0;
    s.enemyPhase = ai.phase;
    if (ai.hit && !dodging()) {
      s.hp = m.combat.applyDamage(s.hp, Math.max(1, enemyAttack - m.equipment.statValue(0, 'defense', gear())));
      if (!s.hp) {
        s.phase = 'defeated';
        if (s.run) s.run = m.runs!.advanceRun(s.run, 'defeat');
      }
    } else if (ai.phase === 'chase') {
      const path = find(s.enemy, s.player);
      const target = path?.[1] ? center(path[1]) : s.player;
      s.enemy = m.controller.moveActor(s.enemy, delta(s.enemy, target), 2, dt, blocked);
    }
  }
  function tick(dt: number, input: Point = { x: 0, y: 0 }) {
    if (!nonnegative(dt) || dt > 60 || !Number.isFinite(Math.hypot(input.x, input.y))) throw new RangeError('Invalid action tick');
    const steps = Math.ceil(dt * 60);
    for (let i = 0; i < steps && s.phase === 'playing'; i++) step(dt / steps, input);
  }
  function enter(floor: number) {
    Object.assign(s, encounter(floor), { floor, phase: 'playing', hp: health(s.run) });
    rows = layout(s.run?.seed ?? seed);
    events.emit('enter', floor);
  }
  function act(id: string): boolean {
    if (id === 'next') id = next();
    if (id === 'restart') {
      if (s.run && s.phase !== 'won' && s.phase !== 'defeated') return false;
      s = fresh(s.run ? m.runs!.advanceRun(s.run, 'restart') : null);
      rows = layout(s.run?.seed ?? seed);
      return true;
    }
    if (id === 'invest' && s.run && m.runs!.canInvest(s.run)) {
      s.run = m.runs!.advanceRun(s.run, 'invest');
      return true;
    }
    if (s.phase === 'upgrade' && s.run && (id === 'power' || id === 'vitality' || id === 'event')) {
      s.run = m.runs!.advanceRun(s.run, id);
      enter(s.run.floor);
      return true;
    }
    if (s.phase !== 'playing') return false;
    if (id === 'move') return goTo(s.enemy);
    if (id === 'dodge') {
      const dash = m.combat.tryAction(s.now, s.dodgeReady, dodgeCooldown);
      if (!dash.used) return false;
      s.dodgeReady = dash.readyAt;
      s.route = [];
      move(m.controller.dodgeActor(s.player, s.facing, 1.75, blocked));
    } else if (id === 'cast' && s.enemyHp && near()) {
      const cast = m.abilities.castAbility({ cost: 2, cooldown }, s.now, s.ready, s.mana);
      if (!cast.used) return false;
      s.casts++;
      s.ready = cast.readyAt;
      s.mana = cast.resource;
      s.route = [];
      s.statuses = m.status.applyStatus(s.statuses, burn);
      damage(power());
    } else if (id === 'collect' && s.kills > s.collected && near()) {
      const item = reward(s.floor);
      const bag = m.inventory.addItem(s.bag, item.id);
      if (!bag) return false;
      s.bag = bag;
      s.collected++;
      events.emit('collect', item.id);
    } else if (id === 'equip' && s.collected > s.equipped) {
      const item = reward(s.floor);
      const bag = m.inventory.removeItem(s.bag, item.id);
      if (!bag) return false;
      s.bag = bag;
      s.equipped++;
      events.emit('equip', item.id);
    } else if (id === 'exit' && s.equipped === s.floor && near()) {
      if (s.run) {
        s.run = m.runs!.advanceRun(s.run, 'clear');
        s.phase = s.run.phase;
      } else if (s.floor === slots.length) s.phase = 'won';
      else enter(s.floor + 1);
    } else return false;
    return true;
  }
  function valid(value: unknown): value is Session {
    const a = value as Session;
    if (!a || typeof a !== 'object' || !Number.isInteger(a.floor) || a.floor < 1 || a.floor > slots.length
      || !['playing', 'defeated', 'won', 'upgrade'].includes(a.phase)) return false;
    if (m.runs ? !m.runs.isRunState(a.run) || a.run?.floor !== a.floor || a.run.phase !== a.phase
      || a.run.floors !== slots.length : a.run !== null || a.phase === 'upgrade') return false;
    const board = layout(a.run?.seed ?? seed);
    const validPoint = (p: Point) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y)
      && board[Math.floor(p.y)]?.[Math.floor(p.x)] === '.';
    if (![a.hp, a.enemyHp, a.mana, a.elapsed, a.now, a.ready, a.dodgeReady, a.distance].every(nonnegative)
      || a.ready > a.now + cooldown || a.dodgeReady > a.now + dodgeCooldown || a.elapsed > a.now
      || a.hp > health(a.run) || a.enemyHp > foeHealth(a.floor) || a.mana > 10 || (a.hp === 0) !== (a.phase === 'defeated')
      || !Number.isSafeInteger(a.casts) || a.casts < a.kills || a.kills !== a.floor - Number(a.enemyHp > 0)
      || ![a.floor - 1, a.kills].includes(a.collected) || ![a.floor - 1, a.collected].includes(a.equipped)
      || (['upgrade', 'won'].includes(a.phase) && a.equipped !== a.floor) || (a.phase === 'won' && a.floor !== slots.length)
      || !validPoint(a.player) || !validPoint(a.enemy) || !Array.isArray(a.route) || a.route.length > 135 || !a.route.every(validPoint)
      || !a.facing || !Number.isFinite(a.facing.x) || !Number.isFinite(a.facing.y) || typeof a.moved !== 'boolean'
      || !['idle', 'chase', 'windup', 'recover'].includes(a.enemyPhase) || !Array.isArray(a.statuses) || a.statuses.length > Number(a.enemyHp > 0)
      || a.bag?.capacity !== 1 || a.bag.stackLimit !== 1 || !Array.isArray(a.bag.stacks)
      || a.bag.stacks.length !== a.collected - a.equipped) return false;
    m.status.tickStatuses(a.statuses, 0);
    if (a.statuses.some(effect => effect.id !== burn.id || effect.duration !== burn.duration
      || effect.interval !== burn.interval || effect.damage !== burn.damage || effect.maxStacks !== burn.maxStacks
      || Object.keys(effect.bonuses).length)) return false;
    return !a.bag.stacks.length || m.inventory.itemCount(a.bag, reward(a.floor, a).id) === 1;
  }
  const settings = [seed, enemyHp, enemyAttack, startingPower, cooldown, !!m.runs, !!m.dungeon];
  const save = () => m.persistence.saveModules({ settings, session: s });
  function load(json: string) {
    const result = m.persistence.loadModules(json, {
      settings: value => JSON.stringify(value) === JSON.stringify(settings),
      session: valid,
    });
    s = result.session;
    rows = layout(s.run?.seed ?? seed);
  }
  return { state, tick, goTo, act, save, load, on: events.on };
}
