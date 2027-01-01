// SPDX-License-Identifier: Apache-2.0
/**
 * Draws the made-up fight of `encounter.ts` with one treatment on top, as SVG. The page that plays it and the pictures of
 * `pixo game hud preview` both come from here. What stands where, how big and how strong is worked out by the same code that a
 * game gets. Only the figures and the paint are made up.
 */
import type { CombatLabels, LabelFrame, LabelStyle } from '../web/pixo-labels.js';
import type { HealthFrame, HealthStyle, HealthView, HeartSocket } from '../web/pixo-health.js';
import type { Encounter, ScenarioId } from './encounter.js';

export const STAGE = { width: 480, height: 320 };
/** The code of the other files, handed in because this one runs in a page without a bundler. */
export interface StageTools {
  createEncounter(id: ScenarioId, seed?: number): Encounter;
  createCombatLabels(style: LabelStyle): CombatLabels;
  createHealthView(style: HealthStyle): HealthView;
  heartSockets(frame: HealthFrame, perHeart?: number): HeartSocket[];
}
export interface StageSide { part: 'damage-numbers' | 'health-bar' | 'hearts'; style: object }

/** Where somebody stands, how big, and whose health the bar shows. */
const PLACES: Record<string, { x: number; size: number; look: 'hero' | 'guard' | 'scout' | 'boss' }> = {
  hero: { x: 112, size: 1, look: 'hero' }, guard: { x: 296, size: 1.08, look: 'guard' }, scout: { x: 402, size: 0.86, look: 'scout' }, boss: { x: 318, size: 1.5, look: 'boss' },
};
const GROUND = 252, TALL = 100, FLASH = 110, SWING = 140;
const WATCHED = ['boss', 'hero', 'guard'];
/** Roles, as a game would fill them from its own palette. */
const INK = { dark: '#15131f', normal: '#fff6df', critical: '#ffc145', heal: '#8ff0a4', fill: '#e2504f', trail: '#ffd9a0', gain: '#8ff0a4', empty: '#3a2533', danger: '#ffffff' };
const COLOURS = {
  hero: { cloth: '#4f7cc9', dark: '#33528c', skin: '#f2c9a0', steel: '#dfe6f2' }, guard: { cloth: '#8a5a9c', dark: '#5d3a6e', skin: '#9fb0c8', steel: '#e8e2d4' },
  scout: { cloth: '#4f9c83', dark: '#2f6a59', skin: '#a9c98f', steel: '#e8e2d4' }, boss: { cloth: '#9c4b4b', dark: '#642c33', skin: '#d8a15e', steel: '#f3e6c8' },
} as const;

const tenth = (value: number): number => Math.round(value * 10) / 10;
/** Halfway to white, for somebody who was just hit. */
const pale = (colour: string): string => '#' + [1, 3, 5].map(at => Math.round((parseInt(colour.slice(at, at + 2), 16) + 255) / 2).toString(16).padStart(2, '0')).join('');
const clean = (words: string): string => words.replace(/[&<>"]/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!);
/** Drawn twice, because not everything that reads SVG knows an outline behind the letters. */
const words = (x: number, y: number, size: number, text: string, colour: string, more = ''): string => {
  const at = `x="${tenth(x)}" y="${tenth(y)}" font-size="${tenth(size)}" text-anchor="middle" font-family="Arial, 'Microsoft YaHei', sans-serif" font-weight="900" ${more}`;
  return `<text ${at} fill="${INK.dark}" stroke="${INK.dark}" stroke-width="${tenth(size / 4.5)}" stroke-linejoin="round">${clean(text)}</text><text ${at} fill="${colour}">${clean(text)}</text>`;
};

/** A figure of plain shapes. `lift` goes from 0 to 1 while it raises its weapon, and `struck` is the moment it brings it down. */
function figure(id: string, hurt: boolean, lift: number, struck: boolean, down: boolean): string {
  const { x, size, look } = PLACES[id]!, { cloth, dark, skin, steel } = COLOURS[look], side = look === 'hero' ? 1 : -1, turn = struck ? 70 : 24 - lift * 64, paint = (colour: string) => hurt ? pale(colour) : colour;
  const head = look === 'guard' ? `<path d="M-15 -79 a15 16 0 0 1 30 0 v9 h-30 z" fill="${paint(steel)}"/><rect x="-3" y="-80" width="14" height="5" fill="${INK.dark}"/>`
    : `<circle cy="-76" r="15" fill="${paint(skin)}"/>${look === 'boss' ? `<path d="M-13 -84 l-10 -18 l17 9 z M13 -84 l10 -18 l-17 9 z" fill="${paint(steel)}"/>` : `<path d="M-16 -77 a16 17 0 0 1 32 0 l-6 -5 h-20 z" fill="${paint(dark)}"/>`}<circle cx="6" cy="-76" r="2.4" fill="${INK.dark}"/>`;
  return `<g transform="translate(${x} ${GROUND}) scale(${tenth(size * 10) / 10})"><ellipse rx="34" ry="7" fill="#000" opacity="0.28"/><g transform="scale(${side} 1)${down ? ' rotate(-84)' : ''}">`
    + `<path d="M-13 -24 h10 v24 h-13 z M3 -24 h10 l3 24 h-13 z" fill="${paint(dark)}"/><path d="M-17 -60 q17 -9 34 0 l4 40 h-42 z" fill="${paint(cloth)}"/><path d="M-20 -26 h40 v6 h-40 z" fill="${paint(dark)}"/>${head}`
    + `<g transform="translate(13 ${tenth(-52 - lift * 12)}) rotate(${tenth(turn)})"><path d="M-4 -4 h24 v9 h-24 z" fill="${paint(cloth)}"/><path d="M18 -32 l4 -12 l4 12 v34 h-8 z" fill="${paint(steel)}"/><path d="M13 0 h18 v5 h-18 z" fill="${INK.dark}"/></g></g></g>`;
}
/** High above somebody who is about to strike: the thing that numbers must not hide. */
const warning = (id: string, lift: number): string => {
  const { x, size } = PLACES[id]!, y = GROUND - TALL * size - (id === 'boss' ? 22 : 52);
  return lift > 0 ? `<g opacity="${tenth(Math.min(1, lift * 2))}"><circle cx="${x}" cy="${tenth(y)}" r="12" fill="#e2504f" stroke="${INK.dark}" stroke-width="3"/><path d="M${x - 2} ${tenth(y - 7)} h4 l-1 8 h-2 z M${x - 2} ${tenth(y + 3)} h4 v4 h-4 z" fill="#fff"/></g>` : '';
};
const SCENE = `<defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#3b4b78"/><stop offset="0.7" stop-color="#c98a78"/><stop offset="1" stop-color="#e8b48a"/></linearGradient></defs>`
  + `<rect width="${STAGE.width}" height="${STAGE.height}" fill="url(#sky)"/><path d="M0 214 L70 158 L128 196 L214 132 L300 200 L372 150 L480 210 V260 H0 z" fill="#56527a" opacity="0.75"/>`
  + `<path d="M0 226 Q120 208 240 222 T480 216 V320 H0 z" fill="#47593f"/><path d="M0 244 Q160 232 300 242 T480 238 V320 H0 z" fill="#5d7449"/><path d="M0 292 Q180 276 480 290 V320 H0 z" fill="#4a5f3c"/>`;

/** The bar of a boss stands at the top of the window, anybody else's over the head. */
function drawBar(frame: HealthFrame, id: string): string {
  const fixed = id === 'boss', wide = fixed ? 260 : 76, high = fixed ? 16 : 9, x = fixed ? (STAGE.width - wide) / 2 : PLACES[id]!.x - wide / 2, y = fixed ? 26 : GROUND - TALL * PLACES[id]!.size - 22;
  const box = (from: number, to: number, colour: string) => to > from ? `<rect x="${tenth(x + Math.round(wide * from))}" y="${y}" width="${Math.round(wide * to) - Math.round(wide * from)}" height="${high}" fill="${colour}"/>` : '';
  return `<rect x="${x - 3}" y="${y - 3}" width="${wide + 6}" height="${high + 6}" rx="4" fill="${INK.dark}"/>${frame.danger ? `<rect x="${x - 4.5}" y="${y - 4.5}" width="${wide + 9}" height="${high + 9}" rx="5" fill="none" stroke="${INK.danger}" stroke-width="2" opacity="${tenth(0.3 + 0.7 * frame.glow)}"/>` : ''}`
    + box(0, 1, INK.empty) + box(0, frame.trail, INK.trail) + box(0, frame.fill, INK.fill) + box(frame.gain, frame.fill, INK.gain) + (fixed ? words(STAGE.width / 2, y + high + 20, 14, frame.text, INK.normal) : '');
}
const HEART = 'M0 7 C-14 -3 -9 -13 -3.5 -12 Q0 -11 0 -7 Q0 -11 3.5 -12 C9 -13 14 -3 0 7 z';
function drawHearts(sockets: HeartSocket[], frame: HealthFrame): string {
  const half = (share: number, colour: string, i: number, name: string) => share <= 0 ? '' : share >= 1 ? `<path d="${HEART}" fill="${colour}"/>` : `<clipPath id="${name}${i}"><rect x="-14" y="-16" width="14" height="28"/></clipPath><path d="${HEART}" fill="${colour}" clip-path="url(#${name}${i})"/>`;
  return sockets.map(({ full, leaving }, i) => `<g transform="translate(${36 + i * 38} 40) scale(1.5)"><path d="${HEART}" fill="${INK.empty}" stroke="${frame.danger ? INK.danger : INK.dark}" stroke-width="${frame.danger ? tenth(3 + frame.glow) : 3}"/>${half(full + leaving, INK.trail, i, 'lost')}${half(full, INK.fill, i, 'kept')}</g>`).join('');
}

export function createStage(tools: StageTools, scenario: ScenarioId, side: StageSide, seed?: number) {
  const fight = tools.createEncounter(scenario, seed), numbers = side.part === 'damage-numbers' ? tools.createCombatLabels(side.style as LabelStyle) : null, health = numbers ? null : tools.createHealthView(side.style as HealthStyle);
  const watched = WATCHED.find(id => fight.bodies().some(one => one.id === id))!, hurt = new Map<string, number>();
  let nowMs = 0;
  const read = () => { const body = fight.bodies().find(one => one.id === watched)!; health?.set(body.hp, body.max, nowMs); };
  read();

  return {
    durationMs: fight.durationMs, fight,
    /** One step of the game: what counted goes to the treatment, and nothing comes back from it. */
    advance(toMs: number): void {
      for (const hit of fight.advance(toMs)) { if (hit.hpAfter < hit.hpBefore) hurt.set(hit.target, hit.atMs); numbers?.push(hit); }
      nowMs = toMs;
      read();
    },
    /** What the treatment says now, as the game's code works it out. */
    shown(): { texts: { target: string; text: string }[]; bar?: { fill: number; trail: number; text: string } } {
      const frame = health?.sample(nowMs);
      return { texts: numbers?.sample(nowMs).map(({ target, text }) => ({ target, text })) ?? [], ...(frame ? { bar: { fill: frame.fill, trail: frame.trail, text: frame.text } } : {}) };
    },
    /** The inside of an SVG with the size of `STAGE`. */
    draw(): string {
      const threats = fight.state().threats, bodies = fight.bodies();
      const lifts = new Map(bodies.map(({ id, hp }) => [id, hp <= 0 ? 0 : Math.max(0, ...threats.filter(one => one.by === id && nowMs >= one.fromMs && nowMs < one.atMs).map(one => Math.min(1, (nowMs - one.fromMs) / 180)))]));
      const figures = (bodies.some(one => one.id === 'hero') ? '' : figure('hero', false, 0, false, false))
        + bodies.map(({ id, hp }) => figure(id, nowMs - (hurt.get(id) ?? -FLASH) < FLASH, lifts.get(id)!, hp > 0 && threats.some(one => one.by === id && nowMs >= one.atMs && nowMs - one.atMs < SWING), hp <= 0)).join('') + bodies.map(({ id }) => warning(id, lifts.get(id)!)).join('');
      const frame = health?.sample(nowMs), colour = (label: LabelFrame) => INK[label.kind];
      return SCENE + figures
        + (numbers?.sample(nowMs).sort((a, b) => Number(a.kind === 'critical') - Number(b.kind === 'critical')).map(label => { const { x, size } = PLACES[label.target]!; return words(x + label.x, GROUND - TALL * size - 6 + label.y, 23 * label.scale, label.text, colour(label), `opacity="${tenth(label.alpha * 10) / 10}"`); }).join('') ?? '')
        + (!frame ? '' : side.part === 'hearts' ? drawHearts(tools.heartSockets(frame, (side.style as { perHeart?: number }).perHeart), frame) : drawBar(frame, watched));
    },
    calm(on: boolean): void { (numbers ?? health)!.style.reducedMotion = on; },
  };
}
export type Stage = ReturnType<typeof createStage>;

/** The same fight for several treatments at once, step by step, so that stopping, stepping and going back always meet the same moments. */
export function createShow(tools: StageTools, scenario: ScenarioId, sides: StageSide[], { stepMs, seed, calm }: { stepMs: number; seed?: number; calm?: boolean }) {
  let step = 0, reduced = calm ?? false, stages: Stage[] = [];
  const begin = () => { step = 0; stages = sides.map(side => createStage(tools, scenario, side, seed)); for (const stage of stages) if (reduced) stage.calm(true); };
  begin();
  const steps = Math.ceil(stages[0]!.durationMs / stepMs);
  const go = (to: number): void => {
    const aim = Math.max(0, Math.min(steps, Math.round(to)));
    if (aim < step) begin();
    while (step < aim) { step++; for (const stage of stages) stage.advance(step * stepMs); }
  };
  return {
    steps, go,
    step: () => step,
    nowMs: () => step * stepMs,
    stages: (): readonly Stage[] => stages,
    calm(on: boolean): void { reduced = on; for (const stage of stages) stage.calm(on); },
  };
}

/** Everything that the page says, in the creator's language. */
export interface ShowWords { lang: string; title: string; note: string; play: string; pause: string; back: string; on: string; slow: string; calm: string; time: string; names: string[] }

/** Runs in the page: plays the sides on one clock at normal speed, in slow motion or one picture at a time. */
export function playShow(tools: StageTools, scenario: ScenarioId, sides: StageSide[], options: { stepMs: number; seed: number; calm: boolean; words: ShowWords }): void {
  const { words: say, stepMs } = options, show = createShow(tools, scenario, sides, options), find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const views = [...document.querySelectorAll('svg')], play = find<HTMLButtonElement>('play'), time = find<HTMLInputElement>('time'), slow = find<HTMLInputElement>('slow'), calm = find<HTMLInputElement>('calm'), clock = find('clock');
  let running = true, past = 0, before = 0;
  time.max = String(show.steps);
  const draw = () => {
    // Everything in it comes from numbers of the code above and from escaped words.
    show.stages().forEach((stage, i) => { views[i]!.innerHTML = stage.draw(); });
    time.value = String(show.step());
    clock.textContent = `${(show.nowMs() / 1000).toFixed(2)} s`;
    play.textContent = running ? say.pause : say.play;
  };
  const stop = (to: number) => { running = false; show.go(to); draw(); };
  play.onclick = () => { running = !running; if (running && show.step() >= show.steps) show.go(0); draw(); };
  find('back').onclick = () => stop(show.step() - 1);
  find('on').onclick = () => stop(show.step() + 1);
  time.oninput = () => stop(Number(time.value));
  calm.checked = options.calm;
  calm.onchange = () => { show.calm(calm.checked); draw(); };
  const frame = (at: number) => {
    past += Math.min(100, at - (before || at)) * (slow.checked ? 0.25 : 1); before = at;
    if (!running) past = 0;
    else if (past >= stepMs) { const go = Math.floor(past / stepMs); past -= go * stepMs; show.go(show.step() >= show.steps ? 0 : show.step() + go); draw(); }
    requestAnimationFrame(frame);
  };
  draw();
  requestAnimationFrame(frame);
}
