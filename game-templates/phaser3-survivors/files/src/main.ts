import Phaser from 'phaser';
import { Run, runSeed, type RunEvent } from './model.ts';
import { tuning } from './tuning.ts';
import { paintArt } from './art.ts';
import { drawInterface, hoveredCard, zh, type Screen } from './interface.ts';
import { pageOpens } from './pages.ts';

const key = 'starfall-orchard.best';
type Point = { x: number; y: number };

class Orchard extends Phaser.Scene {
  private readonly run = new Run(runSeed(location.search), tuning);
  private ready = true;
  private selected = 0;
  private shownOffer = -1;
  private best = 0;
  private dragging = false;
  private muted = false;
  private audio?: AudioContext;
  private hero!: Phaser.GameObjects.Image;
  private light!: Phaser.GameObjects.Image;
  private feet!: Phaser.GameObjects.Image;
  private overlay!: Phaser.Textures.CanvasTexture;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private lastHUD = '';
  private visualTime = 0;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  private get screen(): Screen {
    return this.ready ? 'ready' : this.run.paused ? 'paused' : this.run.phase;
  }

  create() {
    document.documentElement.lang = zh ? 'zh-CN' : 'en';
    if (zh) document.title = '星落果园';
    try { this.best = Number(localStorage.getItem(key)) || 0; } catch { /* Storage may be disabled. */ }
    paintArt(this);
    this.add.image(640, 360, 'orchard').setScale(2);
    this.feet = this.add.image(0, 0, 'shadow').setDepth(4);
    this.light = this.add.image(0, 0, 'halo').setDepth(4);
    this.hero = this.add.image(0, 0, 'keeper').setDepth(5);
    this.overlay = this.textures.createCanvas('interface', 1280, 720)!;
    this.add.image(0, 0, 'interface').setOrigin(0).setDepth(10);
    this.registerInput();
    this.renderWorld(0, false);
    // Read-only values for playtests. No test shortcut changes the live simulation.
    const state = () => {
      const r = this.run;
      return { phase: this.screen, x: r.x, y: r.y, hp: r.hp, level: r.level, xp: r.xp,
        kills: r.kills, elapsed: r.elapsed, duration: r.duration, wave: r.wave, muted: this.muted,
        offers: [...r.offers], ranks: { ...r.ranks }, enemies: r.enemies.filter(e => e.active).length };
    };
    Object.assign(window, { orchard: { state }, openpixoState: state });
  }

  private registerInput() {
    const kb = this.input.keyboard!;
    this.keys = kb.addKeys('UP,DOWN,LEFT,RIGHT,W,A,S,D') as typeof this.keys;
    // One action per physical press, including rapid key changes within a frame.
    const press = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      this.unlockSound();
      const code = event.code;
      if (code === 'KeyM') { this.muted = !this.muted; return; }
      if (this.screen === 'upgrade') {
        if (code === 'ArrowLeft' || code === 'ArrowRight') this.selected = (this.selected + (code === 'ArrowLeft' ? 2 : 1)) % 3;
        if (code === 'Enter' || code === 'Space') this.choose(this.selected);
        if (/^(Digit|Numpad)[123]$/.test(code)) this.choose(Number(code.slice(-1)) - 1);
      } else if (this.screen === 'won' || this.screen === 'lost') {
        if (code === 'KeyR' || code === 'Enter' || code === 'Space') this.retry();
      } else if (code === 'KeyP' || code === 'Escape') this.togglePause();
      else if (this.ready && (code === 'Enter' || code === 'Space' || code.startsWith('Arrow') || /^Key[WASD]$/.test(code))) this.ready = false;
    };
    kb.on('keydown', press);
    this.input.on('pointerdown', ({ x, y }: Point) => {
      this.unlockSound();
      if (y < 62 && x >= 1080 && x < 1190) { this.muted = !this.muted; return; }
      if (y < 62 && x >= 1190) { this.togglePause(); return; }
      if (this.screen === 'upgrade') { this.choose(hoveredCard(x, y)); return; }
      if (this.screen === 'playing' || this.ready) {
        this.ready = false;
        this.dragging = true;
      } else if (x >= 444 && x <= 836 && y >= 407 && y <= 479) {
        if (this.run.paused) this.togglePause();
        else this.retry();
      }
    });
    this.input.on('pointermove', ({ x, y }: Point) => {
      const index = hoveredCard(x, y);
      if (this.screen === 'upgrade' && index >= 0) this.selected = index;
    });
    const release = () => { this.dragging = false; };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    const blur = () => {
      release();
      if (this.screen === 'playing') this.togglePause();
    };
    this.game.events.on(Phaser.Core.Events.BLUR, blur);
    this.events.once('shutdown', () => {
      this.game.events.off(Phaser.Core.Events.BLUR, blur);
      void this.audio?.close();
    });
  }

  private togglePause() {
    if (this.screen !== 'playing' && this.screen !== 'paused') return;
    this.run.paused = !this.run.paused;
    this.dragging = false;
  }

  private choose(index: number) {
    const choice = this.run.offers[index];
    if (choice && this.run.choose(choice, this.shownOffer)) {
      this.selected = 0;
      this.tone(784, 1046, 0.13);
    }
  }

  private retry() {
    this.run.restart(runSeed(location.search));
    this.dragging = false;
    this.selected = 0;
  }

  private unlockSound() {
    if (this.muted || !window.AudioContext) return;
    this.audio ??= new AudioContext();
    if (this.audio.state === 'suspended') void this.audio.resume();
  }

  private tone(start: number, end: number, duration: number) {
    const ctx = this.audio;
    if (this.muted || !ctx || ctx.state !== 'running') return;
    const oscillator = ctx.createOscillator(), gain = ctx.createGain();
    const now = ctx.currentTime;
    oscillator.frequency.setValueAtTime(start, now);
    oscillator.frequency.exponentialRampToValueAtTime(end, now + duration);
    gain.gain.setValueAtTime(.055, now);
    gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
    oscillator.connect(gain).connect(ctx.destination);
    oscillator.start(now);
    oscillator.stop(now + duration);
  }

  private effect(event: RunEvent) {
    const { x, y, kind } = event;
    if (kind === 'hurt') {
      this.tone(190, 55, .2);
      if (!this.reducedMotion) this.cameras.main.shake(90, .003);
    }
    if (kind === 'gem') this.tone(700 + this.run.xp * 10, 1200, .1);
    if (kind === 'upgrade') this.tone(520, 1040, .34);
    if (kind === 'won' || kind === 'lost') {
      this.tone(500, kind === 'won' ? 1568 : 90, .8);
      this.best = Math.max(this.run.kills, this.best);
      try { localStorage.setItem(key, String(this.best)); } catch { /* Best is kept for the session. */ }
    }
    if (kind === 'pulse') {
      const ring = this.add.circle(x, y, this.run.pulseRadius).setStrokeStyle(4, 0x6ef3d0).setScale(.1).setDepth(3);
      this.tweens.add({ targets: ring, scale: 1, alpha: 0, duration: 340, onComplete: () => ring.destroy() });
    }
    if (kind !== 'kill' || this.reducedMotion) return;
    for (let i = 0; i < 5; i++) {
      const dot = this.add.image(x, y, 'spark').setDepth(6);
      this.tweens.add({ targets: dot, x: x + Math.cos(i * 1.26) * 24, y: y + Math.sin(i * 1.26) * 24,
        alpha: 0, duration: 240, onComplete: () => dot.destroy() });
    }
  }

  update(_now: number, delta: number) {
    const r = this.run, k = this.keys;
    let dx = Number(k.RIGHT.isDown || k.D.isDown) - Number(k.LEFT.isDown || k.A.isDown);
    let dy = Number(k.DOWN.isDown || k.S.isDown) - Number(k.UP.isDown || k.W.isDown);
    const pointer = this.input.activePointer;
    if (this.dragging && pointer.isDown) {
      dx = pointer.x - r.x;
      dy = pointer.y - r.y;
      if (Math.hypot(dx, dy) < 8) dx = dy = 0;
    }
    if (this.screen === 'playing') {
      if (dx) this.hero.flipX = dx < 0;
      r.step(Math.min(.1, delta / 1000), dx, dy);
      for (const event of r.events) this.effect(event);
      if (r.phase !== 'playing') {
        this.dragging = false;
        pageOpens(this);
      }
    }
    if (!this.reducedMotion && (this.ready || this.screen === 'playing')) this.visualTime += delta / 1000;
    this.renderWorld(this.visualTime, !!(dx || dy) && this.screen === 'playing');
  }

  // A shared pool keeps a long run from allocating new sprites every frame.
  private readonly sprites: Phaser.GameObjects.Image[] = [];
  private used = 0;
  private place(name: string, x: number, y: number, scale: number, depth: number) {
    const n = this.used++;
    const image = this.sprites[n] ??= this.add.image(0, 0, name);
    if (image.texture.key !== name) image.setTexture(name);
    return image.setVisible(true).setPosition(x, y).setScale(scale).setDepth(depth).setAlpha(1);
  }

  private renderWorld(t: number, moving: boolean) {
    this.used = 0;
    const r = this.run;
    if (this.ready) {
      for (let i = 0; i < 36; i++) {
        const x = 58 + (i * 173) % 1164;
        const y = 102 + (i * 91) % 490 + 6 * Math.cos(i + t);
        if (Math.abs(x - 640) > 310 || (y > 318 && y < 452)) {
          this.place('spark', x, y, 1, 1).setAlpha(.55 + .35 * Math.sin(i * 8 + t * 2));
        }
      }
    }
    for (const g of r.gems) if (g.active) {
      this.place('gem', g.x, g.y + 2 * Math.sin(t * 4 + g.y), g.value > 1 ? 3 : 2, 1);
    }
    for (const e of r.enemies) if (e.active) {
      if (this.ready && Math.abs(e.x - 640) < 310 && (e.y < 320 || e.y > 465)) continue;
      const bob = Math.sin(t * 9 + e.x * .02);
      this.place('shadow', e.x, e.y + e.radius, e.radius / 15, 1);
      const scale = e.kind === 'beetle' ? 3 : 2;
      const foe = this.place(e.kind, e.x, e.y + bob * 2, scale, 2);
      if (e.kind === 'moth') foe.scaleY *= .96 + .25 * bob;
      if (e.flash > 0) foe.alpha = .4;
    }
    for (const s of r.sparks) if (s.active) {
      this.place('spark', s.x - s.vx * .025, s.y - s.vy * .025, 1, 3).setAlpha(.65);
      this.place('spark', s.x, s.y, 2, 3);
    }
    for (let i = this.used; i < this.sprites.length; i++) this.sprites[i].setVisible(false);

    const heroSize = this.ready ? 4 : 2;
    this.feet.setPosition(r.x, r.y + heroSize * 9).setScale(heroSize * .57);
    this.light.setPosition(r.x, r.y).setScale(heroSize + .13 * Math.sin(t * 4));
    this.hero.setPosition(r.x, r.y + 3 * Math.sin(t * (moving ? 16 : 4))).setScale(heroSize);
    this.hero.setAlpha(r.invulnerable > 0 && Math.sin(t * 35) > 0 ? .45 : 1);
    const stamp = [this.screen, this.selected, this.muted, r.hp, r.maxHp, r.level, r.xp, r.wave, r.kills, r.offerId, Math.floor(r.elapsed)].join(':');
    if (stamp !== this.lastHUD) {
      drawInterface(this.overlay.getContext(), r, this.screen, this.muted, this.selected, this.best);
      this.overlay.refresh();
      this.shownOffer = r.offerId;
      this.lastHUD = stamp;
    }
  }
}

new Phaser.Game({
  type: Phaser.CANVAS, parent: 'game', width: 1280, height: 720,
  roundPixels: true, backgroundColor: '#091324', audio: { noAudio: true },
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: Orchard,
});
