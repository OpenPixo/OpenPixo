// SPDX-License-Identifier: Apache-2.0
/** Play a cut picture in the coordinate system of the original painting. The other files each do one part of the work. */
import Phaser from 'phaser';
import { standBehind } from './behind.js';
import { Builder, type Row } from './build.js';
import { Hud } from './hud.js';
import { Light } from './light.js';
import { Motion } from './motion.js';
import { Presets } from './presets.js';
import { report } from './report.js';
import { Solids } from './solids.js';
import { Stage } from './stage.js';
import { frameOf, type Image, type Part, type Pt, type SceneData, type Solid, type SolidRule, type XY } from './types.js';

export class Picture extends Phaser.Events.EventEmitter {
  readonly scene: Phaser.Scene;
  readonly key: string;
  readonly data: SceneData;
  readonly backdrop: Image;
  readonly images = new Map<string, Image>();
  readonly solids: Solid[] = [];
  readonly unit: number;
  seconds = 0;
  paused = false;
  private readonly media = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly bobs: ((seconds: number) => void)[] = [];
  private readonly stage: Stage;
  private readonly motion: Motion;
  private readonly light: Light;
  private readonly hud: Hud;
  private readonly builder: Builder;
  private readonly presets: Presets;
  private readonly screens: { name: string; images: Map<string, Image> }[];
  private physics?: Solids; // only once a game asks for solid()
  private first = true;

  get reduced(): boolean { return this.media.matches; }

  static preload(scene: Phaser.Scene, key: string, dir: string): void {
    if (scene.cache.json.exists(key + ':scene')) return;
    const { load } = scene;
    load.image(key + ':back', dir + '/backdrop.png');
    load.atlas(key + ':parts', dir + '/atlas.png', dir + '/atlas.json');
    load.once('filecomplete-json-' + key + ':scene', () => {
      const { lights, beyond } = scene.cache.json.get(key + ':scene') as SceneData;
      if (beyond) load.image(key + ':beyond', dir + '/beyond.png');
      if (!lights?.length) return;
      load.image(key + ':light-rest', dir + '/light-rest.png');
      for (const id of new Set(lights.map(l => l.id))) load.image(key + ':light-' + id, dir + '/light-' + id + '.png');
    });
    load.json(key + ':scene', dir + '/scene.json');
  }

  constructor(scene: Phaser.Scene, key: string) {
    super();
    this.scene = scene;
    this.key = key;
    // Placements and level changes must never mutate the loader cache.
    this.data = structuredClone(scene.cache.json.get(key + ':scene') as SceneData);
    this.unit = Math.min(this.data.width, this.data.height) / 900;
    this.stage = new Stage(this);
    this.backdrop = this.stage.backdrop;
    for (const p of this.data.parts) this.images.set(p.id, this.copy(p.id, p.x + p.w / 2, p.y + p.h / 2));
    this.motion = new Motion(this);
    this.light = new Light(this, this.motion);
    this.hud = new Hud(this, this.stage, this.motion);
    this.builder = new Builder(this);
    this.presets = new Presets(this, this.hud, this.motion);
    this.resize();
    this.alive();
    this.light.painted();
    this.screens = [{ name: this.data.name ?? key, images: this.images }];
    report(scene, this.screens);
    scene.scale.on('resize', this.resize, this);
    scene.events.on('preupdate', this.begin, this);
    scene.events.on('postupdate', this.finish, this);
    scene.events.once('shutdown', () => {
      scene.scale.off('resize', this.resize, this);
      scene.events.off('preupdate', this.begin, this);
      scene.events.off('postupdate', this.finish, this);
      this.physics?.stop();
      this.removeAllListeners();
    });
  }

  part(id: string): Part {
    const p = this.data.parts.find(q => q.id === id);
    if (!p) throw new Error('Unknown picture part ' + id + '. Available: ' + [...this.images.keys()].join(', '));
    return p;
  }
  image(id: string): Image { return this.images.get(this.part(id).id)!; }
  ids(kind: string): string[] { return this.data.parts.filter(p => p.kind === kind).map(p => p.id); }
  hide(...names: string[]): this {
    for (const p of this.data.parts) if (names.includes(p.id) || names.includes(p.kind)) this.image(p.id).setVisible(false);
    return this;
  }

  /** A later moment of this screen, cut from its own picture: a result, a shop, a menu. Its parts wait hidden where they were painted. */
  moment(key: string): Record<string, Image> {
    const cut = this.scene.cache.json.get(key + ':scene') as SceneData, k = this.data.width / cut.width;
    const images = new Map(cut.parts.map(p => [p.id, this.scene.add.image((p.x + p.w / 2) * k, (p.y + p.h / 2) * k, key + ':parts', p.id)
      .setScale(k).setDepth(1300 + p.z / 100).setVisible(false)]));
    this.screens.push({ name: cut.name ?? key, images });
    return Object.fromEntries(images);
  }

  /**
   * Keep a figure behind what it stood behind in the picture, such as a counter: `behind(sprite, 'keeper')` for pictures of the
   * game's own that take the place of the painted `keeper`. Its edge is found in the backdrop, or given as `row`.
   */
  behind(target: string | Image, painted = typeof target === 'string' ? target : '', row?: number): this {
    standBehind(this, typeof target === 'string' ? this.image(target) : target, this.part(painted), row);
    return this;
  }

  /** A loose sprite for a projectile, reward, particle or menu. */
  copy(id: string, x: number, y: number): Image {
    const p = this.part(id), source = this.images.get(id);
    return this.scene.add.image(x, y, source?.texture.key ?? this.key + ':parts', source?.frame.name ?? frameOf(p)).setDepth(p.z);
  }

  /** Move a cut, or give a new instance its own name. Coordinates are top left. */
  place(source: string, x: number, y: number, id = source): this {
    const old = this.part(source), p = id === source ? old : structuredClone(old);
    const dx = x - p.x, dy = y - p.y;
    p.x = x; p.y = y;
    if (p !== old) {
      if (this.images.has(id)) throw new Error('Duplicate part ' + id);
      p.id = id;
      p.frame = frameOf(old);
      this.data.parts.push(p);
      this.images.set(id, this.copy(source, x + p.w / 2, y + p.h / 2));
      this.presets.apply(p);
    }
    for (const c of p.bits ?? []) { c.x += dx; c.y += dy; }
    const i = this.image(id);
    i.setPosition(x + p.w * i.originX, y + p.h * i.originY).setVisible(true);
    this.hud.moved(p);
    for (const child of this.data.parts.filter(q => q.with === source)) {
      const name = p === old ? child.id : id + '/' + child.id;
      this.place(child.id, child.x + dx, child.y + dy, name);
      this.part(name).with = id;
    }
    return this;
  }

  /**
   * Bottom up. A row is just a cut's name: it sits on the row below as deep and as far
   * aside as in the picture. [name, step, overlap, copy name] says it by hand.
   */
  stack(x: number, bottom: number, rows: Row[]): this { this.builder.stack(x, bottom, rows); return this; }
  /** Extend a horizontal piece before solid(). The new surface and shards span the full length. */
  repeat(id: string, width: number, middle?: Pt): this { this.builder.repeat(id, width, middle); return this; }

  /** Nine-slice a painted panel, retaining its corners and border thickness. */
  panel(id: string, x: number, y: number, w: number, h: number): Image { return this.hud.panel(id, x, y, w, h); }
  /** Anchor a label, image or menu relative to the fitted picture (0 left/top, 1 right/bottom). */
  pin<T extends XY>(item: T, ax = 0.5, ay = 0.5): T { return this.hud.pin(item, ax, ay); }
  /** Words in the size and colours of those painted here. They follow the panel they are on. */
  write(at: Pt, value: string, style: Phaser.Types.GameObjects.Text.TextStyle = {}): Phaser.GameObjects.Text {
    return this.hud.write(at, value, style);
  }
  /** Works for a named button or a separately composed menu image. */
  button(target: string | Image, press: () => void = () => {}): this { this.hud.button(target, press); return this; }

  shake(ms = 230, fraction = 0.008): void { this.stage.shake(ms, fraction); }
  shadow(id: string, width = 0.7): this { this.light.shadow(id, width); return this; }
  glow(id: string, color = 0xffb040, strength = 0.4, pivot: Pt = [0.5, 0.5]): this {
    this.light.glow(id, color, strength, pivot);
    return this;
  }
  sortByFeet(...ids: string[]): this { this.motion.sortByFeet(ids); return this; }

  /** Automatic and safe to call twice. */
  alive(): this { for (const p of this.data.parts) this.presets.apply(p); return this; }
  sway(id: string, degrees = 2, seconds = 2.6, pivot: Pt = [0.5, 1]): this { this.motion.sway(id, degrees, seconds, pivot); return this; }
  breathe(id: string, amount = 0.012, seconds = 3): this { this.motion.breathe(id, amount, seconds); return this; }
  drift(id: string, pxPerSecond = 5 * this.unit): this { this.motion.drift(id, pxPerSecond); return this; }
  /** Called every frame that is not paused, with the seconds played. */
  bob(fn: (seconds: number) => void): this { this.bobs.push(fn); return this; }

  /** Hold the painted pose until a contact breaks. All tolerances are in picture units. */
  solid(rules: Record<string, SolidRule>, groundY: number): this {
    this.physics ??= new Solids(this, this.motion);
    this.physics.add(rules, groundY);
    return this;
  }
  /** After solid(): `fall` is called when the nearest solid of this kind or name no longer carries the part. */
  ride(id: string, kind: string, fall: () => void): this { this.physics?.ride(id, kind, fall); return this; }
  hurt(solid: Solid, damage: number, x: number, y: number, push = 4): void { this.physics?.hurt(solid, damage, x, y, push); }
  blast(x: number, y: number, radius: number, damage: number, push = 14): void { this.physics?.blast(x, y, radius, damage, push); }
  settle(): void { this.physics?.settle(); }

  private resize(): void {
    this.stage.resize();
    this.hud.layout();
  }

  private begin(_now: number, dt: number): void {
    this.motion.restore();
    if (!this.first && !this.paused) this.seconds += dt / 1000;
    this.first = false;
  }

  // After the game's own update. Offsets go on last, so everything before them sees the pose the game has set.
  private finish(): void {
    this.physics?.update();
    this.hud.layout();
    if (!this.paused) for (const fn of this.bobs) fn(this.seconds);
    this.motion.attach();
    this.motion.play(id => this.physics?.falling(id) ?? false);
    this.hud.playAnswers();
    this.motion.runFollowers();
  }
}
