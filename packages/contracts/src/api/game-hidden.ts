/**
 * Says where and for how long a player could not see the hero, because something drawn in front covered them.
 *
 * In both test rounds of 2026-12-30 the hunter of swarm was gone behind each tree and inside the big Duke, while the
 * game's own checks knew at every moment where she stood. The page and the Godot process only measure how much of the painted
 * figure is covered (`game-hidden-page.ts`, the daemon's `playtest-godot-hidden.ts`). What that means is decided here, once.
 * The limits come from looking at the pictures of eight games: at three quarters a hat still shows above a gravestone, and
 * from four fifths on nobody finds her. It never fails a check, because hiding may be the game.
 */
export const GAME_HIDDEN = {
  /** Part of the figure that is covered when it is gone, and how much of it may show for a moment before it counts as back. */
  gone: 0.8, back: 0.7,
  /** A cover that turns see-through needs a moment, and somebody who runs past a pillar is back at once. */
  leastMs: 1000, gapMs: 250,
  /** Behind something that stands there it only counts with room to stay unseen, in widths of the figure: half a step shows who is behind a pillar. */
  room: 0.6,
  moments: 2000, things: 8, shots: 3, name: 60,
} as const;

/** One moment in which most of the hero was covered: game time, the covered part, by what, and the hero's place in the world. */
export type GameHiddenMoment = [ms: number, part: number, name: string, x: number, y: number];
export interface GameHidden {
  /** What covered the hero, by its picture. */
  name: string;
  /** The longest time at a stretch, how often it happened, and where the longest one was. */
  seconds: number; times: number; at: [number, number];
}

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e9;
const named = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= GAME_HIDDEN.name;
export const isGameHiddenMoment = (value: unknown): value is GameHiddenMoment => Array.isArray(value) && value.length === 5 && named(value[2]) && [value[0], value[1], value[3], value[4]].every(real);
export const isGameHidden = (value: unknown): value is GameHidden => { const one = value as GameHidden | null; return Boolean(one) && named(one!.name) && real(one!.seconds) && real(one!.times) && Array.isArray(one!.at) && one!.at.length === 2 && one!.at.every(real); };

/** What hid the hero for longer than a player puts up with, the worst first. */
export function gameHiddenOf(moments: readonly GameHiddenMoment[]): GameHidden[] {
  interface Stretch { from: number; to: number; gone: number; by: Map<string, number>; at: [number, number]; most: number }
  const all: Stretch[] = []; let now: Stretch | undefined;
  for (const [ms, part, name, x, y] of moments) {
    if (part < (now ? GAME_HIDDEN.back : GAME_HIDDEN.gone) || now && (ms < now.to || ms - now.to > GAME_HIDDEN.gapMs)) now = undefined;
    if (!now) { if (part < GAME_HIDDEN.gone) continue; all.push(now = { from: ms, to: ms, gone: 0, by: new Map(), at: [x, y], most: 0 }); }
    if (part >= GAME_HIDDEN.gone) now.gone += ms === now.from ? 100 : ms - now.to;
    now.to = ms; now.by.set(name, (now.by.get(name) ?? 0) + part);
    if (part > now.most) { now.most = part; now.at = [Math.round(x), Math.round(y)]; }
  }
  const things = new Map<string, GameHidden>(), lost = new Set<string>();
  for (const { from, to, gone, by, at } of all) {
    // A single moment is somebody passing.
    if (to - from < 150) continue;
    const name = [...by].reduce((a, b) => b[1] > a[1] ? b : a)[0], seconds = Math.round((to - from + 100) / 100) / 10, one = things.get(name);
    // Between the slots of a bar a cape shows again and again, and that is enough to follow the hero.
    if (gone >= Math.max(GAME_HIDDEN.leastMs - 1, (to - from) * 0.6)) lost.add(name);
    if (!one) things.set(name, { name, seconds, times: 1, at });
    else { one.times++; if (seconds > one.seconds) { one.seconds = seconds; one.at = at; } }
  }
  return [...things.values()].filter(({ name }) => lost.has(name)).sort((a, b) => b.seconds - a.seconds || b.times - a.times).slice(0, GAME_HIDDEN.things);
}

/** One line for each thing that hid the hero. What to do about it is said once. */
export const gameHiddenLines = (hidden: readonly GameHidden[], where: 'walk' | 'round'): string[] => hidden.map(({ name, seconds, times, at }, index) =>
  `Nobody could see the hero for ${seconds} s behind ${name} (at ${at.join(', ')})${times > 1 ? `, ${times} times in this ${where}` : ''}.${index ? '' : ' Unless hiding is the game, let the player still find them there: what covers them turns see-through, or their outline shows.'}`);
