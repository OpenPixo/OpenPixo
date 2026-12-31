/**
 * How a whole round went, over its time: when somebody pressed something, the game's own numbers, and what it was doing.
 *
 * A beginner won a new game on the first try and had seventeen seconds without any danger in it (2026-12-31). In a duel the
 * hero kept 66 of 70 health, and three fights of an auto battle were won with nobody hurt. Every test round had passed, and
 * a dozen pictures of places showed none of it. A rule in words had been tried and changed nothing. So the round is drawn on
 * one line of time below those pictures, with the same player's round in the version before. It shows and does not judge:
 * a quiet game has quiet rounds.
 */
export interface GameCourse {
  ms: number;
  /** When a key or the mouse went down. */
  presses: number[];
  /** From when to when a key or a button was held, or the pointer moved. Walking is no waiting. */
  holds: [number, number][];
  /** The longest time in which the same was held and nothing else was done: ten seconds of digging with two keys down are no busy ten seconds. */
  same?: { atMs: number; ms: number };
  /** What the game said it was doing (`phase`, `screen`, `scene` or `mode` in its state), and from when. */
  phases: { atMs: number; name: string }[];
  /** The numbers of the state that say most about the round, health first. Each stands until the next one. */
  numbers: { field: string; points: [number, number][] }[];
}

export const GAME_COURSE = { numbers: 5, points: 240, pause: 2000, presses: 3000, holds: 1500, phases: 80, text: 600 } as const;

/** State fields that sink when something is hurt. A game may call them something of its own, so what is beside a "max" counts too. */
const HEALTHY = /(?:^|[._])(?:\w+_)?(?:hp|health|hearts?|lives|life|hull|integrity)$|(?:[a-z](?:Hp|Health|Hearts|Lives|Life))$/;
export function isHealthField(field: string, before: number, other: (name: string) => unknown): boolean {
  if (HEALTHY.test(field)) return !/max|best|total/i.test(field);
  const max = ['max_' + field, field.replace(/(^|\.)(\w)(\w*)$/, (_, dot: string, first: string, rest: string) => `${dot}max${first.toUpperCase()}${rest}`)].map(other).find(real);
  return max !== undefined && before <= max && !/energy|mana|oil|ammo|stamina|time/i.test(field);
}

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e9;
/** Places, settings and what is chosen say nothing about how a round goes. */
const ASIDE = /(?:^|[._])(?:x|y|z|vx|vy|seed|music|sfx|volume|sound|effects|fx|zoom|fps|frames?|ticks?|cursor|selected|index|id|angle|tilt|facing|dir|direction|heading|max\w*|best\w*|total\w*|target\w*)$|[a-z](?:X|Y|Z|Volume|Index|Seed|Id|Angle|Facing|Dir|Direction|Max)$/;
/** A clock that only runs forward is the line of time itself. One that runs down is a danger. */
const CLOCK = /time|second|elapsed|clock|tick|timer|(?:^|[._])(?:ms|age|t)$/i;
const DOING = /(?:^|[._])(?:phase|screen|scene|mode)$/;
/** One line for everybody in a list: `team.0.hp` and `team.1.hp` together. A game that counts its foes below zero keeps them apart. */
const together = (field: string): string => field.replace(/(^|[._])(-?)\d+(?=[._]|$)/g, '$1$2*');

type Points = [number, number][];
/** The lowest and the highest of every short while, so that no fall is lost. */
function thinned(points: Points, most: number): Points {
  if (points.length <= most) return points;
  const kept = new Set<number>([0, points.length - 1]), size = points.length / Math.floor((most - 2) / 2);
  for (let start = 0; start < points.length; start += size) {
    let low = Math.floor(start), high = low;
    for (let i = low; i < Math.min(points.length, Math.floor(start + size)); i++) { if (points[i]![1] < points[low]![1]) low = i; if (points[i]![1] > points[high]![1]) high = i; }
    kept.add(low).add(high);
  }
  return [...kept].sort((a, b) => a - b).slice(0, most).map(i => points[i]!);
}

/** Takes the notes of a round as they come (`GameWatcher`). */
export class GameCourseNotes {
  private presses: number[] = [];
  private holds: [number, number][] = [];
  private since: number | null = null;
  private steady: number | null = null;
  private same: { atMs: number; ms: number } | null = null;
  private told = new Map<string, Points>();
  private doing = new Map<string, { atMs: number; name: string }[]>();
  press(ms: number): void { this.presses.push(Math.round(ms)); this.other(Math.round(ms)); }
  /** A key or a button more, or one less, than was held until now. */
  grip(ms: number, down: boolean): void {
    if (down && this.presses.at(-1) !== Math.round(ms)) this.press(ms); else this.other(Math.round(ms));
  }
  private other(at: number, held = true): void {
    if (this.steady !== null && at - this.steady > (this.same?.ms ?? 0)) this.same = { atMs: this.steady, ms: at - this.steady };
    this.steady = held && this.since !== null ? at : null;
  }
  /** Whether anything is held from now on. */
  hand(ms: number, held: boolean): void {
    if (held) { this.since ??= Math.round(ms); this.steady ??= Math.round(ms); }
    else if (this.since !== null) { this.busy(this.since, Math.round(ms)); this.since = null; this.other(Math.round(ms), false); }
  }
  /** The pointer went somewhere else. A player is asked ten times a second, so steering with it is one long hold. */
  moved(ms: number): void { this.busy(Math.round(ms), Math.round(ms) + 150); this.other(Math.round(ms)); }
  private busy(from: number, to: number): void {
    const last = this.holds.at(-1);
    if (last && from <= last[1] + 100) last[1] = Math.max(last[1], to); else if (this.holds.length < GAME_COURSE.holds) this.holds.push([from, to]);
  }
  state(ms: number, field: string, value: unknown): void {
    const at = Math.round(ms);
    if (typeof value === 'string' && DOING.test(field) && value) {
      const list = this.doing.get(field) ?? []; this.doing.set(field, list);
      if (list.at(-1)?.name !== value) list.push({ atMs: at, name: value.slice(0, 40) });
    }
    if (!real(value)) return;
    const list = this.told.get(field);
    if (!list) this.told.set(field, [[at, value]]); else if (list.length < 40_000) list.push([at, value]);
  }
  report(seen: number): GameCourse | null {
    // A key goes down after the last look at the game, too.
    const ms = Math.max(Math.round(seen), this.presses.at(-1) ?? 0, this.since ?? 0, this.holds.at(-1)?.[0] ?? 0);
    const first = (field: string) => this.told.get(field)?.[0]?.[1];
    const groups = new Map<string, string[]>();
    for (const field of this.told.keys()) { const name = together(field); groups.set(name, [...groups.get(name) ?? [], field]); }
    const lines = [...groups].flatMap(([field, members]) => {
      if (ASIDE.test(field)) return [];
      const points: Points = [];
      if (members.length === 1) points.push(...this.told.get(members[0]!)!);
      else {
        const now = new Map<string, number>(); let sum = 0;
        for (const [at, value, member] of members.flatMap(member => this.told.get(member)!.map(([at, value]) => [at, value, member] as const)).sort((a, b) => a[0] - b[0])) {
          sum += value - (now.get(member) ?? 0); now.set(member, value);
          if (points.at(-1)?.[0] === at) points.at(-1)![1] = sum; else points.push([at, sum]);
        }
      }
      const changes = points.filter(([, value], i) => i && value !== points[i - 1]![1]).length, falls = points.filter(([, value], i) => i && value < points[i - 1]![1]).length;
      // It starts again with every round, and still only runs forward.
      if (!changes || (CLOCK.test(field) && falls * 4 < changes)) return [];
      const health = members.some(member => isHealthField(member, first(member) ?? 0, first));
      return [{ field: field.slice(0, 80), points: thinned(points, GAME_COURSE.points), weight: (health ? 100 : falls ? 40 : 0) + Math.min(changes, 30) }];
    });
    this.hand(ms, false);
    const course = ({ points }: { points: Points }) => String(points);
    const numbers = lines.sort((a, b) => b.weight - a.weight).filter((line, i) => lines.findIndex(other => course(other) === course(line)) === i).slice(0, GAME_COURSE.numbers).map(({ field, points }) => ({ field, points }));
    const phases = [...this.doing.values()].sort((a, b) => b.length - a.length)[0]?.slice(0, GAME_COURSE.phases) ?? [];
    if (this.presses.length < 2 && !numbers.length) return null;
    return { ms, presses: this.presses.slice(0, GAME_COURSE.presses), holds: this.holds.map(([from, to]) => [from, Math.min(to, ms)]), ...(this.same && { same: this.same }), phases, numbers };
  }
}

/** The longest time in which nothing was pressed or held, between two of them: what came before the first and after the last says little. */
export function gameCourseGap({ presses, holds }: Pick<GameCourse, 'presses' | 'holds'>): { atMs: number; ms: number } | null {
  let longest: { atMs: number; ms: number } | null = null, idle: number | null = null;
  for (const [from, to] of [...presses.map((ms): [number, number] => [ms, ms]), ...holds].sort((a, b) => a[0] - b[0])) {
    if (idle !== null && from > idle && from - idle > (longest?.ms ?? 0)) longest = { atMs: idle, ms: from - idle };
    idle = Math.max(idle ?? 0, to);
  }
  return longest;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const plain = (value: number) => String(Math.round(value * 10) / 10);
/** The same as the drawing, for whoever reads the words first. A built-in player presses without a reason, so its presses say nothing. */
export function gameCourseText(course: GameCourse, options: { blind?: boolean } = {}): string {
  const gap = options.blind ? null : gameCourseGap(course), parts = gap ? [`longest time with nothing pressed or held ${seconds(gap.ms)}, from ${seconds(gap.atMs)} on`] : [];
  if (!options.blind && course.same && course.same.ms > GAME_COURSE.pause) parts.push(`longest time with the same keys held ${seconds(course.same.ms)}, from ${seconds(course.same.atMs)} on`);
  for (const { field, points } of course.numbers.slice(0, 3)) {
    const values = points.map(([, value]) => value), first = points[0]![1], low = Math.min(...values);
    parts.push(`${field} ${plain(first)} at first, ${low < first ? `${plain(low)} at its lowest` : `${plain(Math.max(...values))} at its highest`}, ${plain(points.at(-1)![1])} at the end`);
  }
  return parts.join('; ');
}

const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 10_000_000;
const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 80 && !/[\u0000-\u001f\u007f]/.test(value);
/** From an agent's own process or a file, copied field by field. Null when it is none. */
export function checkedGameCourse(value: unknown): GameCourse | null {
  const { ms, presses, holds, same, phases, numbers } = (value ?? {}) as Record<string, unknown>, stretch = same as GameCourse['same'];
  if (!whole(ms) || !Array.isArray(presses) || presses.length > GAME_COURSE.presses || !presses.every(whole)
    || !Array.isArray(holds) || holds.length > GAME_COURSE.holds || !holds.every(one => Array.isArray(one) && one.length === 2 && one.every(whole) && one[0]! <= one[1]!)
    || (same !== undefined && !(whole(stretch?.atMs) && whole(stretch?.ms)))
    || !Array.isArray(phases) || phases.length > GAME_COURSE.phases || !phases.every(one => whole(one?.atMs) && named(one?.name))
    || !Array.isArray(numbers) || numbers.length > GAME_COURSE.numbers
    || !numbers.every(one => named(one?.field) && Array.isArray(one.points) && one.points.length > 0 && one.points.length <= GAME_COURSE.points
      && one.points.every((point: unknown) => Array.isArray(point) && point.length === 2 && whole(point[0]) && real(point[1])))) return null;
  return { ms, presses: [...presses] as number[], holds: holds.map(([from, to]: [number, number]) => [from, to]), ...(stretch && { same: { atMs: stretch.atMs, ms: stretch.ms } }), phases: phases.map(({ atMs, name }) => ({ atMs, name })),
    numbers: numbers.map(({ field, points }) => ({ field, points: points.map(([at, number]: [number, number]) => [at, number]) })) };
}
