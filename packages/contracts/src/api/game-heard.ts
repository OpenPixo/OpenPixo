import { GAME_HEARD_FLAGS, GAME_HEARD_STEP_MS } from './game-heard-page.js';

/**
 * Tells an agent what a player hears in a fast playtest, because it cannot listen itself.
 *
 * In the test games of 2026-12-30 every effect of a run through the woods stood far over the music and drowned it, a ball bounced
 * from ring to ring in silence, and one crash was played four times a second. Each closing message said "I have not listened to the
 * sound". This compares what sounded with what the player did and saw, and how loud the files are at the volume they are played
 * with. It only reports: a quiet moment may be meant.
 *
 * The notes come from `game-heard-page.ts`, those of the pictures, the state and the input from `game-watch-page.ts`. For a Godot game
 * `playtest-godot-heard.ts` and `playtest-godot-watch.ts` in the daemon make the same ones.
 */

/** A sound and how often it started. */
export interface GameHeardSound { name: string; times: number }
/** Something that happened, and how often nothing started to sound then. */
export interface GameHeardSilence {
  what: string; times: number; silent: number; atMs: number;
  /** Others sounded then, but none that goes with it. */
  others?: true;
}
export interface GameHeardReport {
  /** Effects, the most frequent first, and how many more there were. */
  sounds: GameHeardSound[]; more: number;
  /** What plays on and on, with its loudness in LUFS at the volume it is played with. */
  music: { name: string; loud: number | null }[];
  /** Loudness of the whole round in LUFS. Null when nothing could be measured. */
  loud: number | null;
  /** By how many dB an effect stands over what plays on and on, or under it when that is negative. */
  over: (GameHeardSound & { by: number })[];
  silent: GameHeardSilence[];
  /** One file again and again at the same pitch, and the time from its first start to its last. */
  repeats: (GameHeardSound & { ms: number })[];
  /** Moments of the plan that a player filmed, no louder than the round as a whole. */
  flat: { name: string; atMs: number; loud: number }[];
  /** Loaded, and not played in this round. */
  unheard: string[];
  /** Some sounds are made in code. They have no file to measure. */
  made?: true;
  /** Started with the volume at zero. */
  muted: number;
  /** Where what played together was too loud for the speakers. */
  clips?: { atMs: number; times: number; by: number; sounds: string[] };
  /** The longest time without any sound, and the part of the round without one, in percent. */
  hush?: { atMs: number; ms: number; share: number };
  /** Buses of a Godot game that let nothing through, and how many sounds were played there. Without a name it is the volume of the sounds themselves. */
  off?: GameHeardSound[];
  /** Something plays that cannot be told from outside. So nothing can be said about silence or the loudness of the whole. */
  hidden?: true;
}

export const GAME_HEARD_LIMITS = { sounds: 12, each: 6, unheard: 24, name: 100, voices: 40_000 } as const;

interface Voice { id: number; kindId: number; kind: Kind; from: number; until: number; offset: number; rate: number; flags: number; gains: [number, number][]; loop: boolean }
interface Kind { name: string; made: boolean; seconds: number; power: number[]; tops: number[] }
interface Thing { name: string; words: string; ms: number; x: number; y: number; wide: number; high: number; vx: number; vy: number; since: number }
interface Happening { what: string; ms: number }
interface Turn extends Happening { own: string; met: string; x: number; y: number }

const STEP = GAME_HEARD_STEP_MS;
/** What lasts this long without a break is music or the sound of a place, no answer to anything. */
const BED_MS = 8000, BED_FILE_S = 20;
/** A sound that belongs to what the state told starts so long before or after. The state is asked ten times a second. */
const NEAR = [400, 300] as const;
/** In dB over the music. From test games in which a person or a recording had judged the same (2026-12-30): fine ones lie between 0 and 10. */
const LOUD = 14, FAINT = -14;
/** Energy below which nobody hears anything (-60 LUFS). */
const SILENT = 1e-6;
/** Moments whose sum is worked out, and how much of it has to lie how far over the top before anybody hears it: a millisecond, half a dB. */
const CROWDED = { moments: 24, samples: 44, peak: 1.06 } as const;
const HEALTHY = /(?:^|[._])(?:\w+_)?(?:hp|health|hearts?|lives|life)$|(?:[a-z](?:Hp|Health|Hearts|Lives|Life))$/;
/** Goes on by itself: a clock, a way, a place. */
const PASSING = /time|clock|elapsed|sec(?:ond)?s?$|ms$|tick|frame|dist|step|seed$|progress|(?:^|[._])[xyz]$|[a-z][XYZ]$|(?:^|[._])v[xyz]$|cooldown|cd$|energy|mana|stamina|charge/i;
/** What a player wins. Other numbers that rise may be nobody's business. */
const WON = /(?:score|points?|coins?|gold|money|cash|gems?|stars?|keys?|kills?|defeated|level|combo|sold|found|collected|captured|cleared)$/i;
const AIRBORNE = /ground|airborne|on_?floor|jump/i;
const SCREEN = /(?:^|[._])(?:phase|screen|scene|state|status|mode|result|outcome)$/i;
const ENDING = /^(?:won|win|victory|lost|lose|loss|defeat(?:ed)?|dead|death|game_?-?over|cleared)$/i;
const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e9;
const db = (power: number): number => power > 1e-12 ? 10 * Math.log10(power) : -120;
const mean = (values: number[]): number => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
const middle = (values: number[]): number => { const sorted = [...values].sort((a, b) => a - b); return sorted[sorted.length >> 1] ?? 0; };
/** Whether one of these times, which only rise, lies between two others. */
const within = (times: readonly number[], from: number, until: number): boolean => { let low = 0, high = times.length; while (low < high) { const mid = (low + high) >> 1; if (times[mid]! < from) low = mid + 1; else high = mid; } return low < times.length && times[low]! <= until; };
const audible = (voice: Voice): boolean => voice.gains.some(([, gain]) => gain > 0.001);
const first = (name: string): string => /^[^-_ .\d]+/u.exec(name)?.[0] ?? name;
const grouped = <T, K>(list: Iterable<T>, by: (one: T) => K): Map<K, T[]> => { const groups = new Map<K, T[]>(); for (const one of list) { const key = by(one), group = groups.get(key); if (group) group.push(one); else groups.set(key, [one]); } return groups; };

export class GameListener {
  private voices = new Map<number, Voice>();
  private kinds = new Map<string, Kind>();
  private byId = new Map<number, Kind>();
  private pictures = new Map<number, { name: string; plain: boolean; wide: number; high: number }>();
  private layers = new Map<number, [number, number]>();
  private things = new Map<number, Thing>();
  private fields = new Map<string, unknown>();
  private news: { field: string; ms: number; from: unknown; to: unknown }[] = [];
  private inputs: Happening[] = [];
  private turns: Turn[] = [];
  private filmed: { name: string; ms: number; until: number }[] = [];
  private epoch = 0;
  /** When a page was opened after the first one. */
  private opened: number[] = [];
  /** The browser of this page has sound at all. */
  listening = false;
  private now = 0;

  constructor(private viewport: { width: number; height: number }) {}

  add(notes: unknown): void {
    if (!Array.isArray(notes)) return;
    for (const note of notes as unknown[]) {
      if (!Array.isArray(note)) continue;
      const [what, one, two, three] = note as unknown[];
      if (what === 's' && real(one) && Array.isArray(two)) this.moment(one, two, three);
      else if (what === 'f' && one && typeof one === 'object') this.state(one as Record<string, unknown>, real(two) ? two : this.now);
      else if (what === 'h') this.listening = true;
      else if (what === 'x') this.hidden = true;
      else if (what === 'b' && real(one) && typeof two === 'string') this.off.set(this.epoch + one, two.slice(0, GAME_HEARD_LIMITS.name));
      else if (what === 'k' && real(one) && typeof two === 'string') this.kind(one, two.slice(0, GAME_HEARD_LIMITS.name), three === 1);
      else if (what === 'a' && real(one) && real(two) && note.length === 8 && note.slice(3).every(real)) this.begin(one, two, note.slice(3) as number[]);
      else if (what === 'v' && real(one) && real(two) && real(three)) this.voices.get(this.epoch + one)?.gains.push([two, three]);
      else if (what === 'z' && real(one) && real(two)) { const voice = this.voices.get(this.epoch + one); if (voice) voice.until = Math.min(voice.until, two); }
      else if ((what === 'd' || what === 'i') && real(one) && (two === 'click' || two === 'press')) this.input(one, two, three, note[4]);
      else if (what === 'p' && real(one) && typeof two === 'string') this.pictures.set(one, { name: String(three || two), plain: !note[7] && Boolean(note[6]), wide: Number(note[4]) || 0, high: Number(note[5]) || 0 });
      else if (what === 'l' && real(one) && real(two) && real(note[4])) this.layers.set(one, [two, note[4]]);
      else if (what === 't' && real(one) && typeof two === 'string') { const thing = this.things.get(one); if (thing) thing.words = two; }
    }
  }
  /** The game loaded its page again, and counts its sounds and pictures anew. What still played ended with the old page. */
  again(ms: number): void {
    for (const voice of this.voices.values()) voice.until = Math.min(voice.until, ms);
    this.opened.push(ms); this.epoch += 1e7; this.byId.clear(); this.pictures.clear(); this.layers.clear(); this.things.clear(); this.fields.clear();
  }

  private kind(id: number, name: string, made: boolean): void {
    let kind = this.kinds.get(name); if (!kind) this.kinds.set(name, kind = { name, made, seconds: 0, power: [], tops: [] });
    this.byId.set(id, kind);
  }
  private begin(id: number, kindId: number, [from, until, offset, rate, flags]: number[]): void {
    const kind = this.byId.get(kindId); if (!kind || this.voices.size >= GAME_HEARD_LIMITS.voices) return;
    // What began while a page was opening is heard from there on.
    const late = Math.max(0, (this.opened.at(-1) ?? -Infinity) - from!);
    this.voices.set(this.epoch + id, { id: this.epoch + id, kindId, kind, from: from! + late, until: until === -1 ? Infinity : until!, offset: offset! + late / 1000 * rate!, rate: rate!, flags: flags!, gains: [], loop: Boolean(flags! & GAME_HEARD_FLAGS.loop) });
  }
  /** How loud the files are and which ones were never played, as the page tells it when the round is over. */
  files(told: unknown): void {
    const { files, unheard } = (told && typeof told === 'object' ? told : {}) as { files?: unknown; unheard?: unknown };
    for (const file of Array.isArray(files) ? files as unknown[] : []) {
      const [id, seconds, tops, levels] = Array.isArray(file) ? file as unknown[] : []; const kind = this.byId.get(id as number);
      if (!kind || !real(seconds) || typeof tops !== 'string' || typeof levels !== 'string') continue;
      kind.seconds = seconds; kind.tops = [...tops].map(top => (top.charCodeAt(0) - 35) / 64); kind.power = [...levels].map(level => level === '$' ? 0 : 10 ** ((level.charCodeAt(0) - 123) / 10));
    }
    this.unheard = [...new Set(Array.isArray(unheard) ? (unheard as unknown[]).filter((name): name is string => typeof name === 'string' && name.length > 0).map(name => name.slice(0, GAME_HEARD_LIMITS.name)) : [])];
  }
  private unheard: string[] = [];

  // ---- What happened

  private state(news: Record<string, unknown>, ms: number): void {
    for (const [field, to] of Object.entries(news)) {
      if (this.fields.has(field) && this.news.length < 60_000) this.news.push({ field, ms, from: this.fields.get(field), to });
      this.fields.set(field, to);
    }
  }
  private input(ms: number, kind: 'click' | 'press', what: unknown, under: unknown): void {
    if (this.inputs.length >= 20_000) return;
    const things = (Array.isArray(under) ? under : []).map(id => this.things.get(id as number)).filter(thing => thing !== undefined), words = things.find(thing => thing.words)?.words;
    this.inputs.push({ ms, what: kind === 'press' ? `press of ${String(what).replace(/^Key(?=[A-Z]$)|^Digit(?=\d$)/, '').slice(0, 40)}` : `click on ${words ? `"${words.slice(0, 40)}"` : things[0]?.name.slice(0, 60) || 'the screen'}` });
  }
  /** A moment of the plan, as the player that films it calls it. */
  film(names: string | string[] | undefined, ms: number, seconds: number): void { for (const name of [names ?? []].flat()) if (this.filmed.length < GAME_HEARD_LIMITS.each) this.filmed.push({ name: name.slice(0, GAME_HEARD_LIMITS.name), ms, until: ms + seconds * 1000 }); }
  /** Finds what turns round in flight, as a ball does that hits something. */
  private moment(ms: number, changes: unknown[], gone: unknown): void {
    this.now = ms; const window = this.viewport.height;
    for (const change of changes) {
      if (!Array.isArray(change) || change.length !== 13 || !change.every(real)) continue;
      const [id, pic, layer, , a, b, c, d, e, f] = change as number[], picture = this.pictures.get(pic!); if (!picture) continue;
      const [kx, ky] = this.layers.get(layer!) ?? [1, 1], x = (e! + (a! + c!) / 2) * kx, y = (f! + (b! + d!) / 2) * ky, wide = (Math.abs(a!) + Math.abs(c!)) * kx, high = (Math.abs(b!) + Math.abs(d!)) * ky, thing = this.things.get(id!);
      if (!thing || thing.name !== picture.name) { this.things.set(id!, { name: picture.name, words: thing?.words ?? '', ms, x, y, wide, high, vx: 0, vy: 0, since: ms }); continue; }
      const took = ms - thing.ms, vx = (x - thing.x) / took * 1000, vy = (y - thing.y) / took * 1000, speed = Math.hypot(vx, vy), before = Math.hypot(thing.vx, thing.vy);
      // A ball keeps flying. A piece that drops into its place only wobbles there.
      if (!(took > 0 && took < 100 && speed > window * 0.1 && speed < window * 3)) thing.since = ms;
      else if (picture.plain && Math.min(speed, before) > window * 0.3 && thing.since < ms - 300 && (vx * thing.vx + vy * thing.vy) / speed / before < 0.6 && this.turns.length < 20_000) this.bounce(thing, ms);
      Object.assign(thing, { ms, x, y, wide, high, vx: took < 100 ? vx : 0, vy: took < 100 ? vy : 0 });
    }
    if (Array.isArray(gone)) for (const id of gone) this.things.delete(id as number);
  }
  /** It has to turn at something that stands there. Otherwise it may turn for any reason. */
  private bounce(ball: Thing, ms: number): void {
    const size = Math.max(ball.wide, ball.high), own = first(ball.name); let least = size / 2, met = '';
    for (const { name, x, y, wide, high, ms: moved, vx, vy } of this.things.values()) {
      if (first(name) === own || moved > ms - 100 && Math.hypot(vx, vy) > this.viewport.height * 0.05 || Math.max(wide, high) > this.viewport.height * 0.3) continue;
      const gap = Math.hypot(Math.max(0, Math.abs(x - ball.x) - wide / 2), Math.max(0, Math.abs(y - ball.y) - high / 2)) - size / 2; if (gap < least) { least = gap; met = name; }
    }
    this.turns.push({ what: `${own} bounced off ${met}`, own, met, ms, x: ball.x, y: ball.y });
  }

  // ---- What sounded

  /** The volume of a voice at a moment, and the step of its file that plays then. */
  private at(voice: Voice, ms: number): [number, number] {
    let gain = 0; for (const [at, level] of voice.gains) { if (at > ms + STEP / 2 && gain) break; gain = level; if (at > ms) break; }
    const { seconds } = voice.kind; let at = voice.offset + (ms - voice.from) / 1000 * voice.rate; if (voice.loop && seconds) at %= seconds;
    return [gain, Math.floor(at * 1000 / STEP)];
  }
  /** Energy of a voice at a moment, for both speakers together. */
  private power(voice: Voice, ms: number): number {
    if (ms < voice.from || ms >= voice.until) return 0;
    const [gain, step] = this.at(voice, ms); return gain * gain * (voice.kind.power.length ? voice.kind.power[step] ?? 0 : 1.7);
  }

  /** The moments at which the peaks of all that plays could add up to too much. The page works out whether they do (`mix`). */
  crowded(durationMs: number): [number, [number, number, number, number, boolean][]][] {
    const steps = Math.ceil(durationMs / STEP), most = new Float64Array(steps), here = [...this.voices.values()].filter(voice => voice.id > this.epoch && voice.kind.tops.length && !(voice.flags & GAME_HEARD_FLAGS.limited));
    for (const voice of here) for (let i = Math.max(0, Math.floor(voice.from / STEP)); i < steps && i * STEP < voice.until; i++) { const [gain, step] = this.at(voice, Math.max(voice.from, i * STEP)); most[i]! += gain * Math.max(voice.kind.tops[step] ?? 0, voice.kind.tops[step + 1] ?? 0); }
    const taken: number[] = [];
    for (const i of [...most.keys()].filter(i => most[i]! > CROWDED.peak).sort((a, b) => most[b]! - most[a]!)) { if (taken.length >= CROWDED.moments) break; if (taken.every(other => Math.abs(other - i) >= 5)) taken.push(i); }
    return taken.map(i => [i * STEP, here.filter(voice => voice.from < (i + 1) * STEP && voice.until > i * STEP).map(voice => [voice.kindId, this.at(voice, Math.max(voice.from, i * STEP))[0], voice.offset + (i * STEP - voice.from) / 1000 * voice.rate, voice.rate, voice.loop])]);
  }
  /** What the page made of them: the highest sample, and how many lie over the top. */
  mixed(told: unknown): void {
    for (const moment of Array.isArray(told) ? told as unknown[] : []) { const [ms, peak, over] = Array.isArray(moment) ? moment as unknown[] : []; if (real(ms) && real(peak) && real(over) && over >= CROWDED.samples && peak >= CROWDED.peak) this.clipped.push({ ms, peak }); }
  }
  private clipped: { ms: number; peak: number }[] = [];
  /** The silent bus on the way of a voice, as it was when it started. */
  private off = new Map<number, string>();
  private hidden = false;
  /** Played on a bus that lets nothing through: the game did its part, and a setting made it silent. */
  private silenced(): Voice[] { return [...this.voices.values()].filter(voice => this.off.has(voice.id) && !audible(voice)); }

  report(durationMs: number): GameHeardReport {
    const { hush, ...told } = this.whole(durationMs), off = [...grouped(this.silenced(), voice => this.off.get(voice.id)!)].map(([name, voices]) => ({ name, times: voices.length })).filter(({ name, times }) => name || times > 2).slice(0, GAME_HEARD_LIMITS.each);
    // Without the loudness of one of them nobody can say what covers what. A tone made in a web page is as loud as its volume.
    const blind = [...this.voices.values()].some(voice => !voice.kind.power.length && !voice.kind.made && audible(voice));
    return { ...told, ...(blind ? { loud: null, over: [], flat: [] } : {}), ...(hush && !off.length && !this.hidden ? { hush } : {}), ...(off.length ? { off } : {}), ...(this.hidden ? { silent: [], unheard: [], loud: null, flat: [], hidden: true as const } : {}) };
  }
  private whole(durationMs: number): GameHeardReport {
    const silenced = new Set(this.silenced().map(voice => voice.id)), all = [...this.voices.values()].filter(voice => !silenced.has(voice.id)).map(voice => ({ ...voice, from: Math.max(0, voice.from), offset: voice.offset + Math.max(0, -voice.from) / 1000 * voice.rate, until: Math.min(voice.until, durationMs) })).filter(voice => voice.until > voice.from).sort((a, b) => a.from - b.from);
    const heard = all.filter(audible), beds = new Set<Kind>(), starts: Voice[] = [];
    for (const [kind, voices] of grouped(heard, voice => voice.kind)) {
      // Phaser plays a loop piece by piece, and some games start a long file anew when it has ended.
      let from = 0, last: Voice | undefined;
      for (const voice of voices) {
        const gap = last ? Math.abs(voice.from - last.until) : Infinity;
        if (gap > 1 && !(kind.seconds >= 5 && gap <= 200)) { from = voice.from; if (!(voice.flags & GAME_HEARD_FLAGS.again)) starts.push(voice); }
        if (voice.loop || voice.until - from >= BED_MS || kind.seconds >= BED_FILE_S) beds.add(kind);
        last = voice;
      }
    }
    starts.sort((a, b) => a.from - b.from);
    const effects = grouped(starts.filter(voice => !beds.has(voice.kind)), voice => voice.kind), count = [...effects.values()].reduce((sum, voices) => sum + voices.length, 0);
    const steps = Math.ceil(durationMs / STEP), bed = new Float64Array(steps), sum = new Float64Array(steps), music = new Map<Kind, number[]>();
    for (const voice of heard) for (let i = Math.floor(voice.from / STEP); i < steps && i * STEP < voice.until; i++) {
      const { kind } = voice, from = Math.max(voice.from, i * STEP), until = Math.min(voice.until, (i + 1) * STEP), power = this.power(voice, (from + until) / 2) * (until - from) / STEP; sum[i]! += power;
      if (beds.has(kind)) { bed[i]! += power; if (power > SILENT) { const loud = music.get(kind); if (loud) loud.push(power); else music.set(kind, [power]); } }
    }
    const sounds = [...effects].map(([{ name }, voices]) => ({ name, times: voices.length })).sort((a, b) => b.times - a.times), most = GAME_HEARD_LIMITS.sounds;
    return { sounds: sounds.slice(0, most), more: Math.max(0, sounds.length - most), music: [...beds].filter(kind => !kind.power.length || music.has(kind)).map(kind => ({ name: kind.name, loud: kind.power.length ? Math.round(db(mean(music.get(kind) ?? []))) : null })).slice(0, most), loud: integrated(sum),
      over: this.over(effects, bed, count), silent: this.silences(starts, durationMs), repeats: this.repeats(effects), flat: this.flat(sum), unheard: this.unheard.filter(name => !this.kinds.has(name)).slice(0, GAME_HEARD_LIMITS.unheard), muted: all.filter(voice => !voice.loop && !beds.has(voice.kind) && !audible(voice)).length, ...([...this.kinds.values()].some(kind => kind.made) ? { made: true as const } : {}), ...this.tooLoud(heard), ...this.hush(sum, durationMs) };
  }

  /** The effects a player hears far over the music. One big moment may: only when it happens all the time does the music drown. */
  private over(effects: Map<Kind, Voice[]>, bed: Float64Array, count: number): GameHeardReport['over'] {
    const found = [...effects].filter(([kind]) => kind.power.length).flatMap(([kind, voices]) => {
      const by = voices.flatMap(voice => {
        let loud = 0; for (let at = voice.from; at < Math.min(voice.until, voice.from + 2000); at += STEP) loud = Math.max(loud, (this.power(voice, at) + this.power(voice, at + STEP)) / 2);
        // The music as it usually is around there, not while it makes room for this very sound or just begins.
        const near = Array.from(bed.subarray(Math.max(0, Math.floor(voice.from / STEP) - 50), Math.floor(voice.from / STEP) + 50)).filter(power => power > SILENT);
        return near.length > 20 && loud > 0 ? [db(loud) - db(middle(near))] : [];
      });
      return by.length ? [{ name: kind.name, times: by.length, by: Math.round(middle(by)) }] : [];
    });
    const loud = found.filter(({ by }) => by >= LOUD), often = loud.reduce((sum, { times }) => sum + times, 0) >= count * 0.2;
    return found.filter(({ by, times }) => times > 1 && (by >= LOUD ? often || by >= LOUD + 8 : by <= FAINT)).sort((a, b) => Math.abs(b.by) - Math.abs(a.by)).slice(0, GAME_HEARD_LIMITS.each);
  }

  private silences(heard: Voice[], durationMs: number): GameHeardSilence[] {
    const starts = [...heard, ...this.silenced()].sort((a, b) => a.from - b.from), times = starts.map(voice => voice.from), kinds = [...grouped(starts, voice => voice.kind).values()].map(voices => voices.map(voice => voice.from)), found: (GameHeardSilence & { weight: number })[] = [];
    const tell = (what: string, all: number[], [before, after]: readonly [number, number], least: number, share: number, weight: number) => {
      const silent = all.filter(ms => !within(times, ms - before, ms + after)); if (silent.length >= least && silent.length >= all.length * share) found.push({ what, times: all.length, silent: silent.length, atMs: Math.round(silent[0]!), weight });
    };
    /** What changes several times within a moment is one happening. */
    const once = (all: number[]) => { let last = -Infinity; return all.filter(ms => ms - last > 300 && (last = ms, true)); };
    const byField = grouped(this.news, one => one.field), changes = new Map([...byField].map(([field, all]) => [field, all.map(one => one.ms)]));
    for (const [field, all] of byField) {
      const falls = all.filter(({ from, to }) => real(from) && real(to) && to < from), rises = all.filter(({ from, to }) => real(from) && real(to) && to > from).map(one => one.ms);
      if (HEALTHY.test(field)) {
        const hurt = once(falls.map(one => one.ms)); tell(`${field} fell`, hurt, NEAR, 2, 0.3, 3);
        // Where something sounds all the time, one sound has to come with it more often than by chance.
        let joined = 0; for (const list of kinds) { const near = hurt.filter(ms => within(list, ms - 250, ms + 200)).length; joined += Math.max(0, near - hurt.length * Math.min(1, list.length * 450 / durationMs)); }
        if (hurt.length >= 8 && joined < hurt.length * 0.4 && !found.some(one => one.what === `${field} fell`)) found.push({ what: `${field} fell`, times: hurt.length, silent: hurt.length, atMs: Math.round(hurt[0]!), others: true, weight: 3 });
      }
      else if (WON.test(field) && !falls.some(({ to }) => to !== 0) && rises.length >= 4 && all.every(({ to }) => Number.isInteger(to)) && middle(rises.slice(1).map((ms, i) => ms - rises[i]!)) >= 500) tell(`${field} rose`, once(rises), NEAR, 3, 0.5, 1);
      for (const [to, some] of grouped(all.filter(({ to }) => typeof to === 'string' && SCREEN.test(field) && ENDING.test(to)), one => one.to)) tell(`${field} became "${String(to)}"`, some.map(one => one.ms), [600, 1500], 1, 1, 4);
    }
    // Input that did something: a field changed that had been still. Steps are quiet in many games, a jump is not.
    const still = [...changes].filter(([field]) => !PASSING.test(field)).map(([, list]) => list), air = [...changes].filter(([field]) => AIRBORNE.test(field)).map(([, list]) => list);
    const did = (ms: number, lists: number[][]) => lists.some(list => within(list, ms + 1, ms + 250) && !within(list, ms - 350, ms));
    const acts = this.inputs.filter(({ ms, what }) => did(ms, /^press of (?:[WASD]|Arrow\w+)$/.test(what) ? air : still));
    for (const [what, all] of grouped(acts, one => one.what)) tell(`${what} did something`, all.map(one => one.ms), [60, 450], 4, 0.6, 2);
    const clicks = acts.filter(({ what }) => what.startsWith('click')); if (!found.some(one => one.what.startsWith('click'))) tell('a click did something', clicks.map(one => one.ms), [60, 450], 4, 0.6, 2);
    // Who turns at a key is steered, and what goes to and fro turns at the same two places.
    const pressed = this.inputs.map(one => one.ms), steered = new Set([...grouped(this.turns, one => one.own)].filter(([, all]) => all.filter(({ ms }) => within(pressed, ms - 250, ms)).length > all.length * 0.3).map(([own]) => own));
    for (const [what, all] of grouped(this.turns.filter(one => one.met && !steered.has(one.own)), one => one.what)) if (new Set(all.map(({ x, y }) => `${Math.round(x / 40)} ${Math.round(y / 40)}`)).size > Math.max(2, all.length / 4)) tell(what, all.map(one => one.ms), [200, 120], 4, 0.25, 2);
    return found.sort((a, b) => b.weight * b.silent - a.weight * a.silent).slice(0, GAME_HEARD_LIMITS.each).map(({ weight: _weight, ...one }) => one);
  }

  /** The same file again and again. What the player sets off with every press is the player's own doing. */
  private repeats(effects: Map<Kind, Voice[]>): GameHeardReport['repeats'] {
    const pressed = this.inputs.map(one => one.ms), found: GameHeardReport['repeats'] = [];
    for (const [{ name, made }, voices] of effects) {
      if (made || voices.some(voice => voice.flags & GAME_HEARD_FLAGS.varied)) continue;
      let best = { times: 0, ms: 0 }, run: Voice[] = [], low = 0, high = 0;
      const ends = () => {
        const answers = run.length > best.times ? run.filter(({ from }) => within(pressed, from - 100, from + 20)).length : 0;
        if (run.length > best.times && answers < run.length * 0.6) best = { times: run.length, ms: Math.round(run.at(-1)!.from - run[0]!.from) };
      };
      for (const voice of voices) {
        if (run.length && (voice.from - run.at(-1)!.from > 350 || Math.max(high, voice.rate) / Math.min(low, voice.rate) >= 1.2)) { ends(); run = []; }
        if (!run.length) low = high = voice.rate;
        run.push(voice); low = Math.min(low, voice.rate); high = Math.max(high, voice.rate);
      }
      ends(); if (best.times >= 8) found.push({ name, ...best });
    }
    return found.sort((a, b) => b.times - a.times).slice(0, GAME_HEARD_LIMITS.each);
  }

  private flat(sum: Float64Array): GameHeardReport['flat'] {
    const round = integrated(sum); if (round === null) return [];
    return this.filmed.flatMap(({ name, ms, until }) => {
      const loud = integrated(sum.subarray(Math.floor(ms / STEP), Math.ceil(until / STEP) + 5)) ?? -70; return loud <= round + 1 ? [{ name, atMs: Math.round(ms), loud }] : [];
    });
  }

  private tooLoud(heard: Voice[]): Pick<GameHeardReport, 'clips'> {
    const [worst] = [...this.clipped].sort((a, b) => b.peak - a.peak); if (!worst) return {};
    const playing = heard.filter(voice => voice.from < worst.ms + STEP && voice.until > worst.ms).map(voice => { const [gain, step] = this.at(voice, Math.max(voice.from, worst.ms)); return { name: voice.kind.name, power: gain * (voice.kind.tops[step] ?? 0) }; }).filter(one => one.power > 0.05).sort((a, b) => b.power - a.power);
    return { clips: { atMs: worst.ms, times: this.clipped.map(one => one.ms).sort((a, b) => a - b).filter((ms, i, all) => !i || ms - all[i - 1]! > 1000).length, by: Math.max(1, Math.round(20 * Math.log10(worst.peak))), sounds: [...new Set(playing.map(one => one.name))].slice(0, 4) } };
  }

  private hush(sum: Float64Array, durationMs: number): Pick<GameHeardReport, 'hush'> {
    const first = sum.findIndex(power => power > SILENT); if (first < 0) return {};
    let silent = 0, from = first, longest = 0, at = 0, waiting = false; const opened = new Set(this.opened.map(ms => Math.floor(ms / STEP)));
    // Silence before the first sound is the start of a game, and so it is when the game is opened again.
    for (let i = first; i < sum.length; i++) { waiting ||= opened.has(i); if (sum[i]! > SILENT) waiting = false; if (sum[i]! > SILENT || waiting) { from = i + 1; continue; } silent++; if (i + 1 - from > longest) { longest = i + 1 - from; at = from; } }
    const share = Math.round(silent * STEP / durationMs * 100);
    return longest * STEP >= 8000 || share >= 30 && longest * STEP >= 2000 ? { hush: { atMs: at * STEP, ms: longest * STEP, share } } : {};
  }
}

/** Loudness as ITU-R BS.1770 counts it: silence and what lies far below the rest does not make it quieter. */
function integrated(sum: Float64Array): number | null {
  const blocks: number[] = []; for (let i = 0; i + 4 <= sum.length; i++) blocks.push((sum[i]! + sum[i + 1]! + sum[i + 2]! + sum[i + 3]!) / 4);
  const loud = blocks.filter(power => power > 1e-7), level = mean(loud); return loud.length ? Math.round(db(mean(loud.filter(power => power > level / 10)))) : null;
}

const count = (value: unknown, least = 0): value is number => real(value) && Number.isInteger(value) && value >= least;
const plain = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;

/** A report as another program told it, field by field, or null when anything in it is wrong. */
export function checkedGameHeardReport(value: unknown): GameHeardReport | null {
  const input = value as Record<string, unknown> | null; if (!input || typeof input !== 'object') return null;
  let wrong = false;
  const list = <T>(items: unknown, most: number, copy: (one: Record<string, never>) => T | null): T[] => {
    if (!Array.isArray(items) || items.length > most) { wrong = true; return []; }
    return items.flatMap(item => { const one = item && typeof item === 'object' ? copy(item as Record<string, never>) : null; if (!one) wrong = true; return one ? [one] : []; });
  };
  const names = (items: unknown, most: number): string[] => { if (Array.isArray(items) && items.length <= most && items.every(plain)) return [...items as string[]]; wrong = true; return []; };
  const loudness = (one: unknown): one is number | null => one === null || real(one), { sounds, each, unheard } = GAME_HEARD_LIMITS;
  const report: GameHeardReport = {
    sounds: list(input.sounds, sounds, ({ name, times }) => plain(name) && count(times, 1) ? { name, times } : null), more: count(input.more) ? input.more : 0,
    music: list(input.music, sounds, ({ name, loud }) => plain(name) && loudness(loud) ? { name, loud } : null), loud: loudness(input.loud) ? input.loud : null,
    over: list(input.over, each, ({ name, times, by }) => plain(name) && count(times, 1) && real(by) ? { name, times, by } : null),
    silent: list(input.silent, each, ({ what, times, silent, atMs, others }) => plain(what) && count(times, 1) && count(silent, 1) && silent <= times && count(atMs) ? { what, times, silent, atMs, ...(others === true ? { others } : {}) } : null),
    repeats: list(input.repeats, each, ({ name, times, ms }) => plain(name) && count(times, 1) && count(ms) ? { name, times, ms } : null),
    flat: list(input.flat, each, ({ name, atMs, loud }) => plain(name) && count(atMs) && real(loud) ? { name, atMs, loud } : null),
    unheard: names(input.unheard, unheard), muted: count(input.muted) ? input.muted : 0, ...(input.made === true ? { made: true } : {}),
  };
  if (!count(input.more) || !count(input.muted) || !loudness(input.loud)) wrong = true;
  if (input.off !== undefined) report.off = list(input.off, each, ({ name, times }) => (name === '' || plain(name)) && count(times, 1) ? { name, times } : null);
  if (input.hidden === true) report.hidden = true;
  const { clips, hush } = input as { clips?: Record<string, never>; hush?: Record<string, never> };
  if (clips !== undefined) { if (clips && count(clips.atMs) && count(clips.times, 1) && real(clips.by)) report.clips = { atMs: clips.atMs, times: clips.times, by: clips.by, sounds: names(clips.sounds, 4) }; else wrong = true; }
  if (hush !== undefined) { if (hush && count(hush.atMs) && count(hush.ms) && count(hush.share)) report.hush = { atMs: hush.atMs, ms: hush.ms, share: hush.share }; else wrong = true; }
  return wrong ? null : report;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/**
 * What a player hears, in plain words and one line each. `wrong` leaves out what is only a list: what was heard, and what was loaded and not heard.
 * No round plays every sound of a game, so that list came with 109 checks of nine builds and hid the lines beside it.
 */
export function gameHeardLines(heard: GameHeardReport, { wrong = false } = {}): string[] {
  const { sounds, more, music, loud, over, silent, repeats, flat, unheard, muted, made, clips, hush, off = [], hidden } = heard;
  const played = (times: number) => times === 1 ? '1 sound was played' : `${times} sounds were played`;
  const aside = [...off.map(({ name, times }) => name ? `Sound: the bus ${name} is muted or turned down to nothing, and ${played(times)} there.` : `Sound: ${played(times)} with ${times === 1 ? 'its' : 'their'} own volume turned down to nothing.`),
    ...(hidden ? ['Sound: something else plays that cannot be told from outside, such as an AudioStreamPolyphonic. It is not counted here.'] : [])];
  if (!sounds.length && !music.length) return [...(hidden ? [] : [`Sound: nothing was heard in the whole round${muted ? `. ${muted} sounds started with their volume at zero` : ''}.`]), ...aside];
  const lines = wrong ? [...(sounds.length ? [] : ['Sound: no effects were heard.']), ...(music.length || made || aside.length ? [] : ['Sound: no music and no sound of the place.'])] : [[`Sound: ${sounds.length ? `${sounds.map(({ name, times }) => `${name} x${times}`).join(', ')}${more ? ` and ${more} more` : ''}` : 'no effects'}.`,
    music.length ? `Goes on and on: ${music.map(({ name, loud: level }) => `${name}${level === null ? '' : ` (${level} LUFS)`}`).join(', ')}.` : made ? 'What is made in code is not measured.' : aside.length ? '' : 'No music and no sound of the place.',
    loud === null || made ? '' : `The round as a whole: ${loud} LUFS.`].filter(Boolean).join(' ')];
  for (const { what, times, silent: without, atMs, others } of silent) lines.push(others ? `Sound: ${what} ${times} times, and no sound of its own goes with it: what is heard then plays all the time.` : `Sound: ${what} ${times} times, ${without === times ? times === 1 ? 'without' : 'always without' : `${without} times without`} a sound (first at ${seconds(atMs)}).`);
  const loudest = over.filter(({ by }) => by > 0), faint = over.filter(({ by }) => by < 0), told = (list: typeof over) => list.map(({ name, times, by }) => `${name} ${Math.abs(by)} dB (x${times})`).join(', ');
  if (loudest.length) lines.push(`Sound: louder than the music by so much that they cover it: ${told(loudest)}.`);
  if (faint.length) lines.push(`Sound: so far below the music that they are hard to hear: ${told(faint)}.`);
  for (const { name, times, ms } of repeats) lines.push(`Sound: ${name} played ${times} times within ${seconds(ms)} at nearly the same pitch. Does that annoy?`);
  for (const { name, atMs, loud: level } of flat) lines.push(`Sound: "${name}" at ${seconds(atMs)} is no louder than the rest of the round (${level} against ${loud} LUFS). Is that meant?`);
  if (clips) lines.push(`Sound: too much at once ${clips.times === 1 ? '' : `${clips.times} times or more, worst `}at ${seconds(clips.atMs)}: ${clips.sounds.join(' + ')} go ${clips.by} dB over what speakers can play, which crackles.`);
  if (hush) lines.push(`Sound: nothing at all for ${seconds(hush.ms)} from ${seconds(hush.atMs)} on, and in ${hush.share}% of the round.`);
  if (muted) lines.push(`Sound: ${muted} sounds started with their volume at zero.`);
  if (unheard.length && !wrong) lines.push(`Sound: loaded but not heard in this round: ${unheard.join(', ')}.`);
  return [...lines, ...aside];
}
