import { checkedGameBlindRound, gameBlindPlayer } from './game-blind-players.js';
import { GAME_POINTER_LOCK } from './game-capture.js';
import { GAME_FAST_CLOCK } from './game-fast-playtest.js';
import type { GameVerifyScreenshot } from './game-project.js';
import { GAME_OWN_SIZE, GAME_PAINTED, GAME_PLACES, gameDice } from './game-enlarged-page.js';
import { GAME_WATCHER } from './game-watch-page.js';
import { GAME_VIEWPORT_DEFAULT, type GameViewport } from './game-viewport.js';

/**
 * What a game loses when its window is enlarged while it runs.
 *
 * On 2026-12-30 a first-time user played a new game in the preview beside the chat and then pressed the button that
 * enlarges it. Jam, honey, sugar, teapot and bin were gone, the hint still asked for the jam, and only stopping and
 * running the game again brought them back. Every check had passed, because each one opened the game anew at one size.
 *
 * The game starts twice on the same clock: once in the small window, which then grows, and once in the large one. What
 * a player sees after the fresh start has to be there after enlarging too. Compared are only pictures and words that
 * stand still in both, and what is found counts only when a second pair of starts with other dice shows it at the same
 * places. A game that is only scaled (`Scale.FIT`) can lose nothing and costs a twentieth of a second.
 */
export const GAME_ENLARGED = {
  /** The preview beside the chat in the app's window on a common screen: narrow and tall. */
  from: { width: 520, height: 820 } as GameViewport,
  to: { ...GAME_VIEWPORT_DEFAULT } as GameViewport,
  /** Game time before the window grows, after it, and until the second look. A game that builds its screen anew for the new window gets as much time as a fresh start had. */
  beforeMs: 1500, afterMs: 3000, betweenMs: 500,
  /** Longest way past a title, in game time. */
  leadMs: 8000,
  /** Real time for the whole check. A game that needs longer is not judged. */
  mostMs: 20_000,
  /** With less than this left it does not begin. */
  leastMs: 5000,
} as const;

/** One picture or line of words, wherever it stands. `id` holds within one page, `key` in every start of the game. */
export interface GamePlace {
  id: number; key: string; name: string; words: boolean; press: boolean;
  /** Left, top, right, bottom in window pixels. */
  box: [number, number, number, number];
  /** How much of it lies in the window, 0 to 1. */
  inside: number;
  /** A painted place of it lies open. */
  seen: boolean;
}
export interface GamePlaces { window: [number, number]; scenes: string[]; things: GamePlace[] }

/** One picture or line of words that a player misses or finds changed, `count` times. */
export interface GameEnlargedThing { kind: 'gone' | 'size' | 'elsewhere'; name: string; count: number; words?: true; larger?: true }
/** `opening`: as the game opens. `inside`: behind its title or menu, and only what the opening does not show as well. */
export interface GameEnlargedScreen { where: 'opening' | 'inside'; things: GameEnlargedThing[] }
export interface GameEnlargedReport {
  from: [number, number]; to: [number, number];
  screens: GameEnlargedScreen[];
  /** Enlarged on the left, a fresh start at that size on the right. */
  image?: GameVerifyScreenshot;
}
/** What a capture host hands over: two JPEGs of the first screen that lost something, in base64. */
export interface GameEnlargedCapture { report: GameEnlargedReport; after: string; fresh: string }

const real = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e7;
/** The answer of `GAME_PLACES`, read field by field. */
export function parseGamePlaces(text: unknown): GamePlaces | null {
  if (typeof text !== 'string') return null;
  const value = JSON.parse(text) as { window?: unknown; scenes?: unknown; things?: unknown } | null;
  if (!value || !Array.isArray(value.window) || value.window.length !== 2 || !value.window.every(real) || !Array.isArray(value.scenes) || !Array.isArray(value.things)) return null;
  const things = value.things.slice(0, 1500).flatMap((item: unknown): GamePlace[] => {
    if (!Array.isArray(item) || item.length !== 11) return [];
    const [id, key, name, words, press, left, top, right, bottom, inside, seen] = item as unknown[];
    return real(id) && typeof key === 'string' && typeof name === 'string' && real(left) && real(top) && real(right) && real(bottom) && real(inside)
      ? [{ id, key, name, words: words === 1, press: press === 1, box: [left, top, right, bottom], inside, seen: seen === 1 }] : [];
  });
  return { window: [value.window[0] as number, value.window[1] as number], scenes: value.scenes.map(String), things };
}

/** `gone`: no longer in the window. `size`: much smaller or larger. `elsewhere`: in the window, at another place. */
export interface GameEnlargedLoss { kind: GameEnlargedThing['kind']; key: string; name: string; words: boolean; press: boolean; fresh: GamePlace['box']; after: GamePlace['box'] }

const wide = ([left, , right]: GamePlace['box']) => right - left, high = ([, top, , bottom]: GamePlace['box']) => bottom - top;
const size = (box: GamePlace['box']) => Math.sqrt(Math.max(1, wide(box) * high(box)));
const far = (a: GamePlace['box'], b: GamePlace['box']) => Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);

/** The same thing in every look, by its key. A key whose number changed is left out. */
function kept(looks: readonly GamePlaces[]): Map<string, GamePlace[][]> {
  const found = new Map<string, GamePlace[][]>(), last = looks.at(-1)!, before = looks.slice(0, -1).map(({ things }) => new Map(things.map(thing => [thing.id, thing])));
  const counts = looks.map(({ things }) => { const count = new Map<string, number>(); for (const { key } of things) count.set(key, (count.get(key) ?? 0) + 1); return count; });
  for (const thing of last.things) {
    const row = [...before.map(look => look.get(thing.id)), thing];
    if (counts.some(count => count.get(thing.key) !== counts[0]!.get(thing.key)) || !row.every(one => one?.key === thing.key)) found.set(thing.key, []);
    else if (found.get(thing.key)?.length !== 0) found.set(thing.key, [...found.get(thing.key) ?? [], row as GamePlace[]]);
  }
  return found;
}
const calm = (row: readonly GamePlace[]) => row.every(({ box }) => far(box, row.at(-1)!.box) <= 12 && Math.abs(size(box) - size(row.at(-1)!.box)) <= size(row.at(-1)!.box) * 0.1);

/** What a player sees standing still in every look at the fresh start, and what became of it in the window that grew. */
export function gameEnlargedLosses(after: readonly GamePlaces[], fresh: readonly GamePlaces[]): GameEnlargedLoss[] {
  const across = fresh.at(-1)!.window[0], losses: GameEnlargedLoss[] = [], there = kept(after);
  for (const [key, wanted] of kept(fresh)) {
    const left = [...there.get(key) ?? []]; if (left.length !== wanted.length) continue;
    const open = wanted.filter(row => {
      const box = row.at(-1)!.box, at = left.findIndex(other => far(other.at(-1)!.box, box) <= Math.max(24, across * 0.03) && Math.abs(size(other.at(-1)!.box) / size(box) - 1) <= 0.25);
      if (at >= 0) left.splice(at, 1); return at < 0;
    });
    for (const [i, row] of open.entries()) {
      const other = left[i]!, { name, words, press, box } = row.at(-1)!, now = other.at(-1)!.box;
      // Once is enough: a choice that opens later may lie over it.
      if (!calm(row) || !row.some(({ seen }) => seen) || row.some(({ inside }) => inside < 0.6)) continue;
      const add = (kind: GameEnlargedLoss['kind']) => losses.push({ kind, key, name, words, press, fresh: box, after: now });
      if (other.every(({ inside }) => inside < 0.25)) add('gone');
      else if (!calm(other)) continue;
      else if (size(now) / size(box) < 0.7 || size(now) / size(box) > 1.43) add('size');
      else if (far(now, box) > across * 0.08) add('elsewhere');
    }
  }
  return losses;
}

/** What both pairs lost at the same places. Where something stands by the dice, it stands elsewhere in every start. */
export const gameEnlargedCertain = (first: readonly GameEnlargedLoss[], second: readonly GameEnlargedLoss[]): GameEnlargedLoss[] => first.filter(loss =>
  second.some(other => other.key === loss.key && other.kind === loss.kind && far(other.fresh, loss.fresh) <= 24 && far(other.after, loss.after) <= 24));

/** One hidden window of a capture host, with the game in it. */
export interface GameWindowPage {
  evaluate(code: string): Promise<unknown>;
  resize(viewport: GameViewport): Promise<void>;
  /** Base64 of what the window shows. */
  picture(): Promise<string>;
  close(): Promise<unknown>;
}
export interface GameWindowHost {
  /** Opens the game in a new window, as a new player. `scripts` run before the game's own. */
  open(viewport: GameViewport, scripts: readonly string[]): Promise<GameWindowPage>;
  delay(ms: number): Promise<unknown>;
  remainingMs(): number;
}

const SLICE_MS = 250;
/** Drives one page on the game's own clock. */
class Window {
  private now = 0;
  private constructor(readonly page: GameWindowPage, private readonly host: GameWindowHost) {}
  static async open(host: GameWindowHost, viewport: GameViewport, seed: number): Promise<Window> {
    const window = new Window(await host.open(viewport, [GAME_POINTER_LOCK, gameDice(seed), GAME_FAST_CLOCK]), host);
    await window.until(`(() => { const clock = window.__openpixoClock; if (!clock || !clock.quiet()) return false; if (clock.ready()) return true;
      const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.canvas && item.canvas.isConnected).at(-1), scenes = game && game.scene.getScenes(true);
      return Boolean(scenes && scenes.length && scenes.every(scene => !scene.load || !scene.load.isLoading()) && scenes.some(scene => scene.children.list.length)); })()`);
    await window.page.evaluate(GAME_WATCHER);
    await window.page.evaluate(GAME_PLACES);
    await window.page.evaluate('window.__openpixoClock.start(); window.__pixoDraw(false)');
    return window;
  }
  private async until(code: string): Promise<void> {
    while (await this.page.evaluate(code).catch(() => false) !== true) {
      if (this.host.remainingMs() < 500) throw new Error('The game was not ready in time');
      await this.host.delay(50);
    }
  }
  /** Only the last moment before a look is drawn. */
  async run(ms: number): Promise<void> {
    const goal = this.now + ms;
    await this.pass(goal - 50); await this.page.evaluate('window.__pixoDraw(true)'); await this.pass(goal); await this.page.evaluate('window.__pixoDraw(false)');
  }
  private async pass(goal: number): Promise<void> { while (this.now < goal - 1) await this.step(goal, false); }
  private async step(goal: number, playing: boolean): Promise<{ now: number; wish?: unknown }> {
    if (this.host.remainingMs() < 500) throw new Error('No time left');
    const reply = JSON.parse(String(await this.page.evaluate(`window.__openpixoClock.run(${goal}, ${SLICE_MS}, ${playing}, ${playing ? '{ hold: [], at: null }' : null}, 0)`))) as { now: number; wish?: unknown };
    this.now = reply.now; return reply;
  }
  async resize(viewport: GameViewport): Promise<void> {
    await this.page.resize(viewport);
    await this.until(`innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`);
    await this.page.evaluate('window.__openpixoClock.painted()');
  }
  /** Gets past a title or a menu as the player that does nothing, and says how many there were. Null when it never got into the game. */
  async lead(): Promise<number | null> {
    await this.page.evaluate(`window.__pixoBlind = ${gameBlindPlayer('still')}; window.__openpixoClock.play(window.__pixoBlind)`);
    const end = this.now + GAME_ENLARGED.leadMs;
    while (this.now < end - 1) {
      const reply = await this.step(Math.min(end, this.now + 100), true), round = checkedGameBlindRound(await this.page.evaluate('window.__pixoBlind.report()'));
      if (!round || round.over) return null;
      if (round.playedMs > 0) return round.menus;
      if (!reply.wish) continue;
      const wish = JSON.stringify(reply.wish);
      await this.page.evaluate(`window.__pixoHand(${wish}, true)`); await this.pass(this.now + 60);
      await this.page.evaluate(`window.__pixoHand(${wish}, false)`);
    }
    return null;
  }
  /** Where everything stands after each of these stretches of game time. */
  async looks(...after: readonly number[]): Promise<GamePlaces[]> {
    const all: GamePlaces[] = [];
    for (const ms of after) {
      await this.run(ms);
      const places = parseGamePlaces(await this.page.evaluate(`window.__pixoPlaces(${this.now})`)); if (!places) throw new Error('Nothing to look at');
      all.push(places);
    }
    return all;
  }
}

interface Stage { losses: GameEnlargedLoss[]; after: string; fresh: string }
/** The game as it opens, and inside of it when a title or menu lies before it. */
export async function gameEnlargedPair(host: GameWindowHost, seed: number, stages: readonly boolean[] = [true, true]): Promise<(Stage | null)[]> {
  const { from, to, beforeMs, afterMs, betweenMs } = GAME_ENLARGED, open = (viewport: GameViewport) => Window.open(host, viewport, seed);
  const enlarge = async (window: Window) => { await window.run(beforeMs); await window.resize(to); return window.looks(afterMs, betweenMs); };
  // As old as the other is after its window has grown, and as old as the other is altogether.
  const wait = (window: Window) => window.looks(afterMs, beforeMs, betweenMs);
  const stage = async (after: Window, fresh: Window, looks: readonly [GamePlaces[], GamePlaces[]]): Promise<Stage> => {
    const losses = gameEnlargedLosses(...looks), found = { losses, after: losses.length ? await after.page.picture() : '', fresh: losses.length ? await fresh.page.picture() : '' };
    await after.page.close(); return found;
  };
  const first = open(to), start = first.then(wait);
  const opening = (async () => {
    if (!stages[0]) { await start; return null; }
    const [small, wanted] = await Promise.all([open(from).then(async window => ({ window, looks: await enlarge(window) })), start]);
    return stage(small.window, await first, [small.looks, wanted]);
  })();
  const inside = (async () => {
    if (!stages[1]) return null;
    const [small, menus] = await Promise.all([open(from).then(async window => { await window.run(beforeMs + afterMs + betweenMs); return { window, menus: await window.lead() }; }), opening.then(() => first).then(window => window.lead())]);
    if (!menus || small.menus !== menus) return null;
    const fresh = await first; return stage(small.window, fresh, await Promise.all([enlarge(small.window), wait(fresh)]));
  })();
  return Promise.all([opening, inside]);
}

/** Whether the game draws at another size in another window. One that keeps its size is only scaled, and loses nothing. */
export async function gameFollowsWindow(page: Pick<GameWindowPage, 'evaluate' | 'resize'>): Promise<boolean> {
  const own = async () => JSON.stringify(await page.evaluate(GAME_OWN_SIZE) ?? null), before = await own(); if (before === 'null') return false;
  await page.resize(GAME_ENLARGED.from);
  await page.evaluate(GAME_PAINTED);
  return await own() !== before;
}

/** Null when nothing is lost, and when the game could not be judged: it never got ready, or its time was up. */
export async function runGameEnlarged(host: GameWindowHost): Promise<GameEnlargedCapture | null> {
  const end = Date.now() + Math.min(GAME_ENLARGED.mostMs, host.remainingMs()), timed: GameWindowHost = { open: host.open, delay: host.delay, remainingMs: () => end - Date.now() };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([judge(timed), new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, end - Date.now())); })]);
  } catch { return null; } finally { clearTimeout(timer); }
}
async function judge(host: GameWindowHost): Promise<GameEnlargedCapture | null> {
  const first = await gameEnlargedPair(host, 1), lost = first.map(stage => Boolean(stage?.losses.length)); if (!lost.includes(true)) return null;
  const second = await gameEnlargedPair(host, 2, lost), sure = first.map((stage, i) => gameEnlargedCertain(stage?.losses ?? [], second[i]?.losses ?? []));
  const { from, to } = GAME_ENLARGED, opening = things(sure[0]!), inside = things(sure[1]!.filter(loss => !sure[0]!.some(({ kind, key }) => kind === loss.kind && key === loss.key))), shown = opening.length ? first[0]! : first[1]!;
  return opening.length || inside.length ? { after: shown.after, fresh: shown.fresh, report: { from: [from.width, from.height], to: [to.width, to.height],
    screens: [...opening.length ? [{ where: 'opening' as const, things: opening }] : [], ...inside.length ? [{ where: 'inside' as const, things: inside }] : []] } } : null;
}

const MOST_THINGS = 40, MOST_NAME = 60;
/** The same picture several times is one thing. What can be pressed comes first, then the largest. */
function things(losses: readonly GameEnlargedLoss[]): GameEnlargedThing[] {
  const found = new Map<string, GameEnlargedThing>();
  for (const { kind, name, words, fresh, after } of [...losses].sort((a, b) => Number(b.press) - Number(a.press) || size(b.fresh) - size(a.fresh))) {
    const larger = kind === 'size' && size(after) > size(fresh), short = name.replace(/\s+/g, ' ').trim().slice(0, MOST_NAME), key = kind + larger + short, one = found.get(key);
    if (one) one.count++; else if (short) found.set(key, { kind, name: short, count: 1, ...words ? { words: true as const } : {}, ...larger ? { larger: true as const } : {} });
  }
  return [...found.values()].slice(0, MOST_THINGS);
}

/** Up to three by name, and how many more there are. */
export function gameEnlargedNames(all: readonly GameEnlargedThing[]): { names: string[]; more: number } {
  const names = all.slice(0, 3).map(({ name, count, words }) => (words ? `"${name}"` : name) + (count > 1 ? ` (${count})` : ''));
  return { names, more: all.slice(3).reduce((sum, { count }) => sum + count, 0) };
}
/** One sentence for each screen that lost something. The last one says what to do. */
export function gameEnlargedLines({ from, to, screens, image }: GameEnlargedReport): string[] {
  const list = (all: readonly GameEnlargedThing[]) => { const { names, more } = gameEnlargedNames(all); return more ? `${names.join(', ')} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!; };
  const many = (all: readonly GameEnlargedThing[]) => all.reduce((sum, { count }) => sum + count, 0) > 1;
  return screens.map(({ where, things: all }, i) => {
    const of = (kind: GameEnlargedThing['kind'], larger?: true) => all.filter(thing => thing.kind === kind && thing.larger === larger), gone = of('gone'), said: string[] = [];
    if (gone.length) said.push(`${list(gone)} ${many(gone) ? 'are' : 'is'} no longer in the window`);
    for (const [large, how] of [[undefined, 'much smaller'], [true, 'much larger']] as const) { const some = of('size', large); if (some.length) said.push(`${list(some)} ${many(some) ? 'are' : 'is'} ${how}`); }
    const moved = of('elsewhere'); if (moved.length) said.push(`${list(moved)} ${many(moved) ? 'stand' : 'stands'} somewhere else`);
    return `Enlarged while it runs (${from.join('x')} to ${to.join('x')}${where === 'inside' ? ', past its title or a menu' : ''}), ${said.join('; ')}. A fresh start at that size shows ${many(all) ? 'them' : 'it'} in place.`
      + (i < screens.length - 1 ? '' : ' Every player does this with the button beside the preview. When the window changes size (this.scale.on("resize", ...)), place everything again, each from its place in the design and not from where it stands at that moment.'
        + (image?.path ? ` Enlarged on the left, a fresh start on the right: ${image.path}` : ''));
  });
}

/** A report as stored or sent, rebuilt field by field and without its picture; null when anything in it is unknown. */
export function checkedGameEnlargedReport(value: unknown): GameEnlargedReport | null {
  const report = (value ?? {}) as Partial<GameEnlargedReport>, whole = (count: unknown, most: number): count is number => Number.isInteger(count) && (count as number) > 0 && (count as number) <= most;
  const window = (sides: unknown): [number, number] | null => Array.isArray(sides) && sides.length === 2 && whole(sides[0], 4000) && whole(sides[1], 4000) ? [sides[0], sides[1]] : null;
  const from = window(report.from), to = window(report.to); if (!from || !to || !Array.isArray(report.screens) || !report.screens.length || report.screens.length > 2) return null;
  const screens = report.screens.map((screen: Partial<GameEnlargedScreen> | null): GameEnlargedScreen | null => {
    if (!screen || (screen.where !== 'opening' && screen.where !== 'inside') || !Array.isArray(screen.things) || !screen.things.length || screen.things.length > MOST_THINGS) return null;
    const all = screen.things.map((thing: Partial<GameEnlargedThing> | null): GameEnlargedThing | null => thing && (thing.kind === 'gone' || thing.kind === 'size' || thing.kind === 'elsewhere') && typeof thing.name === 'string' && thing.name.length > 0 && thing.name.length <= MOST_NAME && whole(thing.count, 2000)
      ? { kind: thing.kind, name: thing.name, count: thing.count, ...thing.words === true ? { words: true as const } : {}, ...thing.larger === true ? { larger: true as const } : {} } : null);
    return all.every(thing => thing !== null) ? { where: screen.where, things: all } : null;
  });
  return screens.every(screen => screen !== null) ? { from, to, screens } : null;
}
