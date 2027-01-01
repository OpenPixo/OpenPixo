import { gameBlindRoundText, checkedGameBlindRound, type GameBlindRound } from './game-blind-players.js';
import { checkedGameCourse, GameCourseNotes, isHealthField, type GameCourse } from './game-course.js';
import { checkedGameHeardReport, gameHeardLines, type GameHeardReport } from './game-heard.js';
import { GAME_HIDDEN, gameHiddenLines, gameHiddenOf, isGameHidden, isGameHiddenMoment, type GameHidden, type GameHiddenMoment } from './game-hidden.js';
import { GAME_WATCH_FLAGS, GAME_WATCH_MASK } from './game-watch-page.js';

/**
 * Watches a fast playtest from outside, and says where a round looks different from what counts in it.
 *
 * In the test round of 2026-12-29 a sword struck sparks without costing the boss anything, and thirteen of fifteen
 * clicks on an enemy's body did nothing. The agents' own test players saw none of it: they knew the true places from
 * the state. This looks at the drawn pictures, at the input and at what the state tells anyway, and it only reports.
 * It never fails a check, because a shield may hold and a wall need not answer a click.
 *
 * The notes come from `game-watch-page.ts` in a web game and from the daemon's `playtest-godot-watch.ts` in Godot.
 */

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
/** Numbers that popped up beside one single loss, and how many of them said what it was. `off` is the first that did not. */
export interface GameWatchTold { times: number; fits: number; off?: { field: string; shown: number; took: number; atMs: number } }
/** A figure that keeps one picture while it acts. */
export interface GameWatchStiff { figure: string; times: number; pictures: number; ms: number }
/** A blow that already lies on the other one, and only later costs it anything. */
export interface GameWatchLate { figure: string; field: string; times: number; late: number; ms: number }
export interface GameWatchReport {
  /** How many moments were looked at. Without pictures that can be told apart there are none. */
  looks: number;
  blows: GameWatchBlow[];
  clicks: GameWatchDead[];
  presses: GameWatchDead[];
  numbers: GameWatchNumber[];
  /** Absent when no number could be laid beside a loss. Then an empty `numbers` says nothing about them. */
  told?: GameWatchTold;
  stiff: GameWatchStiff[];
  late: GameWatchLate[];
  /** What a player could not see the hero behind, the worst first (`game-hidden.ts`). */
  hidden?: GameHidden[];
  /** How one of the built-in players got on. */
  round?: GameBlindRound;
  /** How it went over its time, to be drawn (`game-course.ts`). */
  course?: GameCourse;
  /** What a player hears (`game-heard.ts`). */
  heard?: GameHeardReport;
}

export const GAME_WATCH_LIMITS = { bytes: 24 * 1024 * 1024, each: 5, name: 80 } as const;

type Place = [number, number, number, number, number, number];
type Point = [number, number];
interface Picture { name: string; kind: string; mask: Uint8Array | null; flags: number; points: Point[] }
interface Group { inside: number; name: string; count: number }
interface Thing {
  id: number; pic: Picture; layer: number; group: number; at: Place; alpha: number; tint: number; look: number; words?: string;
  /** The outermost group that holds only a few things, or itself. */
  figure: number; born: number; gone: number; x: number; y: number; changed: number[]; flashed: number[]; stirred: number; posed: number; oldKind: string;
  box: [number, number, number, number]; solid: boolean;
}
/** One picture run of a figure, such as one blow. */
interface Act { kind: string; picture: string; start: number; end: number; pictures: number; still: number; moved: boolean }
interface Figure { id: number; names: Set<string>; big: number; act: Act | null; acts: Act[]; stir: number }
interface Meeting { a: Thing; b: Thing; doing: string; other: string; otherDoing: string; start: number; end: number; falls: Set<string>; sparks: boolean }
/** A loss while somebody's blow lay on somebody: since when it did, and whether that one felt it. */
interface Hit { ms: number; field: string; figure: string; act: number; late: number; on: string; b: Thing; felt?: boolean }
interface Input { ms: number; kind: 'click' | 'press'; on: string; busy: boolean; things: Set<number>; fields: Set<string>; births: Set<string>; answered: boolean }

const N = GAME_WATCH_MASK, KEEP = 4500;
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
/** More than a rounding apart. */
const differs = ({ shown, took }: { shown: number; took: number }): boolean => Math.abs(shown - took) >= Math.max(1, shown * 0.08);

export class GameWatcher {
  private pictures = new Map<number, Picture>();
  private layers = new Map<number, { at: [number, number, number, number]; moved: number }>();
  private groups = new Map<number, Group>();
  /** Groups in which two figures stood apart from one another: a small stage, and nobody's body. */
  private stages = new Set<number>();
  private things = new Map<number, Thing>();
  private births: { ms: number; thing: Thing; x: number; y: number; free: boolean }[] = [];
  private falls: { ms: number; field: string; by: number; left: number }[] = [];
  private fields = new Map<string, number | string | boolean>();
  private fieldAt = new Map<string, number>();
  private figures = new Map<number, Figure>();
  /** Those of a page that is closed. */
  private earlier: Figure[] = [];
  private meetings = new Map<string, Meeting>();
  private met: Meeting[] = [];
  private inputs: Input[] = [];
  private judged: Input[] = [];
  private hits: Hit[] = [];
  private popped: { ms: number; value: number; over: string; thing: Thing; x: number; y: number; minus: boolean }[] = [];
  private numbers: { field: string; over: string; shown: number; took: number; atMs: number }[] = [];
  private shown: { ms: number; value: number }[] = [];
  private minus = false;
  private unseen: GameHiddenMoment[] = [];
  private course = new GameCourseNotes();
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
      else if (what === 'hands' && real(one)) this.hand(one, two === true);
      else if (what === 'grip' && real(one)) this.grip(one, two === true);
    }
  }
  /** Whether anything is held from now on, that it is a key or a button more or less than before, and that the pointer went somewhere else. */
  hand(ms: number, held: boolean): void { this.course.hand(ms, held); }
  grip(ms: number, down: boolean): void { this.course.grip(ms, down); }
  moved(ms: number): void { this.course.moved(ms); }
  /** The game loaded its page again: everything on the screen is new, and nothing of it is an answer. */
  again(): void {
    this.earlier.push(...this.figures.values()); this.stirred.clear(); this.fieldAt.clear();
    this.things.clear(); this.groups.clear(); this.stages.clear(); this.layers.clear(); this.births = []; this.inputs = []; this.popped = []; this.meetings.clear(); this.figures.clear(); this.pictures.clear(); this.fields.clear();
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
  private state(news: Record<string, unknown>): void {
    for (const [field, value] of Object.entries(news)) {
      if (!['number', 'string', 'boolean'].includes(typeof value)) continue;
      const before = this.fields.get(field); this.fields.set(field, value as number); this.course.state(this.now, field, value);
      if (before !== undefined) for (const input of this.inputs) if (!input.fields.has(field)) input.answered = true;
      if (this.free()) this.fieldAt.set(field, this.now);
      if (typeof before === 'number' && typeof value === 'number' && value < before && this.healthy(field, before)) {
        const fall = { ms: this.now, field, by: before - value, left: value }; this.falls.push(fall);
        for (const meeting of this.meetings.values()) { meeting.falls.add(field); this.hit(meeting, field); }
      }
    }
  }
  private healthy(field: string, before: number): boolean { return isHealthField(field, before, name => this.fields.get(name)); }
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
    const took = Math.max(1, ms - this.now); let more = false; this.now = ms; this.looks++;
    for (const change of changes) {
      if (!Array.isArray(change) || change.length !== 13 || !change.every(real)) continue;
      const [id, pic, layer, group, a, b, c, d, e, f, alpha, tint, look] = change as [number, number, number, number, number, number, number, number, number, number, number, number, number];
      const picture = this.pictures.get(pic); if (!picture) continue;
      const at: Place = [a, b, c, d, e, f], x = e + (a + c) / 2, y = f + (b + d) / 2; let thing = this.things.get(id);
      if (!thing) {
        thing = { id, pic: picture, layer, group, at, alpha, tint, look, figure: 0, born: ms, gone: 0, x, y, changed: [], flashed: [], stirred: ms, posed: ms, oldKind: picture.kind, box: [0, 0, 0, 0], solid: false };
        more = true; this.things.set(id, thing); this.births.push({ ms, thing, x, y, free: this.free() });
        if (!(picture.flags & GAME_WATCH_FLAGS.sparks)) for (const input of this.inputs) if (!input.births.has(picture.kind)) input.answered = true;
      } else {
        const [kx, , ky] = this.lens(layer);
        // What is somewhere else at once is a new thing there.
        if (thing.layer !== layer || Math.hypot((x - thing.x) * kx, (y - thing.y) * ky) / took * 1000 >= this.viewport.height * 8) thing.born = ms;
        thing.oldKind = thing.pic.kind;
        if (picture.kind !== thing.pic.kind) thing.changed.push(ms);
        const size = (place: Place) => Math.hypot(place[0], place[1]) * Math.hypot(place[2], place[3]), turn = (place: Place) => Math.atan2(place[1], place[0]);
        const grew = Math.abs(size(at) / (size(thing.at) || 1) - 1), leaned = Math.abs(turn(at) - turn(thing.at));
        if (tint !== thing.tint || Math.abs(alpha - thing.alpha) > 8 || (picture === thing.pic && grew > 0.06)) thing.flashed.push(ms);
        if (picture !== thing.pic || leaned > 0.01 || look !== thing.look) thing.posed = ms;
        if (picture !== thing.pic || grew > 0.004 || leaned > 0.01 || look !== thing.look) thing.stirred = ms;
        Object.assign(thing, { at, pic: picture, layer, group, alpha, tint, look, x, y });
        this.answer(id);
      }
    }
    for (const id of gone) {
      const thing = this.things.get(id as number); if (!thing) continue;
      thing.gone = ms; this.things.delete(thing.id); this.answer(thing.id);
    }
    for (const thing of this.things.values()) this.room(thing);
    if (this.looks % 10 === 1 || more) this.group();
    for (const thing of this.things.values()) thing.solid = this.solid(thing);
    this.act(ms); this.compare(ms); this.settle(ms);
    // Whoever is hit shows it at once: it flinches, or its colour changes.
    for (const hit of this.hits) if (hit.felt === undefined && (ms - hit.ms > 150 || hit.b.gone)) hit.felt = hit.b.changed.concat(hit.b.flashed).some(at => Math.abs(at - hit.ms) <= 150) && (suffered(hit.b.pic.kind) || suffered(hit.b.oldKind) || hit.b.flashed.some(at => Math.abs(at - hit.ms) <= 150));
    if (this.looks % 60 === 0) {
      const old = ms - KEEP, fresh = (times: number[]) => { while (times.length && times[0]! < old) times.shift(); };
      this.births = this.births.filter(one => one.ms > old); this.falls = this.falls.filter(one => one.ms > old);
      for (const thing of this.things.values()) { fresh(thing.changed); fresh(thing.flashed); }
    }
  }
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

  // ---- Figures: what they do, and whether it hurts

  private solid(thing: Thing): boolean {
    const { pic, box } = thing, w = box[2] - box[0], h = box[3] - box[1];
    return pic.mask !== null && !(pic.flags & GAME_WATCH_FLAGS.soft) && thing.alpha >= 50 && w >= 5 && h >= 5 && w * h < this.viewport.width * this.viewport.height * 0.15 && w < this.viewport.width * 0.5;
  }
  /** How deep the painted parts of two things lie in one another: the thin side of what they share, 0 when they do not touch. */
  private overlap(a: Thing, b: Thing): number {
    const size = (thing: Thing) => (thing.box[2] - thing.box[0]) * (thing.box[3] - thing.box[1]), [small, big] = size(a) <= size(b) ? [a, b] : [b, a];
    const s = small.at, t = big.at, area = t[0] * t[3] - t[1] * t[2]; if (!area) return 0;
    const [kx, , ky] = this.lens(a.layer); let n = 0, sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (const [u, v] of small.pic.points) {
      const x = s[0] * u + s[2] * v + s[4], y = s[1] * u + s[3] * v + s[5], px = x - t[4], py = y - t[5], p = (px * t[3] - py * t[2]) / area, q = (t[0] * py - t[1] * px) / area;
      if (p < 0 || p >= 1 || q < 0 || q >= 1 || !big.pic.mask![Math.floor(q * N) * N + Math.floor(p * N)]) continue;
      const wx = (x - s[4]) * kx, wy = (y - s[5]) * ky; n++; sx += wx; sy += wy; xx += wx * wx; yy += wy * wy; xy += wx * wy;
    }
    if (n < 2) return 0;
    const cx = xx / n - (sx / n) ** 2, cy = yy / n - (sy / n) ** 2, cc = xy / n - sx * sy / n / n, least = (cx + cy) / 2 - Math.sqrt(((cx - cy) / 2) ** 2 + cc * cc);
    return Math.sqrt(12 * Math.max(0, least)) + this.thin(small) / Math.sqrt(small.pic.points.length) * 0.5;
  }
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
      if (this.overlap(a, b) < Math.min(this.thin(a), this.thin(b)) * 0.1) continue;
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

  // ---- Input that nothing answered

  /** A click or a short press, before it reaches the game. `under` are the things drawn at that place, the topmost first. */
  input(ms: number, kind: 'click' | 'press', what: unknown, under?: unknown): void {
    const own = (Array.isArray(under) ? under : []).map(id => this.things.get(id as number)).filter(thing => thing !== undefined), drawn = own.find(thing => !(thing.pic.flags & GAME_WATCH_FLAGS.text));
    const big = drawn && (drawn.box[2] - drawn.box[0]) * (drawn.box[3] - drawn.box[1]) > this.viewport.width * this.viewport.height * 0.3, words = own.find(thing => thing.pic.flags & GAME_WATCH_FLAGS.text)?.words;
    const on = kind === 'press' ? said(what) : words ? `"${words}"` : !drawn || big ? 'the background' : drawn.pic.kind.split(' ')[0]!;
    // What happens from here on may answer this one, so the time of the ones before it is over.
    for (const input of this.inputs.splice(0)) this.judge(input, ms);
    this.course.press(ms);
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
  /** Repeated faults are in `counted`. This only says whether there was anything to compare at all. */
  private told(): GameWatchTold | undefined {
    const beside = this.numbers.filter(one => one.field), off = beside.find(differs);
    return beside.length ? { times: beside.length, fits: beside.filter(one => !differs(one)).length, ...(off ? { off: { field: off.field, shown: off.shown, took: off.took, atMs: off.atMs } } : {}) } : undefined;
  }
  private counted(): GameWatchNumber[] {
    const found: GameWatchNumber[] = [];
    for (const some of grouped(this.numbers, one => one.over).values()) {
      // Whose health it is: the one that mostly falls when a number pops up there.
      const [field, mine] = [...grouped(some.filter(one => one.field), one => one.field)].sort(([, a], [, b]) => b.length - a.length)[0] ?? ['', []];
      const all = [...mine, ...some.filter(one => !one.field)], wrong = all.filter(differs).sort((a, b) => a.atMs - b.atMs), shares = wrong.map(({ shown, took }) => took / shown), share = middle(shares);
      // Numbers that hardly ever fit belong to something else, unless they are always wrong by the same part.
      if (mine.length < 2 || wrong.length < 2 || wrong.length / all.length < 0.2 || wrong.length / all.length > 0.6 && !(wrong.length >= 3 && share > 0 && shares.every(one => Math.abs(one - share) < 0.06))) continue;
      found.push({ field, times: all.length, wrong: wrong.length, shown: wrong[0]!.shown, took: wrong[0]!.took, atMs: wrong[0]!.atMs });
    }
    return found.sort((a, b) => b.wrong - a.wrong).slice(0, GAME_WATCH_LIMITS.each);
  }

  report(): GameWatchReport {
    const hidden = gameHiddenOf(this.unseen), course = this.course.report(this.now), told = this.told();
    return { looks: this.looks, blows: this.blows(), clicks: this.dead('click'), presses: this.dead('press'), numbers: this.counted(), ...(told ? { told } : {}), stiff: this.stiffness(), late: this.lateness(), ...(hidden.length ? { hidden } : {}), ...(this.round ? { round: this.round } : {}), ...(course ? { course } : {}) };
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
    blows: list('blows', ({ figure, other, times, field, elsewhere, sparks }) => plain(figure) && plain(other) && count(times, 1) && plain(field) && Array.isArray(elsewhere) && (elsewhere as unknown[]).length === 2 && (elsewhere as unknown[]).every(one => count(one))
      ? { figure, other, times, field, elsewhere: [elsewhere[0]!, elsewhere[1]!], ...(sparks === true ? { sparks } : {}) } : null),
    clicks: list('clicks', dead), presses: list('presses', dead),
    numbers: list('numbers', ({ field, times, wrong: off, shown, took, atMs }) => plain(field) && count(times, 1) && count(off, 1) && off <= times && count(shown) && real(took) && took >= 0 && count(atMs) ? { field, times, wrong: off, shown, took, atMs } : null),
    stiff: list('stiff', ({ figure, times, pictures, ms }) => plain(figure) && count(times, 1) && count(pictures, 1) && count(ms) ? { figure, times, pictures, ms } : null),
    late: list('late', ({ figure, field, times, late, ms }) => plain(figure) && plain(field) && count(times, 1) && count(late, 1) && late <= times && count(ms) ? { figure, field, times, late, ms } : null),
  };
  if (input.told !== undefined) {
    const { times, fits, off } = (input.told ?? {}) as Partial<GameWatchTold>, one = off as Record<string, unknown> | undefined;
    if (count(times, 1) && count(fits) && fits <= times && (one === undefined ? fits === times : fits < times && plain(one.field) && count(one.shown) && real(one.took) && one.took >= 0 && count(one.atMs)))
      report.told = { times, fits, ...(off ? { off: { field: off.field, shown: off.shown, took: off.took, atMs: off.atMs } } : {}) };
    else wrong = true;
  }
  if (input.hidden !== undefined) { if (Array.isArray(input.hidden) && input.hidden.length <= GAME_HIDDEN.things && input.hidden.every(isGameHidden)) report.hidden = input.hidden.map(({ name, seconds, times, at }) => ({ name, seconds, times, at })); else wrong = true; }
  if (input.round !== undefined) { const round = checkedGameBlindRound(input.round); if (round) report.round = round; else wrong = true; }
  if (input.course !== undefined) { const course = checkedGameCourse(input.course); if (course) report.course = course; } // Only a drawing: without it the notes still stand.
  if (input.heard !== undefined) { const heard = checkedGameHeardReport(input.heard); if (heard) report.heard = heard; else wrong = true; }
  return wrong ? null : report;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** What was seen, in plain words and one line each: for the command line and, with `wrong`, for the agent that finds the plain lists in its report. */
export function gameWatchLines(watch: GameWatchReport, options: { wrong?: boolean } = {}): string[] {
  const lines = watch.round ? [gameBlindRoundText(watch.round)] : [];
  lines.push(...gameHiddenLines(watch.hidden ?? []));
  for (const { figure, other, times, field, elsewhere: [fell, of], sparks } of watch.blows)
    lines.push(`${figure} struck ${times} times while the other showed ${other}: ${field} never fell${sparks ? ', though something flashed up there' : ''}. In its other pictures it fell ${fell} of ${of} times. Does a player see why?`);
  for (const { on, times, dead } of watch.clicks) lines.push(`${dead} of ${times} clicks on ${on} did nothing that could be seen.`);
  for (const { on, times, dead } of watch.presses) lines.push(`${dead} of ${times} presses of ${on} did nothing that could be seen.`);
  for (const { field, times, wrong, shown, took, atMs } of watch.numbers) lines.push(`The number that popped up was not what ${field} lost, ${wrong} of ${times} times: at ${seconds(atMs)} it showed ${shown} and took ${took || 'nothing'}.`);
  for (const { figure, field, times, late, ms } of watch.late) lines.push(`${figure} lay still on the other one for about ${Math.round(ms / 50) * 50} ms before ${field} fell, ${late} of ${times} times. A player sees it land and feels it later.`);
  for (const { figure, times, pictures, ms } of watch.stiff) lines.push(`${figure}: ${pictures === 1 ? `one unmoving picture for the whole move, ${ms} ms long` : `${pictures} pictures in one go, each unmoving for ${ms} ms`}, ${times} times.`);
  return [...lines, ...(watch.heard ? gameHeardLines(watch.heard, options) : [])];
}
