import { gameBlindRoundText, checkedGameBlindRound, type GameBlindRound } from './game-blind-players.js';
import { checkedGameHeardReport, gameHeardLines, type GameHeardReport } from './game-heard.js';
import { GAME_HIDDEN, gameHiddenLines, gameHiddenOf, isGameHidden, isGameHiddenMoment, type GameHidden, type GameHiddenMoment } from './game-hidden.js';
import { GAME_WATCH_FLAGS, GAME_WATCH_MASK } from './game-watch-page.js';

/**
 * Watches a fast playtest from outside, and says where a round looks different from what counts in it.
 *
 * In the test round of 2026-12-29 a ball flew through the edge of a bomb that was drawn twice as big as it counted,
 * a sword struck sparks without costing the boss anything, and thirteen of fifteen clicks on an enemy's body did
 * nothing. The agents' own test players saw none of it: they knew the true places from the state. This looks at
 * the drawn pictures, at the input and at what the state tells anyway, and it only reports. It never fails a check,
 * because a rug may be walked over and a ghost may be flown through.
 *
 * The notes come from `game-watch-page.ts` in a web game and from the daemon's `playtest-godot-watch.ts` in Godot.
 */

/** Two kinds of pictures that answer each other at times, and at times do not although they clearly overlap. */
export interface GameWatchTouch {
  mover: string; other: string;
  /** How often they clearly overlapped, how often nothing came of it, and what comes of it otherwise. All 0 when that was fine. */
  times: number; unanswered: number; answers: string[];
  /** How often it bounced off, and how many pixels of the window the two pictures then lay in one another. */
  bounces: number; inside: number;
  /** The thin side of the smaller picture, to compare with. */
  size: number;
}
/** What a figure does while it lies on another, and that the health which usually falls then never did. */
export interface GameWatchBlow {
  figure: string;
  /** What the other one showed then. */
  other: string;
  times: number; field: string;
  /** How often that health fell, and of how many, when the other one showed something else. */
  elsewhere: [number, number];
  /** Something flashed up there, as if it had hurt. */
  sparks?: boolean;
}
/** Input after which nothing changed that did not change by itself. */
export interface GameWatchDead { on: string; times: number; dead: number }
/** A number that popped up beside the health it announced. */
export interface GameWatchNumber { field: string; times: number; wrong: number; shown: number; took: number; atMs: number }
/** A figure that keeps one picture while it acts. */
export interface GameWatchStiff { figure: string; times: number; pictures: number; ms: number }
/** A blow that already lies on the other one, and only later costs it anything. */
export interface GameWatchLate { figure: string; field: string; times: number; late: number; ms: number }
/** What still bounced about when it was taken away, always at the same age: a clock removed it, nothing in the play did. */
export interface GameWatchClocked { what: string; times: number; of: number; ms: number; x: number; y: number }
export interface GameWatchReport {
  /** How many moments were looked at. Without pictures that can be told apart there are none. */
  looks: number;
  touches: GameWatchTouch[];
  blows: GameWatchBlow[];
  clicks: GameWatchDead[];
  presses: GameWatchDead[];
  numbers: GameWatchNumber[];
  stiff: GameWatchStiff[];
  late: GameWatchLate[];
  /** What a player could not see the hero behind, the worst first (`game-hidden.ts`). */
  hidden?: GameHidden[];
  /** Left out when there are none. */
  clocked?: GameWatchClocked[];
  /** How one of the built-in players got on. */
  round?: GameBlindRound;
  /** What a player hears (`game-heard.ts`). */
  heard?: GameHeardReport;
}

export const GAME_WATCH_LIMITS = { bytes: 24 * 1024 * 1024, each: 5, name: 80, answers: 4 } as const;

type Place = [number, number, number, number, number, number];
type Point = [number, number];
interface Picture { name: string; kind: string; mask: Uint8Array | null; flags: number; points: Point[] }
interface Group { inside: number; name: string; count: number }
interface Kind { alive: number; way: number; changed: number; gone: number; turned: number; size: number; things: Set<number>; animated: boolean }
interface Thing {
  id: number; pic: Picture; layer: number; group: number; at: Place; alpha: number; tint: number; look: number; words?: string;
  /** The outermost group that holds only a few things, or itself. */
  figure: number; born: number; gone: number; x: number; y: number; vx: number; vy: number; fast: number;
  turned: number[]; hops: number; turnWay: Point; changed: number[]; flashed: number[]; stirred: number; posed: number; oldKind: string;
  box: [number, number, number, number]; solid?: Solid | undefined; before?: Solid | undefined;
  /** Where it last stood still. */
  rest?: Point;
}
/** What was solid at one look. A game that hides a peg in the frame it is hit would otherwise leave nothing to have bounced off. */
interface Solid { thing: Thing; pic: Picture; at: Place; box: Thing['box'] }
interface Touch { a: Thing; b: Thing; kindA: string; kindB: string; start: number; last: number; most: number; atTurn: number; shoved: boolean; thin: number; told: boolean; young: boolean }
interface Told { events: string[]; a: number; elsewhere?: boolean; b: number; start: number; after: number; before: number; deep: number; atTurn: number; thin: number; span: number }
/** One picture run of a figure, such as one blow. */
interface Act { kind: string; picture: string; start: number; end: number; pictures: number; still: number; moved: boolean }
interface Figure { id: number; names: Set<string>; big: number; act: Act | null; acts: Act[]; stir: number }
interface Meeting { a: Thing; b: Thing; doing: string; other: string; otherDoing: string; start: number; end: number; falls: Set<string>; sparks: boolean }
/** A loss while somebody's blow lay on somebody: since when it did, and whether that one felt it. */
interface Hit { ms: number; field: string; figure: string; act: number; late: number; on: string; b: Thing; felt?: boolean }
interface Input { ms: number; kind: 'click' | 'press'; on: string; busy: boolean; things: Set<number>; fields: Set<string>; births: Set<string>; answered: boolean }

const N = GAME_WATCH_MASK, KEEP = 4500;
const ANSWERS = ['bounced', 'the other bounced', 'was gone', 'the other was gone', 'changed its picture', 'the other changed its picture', 'flashed', 'the other flashed', 'something appeared there', 'health fell'];
const [TURNED_A, TURNED_B, GONE_A, GONE_B, CHANGED_A, CHANGED_B, FLASH_A, FLASH_B, BORN, HEALTH] = ANSWERS.map((_, i) => 1 << i) as [number, number, number, number, number, number, number, number, number, number];
/** State fields that sink when something is hurt. A game may call them something of its own, so what is beside a "max" counts too. */
const HEALTHY = /(?:^|[._])(?:\w+_)?(?:hp|health|hearts?|lives|life|hull|integrity)$|(?:[a-z](?:Hp|Health|Hearts|Lives|Life))$/;
const BUSY = /(?:^|[._])(?:is_?)?(?:busy|animating|locked|transition(?:ing)?|paused)$/i;
/** Whole words only: a swing is no win, a soldier does not die and a snap is no nap. Whoever strikes on the run strikes. */
const does = (words: string): ((name: string) => boolean) => { const word = new RegExp(`(?<![a-z])(?:${words})+(?:s|d|n?ed|n?ing|t?ing)?(?![a-z])`); return name => { const plain = name.replace(/(?<=[a-z])(?=[A-Z])/g, ' ').toLowerCase(); return word.test(plain) && !STRIKES.test(plain); }; };
const STRIKES = /attack|slash|sw[iu]ng|str[iu]ke|blow(?!n)|punch|kick|sma(?:sh|ck)|slam|stab|shoot|cast|throw|combo|bite|claw|lunge|thrust|sweep/;
/** Not what a figure does, but what is done to it, or how it waits for the next round. */
const suffered = does('hurt|hit|stun|daze|dead|die|dying|death|down|defeat|victory|win|happy|cheer|sit|talk');
const resting = does('idle|walk|run|loco|move|stand|float|fly|flies|scuttle|breath|breathe|wait|sleep|nap');

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e9;
/** The name of a figure is the first word of its pictures: "knight-attack-2", "knight-walk". */
const FIRST = /^[^-_ .]{3,}(?=[-_ .])/u;
const family = (name: string): string => name.replace(/[-_ .]*\d+$/, '') || name;
const who = (name: string): string => FIRST.exec(name)?.[0] ?? family(name);
const grouped = <T>(list: T[], by: (one: T) => string): Map<string, T[]> => { const groups = new Map<string, T[]>(); for (const one of list) { const key = by(one), group = groups.get(key); if (group) group.push(one); else groups.set(key, [one]); } return groups; };
const said = (value: unknown): string => typeof value === 'string' ? value.slice(0, GAME_WATCH_LIMITS.name) : '';
const middle = (values: number[]): number => { const sorted = [...values].sort((a, b) => a - b); return sorted[sorted.length >> 1] ?? 0; };
/** A number that pops up over somebody: "15", "-15", "15!", "暴击 15". A plus is a gain. */
const damage = (words: string): number | null => { const found = /^(?:[^\d+]{0,8})(\d{1,6})\s*[!！]?$/u.exec(words.trim()); return found && !words.includes('+') ? Number(found[1]) : null; };

/** The same touch, told from the other side. */
const turnedRound = (one: Told): Told => {
  const swap = (bits: number) => [[TURNED_A, TURNED_B], [GONE_A, GONE_B], [CHANGED_A, CHANGED_B], [FLASH_A, FLASH_B]].reduce((sum, [a, b]) => sum | (bits & a! ? b! : 0) | (bits & b! ? a! : 0), bits & (BORN | HEALTH));
  return { ...one, a: one.b, b: one.a, after: swap(one.after), before: swap(one.before), atTurn: 0, events: one.events.map(event => (event[0] === 'a' ? 'b' : 'a') + event.slice(1)) };
};

export class GameWatcher {
  private pictures = new Map<number, Picture>();
  private layers = new Map<number, { at: [number, number, number, number]; moved: number }>();
  private groups = new Map<number, Group>();
  /** Groups in which two figures stood apart from one another: a small stage, and nobody's body. */
  private stages = new Set<number>();
  private things = new Map<number, Thing>();
  private kinds = new Map<string, Kind>();
  private touches = new Map<number, Touch>();
  private solids: Solid[] = [];
  private ends: Solid[] = [];
  private widest = 0;
  private shared: Point = [0, 0];
  private bounces: { a: Solid; among: Solid[]; from: Point; way: Point; to: Point; ms: number }[] = [];
  private flights: { touch: Touch; deep: number; ms: number; x: number; y: number }[] = [];
  private births: { ms: number; thing: Thing; x: number; y: number; free: boolean }[] = [];
  private falls: { ms: number; field: string; by: number; left: number }[] = [];
  private fields = new Map<string, number | string | boolean>();
  private fieldAt = new Map<string, number>();
  private pairs = new Map<string, Told[]>();
  private figures = new Map<number, Figure>();
  /** Those of a page that is closed. */
  private earlier: Figure[] = [];
  private meetings = new Map<string, Meeting>();
  private met: Meeting[] = [];
  private lives: { what: string; age: number; gone: number; x: number; y: number; free: boolean }[] = [];
  private inputs: Input[] = [];
  private judged: Input[] = [];
  private hits: Hit[] = [];
  private popped: { ms: number; value: number; over: string; thing: Thing; x: number; y: number; minus: boolean }[] = [];
  private numbers: { field: string; over: string; shown: number; took: number; atMs: number }[] = [];
  private shown: { ms: number; value: number }[] = [];
  private minus = false;
  private unseen: GameHiddenMoment[] = [];
  private now = 0;
  private looks = 0;
  /** Told by the built-in player, when one played. */
  round?: GameBlindRound | undefined;

  constructor(private viewport: { width: number; height: number }) {}

  /** Notes of the page or of the game's process. Whatever is not one of them is passed over. */
  add(notes: unknown): void {
    if (!Array.isArray(notes)) return;
    for (const note of notes as unknown[]) {
      if (!Array.isArray(note)) continue;
      const [what, one, two, three] = note as unknown[];
      if (what === 's' && real(one) && Array.isArray(two) && Array.isArray(three)) this.moment(one, two, three);
      else if (what === 'f' && one && typeof one === 'object') this.state(one as Record<string, unknown>);
      else if (what === 'l' && real(one) && note.slice(2).every(real) && note.length === 6) this.layers.set(one, { at: note.slice(2) as [number, number, number, number], moved: this.now });
      else if (what === 'g' && real(one) && real(two)) this.groups.set(one, { inside: two, name: said(three), count: 99 });
      else if (what === 't' && real(one)) this.words(one, said(two));
      else if (what === 'p' && real(one)) this.picture(one, said(two), said(three), note[6], note[7]);
      else if (what === 'h' && isGameHiddenMoment(note.slice(1)) && this.unseen.length < GAME_HIDDEN.moments * 5) this.unseen.push(note.slice(1) as GameHiddenMoment);
      else if (what === 'i' && real(one) && (two === 'click' || two === 'press')) this.input(one, two, three, note[4]);
    }
  }
  /** The game loaded its page again: everything on the screen is new, and nothing of it is an answer. */
  again(): void {
    this.earlier.push(...this.figures.values()); this.stirred.clear(); this.fieldAt.clear();
    this.touches.clear(); this.things.clear(); this.groups.clear(); this.stages.clear(); this.layers.clear(); this.bounces = []; this.flights = []; this.ends = []; this.solids = []; this.births = []; this.inputs = []; this.popped = []; this.meetings.clear(); this.figures.clear(); this.pictures.clear(); this.fields.clear();
  }

  // ---- What was drawn and told

  private picture(id: number, name: string, kind: string, mask: unknown, flags: unknown): void {
    let cells: Uint8Array | null = null; const points: Point[] = [];
    if (typeof mask === 'string' && mask.length === N * N / 4) {
      cells = new Uint8Array(N * N); let count = 0;
      for (let i = 0; i < N * N; i++) if (parseInt(mask[i >> 2]!, 16) & (8 >> (i & 3))) { cells[i] = 1; count++; }
      const step = Math.max(1, Math.sqrt(count / 80));
      for (let y = step / 2; y < N; y += step) for (let x = step / 2; x < N; x += step) if (cells[Math.floor(y) * N + Math.floor(x)]) points.push([(Math.floor(x) + 0.5) / N, (Math.floor(y) + 0.5) / N]);
    }
    this.pictures.set(id, { name, kind: kind || name, mask: points.length ? cells : null, flags: real(flags) ? flags : 0, points });
  }
  private kind(name: string): Kind {
    let one = this.kinds.get(name); if (!one) this.kinds.set(name, one = { alive: 0, way: 0, changed: 0, gone: 0, turned: 0, size: 0, things: new Set(), animated: false });
    return one;
  }
  private state(news: Record<string, unknown>): void {
    for (const [field, value] of Object.entries(news)) {
      if (!['number', 'string', 'boolean'].includes(typeof value)) continue;
      const before = this.fields.get(field); this.fields.set(field, value as number);
      if (before !== undefined) for (const input of this.inputs) if (!input.fields.has(field)) input.answered = true;
      if (this.free()) this.fieldAt.set(field, this.now);
      if (typeof before === 'number' && typeof value === 'number' && value < before && this.healthy(field, before)) {
        const fall = { ms: this.now, field, by: before - value, left: value }; this.falls.push(fall);
        for (const meeting of this.meetings.values()) { meeting.falls.add(field); this.hit(meeting, field); }
      }
    }
  }
  private healthy(field: string, before: number): boolean {
    if (HEALTHY.test(field)) return !/max|best|total/i.test(field);
    const max = ['max_' + field, field.replace(/(^|\.)(\w)(\w*)$/, (_, dot: string, first: string, rest: string) => `${dot}max${first.toUpperCase()}${rest}`)].map(name => this.fields.get(name)).find(real);
    return max !== undefined && before <= max && !/energy|mana|oil|ammo|stamina|time/i.test(field);
  }
  private words(id: number, words: string): void {
    const thing = this.things.get(id); if (!thing) return;
    if (thing.words !== undefined && thing.words !== words) this.answer(thing.id);
    thing.words = words; const value = damage(words), [x, y] = this.spot(thing);
    if (!value || this.now - thing.born >= 150) return;
    // Over whom it popped up: the nearest figure below it or behind it.
    let over = '', best = this.viewport.height * 0.2, next = best * 2;
    for (const other of this.things.values()) {
      if (!this.solid(other) || other.box[3] - other.box[1] < this.viewport.height * 0.05) continue;
      const far = Math.hypot(Math.max(0, other.box[0] - x, x - other.box[2]), Math.max(0, other.box[1] - y, y - other.box[3])) + Math.hypot(x - (other.box[0] + other.box[2]) / 2, y - other.box[1]) * 0.1;
      if (far >= best) next = Math.min(next, far); else { next = best; best = far; over = who(other.pic.name); }
    }
    // In a crowd it could be anybody's.
    if (next > best + this.viewport.height * 0.05) this.popped.push({ ms: this.now, value, over, thing, x: thing.x, y: thing.y, minus: /[-−–]\s*\d/u.test(words) });
  }

  private lens(layer: number): [number, number, number, number] { return this.layers.get(layer)?.at ?? [1, 0, 1, 0]; }
  private spot(thing: Thing): Point { const [kx, ox, ky, oy] = this.lens(thing.layer); return [thing.x * kx + ox, thing.y * ky + oy]; }
  private room(thing: Thing): void {
    const [kx, ox, ky, oy] = this.lens(thing.layer), [a, b, c, d, e, f] = thing.at;
    thing.box = [(e + Math.min(0, a, c, a + c)) * kx + ox, (f + Math.min(0, b, d, b + d)) * ky + oy, (e + Math.max(0, a, c, a + c)) * kx + ox, (f + Math.max(0, b, d, b + d)) * ky + oy];
  }
  /** How thick a thing is in the window. */
  private thin(thing: Thing): number { const [kx, , ky] = this.lens(thing.layer), [a, b, c, d] = thing.at; return Math.min(Math.hypot(a * kx, b * ky), Math.hypot(c * kx, d * ky)); }

  private moment(ms: number, changes: unknown[], gone: unknown[]): void {
    const took = Math.max(1, ms - this.now), scale = this.viewport.height, moved = new Set<Thing>(); this.now = ms; this.looks++;
    for (const change of changes) {
      if (!Array.isArray(change) || change.length !== 13 || !change.every(real)) continue;
      const [id, pic, layer, group, a, b, c, d, e, f, alpha, tint, look] = change as [number, number, number, number, number, number, number, number, number, number, number, number, number];
      const picture = this.pictures.get(pic); if (!picture) continue;
      const at: Place = [a, b, c, d, e, f], x = e + (a + c) / 2, y = f + (b + d) / 2; let thing = this.things.get(id);
      if (!thing) {
        thing = { id, pic: picture, layer, group, at, alpha, tint, look, figure: 0, born: ms, gone: 0, x, y, vx: 0, vy: 0, fast: -1e9, turned: [], hops: 0, turnWay: [0, 0], changed: [], flashed: [], stirred: ms, posed: ms, oldKind: picture.kind, box: [0, 0, 0, 0] };
        thing.rest = [x, y]; this.things.set(id, thing); this.births.push({ ms, thing, x, y, free: this.free() });
        if (!(picture.flags & GAME_WATCH_FLAGS.sparks)) for (const input of this.inputs) if (!input.births.has(picture.kind)) input.answered = true;
      } else {
        const [kx, , ky] = this.lens(layer), vx = (x - thing.x) * kx / took * 1000, vy = (y - thing.y) * ky / took * 1000, speed = Math.hypot(vx, vy), before = Math.hypot(thing.vx, thing.vy);
        if (speed < scale * 8 && thing.layer === layer) {
          if (Math.hypot(vx - thing.vx, vy - thing.vy) > Math.max(scale * 0.2, Math.max(speed, before) * 0.35)) {
            this.turn(thing, ms);
            // Only what stood nearly still can be pushed. What was on its way may turn for a reason of its own.
            thing.turnWay = before < speed * 0.3 ? [vx - thing.vx, vy - thing.vy] : [0, 0];
            // Where it really bounced lies between two looks. The next one shows the way it took afterwards.
            if (before > scale * 0.1 && thing.solid && !this.kind(thing.pic.kind).animated) this.bounces.push({ a: thing.solid, among: this.solids, from: [thing.x, thing.y], way: [thing.vx / kx, thing.vy / ky], to: [x, y], ms });
          }
          thing.vx = vx; thing.vy = vy; if (speed > scale * 0.03) thing.fast = ms;
        } else { thing.vx = thing.vy = 0; thing.born = ms; }
        thing.oldKind = thing.pic.kind;
        if (picture.kind !== thing.pic.kind) { thing.changed.push(ms); this.kind(thing.pic.kind).changed++; }
        const size = (place: Place) => Math.hypot(place[0], place[1]) * Math.hypot(place[2], place[3]), turn = (place: Place) => Math.atan2(place[1], place[0]);
        const grew = Math.abs(size(at) / (size(thing.at) || 1) - 1), leaned = Math.abs(turn(at) - turn(thing.at));
        if (tint !== thing.tint || Math.abs(alpha - thing.alpha) > 8 || (picture === thing.pic && grew > 0.06)) thing.flashed.push(ms);
        if (picture !== thing.pic) this.kind(picture.kind).animated = this.kind(thing.pic.kind).animated = true;
        if (picture !== thing.pic || leaned > 0.01 || look !== thing.look) thing.posed = ms;
        if (picture !== thing.pic || grew > 0.004 || leaned > 0.01 || look !== thing.look) thing.stirred = ms;
        Object.assign(thing, { at, pic: picture, layer, group, alpha, tint, look, x, y });
        this.answer(id);
      }
      moved.add(thing);
    }
    for (const id of gone) {
      const thing = this.things.get(id as number); if (!thing) continue;
      if (thing.solid && Math.hypot(thing.vx, thing.vy) > scale * 0.3) this.ends.push(thing.solid);
      const [px, py] = this.spot(thing);
      if (thing.solid && thing.words === undefined && thing.hops >= 5 && this.lives.length < 5000) this.lives.push({ what: FIRST.exec(thing.pic.kind)?.[0] ?? thing.pic.kind, age: ms - thing.born, gone: ms, x: px, y: py,
        free: ms - thing.fast < 300 && thing.alpha >= 80 && px > 0 && py > 0 && px < this.viewport.width && py < scale });
      this.kind(thing.pic.kind).gone++; thing.gone = ms; this.things.delete(thing.id); this.answer(thing.id);
    }
    for (const thing of this.things.values()) {
      if (!moved.has(thing) && (thing.vx || thing.vy)) { if (Math.hypot(thing.vx, thing.vy) > scale * 0.2) this.turn(thing, ms); thing.vx = thing.vy = 0; thing.rest = [thing.x, thing.y]; }
      this.room(thing); const kind = this.kind(thing.pic.kind); kind.alive += took; kind.way += Math.hypot(thing.vx, thing.vy) * took / 1000; kind.size = thing.box[3] - thing.box[1]; if (kind.things.size < 200) kind.things.add(thing.id);
    }
    if (this.looks % 10 === 1 || [...moved].some(thing => !thing.figure)) this.group();
    this.contacts(ms); this.act(ms); this.compare(ms); this.settle(ms);
    // Whoever is hit shows it at once: it flinches, or its colour changes.
    for (const hit of this.hits) if (hit.felt === undefined && (ms - hit.ms > 150 || hit.b.gone)) hit.felt = hit.b.changed.concat(hit.b.flashed).some(at => Math.abs(at - hit.ms) <= 150) && (suffered(hit.b.pic.kind) || suffered(hit.b.oldKind) || hit.b.flashed.some(at => Math.abs(at - hit.ms) <= 150));
    if (this.looks % 60 === 0) {
      const old = ms - KEEP, fresh = (times: number[]) => { while (times.length && times[0]! < old) times.shift(); };
      this.births = this.births.filter(one => one.ms > old); this.falls = this.falls.filter(one => one.ms > old);
      for (const thing of this.things.values()) { fresh(thing.turned); fresh(thing.changed); fresh(thing.flashed); }
    }
  }
  private turn(thing: Thing, ms: number): void { thing.turned.push(ms); thing.hops++; this.kind(thing.pic.kind).turned++; }
  /** Which things make up one figure: those in the outermost group that holds only a few. */
  private group(): void {
    const up = function* (this: GameWatcher, thing: Thing) { for (let id = this.groups.has(thing.id) ? thing.id : thing.group, deep = 0; id && deep < 12; deep++) { const group = this.groups.get(id); if (!group) return; yield [id, group] as const; id = group.inside; } }.bind(this);
    for (const group of this.groups.values()) group.count = 0;
    for (const thing of this.things.values()) for (const [, group] of up(thing)) group.count++;
    const outer = () => { for (const thing of this.things.values()) { thing.figure = thing.id; for (const [id, group] of up(thing)) { if (group.count > 10 || this.stages.has(id)) break; thing.figure = id; } } }; outer();
    // The parts of a body stay together. Where two of them stand apart, the group is a small stage with everybody on it.
    const { height } = this.viewport, before = this.stages.size, big = [...this.things.values()].filter(({ figure, id, box, solid }) => figure !== id && solid && box[3] - box[1] >= height * 0.08);
    for (const [figure, parts] of grouped(big, thing => String(thing.figure))) if (parts.some(a => parts.some(b => a.box[0] > b.box[2] + height * 0.05 || a.box[1] > b.box[3] + height * 0.05))) this.stages.add(Number(figure));
    if (this.stages.size > before) outer();
  }

  // ---- Touches: which painted parts met, and whether anything came of it

  private solid(thing: Thing): boolean {
    const { pic, box } = thing, w = box[2] - box[0], h = box[3] - box[1];
    return pic.mask !== null && !(pic.flags & GAME_WATCH_FLAGS.soft) && thing.alpha >= 50 && w >= 5 && h >= 5 && w * h < this.viewport.width * this.viewport.height * 0.15 && w < this.viewport.width * 0.5;
  }
  private near(among: Solid[], box: Thing['box'], a: Thing): Solid[] {
    let low = 0, high = among.length; const from = box[0] - this.widest, found: Solid[] = [];
    while (low < high) { const mid = (low + high) >> 1; if (among[mid]!.box[0] < from) low = mid + 1; else high = mid; }
    for (let i = low; i < among.length && among[i]!.box[0] < box[2]; i++) {
      const one = among[i]!, b = one.thing;
      if (b !== a && b.layer === a.layer && one.pic.kind !== a.pic.kind && b.figure !== a.figure && one.box[2] > box[0] && one.box[1] < box[3] && one.box[3] > box[1]) found.push(one);
    }
    return found;
  }
  private contacts(ms: number): void {
    const solids: Solid[] = []; this.widest = 0;
    for (const thing of this.things.values()) {
      thing.before = thing.solid;
      if (!this.solid(thing)) { thing.solid = undefined; continue; }
      solids.push(thing.solid = { thing, pic: thing.pic, at: thing.at, box: thing.box }); this.widest = Math.max(this.widest, thing.box[2] - thing.box[0]);
    }
    solids.sort((a, b) => a.box[0] - b.box[0]);
    // Scenery that slides in, or a list that scrolls: many things on the very same way touch nothing on purpose.
    const ways = new Map<string, number>(), way = (thing: Thing) => `${Math.round(thing.vx / 8)},${Math.round(thing.vy / 8)}`;
    for (const { thing } of solids) if (thing.vx || thing.vy) ways.set(way(thing), (ways.get(way(thing)) ?? 0) + 1);
    for (const one of solids) {
      const a = one.thing, young = ms - a.born < 200; if (ms - a.fast > 100 && !young || (ways.get(way(a)) ?? 0) >= 5) continue;
      // Something quick is looked at along its way too, unless it bounced there.
      const [kx, , ky] = this.lens(a.layer), bounced = a.turned.at(-1) === ms, go: Point = [a.vx * 0.033, a.vy * 0.033], far = Math.hypot(...go), steps = bounced ? 1 : Math.min(4, Math.ceil(far / Math.max(4, this.thin(a) * 0.35)) || 1);
      const [l, t, r, d] = a.box, swept: Thing['box'] = steps > 1 ? [Math.min(l, l - go[0]), Math.min(t, t - go[1]), Math.max(r, r - go[0]), Math.max(d, d - go[1])] : a.box;
      for (const two of this.near(solids, swept, a)) {
        const b = two.thing, speed = Math.hypot(a.vx, a.vy), other = Math.hypot(b.vx, b.vy);
        // Of two that move, the quicker one touches the other. Two that change places on purpose touch nothing.
        if (ms - b.fast <= 100 && (other > speed || (other > 0 && Math.hypot(a.vx + b.vx, a.vy + b.vy) < speed * 0.15))) continue;
        if ((this.pairs.get(a.pic.kind + '|' + b.pic.kind)?.length ?? 0) >= 400) continue;
        let deep = 0; for (let i = 0; i < steps; i++) deep = Math.max(deep, this.overlap(one, two, [-go[0] * i / steps / kx, -go[1] * i / steps / ky]));
        if (!deep) continue;
        const touch = this.touch(a, b, deep, ms, young, a.before && b.before && [a.before, b.before]), [x, y] = this.spot(b);
        // Pushed away from where they met, and not just on a way of its own.
        if (b.turned.at(-1) === ms && this.facing(b.turnWay, [x - this.shared[0], y - this.shared[1]])) touch.shoved = true;
      }
    }
    // A shot that is gone at its first touch was last seen in front of it.
    for (const one of this.ends.splice(0)) {
      const a = one.thing, [kx, , ky] = this.lens(a.layer), go: Point = [a.vx * 0.045, a.vy * 0.045], [l, t, r, d] = one.box;
      for (const two of this.near(this.solids, [Math.min(l, l + go[0]), Math.min(t, t + go[1]), Math.max(r, r + go[0]), Math.max(d, d + go[1])], a))
        if (!this.touches.has(a.id * 1e7 + two.thing.id) && [0.25, 0.5, 0.75, 1].some(part => this.overlap(one, two, [go[0] * part / kx, go[1] * part / ky]))) this.touch(a, two.thing, 1, ms, ms - a.born < 200).kindB = two.pic.kind;
    }
    this.solids = solids;
    for (const bounce of this.bounces.splice(0)) {
      const { a: { thing: a }, from, way: into, to, ms: at } = bounce;
      if (at === ms) { this.bounces.push(bounce); continue; }
      // A stage that shakes takes everything on it along.
      if (a.gone || (ways.get(way(a)) ?? 0) >= 5) continue;
      const [kx, ox, ky, oy] = this.lens(a.layer), out: Point = [a.vx / kx, a.vy / ky], fast = Math.hypot(...into), left = Math.hypot(...out);
      // What stops, or only bends its way a little, did not bounce.
      if (left < fast * 0.3 || into[0] * out[0] + into[1] * out[1] > fast * left * 0.94) continue;
      const across = into[0] - out[0], down = into[1] - out[1], took = Math.max(1, ms - at) / 1000;
      const t = Math.max(0, Math.min(took, ((to[0] - from[0] - out[0] * took) * across + (to[1] - from[1] - out[1] * took) * down) / (across * across + down * down))), x = from[0] + into[0] * t, y = from[1] + into[1] * t, by: Point = [x - from[0], y - from[1]];
      // A sword arm that strikes and goes back, or a tile that may not change places: out and home on one line.
      const home: Point = a.rest ? [a.rest[0] - x, a.rest[1] - y] : [0, 0], straight = (one: Point, two: Point) => one[0] * two[0] + one[1] * two[1] > Math.hypot(...one) * Math.hypot(...two) * 0.985;
      if (straight(out, home) && straight([-into[0], -into[1]], home)) continue;
      const reach = Math.max(3, this.thin(a) * 0.12), box = bounce.a.box.map((value, i) => value + (i % 2 ? by[1] * ky : by[0] * kx) + (i < 2 ? -reach : reach)) as Thing['box'];
      for (const two of this.near(bounce.among, box, a)) {
        // A picture as big as it counts is only just touched.
        const deep = this.overlap(bounce.a, two, by) || (this.overlap(bounce.a, two, [by[0] + into[0] / fast * reach / kx, by[1] + into[1] / fast * reach / ky]) ? 1 : 0); if (!deep || !this.facing([-across * kx, -down * ky], [x * kx + ox - this.shared[0], y * ky + oy - this.shared[1]])) continue;
        const touch = this.touch(a, two.thing, deep, at, false, [bounce.a, two]); if (touch.start === at) touch.kindB = two.pic.kind;
        this.flights.push({ touch, deep, ms: at, x: x * kx + ox, y: y * ky + oy });
      }
    }
    // Only what really leaves again has bounced. A tile that lands trembles too.
    this.flights = this.flights.filter(({ touch, deep, ms: at, x, y }) => {
      const [left, top] = this.spot(touch.a); if (Math.hypot(left - x, top - y) < this.thin(touch.a)) return ms - at < 220 && !touch.a.gone;
      touch.atTurn ||= deep; return false;
    });
    for (const [key, touch] of this.touches) {
      const over = ms - touch.last > 250;
      if (!touch.told && (over || ms - touch.start > 1500)) { touch.told = true; this.tell(touch); }
      if (over) this.touches.delete(key);
    }
  }
  private facing(a: Point, b: Point): boolean { return a[0] * b[0] + a[1] * b[1] > Math.hypot(...a) * Math.hypot(...b) * 0.6; }
  private touch(a: Thing, b: Thing, deep: number, ms: number, young: boolean, before?: [Solid, Solid]): Touch {
    const key = a.id * 1e7 + b.id; let one = this.touches.get(key);
    // A game changes the picture of what was hit in the same frame, so the first look already shows the new one.
    const kind = (thing: Thing) => ms - (thing.changed.at(-1) ?? -1e9) < 60 ? thing.oldKind : thing.pic.kind;
    if (!one) this.touches.set(key, one = { a, b, kindA: kind(a), kindB: kind(b), start: ms, last: ms, most: 0, atTurn: 0, shoved: false, thin: Math.min(this.thin(a), this.thin(b)), // What lay together before it moved belongs together, like a plank on its post.
      told: before !== undefined && this.overlap(...before, [0, 0]) > 3, young });
    one.last = Math.max(one.last, ms); one.most = Math.max(one.most, deep); return one;
  }
  /** How deep the painted parts of two things lie in one another: the thin side of what they share, 0 when they do not touch. `shared` is then its middle in the window. */
  private overlap(a: Solid, b: Solid, by: Point): number {
    const size = (thing: Solid) => (thing.box[2] - thing.box[0]) * (thing.box[3] - thing.box[1]), first = size(a) <= size(b);
    const small = first ? a : b, big = first ? b : a, s = small.at, t = big.at, area = t[0] * t[3] - t[1] * t[2], dx = first ? by[0] : -by[0], dy = first ? by[1] : -by[1]; if (!area) return 0;
    const [kx, ox, ky, oy] = this.lens(a.thing.layer); let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (const [u, v] of small.pic.points) {
      const x = s[0] * u + s[2] * v + s[4] + dx, y = s[1] * u + s[3] * v + s[5] + dy, px = x - t[4], py = y - t[5], p = (px * t[3] - py * t[2]) / area, q = (t[0] * py - t[1] * px) / area;
      if (p < 0 || p >= 1 || q < 0 || q >= 1 || !big.pic.mask![Math.floor(q * N) * N + Math.floor(p * N)]) continue;
      const wx = (x - s[4]) * kx, wy = (y - s[5]) * ky; n++; sx += wx; sy += wy; xx += wx * wx; yy += wy * wy; xy += wx * wy;
    }
    if (n < 2) return 0;
    this.shared = [sx / n + s[4] * kx + ox, sy / n + s[5] * ky + oy];
    const cx = xx / n - (sx / n) ** 2, cy = yy / n - (sy / n) ** 2, cc = xy / n - sx * sy / n / n, least = (cx + cy) / 2 - Math.sqrt(((cx - cy) / 2) ** 2 + cc * cc);
    return Math.sqrt(12 * Math.max(0, least)) + this.thin(small.thing) / Math.sqrt(small.pic.points.length) * 0.5;
  }
  /** What happened around a touch, and around the same time before it, when it cannot have been the reason. */
  private tell(touch: Touch): void {
    const { a, b } = touch, from = touch.start - 80, until = Math.min(touch.last, touch.start + 1500) + 250, span = until - from;
    const wide = Math.max(1, (Math.abs(b.at[0]) + Math.abs(b.at[2])) / 2), high = Math.max(1, (Math.abs(b.at[1]) + Math.abs(b.at[3])) / 2);
    const what = (from: number, until: number): number => {
      const some = (times: number[]) => times.some(at => at >= from && at <= until); let bits = 0;
      // What appears for a moment vanishes again by itself, unless it is a shot.
      if (!touch.young || Math.hypot(a.vx, a.vy) > this.viewport.height * 0.5) bits |= (some(a.changed) ? CHANGED_A : 0) | (some(a.flashed) ? FLASH_A : 0) | (a.gone && some([a.gone]) ? GONE_A : 0);
      bits |= (some(b.changed) ? CHANGED_B : 0) | (some(b.flashed) ? FLASH_B : 0) | (b.gone && some([b.gone]) ? GONE_B : 0);
      if (this.falls.some(({ ms }) => ms >= from && ms <= until + 60)) bits |= HEALTH;
      if (this.births.some(one => one.ms >= from && one.ms <= until && one.thing !== a && one.thing !== b && one.thing.layer === b.layer && Math.abs(one.x - b.x) < wide && Math.abs(one.y - b.y) < high)) bits |= BORN;
      return bits;
    };
    const key = touch.kindA + '|' + touch.kindB, told = this.pairs.get(key) ?? []; this.pairs.set(key, told);
    const events = [...[a, b].flatMap(thing => [...thing.changed.map(at => `c${thing.id}:${at}`), ...(thing.gone ? [`g${thing.id}:${thing.gone}`] : [])]).filter(event => event[0] === 'g' || (Number(event.split(':')[1]) >= from && Number(event.split(':')[1]) <= until)).map(event => (event.slice(1).split(':')[0] === String(a.id) ? 'a' : 'b') + event)];
    told.push({ events, a: a.id, b: b.id, start: touch.start, after: what(from, until) | (touch.atTurn ? TURNED_A : 0) | (touch.shoved ? TURNED_B : 0), before: what(from - span, from), deep: Math.max(touch.most, touch.atTurn), atTurn: touch.atTurn, thin: touch.thin, span });
  }
  /** A name for what plays the same part: the balls of a game, a bomb and the same bomb with a crack. */
  private families(kinds: string[], part: 0 | 1): Map<string, string> {
    const found = new Map<string, string>(), first = (kind: string) => FIRST.exec(kind)?.[0] ?? kind;
    for (const kind of kinds) {
      const alike = (other: string) => { const a = this.kind(kind).size, b = this.kind(other).size; return Math.max(a, b) < Math.min(a, b) * 1.6; };
      const root = part ? kinds.filter(other => kind.startsWith(other)).sort((a, b) => a.length - b.length)[0]! : first(kind);
      found.set(kind, root === kind || kinds.some(other => other !== kind && (part ? other === root : first(other) === root) && alike(other)) ? root : kind);
    }
    return found;
  }
  private touched(): GameWatchTouch[] {
    const unit = this.viewport.height / 720;
    // The quicker kind is the one that touches, whoever of the two was quicker at that moment.
    const speed = (name: string) => { const kind = this.kind(name); return kind.way / Math.max(1, kind.alive); };
    for (const [key, all] of [...this.pairs]) {
      const [a, b] = key.split('|') as [string, string]; if (speed(a) >= speed(b)) continue;
      const other = this.pairs.get(b + '|' + a) ?? []; this.pairs.delete(key); this.pairs.set(b + '|' + a, other); other.push(...all.map(turnedRound));
    }
    const keys = [...this.pairs.keys()].map(key => key.split('|') as [string, string]), as = this.families([...new Set(keys.map(([a]) => a))], 0), bs = this.families([...new Set(keys.map(([, b]) => b))], 1);
    const merged = new Map<string, { a: string; b: string; all: (Told & { kindA: string; kindB: string })[] }>(), found: (GameWatchTouch & { weight: number })[] = [];
    for (const [key, all] of this.pairs) {
      const [a, b] = key.split('|') as [string, string], name = as.get(a)! + '|' + bs.get(b)!, one = merged.get(name) ?? { a: as.get(a)!, b: bs.get(b)!, all: [] };
      merged.set(name, one); one.all.push(...all.map(item => ({ ...item, kindA: a, kindB: b })));
    }
    // A shot that ends at one enemy was on its way there when it crossed the others.
    const spent = new Map([...this.pairs.values()].flat().filter(one => one.after & GONE_A && one.after & (CHANGED_B | FLASH_B | GONE_B | HEALTH | TURNED_B)).map(one => [one.a, one.start]));
    // Two pairs can claim the same end: a gem that flies past a stone vanishes at the hero. The pair in which it happens most often keeps it.
    const kept = new Set<string>(), sure = (all: Told[]) => all.filter(one => one.events.length).length / (all.length + 3);
    for (const { all } of [...merged.values()].sort((x, y) => sure(y.all) - sure(x.all))) {
      const own = new Set<string>();
      for (const one of all) for (const event of one.events) { const id = event.slice(1); if (kept.has(id) && !own.has(id)) one.elsewhere = true; else { kept.add(id); own.add(id); } }
    }
    // Sparks and dust are there to be passed through, and two animated figures are looked at by what they do.
    const brief = (name: string) => { const kind = this.kind(name); return kind.gone > 1 && kind.alive / kind.things.size < 1000 && kind.way / (kind.alive / 1000) < this.viewport.height * 0.3; };
    for (const { a, b, all: every } of merged.values()) {
      const met = every.filter(one => !brief(one.kindA) && !brief(one.kindB) && !(this.kind(one.kindA).animated && this.kind(one.kindB).animated)); if (met.length < 3) continue;
      const all = met.filter(one => !one.elsewhere), share = (bit: number, side: 'after' | 'before') => all.filter(one => one[side] & bit).length / Math.max(1, all.length);
      // How often it happens anyway in so much time.
      const anyway = (what: 'changed' | 'gone', which: 'kindA' | 'kindB') => all.reduce((sum, one) => { const kind = this.kind(one[which]); return sum + 1 - Math.exp(-kind[what] / Math.max(300, kind.alive) * one.span); }, 0) / Math.max(1, all.length);
      const chance: Record<number, number> = { [GONE_A]: anyway('gone', 'kindA'), [GONE_B]: anyway('gone', 'kindB'), [CHANGED_A]: anyway('changed', 'kindA'), [CHANGED_B]: anyway('changed', 'kindB') };
      const counts = ANSWERS.map((_, i) => 1 << i).filter(bit => share(bit, 'after') >= 0.15 && share(bit, 'after') >= 2 * Math.max(share(bit, 'before'), chance[bit] ?? 0) + 0.1);
      const usable = counts.reduce((sum, bit) => sum | bit, 0), last = new Map<number, number>(); let answered = 0, unanswered = 0;
      for (const one of all.sort((x, y) => x.start - y.start)) {
        if (one.after & usable) { answered++; last.set(one.b, one.start); continue; }
        // Just hit, so it may well be left alone for a moment. What ended there did not go through. And a brush at the edge is nothing.
        const end = spent.get(one.a) ?? -1e9, on = end >= one.start && end - one.start < 700;
        if (!on && !(one.after & GONE_A) && one.start - (last.get(one.b) ?? -1e9) > 1200 && one.deep >= Math.max(4 * unit, one.thin * 0.22)) unanswered++;
      }
      // Something that appears there proves little alone: a shot is a new thing beside whoever stands there.
      const proof = counts.some(bit => ![BORN, HEALTH, FLASH_A, CHANGED_A].includes(bit)), times = answered + unanswered, missed = proof && answered >= 4 && unanswered >= 4 && unanswered / times >= 0.2 && answered / times >= 0.3;
      const inside = met.filter(one => one.atTurn).map(one => one.atTurn), size = middle(met.map(one => one.thin)), deep = inside.reduce((sum, value) => sum + value, 0) / Math.max(1, inside.length), sinks = inside.length >= 3 && inside.length >= met.length * 0.4 && deep >= Math.max(6 * unit, size * 0.25);
      if (!missed && !sinks) continue;
      found.push({ mover: a, other: b, times: missed ? times : 0, unanswered: missed ? unanswered : 0, answers: missed ? counts.sort((x, y) => share(y, 'after') - share(x, 'after')).slice(0, GAME_WATCH_LIMITS.answers).map(bit => ANSWERS[Math.log2(bit)]!) : [], bounces: sinks ? inside.length : 0, inside: sinks ? Math.round(deep) : 0, size: Math.round(size),
        weight: (missed ? unanswered / times : 0) * Math.sqrt(times) + (sinks ? deep / size : 0) });
    }
    return found.sort((x, y) => y.weight - x.weight).slice(0, GAME_WATCH_LIMITS.each).map(({ weight: _weight, ...one }) => one);
  }

  // ---- Figures: what they do, and whether it hurts

  private act(ms: number): void {
    const least = this.viewport.height * 0.08, here: Thing[] = [];
    for (const thing of this.things.values()) {
      if (!thing.solid || thing.box[3] - thing.box[1] < least) continue;
      let one = this.figures.get(thing.id); if (!one) this.figures.set(thing.id, one = { id: thing.id, names: new Set(), big: 0, act: null, acts: [], stir: ms });
      one.names.add(thing.pic.name); one.big = Math.max(one.big, thing.box[3] - thing.box[1]);
      if (!one.act || one.act.kind !== thing.pic.kind) { if (one.act && one.acts.length < 2000) one.acts.push(one.act); one.act = { kind: thing.pic.kind, picture: thing.pic.name, start: ms, end: ms, pictures: 1, still: 0, moved: false }; one.stir = ms; }
      const { act } = one; act.end = ms;
      if (thing.pic.name !== act.picture) { act.picture = thing.pic.name; act.pictures++; one.stir = ms; }
      else if (thing.stirred === ms) { act.moved ||= ms > act.start; one.stir = ms; }
      act.still = Math.max(act.still, ms - one.stir);
      if (one.names.size > 1) here.push(thing);
    }
    // Two figures that lie on one another. While that lasts, one meeting for each thing they do.
    const on = new Set<string>();
    for (const a of here) for (const b of here) {
      if (a === b || a.figure === b.figure || a.layer !== b.layer || a.pic.kind === b.pic.kind || a.box[2] < b.box[0] || a.box[0] > b.box[2] || a.box[3] < b.box[1] || a.box[1] > b.box[3]) continue;
      const key = `${a.id}|${a.pic.name}|${b.id}`;
      if (this.overlap(a.solid!, b.solid!, [0, 0]) < Math.min(this.thin(a), this.thin(b)) * 0.1) continue;
      on.add(key); let meeting = this.meetings.get(key);
      if (!meeting) this.meetings.set(key, meeting = { a, b, doing: a.pic.name, other: b.pic.kind, otherDoing: b.pic.name, start: ms, end: ms, falls: new Set(this.falls.filter(fall => ms - fall.ms < 60).map(fall => fall.field)), sparks: false });
      meeting.end = ms;
      meeting.sparks ||= this.births.some(one => ms - one.ms < 100 && one.thing.pic.mask && one.thing.layer === b.layer && Math.abs(one.x - b.x) < Math.abs(b.at[0]) / 2 && Math.abs(one.y - b.y) < Math.abs(b.at[3]) / 2);
    }
    // The state is asked ten times a second, so a blow may be told a moment after its picture is gone.
    for (const [key, meeting] of this.meetings) if (!on.has(key) && ms - meeting.end > 150) { this.meetings.delete(key); if (this.met.length < 20_000) this.met.push(meeting); }
  }
  private blows(): GameWatchBlow[] {
    const found: GameWatchBlow[] = [], fields = new Set(this.met.flatMap(meeting => [...meeting.falls]));
    for (const [, all] of grouped([...this.met, ...this.meetings.values()], meeting => who(meeting.doing) + '|' + who(meeting.other))) for (const field of fields) {
      const hurt = (list: Meeting[]) => list.filter(meeting => meeting.falls.has(field)).length;
      // What it does that hurts the other: a kind of blow after which this health falls often enough to belong to it.
      for (const [figure, blows] of grouped(all, meeting => family(meeting.doing))) {
        if (blows.length < 8 || hurt(blows) / blows.length < 0.35 || resting(figure)) continue;
        // The pictures of the other in which it never counted, more than once each, although it nearly always does in the others.
        const poses = [...grouped(blows.filter(blow => blow.end - blow.start >= 30), blow => blow.otherDoing)], never = poses.filter(([, some]) => some.length > 1 && !hurt(some)).sort(([, x], [, y]) => y.length - x.length);
        const some = never.flatMap(([, list]) => list), rest = poses.filter(([, list]) => hurt(list)).flatMap(([, list]) => list);
        if (some.length < 4 || rest.length < 6 || hurt(rest) / rest.length < 0.75) continue;
        found.push({ figure, other: never.slice(0, 3).map(([name]) => name).join(', '), times: some.length, field, elsewhere: [hurt(rest), rest.length], ...(some.filter(blow => blow.sparks).length > some.length / 2 ? { sparks: true } : {}) });
      }
    }
    return found.sort((a, b) => b.times - a.times).slice(0, GAME_WATCH_LIMITS.each);
  }
  /** The first loss of each blow. Whoever holds a pose for a while may do so, as long as it hurt when it landed. */
  private hit({ a, b, start }: Meeting, field: string): void {
    const one = this.figures.get(a.id), act = one?.act; if (!act || one!.acts.length < 2 || this.hits.length >= 2000 || a.gone || a.pic.kind !== act.kind || resting(act.kind) || suffered(act.kind) || this.hits.some(hit => hit.act === act.start && hit.figure === act.kind && hit.field === field)) return;
    this.hits.push({ ms: this.now, field, figure: act.kind, act: act.start, late: this.now - Math.max(a.posed, start), on: who(b.pic.name), b });
  }
  private lateness(): GameWatchLate[] {
    const found: GameWatchLate[] = [];
    for (const [field, hits] of grouped(this.hits.filter(hit => hit.felt), hit => hit.field)) {
      // Whose health it is: the one that mostly feels it.
      const [, mine] = [...grouped(hits, hit => hit.on)].sort(([, a], [, b]) => b.length - a.length)[0]!;
      const slow = (hit: Hit) => hit.late >= 200, some = [...grouped(mine, hit => hit.figure)].filter(([, blows]) => blows.filter(slow).length >= blows.length * 0.6), all = some.flatMap(([, blows]) => blows), late = all.filter(slow);
      if (late.length >= 3) found.push({ figure: some.sort(([, a], [, b]) => b.length - a.length).slice(0, 3).map(([name]) => name).join(', '), field, times: all.length, late: late.length, ms: Math.round(middle(late.map(hit => hit.late))) });
    }
    return found.sort((a, b) => b.late * b.ms - a.late * a.ms).slice(0, GAME_WATCH_LIMITS.each);
  }
  private stiffness(): GameWatchStiff[] {
    // The pictures of one figure share its name. A frame that shows one portrait after another is none, nor a stone that breaks once.
    const byKind = new Map<string, Act[]>(), found: GameWatchStiff[] = [], one = (names: Set<string>) => new Set([...names].map(name => /^[^-_ .]+/u.exec(name)?.[0])).size === 1 && new Set([...names].map(family)).size > 1;
    for (const { acts, names, big } of [...this.earlier, ...this.figures.values()]) if (acts.length > 2 && big >= this.viewport.height * 0.08 && one(names)) for (const act of acts) if (!resting(act.kind) && !suffered(act.kind)) byKind.set(act.kind, [...byKind.get(act.kind) ?? [], act]);
    for (const [kind, all] of byKind) {
      const short = all.filter(act => act.end - act.start >= 100 && act.end - act.start < 2500); if (short.length < 3) continue;
      const each = short.map(act => (act.end - act.start) / act.pictures), stiff = short.filter((act, i) => !act.moved && each[i]! >= 215 && act.still >= 200);
      if (stiff.length < short.length * 0.6) continue;
      found.push({ figure: kind, times: short.length, pictures: middle(short.map(act => act.pictures)), ms: Math.round(middle(each)) });
    }
    return found.sort((a, b) => b.times * b.ms - a.times * a.ms).slice(0, GAME_WATCH_LIMITS.each);
  }

  /** Balls that find no way out. An agent that saw rounds take too long let a clock remove them, in three builds out of four (pinball-fight, 2026-12-30). */
  private clocked(): GameWatchClocked[] {
    const found: GameWatchClocked[] = [];
    for (const [what, all] of grouped(this.lives, life => life.what)) {
      const oldest = Math.max(...all.map(({ age }) => age)), some = all.filter(({ age, free }) => free && age > oldest - Math.max(150, oldest * 0.03)), last = some.at(-1);
      // What goes at one moment goes with the round it was in.
      if (!last || oldest < 3000 || new Set(some.map(({ gone }) => gone)).size < 3) continue;
      found.push({ what, times: some.length, of: all.length, ms: Math.round(middle(some.map(({ age }) => age))), x: Math.round(last.x), y: Math.round(last.y) });
    }
    return found.sort((a, b) => b.times - a.times).slice(0, GAME_WATCH_LIMITS.each);
  }

  // ---- Input that nothing answered

  /** A click or a short press, before it reaches the game. `under` are the things drawn at that place, the topmost first. */
  input(ms: number, kind: 'click' | 'press', what: unknown, under?: unknown): void {
    const own = (Array.isArray(under) ? under : []).map(id => this.things.get(id as number)).filter(thing => thing !== undefined), drawn = own.find(thing => !(thing.pic.flags & GAME_WATCH_FLAGS.text));
    const big = drawn && (drawn.box[2] - drawn.box[0]) * (drawn.box[3] - drawn.box[1]) > this.viewport.width * this.viewport.height * 0.3, words = own.find(thing => thing.pic.flags & GAME_WATCH_FLAGS.text)?.words;
    const on = kind === 'press' ? said(what) : words ? `"${words}"` : !drawn || big ? 'the background' : drawn.pic.kind.split(' ')[0]!;
    // What happens from here on may answer this one, so the time of the ones before it is over.
    for (const input of this.inputs.splice(0)) this.judge(input, ms);
    const before = ms - 3000, stirs = [...this.things.values()].filter(thing => (this.stirred.get(thing.id) ?? -1e9) > before).map(thing => thing.id); this.lastInput = ms;
    this.inputs.push({ ms, kind, on, answered: false, busy: [...this.fields].some(([field, value]) => value === true && BUSY.test(field)),
      things: new Set(stirs), fields: new Set([...this.fieldAt].filter(([, at]) => at > before).map(([field]) => field)), births: new Set(this.births.filter(one => one.free && one.ms > before).map(one => one.thing.pic.kind)) });
  }
  /** When a thing last changed by itself, so long after the last input that it can hardly be the answer to it. */
  private stirred = new Map<number, number>();
  private lastInput = -1e9;
  private free(): boolean { return this.now - this.lastInput > 400; }
  private answer(id: number): void { for (const input of this.inputs) if (!input.things.has(id)) input.answered = true; if (this.free()) this.stirred.set(id, this.now); }
  private settle(ms: number): void {
    for (const input of this.inputs) if ([...this.layers.values()].some(({ moved }) => moved > input.ms && moved === ms) && !input.fields.has('camera')) input.answered = true;
    this.inputs = this.inputs.filter(input => {
      if (!input.answered && ms < input.ms + 700) return true;
      this.judge(input, ms); return false;
    });
  }
  /** Too soon followed by the next one, nobody can say whether it did anything. */
  private judge(input: Input, ms: number): void { if (input.answered || ms - input.ms >= 300) this.judged.push(input); }
  private dead(kind: 'click' | 'press'): GameWatchDead[] {
    const all = this.judged.filter(input => input.kind === kind && !input.busy), found: GameWatchDead[] = [];
    for (const [on, some] of grouped(all, input => input.on)) {
      const dead = some.filter(input => !input.answered).length;
      if (kind === 'click' ? dead >= 4 && dead / some.length >= 0.5 : dead >= 5 && dead / some.length >= 0.8) found.push({ on, times: some.length, dead });
    }
    return found.sort((a, b) => b.dead - a.dead).slice(0, GAME_WATCH_LIMITS.each);
  }

  // ---- Numbers that pop up

  private compare(ms: number): void {
    // A moment later, when the state has told it too.
    while (this.popped.length && ms - this.popped[0]!.ms > 350) {
      const pop = this.popped.shift()!, { thing } = pop;
      // A price or a counter stays where it is. A number that pops up rises, grows or fades.
      if (!thing.gone && thing.stirred <= pop.ms && thing.x === pop.x && thing.y === pop.y) continue;
      // A game that writes its losses with a minus means something else by a bare number.
      if (pop.minus && !this.minus) { this.minus = true; this.numbers = []; }
      if (this.minus && !pop.minus) continue;
      this.shown = [...this.shown.filter(other => pop.ms - other.ms < 1000), pop].slice(-8);
      const near = (at: number) => Math.abs(at - pop.ms) <= 260, falls = this.falls.filter(fall => near(fall.ms)), others = this.popped.filter(other => near(other.ms) && (other.minus || !this.minus));
      // Only one number and one loss can belong together for certain. What fell to nothing had less left than the blow was worth.
      if (falls.length > 1 || others.length || falls[0] && falls[0].left <= 0) continue;
      // Several numbers for one loss, or one that the state told a little later.
      const about = [...this.shown, ...this.popped].filter(other => Math.abs(other.ms - pop.ms) <= 700).map(other => other.value).slice(0, 8);
      let sums = [0]; for (const value of about) sums = [...sums, ...sums.map(sum => sum + value)];
      const [fall] = falls; if (fall?.by !== pop.value && this.falls.some(one => Math.abs(one.ms - pop.ms) <= 700 && (one.by === pop.value || about.length > 1 && sums.includes(one.by)))) continue;
      if (this.numbers.length < 2000) this.numbers.push({ field: fall?.field ?? '', over: pop.over, shown: pop.value, took: fall ? Math.round(fall.by * 10) / 10 : 0, atMs: Math.round(pop.ms) });
    }
  }
  private counted(): GameWatchNumber[] {
    const found: GameWatchNumber[] = [];
    for (const some of grouped(this.numbers, one => one.over).values()) {
      // Whose health it is: the one that mostly falls when a number pops up there.
      const [field, mine] = [...grouped(some.filter(one => one.field), one => one.field)].sort(([, a], [, b]) => b.length - a.length)[0] ?? ['', []];
      const all = [...mine, ...some.filter(one => !one.field)], wrong = all.filter(({ shown, took }) => Math.abs(shown - took) >= Math.max(1, shown * 0.08)).sort((a, b) => a.atMs - b.atMs), shares = wrong.map(({ shown, took }) => took / shown), share = middle(shares);
      // Numbers that hardly ever fit belong to something else, unless they are always wrong by the same part.
      if (mine.length < 2 || wrong.length < 2 || wrong.length / all.length < 0.2 || wrong.length / all.length > 0.6 && !(wrong.length >= 3 && share > 0 && shares.every(one => Math.abs(one - share) < 0.06))) continue;
      found.push({ field, times: all.length, wrong: wrong.length, shown: wrong[0]!.shown, took: wrong[0]!.took, atMs: wrong[0]!.atMs });
    }
    return found.sort((a, b) => b.wrong - a.wrong).slice(0, GAME_WATCH_LIMITS.each);
  }

  report(): GameWatchReport {
    for (const touch of this.touches.values()) if (!touch.told) { touch.told = true; this.tell(touch); }
    const clocked = this.clocked(), hidden = gameHiddenOf(this.unseen);
    return { looks: this.looks, touches: this.touched(), blows: this.blows(), clicks: this.dead('click'), presses: this.dead('press'), numbers: this.counted(), stiff: this.stiffness(), late: this.lateness(), ...(clocked.length ? { clocked } : {}), ...(hidden.length ? { hidden } : {}), ...(this.round ? { round: this.round } : {}) };
  }
}

const plain = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= GAME_WATCH_LIMITS.name * 3 && !/[\u0000-\u001f\u007f]/.test(value);
const count = (value: unknown, least = 0): value is number => Number.isInteger(value) && (value as number) >= least && (value as number) <= 10_000_000;
/** A report that comes from an agent's own process, copied field by field. Null when it is not one. */
export function checkedGameWatchReport(value: unknown): GameWatchReport | null {
  const input = value as Record<string, unknown> | null; if (!input || typeof input !== 'object' || !count(input.looks)) return null;
  let wrong = false;
  const list = <T>(name: string, copy: (one: Record<string, never>) => T | null): T[] => {
    const items = input[name]; if (!Array.isArray(items) || items.length > GAME_WATCH_LIMITS.each) { wrong = true; return []; }
    return items.flatMap(item => { const one = item && typeof item === 'object' ? copy(item as Record<string, never>) : null; if (!one) wrong = true; return one ? [one] : []; });
  };
  const dead = ({ on, times, dead: unanswered }: Record<string, never>): GameWatchDead | null => plain(on) && count(times, 1) && count(unanswered, 1) && unanswered <= times ? { on, times, dead: unanswered } : null;
  const report: GameWatchReport = {
    looks: input.looks,
    touches: list('touches', ({ mover, other, times, unanswered, answers, bounces, inside, size }) => plain(mover) && plain(other) && count(times) && count(unanswered) && unanswered <= times && count(bounces) && count(inside) && count(size)
      && Array.isArray(answers) && (answers as unknown[]).length <= GAME_WATCH_LIMITS.answers && (answers as unknown[]).every(answer => ANSWERS.includes(answer as string)) ? { mover, other, times, unanswered, answers: [...answers as string[]], bounces, inside, size } : null),
    blows: list('blows', ({ figure, other, times, field, elsewhere, sparks }) => plain(figure) && plain(other) && count(times, 1) && plain(field) && Array.isArray(elsewhere) && (elsewhere as unknown[]).length === 2 && (elsewhere as unknown[]).every(one => count(one))
      ? { figure, other, times, field, elsewhere: [elsewhere[0]!, elsewhere[1]!], ...(sparks === true ? { sparks } : {}) } : null),
    clicks: list('clicks', dead), presses: list('presses', dead),
    numbers: list('numbers', ({ field, times, wrong: off, shown, took, atMs }) => plain(field) && count(times, 1) && count(off, 1) && off <= times && count(shown) && real(took) && took >= 0 && count(atMs) ? { field, times, wrong: off, shown, took, atMs } : null),
    stiff: list('stiff', ({ figure, times, pictures, ms }) => plain(figure) && count(times, 1) && count(pictures, 1) && count(ms) ? { figure, times, pictures, ms } : null),
    late: list('late', ({ figure, field, times, late, ms }) => plain(figure) && plain(field) && count(times, 1) && count(late, 1) && late <= times && count(ms) ? { figure, field, times, late, ms } : null),
  };
  if (input.hidden !== undefined) { if (Array.isArray(input.hidden) && input.hidden.length <= GAME_HIDDEN.things && input.hidden.every(isGameHidden)) report.hidden = input.hidden.map(({ name, seconds, times, at }) => ({ name, seconds, times, at })); else wrong = true; }
  if (input.clocked !== undefined) report.clocked = list('clocked', ({ what, times, of, ms, x, y }) => plain(what) && count(times, 1) && count(of, 1) && times <= of && count(ms) && count(x) && count(y) ? { what, times, of, ms, x, y } : null);
  if (input.round !== undefined) { const round = checkedGameBlindRound(input.round); if (round) report.round = round; else wrong = true; }
  if (input.heard !== undefined) { const heard = checkedGameHeardReport(input.heard); if (heard) report.heard = heard; else wrong = true; }
  return wrong ? null : report;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** What was seen, in plain words and one line each: for the command line and, with `wrong`, for the agent that finds the plain lists in its report. */
export function gameWatchLines(watch: GameWatchReport, options: { wrong?: boolean } = {}): string[] {
  const lines = watch.round ? [gameBlindRoundText(watch.round)] : [];
  lines.push(...gameHiddenLines(watch.hidden ?? [], 'round'));
  for (const { mover, other, times, unanswered, answers, bounces, inside, size } of watch.touches) {
    const facts = [unanswered ? `went through it ${unanswered} of ${times} times without an answer (otherwise: ${answers.join(', ')})` : '', bounces ? `turned ${bounces} times, on average ${inside} px inside its picture (${size} px thick)` : ''].filter(Boolean);
    lines.push(`${mover} x ${other}: ${facts.join(', ')}. Is it drawn as big as it counts?`);
  }
  for (const { figure, other, times, field, elsewhere: [fell, of], sparks } of watch.blows)
    lines.push(`${figure} struck ${times} times while the other showed ${other}: ${field} never fell${sparks ? ', though something flashed up there' : ''}. In its other pictures it fell ${fell} of ${of} times. Does a player see why?`);
  for (const { on, times, dead } of watch.clicks) lines.push(`${dead} of ${times} clicks on ${on} did nothing that could be seen.`);
  for (const { on, times, dead } of watch.presses) lines.push(`${dead} of ${times} presses of ${on} did nothing that could be seen.`);
  for (const { field, times, wrong, shown, took, atMs } of watch.numbers) lines.push(`The number that popped up was not what ${field} lost, ${wrong} of ${times} times: at ${seconds(atMs)} it showed ${shown} and took ${took || 'nothing'}.`);
  for (const { what, times, of, ms, x, y } of watch.clocked ?? []) lines.push(`${what} was still moving when it was taken away after ${seconds(ms)}, ${times} times, last at ${x},${y}${of > times ? `; ${of - times} others ended before that` : ''}. A player sees it vanish. What keeps it from getting where it should?`);
  for (const { figure, field, times, late, ms } of watch.late) lines.push(`${figure} lay still on the other one for about ${Math.round(ms / 50) * 50} ms before ${field} fell, ${late} of ${times} times. A player sees it land and feels it later.`);
  for (const { figure, times, pictures, ms } of watch.stiff) lines.push(`${figure}: ${pictures === 1 ? `one unmoving picture for the whole move, ${ms} ms long` : `${pictures} pictures in one go, each unmoving for ${ms} ms`}, ${times} times.`);
  return [...lines, ...(watch.heard ? gameHeardLines(watch.heard, options) : [])];
}
