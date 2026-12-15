/** Side-view simulation in logical pixels. Positions denote feet, y increases downwards. */
export interface PlatformModules {
  controller: typeof import('./controller.js');
  combat: typeof import('./combat.js');
  'enemy-ai': typeof import('./enemy-ai.js');
  persistence: typeof import('./persistence.js');
}

const courses = [
  [[0, 350, 532], [415, 665, 436], [736, 950, 364], [1020, 1280, 452]],
  [[0, 342, 516], [414, 636, 390], [725, 933, 472], [1010, 1280, 364]],
  [[0, 324, 514], [394, 584, 428], [667, 858, 334], [925, 1280, 430]],
] as const;
const platformForEnemy = [0, 1, 3] as const;
export const defaultConfig = { speed: 360, jumpSpeed: 760, gravity: 1660, maxHp: 5 };
const direction = (dx: number): -1 | 1 => dx < 0 ? -1 : 1;
const phaseNames = ['idle', 'chase', 'windup', 'recover'];

export function createPlatformer(m: PlatformModules, config: Partial<typeof defaultConfig> = {}) {
  const { speed, jumpSpeed, gravity, maxHp } = { ...defaultConfig, ...config };
  if (![speed, jumpSpeed, gravity, maxHp].every(n => Number.isFinite(n) && n > 0 && n <= 10000)
    || !Number.isInteger(maxHp)) throw new RangeError('Invalid platformer settings');
  const ai = m['enemy-ai'];
  const settings = [speed, jumpSpeed, gravity, maxHp];
  const ledges = (level: number) => courses[level - 1]!;
  const enemyLedge = (level: number) => ledges(level)[platformForEnemy[level - 1]!];
  const foeHp = (level: number) => [3, 5, 9][level - 1]!;
  function spawn(level: number) {
    const [left, right] = enemyLedge(level);
    return {
      level, x: 158, y: ledges(level)[0][2] as number, vy: 0, facing: 1, grounded: true,
      grace: 0.09, buffered: 0, invincible: 0, cooldown: 0, combo: 0, chain: 0, roll: 0,
      enemyX: level === 1 ? 239 : (left + right) / 2, enemyHp: foeHp(level), patrol: -1 as -1 | 1,
      enemyPhase: 'idle' as import('./enemy-ai.js').EnemyPhase, elapsed: 0, started: false,
    };
  }
  const fresh = () => ({
    ...spawn(1), hp: maxHp, phase: 'playing' as 'playing' | 'won' | 'defeated',
    jumps: 0, hits: 0, kills: 0, falls: 0,
  });
  let s = fresh();
  const stage = () => s.level === 3 ? ai.bossStage(s.enemyHp, foeHp(s.level)) : 1;
  const enemyY = () => enemyLedge(s.level)[2];
  const distance = () => Math.hypot(s.enemyX - s.x, enemyY() - s.y);

  function hurt() {
    s.hp = m.combat.applyDamage(s.hp, 1);
    s.invincible = 1;
    if (!s.hp) s.phase = 'defeated';
  }

  function act(command: string) {
    if (command === 'restart') { s = fresh(); return true; }
    if (s.phase !== 'playing') return false;
    if (command === 'jump') s.buffered = 0.12;
    else if (command === 'roll' && !s.roll) {
      s.roll = 0.85;
      s.invincible = Math.max(s.invincible, 0.27);
    } else if (command === 'strike' && !s.cooldown) {
      s.cooldown = 0.16;
      if (s.enemyHp && distance() <= 119) {
        s.facing = direction(s.enemyX - s.x);
        s.combo = s.chain > 0 ? s.combo % 3 + 1 : 1;
        s.chain = 0.75;
        s.hits++;
        s.enemyHp = m.combat.applyDamage(s.enemyHp, s.combo);
        if (!s.enemyHp) { s.kills++; s.enemyPhase = 'idle'; }
      } else s.chain = s.combo = 0;
    } else return false;
    s.started = true;
    return true;
  }

  function updateEnemy(dt: number) {
    if (!s.enemyHp) return;
    const [a, b] = enemyLedge(s.level);
    const left = a + 35, right = b - 35;
    const angry = stage() > 1;
    const next = ai.decideEnemy(distance(), s.elapsed += dt, s.enemyPhase,
      { sense: 260, reach: 74, windup: angry ? 0.26 : 0.5, recovery: angry ? 0.38 : 0.7 });
    if (s.enemyPhase !== next.phase) s.elapsed = 0;
    s.enemyPhase = next.phase;
    if (next.hit && !s.invincible) hurt();
    if (next.phase === 'idle') {
      const patrol = ai.patrolAxis(s.enemyX, s.patrol, 55 * dt, left, right);
      s.enemyX = patrol.position;
      s.patrol = patrol.direction;
    } else if (next.phase === 'chase') {
      s.patrol = direction(s.x - s.enemyX);
      s.enemyX = Math.max(left, Math.min(right, s.enemyX + s.patrol * (angry ? 165 : 90) * dt));
    }
  }

  function step(dt: number, axis: number) {
    for (const timer of ['cooldown', 'chain', 'invincible', 'roll'] as const) s[timer] = Math.max(0, s[timer] - dt);
    if (!s.chain) s.combo = 0;
    if (axis) s.facing = direction(axis);
    if (s.buffered && s.grace) {
      s.vy = -jumpSpeed;
      s.buffered = s.grace = 0;
      s.grounded = false;
      s.jumps++;
    }
    s.buffered = Math.max(0, s.buffered - dt);
    const rolling = s.roll > 0.61;
    s.x = m.controller.moveActor(s, { x: rolling ? s.facing : axis, y: 0 }, speed * (rolling ? 1.6 : 1), dt,
      p => p.x < 22 || p.x > 1258, 8).x;
    const before = s.y;
    s.vy += gravity * dt;
    s.y += s.vy * dt;
    s.grounded = false;
    for (const [left, right, y] of ledges(s.level)) {
      if (s.x >= left && s.x <= right && before <= y && s.y >= y) {
        s.y = y;
        s.vy = 0;
        s.grounded = true;
        break;
      }
    }
    s.grace = s.grounded ? 0.09 : Math.max(0, s.grace - dt);
    if (s.y > 645) {
      s.falls++;
      hurt();
      s.x = 158;
      s.y = ledges(s.level)[0][2];
      s.vy = s.roll = 0;
      s.grounded = true;
      s.grace = 0.09;
      return;
    }
    updateEnemy(dt);
    if (!s.enemyHp && s.x >= 1170 && s.grounded) {
      if (s.level === courses.length) s.phase = 'won';
      else Object.assign(s, spawn(s.level + 1));
    }
  }

  function tick(dt: number, axis = 0) {
    if (!Number.isFinite(dt) || dt < 0 || dt > 60 || !Number.isFinite(axis) || Math.abs(axis) > 1) {
      throw new RangeError('Invalid platformer tick');
    }
    if (s.phase !== 'playing') return;
    if (axis) s.started = true;
    const n = Math.ceil(dt * 120);
    for (let i = 0; i < n && s.started && s.phase === 'playing'; i++) step(dt / n, axis);
  }

  function valid(value: unknown): value is typeof s {
    const v = value as typeof s;
    if (!v || typeof v !== 'object' || Object.keys(v).length !== Object.keys(s).length
      || !Object.keys(s).every(key => Object.hasOwn(v, key))) return false;
    const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
    const within = (n: number, lo: number, hi: number) => Number.isFinite(n) && n >= lo && n <= hi;
    if (![v.level, v.hp, v.enemyHp, v.jumps, v.hits, v.kills, v.falls, v.combo].every(count)
      || !within(v.level, 1, 3) || v.hp > maxHp || v.enemyHp > foeHp(v.level) || v.combo > 3
      || v.kills !== v.level - Number(v.enemyHp > 0) || v.hits < v.kills || v.falls > maxHp - v.hp) return false;
    const [left, right] = enemyLedge(v.level);
    return within(v.x, 22, 1258) && within(v.y, -jumpSpeed * jumpSpeed / (2 * gravity), 645)
      && within(v.vy, -jumpSpeed, Math.hypot(jumpSpeed, Math.sqrt(2 * gravity * 645)) + gravity / 120)
      && within(v.enemyX, left + 35, right - 35) && [-1, 1].includes(v.facing) && [-1, 1].includes(v.patrol)
      && typeof v.grounded === 'boolean' && typeof v.started === 'boolean' && phaseNames.includes(v.enemyPhase)
      && (!v.grounded || v.vy === 0 && ledges(v.level).some(([a, b, y]) => v.x >= a && v.x <= b && v.y === y))
      && within(v.grace, 0, 0.09) && within(v.buffered, 0, 0.12) && within(v.roll, 0, 0.85)
      && within(v.cooldown, 0, 0.16) && within(v.chain, 0, 0.75) && within(v.invincible, 0, 1)
      && within(v.elapsed, 0, Number.MAX_SAFE_INTEGER) && ['won', 'playing', 'defeated'].includes(v.phase)
      && (v.phase === 'defeated') === (v.hp === 0) && (v.phase !== 'won' || v.kills === courses.length && v.x >= 1170);
  }
  return {
    state: () => ({ ...s, maxHp, enemyY: enemyY(), enemyMaxHp: foeHp(s.level), stage: stage(),
      ledges: ledges(s.level).map(row => [...row]), levels: courses.length }),
    tick, act,
    save: () => m.persistence.saveModules({ settings, session: s }),
    load(json: string) {
      const data = m.persistence.loadModules(json, { settings: v => JSON.stringify(v) === JSON.stringify(settings), session: valid });
      s = data.session;
    },
  };
}
