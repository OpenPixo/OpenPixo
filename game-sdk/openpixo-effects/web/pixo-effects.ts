/**
 * Plays effects made of layers in 3D space: effects/<name>.json, one file for each effect. A layer throws pieces that fly,
 * turn and fall in depth. What they look like is worked out by one shader: a shape, noise that slides over it, colours from
 * dark to bright, and an edge that eats them away. Nothing has to be painted, but a painted picture can be a layer too.
 *
 * Phaser 3: `loadEffects(this, ['blast'])` in preload(), `const fx = phaserEffects(this)` in create(), `fx.play('blast', x, y)`.
 * three.js: `const fx = threeEffects(THREE, scene, await readEffects(['blast']))`, `fx.play('blast', { x, y, z })`, `fx.update(seconds, camera)` every frame.
 * A 2D canvas: `const fx = canvasEffects(await readEffects(['blast']))`, `fx.play('blast', { x, y })`, `fx.advance(seconds)`, `fx.draw(context, 'ground')` where it belongs.
 *
 * In an effect x points right (forward, with `aimed`), y up and z to the viewer. Sizes are for a figure 100 tall. Seconds and degrees.
 * [a, b] is anything between. [[when, value], ...] is a curve over a piece's life, 0 to 1.
 */
export type Span = number | [number, number];
export type Curve = number | [number, number][];
export type EffectPlace = 'ground' | 'among' | 'front';
export type EffectMesh = 'card' | 'floor' | 'wall' | 'dome' | 'arc' | 'beam' | 'trail' | 'chunk';
export interface EffectLayer {
  name?: string;
  /** What it looks like, a name of LOOKS. */
  look: string;
  /** The body it lies on. `card` always faces the viewer. */
  mesh?: EffectMesh;
  /** Colours from dark to bright: a name of `colours` of the effect or of COLOURS, or two to six colours. */
  colour?: string | string[];
  /** For the look `art`: a picture of effects/art, or several that take turns. */
  art?: string | string[];
  /** Under everybody, sorted among the figures (its back half behind one that stands there), or in front of all. */
  place?: EffectPlace;
  /** 1 adds its light, 0 covers what is behind. */
  light?: number; bright?: number;
  at?: number; over?: number; count?: number; life?: Span; every?: number;
  /** Moves along with the effect. Without `life` it stays until the effect is stopped. */
  follows?: boolean;
  /** Width, or the diameter of floor, wall, dome and arc. `high`: height of a wall or dome, length of a beam (it points where `angle` and `rise` say) or of a trail. */
  size?: Span; high?: Span; grow?: Curve; wide?: Curve; tall?: Curve;
  /** Where it begins: [x, y, z] beside the effect, and this far out in the direction it takes. */
  from?: [Span, Span, Span]; ring?: Span;
  /** Its direction: `angle` around, 0 to the right and 90 to the viewer, and `rise`, 0 along the floor and 90 straight up. */
  angle?: Span; rise?: Span; speed?: Span; drag?: number; gravity?: number; bounce?: number;
  /** Degrees a second around the middle, speed towards it, and how much the air stirs it. */
  swirl?: number; pull?: number; stir?: number;
  turn?: Span; spin?: Span; tilt?: Span; lean?: Span;
  /** Points where it flies, and is longer the faster it flies. */
  face?: boolean; stretch?: number;
  /** Turned with the direction given to play(). */
  aimed?: boolean; flip?: boolean;
  /** Wall: width at the top beside that at the foot. Arc: how many degrees, how much of the radius, and how much of it is drawn by now. */
  flare?: number; sweep?: number; band?: number; open?: Curve;
  /** Numbers of the look: `points` of a star or seal, `thin` lines or edges. */
  points?: number; thin?: number;
  /** How far its colours part, as in a lens that gets too much light: 0.05. It is drawn three times, so only for short flashes. */
  split?: number;
  /** Noise over the shape: which, how often it repeats, where it slides each second, how much of it shows. */
  noise?: { kind?: 'cloud' | 'streak' | 'cell'; scale?: [number, number]; pan?: [number, number]; mix?: number; polar?: boolean };
  /** How far the noise bends the shape. */
  warp?: number;
  fade?: Curve;
  /** How much of it is eaten away, how soft that edge is, and how it glows. */
  erode?: Curve; edge?: number; rim?: number;
  /** Moves all of it along its colours: 1.4 is white-hot, 0.3 is nearly out. */
  heat?: Curve;
}
/** What the game itself does at that moment. `strength` of a shake is in pixels. */
export interface EffectCue { do: string; at?: number; seconds?: number; strength?: number; [field: string]: unknown }
export interface Effect {
  /** In a 2D game, how much the floor is squashed: 1 seen from above, 0.5 at an angle, 0.15 from the side. */
  flat?: number;
  /** Colours that layers name, each from dark to bright. */
  colours?: Record<string, string[]>;
  /** The game's own way of drawing: flat steps of colour, and pixels this large. */
  style?: { steps?: number; pixel?: number };
  layers: EffectLayer[]; cues?: EffectCue[];
}
export interface Spot { x: number; y: number; z?: number }
export interface PlayOptions {
  size?: number;
  /** In a 2D game radians on the screen. In a 3D game a direction in the world. */
  aim?: number | [number, number, number];
  seed?: number;
  /** Other colours than the effect's own, by the same names. */
  colours?: Record<string, string[]>;
}

interface Look { id: number; form: [number, number]; mix: number; scale: [number, number]; pan: [number, number]; kind: 'cloud' | 'streak' | 'cell'; polar?: boolean; warp: number; edge: number; light: number; mesh?: EffectMesh }
const look = (id: number, form: [number, number], light: number, edge: number, mix = 0, more: Partial<Look> = {}): Look => ({ id, form, light, edge, mix, scale: [1, 1], pan: [0, 0], kind: 'cloud', warp: 0, ...more });
/** `form` holds `points` and `thin`. */
export const LOOKS: Record<string, Look> = {
  soft: look(0, [2, 0], 1, 1),
  ring: look(1, [0, 0.026], 0.4, 0.5, 0.8, { mesh: 'floor', polar: true, scale: [2, 1], pan: [0, -0.3], kind: 'streak', warp: 0.05 }),
  star: look(2, [4, 0.05], 1, 0.5),
  rays: look(3, [9, 0.5], 0.8, 0.4),
  streak: look(4, [0, 0], 0.6, 0.5),
  puff: look(5, [0, 0], 0, 0.75, 1, { scale: [0.55, 0.55], pan: [0, -0.05], warp: 0.1 }),
  flame: look(6, [0, 0], 0.45, 0.3, 1, { scale: [1.35, 0.7], pan: [0, -0.8], warp: 0.16 }),
  cracks: look(7, [0, 0.16], 0.75, 0.3, 1, { mesh: 'floor', scale: [1, 1], kind: 'cell', warp: 0.1 }),
  slash: look(8, [0, 0], 0.35, 0.3, 1, { mesh: 'arc', scale: [1, 0.35], pan: [0, -0.5], kind: 'streak', warp: 0.05 }),
  bolt: look(9, [0, 0.03], 1, 0.4, 0, { mesh: 'beam' }),
  seal: look(10, [6, 0.012], 1, 0.6, 0.25, { mesh: 'floor' }),
  curtain: look(11, [0, 0], 1, 0.8, 0.9, { mesh: 'wall', scale: [2, 0.25], pan: [0.06, -0.12], kind: 'streak', warp: 0.05 }),
  solid: look(12, [0, 0], 0, 0.02, 0, { mesh: 'chunk' }),
  mote: look(13, [0, 0], 1, 0.7),
  plus: look(14, [0, 0], 1, 0.2),
  petal: look(15, [0, 0.5], 0, 0.1),
  art: look(16, [0, 0], 0, 0.15),
  wake: look(18, [0, 0], 0.45, 0.35, 1, { mesh: 'trail', scale: [1, 0.35], pan: [0, -1.1], kind: 'streak', warp: 0.06 }),
  shell: look(17, [0, 2], 1, 0.7, 0.5, { mesh: 'dome', scale: [2, 1], pan: [0.05, -0.2], warp: 0.06 }),
};
/** Colours from dark to bright that every effect can name. */
export const COLOURS: Record<string, string[]> = {
  fire: ['1c0502', '8f1c06', 'f2600c', 'ffbe45', 'fff3cf'], ember: ['2a0702', '7d1404', 'd4400a', 'ff8a24', 'ffd98a'], blaze: ['17110f', '3a201c', 'c23c0c', 'ff9c2c', 'fff0c0'],
  gold: ['2b1402', '8a4a08', 'e09a1c', 'ffd766', 'fffbe2'], holy: ['2a1c06', 'a0701c', 'f2c654', 'fff0b0', 'ffffff'], ice: ['04142c', '0f4f8c', '3aa6e8', 'a4e8ff', 'f4feff'],
  water: ['03192e', '0b4a78', '2090c4', '86dcee', 'f0ffff'], arcane: ['12052e', '4a169a', '9a45f0', 'd9a0ff', 'fbf0ff'], poison: ['07180a', '1c5a18', '58b424', 'b8ee4a', 'f6ffd0'],
  heal: ['04200f', '0f6a3a', '34c46a', 'a4f5a0', 'f8ffe6'], blood: ['14020a', '4a0614', '9c1020', 'd83a34', 'ff9a80'], shadow: ['050309', '140a22', '32194e', '6a3a92', 'b88ae0'],
  smoke: ['17141a', '2e2930', '544c54', '857a7e', 'bdb2b0'], dust: ['3a2c20', '6a523a', '9c8058', 'c8ae82', 'eadbb8'], stone: ['1c1c26', '3c3c4a', '666676', '9898a6', 'cdcdd4'], dark: ['000000', '000000', '000000', '000000', '000000'], white: ['101216', '5a6068', 'b4bcc4', 'eef2f6', 'ffffff'],
};

const RAD = Math.PI / 180, TAU = Math.PI * 2;
type V3 = [number, number, number];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** How the game looks at the effect. `right` and `up` lie in the picture, `back` points to the viewer. */
export interface View { right: V3; up: V3; back: V3; /** A picture without depth. */ flat: boolean; place(from: Middle, at: V3): V3 }
export interface Middle { x: number; y: number; z: number; size: number }
const NOWHERE: Middle = { x: 0, y: 0, z: 0, size: 1 };
/** A 2D game: the floor squashed to `flat`, what stands on it nearly at full height. */
export function flatView(flat: number): View {
  const rise = Math.sqrt(1 - flat * flat * 0.8), k = rise * rise + flat * flat;
  return { right: [1, 0, 0], up: [0, rise / k, -flat / k], back: unit([0, flat, rise]), flat: true, place: (from, [x, y, z]) => [from.x + x * from.size, from.y + (z * flat - y * rise) * from.size, 0] };
}

interface Live {
  layer: EffectLayer; look: Look; run: EffectRun; order: number; t: number; life: number; at: V3; go: V3; turn: number; spin: number; tilt: number; lean: number; size: number; high: number; seed: number; flip: number; art: string; axis: V3; home: Middle; way: V3;
}
/** One effect that was started. Only one with `every` or `follows` has to be moved and stopped. */
export class EffectRun {
  readonly effect: Effect;
  readonly size: number;
  readonly colours: Record<string, string[]>;
  readonly path: { t: number; at: V3 }[] = [];
  x: number; y: number; z: number;
  /** Forward and sideways for what is `aimed`. */
  ahead: V3 = [1, 0, 0];
  side: V3 = [0, 0, 1];
  time = 0;
  stopped = false;
  dice: number;
  /** How often each layer has thrown. */
  throws: number[];
  constructor(effect: Effect, spot: Spot, size: number, colours: Record<string, string[]>, seed: number) {
    this.effect = effect;
    this.size = size;
    this.colours = colours;
    this.x = spot.x; this.y = spot.y; this.z = spot.z ?? 0;
    this.dice = (Math.max(1, Math.floor(seed)) * 7919) % 2147483647 || 1;
    this.throws = effect.layers.map(() => 0);
  }
  /** Radians on the screen in a 2D game, a direction in a 3D game. */
  aim(aim: number | [number, number, number]): void {
    const flat = this.effect.flat ?? 0.5;
    // Seen from the side it points up and down in the picture. Otherwise it points along the floor.
    this.ahead = typeof aim !== 'number' ? unit(aim) : flat < 0.3 ? [Math.cos(aim), -Math.sin(aim), 0] : unit([Math.cos(aim), 0, Math.sin(aim) / flat]);
    this.side = Math.abs(this.ahead[1]) > 0.95 ? [0, 0, 1] : unit(cross(this.ahead, [0, 1, 0]));
  }
  move(x: number, y: number, z = 0): void { this.x = x; this.y = y; this.z = z; }
  /** Throws nothing more. What flies already lives on. */
  stop(): void { this.stopped = true; }
}

/** Everything one layer of one effect shows now, as triangles. */
export interface Batch { layer: EffectLayer; look: Look; run: EffectRun; order: number; art: string; place: EffectPlace; /** Behind the spot of the effect, or in front of it. */ behind: boolean; data: number[] }
/** Numbers of one corner: where and how clear of the floor, where on the shape, (life, seed, strength, eaten), (heat, light on it, width beside height, age). */
export const CORNER = 14;

export class PixoEffects {
  /** How fast effects run beside the game: 0.2 during a hit-stop. */
  pace = 1;
  readonly runs: EffectRun[] = [];
  private readonly live: Live[] = [];
  private cues: { cue: EffectCue; wait: number }[] = [];
  private played = 0;
  private readonly find: (name: string) => Effect;
  private readonly onCue: (cue: EffectCue) => void;
  constructor(find: (name: string) => Effect, onCue: (cue: EffectCue) => void = () => {}) { this.find = find; this.onCue = onCue; }

  play(effect: string | Effect, spot: Spot, { size = 1, aim, seed = ++this.played, colours = {} }: PlayOptions = {}): EffectRun {
    const made = typeof effect === 'string' ? this.find(effect) : effect, run = new EffectRun(made, spot, size, { ...COLOURS, ...made.colours, ...colours }, seed);
    if (aim !== undefined) run.aim(aim);
    this.runs.push(run);
    for (const cue of made.cues ?? []) this.cues.push({ cue, wait: cue.at ?? 0 });
    this.throw(run);
    this.tell(0);
    return run;
  }
  /** Pieces on the screen or still to come, and effects that go on until they are stopped. */
  get busy(): boolean { return this.live.length > 0 || this.runs.length > 0 || this.cues.length > 0; }
  get pieces(): number { return this.live.length; }

  advance(seconds: number): void {
    const dt = seconds * this.pace;
    this.tell(dt);
    for (let i = this.live.length - 1; i >= 0; i--) if (!step(this.live[i]!, dt)) this.live.splice(i, 1);
    for (const run of this.runs) {
      run.time += dt;
      if (dt > 0 && !run.stopped) run.path.push({ t: run.time, at: [run.x, run.y, run.z] });
      if (run.path.length > 90) run.path.shift();
      this.throw(run);
    }
    for (let i = this.runs.length - 1; i >= 0; i--) {
      const run = this.runs[i]!;
      if (run.stopped ? !this.live.some(one => one.run === run) : !run.effect.layers.some((layer, k) => isEndless(layer) || !run.throws[k]) && !this.live.some(one => one.run === run)) this.runs.splice(i, 1);
    }
  }
  /** Takes every effect off the screen at once. */
  clear(): void { this.live.length = 0; this.runs.length = 0; this.cues = []; }

  private tell(dt: number): void {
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
    const count = layer.count ?? 1, made = LOOKS[layer.look] ?? LOOKS.soft!, arts = layer.art === undefined ? [''] : Array.isArray(layer.art) ? layer.art : [layer.art];
    // What stays behind is left where the effect is now.
    const home: Middle = layer.follows ? run : { x: run.x, y: run.y, z: run.z, size: run.size };
    for (let i = 0; i < count; i++) {
      const wait = (layer.over ?? 0) * (i + roll(run) * 0.6) / count, life = layer.life === undefined ? (layer.follows ? Infinity : 0.4) : pick(run, layer.life);
      // Spread evenly round the range with some play, so that no piece hides another and none looks ruled.
      const { angle } = layer, yaw = (Array.isArray(angle) ? angle[0] + (angle[1] - angle[0]) * (i + 0.5 + (roll(run) - 0.5) * 0.9) / count : angle ?? 0) * RAD, rise = pick(run, layer.rise) * RAD;
      const way: V3 = [Math.cos(yaw) * Math.cos(rise), Math.sin(rise), Math.sin(yaw) * Math.cos(rise)], from: V3 = [pick(run, layer.from?.[0]), pick(run, layer.from?.[1]), pick(run, layer.from?.[2])];
      const ring = pick(run, layer.ring), speed = pick(run, layer.speed), turned = (v: V3): V3 => layer.aimed ? add(add([0, v[1], 0], run.ahead, v[0]), run.side, v[2]) : v;
      const one: Live = { layer, look: made, run, order, t: -wait, life, at: turned(add(from, way, ring)), go: turned([way[0] * speed, way[1] * speed, way[2] * speed]), turn: pick(run, layer.turn) * RAD, spin: pick(run, layer.spin) * RAD, tilt: pick(run, layer.tilt) * RAD, lean: pick(run, layer.lean) * RAD,
        size: pick(run, layer.size, 100), high: pick(run, layer.high, 100), seed: roll(run), flip: layer.flip && roll(run) < 0.5 ? -1 : 1, art: arts[(run.throws[order]! - 1 + i) % arts.length]!, axis: unit([roll(run) - 0.5, roll(run) - 0.5, roll(run) - 0.5]), home, way: turned(way) };
      if (step(one, late)) this.live.push(one);
    }
  }

  /** The triangles of everything on the screen, in the order of its layers. */
  build(view: (run: EffectRun) => View): Batch[] {
    const batches = new Map<string, Batch>(), ids = new Map(this.runs.map((run, i) => [run, i]));
    for (const one of this.live) {
      if (one.t < 0) continue;
      const { layer, run, look: made } = one, seen = view(run), place = layer.place ?? (layer.mesh === 'floor' || (!layer.mesh && made.mesh === 'floor') ? 'ground' : 'among');
      const out = (behind: boolean) => {
        const key = `${ids.get(run) ?? -1}/${one.order}/${behind}/${one.art}`, batch = batches.get(key) ?? { layer, look: made, run, order: one.order, art: one.art, place, behind, data: [] };
        batches.set(key, batch);
        return batch.data;
      };
      draw(one, seen, place === 'among' ? out : () => out(false));
    }
    return [...batches.values()].sort((a, b) => a.order - b.order);
  }
}

const isEndless = (layer: EffectLayer) => Boolean(layer.every) || (layer.follows === true && layer.life === undefined);
function roll(run: EffectRun): number { run.dice = (run.dice * 48271) % 2147483647; return run.dice / 2147483647; }
const pick = (run: EffectRun, span: Span | undefined, none = 0): number => span === undefined ? none : typeof span === 'number' ? span : span[0] + (span[1] - span[0]) * roll(run);
export function curve(keys: Curve | undefined, t: number, none = 1): number {
  if (keys === undefined) return none;
  if (typeof keys === 'number') return keys;
  const i = keys.findIndex(key => t <= key[0]);
  if (i <= 0) return keys[i < 0 ? keys.length - 1 : 0]![1];
  const [a, from] = keys[i - 1]!, [b, to] = keys[i]!;
  return from + (to - from) * (t - a) / (b - a);
}

/** Moves one piece on. False when its life is over. */
function step(one: Live, seconds: number): boolean {
  const { layer, run, at, go } = one;
  one.t += seconds;
  if (one.t < 0) return true;
  // One that begins in the middle of a frame has moved only since then.
  const dt = Math.min(seconds, one.t);
  if (one.t >= one.life || (run.stopped && layer.follows && one.life === Infinity)) return false;
  const slow = Math.exp(-(layer.drag ?? 0) * dt), stir = layer.stir ?? 0, swirl = (layer.swirl ?? 0) * RAD * dt;
  for (let i = 0; i < 3; i++) go[i] = go[i]! * slow;
  go[1] -= (layer.gravity ?? 0) * dt;
  if (stir) {
    const s = one.seed * 50;
    go[0] += Math.sin(at[1] * 0.045 + one.t * 5 + s) * stir * dt;
    go[1] += Math.sin(at[2] * 0.05 + one.t * 4 + s * 1.7) * stir * 0.6 * dt;
    go[2] += Math.sin(at[0] * 0.045 + one.t * 6 + s * 2.3) * stir * dt;
  }
  if (layer.pull) { const l = Math.hypot(at[0], at[1], at[2]) || 1, most = Math.min(layer.pull * dt, l); for (let i = 0; i < 3; i++) at[i] = at[i]! * (1 - most / l); }
  for (let i = 0; i < 3; i++) at[i] = at[i]! + go[i]! * dt;
  if (swirl) { const c = Math.cos(swirl), s = Math.sin(swirl); [at[0], at[2]] = [at[0] * c - at[2] * s, at[0] * s + at[2] * c]; [go[0], go[2]] = [go[0] * c - go[2] * s, go[0] * s + go[2] * c]; }
  if (layer.bounce !== undefined && at[1] < 0) {
    const back = -go[1] * layer.bounce;
    at[1] = 0;
    go[1] = back > 25 ? back : 0;
    go[0] *= 0.6; go[2] *= 0.6; one.spin *= 0.5;
  }
  one.turn += one.spin * dt;
  return true;
}

const HEAP: V3[] = [[1, 0.1, 0], [-1, -0.1, 0.1], [0.1, 0, 1], [0, 0.1, -1], [0.1, 1, 0], [0, -1, 0.1]], SIDES = [[0, 4, 2], [2, 4, 1], [1, 4, 3], [3, 4, 0], [2, 5, 0], [1, 5, 2], [3, 5, 1], [0, 5, 3]] as const, SUN: V3 = unit([-0.45, 0.8, 0.5]);
/** Puts the triangles of one piece where they are seen. */
function draw(one: Live, view: View, out: (behind: boolean) => number[]): void {
  const { layer, run, look: made } = one, mesh = layer.mesh ?? made.mesh ?? 'card';
  // One that stays until it is stopped goes through its curves once a second.
  const t = one.life === Infinity ? one.t % 1 : one.t / one.life, grow = curve(layer.grow, t), base = one.size * grow, w = base * curve(layer.wide, t), k = curve(layer.tall, t);
  const a = [t, one.seed, curve(layer.fade, t), curve(layer.erode, t, 0)] as const, heat = curve(layer.heat, t), { home } = one;
  // In a 3D game what is in front comes half a figure nearer, out of the one that was hit. A wall still hides it.
  const at = layer.place === 'front' && !view.flat ? add(one.at, view.back, 55) : one.at;
  const corner = (to: number[], p: V3, u: number, v: number, lit: number, shape: number) => { const q = view.place(home, p); to.push(q[0], q[1], q[2], clear(p), u, v, a[0], a[1], a[2], a[3], heat, lit, shape, one.t); };
  // In a 3D game a card, or an arc that leans, would cut a hard line into the floor. It fades out above it instead, large ones over more height.
  const soft = view.flat ? 0 : mesh === 'card' ? Math.min(one.size * 0.25, Math.max(14, one.size * 0.06)) : mesh === 'arc' && at[1] > 1 ? Math.min(20, at[1]) : 0;
  const clear = (p: V3) => soft ? p[1] / soft : 1;
  /** Four corners as two triangles: position, u, v and light of each. */
  const quad = (c: readonly (readonly [V3, number, number, number])[], shape: number, behind: boolean) => { const to = out(behind); for (const i of [0, 1, 2, 0, 2, 3]) corner(to, c[i]![0], c[i]![1], c[i]![2], c[i]![3], shape); };
  if (mesh === 'card') {
    /** Where a direction points in the picture. */
    const seen = (v: V3): [number, number] => view.flat ? [v[0], -view.place(NOWHERE, v)[1]] : [dot(v, view.right), dot(v, view.up)], [vx, vy] = seen(one.go), speed = Math.hypot(vx, vy), [hx, hy] = speed > 1 ? [vx, vy] : layer.aimed ? seen(run.ahead) : [1, 0];
    const roll2 = one.turn + (layer.face ? Math.atan2(hy, hx) : 0), c = Math.cos(roll2), s = Math.sin(roll2);
    const hw = w / 2 * (1 + speed * (layer.stretch ?? 0)) * one.flip, hh = base / 2 * k, X = add(times(view.right, c), view.up, s), Y = add(times(view.right, -s), view.up, c);
    const p = (u: number, v: number): V3 => add(add(at, X, u * hw), Y, v * hh), shape = Math.abs(hw / (hh || 1));
    quad([[p(-1, -1), -1, -1, 1], [p(1, -1), 1, -1, 1], [p(1, 1), 1, 1, 1], [p(-1, 1), -1, 1, 1]], shape, at[2] < 0);
    return;
  }
  // The rest has a front, a side and an up of its own. `lean` lifts its front, then `tilt` rolls it over that.
  const yaw = one.turn, c = Math.cos(yaw), s = Math.sin(yaw), ahead: V3 = layer.aimed ? run.ahead : [1, 0, 0], side: V3 = layer.aimed ? run.side : [0, 0, 1], up0 = unit(cross(side, ahead));
  let F = add(times(ahead, c), side, s), S = add(times(ahead, -s), side, c), U = up0;
  if (one.lean) { const cl = Math.cos(one.lean), sl = Math.sin(one.lean), F0 = F, U0 = U; F = add(times(F0, cl), U0, sl); U = add(times(U0, cl), F0, -sl); }
  if (one.tilt) { const ct = Math.cos(one.tilt), st = Math.sin(one.tilt), S0 = S, U0 = U; S = add(times(S0, ct), U0, st); U = add(times(U0, ct), S0, -st); }
  const point = (x: number, y: number, z: number): V3 => add(add(add(at, F, x), U, y), S, z), radius = w / 2;
  if (mesh === 'floor') {
    // In strips, so that its far half can lie behind a figure when it is tilted.
    const p = (u: number, v: number): V3 => point(u * radius, 0, v * radius * k * one.flip);
    quad([[p(-1, -1), -1, -1, 1], [p(1, -1), 1, -1, 1], [p(1, 0), 1, 0, 1], [p(-1, 0), -1, 0, 1]], 1, true);
    quad([[p(-1, 0), -1, 0, 1], [p(1, 0), 1, 0, 1], [p(1, 1), 1, 1, 1], [p(-1, 1), -1, 1, 1]], 1, false);
  } else if (mesh === 'wall' || mesh === 'dome') {
    const around = 40, rows = mesh === 'wall' ? 4 : 8, high = one.high * grow * k, flare = layer.flare ?? 1, bulge = (v: number) => mesh === 'wall' ? 1 + (flare - 1) * v ** 0.8 : Math.cos(v * Math.PI / 2), lift = (v: number) => mesh === 'wall' ? v * high : Math.sin(v * Math.PI / 2) * high;
    const spot = (i: number, j: number): readonly [V3, number, number, number] => {
      const q = i / around * TAU, v = j / rows, r = radius * bulge(v), p = point(Math.cos(q) * r, lift(v), Math.sin(q) * r);
      const n: V3 = mesh === 'wall' ? [Math.cos(q), 0.0, Math.sin(q)] : unit([Math.cos(q) * r / radius, lift(v) / (high || 1), Math.sin(q) * r / radius]), out3 = unit(add(add(times(F, n[0]), U, n[1]), S, n[2]));
      return [p, i / around * 2 - 1, v * 2 - 1, Math.abs(dot(out3, view.back))];
    };
    for (let j = 0; j < rows; j++) for (let i = 0; i < around; i++) { const q = (i + 0.5) / around * TAU; quad([spot(i, j), spot(i + 1, j), spot(i + 1, j + 1), spot(i, j + 1)], radius / (high || 1), add(add([0, 0, at[2]], F, Math.cos(q)), S, Math.sin(q) )[2] < at[2]); }
  } else if (mesh === 'arc') {
    const parts = 36, sweep = (layer.sweep ?? 160) * RAD, open = Math.min(1, Math.max(0.001, curve(layer.open, t))), inner = 1 - (layer.band ?? 0.45);
    const spot = (i: number, v: number): readonly [V3, number, number, number] => { const u = i / parts * open, q = (u - 0.5) * sweep * one.flip, r = radius * (v < 0 ? inner : 1); return [point(Math.cos(q) * r, 0, Math.sin(q) * r), 1 - (open - u) * 2 / Math.max(open, 0.35), v, 1]; };
    for (let i = 0; i < parts; i++) quad([spot(i, -1), spot(i + 1, -1), spot(i + 1, 1), spot(i, 1)], sweep / (1 - inner), point(Math.cos(((i + 0.5) / parts * open - 0.5) * sweep * one.flip), 0, Math.sin(((i + 0.5) / parts * open - 0.5) * sweep * one.flip))[2] < at[2]);
  } else if (mesh === 'beam' || mesh === 'trail') {
    const line: V3[] = [];
    if (mesh === 'beam') { const parts = 12, long = one.high * grow * k; for (let i = 0; i <= parts; i++) line.push(add(at, one.way, long * i / parts)); }
    else {
      // A hair less than its length: a step that ends just there must not add a piece in one engine and none in another.
      const keep = (typeof layer.high === 'number' ? layer.high : one.high) * 0.999, scale = run.size;
      let gone = 0, last: V3 = [run.x, run.y, run.z];
      const back: V3[] = [last];
      for (let i = run.path.length - 1; i >= 0 && gone < keep * scale; i--) { const p = run.path[i]!.at, l = Math.hypot(p[0] - last[0], p[1] - last[1], p[2] - last[2]); if (l < 1.5 * scale) continue; gone += l; back.push(p); last = p; }
      if (back.length < 2) return;
      ribbon(back.reverse(), true);
      return;
    }
    ribbon(line, false);
  } else {
    // A cut stone: a stretched, crooked eight-sided body that tumbles, each face with its own light.
    const q = one.turn, cq = Math.cos(q), sq = Math.sin(q), ax = one.axis, spun = (v: V3): V3 => add(add(times(v, cq), cross(ax, v), sq), ax, dot(ax, v) * (1 - cq));
    const tips = HEAP.map((v, i) => { const odd = (Math.sin((one.seed * 91 + i * 17.3)) * 43758.5453) % 1; return spun([v[0] * radius * (0.75 + odd * 0.3), v[1] * radius * k * (0.6 + odd * 0.3), v[2] * radius * (0.6 - odd * 0.25)]); });
    const to = out(at[2] < 0);
    for (const [i, j, l] of SIDES) {
      const n = unit(cross(add(tips[j]!, tips[i]!, -1), add(tips[l]!, tips[i]!, -1))), outward = dot(n, tips[i]!) < 0 ? [-n[0], -n[1], -n[2]] as V3 : n;
      if (dot(outward, view.back) <= 0) continue;
      const lit = 0.22 + 0.78 * Math.max(0, dot(outward, SUN) * 0.75 + 0.25);
      for (const [m, x] of [[i, 0], [j, 1], [l, -1]] as const) corner(to, add(at, tips[m]!), x, m === i ? 1 : -1, lit, 1);
    }
  }

  /** A band along a line, turned to the viewer. Given in the effect's space, or as `real` places of the game. */
  function ribbon(line: V3[], real: boolean): void {
    const seen = real ? line : line.map(p => view.place(home, p)), wide = w / 2 * run.size, to = out(at[2] < 0), sides = seen.map((p, i) => {
      const d = unit(add(seen[Math.min(seen.length - 1, i + 1)]!, seen[Math.max(0, i - 1)]!, -1));
      return view.flat ? [-d[1], d[0], 0] as V3 : unit(cross(d, view.back));
    });
    const raw = (p: V3, u: number, v: number) => to.push(p[0], p[1], p[2], 1, u, v, a[0], a[1], a[2], a[3], heat, 1, 4, one.t);
    for (let i = 0; i + 1 < seen.length; i++) {
      const u0 = i / (seen.length - 1) * 2 - 1, u1 = (i + 1) / (seen.length - 1) * 2 - 1, p0 = seen[i]!, p1 = seen[i + 1]!, s0 = sides[i]!, s1 = sides[i + 1]!;
      const A = add(p0, s0, -wide), B = add(p1, s1, -wide), C = add(p1, s1, wide), D = add(p0, s0, wide);
      raw(A, u0, -1); raw(B, u1, -1); raw(C, u1, 1); raw(A, u0, -1); raw(C, u1, 1); raw(D, u0, 1);
    }
  }
}

/** Three kinds of noise in one picture that repeats without a seam: clouds, streaks, and the distance to the edge of a cell. */
export function noisePicture(size = 256): Uint8Array {
  let dice = 20177;
  const next = () => (dice = (dice * 48271) % 2147483647) / 2147483647, clouds = new Float32Array(size * size), streaks = new Float32Array(size * size), cells = new Float32Array(size * size), out = new Uint8Array(size * size * 4);
  const layer = (px: number, py: number) => {
    const turns = Array.from({ length: px * py }, () => next() * TAU), slope = (i: number, j: number, x: number, y: number) => { const q = turns[((j % py + py) % py) * px + (i % px + px) % px]!; return Math.cos(q) * x + Math.sin(q) * y; }, ease = (v: number) => v * v * v * (v * (v * 6 - 15) + 10);
    return (u: number, v: number) => { const x = u * px, y = v * py, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, a = slope(i, j, fx, fy), b = slope(i + 1, j, fx - 1, fy), c = slope(i, j + 1, fx, fy - 1), d = slope(i + 1, j + 1, fx - 1, fy - 1), ex = ease(fx); return (a + (b - a) * ex) * (1 - ease(fy)) + (c + (d - c) * ex) * ease(fy); };
  };
  const soft = [3, 6, 12].map(n => layer(n, n)), long = [[5, 1], [9, 2], [17, 3]].map(([x, y]) => layer(x!, y!)), n = 5, dots = Array.from({ length: n * n }, () => [next(), next()] as const);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size, at = y * size + x, bu = u + soft[0]!(v, u) * 0.1, bv = v + soft[0]!(u, v) * 0.1;
    clouds[at] = soft.reduce((sum, one, i) => sum + one(bu, bv) / 2.3 ** i, 0);
    streaks[at] = long.reduce((sum, one, i) => sum + one(bu, bv) / 2.2 ** i, 0);
    // The two nearest dots: the line between their cells is where both are equally far.
    let near = 9, second = 9;
    const cx = Math.floor(u * n), cy = Math.floor(v * n);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const p = dots[((cy + j + n) % n) * n + (cx + i + n) % n]!, d = Math.hypot(cx + i + p[0] - u * n, cy + j + p[1] - v * n); if (d < near) { second = near; near = d; } else if (d < second) second = d; }
    cells[at] = second - near;
  }
  // Every grey equally often, so that half of `erode` really eats half of it.
  const even = (values: Float32Array, channel: number) => { const order = Array.from(values.keys()).sort((a, b) => values[a]! - values[b]!); order.forEach((at, rank) => { out[at * 4 + channel] = Math.round(rank / (order.length - 1) * 255); }); };
  even(clouds, 0);
  even(streaks, 1);
  cells.forEach((value, at) => { out[at * 4 + 2] = Math.round(Math.min(1, value) * 255); out[at * 4 + 3] = 255; });
  return out;
}

/** The shader. `look` gives the colour, already multiplied with how much it covers. The Godot player has the same text. */
export const LOOK = `
float grain(vec2 q) { return dot(texture2D(uNoise, q).rgb, uKind.rgb); }
float chance(float n) { return fract(sin(n * 127.1 + 311.7) * 43758.5453); }
float line(float d, float at, float thin) { return 1.0 - smoothstep(thin * 0.5, thin * 1.5, abs(d - at)); }
// A stroke of light: a clean line in a halo of its own.
float stroke(float d, float thin) { return exp(-d * d / (thin * thin)) + 0.42 * exp(-d / (thin * 3.2)); }
vec3 ramp(float v) {
  v = clamp(v, 0.0, 1.0) * 4.0;
  v = floor(v) + mix(fract(v), smoothstep(0.18, 0.82, fract(v)), 0.75);
  vec3 c = mix(uC0, uC1, clamp(v, 0.0, 1.0));
  c = mix(c, uC2, clamp(v - 1.0, 0.0, 1.0));
  c = mix(c, uC3, clamp(v - 2.0, 0.0, 1.0));
  return mix(c, uC4, clamp(v - 3.0, 0.0, 1.0));
}
float turn_of(float x) { return x * 0.5; }
vec4 shown(vec2 p, vec4 a, vec4 b) {
  float kind = uForm.x, points = uForm.y, thin = uForm.z, seed = a.y, gone = a.w, heat = b.x, lit = b.y, shape = b.z, age = b.w, edge = uCut.x;
  float r = length(p) + 0.0001, turn = atan(p.y, p.x + 0.00001) / 6.2831853;
  bool polar = uCut.w > 0.5, strip = kind == 8.0 || kind == 9.0 || kind == 11.0 || kind == 17.0;
  vec2 q = polar ? vec2(turn, r * 0.5) : p * 0.5, drift = vec2(seed * 7.31, seed * 3.77), pan = uGrain.zw * age;
  if (kind == 4.0) q.x *= min(shape, 6.0) * 0.5;
  vec2 where = q * vec2(1.0, 0.6) + drift.yx + pan * 0.35, bend = (vec2(texture2D(uNoise, where).r, texture2D(uNoise, where + vec2(0.31, 0.57)).r) - 0.5) * uCut.z;
  vec2 g = (q + bend) * uGrain.xy + drift + pan, s = p + bend * 2.0;
  float n1 = grain(g), n2 = grain((q - bend.yx) * uGrain.xy * 2.0 + drift.yx + pan * 0.55), n = smoothstep(0.1, 0.8, sqrt(n1 * n2)), sr = length(s), m = 0.0, v = -1.0, fold = 0.0, halo = 0.0;
  vec4 painted = vec4(0.0);
  if (kind == 0.0) m = pow(max(0.0, 1.0 - r), points);
  else if (kind == 1.0) {
    // A clean line that swells here and there. Behind it broad brushed points reach inwards, darker the further they go.
    float swell = grain(vec2(turn * uGrain.x, seed)), wild = grain(vec2(turn * uGrain.x * 1.5 + 0.3, seed + 0.4)), reach = 0.05 + 0.44 * uKind.w * smoothstep(0.25, 0.85, wild), at = 0.8 + (texture2D(uNoise, vec2(turn, seed + age * 0.2)).r - 0.5) * uCut.z, d = r - at, wide = thin * (0.5 + 1.1 * swell);
    float core = exp(-d * d / (wide * wide)), far = clamp(-d / reach, 0.0, 1.0);
    m = max(core * 1.2, d < 0.0 ? 1.0 - smoothstep(0.3, 1.0, far + 0.35 * (swell - 0.5)) : 0.0);
    v = max(1.15 * core, d < 0.0 ? 0.8 - 0.72 * pow(far, 0.7) : 0.0);
    halo = (0.5 * exp(-abs(d) / 0.055) + 0.12 * exp(-abs(d) / 0.16)) * (0.6 + 0.6 * swell) * (1.0 - smoothstep(0.9, 1.0, r));
    n = 1.0;
  } else if (kind == 2.0) {
    float cell = fract(turn * points + 0.5) - 0.5, d = abs(cell) / points * 6.2831853 * r, cell2 = fract(turn * points) - 0.5, d2 = abs(cell2) / points * 6.2831853 * r, one = max(0.0, 1.0 - r), two = max(0.0, 1.0 - r / 0.45);
    m = 1.25 * exp(-pow(d / (thin * (0.06 + one) + 0.001), 1.6)) * smoothstep(0.0, 0.3, one) + 0.9 * exp(-pow(d2 / (thin * (0.05 + two) + 0.001), 1.6)) * smoothstep(0.0, 0.3, two) + 1.2 * exp(-r * r / 0.008);
    halo = 0.55 * pow(one, 4.0) + 0.35 * exp(-d / (thin * 1.6)) * one * one;
  } else if (kind == 3.0) {
    // Wedges of different length and width, two rounds of them, as one would cut them out by hand.
    m = 0.0; v = 0.0;
    for (int i = 0; i < 2; i++) {
      float many = floor(points) + float(i) * 5.0, at = turn * many + seed * 9.0 + float(i) * 0.37, id = mod(floor(at), many), c1 = chance(id + seed * 40.0 + float(i) * 17.0), c2 = chance(id * 1.7 + seed * 23.0 + 5.0), far = mix(0.36, 1.0, c1 * c1) * (i == 0 ? 1.0 : 0.6), side = abs(fract(at) - 0.5 - (c2 - 0.5) * 0.34) * 6.2831853 / many * r;
      float open = (thin * 0.13 + 0.05 * c2) * max(0.0, 1.0 - r / far) * min(1.0, 0.3 + r * 3.0), wedge = 1.0 - smoothstep(open * 0.7, open + 0.008, side);
      m = max(m, wedge * step(r, far));
      v = max(v, wedge * (1.2 - 0.75 * r / far));
    }
    v = max(v, 1.3 * exp(-r * r / 0.04)); m = max(m, exp(-r * r / 0.03));
    halo = 0.6 * pow(max(0.0, 1.0 - r), 3.2) + 0.2 * pow(max(0.0, 1.0 - r), 1.6);
    n = 1.0;
  } else if (kind == 4.0) {
    // A splinter: sharp at both ends, white near its tip, dark where it comes from.
    float u = p.x * 0.5 + 0.5, half_wide = 0.4 * pow(u, 1.3) * pow(clamp((1.0 - u) * 2.6, 0.0, 1.0), 0.85), d = abs(p.y + bend.y * 2.0 * (1.0 - u));
    m = 1.0 - smoothstep(half_wide * 0.6, half_wide + 0.05 * min(1.0, half_wide * 8.0) + 0.002, d);
    m *= smoothstep(0.0, 0.1, u) * (1.0 - smoothstep(0.9, 0.99, u));
    v = 0.2 + 1.05 * smoothstep(0.1, 0.85, u) * (1.0 - 0.5 * clamp(d / max(0.01, half_wide), 0.0, 1.0));
    halo = 0.5 * exp(-d / 0.28) * u * u * (1.0 - smoothstep(0.6, 1.0, d)) * (1.0 - smoothstep(0.7, 1.0, u));
    n = 1.0;
  } else if (kind == 5.0) {
    // Smoke as round heads that swell out of one body. They melt into each other, a few stand out, and light falls on them from above.
    vec2 f = p + (vec2(texture2D(uNoise, p * 0.42 + drift + pan).r, texture2D(uNoise, p * 0.42 + drift + pan + vec2(0.37, 0.61)).r) - 0.5) * (0.06 + uCut.z);
    float all = 0.0, top = -1.0;
    vec2 slope = vec2(0.0);
    for (int i = 0; i < 10; i++) {
      float id = float(i), c1 = chance(id + seed * 31.0), c2 = chance(id * 2.3 + seed * 17.0 + 4.0), way = (id + c1 * 0.9) * 2.39996, wide = i == 0 ? 0.55 : 0.2 + 0.2 * c1 + 0.03 * sin(age * 2.4 + id * 1.9), out1 = i == 0 ? 0.0 : 0.93 - wide - 0.16 * c2;
      vec2 d = (f - vec2(cos(way), sin(way)) * out1) / wide;
      float high = (1.0 - dot(d, d)) * mix(0.45, 1.0, wide / 0.55), k = exp(high * 14.0);
      slope += d * k; all += k; top = max(top, high);
    }
    float meet = clamp((log(all) - top * 14.0) * 1.3, 0.0, 1.0);
    top = max(top, log(all) / 14.0 - 0.04);
    vec2 lean = slope / all;
    float body = smoothstep(0.0, 0.5, top), sun = clamp(0.52 + 0.42 * dot(lean, vec2(-0.45, 0.9)) + 0.16 * f.y, 0.0, 1.0);
    // Smaller folds on the heads, lit from the same side, and an edge that they fray.
    vec2 fine = f * 0.62 + drift + pan;
    float bump = texture2D(uNoise, fine).r, small = texture2D(uNoise, fine * 2.1 + 0.4).r;
    sun = clamp(sun + 0.8 * (bump - texture2D(uNoise, fine + vec2(-0.012, 0.024)).r) + 0.25 * (small - texture2D(uNoise, fine * 2.1 + 0.4 + vec2(-0.014, 0.028)).r), 0.0, 1.0);
    m = sqrt(clamp((top - 0.3 * small * (1.0 - body)) * 1.5, 0.0, 1.0));
    v = mix(0.24, 1.0, smoothstep(0.05, 0.95, sun)) * mix(0.7, 1.0, body) + 0.16 * (bump - 0.5);
    // Heat glows out of the creases between the heads and from below, and leaves their lit tops first.
    fold = uCut.y * (0.55 * meet * meet + 0.75 * (1.0 - sun) * (1.0 - sun)) * clamp(1.15 - 0.55 * length(p) + 1.5 * (small - 0.55), 0.0, 1.0) * clamp(heat * 2.2, 0.0, 1.0);
    n = 1.0;
  } else if (kind == 6.0) {
    // A tongue: hot low in the middle, darker outwards and upwards in clear steps. Large folds of the noise climb through it, split its tip and tear bits off.
    float y = p.y * 0.5 + 0.5, foot = clamp((y - 0.02) / 0.3, 0.0, 1.0), body = 0.62 * pow(clamp(1.0 - y, 0.0, 1.0), 0.75) * sqrt(foot * (2.0 - foot)), x = abs(p.x + bend.x * 4.2 * y);
    float tongue = 1.0 - x / max(0.001, body), lick = tongue + (n1 - 0.5) * (0.15 + 2.1 * y) - 0.3 * y;
    m = smoothstep(0.0, 0.42, lick) * smoothstep(0.02, 0.06, y);
    v = clamp(0.2 + 0.85 * smoothstep(0.0, 1.0, lick) + 0.35 * (n1 - 0.5), 0.0, 1.3) * (1.12 - 0.62 * y);
    halo = 0.22 * smoothstep(-0.9, 0.5, tongue) * (1.0 - smoothstep(0.55, 1.0, abs(p.x))) * smoothstep(0.0, 0.3, y) * (1.0 - y);
    n = 1.0;
  } else if (kind == 7.0) {
    // Ground that breaks into plates: small ones at the blow, larger ones further out. The gaps are wide in the middle and end sharp, each as far out as it likes.
    vec2 q = p / max(0.05, r) * pow(r, 0.62) * 3.4 + seed * 37.0, cell = floor(q), near = vec2(0.0);
    float one = 9.0;
    for (int i = 0; i < 9; i++) {
      vec2 g = vec2(mod(float(i), 3.0) - 1.0, floor(float(i) / 3.0) - 1.0), id = cell + g, d = g + 0.5 + 0.42 * (vec2(chance(id.x * 1.7 + id.y * 9.1), chance(id.x * 5.3 + id.y * 2.9 + 3.0)) * 2.0 - 1.0) - fract(q);
      float far = dot(d, d);
      if (far < one) { one = far; near = d; }
    }
    float gap = 9.0;
    for (int i = 0; i < 9; i++) {
      vec2 g = vec2(mod(float(i), 3.0) - 1.0, floor(float(i) / 3.0) - 1.0), id = cell + g, d = g + 0.5 + 0.42 * (vec2(chance(id.x * 1.7 + id.y * 9.1), chance(id.x * 5.3 + id.y * 2.9 + 3.0)) * 2.0 - 1.0) - fract(q), way = d - near;
      if (dot(way, way) > 0.0001) gap = min(gap, dot(0.5 * (d + near), normalize(way)));
    }
    float reach = mix(0.35, 1.0, smoothstep(0.25, 0.75, grain(vec2(turn * 1.5, seed)))), left = max(0.0, 1.0 - r / reach), open = thin * 0.75 * pow(left, 0.7);
    m = (1.0 - smoothstep(open * 0.6, open + 0.02, gap)) * smoothstep(0.0, 0.12, left);
    v = 0.55 + 0.6 * left;
    halo = uFinish.x * 0.3 * exp(-gap / 0.12) * left;
    n = 1.0;
  } else if (kind == 8.0) {
    // A crescent: a white edge that blooms outwards, behind it steps of colour down to dark, torn into strokes along the way of the blade.
    float u = clamp(p.x * 0.5 + 0.5, 0.0, 1.0), w = p.y * 0.5 + 0.5 + bend.y * 0.6, thick = (sin(3.14159 * pow(u, 0.72)) * 0.9 + 0.03) * 0.8, back = (0.8 - w) / thick;
    float drawn = grain(vec2(w * 1.3 * uGrain.x + seed, u * uGrain.y + seed + uGrain.w * age)), hair = grain(vec2(w * 3.1 * uGrain.x + seed * 2.0, u * uGrain.y * 0.7 + seed + uGrain.w * age * 1.4)), torn = mix(0.5, drawn * 0.6 + hair * 0.4, uKind.w), lead = smoothstep(0.0, 0.6, u);
    v = (1.25 - 1.12 * pow(clamp(back, 0.0, 1.0), 0.5) + 0.5 * (torn - 0.5) * smoothstep(0.05, 0.4, back)) * mix(0.5, 1.0, lead);
    m = clamp((1.12 - back - 1.15 * torn * smoothstep(0.1, 0.9, back) - 0.9 * torn * (1.0 - smoothstep(0.0, 0.55, u))) * 1.6, 0.0, 1.0) * (1.0 - smoothstep(0.785, 0.815, w)) * smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.98, 1.0, u));
    halo = (0.75 * exp(-abs(w - 0.79) / 0.05) + 0.22 * exp(-abs(w - 0.79) / 0.14)) * lead * (1.0 - smoothstep(0.9, 1.0, w)) * smoothstep(0.0, 0.06, 1.0 - u);
    n = 1.0;
  } else if (kind == 9.0) {
    float u = p.x * 0.5 + 0.5, tick = floor(age * 20.0 + 0.01) * 0.173, y = ((texture2D(uNoise, vec2(u * 0.35 * shape * 0.25 + seed, tick + seed)).r - 0.5) * 1.1 + (texture2D(uNoise, vec2(u * shape * 0.3, tick * 2.0 + seed)).r - 0.5) * 0.4) * sin(3.14159 * u), d = abs(p.y - y);
    m = exp(-d * d / (thin * thin)) * 1.25;
    halo = (0.6 * exp(-d / (thin * 3.0)) + 0.16 * exp(-d / (thin * 11.0))) * (1.0 - smoothstep(0.7, 1.0, abs(p.y))) * (1.0 - smoothstep(0.6, 1.0, abs(p.x)));
    m *= (1.0 - smoothstep(0.7, 1.0, abs(p.y))) * (1.0 - smoothstep(0.75, 1.0, p.x));
  } else if (kind == 10.0) {
    float step1 = 6.2831853 / points, ang = turn * 6.2831853, side1 = cos(floor(0.5 + ang / step1 * 2.0) * step1 * 0.5 - ang), tri = 6.2831853 / (points * 0.5);
    float d1 = cos(floor(0.5 + ang / tri) * tri - ang) * r, d2 = cos(floor(0.5 + (ang + tri * 0.5) / tri) * tri - ang - tri * 0.5) * r, in1 = 0.62 * cos(tri * 0.5);
    m = line(r, 0.96, thin) + line(r, 0.9, thin * 0.7) + line(r, 0.64, thin) + (line(d1, in1, thin) + line(d2, in1, thin)) * step(r, 0.65) + line(r, 0.2, thin) + 0.6 * line(side1 * r, 0.2, thin) * step(r, 0.24);
    float cells = 18.0, at = turn * cells, id = floor(at), x = (fract(at) * 2.0 - 1.0) * 1.15, y = (r - 0.77) / 0.075, c1 = chance(id + 3.0), c2 = chance(id * 1.7 + 9.0), arm = c1 > 0.5 ? x : -x;
    float rune = line(x, 0.0, 0.1) * step(abs(y), 0.9) + line(y, 0.75 - c2 * 0.9 - arm * 0.9, 0.17) * step(0.0, arm) * step(arm, 0.55) + line(y, -0.55 + c1 * 0.5 + arm * (c2 > 0.5 ? 0.9 : -0.9), 0.17) * step(0.0, arm) * step(arm, 0.55) * step(0.35, c2);
    m = min(1.0, m) + 0.85 * min(1.0, rune) * step(abs(y), 1.0);
    m = m * (1.0 - smoothstep(0.97, 1.0, r)) ;
    halo = (0.34 * exp(-abs(r - 0.93) / 0.045) + 0.26 * exp(-abs(r - 0.64) / 0.045) + 0.06) * (1.0 - smoothstep(0.96, 1.0, r));
  } else if (kind == 11.0) {
    // Shafts of light, each as wide and as high as it likes, and a soft glow at the foot.
    float y = p.y * 0.5 + 0.5, shaft = grain(vec2(turn_of(p.x) * uGrain.x + uGrain.z * age + seed, y * uGrain.y + uGrain.w * age + seed)), thinner = grain(vec2(turn_of(p.x) * uGrain.x * 2.0 - uGrain.z * age, y * uGrain.y + seed * 3.0)), high = 0.5 + 0.5 * shaft;
    float light = pow(shaft, 1.6) * 0.85 + pow(shaft * thinner, 1.5) * 0.7, up = clamp(1.0 - y / high, 0.0, 1.0);
    m = (mix(0.6, light, uKind.w) * pow(up, 1.25) + 0.28 * exp(-y / 0.1)) * smoothstep(0.0, 0.03, y) * smoothstep(0.02, 0.6, lit);
    n = 1.0;
  } else if (kind == 12.0) { m = 1.0; v = lit; }
  else if (kind == 13.0) { float d = sqrt(abs(p.x)) + sqrt(abs(p.y)); m = clamp(1.0 - d, 0.0, 1.0) * 2.4 + exp(-r * r / 0.02); halo = 0.6 * pow(max(0.0, 1.0 - r), 3.0); }
  else if (kind == 14.0) { vec2 c = abs(p); float d = min(max(c.x * 3.0, c.y), max(c.y * 3.0, c.x)); m = (1.0 - smoothstep(0.62, 0.68, d)) * 0.9; halo = 0.5 * pow(max(0.0, 1.0 - r), 1.8); }
  else if (kind == 15.0) { float body = (1.0 - p.x * p.x) * thin, d = abs(p.y) / max(0.001, body); m = 1.0 - smoothstep(0.85, 1.0, d); v = 0.62 + 0.2 * smoothstep(-0.05, 0.05, p.y - 0.1 * p.x) - 0.1 + 0.16 * p.x; }
  else if (kind == 16.0) {
    painted = texture2D(uArt, vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
    m = 1.0;
  } else if (kind == 18.0) {
    // What flies draws it behind itself: white and closed at the head, then strands of its colour that part, thin out and end dark.
    float u = clamp(p.x * 0.5 + 0.5, 0.0, 1.0), wide = 0.78 * pow(u, 0.55) * sqrt(clamp((1.0 - u) * 7.0, 0.0, 1.0)) + 0.01, at = p.y + bend.y * 3.0 * (1.0 - u), back = abs(at) / wide;
    float strand = grain(vec2(at * 0.55 * uGrain.x + seed, u * uGrain.y + seed + uGrain.w * age)), hair = grain(vec2(at * 1.5 * uGrain.x + seed * 2.0, u * uGrain.y * 0.6 + seed + uGrain.w * age * 1.5)), torn = mix(0.5, strand * 0.6 + hair * 0.4, uKind.w);
    v = (1.3 - 0.75 * back) * mix(0.12, 1.0, pow(u, 1.5)) + 0.9 * (torn - 0.5) * (1.0 - 0.6 * u);
    m = clamp((1.15 - back - 1.7 * torn * pow(1.0 - u, 0.8)) * 2.2, 0.0, 1.0) * smoothstep(0.0, 0.1, u);
    halo = 0.5 * exp(-max(0.0, back - 0.7) * wide / 0.16) * u * u * (1.0 - smoothstep(0.75, 1.0, abs(p.y))) * (1.0 - smoothstep(0.85, 1.0, u));
    n = 1.0;
  } else { m = pow(clamp(1.0 - lit, 0.0, 1.0), thin) * smoothstep(-1.0, -0.8, p.y) + 0.12; }
  m = clamp(m, 0.0, 1.6);
  float body = kind == 5.0 ? m : m * mix(1.0, 0.2 + n * 1.25, uKind.w), eaten = body - gone * (1.0 + edge) * (kind == 5.0 ? 1.0 : 0.4 + 0.9 * (1.0 - grain(q * vec2(1.0, 0.9) + drift.yx)));
  // An arc or a wake is eaten in strokes along its way, its oldest end first.
  if (kind == 8.0 || kind == 18.0) { float last = 0.8 * clamp(0.45 * smoothstep(0.2, 0.8, grain(vec2(q.x * 0.5, q.y * 0.7) + drift.yx)) + 0.5 * smoothstep(0.2, 0.8, grain(vec2(q.x * 0.35, q.y * 2.6) + drift)) + 0.45 * q.x + 0.1, 0.0, 1.0); eaten = body * (1.0 - smoothstep(last, last + 0.2, gone)); }
  float cover = smoothstep(0.0, edge, eaten);
  float value = (v <= -1.0 ? body : max(0.0, v)) * heat + (kind == 5.0 ? fold : uCut.y * (1.0 - smoothstep(edge, edge + 0.22, eaten)) * step(0.001, gone));
  if (uFinish.z > 0.5) { value = floor(value * uFinish.z + 0.5) / uFinish.z; cover = uFinish.x > 0.5 ? floor(cover * uFinish.z + 0.5) / uFinish.z : step(0.5, cover); }
  cover *= a.z;
  // Light that leaves the shape is only added: it hides nothing.
  vec3 seen = ramp(value), glow = ramp(0.62) * halo * clamp(heat * 1.2, 0.0, 1.3) * (1.0 - gone) * a.z * uFinish.y * (uFinish.z > 0.5 ? 0.6 : 1.0);
  if (kind == 16.0) { cover = painted.a * a.z * smoothstep(0.0, edge, 1.0 - gone * (1.0 + edge) + (n1 - 0.5) * step(0.001, gone)); seen = painted.rgb * heat; value = 0.0; }
  // Bright light also hides a little of what is behind, so that layers keep their colour where many lie on each other.
  return vec4(seen * uFinish.y * cover + glow, cover * (1.0 - uFinish.x * (1.0 - 0.6 * clamp(value, 0.0, 1.0))));
}
vec4 look(vec2 p, vec4 a, vec4 b) {
  vec4 c = shown(p, a, b);
  // Light so strong that the lens parts its colours: red a little outside, blue a little inside. For the frames of an impact.
  if (uForm.w > 0.0) { c.r = shown(p / (1.0 + uForm.w), a, b).r; c.b = shown(p / (1.0 - uForm.w), a, b).b; }
  return c;
}`;
const SETTINGS = ['uForm', 'uGrain', 'uKind', 'uCut', 'uFinish'] as const, INKS = ['uC0', 'uC1', 'uC2', 'uC3', 'uC4'] as const;
const uniforms = `uniform sampler2D uNoise, uArt;\nuniform vec4 ${SETTINGS.join(', ')};\nuniform vec3 ${INKS.join(', ')};\n`;
/** Pixels as large as those of the game: every point of one shows what its middle shows. */
const SNAP = `vec2 snap(vec2 p) { if (uFinish.w < 1.5) return p; vec2 off = (floor(gl_FragCoord.xy / uFinish.w) + 0.5) * uFinish.w - gl_FragCoord.xy; return p + dFdx(p) * off.x + dFdy(p) * off.y; }\n`;
export function shaderText(modern: boolean): { vertex: string; fragment: string } {
  const head = modern ? '#version 300 es\n' : '', out = modern ? 'out' : 'varying', into = modern ? 'in' : 'varying', given = modern ? 'in' : 'attribute';
  return {
    vertex: `${head}precision highp float;\n${given} vec4 position; ${given} vec2 aUv; ${given} vec4 aLife; ${given} vec4 aBody;\nuniform mat4 uView;\n${out} vec2 vUv; ${out} vec4 vLife; ${out} vec4 vBody; ${out} float vClear;\nvoid main() { vUv = aUv; vLife = aLife; vBody = aBody; vClear = position.w; gl_Position = uView * vec4(position.xyz, 1.0); }`,
    fragment: `${modern ? head : '#extension GL_OES_standard_derivatives : enable\n'}precision highp float;\n${modern ? '#define texture2D texture\nout vec4 colour;\n' : ''}${into} vec2 vUv; ${into} vec4 vLife; ${into} vec4 vBody; ${into} float vClear;\nuniform float uLinear;\n${uniforms}${SNAP}${LOOK}\nvoid main() { vec4 c = look(snap(vUv), vLife, vBody) * clamp(vClear, 0.0, 1.0); if (uLinear > 0.5) c.rgb = pow(c.rgb, vec3(2.2)); ${modern ? 'colour' : 'gl_FragColor'} = c; }`,
  };
}
const rgb = (hex: string): V3 => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
/** Five colours from however many are given. */
export function inks(run: EffectRun, layer: EffectLayer): V3[] {
  const given = Array.isArray(layer.colour) ? layer.colour : run.colours[layer.colour ?? 'fire'] ?? COLOURS.fire!, list = given.map(rgb);
  return INKS.map((_, i) => { const at = i / 4 * (list.length - 1), k = Math.min(list.length - 2, Math.floor(at)), part = at - k; return list.length < 2 ? list[0]! : [0, 1, 2].map(c => list[k]![c]! + (list[k + 1]![c]! - list[k]![c]!) * part) as V3; });
}
/** The five settings of the shader for one layer. `pixel` is how many points of the canvas one pixel of the game takes. */
export function settings({ layer, look: made, run }: Batch, pixel = 1): [number, number, number, number][] {
  const { noise = {}, points = made.form[0], thin = made.form[1] } = layer, scale = noise.scale ?? made.scale, pan = noise.pan ?? made.pan, kind = noise.kind ?? made.kind, style = run.effect.style ?? {};
  return [[made.id, points, thin, layer.split ?? 0], [scale[0], scale[1], pan[0], pan[1]], [kind === 'cloud' ? 1 : 0, kind === 'streak' ? 1 : 0, kind === 'cell' ? 1 : 0, noise.mix ?? made.mix],
    [layer.edge ?? made.edge, layer.rim ?? 0, layer.warp ?? made.warp, (noise.polar ?? made.polar) ? 1 : 0], [layer.light ?? made.light, layer.bright ?? 1, style.steps ?? 0, (style.pixel ?? 0) * pixel]];
}
/** Every picture an effect needs. Most need none. */
export const effectArt = (effect: Effect): string[] => [...new Set(effect.layers.flatMap(layer => layer.art ?? []))];

/** Draws batches with WebGL, in a context of its own or in that of the game. */
export class EffectPainter {
  private readonly gl: any;
  private readonly program: any;
  private readonly buffer: any;
  private readonly noise: any;
  private readonly blank: any;
  private readonly arts = new Map<unknown, any>();
  private readonly spots: Record<string, any> = {};
  private readonly slots: number[];
  constructor(gl: any) {
    this.gl = gl;
    const modern = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext, { vertex, fragment } = shaderText(modern), program = this.program = gl.createProgram();
    if (!modern) gl.getExtension('OES_standard_derivatives');
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`The effect shader does not compile: ${gl.getShaderInfoLog(shader)}`);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    for (const name of ['uView', 'uNoise', 'uArt', ...SETTINGS, ...INKS]) this.spots[name] = gl.getUniformLocation(program, name);
    this.slots = ['position', 'aUv', 'aLife', 'aBody'].map(name => gl.getAttribLocation(program, name));
    this.buffer = gl.createBuffer();
    this.noise = this.texture(256, 256, noisePicture(256), true);
    this.blank = this.texture(1, 1, new Uint8Array([255, 255, 255, 255]), false);
  }
  /** False after the browser threw its pictures and programs away. */
  get works(): boolean { return this.gl.isContextLost() || this.gl.isProgram(this.program); }
  private texture(width: number, height: number, from: unknown, repeats: boolean): any {
    const { gl } = this, made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (from instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, from); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, repeats ? gl.REPEAT : gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, repeats ? gl.REPEAT : gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    return made;
  }
  /** `matrix` takes places of the game to the screen, as WebGL wants it. `picture` gives the image of a painted part. */
  draw(batches: readonly Batch[], matrix: ArrayLike<number>, pixel: number, picture: (art: string) => unknown): void {
    if (!batches.length) return;
    const { gl, spots, slots } = this;
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    [4, 2, 4, 4].forEach((n, i) => { gl.enableVertexAttribArray(slots[i]); gl.vertexAttribPointer(slots[i], n, gl.FLOAT, false, CORNER * 4, [0, 4, 6, 10][i]! * 4); });
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(spots.uView, false, matrix);
    gl.uniform1i(spots.uNoise, 0);
    gl.uniform1i(spots.uArt, 1);
    for (const batch of batches) {
      let art = this.blank;
      const image = batch.art ? picture(batch.art) : null;
      if (image) { art = this.arts.get(image) ?? this.texture(0, 0, image, false); this.arts.set(image, art); }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, art);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noise);
      settings(batch, pixel).forEach((four, i) => gl.uniform4f(spots[SETTINGS[i]!], ...four));
      inks(batch.run, batch.layer).forEach((ink, i) => gl.uniform3f(spots[INKS[i]!], ...ink));
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(batch.data), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, batch.data.length / CORNER);
    }
    for (const slot of slots) gl.disableVertexAttribArray(slot);
  }
}
const views = new Map<number, View>();
/** The same view for every effect with the same `flat`. */
export const viewOf = (run: EffectRun): View => { const flat = run.effect.flat ?? 0.5, seen = views.get(flat) ?? flatView(flat); views.set(flat, seen); return seen; };

/** Effects and their painted parts, ready to play. */
export interface EffectSet { find(name: string): Effect; picture(art: string): unknown }
/** Reads effects/<name>.json and the pictures they name. */
export async function readEffects(names: readonly string[], folder = 'effects'): Promise<EffectSet> {
  const effects = new Map<string, Effect>(), pictures = new Map<string, HTMLImageElement>();
  await Promise.all(names.map(async name => {
    const answer = await fetch(`${folder}/${name}.json`);
    if (!answer.ok) throw new Error(`The effect "${name}" is not at ${folder}/${name}.json`);
    const effect = await answer.json() as Effect;
    effects.set(name, effect);
    await Promise.all(effectArt(effect).map(async art => { const image = new Image(); image.src = `${folder}/art/${art}.png`; await image.decode(); pictures.set(art, image); }));
  }));
  return { picture: art => pictures.get(art), find: name => { const effect = effects.get(name); if (!effect) throw new Error(`The effect "${name}" is not loaded. Name it in readEffects()`); return effect; } };
}

/** The parts of a Phaser scene that are used here, so that this file needs no import. */
interface PhaserExtern { setDepth(depth: number): unknown; destroy(): void; render(renderer: PhaserRenderer, camera: unknown, matrix: { matrix: Float32Array }): void }
interface PhaserRenderer { type: number; gl?: unknown; projectionMatrix?: { val: ArrayLike<number> }; pipelines?: { clear(): void; rebind(): void }; on?(event: string, then: () => void): unknown }
interface Scene {
  add: { extern(): unknown };
  textures: { exists(key: string): boolean; get(key: string): { getSourceImage(): unknown } };
  game: { renderer: unknown };
  cache: { json: { get(key: string): unknown } };
  load: { json(key: string, url: string): unknown; image(key: string, url: string): unknown; once(event: string, then: (...given: any[]) => void): unknown };
  events: { on(event: string, then: (...given: any[]) => void): unknown; once(event: string, then: (...given: any[]) => void): unknown; off(event: string, then: (...given: any[]) => void): unknown };
}
const KEY = 'effect:', PART = 'effect-art:';
/** In preload(): the effects, and the pictures of those that have painted parts. */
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
const painters = new WeakMap<object, EffectPainter>();
/** One for each game. A browser that took the drawing away and gave it back needs a new one. */
function painterOf(gl: object): EffectPainter { const old = painters.get(gl); if (old?.works) return old; const made = new EffectPainter(gl); painters.set(gl, made); return made; }

/** In create(). It runs, pauses and ends with the scene. */
export function phaserEffects(scene: Scene, { depth = {}, onCue }: PhaserEffectOptions = {}): PhaserEffects {
  return new PhaserEffects(scene, depth, onCue);
}
export class PhaserEffects {
  /** The effects themselves. `core.busy` says whether anything still moves. */
  readonly core: PixoEffects;
  private readonly scene: Scene;
  private readonly depth: NonNullable<PhaserEffectOptions['depth']>;
  private readonly sheets = new Map<string, { extern: PhaserExtern; batches: Batch[] }>();
  private readonly shows: boolean;
  constructor(scene: Scene, depth: NonNullable<PhaserEffectOptions['depth']>, onCue: ((cue: EffectCue) => void) | undefined) {
    this.scene = scene;
    this.depth = depth;
    // Phaser.CANVAS has nothing to draw them with. The cues still come, so the game plays on.
    const renderer = scene.game.renderer as PhaserRenderer;
    this.shows = renderer.type === 2;
    // The shader is made now, so that the first blow of the game does not wait for it.
    if (this.shows) { renderer.pipelines?.clear(); painterOf(renderer.gl as object); renderer.pipelines?.rebind(); } else console.warn('Effects need WebGL. Start the game with Phaser.AUTO.');
    this.core = new PixoEffects(name => {
      const effect = scene.cache.json.get(KEY + name) as Effect | undefined;
      if (!effect) throw new Error(`The effect "${name}" is not loaded. Name it in loadEffects() in preload()`);
      return effect;
    }, onCue);
    const update = (_time: number, delta: number) => this.core.advance(delta / 1000), show = () => this.show();
    scene.events.on('update', update);
    // After the game has moved its things, so that what follows them does not lag behind.
    scene.events.on('postupdate', show);
    scene.events.once('shutdown', () => { scene.events.off('update', update); scene.events.off('postupdate', show); this.core.clear(); this.sheets.clear(); });
  }
  /** How fast effects run beside the game: 0.2 during a hit-stop. */
  get pace(): number { return this.core.pace; }
  set pace(pace: number) { this.core.pace = pace; }
  play(effect: string | Effect, x: number, y: number, options: PlayOptions = {}): EffectRun { return this.core.play(effect, { x, y }, options); }
  clear(): void { this.core.clear(); this.show(); }

  private show(): void {
    if (!this.shows) return;
    for (const sheet of this.sheets.values()) sheet.batches = [];
    const ids = new Map<EffectRun, number>(), { ground = 5, among = 10, front = 100 } = this.depth;
    for (const batch of this.core.build(viewOf)) {
      if (!ids.has(batch.run)) ids.set(batch.run, ids.size);
      const key = batch.place === 'among' ? `${ids.get(batch.run)}${batch.behind ? '-' : '+'}` : batch.place, sheet = this.sheets.get(key) ?? this.add(key);
      sheet.batches.push(batch);
      // One effect lies in two halves around the figure that stands on its spot.
      if (sheet.batches.length === 1) sheet.extern.setDepth(batch.place === 'ground' ? ground : batch.place === 'front' ? front : (typeof among === 'function' ? among(batch.run.y) : among) + (batch.behind ? -0.001 : 0.001));
    }
    for (const [key, sheet] of this.sheets) if (!sheet.batches.length) { sheet.extern.destroy(); this.sheets.delete(key); }
  }
  private add(key: string): { extern: PhaserExtern; batches: Batch[] } {
    const { textures } = this.scene, sheet = { extern: this.scene.add.extern() as PhaserExtern, batches: [] as Batch[] };
    this.sheets.set(key, sheet);
    sheet.extern.render = (renderer, _camera, { matrix: [a, b, c, d, x, y] }) => {
      const p = renderer.projectionMatrix!.val, column = (k: number, l: number, m: number) => [0, 1, 2, 3].map(i => p[i]! * k + p[4 + i]! * l + p[12 + i]! * m);
      painterOf(renderer.gl as object).draw(sheet.batches, [...column(a!, b!, 0), ...column(c!, d!, 0), p[8]!, p[9]!, p[10]!, p[11]!, ...column(x!, y!, 1)], Math.hypot(a!, b!), art => textures.exists(PART + art) ? textures.get(PART + art).getSourceImage() : null);
    };
    return sheet;
  }
}

/** For a game that draws on a 2D canvas. The effects are drawn on a canvas of their own and laid over the game's. */
export function canvasEffects(set: EffectSet, onCue?: (cue: EffectCue) => void): CanvasEffects { return new CanvasEffects(set, onCue); }
export class CanvasEffects {
  readonly core: PixoEffects;
  private readonly set: EffectSet;
  private readonly canvas = document.createElement('canvas');
  private readonly gl: any;
  private paint: { painter: EffectPainter; frame: any; picture: any; program: any; part: any; corners: any } | null = null;
  constructor(set: EffectSet, onCue?: (cue: EffectCue) => void) {
    this.set = set;
    this.core = new PixoEffects(name => set.find(name), onCue);
    this.gl = this.canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true });
    if (!this.gl) console.warn('This browser has no WebGL, so effects are not shown.');
  }
  get pace(): number { return this.core.pace; }
  set pace(pace: number) { this.core.pace = pace; }
  play(effect: string | Effect, spot: Spot, options: PlayOptions = {}): EffectRun { return this.core.play(effect, spot, options); }
  advance(seconds: number): void { this.core.advance(seconds); }
  /** What belongs there, in the coordinates the context has now. `behind` and `before` are the halves of `among`, around a figure on the spot. With `run` only that effect. */
  draw(context: CanvasRenderingContext2D, place: EffectPlace | 'behind' | 'before', run?: EffectRun): void {
    const { gl, canvas } = this;
    if (!gl || !this.core.busy) return;
    const batches = this.core.build(viewOf).filter(one => (!run || one.run === run) && (place === 'behind' ? one.place === 'among' && one.behind : place === 'before' ? one.place === 'among' && !one.behind : one.place === place)).sort((a, b) => Number(b.behind) - Number(a.behind));
    if (!batches.length) return;
    const { width, height } = context.canvas, { a, b, c, d, e, f } = context.getTransform(), { painter, frame, picture, program, part, corners } = this.paint ??= this.prepare();
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width; canvas.height = height;
      gl.bindTexture(gl.TEXTURE_2D, picture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.viewport(0, 0, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const wide = 2 / width, tall = -2 / height;
    painter.draw(batches, [a * wide, b * tall, 0, 0, c * wide, d * tall, 0, 0, 0, 0, 1, 0, e * wide - 1, f * tall + 1, 0, 1], Math.hypot(a, b), art => this.set.picture(art));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    context.save();
    context.resetTransform();
    // A 2D canvas can cover or add, not both at once: first what covers, then the light that is more than that.
    for (const light of [0, 1]) {
      gl.uniform1f(part, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      context.globalCompositeOperation = light ? 'lighter' : 'source-over';
      context.drawImage(canvas, 0, 0);
    }
    context.restore();
  }
  private prepare(): NonNullable<CanvasEffects['paint']> {
    const { gl } = this, painter = new EffectPainter(gl), frame = gl.createFramebuffer(), picture = gl.createTexture(), corners = gl.createBuffer(), program = gl.createProgram();
    gl.bindTexture(gl.TEXTURE_2D, picture);
    for (const [key, value] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    for (const [type, text] of [[gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 u; void main() { u = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 u; uniform sampler2D t; uniform float light; void main() { vec4 c = texture2D(t, u); gl_FragColor = light > 0.5 ? vec4(max(c.rgb - c.a, 0.0), 1.0) : vec4(min(c.rgb, c.a), c.a); }']] as const) { const shader = gl.createShader(type); gl.shaderSource(shader, text); gl.compileShader(shader); gl.attachShader(program, shader); }
    gl.bindAttribLocation(program, 0, 'p');
    gl.linkProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    return { painter, frame, picture, program, part: gl.getUniformLocation(program, 'light'), corners };
  }
}

export interface ThreeEffectOptions { /** How tall a figure is in this world. Effects are made for one that is 100 tall. */ figure?: number; onCue?: (cue: EffectCue) => void }
/** For a three.js game: pass the library itself, so that this file needs no import. */
export function threeEffects(THREE: any, scene: any, set: EffectSet, options: ThreeEffectOptions = {}): ThreeEffects { return new ThreeEffects(THREE, scene, set, options); }
export class ThreeEffects {
  readonly core: PixoEffects;
  private readonly three: any;
  private readonly scene: any;
  private readonly set: EffectSet;
  private readonly unit: number;
  private readonly noise: any;
  private readonly arts = new Map<unknown, any>();
  private readonly meshes: any[] = [];
  private fresh = true;
  constructor(THREE: any, scene: any, set: EffectSet, { figure = 1.8, onCue }: ThreeEffectOptions) {
    this.three = THREE;
    this.scene = scene;
    this.set = set;
    this.unit = figure / 100;
    this.core = new PixoEffects(name => set.find(name), onCue);
    this.noise = this.texture(new THREE.DataTexture(noisePicture(256), 256, 256), THREE.RepeatWrapping);
    this.meshes.push(this.mesh());
  }
  get pace(): number { return this.core.pace; }
  set pace(pace: number) { this.core.pace = pace; }
  /** `spot` on the floor of the world. `aim` is a direction in it. */
  play(effect: string | Effect, spot: Spot, options: PlayOptions = {}): EffectRun { return this.core.play(effect, spot, { ...options, size: (options.size ?? 1) * this.unit }); }
  update(seconds: number, camera: any): void {
    this.core.advance(seconds);
    camera.updateMatrixWorld();
    const m = camera.matrixWorld.elements, view: View = { right: [m[0], m[1], m[2]], up: [m[4], m[5], m[6]], back: [m[8], m[9], m[10]], flat: false, place: (from, [x, y, z]) => [from.x + x * from.size, from.y + y * from.size, from.z + z * from.size] };
    const batches = this.core.build(() => view), rank = (one: Batch) => one.place === 'ground' ? 0 : one.place === 'among' ? 1 : 2;
    // Each layer has one mesh here. Its two halves are only for flat games.
    const whole = new Map<string, Batch>(), ids = new Map<EffectRun, number>();
    for (const one of batches) {
      if (!ids.has(one.run)) ids.set(one.run, ids.size);
      const key = `${ids.get(one.run)}/${one.order}/${one.art}`, first = whole.get(key);
      if (!first) whole.set(key, one); else for (const value of one.data) first.data.push(value);
    }
    const shown = [...whole.values()];
    shown.forEach((batch, i) => this.fill(this.meshes[i] ??= this.mesh(), batch, rank(batch), view.back));
    for (let i = shown.length; i < this.meshes.length; i++) this.meshes[i].visible = this.fresh;
    // Drawn once without showing anything, so that the first blow of the game does not wait for the shader.
    this.fresh = false;
  }
  /** Takes everything out of the scene again. */
  dispose(): void { this.core.clear(); for (const mesh of this.meshes.splice(0)) { this.scene.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); } this.noise.dispose(); for (const art of this.arts.values()) art.dispose(); this.arts.clear(); }

  private texture(made: any, wrap: number): any { const { LinearFilter } = this.three; made.wrapS = made.wrapT = wrap; made.minFilter = made.magFilter = LinearFilter; made.generateMipmaps = false; made.flipY = false; made.needsUpdate = true; return made; }
  private mesh(): any {
    const { Mesh, BufferGeometry, RawShaderMaterial, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, DoubleSide, Matrix4, Vector3, Vector4 } = this.three, { vertex, fragment } = shaderText(true), four = () => new Vector4(), three = () => new Vector3();
    const uniforms = Object.fromEntries([['uView', new Matrix4()], ['uNoise', this.noise], ['uArt', null], ['uLinear', 0], ...SETTINGS.map(name => [name, four()]), ...INKS.map(name => [name, three()])].map(([name, value]) => [name, { value }]));
    // three.js writes the first line of the shader itself.
    const plain = (text: string) => text.replace('#version 300 es\n', '');
    const mesh = new Mesh(new BufferGeometry(), new RawShaderMaterial({ glslVersion: '300 es', vertexShader: plain(vertex), fragmentShader: plain(fragment), uniforms, transparent: true, depthWrite: false, side: DoubleSide, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, polygonOffset: true }));
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.onBeforeRender = (renderer: any, _scene: any, camera: any) => {
      const target = renderer.getRenderTarget();
      uniforms.uView!.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      // Drawn into a picture that is still worked on, colours have to be linear.
      uniforms.uLinear!.value = target && target.texture.colorSpace !== 'srgb' ? 1 : 0;
      mesh.material.uniformsNeedUpdate = true;
    };
    this.scene.add(mesh);
    this.room(mesh, CORNER * 300);
    return mesh;
  }
  /** Room for this many numbers. */
  private room(mesh: any, numbers: number): any {
    const { BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, DynamicDrawUsage, Sphere, Vector3 } = this.three, buffer = new InterleavedBuffer(new Float32Array(numbers), CORNER).setUsage(DynamicDrawUsage);
    mesh.geometry.dispose();
    mesh.geometry = new BufferGeometry();
    ([['position', 4, 0], ['aUv', 2, 4], ['aLife', 4, 6], ['aBody', 4, 10]] as const).forEach(([name, size, at]) => mesh.geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, at)));
    mesh.geometry.boundingSphere = new Sphere(new Vector3(), 1);
    return mesh.userData.buffer = buffer;
  }
  private fill(mesh: any, batch: Batch, rank: number, back: V3): void {
    const { Texture, ClampToEdgeWrapping } = this.three, { data, run } = batch, { uniforms } = mesh.material;
    let buffer = mesh.userData.buffer;
    if (buffer.array.length < data.length) buffer = this.room(mesh, Math.ceil(data.length * 1.5 / CORNER) * CORNER);
    buffer.array.set(data);
    buffer.needsUpdate = true;
    mesh.geometry.setDrawRange(0, data.length / CORNER);
    // three.js sorts by this: the layers of one effect in their order, each a little nearer to the viewer than the one before.
    const near = (rank * 100 + batch.order) * 0.02 * run.size;
    mesh.geometry.boundingSphere.center.set(run.x + back[0] * near, run.y + back[1] * near, run.z + back[2] * near);
    mesh.material.polygonOffsetFactor = mesh.material.polygonOffsetUnits = rank === 0 ? -2 - batch.order : 0;
    settings(batch).forEach((value, i) => uniforms[SETTINGS[i]!].value.set(...value));
    inks(run, batch.layer).forEach((ink, i) => uniforms[INKS[i]!].value.set(...ink));
    const image = batch.art ? this.set.picture(batch.art) : null;
    if (image) { const art = this.arts.get(image) ?? this.texture(new Texture(image), ClampToEdgeWrapping); this.arts.set(image, art); uniforms.uArt.value = art; } else uniforms.uArt.value = this.noise;
    mesh.visible = true;
  }
}
