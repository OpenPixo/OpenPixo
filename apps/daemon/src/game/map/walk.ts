import { GAME_MAP_EXIT_WIDTH, gameMapThings, type GameMap, type GameMapBox, type GameMapCell, type GameMapExit, type GameMapSide, type GameMapThing } from '@openpixo/contracts';

/** Path cells per map cell. The readers in `game-sdk/openpixo-map` count the same way. */
export const FINE = 4;
const PERSON = 0.25;

interface Solid { id: string; box: GameMapBox }

/** The cells at the edge of a map that an exit opens. */
export function exitCells(exit: GameMapExit & { side: GameMapSide }, width: number, depth: number): GameMapCell[] {
  const wide = exit.width ?? GAME_MAP_EXIT_WIDTH, alongZ = exit.side.endsWith('x'), first = Math.round((alongZ ? exit.at[1] : exit.at[0]) - wide / 2);
  const edge = exit.side === '-x' || exit.side === '-z' ? 0 : (alongZ ? width : depth) - 1;
  return Array.from({ length: wide }, (_, i) => alongZ ? [edge, first + i] : [first + i, edge]);
}

/** Where a body fits on a map. The same rules as the readers a game walks by, so that what is checked here holds there. */
export class Floor {
  readonly things: GameMapThing[];
  readonly width: number;
  readonly depth: number;
  private readonly near: Solid[][];

  constructor(readonly map: GameMap) {
    this.width = map.ground.rows[0]!.length;
    this.depth = map.ground.rows.length;
    // What shuts an exit stands there only when the exit leads nowhere, which is settled when pieces are joined.
    this.things = gameMapThings(map).filter(thing => !thing.shuts);
    // A door will be opened, so there is a way through it.
    const solids: Solid[] = [
      ...this.things.filter(thing => thing.solid && !thing.door).flatMap(thing => thing.covers.map(box => ({ id: thing.id, box }))),
      ...(map.people ?? []).filter(person => person.solid && person.at).map(({ id, at }) => ({ id, box: [at![0] - PERSON, at![1] - PERSON, at![0] + PERSON, at![1] + PERSON] as GameMapBox })),
    ];
    // A body is never wider than two cells to a side, so what stands three cells away cannot touch it.
    this.near = Array.from({ length: this.width * this.depth }, () => []);
    for (const solid of solids) {
      const [x0, z0, x1, z1] = solid.box;
      for (let z = Math.max(0, Math.floor(z0) - 2); z < Math.min(this.depth, Math.ceil(z1) + 2); z++) {
        for (let x = Math.max(0, Math.floor(x0) - 2); x < Math.min(this.width, Math.ceil(x1) + 2); x++) this.near[z * this.width + x]!.push(solid);
      }
    }
  }

  ground([x, z]: GameMapCell): string { return this.map.ground.rows[Math.floor(z)]?.[Math.floor(x)] ?? ''; }
  walkable(cell: GameMapCell): boolean { return this.map.ground.kinds[this.ground(cell)]?.walk === true; }

  /** The solid thing that a body here would touch. */
  touching([x, z]: GameMapCell, radius: number): string | undefined {
    return this.near[Math.floor(z) * this.width + Math.floor(x)]?.find(({ box: [x0, z0, x1, z1] }) =>
      (x - Math.min(Math.max(x, x0), x1)) ** 2 + (z - Math.min(Math.max(z, z0), z1)) ** 2 < Math.max(radius * radius, 1e-9))?.id;
  }

  hasRoom([x, z]: GameMapCell, radius: number): boolean {
    return this.walkable([x, z]) && this.walkable([x + radius, z]) && this.walkable([x - radius, z]) && this.walkable([x, z + radius]) && this.walkable([x, z - radius])
      && this.touching([x, z], radius) === undefined;
  }
}

/** The path cells a body of this size fits in, and how far each is from where it starts. */
export class Ways {
  readonly width: number;
  readonly depth: number;
  readonly open: Uint8Array;
  /** Steps from the start, or -1. */
  readonly steps: Int32Array;
  private readonly before: Int32Array;

  constructor(floor: Floor, radius: number) {
    this.width = floor.width * FINE;
    this.depth = floor.depth * FINE;
    this.open = new Uint8Array(this.width * this.depth);
    for (let i = 0; i < this.open.length; i++) this.open[i] = floor.hasRoom(this.cell(i), radius) ? 1 : 0;
    this.steps = new Int32Array(this.open.length).fill(-1);
    this.before = new Int32Array(this.open.length).fill(-1);
  }

  cell(i: number): GameMapCell { return [(i % this.width + 0.5) / FINE, (Math.floor(i / this.width) + 0.5) / FINE]; }

  /** The nearest path cell within `reach` cells that passes, or -1. */
  nearest([x, z]: GameMapCell, reach: number, passes: (i: number) => boolean): number {
    let best = -1, far = reach * reach;
    for (let fz = Math.max(0, Math.floor((z - reach) * FINE)); fz <= Math.min(this.depth - 1, Math.floor((z + reach) * FINE)); fz++) {
      for (let fx = Math.max(0, Math.floor((x - reach) * FINE)); fx <= Math.min(this.width - 1, Math.floor((x + reach) * FINE)); fx++) {
        const i = fz * this.width + fx, [cx, cz] = this.cell(i), d = (cx - x) ** 2 + (cz - z) ** 2;
        if (d <= far && passes(i)) { best = i; far = d; }
      }
    }
    return best;
  }

  /** Walks everywhere there is to walk from one path cell, and lists where it came. */
  walk(from: number, seen: Int32Array = this.steps): number[] {
    const queue = [from];
    seen[from] = 0;
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head]!, x = i % this.width;
      for (const next of [x > 0 ? i - 1 : -1, x < this.width - 1 ? i + 1 : -1, i - this.width, i + this.width]) {
        if (next < 0 || next >= this.open.length || !this.open[next] || seen[next]! >= 0) continue;
        seen[next] = seen[i]! + 1;
        if (seen === this.steps) this.before[next] = i;
        queue.push(next);
      }
    }
    return queue;
  }

  /** The way from the start to a path cell, the end first. */
  *back(to: number): Generator<number> { for (let i = to; i >= 0; i = this.before[i]!) yield i; }
}
