/**
 * A small Phaser fight for `apps/daemon/tests/game/hud/phaser.test.ts`. Its hits go through the same code that a player's blows go through: armour turns
 * 12 into 7, the health is written once, and only then the HUD hears of it. The address of the page chooses what the HUD shows,
 * also a wrong number on purpose. It runs in the browser, so everything from outside is handed in.
 *
 * Space strikes the guard, C strikes hard, F strikes both enemies very fast, the arrows walk, and walking into the guard hurts.
 * I makes the guard immune or not, H heals him, R starts again and P pauses.
 */
import type { applyDamage, heal, tryAction } from '../../openpixo-gameplay/combat.js';
import type { phaserHealthBar, phaserHearts, PhaserHealth } from '../web/pixo-health.js';
import type { phaserLabels, PhaserLabels, ToldHit } from '../web/pixo-labels.js';

export interface FightTools { applyDamage: typeof applyDamage; heal: typeof heal; tryAction: typeof tryAction; phaserLabels: typeof phaserLabels; phaserHealthBar: typeof phaserHealthBar; phaserHearts: typeof phaserHearts }
type Pose = 'idle' | 'lift' | 'hurt';
interface Enemy { id: string; x: number; hp: number; max: number; armour: number; immune: boolean; nextMs: number; actions: number; hurtMs: number }

const WIDE = 1280, HIGH = 720, GROUND = 520, TALL = 150;
const REACH = 150, TOUCH = 90, COOLDOWN = 300, WARNING = 350;
/** The bar of the hero has words in it, so only the other one can be measured by its colours. */
const BOSS = { x: 640, y: 60, width: 400, height: 18 }, HERO = { x: 150, y: 60, width: 200, height: 18 };
const INK = { fill: [0xe2, 0x50, 0x4f], trail: [0xff, 0xd9, 0xa0], gain: [0x8f, 0xf0, 0xa4], empty: [0x3a, 0x25, 0x33] } as const;
const CLOTH: Record<string, [body: string, dark: string, head: string]> = { hero: ['#4f7cc9', '#2b4474', '#f2c9a0'], guard: ['#8a5a9c', '#4b2c5c', '#9fb0c8'], scout: ['#4f9c83', '#24584a', '#a9c98f'] };

/** A figure as a real picture: a playtest only lays numbers beside painted things. */
function paintFigure(pen: CanvasRenderingContext2D, who: string, pose: Pose): void {
  const [body, dark, head] = CLOTH[who]!, left = who === 'hero' ? 1 : -1;
  pen.translate(70, 0);
  pen.scale(left, 1);
  const part = (colour: string, points: number[][]) => { pen.fillStyle = pose === 'hurt' ? '#ffe9dc' : colour; pen.beginPath(); for (const [x, y] of points) pen.lineTo(x!, y!); pen.closePath(); pen.fill(); pen.lineWidth = 3; pen.strokeStyle = '#1a1522'; pen.stroke(); };
  part(dark, [[-20, 108], [-4, 108], [-6, 148], [-24, 148]]);
  part(dark, [[4, 108], [20, 108], [24, 148], [6, 148]]);
  part(body, [[-24, 60], [24, 60], [28, 114], [-28, 114]]);
  part(head, [[-17, 24], [0, 16], [17, 24], [18, 46], [10, 58], [-10, 58], [-18, 46]]);
  part('#1a1522', [[6, 36], [13, 36], [13, 41], [6, 41]]);
  part('#e8e2d4', pose === 'lift' ? [[22, 72], [30, 72], [52, 6], [42, 2]] : [[22, 84], [26, 92], [66, 78], [64, 70]]);
}
/** Busy on purpose, so that an outline has something to do. */
function paintField(pen: CanvasRenderingContext2D): void {
  const sky = pen.createLinearGradient(0, 0, 0, GROUND);
  sky.addColorStop(0, '#5b6fa8'); sky.addColorStop(1, '#f0c9a0');
  pen.fillStyle = sky; pen.fillRect(0, 0, WIDE, HIGH);
  for (let i = 0; i < 90; i++) { pen.fillStyle = ['#d9a779', '#b98a6c', '#efe0c0', '#7e6a86'][i % 4]!; pen.beginPath(); pen.arc(i * 173 % WIDE, 250 + i * 71 % 220, 18 + i * 7 % 30, 0, 7); pen.fill(); }
  pen.fillStyle = '#5d7449'; pen.fillRect(0, GROUND - 14, WIDE, HIGH);
  for (let i = 0; i < 160; i++) { pen.fillStyle = i % 2 ? '#4a5f3c' : '#7b9460'; pen.fillRect(i * 97 % WIDE, GROUND + i * 37 % 200, 34, 5); }
}
function paintWarning(pen: CanvasRenderingContext2D): void {
  pen.fillStyle = '#e2504f'; pen.strokeStyle = '#1a1522'; pen.lineWidth = 4; pen.beginPath(); pen.arc(20, 20, 16, 0, 7); pen.fill(); pen.stroke();
  pen.fillStyle = '#fff'; pen.fillRect(17, 10, 6, 12); pen.fillRect(17, 25, 6, 5);
}
function paintHeart(pen: CanvasRenderingContext2D, colour: string, half: boolean): void {
  if (half) { pen.beginPath(); pen.rect(0, 0, 20, 40); pen.clip(); }
  pen.beginPath(); pen.moveTo(20, 36); pen.bezierCurveTo(-8, 18, 4, 0, 20, 12); pen.bezierCurveTo(36, 0, 48, 18, 20, 36);
  pen.fillStyle = colour; pen.fill(); pen.lineWidth = 3; pen.strokeStyle = '#1a1522'; pen.stroke();
}
function paintBar(pen: CanvasRenderingContext2D, track: boolean): void {
  if (track) { pen.fillStyle = '#c9a15a'; pen.fillRect(0, 0, 420, 38); pen.fillStyle = '#3a2533'; pen.fillRect(8, 8, 404, 22); return; }
  const shine = pen.createLinearGradient(0, 0, 0, 18);
  shine.addColorStop(0, '#ff9a8a'); shine.addColorStop(0.5, '#e2504f'); shine.addColorStop(1, '#8f2a35');
  pen.fillStyle = shine; pen.beginPath(); pen.roundRect(0, 0, 400, 18, 9); pen.fill();
}

/** The same seed gives the same enemies. */
function lots(seed: number) {
  let at = seed >>> 0;
  return { at: () => at, draw(): number { at = (at + 0x6d2b79f5) >>> 0; let mixed = Math.imul(at ^ (at >>> 15), at | 1); mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61); return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296; } };
}

export function startFight(Phaser: any, tools: FightTools, asked: URLSearchParams): void {
  const is = (name: string, value: string) => asked.get(name) === value, number = (name: string, otherwise: number) => Number(asked.get(name) ?? otherwise);
  /** `hud=off` leaves out everything that only shows. */
  const shows = !is('hud', 'off'), hearts = is('hero', 'hearts'), zoom = number('zoom', 1), calm = is('calm', 'yes');
  const places = is('start', 'far') ? [260, 640, 800] : is('start', 'edge') ? [1040, 1180, 1266] : [500, 640, 800];
  let rounds = 0;

  class Fight extends Phaser.Scene {
    constructor() { super('fight'); }
    preload(): void { for (const name of ['duel', 'crowd', 'trail', 'hearts']) this.load.json(name, `hud/${name}.json`); }
    create(): void {
      rounds++;
      const draw = (key: string, width: number, height: number, paint: (pen: CanvasRenderingContext2D) => void) => { if (this.textures.exists(key)) return; const sheet = this.textures.createCanvas(key, width, height); paint(sheet.getContext()); sheet.refresh(); };
      draw('field', WIDE, HIGH, paintField);
      draw('warning', 40, 40, paintWarning);
      for (const who of ['hero', 'guard', 'scout']) for (const pose of ['idle', 'lift', 'hurt'] as const) draw(`${who}-${pose}`, 140, TALL, pen => paintFigure(pen, who, pose));
      draw('heart', 40, 40, pen => paintHeart(pen, '#e2504f', false)); draw('heart-half', 40, 40, pen => paintHeart(pen, '#e2504f', true)); draw('socket', 40, 40, pen => paintHeart(pen, '#3a2533', false));
      draw('bar-fill', 400, 18, pen => paintBar(pen, false)); draw('bar-track', 420, 38, pen => paintBar(pen, true));

      const lot = lots(number('seed', 7)), json = (name: string) => this.cache.json.get(name);
      const enemy = (id: string, x: number, hp: number, max: number, armour: number): Enemy => ({ id, x, hp, max, armour, immune: false, nextMs: 700 + Math.round(lot.draw() * 300), actions: 0, hurtMs: -1e9 });
      const hero = { x: places[0]!, max: hearts ? 10 : 100, hp: hearts ? 10 : 100, readyMs: 0, safeMs: 0, swingMs: -1e9 };
      const enemies = [enemy('guard', places[1]!, number('guard', 100), 100, 5), enemy('scout', places[2]!, 60, 60, 0)], blows: { atMs: number; on: string; raw: number; critical?: boolean }[] = [];
      let nowMs = 0, hits = 0, blocked = 0;

      this.add.image(WIDE / 2, HIGH / 2, 'field');
      const camera = this.cameras.main;
      // The right and the lower edge of the field stay the edges of the window.
      if (zoom !== 1) { camera.setZoom(zoom); camera.setScroll((WIDE - WIDE / zoom) / 2, (HIGH - HIGH / zoom) / 2); }
      const figures = new Map<string, any>([['hero', hero.x], ...enemies.map(one => [one.id, one.x] as const)].map(([id, x]) => [id as string, this.add.image(x, GROUND, `${id}-idle`).setOrigin(0.5, 1).setDepth(10)]));
      // Smaller than what a playtest takes for a figure, or a number that appears under the sign belongs to nobody.
      const warnings = new Map(enemies.map(one => [one.id, this.add.image(one.x, GROUND - TALL - 62, 'warning').setScale(0.85).setDepth(700).setVisible(false)]));

      // ---- What only shows
      const shared = { ...(is('clock', 'own') ? { clock: () => nowMs } : {}), reducedMotion: () => calm }, art = is('art', 'yes');
      const numbers: PhaserLabels | null = !shows || is('label', 'none') ? null : tools.phaserLabels(this as any, { ...json(asked.get('numbers') ?? 'duel'), ...(is('design', 'raw') ? { shows: 'raw' } : {}) },
        { ...shared, at: id => { const figure = figures.get(id); return figure ? { x: figure.x, y: figure.y - TALL + 14 } : null; } });
      const bars: { boss?: PhaserHealth; hero?: PhaserHealth; scout?: PhaserHealth } = !shows ? {} : {
        boss: tools.phaserHealthBar(this as any, json('trail'), { ...shared, ...BOSS, fixed: true, ...(art ? { art: { fill: 'bar-fill', track: 'bar-track' } } : {}) }),
        hero: hearts ? tools.phaserHearts(this as any, json('hearts'), { ...shared, x: 60, y: 60, size: 40, ...(art ? { art: { full: 'heart', half: 'heart-half', empty: 'socket' } } : {}) }) : tools.phaserHealthBar(this as any, json('trail'), { ...shared, ...HERO, fixed: true, text: {} }),
        scout: tools.phaserHealthBar(this as any, json('trail'), { ...shared, x: 0, y: 10, width: 70, height: 8, follow: () => figures.get('scout') ?? null }),
      };
      /** The mistake that the tests are about: the blow before armour, in a design that says what was lost. */
      const tell = (hit: ToldHit) => { numbers?.push(is('label', 'wrong') ? { ...hit, hpAfter: hit.hpBefore - hit.raw! } : hit); };

      // ---- The rules
      const strike = (on: Enemy | undefined, raw: number, critical = false) => {
        if (!on || on.hp <= 0) return;
        const hpBefore = on.hp;
        if (on.immune) blocked++; else on.hp = tools.applyDamage(on.hp, Math.max(0, raw - on.armour));
        if (on.hp < hpBefore) on.hurtMs = nowMs;
        tell({ id: `hit-${++hits}`, target: on.id, kind: critical ? 'critical' : 'normal', hpBefore, hpAfter: on.hp, raw: on.immune ? 0 : raw });
        if (on.hp <= 0) { figures.get(on.id).destroy(); figures.delete(on.id); warnings.get(on.id)!.setVisible(false); }
      };
      const swing = (raw: number, critical = false) => {
        const tried = tools.tryAction(nowMs, hero.readyMs, COOLDOWN);
        if (!tried.used) return;
        hero.readyMs = tried.readyAt; hero.swingMs = nowMs;
        const near = enemies.find(one => one.hp > 0 && Math.abs(one.x - hero.x) <= REACH);
        strike(near, raw, critical);
      };
      const keys = this.input.keyboard.addKeys('LEFT,RIGHT'), press = (key: string, then: () => void) => this.input.keyboard.on(`keydown-${key}`, (event: KeyboardEvent) => { if (!event.repeat) then(); });
      press('SPACE', () => swing(12));
      press('C', () => swing(24, true));
      press('F', () => {
        for (let i = 0; i < 9; i++) blows.push({ atMs: nowMs + i * 50, on: 'guard', raw: 8 });
        for (let i = 0; i < 7; i++) blows.push({ atMs: nowMs + 25 + i * 60, on: 'scout', raw: 4 });
        blows.push({ atMs: nowMs + 220, on: 'guard', raw: 24, critical: true });
        blows.sort((a, b) => a.atMs - b.atMs);
      });
      press('I', () => { enemies[0]!.immune = !enemies[0]!.immune; });
      press('H', () => { const on = enemies[0]!, hpBefore = on.hp; if (hpBefore <= 0) return; on.hp = tools.heal(on.hp, 15, on.max); tell({ id: `heal-${++hits}`, target: on.id, kind: 'heal', hpBefore, hpAfter: on.hp, raw: 0 }); });
      press('R', () => this.scene.restart());

      this.update = (_time: number, delta: number) => {
        nowMs += delta;
        const walk = (keys.RIGHT.isDown ? 1 : 0) - (keys.LEFT.isDown ? 1 : 0), wall = enemies.find(one => one.hp > 0 && one.x > hero.x);
        hero.x = Math.max(60, hero.x + walk * 0.22 * delta);
        if (wall && hero.x > wall.x - TOUCH) {
          hero.x = wall.x - TOUCH;
          if (walk > 0 && nowMs >= hero.safeMs) { hero.hp = tools.applyDamage(hero.hp, hearts ? 3 : 7); hero.safeMs = nowMs + 1200; }
        }
        while (blows[0] && blows[0].atMs <= nowMs) { const { on, raw, critical } = blows.shift()!; strike(enemies.find(one => one.id === on), raw, critical); }
        for (const one of enemies) {
          if (one.hp <= 0) continue;
          // The hero's shield takes it. What counts here is when they strike, and that a player sees it coming.
          if (nowMs >= one.nextMs) { one.actions++; one.nextMs += 900 + Math.round(lot.draw() * 500); }
          const lifts = nowMs >= one.nextMs - WARNING;
          figures.get(one.id).setTexture(`${one.id}-${nowMs - one.hurtMs < 90 ? 'hurt' : lifts ? 'lift' : 'idle'}`);
          warnings.get(one.id)!.setVisible(lifts);
        }
        figures.get('hero').setPosition(Math.round(hero.x), GROUND).setTexture(nowMs - hero.swingMs < 120 ? 'hero-lift' : 'hero-idle');
        bars.boss?.set(enemies[0]!.hp, enemies[0]!.max); bars.hero?.set(hero.hp, hero.max); bars.scout?.set(enemies[1]!.hp, enemies[1]!.max);
      };

      /** How many pixels of each colour really stand in the bar. */
      const coloured = ({ x, y, width }: typeof BOSS) => {
        const { gl } = this.sys.renderer, row = new Uint8Array(width * 4), found = { fill: 0, trail: 0, gain: 0, empty: 0 };
        gl.readPixels(x - width / 2, HIGH - y - 1, width, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (let i = 0; i < width; i++) for (const name of Object.keys(INK) as (keyof typeof INK)[]) if (INK[name].every((value, c) => Math.abs(value - row[i * 4 + c]!) < 4)) found[name]++;
        return found;
      };
      (window as any).openpixoState = () => {
        const written = this.children.list.filter((one: any) => one.type === 'Text' && one.visible).map((one: any) => {
          const box = one.getBounds(), onScreen = (at: number, scroll: number, size: number) => (at - scroll - size / 2) * camera.zoom + size / 2;
          return { text: one.text, alpha: one.alpha, depth: one.depth, left: onScreen(box.left, camera.scrollX, WIDE), right: onScreen(box.right, camera.scrollX, WIDE), top: onScreen(box.top, camera.scrollY, HIGH), bottom: onScreen(box.bottom, camera.scrollY, HIGH) };
        });
        return {
          phase: this.scene.isPaused() ? 'paused' : 'fight', rounds, heroHp: hero.hp, guardHp: enemies[0]!.hp, scoutHp: enemies[1]!.hp, guardActions: enemies[0]!.actions, scoutActions: enemies[1]!.actions, randomAt: lot.at(), hits, blocked,
          ...(numbers ? { numbers: numbers.report() } : {}),
          hud: { written, boss: bars.boss?.report() ?? null, hero: bars.hero?.report() ?? null, ...(shows && !art ? { bossPixels: coloured(BOSS) } : {}),
            objects: this.children.length, listeners: this.sys.events.listenerCount('postupdate') + this.sys.events.listenerCount('preupdate') + this.sys.events.listenerCount('shutdown') },
        };
      };
    }
  }
  /** A scene that stands still hears no keys, so somebody else has to wake it. */
  class Desk extends Phaser.Scene {
    constructor() { super({ key: 'desk', active: true }); }
    create(): void { this.input.keyboard.on('keydown-P', () => { if (this.scene.isPaused('fight')) this.scene.resume('fight'); else this.scene.pause('fight'); }); }
  }
  new Phaser.Game({ type: Phaser.WEBGL, width: WIDE, height: HIGH, backgroundColor: '#000', banner: false, audio: { noAudio: true }, render: { preserveDrawingBuffer: true }, scene: [Fight, Desk] });
}
