// SPDX-License-Identifier: Apache-2.0
/**
 * Health as a bar or as hearts. The game tells how much somebody has and could have, whenever it likes, and asks at any
 * moment of its own time what to draw. The fill is always the truth. Only what was lost a moment ago lags behind it.
 * Nothing in here changes health or is read back by the game.
 *
 * `createHealthView` and `heartSockets` belong to no renderer. `phaserHealthBar` and `phaserHearts` below draw them in Phaser 3.
 */

export interface HealthStyle {
  /** Shows what was lost for a moment behind the fill. */
  trail: boolean;
  /** How long the lost part stands still, and how long it then takes to drain. */
  holdMs: number;
  drainMs: number;
  /** How long a healed part is marked. */
  healMs: number;
  /** From this share of the maximum down it is dangerous. */
  dangerAt: number;
  pulseHz: number;
  reducedMotion: boolean;
}

/** Shares of the maximum from 0 to 1. Draw the trail first, the fill over it, and the healed part from `gain` to `fill` on top. */
export interface HealthFrame {
  /** False when the game gave no health or no maximum above zero. Then there is nothing to fill: write `text` instead. */
  known: boolean;
  current: number | null;
  max: number | null;
  fill: number;
  trail: number;
  gain: number;
  empty: boolean;
  danger: boolean;
  /** How strongly to mark the danger, from 0 to 1. Steady for somebody who wants less motion. */
  glow: number;
  text: string;
}

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
/** Somebody with a little left is not dead, so it is never written as nothing. */
const written = (value: number): string => String(Math.ceil(Math.round(value * 1000) / 1000));

/** The style is read at every step, so `view.style.reducedMotion = true` works at once. */
export function createHealthView(given: HealthStyle) {
  const style: HealthStyle = { ...given };
  let hp: number | null = null, max: number | null = null, from = 0, since = 0, gainFrom = 0, gainSince = 0, gaining = false;

  /** Health that the lagging part still shows. */
  const lag = (nowMs: number): number => {
    if (hp === null || from <= hp) return hp ?? 0;
    const waited = nowMs - since - style.holdMs;
    if (waited < 0) return from;
    return waited >= style.drainMs ? hp : hp + (from - hp) * (1 - waited / style.drainMs) ** 2;
  };
  const marked = (nowMs: number): boolean => gaining && nowMs - gainSince < style.healMs;

  return {
    style,
    /** Telling the same again changes nothing, so a game may do it in every frame. A new maximum alone is no loss. */
    set(current: number | null | undefined, maximum: number | null | undefined, nowMs: number): void {
      max = real(maximum) && maximum > 0 ? maximum : null;
      if (!real(current)) { hp = null; gaining = false; return; }
      const next = Math.max(0, current);
      if (hp === null) { hp = from = next; gaining = false; return; }
      if (next === hp) return;
      const behind = lag(nowMs);
      if (next < hp) {
        // Hit again while the last loss still stands: it waits anew, from the same start.
        from = behind; since = nowMs; gaining = false;
      } else {
        gainFrom = marked(nowMs) ? gainFrom : hp; gainSince = nowMs; gaining = true;
        if (behind <= next) from = next;
        else if (nowMs - since >= style.holdMs) { from = behind; since = nowMs - style.holdMs; }
      }
      hp = next;
    },
    /** Asking changes nothing, so asking twice at one moment gives the same. */
    sample(nowMs: number): HealthFrame {
      const share = (value: number) => max === null ? 0 : Math.min(1, value / max);
      if (hp === null || max === null) return { known: false, current: hp, max, fill: 0, trail: 0, gain: 0, empty: hp === 0, danger: false, glow: 0, text: hp === null ? '–' : written(hp) };
      const fill = share(hp), danger = hp > 0 && fill <= style.dangerAt;
      return {
        known: true, current: hp, max, fill, trail: style.trail ? Math.max(fill, share(lag(nowMs))) : fill, gain: marked(nowMs) ? Math.min(fill, share(gainFrom)) : fill, empty: hp === 0, danger,
        glow: !danger ? 0 : style.reducedMotion ? 1 : 0.5 + 0.5 * Math.cos(nowMs / 1000 * style.pulseHz * 2 * Math.PI), text: `${written(hp)} / ${written(max)}`,
      };
    },
    /** For a new round or another body: the next `set` starts without a trail. */
    reset(): void { hp = max = null; from = since = 0; gaining = false; },
  };
}
export type HealthView = ReturnType<typeof createHealthView>;

/** One socket: how much of its heart is there, and how much of it was lost a moment ago. In halves. */
export interface HeartSocket { full: number; leaving: number }

/** Hearts for a small maximum. Every socket stays, also an empty one, and somebody alive always has half a heart. */
export function heartSockets(frame: HealthFrame, perHeart = 2): HeartSocket[] {
  if (!frame.known || frame.max === null || frame.current === null || !(perHeart > 0)) return [];
  const { max } = frame, part = (health: number, i: number) => Math.ceil(Math.round(Math.max(0, Math.min(1, health / perHeart - i)) * 2e6) / 1e6) / 2;
  return Array.from({ length: Math.min(40, Math.ceil(max / perHeart)) }, (_, i) => {
    const full = part(Math.min(max, frame.current!), i);
    return { full, leaving: Math.max(0, part(frame.trail * max, i) - full) };
  });
}

// ---- Phaser 3

/** The parts of a Phaser scene that are used here, so that this file needs no import. */
interface Point { x: number; y: number }
interface Item { setVisible(on: boolean): unknown; destroy(): void }
interface Words extends Item { setText(words: string): unknown; setOrigin(x: number, y: number): unknown }
interface Paint extends Item {
  clear(): unknown; fillStyle(colour: number, alpha?: number): unknown; fillRect(x: number, y: number, width: number, height: number): unknown;
  lineStyle(width: number, colour: number, alpha?: number): unknown; strokeRect(x: number, y: number, width: number, height: number): unknown;
  fillPoints(points: Point[], closeShape?: boolean, closePath?: boolean): unknown; strokePoints(points: Point[], closeShape?: boolean, closePath?: boolean): unknown;
}
interface Image extends Item {
  width: number; height: number;
  setTexture(key: string, frame?: string | number): unknown; setOrigin(x: number, y: number): unknown; setPosition(x: number, y: number): unknown; setScale(x: number, y: number): unknown;
  setCrop(x?: number, y?: number, width?: number, height?: number): unknown; setTintFill(colour: number): unknown; setAlpha(alpha: number): unknown;
}
interface Box extends Item { add(children: any[]): unknown; setPosition(x: number, y: number): unknown; setScale(x: number, y: number): unknown; setDepth(depth: number): unknown; setScrollFactor(x: number, y: number): unknown }
interface Scene {
  add: { container(x: number, y: number): Box; graphics(): Paint; image(x: number, y: number, key: string, frame?: string | number): Image; text(x: number, y: number, words: string, style: object): Words };
  textures: { exists(key: string): boolean };
  cameras: { main: { width: number; height: number; zoomX: number; zoomY: number; originX: number; originY: number } };
  time: { timeScale: number; paused: boolean };
  events: { on(event: string, then: (...given: any[]) => void): unknown; off(event: string, then: (...given: any[]) => void): unknown };
}

/** A texture of the game, or one frame of it. */
export type HealthPicture = string | { key: string; frame: string | number };
/** As `'#rrggbb'` or `0xrrggbb`. Let `trail` and `empty` differ clearly from `fill`, or what was lost is taken for what is left. */
export type HealthColours = Partial<Record<'fill' | 'trail' | 'gain' | 'empty' | 'edge' | 'danger' | 'text', string | number>>;
interface PhaserHealthOptions {
  /** Read at every step, so a game that changes the size of its window only changes them here. */
  x: number; y: number;
  colours?: HealthColours | undefined;
  /** The game's own time in milliseconds. Left out, it is the time of the scene, which stands still while that is paused. */
  clock?: (() => number) | undefined;
  /** The player's wish for less motion, asked at every step. */
  reducedMotion?: (() => boolean) | undefined;
  depth?: number | undefined;
  /** Phaser's text style for the words. */
  text?: object | undefined;
}
/** `x` and `y` are the middle of the bar. */
export interface PhaserHealthBarOptions extends PhaserHealthOptions {
  width: number; height: number;
  /** In the window instead of the world: it stays where it is when the camera moves or zooms. */
  fixed?: boolean | undefined;
  /** Where somebody is now. `x` and `y` then count from there. Null hides the bar. */
  follow?: (() => Point | null | undefined) | undefined;
  /** The fill is cut off on the right and never squeezed. A `track` may be larger, as a painted frame is, and grows with the fill. Without `trail` or `gain` the shape of the fill is used in their colour. */
  art?: { fill: HealthPicture; track?: HealthPicture; trail?: HealthPicture; gain?: HealthPicture } | undefined;
}
/** `x` and `y` are the middle of the first heart, in the window. The others follow to the right. */
export interface PhaserHeartsOptions extends PhaserHealthOptions {
  size: number; gap?: number | undefined;
  /** `empty` is the socket. Without `half` the left half of `full` is shown. */
  art?: { full: HealthPicture; half?: HealthPicture; empty: HealthPicture } | undefined;
}

const hex = (colour: string | number): number => typeof colour === 'number' ? colour : parseInt(colour.replace('#', ''), 16);
const css = (colour: string | number): string => typeof colour === 'number' ? '#' + colour.toString(16).padStart(6, '0') : colour;
const PAINT = { fill: 0xe2504f, trail: 0xffd9a0, gain: 0x8ff0a4, empty: 0x3a2533, edge: 0x15131f, danger: 0xffffff, text: 0xfff6df };
const percent = (share: number): string => `${Math.round(share * 1000) / 10}%`;

/** What a bar and hearts have in common: the time, a place in the window or the world, the words, and the end. */
function healthView(scene: Scene, style: HealthStyle, options: PhaserHealthOptions, place: () => Point | null, window: boolean, paint: (frame: HealthFrame) => void) {
  const core = createHealthView(style), box = scene.add.container(0, 0), colours = { ...PAINT, ...options.colours };
  let sceneMs = 0, gone = false, words: Words | null = null;
  const clock = options.clock ?? (() => sceneMs);
  if (window) box.setScrollFactor(0, 0);
  box.setDepth(options.depth ?? (window ? 1000 : 800));

  function draw(): void {
    if (gone) return;
    if (options.reducedMotion) core.style.reducedMotion = style.reducedMotion || options.reducedMotion();
    const at = place();
    box.setVisible(at !== null);
    if (!at) return;
    const { width, height, zoomX, zoomY, originX, originY } = scene.cameras.main, midX = width * originX, midY = height * originY;
    // A camera that zooms would take a bar of the window along.
    if (window) { box.setPosition(midX + (at.x - midX) / zoomX, midY + (at.y - midY) / zoomY); box.setScale(1 / zoomX, 1 / zoomY); }
    else box.setPosition(Math.round(at.x), Math.round(at.y));
    paint(core.sample(clock()));
  }
  function destroy(): void {
    gone = true;
    scene.events.off('preupdate', tick);
    scene.events.off('postupdate', draw);
    scene.events.off('shutdown', destroy);
    scene.events.off('destroy', destroy);
    box.destroy();
  }
  const tick = (_time: number, delta: number): void => { if (!scene.time.paused) sceneMs += delta * scene.time.timeScale; };
  scene.events.on('preupdate', tick);
  scene.events.on('postupdate', draw);
  scene.events.on('shutdown', destroy);
  scene.events.on('destroy', destroy);

  return {
    box, colours,
    /** Made when there is something to write, because every text costs a canvas. */
    write(text: string | null, size: number, originX: number): void {
      if (!text) { words?.setVisible(false); return; }
      if (!words) {
        words = scene.add.text(0, 0, '', { fontFamily: 'Arial, sans-serif', fontStyle: '900', fontSize: size, color: css(colours.text), stroke: css(colours.edge), strokeThickness: Math.max(3, Math.round(size / 4)), ...options.text });
        words.setOrigin(originX, 0.5);
        box.add([words]);
      }
      words.setText(text);
      words.setVisible(true);
    },
    view: {
      style: core.style,
      /** What the owner of the health says now. A game may tell it in every frame. Shown at once, also while the scene is paused. */
      set(current: number | null | undefined, maximum: number | null | undefined): void { if (!gone) { core.set(current, maximum, clock()); draw(); } },
      /** For a new round or another body: the next `set` has no trail. */
      reset(): void { core.reset(); },
      destroy,
      /** For a field of `openpixoState()` or a test: what is shown now. */
      report(): string {
        const { known, text, fill, trail, danger } = core.sample(clock());
        return known ? `${text} fill ${percent(fill)} trail ${percent(trail)}${danger ? ' danger' : ''}` : `${text} without a maximum`;
      },
    },
  };
}
export type PhaserHealth = ReturnType<typeof healthView>['view'];

/** A picture of the game, or null when it is not loaded. Then the plain shape is drawn. */
function pictureOf(scene: Scene, picture: HealthPicture | undefined): [key: string, frame?: string | number] | null {
  if (picture === undefined) return null;
  const { key, frame } = typeof picture === 'string' ? { key: picture, frame: undefined } : picture;
  return !scene.textures.exists(key) ? null : frame === undefined ? [key] : [key, frame];
}

/**
 * In create(): `const bar = phaserHealthBar(this, this.cache.json.get('health-bar'), { x: 640, y: 40, width: 400, height: 18, fixed: true })`,
 * and whenever the health changes, or in every step: `bar.set(hp, maxHp)`. It draws, pauses and ends with the scene.
 */
export function phaserHealthBar(scene: Scene, style: HealthStyle, options: PhaserHealthBarOptions): PhaserHealth {
  const { art, fixed = false, follow } = options, width = Math.round(options.width), height = Math.round(options.height), left = -Math.round(width / 2), top = -Math.round(height / 2), rim = height >= 12 ? 3 : 2;
  const common = healthView(scene, style, options, () => {
    const from = follow ? follow() : { x: 0, y: 0 };
    return from ? { x: from.x + options.x, y: from.y + options.y } : null;
  }, fixed, paint);
  const { box, colours } = common, ground = scene.add.graphics(), alarm = scene.add.graphics(), filled = pictureOf(scene, art?.fill), framed = pictureOf(scene, art?.track);
  /** Whole pixels, or the edge shimmers. Something left is never nothing, and something lost is never a full bar. */
  const wide = (share: number): number => share <= 0 ? 0 : share >= 1 ? width : Math.max(1, Math.min(width - 1, Math.round(width * share)));
  const layer = (picture: HealthPicture | undefined, colour?: string | number): Image | null => {
    const own = pictureOf(scene, picture), from = own ?? filled;
    if (!from) return null;
    const image = scene.add.image(left, 0, ...from);
    image.setOrigin(0, 0.5);
    image.setScale(width / image.width, height / image.height);
    if (!own && colour !== undefined) image.setTintFill(hex(colour));
    return image;
  };
  const track = framed && scene.add.image(0, 0, ...framed), layers = { trail: layer(art?.trail, colours.trail), fill: layer(art?.fill), gain: layer(art?.gain, colours.gain) };
  if (track && layers.fill) track.setScale(width / layers.fill.width, height / layers.fill.height);
  // From the back to the front.
  box.add([ground, track, layers.trail, layers.fill, layers.gain, alarm].filter(one => one !== null));
  let shown = '';

  /** From one place of the bar to another, in pixels. */
  function part(name: 'trail' | 'fill' | 'gain', from: number, to: number): void {
    const image = layers[name];
    if (!image) { if (to > from) { ground.fillStyle(hex(colours[name])); ground.fillRect(left + from, top, to - from, height); } return; }
    image.setVisible(to > from);
    const one = image.width / width;
    if (to > from) image.setCrop(from * one, 0, (to - from) * one, image.height);
  }
  function paint(frame: HealthFrame): void {
    const fill = wide(frame.fill), trail = Math.max(fill, wide(frame.trail)), gain = Math.min(fill, wide(frame.gain)), glow = frame.danger ? Math.round(frame.glow * 20) / 20 : -1;
    common.write(options.text || !frame.known ? frame.text : null, Math.max(12, Math.min(28, height)), 0.5);
    const now = [fill, trail, gain, glow].join();
    if (now === shown) return;
    shown = now;
    ground.clear();
    if (!track) {
      ground.fillStyle(hex(colours.edge));
      ground.fillRect(left - rim, top - rim, width + 2 * rim, height + 2 * rim);
      ground.fillStyle(hex(colours.empty));
      ground.fillRect(left, top, width, height);
    }
    part('trail', 0, trail);
    part('fill', 0, fill);
    part('gain', gain, fill);
    alarm.clear();
    if (glow < 0) return;
    // An outline, because a colour alone does not reach everybody.
    alarm.lineStyle(2, hex(colours.danger), 0.3 + 0.7 * glow);
    alarm.strokeRect(left - rim - 1, top - rim - 1, width + 2 * rim + 2, height + 2 * rim + 2);
  }
  return common.view;
}

/** The outline of a heart around the middle, or its left half. */
const heart = (size: number, half: boolean): Point[] => Array.from({ length: 29 }, (_, i) => {
  const turn = Math.PI * (half ? 1 + i / 28 : i / 14);
  return { x: size / 2 * Math.sin(turn) ** 3, y: -size / 32 * (13 * Math.cos(turn) - 5 * Math.cos(2 * turn) - 2 * Math.cos(3 * turn) - Math.cos(4 * turn) + 2.5) };
});

/** In create(): `const hearts = phaserHearts(this, this.cache.json.get('hearts'), { x: 40, y: 40, size: 32 })`, then `hearts.set(hp, maxHp)` as with a bar. */
export function phaserHearts(scene: Scene, style: HealthStyle & { perHeart: number }, options: PhaserHeartsOptions): PhaserHealth {
  const { size, gap = Math.round(size * 0.2), art } = options, common = healthView(scene, style, options, () => options, true, paint), { box, colours } = common;
  const full = pictureOf(scene, art?.full), empty = pictureOf(scene, art?.empty), halved = pictureOf(scene, art?.half), ground = scene.add.graphics();
  const whole = heart(size, false), left = heart(size, true);
  /** For each socket, from the back to the front: the alarm around it, the socket, what was lost, what was healed, what is left. */
  const sockets: { alarm: Image; lost: Image; healed: Image; kept: Image; all: Image[] }[] = [];
  let shown = '';
  box.add([ground]);

  function socket(i: number) {
    const made = (key: NonNullable<typeof full>, tint?: string | number): Image => {
      const image = scene.add.image(i * (size + gap), 0, ...key);
      image.setScale(size / image.height, size / image.height);
      if (tint !== undefined) image.setTintFill(hex(tint));
      return image;
    };
    const alarm = made(empty!, colours.danger), all = [alarm, made(empty!), made(full!, colours.trail), made(full!, colours.gain), made(full!)];
    alarm.setScale((size + 8) / alarm.height, (size + 8) / alarm.height);
    box.add(all);
    return sockets[i] = { alarm, lost: all[2]!, healed: all[3]!, kept: all[4]!, all };
  }
  function put(image: Image, share: number): void {
    image.setVisible(share > 0);
    if (share <= 0) return;
    image.setTexture(...(share < 1 && halved ? halved : full!));
    if (share < 1 && !halved) image.setCrop(0, 0, image.width / 2, image.height); else image.setCrop();
  }
  function paint(frame: HealthFrame): void {
    const { perHeart } = style, now = heartSockets(frame, perHeart), glow = frame.danger ? Math.round(frame.glow * 20) / 20 : -1;
    // What was there before the healing that is still marked.
    const before = frame.gain < frame.fill ? heartSockets({ ...frame, current: frame.gain * frame.max!, trail: frame.gain }, perHeart) : now;
    common.write(frame.known ? null : frame.text, Math.max(12, Math.round(size * 0.8)), 0.5);
    const next = JSON.stringify([now, before, glow]);
    if (next === shown) return;
    shown = next;
    ground.clear();
    for (const { all } of sockets.slice(now.length)) for (const image of all) image.setVisible(false);
    now.forEach(({ full: is, leaving }, i) => {
      const kept = Math.min(is, before[i]!.full);
      if (full && empty) {
        const one = sockets[i] ?? socket(i);
        for (const image of one.all) image.setVisible(true);
        one.alarm.setVisible(glow >= 0);
        one.alarm.setAlpha(0.3 + 0.7 * Math.max(0, glow));
        put(one.lost, is + leaving); put(one.healed, is); put(one.kept, kept);
        return;
      }
      const at = (points: Point[]) => points.map(({ x, y }) => ({ x: x + i * (size + gap), y })), edge = Math.max(3, Math.round(size * 0.14));
      const line = (width: number, colour: string | number, alpha: number) => { ground.lineStyle(width, hex(colour), alpha); ground.strokePoints(at(whole), true, true); };
      if (glow >= 0) line(edge + 5, colours.danger, 0.3 + 0.7 * glow);
      line(edge, colours.edge, 1);
      for (const [share, colour] of [[1, colours.empty], [is + leaving, colours.trail], [is, colours.gain], [kept, colours.fill]] as const) {
        if (share <= 0) continue;
        ground.fillStyle(hex(colour));
        ground.fillPoints(at(share < 1 ? left : whole), true, true);
      }
    });
  }
  return common.view;
}
