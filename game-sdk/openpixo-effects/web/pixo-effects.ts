/**
 * Plays effects made of timed layers: effects/<name>.json, one file for each effect. A layer throws painted pieces that
 * live, move, grow and fade by themselves, so light, debris and dust each come and go in their own time.
 *
 * With Phaser: `loadEffects(this, ['blast'])` in preload(), `const fx = phaserEffects(this)` in create(), then
 * `fx.play('blast', x, y)`. It runs with the scene. `fx.pace` slows it down with a hit-stop.
 * Any other engine gives PixoEffects a stage of its own and calls advance(seconds) every frame.
 *
 * Seconds, pixels and degrees: 0 points right, -90 up. [a, b] is anything between. [[when, value], ...] is a curve over a piece's life, 0 to 1.
 */
export type Span = number | [number, number];
export type Curve = number | [number, number][];
export type EffectPlace = 'ground' | 'among' | 'front';
export interface EffectLayer {
  name?: string;
  /** A picture of effects/art, or several that take turns. */
  art: string | string[];
  /** Under everybody, sorted among the figures by its foot, or in front of all. */
  place?: EffectPlace;
  /** Adds its light to what lies behind. */
  light?: boolean;
  at?: number; over?: number; count?: number; life?: Span;
  /** Seconds between two throws of `count` pieces, until the effect is stopped: a trail, a fire. */
  every?: number;
  /** Moves along with the effect. Without `life` it stays until the effect is stopped. */
  follows?: boolean;
  /** Width in pixels. */
  size?: Span; grow?: Curve; wide?: Curve; tall?: Curve; fade?: Curve; tint?: [number, string][];
  /** Where it begins: [x, y] beside the effect, and on a circle of this radius around that. */
  from?: [Span, Span]; ring?: Span;
  angle?: Span; speed?: Span; drag?: number; gravity?: number;
  /** Directions along the floor, squashed by `flat` of the effect. */
  floor?: boolean;
  /** Painted from straight above and laid on the floor. */
  lies?: boolean;
  /** Thrown up from the floor at this speed. Gravity brings it back, `bounce` of its speed is left. */
  up?: Span; bounce?: number;
  turn?: Span; spin?: Span;
  /** Points where it flies. */
  face?: boolean;
  /** Longer the faster it flies: 0.001 makes it twice as long at 1000 pixels a second. */
  stretch?: number;
  flip?: boolean;
  /** Turned with the direction given to play(). */
  aimed?: boolean;
  /** The point of the picture that lies on its spot, [0.5, 0.5] is the middle. */
  pivot?: [number, number];
}
/** What the game itself does at that moment. `strength` of a shake is in pixels. */
export interface EffectCue { do: string; at?: number; seconds?: number; strength?: number; [field: string]: unknown }
export interface Effect {
  /** How much the floor is squashed: 1 seen from above, 0.5 at an angle, 0.15 from the side. */
  flat?: number;
  layers: EffectLayer[]; cues?: EffectCue[];
  /** What to paint for each part. Only people and tools read it. */
  paint?: Record<string, string>;
}

/** One picture on the screen. `turn` is in radians, `tint` a colour or null. */
export interface EffectPiece {
  show(x: number, y: number, turn: number, wide: number, tall: number, alpha: number, tint: number | null, foot: number): void;
  remove(): void;
}
export interface EffectStage {
  /** The width of a picture in pixels, or 0 when there is none. */
  width(art: string): number;
  add(art: string, layer: EffectLayer, order: number): EffectPiece;
}
export interface PlayOptions { size?: number; /** Radians: where an `aimed` layer points. */ aim?: number; seed?: number }

interface Live {
  layer: EffectLayer; run: EffectRun; t: number; life: number; x: number; y: number; vx: number; vy: number; height: number; up: number;
  turn: number; spin: number; unit: number; flipped: boolean; piece: EffectPiece;
}
const RAD = Math.PI / 180;

/** One effect that was started. Only one with `every` or `follows` has to be moved and stopped. */
export class EffectRun {
  readonly effect: Effect;
  readonly size: number;
  x: number;
  y: number;
  aim: number;
  time = 0;
  stopped = false;
  dice: number;
  /** How often each layer has thrown. */
  throws: number[];
  constructor(effect: Effect, x: number, y: number, size: number, aim: number, seed: number) {
    this.effect = effect;
    this.size = size;
    this.x = x;
    this.y = y;
    this.aim = aim;
    this.dice = (Math.max(1, Math.floor(seed)) * 7919) % 2147483647 || 1;
    this.throws = effect.layers.map(() => 0);
  }
  move(x: number, y: number, aim = this.aim): void { this.x = x; this.y = y; this.aim = aim; }
  /** Throws nothing more. What flies already lives on. */
  stop(): void { this.stopped = true; }
}

export class PixoEffects {
  /** How fast effects run beside the game: 0.2 during a hit-stop. */
  pace = 1;
  private readonly live: Live[] = [];
  private runs: EffectRun[] = [];
  private cues: { cue: EffectCue; wait: number }[] = [];
  private played = 0;
  private readonly find: (name: string) => Effect;
  private readonly onCue: (cue: EffectCue) => void;
  private readonly stage: EffectStage;
  constructor(stage: EffectStage, find: (name: string) => Effect, onCue: (cue: EffectCue) => void = () => {}) { this.stage = stage; this.find = find; this.onCue = onCue; }

  play(effect: string | Effect, x: number, y: number, { size = 1, aim = 0, seed = ++this.played }: PlayOptions = {}): EffectRun {
    const run = new EffectRun(typeof effect === 'string' ? this.find(effect) : effect, x, y, size, aim, seed);
    this.runs.push(run);
    for (const cue of run.effect.cues ?? []) this.cues.push({ cue, wait: cue.at ?? 0 });
    this.throw(run);
    this.tellCues(0);
    return run;
  }

  /** Pieces on the screen or still to come, and effects that go on until they are stopped. */
  get busy(): boolean { return this.live.length > 0 || this.runs.length > 0 || this.cues.length > 0; }

  advance(seconds: number): void {
    const dt = seconds * this.pace;
    this.tellCues(dt);
    for (let i = this.live.length - 1; i >= 0; i--) if (!this.step(this.live[i]!, dt)) this.live.splice(i, 1)[0]!.piece.remove();
    for (const run of this.runs) { run.time += dt; this.throw(run); }
    this.runs = this.runs.filter(run => !run.stopped && run.effect.layers.some((layer, i) => isEndless(layer) || !run.throws[i]));
  }

  /** Takes every effect off the screen at once. */
  clear(): void {
    for (const one of this.live.splice(0)) one.piece.remove();
    this.runs = [];
    this.cues = [];
  }

  private tellCues(dt: number): void {
    const due: EffectCue[] = [];
    this.cues = this.cues.filter(one => { one.wait -= dt; if (one.wait > 0) return true; due.push(one.cue); return false; });
    for (const cue of due) this.onCue(cue);
  }

  /** Starts every layer whose time has come. */
  private throw(run: EffectRun): void {
    if (run.stopped) return;
    run.effect.layers.forEach((layer, order) => {
      for (;;) {
        const thrown = run.throws[order]!, late = run.time - (layer.at ?? 0) - thrown * (layer.every ?? 0);
        if (late < 0 || (thrown > 0 && !layer.every)) return;
        run.throws[order] = thrown + 1;
        this.spawn(run, layer, order, late);
      }
    });
  }

  private spawn(run: EffectRun, layer: EffectLayer, order: number, late: number): void {
    const { size } = run, count = layer.count ?? 1, arts = Array.isArray(layer.art) ? layer.art : [layer.art], flat = run.effect.flat ?? 0.5;
    for (let i = 0; i < count; i++) {
      const wait = (layer.over ?? 0) * (i + roll(run) * 0.6) / count, life = layer.life === undefined ? (layer.follows ? Infinity : 0.3) : pick(run, layer.life);
      const { angle } = layer;
      // Spread evenly round the range with some play, so that no piece hides another and none looks ruled.
      const way = (Array.isArray(angle) ? angle[0] + (angle[1] - angle[0]) * (i + 0.5 + (roll(run) - 0.5) * 0.9) / count : angle ?? 0) * RAD + (layer.aimed ? run.aim : 0);
      const dx = Math.cos(way), dy = Math.sin(way) * (layer.floor ? flat : 1);
      const fx = pick(run, layer.from?.[0]), fy = pick(run, layer.from?.[1]), ring = pick(run, layer.ring), speed = pick(run, layer.speed) * size, up = pick(run, layer.up) * size;
      const turn = pick(run, layer.turn) * RAD + (layer.aimed && !layer.face ? run.aim : 0), spin = pick(run, layer.spin) * RAD, wide = pick(run, layer.size, 100), flipped = layer.flip === true && roll(run) < 0.5;
      const art = arts[(run.throws[order]! - 1 + i) % arts.length]!, width = this.stage.width(art);
      if (!width) continue;
      const left = layer.follows ? 0 : run.x, top = layer.follows ? 0 : run.y;
      const one: Live = { layer, run, t: -wait, life, x: left + (fx + dx * ring) * size, y: top + (fy + dy * ring) * size, vx: dx * speed, vy: dy * speed, height: 0, up, turn, spin, unit: wide * size / width, flipped, piece: this.stage.add(art, layer, order) };
      if (this.step(one, late)) this.live.push(one); else one.piece.remove();
    }
  }

  /** Moves one piece on. False when its life is over. */
  private step(one: Live, seconds: number): boolean {
    const { layer, run } = one;
    one.t += seconds;
    if (one.t < 0) return true;
    // One that begins in the middle of a frame has moved only since then.
    const dt = Math.min(seconds, one.t);
    if (one.t >= one.life || (run.stopped && layer.follows && one.life === Infinity)) return false;
    const slow = Math.exp(-(layer.drag ?? 0) * dt), gravity = (layer.gravity ?? 0) * run.size;
    one.vx *= slow;
    one.vy *= slow;
    if (layer.up !== undefined) {
      one.up -= gravity * dt;
      one.height += one.up * dt;
      if (one.height < 0) {
        const back = -one.up * (layer.bounce ?? 0);
        one.height = 0;
        one.up = back > 30 * run.size ? back : 0;
        one.vx *= 0.55;
        one.vy *= 0.55;
        one.spin *= 0.4;
      }
    } else one.vy += gravity * dt;
    one.x += one.vx * dt;
    one.y += one.vy * dt;
    one.turn += one.spin * dt;
    // One that stays until it is stopped goes through its curves once a second.
    const t = one.life === Infinity ? one.t % 1 : one.t / one.life, my = one.vy - one.up, speed = Math.hypot(one.vx, my);
    const grow = one.unit * curve(layer.grow, t), x = one.x + (layer.follows ? run.x : 0), y = one.y + (layer.follows ? run.y : 0);
    one.piece.show(x, y - one.height, (layer.face && speed > 1 ? Math.atan2(my, one.vx) : 0) + one.turn,
      grow * curve(layer.wide, t) * (1 + speed / run.size * (layer.stretch ?? 0)) * (one.flipped ? -1 : 1),
      grow * curve(layer.tall, t) * (layer.lies ? run.effect.flat ?? 0.5 : 1), curve(layer.fade, t), layer.tint ? colour(layer.tint, t) : null, y);
    return true;
  }
}

const isEndless = (layer: EffectLayer) => Boolean(layer.every) || (layer.follows === true && layer.life === undefined);
function roll(run: EffectRun): number { run.dice = (run.dice * 48271) % 2147483647; return run.dice / 2147483647; }
const pick = (run: EffectRun, span: Span | undefined, none = 0): number => span === undefined ? none : typeof span === 'number' ? span : span[0] + (span[1] - span[0]) * roll(run);
function curve(keys: Curve | undefined, t: number): number {
  if (keys === undefined) return 1;
  if (typeof keys === 'number') return keys;
  const i = keys.findIndex(key => t <= key[0]);
  if (i <= 0) return keys[i < 0 ? keys.length - 1 : 0]![1];
  const [a, from] = keys[i - 1]!, [b, to] = keys[i]!;
  return from + (to - from) * (t - a) / (b - a);
}
function colour(keys: [number, string][], t: number): number {
  const at = (i: number) => parseInt(keys[i]![1].replace('#', ''), 16), i = keys.findIndex(key => t <= key[0]);
  if (i <= 0) return at(i < 0 ? keys.length - 1 : 0);
  const from = at(i - 1), to = at(i), part = (t - keys[i - 1]![0]) / (keys[i]![0] - keys[i - 1]![0]);
  const mix = (shift: number) => Math.round((from >> shift & 255) + ((to >> shift & 255) - (from >> shift & 255)) * part) << shift;
  return mix(16) | mix(8) | mix(0);
}

/** Every picture an effect needs. */
export const effectArt = (effect: Effect): string[] => [...new Set(effect.layers.flatMap(layer => layer.art))];

interface Ink { drawImage(picture: any, x: number, y: number): void; fillRect(x: number, y: number, width: number, height: number): void; globalCompositeOperation: string; fillStyle: unknown }
/** The parts of a Phaser scene that are used here, so that this file needs no import. */
interface Scene {
  add: { image(x: number, y: number, key: string): PhaserImage };
  textures: { exists(key: string): boolean; get(key: string): { getSourceImage(): unknown }; createCanvas(key: string, width: number, height: number): { context: Ink; refresh(): unknown } | null };
  game: { renderer: { type: number } };
  cache: { json: { get(key: string): unknown } };
  load: { json(key: string, url: string): unknown; image(key: string, url: string): unknown; once(event: string, then: (...given: any[]) => void): unknown };
  events: { on(event: string, then: (...given: any[]) => void): unknown; once(event: string, then: (...given: any[]) => void): unknown; off(event: string, then: (...given: any[]) => void): unknown };
}
interface PhaserImage {
  setVisible(on: boolean): unknown; setBlendMode(mode: number): unknown; setOrigin(x: number, y: number): unknown; setDepth(depth: number): unknown; setPosition(x: number, y: number): unknown;
  setRotation(turn: number): unknown; setScale(x: number, y: number): unknown; setAlpha(alpha: number): unknown; setTint(colour: number): unknown; setTexture(key: string): unknown; destroy(): void;
}
const KEY = 'effect:', PART = 'effect-art:';

/** In preload(): the effects and all of their pictures. */
export function loadEffects(scene: Scene, names: readonly string[], folder = 'effects'): void {
  for (const name of names) {
    // The pictures are known once the file is there. The loader takes them while it still runs.
    scene.load.once(`filecomplete-json-${KEY}${name}`, () => {
      for (const art of effectArt(scene.cache.json.get(KEY + name) as Effect)) if (!scene.textures.exists(PART + art)) scene.load.image(PART + art, `${folder}/art/${art}.png`);
    });
    scene.load.json(KEY + name, `${folder}/${name}.json`);
  }
}

export interface PhaserEffectOptions {
  /** Depths of the three places. `among` may be worked out from the height of the foot, as the game sorts its figures. */
  depth?: { ground?: number; among?: number | ((foot: number) => number); front?: number };
  onCue?: (cue: EffectCue) => void;
}
/** Phaser.CANVAS shows no tint, so there a picture is coloured once for each of a few steps along the way. */
function coloured(scene: Scene, art: string, tint: number): string {
  const key = `${PART}${art}#${tint.toString(16)}`;
  if (scene.textures.exists(key)) return key;
  const source = scene.textures.get(PART + art).getSourceImage() as { width: number; height: number }, canvas = scene.textures.createCanvas(key, source.width, source.height);
  if (!canvas) return PART + art;
  const { context } = canvas;
  context.drawImage(source, 0, 0);
  context.globalCompositeOperation = 'multiply';
  context.fillStyle = `#${tint.toString(16).padStart(6, '0')}`;
  context.fillRect(0, 0, source.width, source.height);
  context.globalCompositeOperation = 'destination-in';
  context.drawImage(source, 0, 0);
  canvas.refresh();
  return key;
}
/** Six steps of each colour are more than one sees in a quarter of a second. */
const rough = (tint: number) => (Math.round((tint >> 16 & 255) / 51) * 51 << 16) | (Math.round((tint >> 8 & 255) / 51) * 51 << 8) | Math.round((tint & 255) / 51) * 51;

/** In create(). It runs and pauses with the scene. */
export function phaserEffects(scene: Scene, { depth = {}, onCue }: PhaserEffectOptions = {}): PixoEffects {
  const { ground = 5, among = 10, front = 100 } = depth, plain = scene.game.renderer.type === 1;
  const effects = new PixoEffects({
    width: art => scene.textures.exists(PART + art) ? (scene.textures.get(PART + art).getSourceImage() as { width: number }).width : 0,
    add(art, layer, order) {
      const image = scene.add.image(0, 0, PART + art), above = order * 0.001, sorted = layer.place === 'among' && typeof among === 'function' ? among : null;
      image.setVisible(false);
      if (layer.light) image.setBlendMode(1);
      if (layer.pivot) image.setOrigin(layer.pivot[0], layer.pivot[1]);
      if (!sorted) image.setDepth((layer.place === 'ground' ? ground : layer.place === 'among' ? among as number : front) + above);
      return {
        show(x, y, turn, wide, tall, alpha, tint, foot) {
          image.setVisible(true);
          image.setPosition(x, y);
          image.setRotation(turn);
          image.setScale(wide, tall);
          image.setAlpha(alpha);
          if (tint !== null) { if (plain) image.setTexture(coloured(scene, art, rough(tint))); else image.setTint(tint); }
          if (sorted) image.setDepth(sorted(foot) + above);
        },
        remove() { image.destroy(); },
      };
    },
  }, name => {
    const effect = scene.cache.json.get(KEY + name) as Effect | undefined;
    if (!effect) throw new Error(`The effect "${name}" is not loaded. Name it in loadEffects() in preload()`);
    return effect;
  }, onCue);
  const update = (_time: number, delta: number) => effects.advance(delta / 1000);
  scene.events.on('update', update);
  scene.events.once('shutdown', () => { scene.events.off('update', update); effects.clear(); });
  return effects;
}
