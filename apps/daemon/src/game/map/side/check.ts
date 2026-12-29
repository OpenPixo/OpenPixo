import { createHash } from 'node:crypto';
import { GAME_SIDE_LEAST_GROUND, GAME_SIDE_STEEPEST, gameSideFaults, gameSideFloor, gameSideGround, gameSideScale, type GameMapReport, type GameSideFinding, type GameSideMap, type GameSidePoint } from '@openpixo/contracts';

/** A foot this near to the ground stands on it, and a painted ledge needs this much room below. For a view 720 pixels high. */
const NEAR = 6, UNDER = 70;
/** Take-offs and landings are tried this far apart. */
const STEP = 24;

/** What the pictures of a place are laid out from. Its name or a spawn point changes nothing one sees. */
export function laidFrom({ size, view, ground, ledges = [], things = [], lamps = [], mist = '', look = '', back = [] }: GameSideMap): string {
  return createHash('sha256').update(JSON.stringify([size, view, ground, ledges.map(({ id, at, width, moves }) => [id, moves ? null : at, width]), things.filter(({ hangs }) => !hangs).map(({ at, size: own }) => [at, own]), lamps, mist, look,
    back.map(({ paintings, speed, haze, fade }) => [paintings, speed, haze, fade])])).digest('hex').slice(0, 12);
}

export function checkSide(value: unknown): Omit<GameMapReport, 'id' | 'file'> {
  const faults = gameSideFaults(value), name = String((value as { name?: unknown } | null)?.name ?? '');
  if (faults.length) return { name, ok: false, faults, findings: [], side: true };
  const map = value as GameSideMap, findings: GameSideFinding[] = [...standing(map), ...paintable(map), ...reached(map)], own = ownFields(map);
  if (map.pictures && map.pictures.of !== laidFrom(map)) findings.push({ level: 'problem', kind: 'old-pictures', at: [0, 0] });
  return { name, ok: findings.every(({ level }) => level !== 'problem'), faults: [], findings, side: true, size: map.size, exits: (map.exits ?? []).map(({ id, to }) => ({ id, ...(to ? { to } : {}) })), ...(own.length ? { own } : {}) };
}

/** Feet belong on the ground. */
function standing(map: GameSideMap): GameSideFinding[] {
  return [{ id: 'start', at: map.start, hangs: false }, ...(map.things ?? [])].flatMap(({ id, at, hangs }): GameSideFinding[] => {
    const floor = hangs ? at[1] : gameSideFloor(map, at), gap = floor === null ? null : Math.round(floor - at[1]);
    return gap !== null && Math.abs(gap) <= NEAR * gameSideScale(map) ? [] : [{ level: 'problem', kind: 'off-floor', id, gap, at }];
  });
}

/** One stretch of ground between two gaps or walls. */
function stretches(map: GameSideMap): GameSidePoint[][] {
  return map.ground.flatMap(line => line.reduce<GameSidePoint[][]>((all, point, i) => { if (i && line[i - 1]![0] !== point[0]) all.at(-1)!.push(point); else all.push([point]); return all; }, []));
}

function paintable(map: GameSideMap): GameSideFinding[] {
  const found: GameSideFinding[] = [], scale = gameSideScale(map), least = Math.round(GAME_SIDE_LEAST_GROUND * scale), under = Math.round(UNDER * scale);
  for (const line of map.ground) line.forEach(([x, y], i) => {
    const [a, b] = line[i - 1] ?? [x, y];
    if (x > a && Math.abs(y - b) / (x - a) > GAME_SIDE_STEEPEST) found.push({ level: 'problem', kind: 'steep', degrees: Math.round(Math.atan2(Math.abs(y - b), x - a) * 180 / Math.PI), at: [a, b] });
  });
  for (const span of stretches(map)) {
    const [from, to] = [span[0]!, span.at(-1)!];
    if (to[0] - from[0] < least) found.push({ level: 'problem', kind: 'thin-ground', width: Math.round(to[0] - from[0]), least, at: from });
  }
  for (const { id, at: [x, y], width } of map.ledges ?? []) {
    let room = Infinity;
    // Its ends may touch a cliff.
    for (let i = Math.min(12 * scale, width / 3); i <= width - Math.min(12 * scale, width / 3); i += 8 * scale) room = Math.min(room, (gameSideGround(map, x + i) ?? Infinity) - y);
    if (room < under) found.push({ level: 'problem', kind: 'low-ledge', id, room: Math.max(0, Math.round(room)), least: under, at: [x, y] });
  }
  return found;
}

interface Stand { group: number; from: number; to: number; points: GameSidePoint[] }

/** Goes on from the start by walking and by jumping as far as "hero" says, until nothing new is reached. */
function reached(map: GameSideMap): GameSideFinding[] {
  if (!map.hero) return [];
  const { size: [, tall], jump: [far, up] } = map.hero, scale = gameSideScale(map), step = STEP * scale, stands: Stand[] = [];
  const along = (from: number, to: number, height: (x: number) => number): GameSidePoint[] => { const count = Math.max(1, Math.ceil((to - from) / step)); return Array.from({ length: count + 1 }, (_, i) => { const x = from + (to - from) * i / count; return [x, height(x)] as GameSidePoint; }); };
  let groups = 0;
  for (const span of stretches(map)) if (span.length > 1) stands.push({ group: groups++, from: span[0]![0], to: span.at(-1)![0], points: along(span[0]![0], span.at(-1)![0], x => { const i = Math.max(1, span.findIndex(point => point[0] >= x)), [a, b] = span[i - 1]!, [c, d] = span[i]!; return b + (d - b) * (x - a) / (c - a); }) });
  const ledges = map.ledges ?? [], firstLedge = groups;
  /** A ledge whose way only the game knows may lead anywhere. */
  const unknown = new Set<number>();
  for (const { at, width, moves } of ledges) {
    const way = Array.isArray(moves) && moves.length && moves.every(one => Array.isArray(one) && one.length === 2 && one.every(Number.isFinite)) ? moves as GameSidePoint[] : null;
    if (moves && !way) unknown.add(groups);
    for (const [x, y] of way ? between([at, ...way], step * 2) : [at]) stands.push({ group: groups, from: x, to: x + width, points: along(x, x + width, () => y) });
    groups++;
  }

  // The highest ground in each narrow column, for what stands in the way of a jump.
  const cell = 8 * scale, tops = Float64Array.from({ length: Math.ceil(map.size[0] / cell) + 1 }, (_, i) => gameSideGround(map, i * cell) ?? Infinity);
  const wide = (rise: number) => rise > up ? -1 : far * (1 + Math.sqrt(1 - rise / up)) / 2, most = wide(-map.size[1]);
  const jumps = ([x, y]: GameSidePoint, [tx, ty]: GameSidePoint) => {
    if (Math.abs(tx - x) > wide(y - ty)) return false;
    for (let i = Math.ceil(Math.min(x, tx) / cell); i * cell < Math.max(x, tx); i++) if (tops[i]! < y - up) return false;
    return true;
  };
  const near = (points: readonly GameSidePoint[], from: number, to: number) => points.filter(([x]) => x >= from - most && x <= to + most);
  const leads = (a: Stand, b: Stand) => {
    if (b.from - a.to > most || a.from - b.to > most) return false;
    const goals = near(b.points, a.from, a.to);
    return near(a.points, b.from, b.to).some(point => goals.some(goal => jumps(point, goal)));
  };

  const floor = gameSideFloor(map, map.start), first = floor === null ? undefined : stands.find(({ from, to, points }) => map.start[0] >= from && map.start[0] <= to && points.some(([x, y]) => Math.abs(x - map.start[0]) <= step && Math.abs(y - floor) <= step * GAME_SIDE_STEEPEST + 1));
  if (!first) return [];
  const known = new Set([first.group]), open = stands.filter(({ group }) => group === first.group);
  for (let from = open.pop(); from; from = open.pop()) for (const to of stands) if (!known.has(to.group) && leads(from, to)) {
    known.add(to.group);
    open.push(...stands.filter(({ group }) => group === to.group));
  }
  const there = stands.filter(({ group }) => known.has(group)), surely = ![...unknown].some(group => known.has(group));
  /** What hangs in the air is taken with the head. */
  const meets = (at: GameSidePoint) => there.some(({ from, to, points }) => near(points, at[0], at[0]).length > 0 && at[0] >= from - most && at[0] <= to + most && points.some(point => jumps(point, [at[0], Math.max(at[1], Math.min(point[1], at[1] + tall))])));
  return [
    ...(map.exits ?? []).filter(({ at }) => !meets(at)).map(({ id, at }): GameSideFinding => ({ level: surely ? 'problem' : 'note', kind: 'too-far', what: 'exit', id, at })),
    ...(surely ? ledges.filter((_, i) => !known.has(firstLedge + i)).map(({ id, at }): GameSideFinding => ({ level: 'note', kind: 'too-far', what: 'ledge', id, at })) : []),
    ...(surely ? (map.spawns ?? []).filter(({ at }) => !meets(at)).map(({ id, at }): GameSideFinding => ({ level: 'note', kind: 'too-far', what: 'spawn', id, at })) : []),
  ];
}

function between(way: readonly GameSidePoint[], step: number): GameSidePoint[] {
  return way.flatMap((point, i) => {
    const [x, y] = way[i - 1] ?? point, count = Math.min(200, Math.max(1, Math.ceil(Math.hypot(point[0] - x, point[1] - y) / step)));
    return i ? Array.from({ length: count }, (_, k): GameSidePoint => [x + (point[0] - x) * (k + 1) / count, y + (point[1] - y) * (k + 1) / count]) : [point];
  });
}

const FIELDS: Record<string, readonly string[]> = {
  '': ['side', 'name', 'size', 'view', 'ground', 'ledges', 'things', 'start', 'spawns', 'exits', 'hero', 'lamps', 'mist', 'back', 'look', 'pictures'],
  ledges: ['id', 'at', 'width', 'moves'], things: ['id', 'at', 'size', 'hangs'], spawns: ['id', 'at'], exits: ['id', 'at', 'to'], lamps: ['at', 'reach', 'color'], back: ['paintings', 'speed', 'haze', 'fade'],
};
/** Names only the game reads. A misspelled one shows here. */
function ownFields(map: GameSideMap): string[] {
  const own = new Set(Object.keys(map).filter(key => !FIELDS['']!.includes(key)));
  for (const [list, known] of Object.entries(FIELDS)) if (list) for (const item of (map[list] as object[] | undefined) ?? []) for (const key of Object.keys(item)) if (!known.includes(key)) own.add(`${list}.${key}`);
  return [...own].sort();
}
