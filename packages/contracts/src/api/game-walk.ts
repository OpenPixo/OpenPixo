import { GAME_HIDDEN, gameHiddenLines, gameHiddenOf, isGameHidden, isGameHiddenMoment, type GameHidden, type GameHiddenMoment } from './game-hidden.js';
import { GAME_MAP_WALK_FAULTS, type GameMapWalkFaultKind } from './game-map-walk.js';
import type { GameEngineId, GameVerifyScreenshot } from './game-project.js';

/**
 * Walks a game's hero over everything with the real keys, and writes down where its feet went and what touched it.
 *
 * In the test round of 2026-12-29 at least six of sixteen games counted something else than they showed: people
 * walked through painted tables (night-shop), through tents and a well (camp-day), and a boss pushed the knight
 * along without ever hurting him (boss-duel). The games' own reports and test players said that all was well.
 * Ten of the twelve 2D games decide in their own code what is solid and what hits, so there are no shapes of the
 * engine to draw. The keys and the picture are what every such game has, so this looks from outside and asks the
 * game for nothing but its health, if it tells.
 *
 * It also notes where everybody else went. In the round of 2026-12-30 the guests of a shop stood in its furniture,
 * followers walked through the camp's kitchen and orcs beside their painted road, and a walk that knew only the hero saw none of it.
 */

/** Where the world lies in one picture: a place (x, y) is at (x * at[0] + at[1], y * at[2] + at[3]), as parts of the picture. */
export interface GameWalkView { picture: string; at: [number, number, number, number] }
/** One picture of the game that stands in the world, and how many of its copies. */
export interface GameWalkThing { name: string; count: number }
/** One moving picture that touched the hero: for how long, the health lost meanwhile, and how far it once pushed the hero without costing any. */
export interface GameWalkTouch { name: string; seconds: number; lost: number; pushed: number }
/** The moment health went down, or with none lost, the hero was pushed: its picture, the hero's place in it as parts of the picture, and what touched it. */
export interface GameWalkHit { picture: string; box: [number, number, number, number]; lost: number; by: string[] }
/** Others who walked there, by the name of their pictures: how many, and what they went through for which part of their way. */
export interface GameWalkOther { name: string; count: number; through: { name: string; part: number }[] }
export type GameWalkEnd = 'everywhere' | 'time' | 'no-hero' | 'keys-stopped' | 'hero-gone';

/** A walk that says little about the place: the part of it that the feet went over, if the game tells how large it is, where it got no further, how often it was there, and whether it fell. */
export interface GameWalkShort { part?: number; at: [number, number]; times: number; fell: boolean }

/** What a walk found out, without the places. Both a trace and a report have it. */
export interface GameWalkFacts {
  /** What answered to the keys: its picture's name and its size in the world. */
  hero?: { name: string; size: [number, number] };
  /** Whether the keys move it in every direction, or only sideways. */
  way?: 'all' | 'sides';
  ended: GameWalkEnd;
  /** Things the feet went through, and things that stopped it. The same name can be in both. */
  crossed: GameWalkThing[]; stoppedBy: GameWalkThing[];
  /** The state field read as the hero's health. Absent when the game tells none. */
  health?: string;
  touched: GameWalkTouch[];
  /** Health lost while no moving picture touched the hero. */
  lostApart: number;
  /** Part of the time in which the hero was outside of the picture. */
  unseen: number;
  /** Absent when nobody else was seen, and in what was written before 2026-12-30. */
  others?: GameWalkOther[];
}
export interface GameWalkTrace extends GameWalkFacts {
  views: GameWalkView[];
  /** The feet in the world, in order. Null where the hero was moved by something else, such as a door. */
  trail: ([number, number] | null)[];
  /** Where a held key moved it no further: the feet, and the direction. */
  stops: [number, number, number, number][];
  /** Where the hero was last seen before it was gone or started over. */
  lost: [number, number][];
  hits: GameWalkHit[];
  /** All that the game's camera may show, as [left, top, right, bottom] in the world. Absent when it has no bounds, and in what was written before 2026-12-31. */
  place?: [number, number, number, number];
  /** With the longest ways of each, their feet in the world. */
  others?: (GameWalkOther & { ways: [number, number][][] })[];
  /** When something in front covered most of the hero, and a picture of the first moments. Absent in what was written before 2026-12-31. */
  hidden?: { moments: GameHiddenMoment[]; shots: { picture: string; name: string; box: [number, number, number, number] }[] };
}
export interface GameWalkReport extends GameWalkFacts {
  /** How many places of each kind are marked in the picture. */
  steps: number; stops: number; lost: number;
  /** Only when the walk is no proof for the place. Then the playtest did not pass and nobody has walked there. */
  short?: GameWalkShort;
  /** What a player could not see the hero behind, the worst first. */
  hidden?: GameHidden[];
  /** The game's own picture with the feet, the stops and the losses drawn into it. */
  image?: GameVerifyScreenshot;
  /** The moments in which health went down or nobody could see the hero, side by side. */
  hits?: GameVerifyScreenshot;
  /** Where the walk and the maps of the project disagree, one sentence each. */
  maps?: string[];
  /** The maps the project had when the hero went through it. */
  places?: string[];
  /** The one it was held against, found by its painting in the pictures of the walk, and in what the two disagree. Absent when none was found there. */
  place?: { name: string; file: string; wrong: GameMapWalkFaultKind[] };
}

export const GAME_WALK_LIMITS = { durationMs: 180_000, views: 8, trail: 6000, stops: 800, lost: 40, things: 24, hits: 6, others: 12, through: 8, ways: 40, steps: 200, name: 80, maps: 24, places: 200, sentence: 400, chars: 512 * 1024 } as const;
/** The engines whose pictures on the screen can be told apart, and so a hero among them. */
export const canWalkGame = (engine: GameEngineId): boolean => engine === 'phaser' || engine === 'godot';
/** Named as the pictures of a film are, so a capture host keeps them apart from the frames of the report. */
export const isGameWalkPicture = (label: unknown): label is string => typeof label === 'string' && /^pixo-(?:walk|hit|hidden)#\d$/u.test(label);

const real = (value: unknown, max = 1e7): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max;
const reals = (value: unknown, length: number): boolean => Array.isArray(value) && value.length === length && value.every(item => real(item));
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= GAME_WALK_LIMITS.name;
const whole = (value: unknown, max: number): boolean => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
const list = (value: unknown, max: number, valid: (item: never) => boolean): boolean => Array.isArray(value) && value.length <= max && value.every(item => valid(item as never));
const ENDS: readonly GameWalkEnd[] = ['everywhere', 'time', 'no-hero', 'keys-stopped', 'hero-gone'];
const isThing = (item: GameWalkThing) => Boolean(item) && text(item.name) && whole(item.count, 1e5);
const isOther = (item: GameWalkOther) => isThing(item) && list(item.through, GAME_WALK_LIMITS.through, (one: GameWalkOther['through'][number]) => Boolean(one) && text(one.name) && real(one.part, 1) && one.part >= 0);

function facts(value: GameWalkFacts): GameWalkFacts | null {
  if (!value || typeof value !== 'object' || !ENDS.includes(value.ended) || !real(value.unseen, 1) || value.unseen < 0 || !real(value.lostApart) || value.lostApart < 0
    || !list(value.crossed, GAME_WALK_LIMITS.things, isThing) || !list(value.stoppedBy, GAME_WALK_LIMITS.things, isThing)
    || !list(value.touched, GAME_WALK_LIMITS.things, (item: GameWalkTouch) => Boolean(item) && text(item.name) && real(item.seconds) && real(item.lost) && real(item.pushed))
    || (value.others !== undefined && !list(value.others, GAME_WALK_LIMITS.others, isOther))
    || (value.health !== undefined && !text(value.health)) || (value.way !== undefined && value.way !== 'all' && value.way !== 'sides')
    || (value.hero !== undefined && (!value.hero || !text(value.hero.name) || !reals(value.hero.size, 2)))) return null;
  const things = (from: GameWalkThing[]) => from.map(({ name, count }) => ({ name, count }));
  return { ended: value.ended, unseen: value.unseen, crossed: things(value.crossed), stoppedBy: things(value.stoppedBy), lostApart: value.lostApart,
    touched: value.touched.map(({ name, seconds, lost, pushed }) => ({ name, seconds, lost, pushed })), ...(value.health ? { health: value.health } : {}), ...(value.way ? { way: value.way } : {}),
    ...(value.hero ? { hero: { name: value.hero.name, size: [value.hero.size[0], value.hero.size[1]] } } : {}),
    ...(value.others?.length ? { others: value.others.map(({ name, count, through }) => ({ name, count, through: through.map(({ name, part }) => ({ name, part })) })) } : {}) };
}

/** What a walk wrote down, checked: it comes from the game's own page or process. Null when it is not this. */
export function parseGameWalkTrace(json: unknown): GameWalkTrace | null {
  if (typeof json !== 'string' || json.length > GAME_WALK_LIMITS.chars) return null;
  let value: GameWalkTrace;
  try { value = JSON.parse(json) as GameWalkTrace; } catch { return null; }
  const found = facts(value), { views, trail, stops, lost, hits, hidden, place } = value ?? {};
  if (!found || (place !== undefined && !reals(place, 4)) || !list(views, GAME_WALK_LIMITS.views, (view: GameWalkView) => Boolean(view) && isGameWalkPicture(view.picture) && reals(view.at, 4))
    || !list(trail, GAME_WALK_LIMITS.trail * 2, (at: unknown) => at === null || reals(at, 2)) || !list(stops, GAME_WALK_LIMITS.stops, (stop: unknown) => reals(stop, 4))
    || !list(lost, GAME_WALK_LIMITS.lost, (at: unknown) => reals(at, 2))
    || !list(hits, GAME_WALK_LIMITS.hits, (hit: GameWalkHit) => Boolean(hit) && isGameWalkPicture(hit.picture) && reals(hit.box, 4) && real(hit.lost) && list(hit.by, 8, (name: unknown) => text(name)))
    || (hidden !== undefined && (!hidden || !list(hidden.moments, GAME_HIDDEN.moments, isGameHiddenMoment) || !list(hidden.shots, GAME_HIDDEN.shots, (shot: { picture: string; name: string; box: unknown }) => Boolean(shot) && isGameWalkPicture(shot.picture) && text(shot.name) && reals(shot.box, 4))))) return null;
  const { others, ...rest } = found, ways = others?.map((_, index) => value.others![index]!.ways) ?? [];
  if (!ways.every(some => list(some, GAME_WALK_LIMITS.ways, (way: unknown) => list(way, GAME_WALK_LIMITS.steps, (at: unknown) => reals(at, 2)))) || ways.flat().length > GAME_WALK_LIMITS.ways) return null;
  return { ...rest, views, trail, stops, lost, hits, ...(place ? { place } : {}), ...(others ? { others: others.map((other, index) => ({ ...other, ways: ways[index]! })) } : {}), ...(hidden ? { hidden: { moments: hidden.moments, shots: hidden.shots.map(({ picture, name, box }) => ({ picture, name, box })) } } : {}) };
}
/** Below this part of a place a walk says little about it. The walks of the test rounds that went on until time ran out saw nine tenths. */
const SMALL = 1 / 3;
const isShort = (short: GameWalkShort) => Boolean(short) && reals(short.at, 2) && whole(short.times, GAME_WALK_LIMITS.trail) && typeof short.fell === 'boolean' && (short.part === undefined || real(short.part, 1) && short.part >= 0);
/** Whether a walk saw too little of the place to say anything about it. A room the hero cannot leave, walked into every corner, is a whole one however far the camera could go. */
function walkedShort({ hero, way, ended, trail, place }: GameWalkTrace): GameWalkShort | undefined {
  const tries: [number, number][][] = [[]]; for (const at of trail) if (at) tries.at(-1)!.push(at); else if (tries.at(-1)!.length) tries.push([]);
  const feet = tries.flat(), begin = feet[0], sides = way === 'sides';
  if (!hero || !begin || (!sides && ended === 'everywhere')) return undefined;
  const range = (axis: 0 | 1) => { const all = feet.map(at => at[axis]); return all.reduce((most, at) => Math.max(most, at)) - all.reduce((least, at) => Math.min(least, at)); };
  const wide = place ? place[2] - place[0] : 0, high = place ? place[3] - place[1] : 0, part = wide > 0 && (sides || high > 0) ? Math.min(1, range(0) / wide * (sides ? 1 : range(1) / high)) : undefined;
  const near = Math.max(...hero.size) * 2, beside = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < near && (sides || Math.abs(a[1] - b[1]) < near);
  // It fell where a try ended lower than it ever stood in it. Three times at one spot, and never beyond it, is a hole the walk cannot get over.
  const falls = sides ? tries.filter(one => one.length > 8 && one.at(-1)![1] - Math.max(...one.slice(0, -6).map(([, y]) => y)) > hero.size[1] * 0.5).map(one => one.at(-1)!) : [];
  const [hole] = falls.map(at => ({ at, times: falls.filter(other => beside(other, at)).length })).filter(({ at, times }) => times > 2 && !feet.some(([x]) => (x - at[0]) * Math.sign(at[0] - begin[0]) > near)).sort((a, b) => b.times - a.times);
  if (!hole && (part === undefined || part >= SMALL)) return undefined;
  const far = ([x, y]: [number, number]) => sides ? Math.abs(x - begin[0]) : Math.hypot(x - begin[0], y - begin[1]), end = hole?.at ?? feet.reduce((best, at) => far(at) > far(best) ? at : best);
  return { ...(part === undefined ? {} : { part: Math.round(part * 1000) / 1000 }), at: [Math.round(end[0]), Math.round(end[1])], times: hole?.times ?? tries.filter(one => one.some(at => beside(at, end))).length, fell: Boolean(hole) };
}

export function gameWalkReport(trace: GameWalkTrace, images: Pick<GameWalkReport, 'image' | 'hits'> = {}, maps: string[] = [], places: string[] = [], place?: GameWalkReport['place']): GameWalkReport {
  const { views: _views, trail, stops, lost, hits: _hits, others, hidden, place: _place, ...found } = trace, unseen = hidden ? gameHiddenOf(hidden.moments) : [], short = walkedShort(trace);
  return { ...found, ...(short ? { short } : {}), ...(unseen.length ? { hidden: unseen } : {}), ...(others ? { others: others.map(({ ways: _ways, ...other }) => other) } : {}), steps: trail.filter(Boolean).length, stops: stops.length, lost: lost.length, ...images, ...mapSentences(maps), ...mapPlaces(places), ...(place ? { place } : {}) };
}
const mapSentences = (maps: unknown): Pick<GameWalkReport, 'maps'> => {
  const said = Array.isArray(maps) ? maps.filter((line): line is string => typeof line === 'string' && line.length > 0).slice(0, GAME_WALK_LIMITS.maps).map(line => line.slice(0, GAME_WALK_LIMITS.sentence)) : [];
  return said.length ? { maps: said } : {};
};
const mapPlaces = (places: unknown): Pick<GameWalkReport, 'places'> => {
  const names = Array.isArray(places) ? places.filter(text).slice(0, GAME_WALK_LIMITS.places) : [];
  return names.length ? { places: names } : {};
};
/** A map file of the project. Whoever reads it later looks whether it is still there. */
const isMapPlace = (place: NonNullable<GameWalkReport['place']>) => Boolean(place) && text(place.name) && typeof place.file === 'string' && place.file.length <= 400
  && /^(?![/\\])(?!.*(?:^|[/\\])\.\.(?:[/\\]|$))[^:\0]+\.json$/u.test(place.file) && list(place.wrong, GAME_MAP_WALK_FAULTS.length, (kind: GameMapWalkFaultKind) => GAME_MAP_WALK_FAULTS.includes(kind));
/** The facts of a report that came from an agent's own process, or null. Its pictures are looked up on disk instead. */
export function checkedGameWalkReport(value: Omit<GameWalkReport, 'image' | 'hits'>, images: Pick<GameWalkReport, 'image' | 'hits'> = {}): GameWalkReport | null {
  const found = facts(value), { hidden, place, short } = value ?? {};
  return found && (short === undefined || isShort(short)) && (place === undefined || isMapPlace(place)) && (hidden === undefined || list(hidden, GAME_HIDDEN.things, isGameHidden)) && whole(value.steps, GAME_WALK_LIMITS.trail * 2) && whole(value.stops, GAME_WALK_LIMITS.stops) && whole(value.lost, GAME_WALK_LIMITS.lost)
    ? { ...found, ...(short ? { short: { ...(short.part === undefined ? {} : { part: short.part }), at: [short.at[0], short.at[1]], times: short.times, fell: short.fell } } : {}), ...(hidden?.length ? { hidden: hidden.map(({ name, seconds, times, at }) => ({ name, seconds, times, at })) } : {}), steps: value.steps, stops: value.stops, lost: value.lost, ...images, ...mapSentences(value.maps), ...mapPlaces(value.places),
      ...(place ? { place: { name: place.name, file: place.file, wrong: [...new Set(place.wrong)] } } : {}) } : null;
}

const named = (things: GameWalkThing[]) => things.map(({ name, count }) => count > 1 ? `${name} (${count})` : name).join(', ');
const percent = (part: number) => `${Math.max(1, Math.round(part * 100))}%`;
/** Less than this of a way is a step on its edge. */
const BRUSH = 0.03;
const othersLines = ({ others = [] }: GameWalkReport): string[] => {
  const went = others.map(({ name, through }) => ({ name, through: through.filter(({ part }) => part >= BRUSH).slice(0, 4) })).filter(({ through }) => through.length);
  return [...(others.length ? [`Others walked there too, blue in the picture: ${named(others)}.`] : []),
    ...(went.length ? [`${went.map(({ name, through }) => `${name} went through ${through.map((one, index) => `${one.name} for ${percent(one.part)}${index ? '' : ' of their way'}`).join(' and ')}`).join('; ')}. Wrong for anything a player takes for solid.`] : [])];
};
/** Why a walk proves nothing about the rest of the place, and what does. Empty when it saw enough of it. */
export function gameWalkShortLines({ short, ended }: Pick<GameWalkReport, 'short' | 'ended'>): string[] {
  if (!short) return [];
  const { part, times, fell } = short, at = `(${short.at.join(', ')})`, saw = part === undefined ? 'The walk did not see the whole place' : `The walk saw only ${percent(part)} of the place`, late = ended === 'time' && times < 3;
  return [`${saw}: ${fell ? `the hero fell at ${at} ${times} times and never got past it` : late ? `time ran out at ${at}` : `the hero got no further than ${at}${times > 1 ? `, ${times} times` : ''}`}. Nobody has walked the rest, so this did not pass. `
    + (late ? 'Give it a longer --duration, or begin further on with a --script.' : 'Bring the hero past that spot with a --script that presses what a player presses there, and --walk goes on from where it ends. Or play the whole place with a --player, without --walk.')];
}
/** What a walk says in words, one line each: for the command line, and for an agent that has not opened the picture yet. */
export function gameWalkLines(walk: GameWalkReport): string[] {
  if (!walk.hero) return ['No hero found: nothing on the screen answered to WASD or the arrow keys. Bring the game to where the hero walks with --script, or let a --player answer its menus. It looks among flat pictures, so a 3D hero is not found.', ...othersLines(walk)];
  const lines = [`Hero: ${walk.hero.name}, ${Math.round(walk.hero.size[0])} x ${Math.round(walk.hero.size[1])}${walk.way === 'sides' ? ', walks sideways and jumps' : ''}.`];
  if (walk.crossed.length) lines.push(`Its feet went through: ${named(walk.crossed)}. Right for a rug or a shadow, wrong for anything a player takes for solid.`);
  if (walk.stoppedBy.length) lines.push(`Stopped it: ${named(walk.stoppedBy)}.`);
  lines.push(...othersLines(walk));
  lines.push(...gameHiddenLines(walk.hidden ?? [], 'walk'));
  if (walk.lost) lines.push(`It was lost ${walk.lost} ${walk.lost === 1 ? 'time' : 'times'}, marked in the picture.`);
  if (walk.health && walk.touched.length) lines.push(`Touched it: ${walk.touched.map(({ name, seconds, lost, pushed }) => `${name} ${seconds} s, ${lost ? `${lost} health lost` : 'no health lost'}${pushed > walk.hero!.size[1] ? `, once pushed it ${Math.round(pushed)} without costing health` : ''}`).join('; ')}.`);
  if (walk.lostApart) lines.push(`Lost ${walk.lostApart} health while no moving picture touched it.`);
  if (!walk.health) lines.push('The game state names no health of the hero, so what hits it was not measured. --health names the field, such as --health ship.hull.');
  if (walk.unseen > 0.02) lines.push(`It was outside of the picture ${Math.round(walk.unseen * 100)}% of the time.`);
  // What cut it short is said by `gameWalkShortLines`, before everything else.
  if (walk.short) return lines;
  if (walk.ended === 'keys-stopped') lines.push('The keys stopped moving it before it had been everywhere: a menu may have opened, or it is stuck.');
  if (walk.ended === 'hero-gone') lines.push('It was lost again and again before it had been everywhere.');
  if (walk.ended === 'time') lines.push('Time ran out before it had been everywhere. A longer --duration shows more.');
  return lines;
}

/** The state fields that tell a hero's health by themselves. A boss's own is not it. Others are named with --health. */
export const GAME_WALK_HEALTH = '^(?:player|hero|my)?_?(?:hp|health|hearts?|lives|life)$';

/** Names of pictures that go about without feet on the ground. */
export const GAME_WALK_FLIES = '(?:^|[^a-z])(?:bats?|birds?|crows?|ravens?|owls?|eagles?|gulls?|pigeons?|bees?|wasps?|flys?|flies|flying|floats?|floating|hover|moths?|butterfl(?:y|ies)|firefl(?:y|ies)|dragonfl(?:y|ies)|ghosts?|spirits?|wisps?|fair(?:y|ies)|balloons?|drones?|clouds?|lea(?:f|ves)|petals?|feathers?|snow|snowflakes?|rain|smoke|fog|mist|dust|sparks?|sparkles?|bubbles?|fish(?:es)?|bullets?|arrows?|bolts?|orbs?|balls?|fireballs?|rockets?|missiles?|projectiles?|bombs?|coins?|gems?|pickups?|fx|vfx|effects?|icons?|ui|cursors?|cards?)(?![a-z])';

/** The player of a web game's walk. The daemon's `playtest-godot-walk.ts` is the same for Godot: change both together. Evaluated in the page after `GAME_DRAWING_HOOK`; `play` answers as a project's own player does. */
export const GAME_WALKER = `(() => {
  const SETS = [{ right: 'D', left: 'A', down: 'S', up: 'W' }, { right: 'ArrowRight', left: 'ArrowLeft', down: 'ArrowDown', up: 'ArrowUp' }];
  const PICTURES = ['Image', 'Sprite', 'NineSlice'], SHAPES = ['Container', 'Rectangle', 'Arc', 'Ellipse', 'Graphics', 'Polygon', 'Triangle', 'Star', 'RenderTexture'];
  const trace = { ended: 'time', views: [], trail: [], stops: [], lost: [], hits: [], lostApart: 0 }, HEALTH = new RegExp(${JSON.stringify(GAME_WALK_HEALTH)}, 'i');
  let now = 0, state = null, hero = null, foot = [0, 0], seen = 0, away = 0, helped = 0, stepped = 0, life = null, lastHit = -1e9, movedAt = 0, moved = [0, 0], stopsThen = 0;
  const opaque = new Map(), known = new Map(), touches = new Map(), hitKinds = new Map();
  const size = v => Math.hypot(v[0], v[1]), less = (a, b) => [a[0] - b[0], a[1] - b[1]], plus = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k], dot = (a, b) => a[0] * b[0] + a[1] * b[1], int = v => Math.round(v * 10) / 10;
  // The part of a picture that is painted, in parts of its frame, and whether it is only a soft light or a shadow.
  const painted = (frame, key) => {
    if (opaque.has(key)) return opaque.get(key);
    let found = { box: [0, 0, 1, 1], soft: false };
    try {
      const w = Math.max(1, Math.min(96, Math.round(frame.cutWidth))), h = Math.max(1, Math.min(96, Math.round(frame.cutHeight)));
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const pen = canvas.getContext('2d', { willReadFrequently: true });
      pen.drawImage(frame.source.image, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, 0, 0, w, h);
      const data = pen.getImageData(0, 0, w, h).data; let l = w, t = h, r = -1, b = -1, firm = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = data[(y * w + x) * 4 + 3]; if (a > 100) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); if (a > 200) firm++; } }
      found = r < 0 ? { box: [0, 0, 1, 1], soft: true } : { box: [l / w, t / h, (r + 1) / w, (b + 1) / h], soft: firm < w * h * 0.05 };
    } catch { /* a picture that cannot be read counts as a full one */ }
    opaque.set(key, found);
    return found;
  };
  let shownAt = -1, shown = new Map();
  /** Everything drawn now, by its game object, with its place and painted box in the world. */
  const places = () => {
    if (shownAt === now) return shown;
    const game = (window.__pixoPhaserGames || []).filter(item => item.scene && item.scale && item.canvas && item.canvas.isConnected).at(-1), found = new Map();
    const visit = (list, camera, alpha, factor) => { for (const it of list) {
      if (!it || !it.visible || found.size >= 3000) continue;
      const strength = alpha * (it.alpha ?? 1); if (strength < 0.15 || typeof it.getWorldTransformMatrix !== 'function' && !Array.isArray(it.list)) continue;
      const picture = PICTURES.includes(it.type) && it.frame && it.texture && !['__DEFAULT', '__WHITE', '__NORMAL', '__MISSING'].includes(it.texture.key);
      const by = factor || [it.scrollFactorX ?? 1, it.scrollFactorY ?? 1];
      if (picture || SHAPES.includes(it.type)) {
        const m = it.getWorldTransformMatrix(), thing = { it, camera, game, by, at: [m.e, m.f], lean: Math.abs(Math.atan2(m.b, Math.abs(m.a))), picture: false, kind: '', name: (picture ? it.texture.key + (it.frame.name === '__BASE' ? '' : ' ' + it.frame.name) : it.type.toLowerCase()).slice(0, ${GAME_WALK_LIMITS.name}) };
        // The pictures of one movement count as one thing.
        thing.kind = (picture ? String(it.texture.key).replace(/[-_ ]*[0-9]+$/, '') || String(it.texture.key) : thing.name).slice(0, ${GAME_WALK_LIMITS.name});
        const area = picture ? painted(it.frame, it.texture.key + '/' + it.frame.name) : null, w = Math.abs(it.width || 0), h = Math.abs(it.height || 0);
        if (w && h && it.type !== 'Container' && it.type !== 'Graphics') {
          const part = area ? area.box : [0, 0, 1, 1], xs = [], ys = [];
          const u = it.flipX ? [1 - part[2], 1 - part[0]] : [part[0], part[2]], v = it.flipY ? [1 - part[3], 1 - part[1]] : [part[1], part[3]];
          for (const a of u) for (const b of v) { const x = a * w - it.displayOriginX, y = b * h - it.displayOriginY; xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
          thing.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
          thing.picture = Boolean(area) && !area.soft && it.blendMode !== 1 && it.blendMode !== 3 && strength > 0.5;
        }
        found.set(it, thing);
      }
      if (Array.isArray(it.list)) visit(it.list, camera, strength, it.type === 'Container' ? by : factor);
    } };
    if (game) for (const scene of game.scene.getScenes(true)) if (scene.sys.settings.visible) visit(scene.children.list, scene.cameras.main, 1, null);
    shownAt = now; shown = found;
    return found;
  };
  // How a place of the world gets into the picture, as [across, start, down, start] in parts of the window.
  const lens = ({ camera: c, game, by }) => {
    const page = game.canvas.getBoundingClientRect(), zx = c.zoomX ?? c.zoom ?? 1, zy = c.zoomY ?? c.zoom ?? 1;
    const kx = page.width / game.scale.width / innerWidth, ky = page.height / game.scale.height / innerHeight, ox = c.width * c.originX, oy = c.height * c.originY;
    return [zx * kx, page.left / innerWidth + (c.x + ox - (c.scrollX * by[0] + ox) * zx) * kx, zy * ky, page.top / innerHeight + (c.y + oy - (c.scrollY * by[1] + oy) * zy) * ky];
  };
  const room = box => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
  const feet = () => { const thing = hero && places().get(hero); return thing ? { thing, at: [thing.at[0] + foot[0], thing.at[1] + foot[1]] } : null; };
  const health = () => {
    if (!state || typeof state !== 'object') return null;
    const wanted = window.__pixoWalk.health;
    if (wanted) { const value = wanted.split('.').reduce((from, key) => from && typeof from === 'object' ? from[key] : undefined, state); return Number.isFinite(value) ? { name: wanted, value } : null; }
    for (const [from, prefix] of [[state, ''], ...Object.entries(state).filter(([key, value]) => /^(?:player|hero)$/i.test(key) && value && typeof value === 'object').map(([key, value]) => [value, key + '.'])])
      for (const key in from) if (HEALTH.test(key) && Number.isFinite(from[key])) return { name: prefix + key, value: from[key] };
    return null;
  };

  /** The hero is gone or starts over. Where it fell, the ground ended before that, and there it jumps the next time. */
  const edges = [];
  const lose = (last, gone) => {
    let edge = last; for (let i = trace.trail.length - 1; i > 0 && trace.trail[i - 1] && trace.trail[i - 1][1] < trace.trail[i][1]; i--) edge = trace.trail[i - 1];
    const fell = last[1] - edge[1] > tall * 0.8, x = fell ? edge[0] : last[0], known = edges.find(one => Math.abs(one.x - x) < size(way.across || way.down) * 0.8);
    if (!gone && !fell) return;
    // A jump that fell short began at the edge it knows.
    if (known) known.times++; else edges.push({ x, fell, times: 1 });
    if (trace.lost.length < ${GAME_WALK_LIMITS.lost}) trace.lost.push(last);
  };
  /** One moment of the walk: holds the keys, then notes where the feet are, what they went through and what touches the hero. Of several that touch it, the one that moves most that way pushed it. */
  function* step(hold) {
    yield* view();
    yield { hold };
    if (gone && !waiting && now - gone.from >= 250 && (stood.get(gone.name) || 0) < 2 && !(yield* waitUnseen(gone.name))) return null;
    const all = places(), thing = all.get(hero); if (!thing) return null;
    const at = [thing.at[0] + foot[0], thing.at[1] + foot[1]]; learnWay(hold, at);
    if (size(less(at, moved)) > 3) { moved = at; movedAt = now; stopsThen = trace.stops.length; }
    const shove = pushed(hold, at, now - stepped); let pusher = null, most = -Infinity; const last = trace.trail.at(-1), k = lens(thing), took = Math.min(500, now - stepped);
    stepped = now; seen++;
    const px = at[0] * k[0] + k[1], py = at[1] * k[2] + k[3];
    if (px < 0 || px > 1 || py < 0 || py > 1.02) away++;
    if (trace.trail.length < ${GAME_WALK_LIMITS.trail} && (!last || size(less(at, last)) > 3)) {
      if (last && size(less(at, last)) > leap) {
        // Up out of a hole and back where it was before, it starts over. Anything else that moves it, such as a door or its own way down, is no loss.
        if (trace.way === 'sides' && last[1] - at[1] > tall * 0.5 && Math.abs(last[0] - at[0]) > wide * 0.5 && trace.trail.some(been => been && size(less(at, been)) < leap)) lose(last, false);
        trace.trail.push(null);
      }
      trace.trail.push([int(at[0]), int(at[1])]);
    }
    const c = thing.camera, b = c.useBounds && c.getBounds && c.getBounds(); if (b && b.width > 0 && b.height > 0) { const p = trace.place || [b.x, b.y, b.x, b.y]; trace.place = [Math.min(p[0], b.x), Math.min(p[1], b.y), Math.max(p[2], b.x + b.width), Math.max(p[3], b.y + b.height)].map(int); }
    const body = [at[0] - wide * 0.35, at[1] - tall * 0.85, at[0] + wide * 0.35, at[1] - tall * 0.1], by = [];
    for (const other of all.values()) {
      if (group.has(other.it) || !other.picture || other.by[0] !== thing.by[0] || other.camera !== thing.camera) continue;
      const one = known.get(other.it) || { name: other.name, from: other.at, last: other.at, moved: false, through: 0, stopped: false }, went = less(other.at, one.last);
      known.set(other.it, one); one.last = other.at;
      if (!one.moved && size(less(other.at, one.from)) > 4) one.moved = true;
      const b = other.box;
      if (one.moved) { if (b[0] < body[2] && b[2] > body[0] && b[1] < body[3] && b[3] > body[1] && (b[2] - b[0]) * k[0] < 0.6) { by.push(other.kind); if (dot(went, shove) > most) { most = dot(went, shove); pusher = other.kind; } } continue; }
      if (!solid(other, k)) continue;
      if (inFoot(at, b)) one.through++;
    }
    const names = [...new Set(by)].slice(0, 8), left = health();
    for (const name of names) { const touch = touches.get(name) || { name, seconds: 0, lost: 0, last: -1e9, pushed: 0, shove: 0, hurt: false }; touches.set(name, touch); if (now - touch.last > 300) { touch.shove = 0; touch.hurt = false; } touch.seconds += took / 1000; touch.last = now; if (name === pusher) touch.shove += size(shove); }
    if (left) {
      trace.health = left.name;
      if (life !== null && left.value < life) {
        const lost = life - left.value, near = [...touches.values()].filter(touch => now - touch.last <= 300);
        for (const touch of near) { touch.lost += lost; touch.hurt = true; }
        if (!near.length) trace.lostApart += lost;
        // One picture of each kind of hit, and a few of those that nothing seems to have dealt.
        yield* shoot(hold, at, k, lost, near.map(({ name }) => name).sort(), near.length ? 1 : 3);
      }
      life = left.value;
      for (const touch of touches.values()) if (touch.last === now && !touch.hurt && touch.shove > touch.pushed) { touch.pushed = touch.shove; if (touch.shove > tall) yield* shoot(hold, at, k, 0, [touch.name], 1); }
    }
    return at;
  }
  function* shoot(hold, at, k, lost, by, most) {
    const kind = by.join() + (lost ? '' : ' pushes'), before = hitKinds.get(kind) || 0;
    if (trace.hits.length >= ${GAME_WALK_LIMITS.hits} || before >= most || now - lastHit < 1500) return;
    lastHit = now; hitKinds.set(kind, before + 1); const picture = 'pixo-hit#' + trace.hits.length;
    trace.hits.push({ picture, lost: int(lost), by: by.slice(0, 8), box: [(at[0] - wide / 2) * k[0] + k[1], (at[1] - tall) * k[2] + k[3], (at[0] + wide / 2) * k[0] + k[1], at[1] * k[2] + k[3]].map(value => Math.round(value * 1e4) / 1e4) });
    yield { hold, view: picture };
  }
  // ---- Whether a player can see the hero, see game-hidden-page.ts. Something that turns see-through needs a moment, so the hero stops where it is gone.
  const stood = new Map(); let gone = null, waiting = false;
  const lookFor = () => {
    const seen = window.__pixoHidden ? window.__pixoHidden.see(now, group) : null, place = seen && hero && now - movedAt < 2500 && feet();
    if (!place || seen.part < ${GAME_HIDDEN.back}) { gone = null; return; }
    trace.hidden ||= { moments: [], shots: [] }; if (trace.hidden.moments.length < ${GAME_HIDDEN.moments}) trace.hidden.moments.push([Math.round(now), seen.part, seen.name, int(place.at[0]), int(place.at[1])]);
    gone = !gone && seen.part < ${GAME_HIDDEN.gone} ? null : { name: seen.name, from: gone && gone.name === seen.name ? gone.from : now, box: seen.box };
  };
  function* waitUnseen(name) {
    stood.set(name, (stood.get(name) || 0) + 1); waiting = true; let here = true;
    for (const until = gone.from + ${GAME_HIDDEN.leastMs}; here && gone && now < until;) here = yield* step([]);
    if (here && gone && trace.hidden.shots.length < ${GAME_HIDDEN.shots} && !trace.hidden.shots.some(shot => shot.name === name)) {
      const picture = 'pixo-hidden#' + trace.hidden.shots.length, [l, t, r, b] = gone.box; trace.hidden.shots.push({ picture, name, box: [l / innerWidth, t / innerHeight, r / innerWidth, b / innerHeight].map(value => Math.round(value * 1e4) / 1e4) });
      yield { hold: [], view: picture };
    }
    // Whoever counts how long a key moves it nowhere begins anew, as after a menu.
    waiting = false; helped++; return here;
  }
  /** Goes behind the things that are big enough to hide the hero: on the way from here to there it mostly passes in front of them. */
  const went = new Map();
  function* behind(most) {
    const near = [Math.max(6, size(way.across) * 0.05), Math.max(6, size(way.down) * 0.05)];
    for (let turn = 0; turn < most && window.__pixoHidden; turn++) {
      const place = feet(); if (!place) return 'hero-gone';
      const k = lens(place.thing); let goal = null, best = Infinity;
      for (const thing of places().values()) {
        if (group.has(thing.it) || went.has(thing.it) || !thing.picture || thing.by[0] !== place.thing.by[0] || thing.camera !== place.thing.camera || known.get(thing.it)?.moved || !solid(thing, k) || thing.box[3] - thing.box[1] < tall * 0.8) continue;
        const far = size(less([(thing.box[0] + thing.box[2]) / 2, thing.box[3]], place.at)); if (far >= best) continue;
        const spots = window.__pixoHidden.behind(now, group, thing.it); if (!spots || (went.get(spots.name) || 0) >= 3 || (stood.get(spots.name) || 0) >= 2) { went.set(thing.it, 1); continue; }
        best = far; goal = { thing, ...spots };
      }
      if (!goal) return null;
      const { thing: { it, box }, name, by } = goal; went.set(it, 1); went.set(name, (went.get(name) || 0) + 1);
      for (const spot of by) {
        const to = plus(place.at, spot, 1), side = [Math.abs(place.at[0] - box[0]) < Math.abs(place.at[0] - box[2]) ? box[0] - wide * 0.6 : box[2] + wide * 0.6, to[1]], before = stood.get(name);
        for (const goes of [side, to]) { const got = yield* go(goes, near, 1200 + best / Math.min(size(way.across), size(way.down)) * 1500); if (ENDS[got]) return ENDS[got]; }
        for (const until = now + 400; now < until || gone && now < until + ${GAME_HIDDEN.leastMs};) if (!(yield* step([]))) return 'hero-gone';
        if (stood.get(name) !== before) break;
      }
    }
    return null;
  }

  // The way the hero went beyond what the held keys do. In a side view a jump and a fall are its own.
  let was = null;
  const pushed = (hold, at, took) => {
    const by = was && took < 300 ? less(at, was) : [0, 0]; was = at;
    let own = [0, 0]; for (const [name, axis, sign] of [['right', 'across', 1], ['left', 'across', -1], ['down', 'down', 1], ['up', 'down', -1]]) if (way[axis] && hold.includes(keys[name])) own = plus(own, way[axis], sign * took / 1000);
    if (trace.way === 'sides') { by[1] = 0; own[1] = 0; }
    return dot(by, own) < 0 || size(by) > size(own) * 1.3 ? less(by, dot(by, own) < 0 ? [0, 0] : own) : [0, 0];
  };
  // The first try of the keys may have slid along a wall. A longer free way shows where they really lead.
  let held = '', came = null, turned = false;
  const learnWay = (hold, at) => {
    const same = hold.length === 1 && hold[0] === held && came, by = same ? less(at, came.at) : null, took = same ? now - came.ms : 0;
    if (!same) { held = hold.length === 1 ? hold[0] : ''; came = held ? { at, ms: now } : null; return; }
    if (took < 190) return;
    came = { at, ms: now };
    const name = Object.keys(SETS[0]).find(key => keys[key] === held), axis = name === 'right' || name === 'left' ? 'across' : 'down', back = name === 'left' || name === 'up' ? -1 : 1;
    const old = way[axis], is = by.map(value => value * back / took * 1000), sign = axis === 'across' ? 0 : 1;
    if (!old || size(by) > leap * 2 || is[sign] < old[sign] * 1.08 || is[sign] < size(is) * 0.4) return;
    if (dot(is, old) < size(is) * size(old) * 0.985) turned = true;
    way[axis] = is;
  };
  // What a player would take for a thing that stands there: neither the scenery behind everything nor a pebble.
  const solid = (thing, k, than = tall) => { const w = thing.box[2] - thing.box[0], h = thing.box[3] - thing.box[1]; return w * k[0] < 0.6 && h * k[2] < 0.9 && w > than * 0.4 && h > than * 0.3; };
  // Whether feet are in the foot of a thing and not beside or behind it.
  const inFoot = (at, b) => { const w = b[2] - b[0], h = b[3] - b[1]; return at[0] > b[0] + w * 0.2 && at[0] < b[2] - w * 0.2 && at[1] > b[3] - Math.min(h * 0.35, w * 0.4) && at[1] < b[3] - h * 0.04; };
  const inView = ({ at: k }, at, edge) => { const x = at[0] * k[0] + k[1], y = at[1] * k[2] + k[3]; return x > edge && x < 1 - edge && y > edge && y < 1 - edge; };
  function* view(place = feet()) {
    if (!place || trace.views.length >= ${GAME_WALK_LIMITS.views}) return;
    const at = lens(place.thing); if (trace.views.some(other => Math.max(Math.abs(other.at[1] - at[1]), Math.abs(other.at[3] - at[3])) < 0.3 || inView(other, place.at, 0.03))) return;
    const picture = 'pixo-walk#' + trace.views.length;
    trace.views.push({ picture, at: at.map(value => Math.round(value * 1e7) / 1e7) });
    yield { hold: [], view: picture };
  }

  // ---- Everybody else who walks there. The game does not say who they are, and a leaf is better left out than taken for a guest: a figure is about as large as the
  // hero, stays upright, goes somewhere for a while, and meanwhile changes its picture or is drawn by where it stands. A bat does all that, so its name has to tell.
  const FLIES = new RegExp(${JSON.stringify(GAME_WALK_FLIES)}, 'i');
  const others = new Map(), folk = new Map(); let alone = false, busy = 0, heroAt = null, watched = 0;
  /** Reckons with one that is gone, or whose object the game now uses for the next one. */
  const leave = one => {
    const t = one.track; one.track = null; if (!t) return;
    busy--; if (!isFigure(t)) return;
    const kind = folk.get(one.kind) || { name: one.kind, count: 0, way: 0, through: new Map(), ways: [] }; folk.set(one.kind, kind);
    kind.count++; kind.way += t.way; for (const [name, far] of t.through) kind.through.set(name, (kind.through.get(name) || 0) + far);
    kind.ways.push(t); kind.ways.sort((a, b) => b.way - a.way); kind.ways.length = Math.min(kind.ways.length, 12);
  };
  const isFigure = t => t && t.ms >= 1500 && t.reach >= t.tall / t.ticks * 0.8 && (t.pictures.size > 2 || t.depths.size > 3) && t.leans < t.ticks * 0.2 && t.glued < t.moves * 0.5 && t.part < t.moves * 0.5
    // A ball flies straight as well, but not for long.
    && (t.ms >= 4000 || t.reach < t.way * 0.97);
  const watch = () => {
    const place = hero ? feet() : null, went = place && heroAt ? less(place.at, heroAt) : [0, 0], took = Math.min(500, now - watched), stands = [], goes = [], steps = [];
    heroAt = place && place.at; watched = now; if (hero ? !place : !alone) return;
    for (const [it, one] of others) if (now - one.seen > 350) { leave(one); others.delete(it); }
    const near = place && lens(place.thing);
    for (const thing of places().values()) {
      if (!thing.picture || group.has(thing.it) || place && (thing.by[0] !== place.thing.by[0] || thing.camera !== place.thing.camera)) continue;
      const b = thing.box, h = b[3] - b[1], at = [(b[0] + b[2]) / 2, b[3]]; let one = others.get(thing.it);
      if (one && size(less(at, one.at)) > h * 1.5 + 20) { leave(one); one = null; }
      if (!one) others.set(thing.it, one = { from: at, at, origin: thing.at, track: null });
      const by = less(thing.at, one.origin), before = one.at, k = near || lens(thing); Object.assign(one, { thing, at, origin: thing.at, seen: now });
      if (!one.track) {
        if (size(less(at, one.from)) <= Math.max(4, h * 0.1)) { stands.push(thing); continue; }
        const part = place ? h / tall : h * k[2] * innerHeight / Math.min(innerWidth, innerHeight) * 9;
        if (busy >= 60 || part < 0.35 || part > 3.5 || (b[2] - b[0]) > h * 2.2 || FLIES.test(thing.kind.replace(/([a-z])([A-Z])/g, '$1 $2'))) continue;
        // Named by the picture it walks in, not the one it sat in. There may have been no room for it until now.
        busy++; one.kind = thing.kind; one.from = before; one.track = { points: [one.from.map(int)], last: one.from, gap: Math.max(3, h * 0.1), keep: h * 0.12, way: 0, reach: 0, ms: 0, ticks: 0, moves: 0, tall: 0, leans: 0, glued: 0, part: 0, pictures: new Set(), depths: new Set(), through: new Map() };
      }
      const t = one.track; let depth = 0; for (let up = thing.it; up; up = up.parentContainer) depth += up.depth || 0;
      t.ticks++; t.tall += h; t.reach = Math.max(t.reach, size(less(at, one.from))); if (thing.lean > 0.35) t.leans++; if (t.pictures.size < 9) t.pictures.add(thing.name); if (t.depths.size < 9) t.depths.add(depth);
      if (size(by) > 0.5) { t.ms += took; t.moves++; goes.push({ thing, t, by, h }); if (size(went) > 1 && size(less(by, went)) < 1.5) t.glued++; }
      if (size(less(at, t.last)) > t.gap) steps.push({ t, at, h, k });
    }
    // A hat goes where its head goes. Only the largest picture of a body counts.
    for (const a of goes) if (goes.some(b => b !== a && (b.h > a.h || b.h === a.h && goes.indexOf(b) < goes.indexOf(a)) && size(less(a.by, b.by)) < 1 && a.thing.box[0] < b.thing.box[2] && a.thing.box[2] > b.thing.box[0] && a.thing.box[1] < b.thing.box[3] && a.thing.box[3] > b.thing.box[1])) a.t.part++;
    for (const { t, at, h, k } of steps) {
      const far = size(less(at, t.last)); t.way += far; t.last = at;
      // Too long to keep every step of it: first every other one goes, and in the end it has been everywhere.
      if (size(less(at, t.points.at(-1))) > t.keep && t.points.length < ${GAME_WALK_LIMITS.steps}) t.points.push(at.map(int));
      if (t.points.length === ${GAME_WALK_LIMITS.steps} && t.keep < h * 0.4) { t.points = t.points.filter((_, index) => index % 2 === 0); t.keep *= 2; }
      for (const name of new Set(stands.filter(thing => inFoot(at, thing.box) && solid(thing, k, h)).map(({ name }) => name))) t.through.set(name, (t.through.get(name) || 0) + far);
    }
  };
  const everybody = () => {
    for (const one of others.values()) leave(one); others.clear();
    const kinds = [...folk.values()].sort((a, b) => b.way - a.way).slice(0, ${GAME_WALK_LIMITS.others}), ways = kinds.map(() => []);
    // The longest way of each kind first, then the next ones, as many as a picture can show.
    for (let turn = 0, left = ${GAME_WALK_LIMITS.ways}; turn < 12; turn++) kinds.forEach((kind, index) => { if (left && kind.ways[turn]) { left--; ways[index].push(kind.ways[turn].points); } });
    return kinds.map(({ name, count, way, through }, index) => ({ name, count, ways: ways[index],
      through: trace.way === 'sides' ? [] : [...through].map(([name, far]) => ({ name, part: Math.round(far / way * 1000) / 1000 })).filter(({ part }) => part >= 0.01).sort((a, b) => b.part - a.part).slice(0, ${GAME_WALK_LIMITS.through}) }));
  };
  /** Nobody answers to the keys, as in a tower defence. Whoever walks there all the same is watched for a while. */
  function* lookOn() {
    alone = true; const began = now;
    for (let found = false; now - began < (found ? 60000 : 20000);) { const one = [...others.values()].find(({ track }) => isFigure(track)); found ||= Boolean(one); if (one) yield* view(one); yield { hold: [] }; }
  }

  /** No key moves it for a while: a menu, or the end of a round. What seemed to stop it since then was no wall. */
  const frozen = () => { if (now - movedAt < 6000) return false; trace.stops.length = Math.min(trace.stops.length, stopsThen); return true; };
  const stop = (at, to) => {
    const one = [int(at[0]), int(at[1]), Math.round(to[0] * 100) / 100, Math.round(to[1] * 100) / 100];
    if (trace.stops.length < ${GAME_WALK_LIMITS.stops} && !trace.stops.some(other => size(less(other, one)) < 4 && other[2] === one[2] && other[3] === one[3])) trace.stops.push(one);
  };
  const ENDS = { gone: 'hero-gone', frozen: 'keys-stopped' };
  function* wait(ms, hold = []) { const until = now + ms; while (now < until) yield { hold }; }

  let group = new Set(), way = {}, keys = SETS[0], leap = Infinity, tall = 0, wide = 0, jump = null;
  /** Which thing on the screen answers to the keys, and which way each of them moves it. */
  function* learn() {
    const proof = SETS.map(() => new Map()), still = { by: [0, 0], right: 0, from: 0 }, took = 400;
    for (let choice = 0; choice < 8; choice++) {
      const set = SETS[choice % 2], seenBy = proof[choice % 2], helps = helped, idle = new Map(), moves = new Map(); let before = places(); yield* wait(300);
      let after = places();
      for (const [it, thing] of after) if (before.has(it)) { idle.set(it, less(thing.at, before.get(it).at)); moves.set(it, {}); }
      for (const [name, sign] of [['right', [1, 0]], ['left', [-1, 0]], ['down', [0, 1]], ['up', [0, -1]]]) {
        before = places(); yield* wait(took / 2, [set[name]]);
        const half = places(); yield* wait(took / 2, [set[name]]);
        after = places();
        for (const [it, move] of moves) { if (after.has(it) && before.has(it)) { const by = less(after.get(it).at, before.get(it).at); move[name] = { by, right: dot(by, sign), from: before.get(it).at[1], steady: half.has(it) && dot(less(after.get(it).at, half.get(it).at), sign) > 3 }; } else moves.delete(it); }
        // What jumped comes down again.
        yield* wait(name === 'up' ? 700 : 150);
      }
      // Somebody answered a menu meanwhile, so the keys did not reach the hero all the time.
      if (helped !== helps) continue;
      // A blow or a wall can spoil a try, so the best of several counts and one bad try in four is forgiven.
      for (const [it, move] of moves) {
        const one = seenBy.get(it) || { bad: 0, tries: 0, own: 0, move: {} }; seenBy.set(it, one); one.tries += 5; if (size(idle.get(it)) >= 3) one.bad++;
        // An orc on its road is as fast without a key, and a bend may look like an answer.
        const own = size(idle.get(it)) / 300 * took, paces = Object.values(move).map(({ by }) => size(by)).sort((a, b) => a - b); if (own > 8 && own > paces[paces.length >> 1] * 0.5) one.own += 5;
        for (const name in move) if (move[name].right <= -6) one.bad++; else if (!one.move[name] || move[name].right > one.move[name].right) one.move[name] = move[name];
      }
      // The cursor of a menu jumps once. A hero goes on for as long as the key is held.
      const answers = [...seenBy].filter(([, one]) => one.bad <= one.tries / 4 && one.own <= one.tries / 2 && Object.values(one.move).some(({ steady }) => steady) && Object.values(one.move).filter(({ right }) => right > 6).length >= 2).map(([it, one]) => [it, { right: still, left: still, down: still, up: still, ...one.move }]);
      const all = places(), part = thing => { const k = lens(thing); return room(thing.box) * k[0] * k[2]; };
      const pace = ([, move]) => Object.values(move).reduce((sum, { right }) => sum + Math.max(0, right), 0);
      let drawn = answers.filter(([it]) => all.has(it) && all.get(it).box && part(all.get(it)) < 0.2);
      // What runs after the hero answers to the keys too, only slower.
      const quickest = Math.max(...drawn.map(pace)); drawn = drawn.filter(one => pace(one) > quickest * 0.85);
      drawn.sort((a, b) => (all.get(b[0]).picture - all.get(a[0]).picture) || room(all.get(b[0]).box) - room(all.get(a[0]).box));
      if (!drawn.length) { yield { hold: [], press: ['Enter', 'Space', 'E', 'R'][choice % 4] }; continue; }
      const [it, move] = drawn[0], thing = all.get(it), box = thing.box;
      hero = it; group = new Set(answers.filter(([, other]) => ['right', 'left', 'down', 'up'].every(name => size(less(other[name].by, move[name].by)) < 8)).map(([other]) => other)); group.add(it);
      // A hero of several pictures stands on the lowest of them. A flat ring or shadow under it is not its feet.
      const body = [...box]; for (const other of group) { const b = all.get(other)?.picture && all.get(other).box, h = b && b[3] - b[1];
        if (b && h > (b[2] - b[0]) * 0.5 && h < (box[3] - box[1]) * 2 && b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1]) { body[1] = Math.min(body[1], b[1]); body[3] = Math.max(body[3], b[3]); } }
      foot = [(box[0] + box[2]) / 2 - thing.at[0], body[3] - thing.at[1]]; tall = body[3] - body[1]; wide = box[2] - box[0];
      trace.hero ||= { name: thing.kind, size: [int(wide), int(tall)] };
      const speed = (a, b) => { const there = move[a], back = move[b], by = there.right >= back.right ? there.by : [-back.by[0], -back.by[1]]; return Math.max(there.right, back.right) > 6 ? by.map(value => value / took * 1000) : null; };
      keys = set; way = { across: speed('right', 'left'), down: speed('down', 'up') }; jump = null;
      // A jump comes back down by itself, so it is no way to walk.
      if (way.down && move.down.right < 3 && way.across) { const settled = feet(); if (settled && Math.abs(settled.thing.at[1] - move.up.from) < 6) { way.down = null; jump = set.up; } }
      leap = Math.max(size(way.across || [0, 0]), size(way.down || [0, 0])) * 0.25 + 12;
      trace.way = way.across && way.down ? 'all' : 'sides'; life = null; movedAt = now; stopsThen = trace.stops.length;
      return way.across || way.down;
    }
    return false;
  }

  /** A way in the world as lengths along the two keys, so it also fits an isometric game. */
  const along = v => { const A = way.across, D = way.down, cross = A[0] * D[1] - A[1] * D[0]; return [(v[0] * D[1] - v[1] * D[0]) / cross * size(A), (A[0] * v[1] - A[1] * v[0]) / cross * size(D)]; };
  /** Holds the keys toward a place until the feet are there ('there') or get no nearer ('stopped'). 'gone' and 'frozen' end the walk. */
  function* go(to, near, ms) {
    let until = now + ms, best = Infinity, since = now, hold = [], way1 = [0, 0], helps = helped;
    while (now < until) {
      // The game stood still behind a menu.
      if (helped !== helps) { helps = helped; since = now; until = now + ms; }
      const place = feet(); if (!place) return 'gone';
      const off = along(less(to, place.at)), far = Math.max(Math.abs(off[0]) / near[0], Math.abs(off[1]) / near[1]);
      if (far < 1) return 'there';
      if (far < best - 0.1) { best = far; since = now; } else if (now - since > 350) {
        if (frozen()) return 'frozen';
        const push = plus([way.across[0] * way1[0], way.across[1] * way1[0]], way.down, way1[1]), long = size(push) || 1;
        stop(place.at, [push[0] / long, push[1] / long]);
        return 'stopped';
      }
      hold = []; way1 = [0, 0];
      if (Math.abs(off[0]) > near[0] * 0.7) { hold.push(keys[off[0] > 0 ? 'right' : 'left']); way1[0] = Math.sign(off[0]); }
      if (Math.abs(off[1]) > near[1] * 0.7) { hold.push(keys[off[1] > 0 ? 'down' : 'up']); way1[1] = Math.sign(off[1]); }
      if (!(yield* step(hold))) return 'gone';
    }
    return 'late';
  }
  const tried = new Set(), kinds = new Map();
  /** Goes up to the painted things first, nearest first and a few of each kind, and tries to walk through their foot. */
  function* meet() {
    const near = [Math.max(6, size(way.across) * 0.06), Math.max(6, size(way.down) * 0.06)];
    for (let turn = 0; turn < 40; turn++) {
      const place = feet(); if (!place) return 'hero-gone';
      const k = lens(place.thing); let goal = null, best = Infinity;
      for (const thing of places().values()) {
        if (group.has(thing.it) || tried.has(thing.it) || !thing.picture || thing.by[0] !== place.thing.by[0] || thing.camera !== place.thing.camera || known.get(thing.it)?.moved || (kinds.get(thing.name) || 0) >= 2 || !solid(thing, k)) continue;
        const far = size(less([(thing.box[0] + thing.box[2]) / 2, thing.box[3]], place.at)); if (far < best) { best = far; goal = thing; }
      }
      if (!goal) return null;
      tried.add(goal.it); kinds.set(goal.name, (kinds.get(goal.name) || 0) + 1);
      const b = goal.box, w = b[2] - b[0], h = b[3] - b[1], to = [(b[0] + b[2]) / 2, b[3] - Math.min(h * 0.2, w * 0.2)];
      for (let detour = 0; detour < 4; detour++) {
        const got = yield* go(to, near, 1500 + best / Math.min(size(way.across), size(way.down)) * 1500); if (ENDS[got]) return ENDS[got];
        const at = feet(); if (!at) return 'hero-gone';
        const one = known.get(goal.it); if (got === 'there') { if (one) one.through += 2; break; }
        if (at.at[0] > b[0] - wide && at.at[0] < b[2] + wide && at.at[1] > b[3] - h - tall * 0.3 && at.at[1] < b[3] + tall * 0.6) { if (one) one.stopped = true; break; }
        // Something else is in the way: around it, once on each side.
        const off = along(less(to, at.at)), axis = Math.abs(off[0]) > Math.abs(off[1]) ? 'down' : 'across', side = plus([0, 0], way[axis], (detour % 2 ? -0.9 : 0.5));
        const aside = yield* go(plus(at.at, side, 1), near, 900); if (ENDS[aside]) return ENDS[aside];
      }
    }
    return null;
  }

  let been = false;
  /** Spreads out from where it stands, cell by cell, and tries every side of each. */
  function* explore() {
    const place = feet(); if (!place) return 'hero-gone';
    const a1 = size(way.across), d1 = size(way.down), start = place.at, cell = [Math.max(20, wide * 0.6, a1 * 0.2), Math.max(16, wide * 0.4, d1 * 0.2)], near = [cell[0] * 0.4, cell[1] * 0.4];
    const world = c => plus(plus(start, way.across, c[0] * cell[0] / a1), way.down, c[1] * cell[1] / d1);
    const cells = new Map(), SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]], name = c => c[0] + ',' + c[1];
    const visit = c => { const id = name(c); if (!cells.has(id)) cells.set(id, { c, tried: new Set(), links: new Set(), dead: false }); return cells.get(id); };
    const spot = () => { const at = feet(); if (!at) return null; const g = along(less(at.at, start)); return [Math.round(g[0] / cell[0]), Math.round(g[1] / cell[1])]; };
    const here = () => { const c = spot(); return c && visit(c); };
    const beside = (item, side) => [item.c[0] + side[0], item.c[1] + side[1]];
    // New places first. Then the walls between places it knows, or a thin one would stay unseen.
    let between = false, ahead = SIDES[0];
    const open = item => item.dead ? undefined : [ahead, ...SIDES].find(side => { const id = name(beside(item, side)); return !item.tried.has(side) && (!cells.has(id) || between && !item.links.has(id)); });
    let from = here(); turned = false;
    for (;;) {
      if (turned) return 'again';
      if (!from) return 'hero-gone';
      // The nearest cell with a side that nobody tried, along ways that were walked before. Failing that, straight on.
      const by = new Map([[from, null]]), queue = [from]; let goal = null, path = [];
      for (const item of queue) { if (open(item)) { goal = item; break; } for (const id of item.links) { const next = cells.get(id); if (!by.has(next)) { by.set(next, item); queue.push(next); } } }
      if (goal) for (let item = goal; item !== from; item = by.get(item)) path.unshift(item);
      else {
        for (const item of cells.values()) if (open(item) && (!goal || size(less(item.c, from.c)) < size(less(goal.c, from.c)))) goal = item;
        if (!goal && between) return 'everywhere';
        if (!goal) { between = been = true; trace.ended = 'everywhere'; continue; }
        path = [goal];
      }
      let ok = true;
      for (const next of path) {
        const got = yield* go(world(next.c), near, 1500 + size(less(next.c, from.c)) * 400); if (ENDS[got]) return ENDS[got];
        if (got === 'there') { from = next; continue; }
        if (path.length === 1 && !from.links.has(name(next.c))) next.dead = true;
        from.links.delete(name(next.c)); next.links.delete(name(from.c)); from = here(); ok = false; break;
      }
      if (ok) {
        const side = open(from), to = beside(from, side); from.tried.add(side); ahead = side;
        const got = yield* go(world(to), near, 1200); if (ENDS[got]) return ENDS[got];
        // Stopped on the way, so it is not there yet, however near. Something thinner than a cell lies between.
        const at = spot(); if (!at) return 'hero-gone';
        if (got === 'there') visit(to).tried.add(SIDES[(SIDES.indexOf(side) + 2) % 4]); else if (name(at) === name(to)) continue;
        const next = got === 'there' ? visit(to) : visit(at);
        if (next !== from) { next.links.add(name(from.c)); from.links.add(name(next.c)); from = next; }
      }
    }
  }

  function* everywhere() { for (let turn = 0; turn < 4; turn++) { const ended = yield* explore(); if (ended !== 'again') return ended; } return 'keys-stopped'; }

  /** A side view: runs to both ends, and jumps where it is stopped or where it was lost before. */
  function* sideways() {
    const v = size(way.across || way.down), begin = feet(); let went = 0, helps = helped, hop = null;
    for (const side of ['right', 'left']) {
      let last = feet(), since = now, tries = 0; const sign = side === 'right' ? 1 : -1; if (!last) return 'hero-gone';
      while (tries < 4) {
        const place = feet(), near = place && edges.find(({ x, fell }) => { const far = (x - place.at[0]) * sign; return far > -v * 0.1 && far < v * (fell ? 0.12 : 0.35); });
        // Over a gap it jumps as late as it can, and every other time once more in the air.
        if (near && (!hop || now - hop.from > 1000)) hop = { from: now, twice: near.times % 2 === 0 };
        const air = hop ? now - hop.from : Infinity, up = air < 450 || hop && hop.twice && air >= 550 && air < 950;
        const at = yield* step(up ? [keys[side], jump || 'Space'] : [keys[side]]); if (!at) return 'hero-gone';
        const ahead = (at[0] - last.at[0]) * sign; went = Math.max(went, Math.abs(at[0] - begin.at[0]));
        if (ahead > 8 || ahead < -tall) { last = { at }; since = now; if (ahead > tall) tries = 0; continue; }
        if (helped !== helps) { helps = helped; since = now; }
        if (now - since < 500) continue;
        if (frozen()) return 'keys-stopped';
        stop(at, [sign, 0]);
        tries++; for (const up of jump ? [jump] : ['Space', keys.up]) { const until = now + 450; while (now < until) if (!(yield* step([keys[side], up]))) return 'hero-gone'; }
        since = now;
      }
    }
    return went > tall ? 'everywhere' : 'keys-stopped';
  }

  /** Whether any key moves it again. */
  function* free() {
    for (const name in keys) { const before = feet(); yield* wait(200, [keys[name]]); const after = feet(); if (before && after && size(less(after.at, before.at)) > 3) return true; }
    return false;
  }

  function* walk() {
    // Where something can hurt the hero it goes on after it has been everywhere, so that more of it gets a chance.
    for (let round = 0, ready = false, all = false; round < 12; round++) {
      if (!ready && !(yield* learn())) { if (!trace.hero) { trace.ended = 'no-hero'; yield* lookOn(); if (!trace.views.length) yield { hold: [], view: 'pixo-walk#0' }; } return; }
      trace.ended = all ? 'everywhere' : 'time';
      const ended = trace.way === 'all' ? (yield* behind(2)) || (yield* meet()) || (yield* behind(6)) || (yield* everywhere()) : yield* sideways();
      ready = ended === 'everywhere'; all ||= ready || been; trace.ended = all ? 'everywhere' : ended;
      if (ready) { if (!trace.health || !touches.size) return; continue; }
      const last = trace.trail.findLast(Boolean); if (last && ended === 'hero-gone') lose(last, true);
      trace.trail.push(null);
      // Most games start over on one of these.
      for (const press of [...(ended === 'keys-stopped' ? ['Escape'] : []), 'Enter', 'Space', 'E', 'R']) { yield* wait(900); if (feet() && (ended === 'hero-gone' || (yield* free()))) break; yield { hold: [], press }; }
      yield* wait(1200);
    }
  }
  const run = walk(); let over = false, helper = null;
  Object.defineProperty(window, '__pixoWalk', { configurable: true, value: {
    /** The project's own player answers its menus. Where to go is decided here. */
    with(player) { helper = player; return this.play; },
    play(fields, ms, sight) {
      // A hair under two tenths of a second would be waited for a third time, and the hero would seem half as fast again.
      now = Math.round(ms); state = fields; if (!over) { watch(); lookFor(); } const help = helper && !over ? helper(fields, ms, sight) : null;
      if (help && typeof help === 'object' && (help.press != null || help.click != null)) { helped++; return { hold: [], press: help.press, click: help.click, button: help.button }; }
      if (over) return { hold: [], done: true };
      const next = run.next(); over = next.done; return next.done ? { hold: [], done: true } : next.value;
    },
    trace() {
      const count = wanted => { const names = new Map(); if (trace.way === 'all') for (const one of known.values()) if (!one.moved && wanted(one)) names.set(one.name, (names.get(one.name) || 0) + 1);
        return [...names].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, ${GAME_WALK_LIMITS.things}); };
      const all = everybody();
      return JSON.stringify({ ...trace, ...(all.length ? { others: all } : {}), lostApart: int(trace.lostApart), unseen: seen ? Math.round(away / seen * 1000) / 1000 : 0, crossed: count(one => one.through > 1), stoppedBy: count(one => one.stopped),
        touched: [...touches.values()].filter(({ seconds }) => seconds >= 0.3).sort((a, b) => b.lost - a.lost || b.seconds - a.seconds).slice(0, ${GAME_WALK_LIMITS.things}).map(({ name, seconds, lost, pushed }) => ({ name, seconds: int(seconds), lost: int(lost), pushed: int(pushed) })) });
    },
  } });
})()`;
