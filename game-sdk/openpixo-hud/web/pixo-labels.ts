// SPDX-License-Identifier: Apache-2.0
/**
 * Numbers that say what a hit did. The game tells each hit once, with the health before and after it, and asks at any moment
 * of its own time what stands on the screen. Nothing in here changes the game, reads a clock or draws lots, so a fight runs
 * the same with the numbers and without them.
 *
 * `createCombatLabels` belongs to no renderer. `phaserLabels` below draws it in Phaser 3.
 */

export type HitKind = 'normal' | 'critical' | 'heal';
/** What the number means to the player. `raw` and `shield-lost` need the fields of the same name in every hit. */
export type LabelShows = 'hp-lost' | 'raw' | 'shield-lost';

/** One accepted hit: after armour, immunity and everything else that the game decides. */
export interface Hit {
  /** The same hit told twice is shown once. */
  id: string;
  target: string;
  /** The game's own time. It stands still while the game is paused. */
  atMs: number;
  kind: HitKind;
  hpBefore: number;
  hpAfter: number;
  /** What the blow was worth before armour. Only for a game that shows that. */
  raw?: number;
  shieldBefore?: number;
  shieldAfter?: number;
}

export interface LabelStyle {
  shows: LabelShows;
  /** Hits of one kind on one target within this time of the first become one number. 0 keeps every hit by itself. */
  mergeMs: number;
  lifetimeMs: number;
  /** When there would be more, the oldest number that is not critical goes first. 0 shows none. */
  maxVisible: number;
  risePx: number;
  /** How far numbers on one target stand apart. */
  spreadPx: number;
  popMs: number;
  popScale: number;
  criticalScale: number;
  /** From here on 12300 is written as 12.3K. */
  compactFrom: number;
  reducedMotion: boolean;
}

/** One number as it stands now. `x` and `y` are pixels from the place of the hit, up is negative. */
export interface LabelFrame {
  key: number;
  target: string;
  kind: HitKind;
  /** The exact sum. `text` is what is written. */
  amount: number;
  text: string;
  /** The hits in it, the latest 32 at most, and how many there were. */
  hits: readonly string[];
  count: number;
  atMs: number;
  ageMs: number;
  x: number;
  y: number;
  scale: number;
  alpha: number;
}

/** `repeated`: told before. `nothing`: it cost nothing. `unknown`: the hit does not say what the number should show. */
export type Told = 'shown' | 'merged' | 'repeated' | 'nothing' | 'unknown';

/** Hits that are remembered, so that one told twice is not shown twice. */
const REMEMBERED = 512, HITS = 32;
/** Numbers on one target take turns: in the middle, right, left, further right, further left. */
const PLACES = [0, 1, -1, 2, -2];
/** The part of its life in which a number rises, and the part after which it fades. */
const RISES = 0.6, FADES = 2 / 3;
/** What is left of the way up for somebody who wants less motion. */
const CALM = 0.3;

const known = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const out = (part: number): number => 1 - (1 - Math.max(0, Math.min(1, part))) ** 3;
const less = (before: number | undefined, after: number | undefined): number | null => known(before) && known(after) ? Math.max(0, before) - Math.max(0, after) : null;

/** What the number of this hit says, or null when the hit does not tell. More than the target had left is never lost. */
export function amountOf(hit: Hit, shows: LabelShows): number | null {
  if (hit.kind === 'heal') return less(hit.hpAfter, hit.hpBefore);
  if (shows === 'raw') return known(hit.raw) ? hit.raw : null;
  return shows === 'shield-lost' ? less(hit.shieldBefore, hit.shieldAfter) : less(hit.hpBefore, hit.hpAfter);
}

export function formatAmount(amount: number, compactFrom = 10_000): string {
  const tenth = (value: number) => Math.round(value * 10) / 10;
  if (amount < 10) return tenth(amount) > 0 ? String(tenth(amount)) : '<0.1';
  if (Math.round(amount) < Math.max(1000, compactFrom)) return String(Math.round(amount));
  for (const [size, unit] of [[1e3, 'K'], [1e6, 'M']] as const) if (tenth(amount / size) < 1000) return tenth(amount / size) + unit;
  return tenth(amount / 1e9) + 'B';
}

interface Label { key: number; target: string; kind: HitKind; amount: number; hits: string[]; count: number; atMs: number; place: number }

/** The style is read at every step, so `labels.style.reducedMotion = true` works at once. */
export function createCombatLabels(given: LabelStyle) {
  const style: LabelStyle = { ...given }, remembered = new Set<string>();
  let live: Label[] = [], made = 0, peak = 0, dropped = 0, lost = 0, healed = 0, last: Label | null = null;

  function push(hit: Hit): Told {
    const amount = amountOf(hit, style.shows);
    if (amount === null || !known(hit.atMs)) return 'unknown';
    if (remembered.has(hit.id)) return 'repeated';
    remembered.add(hit.id);
    if (remembered.size > REMEMBERED) remembered.delete(remembered.values().next().value!);
    if (amount <= 0 || style.maxVisible < 1) return 'nothing';
    if (hit.kind === 'heal') healed += amount; else lost += amount;
    live = live.filter(label => hit.atMs - label.atMs < style.lifetimeMs);

    const open = live.filter(label => label.target === hit.target && label.kind === hit.kind && hit.atMs >= label.atMs && hit.atMs - label.atMs < style.mergeMs).at(-1);
    if (open) {
      open.amount += amount;
      open.count++;
      open.hits.push(hit.id);
      if (open.hits.length > HITS) open.hits.shift();
      last = open;
      return 'merged';
    }
    // The list is in the order they came, so of two from the same moment the one told first is the older.
    while (live.length >= style.maxVisible) {
      const ordinary = live.findIndex(label => label.kind !== 'critical');
      live.splice(Math.max(0, ordinary), 1);
      dropped++;
    }
    const taken = new Set(live.filter(label => label.target === hit.target).map(label => label.place)), free = PLACES.findIndex((_, i) => !taken.has(i));
    last = { key: ++made, target: hit.target, kind: hit.kind, amount, hits: [hit.id], count: 1, atMs: hit.atMs, place: free < 0 ? made % PLACES.length : free };
    live.push(last);
    peak = Math.max(peak, live.length);
    return 'shown';
  }

  /** What stands there at this moment, the oldest first. Asking changes nothing, so asking twice gives the same. */
  function sample(nowMs: number): LabelFrame[] {
    const { lifetimeMs, popMs, popScale, reducedMotion } = style;
    return live.filter(label => nowMs >= label.atMs && nowMs - label.atMs < lifetimeMs).map(({ key, target, kind, amount, hits, count, atMs, place }) => {
      const ageMs = nowMs - atMs, size = kind === 'critical' ? style.criticalScale : 1, popped = popMs > 0 && !reducedMotion ? 1 + (popScale - 1) * (1 - out(ageMs / popMs)) : 1;
      return {
        key, target, kind, amount, text: (kind === 'heal' ? '+' : '') + formatAmount(amount, style.compactFrom), hits: [...hits], count, atMs, ageMs,
        x: PLACES[place]! * style.spreadPx,
        y: 0 - style.risePx * (reducedMotion ? CALM : 1) * out(ageMs / (lifetimeMs * RISES)),
        scale: size * popped,
        alpha: Math.min(1, (1 - ageMs / lifetimeMs) / (1 - FADES)),
      };
    });
  }

  return {
    style,
    push,
    sample,
    /** For a new round: nothing of the old one is shown, and its hits may come again. */
    reset(): void {
      live = []; remembered.clear(); last = null;
      peak = dropped = lost = healed = 0;
    },
    /** What was told and shown since the last `reset`. */
    counts(nowMs: number) {
      return { active: sample(nowMs).length, most: style.maxVisible, peak, dropped, lost, healed, last: last && { target: last.target, amount: last.amount, count: last.count } };
    },
  };
}
export type CombatLabels = ReturnType<typeof createCombatLabels>;

// ---- Phaser 3

/** The parts of a Phaser scene that are used here, so that this file needs no import. */
interface Text {
  active: boolean; width: number; height: number; style: { fontSize: string | number; strokeThickness: number };
  setText(words: string): unknown; setStyle(style: object): unknown; setColor(colour: string): unknown; setOrigin(x: number, y: number): unknown;
  setPosition(x: number, y: number): unknown; setScale(x: number, y: number): unknown; setAlpha(alpha: number): unknown; setDepth(depth: number): unknown; setVisible(on: boolean): unknown; destroy(): void;
}
interface Scene {
  add: { text(x: number, y: number, words: string, style: object): Text };
  cameras: { main: { scrollX: number; scrollY: number; width: number; height: number; zoomX: number; zoomY: number; originX: number; originY: number } };
  time: { timeScale: number; paused: boolean };
  events: { on(event: string, then: (...given: any[]) => void): unknown; off(event: string, then: (...given: any[]) => void): unknown };
}

/** As a game tells it. Without `atMs` it happened just now. */
export type ToldHit = Omit<Hit, 'atMs'> & { atMs?: number | undefined };
export interface PhaserLabelOptions {
  /** Where the number of a target belongs in the world, such as its head. It is asked when a number appears. Null when the target is gone, then its last place counts. */
  at: (target: string) => { x: number; y: number } | null | undefined;
  /** The game's own time in milliseconds. Left out, it is the time of the scene, which stands still while that is paused. */
  clock?: (() => number) | undefined;
  /** The player's wish for less motion, asked at every step. */
  reducedMotion?: (() => boolean) | undefined;
  /** Phaser's text style: the game's own typeface and size. A critical number is `criticalScale` times as big. */
  text?: object | undefined;
  /** As `'#rrggbb'` or `0xrrggbb`. */
  colours?: Partial<Record<HitKind | 'outline', string | number>> | undefined;
  /** Critical numbers stand a little above it, so that a flurry does not cover them. */
  depth?: number | undefined;
}
interface Drawn { text: Text; kind: HitKind | null; size: number }

const css = (colour: string | number): string => typeof colour === 'number' ? '#' + colour.toString(16).padStart(6, '0') : colour;
/** Somebody this far outside of the view, as a part of it, still gets his number at its edge. Farther away nobody asks for it. */
const BESIDE = 1 / 8;

/**
 * In create(): `const numbers = phaserLabels(this, this.cache.json.get('damage-numbers'), { at: id => heads.get(id) ?? null })`, and where a
 * hit was accepted, once: `numbers.push({ id, target, kind: 'normal', hpBefore, hpAfter })`. It draws, pauses and ends with the scene.
 * The numbers stand in the world and keep their size on the screen when the camera zooms.
 */
export function phaserLabels(scene: Scene, style: LabelStyle, options: PhaserLabelOptions) {
  const core = createCombatLabels(style), { at, depth = 900 } = options, ink = { normal: '#fff6df', critical: '#ffc145', heal: '#8ff0a4', outline: '#15131f', ...options.colours };
  const look = { fontFamily: 'Arial, sans-serif', fontStyle: '900', fontSize: 24, stroke: css(ink.outline), strokeThickness: 5, padding: { x: 2, y: 2 }, ...options.text };
  const labels = new Map<number, { x: number; y: number; atMs: number; drawn?: Drawn; moved?: true }>(), places = new Map<string, { x: number; y: number }>();
  let free: Drawn[] = [], moved = 0, sceneMs = 0, gone = false;
  const clock = options.clock ?? (() => sceneMs);

  /** One that is free, rather of the same kind: another size has to be measured anew. There are never more than numbers at once. */
  function take(kind: HitKind): Drawn {
    free = free.filter(one => one.text.active);
    const [one = { text: scene.add.text(0, 0, '', look), kind: null, size: 1 }] = free.splice(Math.max(0, free.findIndex(other => other.kind === kind)), 1);
    if (one.kind === kind) return one;
    // Written in its own size and not blown up, so that a big number is as sharp as a small one.
    const size = kind === 'critical' ? core.style.criticalScale : 1, { fontSize, strokeThickness } = one.text.style;
    if (size === one.size) one.text.setColor(css(ink[kind]));
    else one.text.setStyle({ color: css(ink[kind]), fontSize: `${parseFloat(String(fontSize)) / one.size * size}px`, strokeThickness: strokeThickness / one.size * size });
    one.text.setOrigin(0.5, 1);
    one.text.setDepth(kind === 'critical' ? depth + 0.5 : depth);
    return Object.assign(one, { kind, size });
  }
  function putAway({ drawn }: { drawn?: Drawn }): void {
    if (!drawn?.text.active) return;
    drawn.text.setVisible(false);
    free.push(drawn);
  }

  function draw(): void {
    if (options.reducedMotion) core.style.reducedMotion = style.reducedMotion || options.reducedMotion();
    if (!labels.size) return;
    const nowMs = clock(), frames = core.sample(nowMs), standing = new Set(frames.map(frame => frame.key));
    for (const [key, label] of labels) if (!standing.has(key) && label.atMs <= nowMs) { labels.delete(key); putAway(label); }
    const { scrollX, scrollY, width, height, zoomX, zoomY, originX, originY } = scene.cameras.main, kx = 1 / zoomX, ky = 1 / zoomY;
    const left = scrollX + width * originX * (1 - kx), right = left + width * kx, top = scrollY + height * originY * (1 - ky), bottom = top + height * ky;
    for (const frame of frames) {
      const label = labels.get(frame.key);
      if (!label) continue;
      if (!label.drawn?.text.active) { label.drawn = take(frame.kind); label.drawn.text.setVisible(true); }
      const { text, size } = label.drawn, scale = frame.scale / size;
      text.setText(frame.text);
      let x = label.x + frame.x * kx, y = label.y + frame.y * ky;
      const half = text.width * scale * kx / 2, high = text.height * scale * ky, farX = width * kx * BESIDE, farY = height * ky * BESIDE;
      if (label.x > left - farX && label.x < right + farX && label.y > top - farY && label.y < bottom + farY) {
        const gap = core.style.spreadPx * kx, turn = gap ? Math.round(frame.x * kx / gap) : 0, middle = Math.max(left + half, Math.min(right - half, label.x));
        // Beside an edge all of them line up inwards. Only pushed back, they would lie on one another there.
        const inwards = middle - 2 * gap < left + half ? 1 : middle + 2 * gap > right - half ? -1 : 0;
        const wantedX = x, wantedY = y;
        x = Math.max(left + half, Math.min(right - half, inwards ? middle + inwards * gap * (turn > 0 ? 2 * turn - 1 : -2 * turn) : x));
        y = Math.max(top + high, Math.min(bottom, y));
        if (!label.moved && Math.abs(x - wantedX) + Math.abs(y - wantedY) > kx / 2) { label.moved = true; moved++; }
      }
      text.setPosition(x, y);
      text.setScale(scale * kx, scale * ky);
      text.setAlpha(frame.alpha);
    }
  }
  function clear(): void { for (const label of labels.values()) putAway(label); labels.clear(); places.clear(); moved = 0; }
  function destroy(): void {
    scene.events.off('preupdate', tick);
    scene.events.off('postupdate', draw);
    scene.events.off('shutdown', destroy);
    scene.events.off('destroy', destroy);
    clear();
    core.reset();
    for (const { text } of free) text.destroy();
    free = [];
    gone = true;
  }
  const tick = (_time: number, delta: number): void => { if (!scene.time.paused) sceneMs += delta * scene.time.timeScale; };
  // The time goes on before the game's own step and the numbers are drawn after it, so that a hit shows in the picture it happened in.
  scene.events.on('preupdate', tick);
  scene.events.on('postupdate', draw);
  scene.events.on('shutdown', destroy);
  scene.events.on('destroy', destroy);

  return {
    style: core.style,
    /** Once for each hit, from where the game accepted it. Nothing of it is read back. */
    push(hit: ToldHit): Told {
      if (gone) return 'nothing';
      const atMs = hit.atMs ?? clock(), told = core.push({ ...hit, atMs });
      if (told !== 'shown' && told !== 'merged') return told;
      const place = at(hit.target) ?? places.get(hit.target);
      if (!place) return told;
      places.delete(hit.target);
      places.set(hit.target, { x: place.x, y: place.y });
      if (places.size > REMEMBERED) places.delete(places.keys().next().value!);
      if (told === 'shown') labels.set(core.sample(atMs).at(-1)!.key, { x: place.x, y: place.y, atMs });
      return told;
    },
    /** For a new round in the same scene. A scene that starts again makes new ones. */
    reset(): void { clear(); core.reset(); },
    destroy,
    /** For a field of `openpixoState()`, so that a playtest can say what was shown. */
    report(): string {
      const { active, most, peak, dropped, lost, healed } = core.counts(clock()), tenth = (value: number) => Math.round(value * 10) / 10;
      const head = `active ${active}/${most} peak ${peak} dropped ${dropped} moved ${moved}`, whole = `${head} lost ${tenth(lost)} healed ${tenth(healed)}`;
      return whole.length > 80 ? head : whole;
    },
  };
}
export type PhaserLabels = ReturnType<typeof phaserLabels>;
