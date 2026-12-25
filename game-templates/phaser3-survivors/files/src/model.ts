// Starfall Orchard. Positions are pixels, velocities are pixels/second.
// All gameplay runs on the same fixed clock, including the headless checks.
export const DEFAULT_TUNING = {
  duration: 120, moveSpeed: 240, maxHp: 5, fireInterval: 0.42,
  pickupRadius: 90, spawnRate: 1.5, pulseRadius: 125,
};
export type Tuning = typeof DEFAULT_TUNING;
const STEP = 1 / 60;
const SPARK = { range: 520, speed: 580, damage: 2, radius: 6, lifetime: 1.1 };
const FOES = {
  moth:   { hp: 2, speed: 74, radius: 14, xp: 1 },
  thorn:  { hp: 2, speed: 99, radius: 12, xp: 1 },
  beetle: { hp: 5, speed: 47, radius: 21, xp: 2 },
};
export type EnemyKind = keyof typeof FOES;
// Each wave lasts one sixth of the selected run. The last two fields are
// spawn probabilities. The remaining spawns are moths.
const WAVES = [
  { rate: 1.0, speed: 1.00, hp: 0, thorn: 0.12, beetle: 0.15 },
  { rate: 1.4, speed: 1.08, hp: 0, thorn: 0.22, beetle: 0.18 },
  { rate: 1.8, speed: 1.15, hp: 1, thorn: 0.22, beetle: 0.20 },
  { rate: 2.2, speed: 1.22, hp: 1, thorn: 0.30, beetle: 0.20 },
  { rate: 2.8, speed: 1.30, hp: 2, thorn: 0.30, beetle: 0.24 },
  { rate: 3.5, speed: 1.40, hp: 2, thorn: 0.35, beetle: 0.25 },
];
const CAPS = { power: Infinity, haste: 7, speed: 4, magnet: 5, heart: Infinity, pulse: Infinity, split: 2 };
export type Upgrade = keyof typeof CAPS;
const upgrades = Object.keys(CAPS) as Upgrade[];

interface Body { x: number; y: number; active: boolean }
export interface Enemy extends Body {
  kind: EnemyKind; radius: number; hp: number; speed: number;
  vx: number; vy: number; flash: number; age: number;
}
export interface Spark extends Body { vx: number; vy: number; life: number; damage: number }
export interface Gem extends Body { value: number }
export interface RunEvent {
  kind: 'shot' | 'kill' | 'hurt' | 'gem' | 'pulse' | 'upgrade' | 'won' | 'lost';
  x: number; y: number;
}
type Point = Pick<Body, 'x' | 'y'>;
function distance2(a: Point, b: Point) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const idle = () => ({ active: false, x: 0, y: 0 });

/** A new shuffle for every run a player starts. `?seed=7` in the address repeats one, for checks. */
export function runSeed(search: string, random = Math.random): number {
  const fixed = Number(new URLSearchParams(search).get('seed') || NaN);
  return Number.isInteger(fixed) && fixed >= 0 ? fixed : Math.floor(random() * 0x100000000);
}

export class Run {
  readonly enemies = Array.from({ length: 96 }, (): Enemy => ({
    ...idle(), kind: 'moth', radius: 0, hp: 0, speed: 0, vx: 0, vy: 0, flash: 0, age: 0,
  }));
  readonly sparks = Array.from({ length: 48 }, (): Spark => ({ ...idle(), vx: 0, vy: 0, life: 0, damage: 0 }));
  readonly gems = Array.from({ length: 128 }, (): Gem => ({ ...idle(), value: 0 }));
  readonly events: RunEvent[] = [];
  readonly offers: Upgrade[] = [];
  readonly ranks: Record<Upgrade, number> = { power: 0, haste: 0, speed: 0, magnet: 0, heart: 0, pulse: 0, split: 0 };
  readonly tuning: Tuning;
  phase: 'playing' | 'upgrade' | 'won' | 'lost' = 'playing';
  paused = false;
  offerId = 0;
  x = 640;
  y = 380;
  hp = 0;
  invulnerable = 0;
  xp = 0;
  level = 1;
  kills = 0;
  private seed = 0;
  private randomState = 0;
  private ticks = 0;
  private fraction = 0;
  private spawnCharge = 0;
  private shotCooldown = 0;
  private pulseCooldown = 0;

  constructor(seed = 42, tuning: Partial<Tuning> = {}) {
    this.tuning = { ...DEFAULT_TUNING, ...tuning };
    this.restart(seed);
  }

  get elapsed() { return this.ticks * STEP; }
  get duration() { return this.tuning.duration; }
  get wave() { return Math.min(WAVES.length, 1 + Math.floor(this.elapsed * WAVES.length / this.duration)); }
  get maxHp() { return this.tuning.maxHp + this.ranks.heart; }
  get nextXp() { return 3 + (this.level - 1) * 2; }
  get pickupRadius() { return this.tuning.pickupRadius + 55 * this.ranks.magnet; }
  get pulseRadius() { return this.tuning.pulseRadius; }
  get moveSpeed() { return this.tuning.moveSpeed + 30 * this.ranks.speed; }

  restart(seed = this.seed) {
    this.seed = this.randomState = seed >>> 0;
    this.phase = 'playing';
    this.paused = false;
    this.ticks = this.fraction = this.spawnCharge = this.shotCooldown = this.pulseCooldown = 0;
    this.invulnerable = this.xp = this.kills = 0;
    this.events.length = this.offers.length = 0;
    for (const key of upgrades) this.ranks[key] = 0;
    for (const pool of [this.enemies, this.gems, this.sparks]) for (const item of pool) item.active = false;
    this.hp = this.maxHp;
    this.level = 1;
    this.x = 640;
    this.y = 380;
    // A hand-placed opening makes the first pickups visible before the player moves.
    this.spawn('moth', 854, 352);
    this.spawn('moth', 471, 495);
    this.spawn('moth', 366, 218);
    this.spawn('moth', 1050, 546);
    this.spawn('beetle', 198, 388);
    this.spawn('beetle', 775, 140);
    this.spawn('beetle', 990, 469);
    this.spawn('beetle', 337, 517);
    this.spawn('beetle', 593, 154);
    this.spawn('thorn', 430, 638);
    this.spawn('thorn', 1112, 222);
    this.drop(784, 391, 1);
    this.drop(475, 346, 1);
  }

  private random() {
    this.randomState = (Math.imul(1664525, this.randomState) + 1013904223) >>> 0;
    return this.randomState / 4294967296;
  }

  /** Consume events after each call. Never bank elapsed time behind an overlay. */
  step(seconds: number, dx = 0, dy = 0) {
    this.events.length = 0;
    if (this.paused || this.phase !== 'playing' || !Number.isFinite(seconds) || seconds <= 0) return;
    this.fraction += seconds / STEP;
    const steps = Math.floor(this.fraction + 1e-9);
    this.fraction -= steps;
    const stride = STEP * this.moveSpeed / Math.max(1, Math.hypot(dx, dy));
    for (let i = 0; i < steps && this.phase === 'playing'; i++) {
      this.x = clamp(this.x + dx * stride, 26, 1254);
      this.y = clamp(this.y + dy * stride, 80, 680);
      this.tick();
    }
  }

  private tick() {
    this.ticks++;
    this.invulnerable = Math.max(0, this.invulnerable - STEP);
    const wave = WAVES[this.wave - 1];
    this.spawnCharge += STEP * Math.min(12, wave.rate * this.tuning.spawnRate);
    if (this.spawnCharge >= 1) {
      this.spawnCharge--;
      const roll = this.random();
      const kind = roll < wave.thorn ? 'thorn' : roll < wave.thorn + wave.beetle ? 'beetle' : 'moth';
      const edge = Math.floor(this.random() * 4);
      let x = edge < 2 ? (edge === 0 ? -16 : 1296) : this.random() * 1280;
      let y = edge < 2 ? 80 + this.random() * 600 : (edge === 2 ? -16 : 736);
      // If the player hugs one edge, route close spawns to the opposite side.
      if ((x - this.x) ** 2 + (y - this.y) ** 2 < 160 ** 2) {
        if (edge < 2) x = 1280 - x;
        else y = 720 - y;
      }
      this.spawn(kind, x, y);
    }
    this.attack();
    this.pursue();
    this.collect();
    if (this.hp === 0 || this.elapsed >= this.duration) {
      this.phase = this.hp === 0 ? 'lost' : 'won';
      this.emit(this.phase);
    } else if (this.xp >= this.nextXp) this.levelUp();
  }

  private emit(kind: RunEvent['kind'], at: Point = this) {
    this.events.push({ kind, x: at.x, y: at.y });
  }

  private spawn(kind: EnemyKind, x: number, y: number) {
    const foe = this.enemies.find(e => !e.active);
    if (!foe) return;
    const stats = FOES[kind], wave = WAVES[this.wave - 1];
    Object.assign(foe, { active: true, x, y, kind, radius: stats.radius, hp: stats.hp + wave.hp,
      speed: stats.speed * wave.speed, vx: 0, vy: 0, flash: 0, age: 0 });
  }

  private pursue() {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.active) continue;
      // Resolve each pair once so even a dense wave stays legible.
      for (let j = 0; j < i; j++) {
        const other = this.enemies[j];
        if (!other.active) continue;
        const x = e.x - other.x, y = e.y - other.y;
        const distance = x * x + y * y, padding = 0.92 * (e.radius + other.radius);
        if (distance >= padding * padding || distance < 0.0001) continue;
        const push = Math.min(0.5, 0.5 * (padding / Math.sqrt(distance) - 1));
        e.x += x * push;
        e.y += y * push;
        other.x -= x * push;
        other.y -= y * push;
      }
      e.age += STEP;
      e.flash = Math.max(0, e.flash - STEP);
      const dx = this.x - e.x, dy = this.y - e.y;
      const d = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
      // Thorns stop to coil, then surge. Moths weave. Beetles hold a straight course.
      const cycle = e.age % 2.6;
      const pace = e.kind === 'thorn' && cycle > 1.75 ? (cycle < 2.1 ? 0 : 1.9) : 1;
      const drift = e.kind === 'moth' ? 0.52 * Math.sin(e.age * 5) : 0;
      e.vx = (dx * pace - dy * drift) * e.speed / d;
      e.vy = (dy * pace + dx * drift) * e.speed / d;
      e.x += e.vx * STEP;
      e.y += e.vy * STEP;
      if (d < 12 + e.radius && this.invulnerable === 0) {
        this.hp = Math.max(0, this.hp - 1);
        this.invulnerable = 1;
        this.emit('hurt');
      }
    }
  }

  private attack() {
    this.shotCooldown -= STEP;
    if (this.shotCooldown <= 0) {
      let target: Enemy | undefined, nearest = SPARK.range ** 2;
      for (const e of this.enemies) {
        if (!e.active) continue;
        const d = distance2(this, e);
        if (d <= nearest) { target = e; nearest = d; }
      }
      if (target) {
        const angle = Math.atan2(target.y - this.y, target.x - this.x);
        for (let i = 0; i <= this.ranks.split; i++) {
          const spark = this.sparks.find(s => !s.active);
          if (!spark) break;
          const direction = angle + [0, 0.26, -0.26][i];
          Object.assign(spark, { active: true, x: this.x, y: this.y, life: SPARK.lifetime,
            vx: Math.cos(direction) * SPARK.speed, vy: Math.sin(direction) * SPARK.speed,
            damage: SPARK.damage + this.ranks.power });
        }
        this.shotCooldown = this.tuning.fireInterval * 0.85 ** this.ranks.haste;
        this.emit('shot');
      }
    }
    if (this.ranks.pulse && (this.pulseCooldown -= STEP) <= 0) {
      this.pulseCooldown = 2;
      this.emit('pulse');
      for (const e of this.enemies) {
        if (e.active && distance2(this, e) <= (this.pulseRadius + e.radius) ** 2) this.hit(e, this.ranks.pulse);
      }
    }
    for (const s of this.sparks) {
      if (!s.active) continue;
      s.x += s.vx * STEP;
      s.y += s.vy * STEP;
      s.life -= STEP;
      if (s.life <= 0 || s.x < 0 || s.x > 1280 || s.y < 0 || s.y > 720) s.active = false;
      if (!s.active) continue;
      for (const e of this.enemies) {
        if (!e.active || distance2(s, e) > (SPARK.radius + e.radius) ** 2) continue;
        this.hit(e, s.damage);
        s.active = false;
        break;
      }
    }
  }

  private hit(e: Enemy, damage: number) {
    e.hp -= damage;
    e.flash = 0.1;
    if (e.hp > 0) return;
    e.active = false;
    this.kills++;
    this.emit('kill', e);
    // A close kill scatters its gem just beyond the initial pickup radius.
    // Moving toward the drop or upgrading the magnet brings it in.
    const angle = Math.atan2(e.y - this.y, e.x - this.x);
    const distance = Math.max(108, Math.hypot(e.x - this.x, e.y - this.y));
    this.drop(clamp(this.x + Math.cos(angle) * distance, 26, 1254),
      clamp(this.y + Math.sin(angle) * distance, 80, 680), FOES[e.kind].xp);
  }

  private drop(x: number, y: number, value: number) {
    const gem = this.gems.find(g => !g.active);
    if (gem) Object.assign(gem, { active: true, x, y, value });
    else this.gems[0].value += value;
  }

  private collect() {
    for (const gem of this.gems) {
      if (!gem.active || distance2(this, gem) > this.pickupRadius ** 2) continue;
      gem.active = false;
      this.xp += gem.value;
      this.emit('gem', gem);
    }
  }

  private levelUp() {
    this.xp -= this.nextXp;
    this.level++;
    this.phase = 'upgrade';
    this.offerId++;
    const eligible = upgrades.filter(key => this.ranks[key] < CAPS[key]);
    while (this.offers.length < 3) {
      const index = Math.floor(this.random() * eligible.length);
      this.offers.push(eligible.splice(index, 1)[0]);
    }
    this.emit('upgrade');
  }

  /** Pass the id captured when drawing the cards so a stale click cannot spend another level. */
  choose(upgrade: Upgrade, offerId = this.offerId) {
    if (this.paused || this.phase !== 'upgrade' || offerId !== this.offerId || !this.offers.includes(upgrade)) return false;
    this.ranks[upgrade]++;
    if (upgrade === 'heart') this.hp = Math.min(this.maxHp, this.hp + 2);
    this.offers.length = 0;
    if (this.xp >= this.nextXp) this.levelUp();
    else this.phase = 'playing';
    return true;
  }
}
