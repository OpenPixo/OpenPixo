import { GAME_MAP_BODY, gameMapCameraBox, gameMapFaults, gameMapOwnFields, isGameMapPainted, type GameMap, type GameMapBox, type GameMapCell, type GameMapExit, type GameMapFinding, type GameMapReport, type GameMapSide,
  type GameMapThing, type GameMapWhat } from '@openpixo/contracts';
import { roomFindings, roomOf, type OpenEdge } from './rooms.js';
import { exitCells, FINE, Floor, Ways } from './walk.js';
import { hiddenBy, viewMap, type MapView } from './view.js';

/** A way this wide is a comfortable cell. */
const EASY = 0.45;
/** So many cells of open ground behind a wall are a mistake, not a leftover corner. */
const LOST = 3;
const HEAD = 0.95, CHEST = 0.6;

interface Target {
  what: GameMapWhat; id: string; at: GameMapCell;
  /** How far from it a body still counts as there. */
  reach: number;
  /** The thing it belongs to, which may well stand before it. */
  of?: string;
  /** Nobody looks for it: one stop of a round, or where a piece of a trip begins. */
  passing?: true;
  /** The hero is put on this very spot, so there has to be room for them. */
  stands?: true;
}

export interface CheckedMap { report: Omit<GameMapReport, 'id' | 'file'>; floor?: Floor; view?: MapView; /** Where the floor ends in nothing. */ open?: OpenEdge[] }

/** Holds a map file against what a player needs: a way to everything, nothing in anything else, and things in sight. */
export function checkMap(value: unknown): CheckedMap {
  const faults = gameMapFaults(value), name = String((value as { name?: unknown } | null)?.name ?? '');
  const broken = (texts: string[]): CheckedMap => ({ report: { name, ok: false, faults: texts, findings: [] } });
  if (faults.length) return broken(faults);
  const map = value as GameMap, floor = new Floor(map);
  let view: MapView;
  try { view = viewMap(map, floor.things); } catch (error) { return broken([error instanceof Error ? error.message : String(error)]); }

  const radius = map.body ?? GAME_MAP_BODY, ways = new Ways(floor, radius), findings: GameMapFinding[] = [];
  const stands = (at: GameMapCell) => floor.hasRoom(at, radius - 0.02);
  const passable = (i: number) => ways.open[i] === 1, reached = (i: number) => ways.steps[i]! >= 0;
  const inside = (what: GameMapWhat | 'start', id: string, at: GameMapCell) => {
    const by = floor.touching(at, 0) ?? floor.touching(at, radius);
    findings.push({ level: 'problem', kind: 'blocked', what, id, at, ...(by ? { by } : {}) });
  };

  const start = stands(map.start) ? ways.nearest(map.start, 0.5, passable) : -1;
  if (start < 0) inside('start', 'start', map.start); else ways.walk(start);
  const targets = targetsOf(map, floor);
  // Without a start nothing is reachable, which is one mistake and not twenty.
  if (start >= 0) for (const { what, id, at, reach, stands: here } of targets) {
    if (here && !stands(at)) { inside(what, id, at); continue; }
    // Somebody inside a wall can still be next to open ground.
    const wall = what === 'person' ? floor.things.find(thing => thing.solid && thing.covers.some(([x0, z0, x1, z1]) => at[0] > x0 && at[0] < x1 && at[1] > z0 && at[1] < z1)) : undefined;
    if (wall) { findings.push({ level: 'problem', kind: 'blocked', what, id, at, by: wall.id }); continue; }
    if (ways.nearest(at, reach, reached) >= 0) continue;
    if (ways.nearest(at, reach, passable) < 0) inside(what, id, at); else findings.push({ level: 'problem', kind: 'unreachable', what, id, at });
  }
  const painted = isGameMapPainted(map), room = roomOf(map, floor.things), { strays, own } = map.joined ? { strays: [], own: [] } : gameMapOwnFields(map), found = [findings, painted ? [] : roomFindings(map, floor, view, room), overlaps(floor), edges(map, floor), start >= 0 ? closedOff(ways, Boolean(map.joined || painted), painted ? LOST : 0.5) : [], start >= 0 ? narrow(floor, ways, start, targets) : [], outside(map, targets), hidden(floor, view, ways, targets), strays].flat()
    .sort((a, b) => Number(a.level === 'note') - Number(b.level === 'note'));

  let longest = 0;
  for (const steps of ways.steps) longest = Math.max(longest, steps);
  // A painting shows its walls itself.
  return { floor, view, open: painted ? [] : room.open, report: {
    name, ok: found.every(one => one.level !== 'problem'), faults: [], findings: found, size: [floor.width, floor.depth],
    walkable: Math.round(ways.steps.reduce((sum, steps) => sum + (steps >= 0 ? 1 : 0), 0) / FINE ** 2), longest: Math.round(longest / FINE),
    exits: (map.exits ?? []).map(({ id, to }) => ({ id, ...(to ? { to } : {}) })), ...(own.length ? { own } : {}),
  } };
}

function targetsOf(map: GameMap, floor: Floor): Target[] {
  return [
    // An exit may lie in a gateway or at the very edge, where a body no longer fits.
    ...(map.exits ?? []).flatMap((exit): Target[] => [{ what: 'exit', id: exit.id, at: exit.at, reach: 0.75 }, ...(exit.arrive ? [{ what: 'spawn' as const, id: `${exit.id} (arrive)`, at: exit.arrive, reach: 0.5, stands: true as const }] : [])]),
    ...(map.spawns ?? []).map((spawn): Target => ({ what: 'spawn', id: spawn.id, at: spawn.at, reach: 0.5 })),
    ...floor.things.filter(thing => thing.use).map((thing): Target => ({ what: 'use', id: thing.id, at: thing.use!, reach: 0.4, of: thing.id })),
    // The player talks to somebody from beside them, over a counter as well.
    ...(map.people ?? []).flatMap((person): Target[] => person.walk?.length ? person.walk.map((at, i) => ({ what: 'person', id: `${person.id} (stop ${i + 1})`, at, reach: 0.5, passing: true }))
      : [{ what: 'person', id: person.id, at: person.at!, reach: 1.6 }]),
    // Somebody who gets into every piece of a trip and to the heart of the last one gets through.
    ...(map.joined ?? []).flatMap(({ map: name, enter, start }, i, all): Target[] => [...(enter ? [enter] : []), ...(i === all.length - 1 ? [start] : [])]
      .map(at => ({ what: 'piece', id: `${i + 1}-${name}`, at, reach: 0.75, passing: true }))),
  ];
}

const area = ([x0, z0, x1, z1]: GameMapBox) => Math.max(0, x1 - x0) * Math.max(0, z1 - z0);
const shared = (a: GameMapBox, b: GameMapBox): GameMapBox => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const middle = ([x0, z0, x1, z1]: GameMapBox): GameMapCell => [(x0 + x1) / 2, (z0 + z1) / 2];

/** After so many the rest is the same mistake. */
const MOST_OVERLAPS = 40;
function overlaps(floor: Floor): GameMapFinding[] {
  const found: GameMapFinding[] = [], things = floor.things.filter(thing => thing.solid).map(thing => ({ ...thing, all: thing.covers.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] as GameMapBox) }));
  things.sort((a, b) => a.all[0] - b.all[0]);
  // A wall is one thing, however many pieces it is built from.
  const builds = (thing: GameMapThing) => Boolean(thing.wall && thing.wall !== 'in'), told = new Set<string>();
  for (let i = 0; i < things.length; i++) for (let j = i + 1; j < things.length && things[j]!.all[0] < things[i]!.all[2]; j++) {
    const a = things[i]!, b = things[j]!;
    if ((a.group && a.group === b.group) || (a.wall && b.wall) || !area(shared(a.all, b.all))) continue;
    const alone = builds(a) ? b.id : builds(b) ? a.id : '';
    if (told.has(alone)) continue;
    // Things that touch at a painted edge are fine. A tenth of the smaller one is not an edge any more.
    const worst = a.covers.flatMap(one => b.covers.map(other => ({ box: shared(one, other), least: Math.min(area(one), area(other)) })))
      .filter(({ box, least }) => area(box) > Math.max(0.03, least * 0.1)).sort((p, q) => area(q.box) - area(p.box))[0];
    if (!worst) continue;
    if (alone) told.add(alone);
    if (found.push({ level: 'problem', kind: 'overlap', ids: [a.id, b.id], at: middle(worst.box) }) >= MOST_OVERLAPS) return found;
  }
  return found;
}

/** Where a piece meets its neighbours: open at its exits, closed everywhere else. */
function edges(map: GameMap, floor: Floor): GameMapFinding[] {
  const exits = (map.exits ?? []).filter((exit): exit is GameMapExit & { side: GameMapSide } => Boolean(exit.side)), found: GameMapFinding[] = [];
  if (!exits.length) return found;
  const allowed = new Set<string>();
  for (const exit of exits) {
    const cells = exitCells(exit, floor.width, floor.depth);
    cells.forEach(cell => allowed.add(`${exit.side} ${cell.join()}`));
    if (cells.some(([x, z]) => !floor.walkable([x + 0.5, z + 0.5]))) found.push({ level: 'problem', kind: 'closed-exit', id: exit.id, at: exit.at });
  }
  const border: Array<[GameMapSide, GameMapCell]> = [
    ...Array.from({ length: floor.depth }, (_, z) => [['-x', [0, z]], ['+x', [floor.width - 1, z]]] as Array<[GameMapSide, GameMapCell]>).flat(),
    ...Array.from({ length: floor.width }, (_, x) => [['-z', [x, 0]], ['+z', [x, floor.depth - 1]]] as Array<[GameMapSide, GameMapCell]>).flat(),
  ];
  const told = new Set<GameMapSide>();
  for (const [side, cell] of border) {
    if (told.has(side) || allowed.has(`${side} ${cell.join()}`) || !floor.walkable([cell[0] + 0.5, cell[1] + 0.5])) continue;
    told.add(side);
    found.push({ level: 'problem', kind: 'open-edge', side, at: [cell[0] + 0.5, cell[1] + 0.5] });
  }
  return found;
}

/**
 * In a trip, the stub of road behind a shut exit is meant to be closed, and the pieces were checked on their own.
 * Over a painting it can be a roof, or floor whose way there is not sorted yet.
 */
function closedOff(ways: Ways, meant: boolean, least: number): GameMapFinding[] {
  const found: GameMapFinding[] = [], seen = ways.steps.slice();
  for (let i = 0; i < seen.length; i++) {
    if (!ways.open[i] || seen[i]! >= 0) continue;
    const corner = ways.walk(i, seen), cells = Math.round(corner.length / FINE ** 2 * 10) / 10;
    if (cells >= least) found.push({ level: cells >= LOST && !meant ? 'problem' : 'note', kind: 'closed-off', cells, at: ways.cell(corner[Math.floor(corner.length / 2)]!) });
  }
  return found;
}

/** Places whose only way there is a squeeze. One squeeze is told once, with everything behind it. */
function narrow(floor: Floor, ways: Ways, start: number, targets: Target[]): GameMapFinding[] {
  const easy = new Ways(floor, EASY), from = easy.nearest(ways.cell(start), 2, i => easy.open[i] === 1);
  if (from < 0) return [];
  easy.walk(from);
  const squeezes: Array<{ at: GameMapCell; ids: string[] }> = [];
  for (const { id, at, reach } of targets) {
    const end = ways.nearest(at, reach, i => ways.steps[i]! >= 0);
    if (end < 0 || easy.nearest(at, reach + 1, i => easy.steps[i]! >= 0) >= 0) continue;
    let tight = -1;
    for (const i of ways.back(end)) if (easy.steps[i]! < 0) tight = i; else if (tight >= 0) break;
    if (tight < 0) continue;
    const cell = ways.cell(tight), known = squeezes.find(one => Math.hypot(one.at[0] - cell[0], one.at[1] - cell[1]) < 1.5);
    if (known) known.ids.push(id); else squeezes.push({ at: cell, ids: [id] });
  }
  return squeezes.map(squeeze => ({ level: 'note', kind: 'narrow', ...squeeze }));
}

/** Where the camera never gets, nobody sees anything. */
function outside(map: GameMap, targets: Target[]): GameMapFinding[] {
  const box = gameMapCameraBox(map);
  if (!box) return [];
  return [{ what: 'start' as const, id: 'start', at: map.start }, ...targets].flatMap(({ what, id, at }): GameMapFinding[] => {
    const x = (at[0] - at[1]) * map.tile / 2 - box.left, y = (at[0] + at[1]) * map.tile / 4 - box.top;
    return x >= 0 && y >= 0 && x <= box.width && y <= box.height ? [] : [{ level: 'problem', kind: 'hidden', what, id, at }];
  });
}

function hidden(floor: Floor, view: MapView, ways: Ways, targets: Target[]): GameMapFinding[] {
  const found: GameMapFinding[] = [];
  const covered = (at: GameMapCell, but?: string): string | undefined => {
    const head = hiddenBy(view, at, HEAD), chest = hiddenBy(view, at, CHEST), by = floor.things[head]?.id;
    return head >= 0 && chest >= 0 && by !== but ? by : undefined;
  };
  for (const { what, id, at, of, passing } of targets) {
    const by = passing ? undefined : covered(at, of);
    // Whoever cannot see an exit or a person does not know it is there. Anything else shows once they are close.
    if (by) found.push({ level: what === 'exit' || what === 'person' ? 'problem' : 'note', kind: 'hidden', what, id, by, at });
  }
  const lost = new Map<number, string>();
  for (let z = 0; z < floor.depth; z++) for (let x = 0; x < floor.width; x++) {
    const cell: GameMapCell = [x + 0.5, z + 0.5], by = ways.nearest(cell, 0.4, i => ways.steps[i]! >= 0) >= 0 ? covered(cell) : undefined;
    if (by) lost.set(z * floor.width + x, by);
  }
  for (const first of [...lost.keys()]) {
    if (!lost.has(first)) continue;
    const cells: number[] = [first], by = new Map<string, number>();
    by.set(lost.get(first)!, 1);
    lost.delete(first);
    for (let i = 0; i < cells.length; i++) for (const next of [cells[i]! - 1, cells[i]! + 1, cells[i]! - floor.width, cells[i]! + floor.width]) {
      const thing = lost.get(next);
      if (!thing) continue;
      by.set(thing, (by.get(thing) ?? 0) + 1);
      lost.delete(next);
      cells.push(next);
    }
    const middleCell = cells[Math.floor(cells.length / 2)]!;
    if (cells.length > 2) found.push({ level: 'note', kind: 'hidden-ground', cells: cells.length, by: [...by].sort((a, b) => b[1] - a[1])[0]![0], at: [middleCell % floor.width + 0.5, Math.floor(middleCell / floor.width) + 0.5] });
  }
  return found;
}
