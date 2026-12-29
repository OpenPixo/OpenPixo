/**
 * Reads a map file of an isometric game (`maps/<name>.json`): what is solid, ways through, how far a blow or a
 * look gets, what stands in front of what, and the small map. It draws nothing, so it works with Phaser,
 * Three.js or a plain canvas.
 * Cells: x runs down-right on screen, z down-left, heights up.
 */
export type Cell = [x: number, z: number];
export type Box = [x0: number, z0: number, x1: number, z1: number];
export interface Rect { left: number; top: number; right: number; bottom: number }

/** A piece of a thing's shape, in the isometric kit's words: `box`, or a `roof`, `cylinder`, `arch` or `archway`. */
type Part = { box?: number[] } & Record<string, unknown>;
interface Kind { covers: Box[]; height: number; parts?: Part[]; solid?: boolean; flat?: boolean; flip?: boolean; use?: Cell; wall?: 'in' | 'on'; [own: string]: unknown }
export interface MapObject extends Partial<Kind> { id: string; kind: string; at: Cell }
export interface MapPerson { id: string; at?: Cell; walk?: Cell[]; solid?: boolean; [own: string]: unknown }
export interface MapExit { id: string; at: Cell; to?: string; arrive?: Cell; side?: string; width?: number; [own: string]: unknown }
export interface MapData {
  name: string; tile: number; body?: number; start: Cell;
  ground: { kinds: Record<string, { name: string; walk: boolean; color?: string; open?: boolean; wall?: { far: string | string[]; near?: string | string[]; corner?: string; nearCorner?: string } }>; rows: string[] };
  pictures?: Array<{ file: string; left: number; top: number; width: number; height: number }>;
  camera?: { at: Cell; size: [width: number, height: number] };
  kinds: Record<string, Kind>;
  objects: MapObject[];
  people?: MapPerson[]; spawns?: Array<{ id: string; at: Cell; [own: string]: unknown }>; exits?: MapExit[];
  [own: string]: unknown;
}

/**
 * A thing with everything its kind says, the game's own keys as well. `covers` and `use` are cells of the map.
 * `wall` tells the pieces a room built for itself (`far`, `near`, `corner`) and what belongs `in` or `on` them.
 */
export interface Thing { id: string; kind: string; at: Cell; flip: boolean; covers: Box[]; height: number; solid: boolean; flat: boolean; use?: Cell; parts?: Part[]; wall?: 'far' | 'near' | 'corner' | 'in' | 'on'; [own: string]: unknown }
/** Somebody who moves, for the draw order. */
export interface Body { cell: Cell; radius?: number; height?: number }

/** `tops`: how high it stands on which part of its box. */
type Solid = { id: string; box: Box; tops: Array<[box: Box, height: number]> };
/** One cell long, where the floor meets the ground its walls stand on. */
interface Edge { x: number; z: number; alongX: boolean; far: boolean; wall: NonNullable<MapData['ground']['kinds'][string]['wall']> }
type Block = [x0: number, x1: number, z0: number, z1: number, y0: number, y1: number];
interface Drawn { thing: Thing; whole: Block; parts: Block[]; rect: Rect; behind: number[]; /** Among the pieces of a wall: which of two that are built into each other shows whole. */ rank: number }

const FINE = 4;
const RISE = 0.61;
const ROOT = Math.SQRT2;

export class PixoMap {
  readonly data: MapData;
  readonly tile: number;
  readonly rise: number;
  readonly width: number;
  readonly depth: number;
  readonly things: Thing[];
  /** What the camera ever shows, in pixels. Stop it at this edge. Undefined when the map does not say. */
  readonly camera: Rect | undefined;
  private readonly near: Solid[][];
  /** By ground: how tall the walls are that stand on it. */
  private readonly rock = new Map<string, number>();
  private readonly open = new Set<string>();
  private readonly walls = new Set<string>();
  /** The pieces that close a low wall. */
  private readonly ends = new Set<string>();
  private readonly grids = new Map<number, Uint8Array>();
  private readonly drawn: Drawn[];

  constructor(data: MapData) {
    this.data = data;
    this.tile = data.tile;
    this.rise = data.tile * RISE;
    this.width = data.ground.rows[0]!.length;
    this.depth = data.ground.rows.length;
    this.things = data.objects.map(object => this.thing(object));
    this.things.push(...this.wallsOf(this.things));
    if (data.camera) {
      const { at, size: [width, height] } = data.camera, middle = this.toScreen(at), left = Math.round(middle.x - width / 2), top = Math.round(middle.y - height / 2);
      this.camera = { left, top, right: left + width, bottom: top + height };
    }
    this.near = Array.from({ length: this.width * this.depth }, () => []);
    for (const thing of this.things) if (thing.solid) this.addThing(thing);
    for (const { id, at, solid } of data.people ?? []) if (solid && at) this.addSolid({ id, box: [at[0] - 0.25, at[1] - 0.25, at[0] + 0.25, at[1] + 0.25], tops: [] });
    for (const [key, { wall }] of Object.entries(data.ground.kinds)) if (wall) this.rock.set(key, Math.max(0, ...[wall.far].flat().map(kind => data.kinds[kind]!.height)));
    this.drawn = this.things.map(thing => {
      const parts = thing.covers.map(([x0, z0, x1, z1]): Block => [x0, x1, z0, z1, 0, thing.height]);
      const whole: Block = [Math.min(...parts.map(p => p[0])), Math.max(...parts.map(p => p[1])), Math.min(...parts.map(p => p[2])), Math.max(...parts.map(p => p[3])), 0, thing.height];
      return { thing, whole, parts, rect: this.rectOf(reachOf(thing, whole)), behind: [], rank: thing.wall === 'corner' ? 4 : thing.wall === 'far' ? 3 : thing.wall !== 'near' ? 0 : this.ends.has(thing.id) ? 2 : 1 };
    });
    this.pairUp();
  }

  // ---- places ----

  /** Pixels from the corner of cell 0, 0. `up` is a height in cells. */
  toScreen([x, z]: Cell, up = 0): { x: number; y: number } { return { x: (x - z) * this.tile / 2, y: (x + z) * this.tile / 4 - up * this.rise }; }
  toCell({ x, y }: { x: number; y: number }): Cell { const a = x / (this.tile / 2), b = y / (this.tile / 4); return [(a + b) / 2, (b - a) / 2]; }
  /** The character of the ground here, or an empty text outside. */
  groundAt([x, z]: Cell): string { return this.data.ground.rows[Math.floor(z)]?.[Math.floor(x)] ?? ''; }
  findThing(id: string): Thing | undefined { return this.things.find(thing => thing.id === id); }
  exitAt([x, z]: Cell, reach = 0.8): MapExit | undefined { return this.data.exits?.find(exit => Math.hypot(exit.at[0] - x, exit.at[1] - z) <= reach); }

  // ---- walking ----

  walkable(cell: Cell): boolean { return this.data.ground.kinds[this.groundAt(cell)]?.walk === true; }

  /** Is there room for a body of this size here? */
  hasRoom([x, z]: Cell, radius: number): boolean {
    if (!this.walkable([x, z]) || !this.walkable([x + radius, z]) || !this.walkable([x - radius, z]) || !this.walkable([x, z + radius]) || !this.walkable([x, z - radius])) return false;
    return !this.solidsNear([x, z]).some(({ box }) => { const [nx, nz] = clamp([x, z], box); return (x - nx) ** 2 + (z - nz) ** 2 < Math.max(radius * radius, 1e-9); });
  }

  /** A door opens, a barrel breaks: what is not solid any more lets bodies through, until it is again. */
  setSolid(id: string, solid: boolean): void {
    const thing = solid && !this.walls.has(id) ? this.findThing(id) : undefined;
    if (thing) { this.addThing(thing); this.grids.clear(); }
    if (solid ? this.open.delete(id) : !this.open.has(id) && this.open.add(id)) this.grids.clear();
  }

  /** Where a body gets to that wants to move by `step`. It slides along whatever is solid. One that stands in something walks out of it first. */
  slide(from: Cell, step: Cell, radius: number): Cell {
    const long = Math.hypot(step[0], step[1]), most = Math.max(radius * 0.9, 0.05);
    if (!this.hasRoom(from, radius - 0.02)) {
      const grid = this.grid(radius), spot = this.openNear(grid, from);
      if (spot < 0) return from;
      const [x, z] = this.fineCell(spot), far = Math.hypot(x - from[0], z - from[1]);
      return far <= long ? [x, z] : [from[0] + (x - from[0]) / far * long, from[1] + (z - from[1]) / far * long];
    }
    // A long step, from a slow frame or a dash, is walked in short ones, so that nobody jumps a wall.
    if (long > most) {
      const parts = Math.ceil(long / most);
      let at = from;
      for (let i = 0; i < parts; i++) at = this.slide(at, [step[0] / parts, step[1] / parts], radius);
      return at;
    }
    let at: Cell = [from[0] + step[0], from[1] + step[1]];
    for (let turn = 0; turn < 3; turn++) for (const { box } of this.solidsNear(at)) {
      const [nx, nz] = clamp(at, box), d = Math.hypot(at[0] - nx, at[1] - nz);
      if (d < 1e-4) at = from; else if (d < radius) at = [nx + (at[0] - nx) / d * radius, nz + (at[1] - nz) / d * radius];
    }
    if (this.hasRoom(at, radius - 0.02) && Math.hypot(at[0] - from[0], at[1] - from[1]) < long * 1.2 + 0.01) return at;
    for (const only of [[from[0] + step[0], from[1]], [from[0], from[1] + step[1]]] as Cell[]) if (this.hasRoom(only, radius - 0.02)) return only;
    return from;
  }

  /** The way to a cell in straight lines, without the first point. An end inside something becomes the nearest open spot. When no way leads there, it goes as near as it gets. */
  way(from: Cell, to: Cell, radius = this.data.body ?? 0.28): Cell[] {
    const grid = this.grid(radius), first = this.openNear(grid, from, radius - 0.04), last = this.openNear(grid, to);
    if (first < 0 || last < 0) return [];
    const points: Cell[] = [from, ...this.search(grid, first, last).map(i => this.fineCell(i))];
    if (this.hasRoom(to, radius) && this.clear(points[points.length - 1]!, to, radius)) points.push(to);
    const out: Cell[] = [];
    for (let i = 0; i < points.length - 1;) {
      let j = points.length - 1;
      if (!this.clear(points[i]!, points[j]!, radius)) { j = i + 1; while (j + 2 < points.length && this.clear(points[i]!, points[j + 2]!, radius)) j += 2; }
      out.push(points[j]!);
      i = j;
    }
    return out;
  }

  // ---- blows, shots and looks ----

  /**
   * Does a blow, a shot or a look get from here to there? What stops feet is not in its way, only what stands at least
   * `up` cells high: a wall, a pillar, a closed door. It is enough when it gets to a side of somebody, `radius` from
   * their middle. For an arrow in flight, ask from where it was shot, with a `radius` of 0. Whom it meets on the
   * way is for the game to say. Something tall that is struck itself is in its own way, so ask for a spot before it.
   */
  reaches(from: Cell, to: Cell, up = 2, radius = 0.25): boolean {
    const [dx, dz] = [to[0] - from[0], to[1] - from[1]], long = Math.hypot(dx, dz), tall: Box[] = [];
    // Whatever stands within two cells is known to each cell, so every second one is asked.
    for (let i = 0, n = Math.ceil(long / 2); i < n; i++) for (const { tops } of this.solidsNear([from[0] + dx * (i + 0.5) / n, from[1] + dz * (i + 0.5) / n])) for (const [box, height] of tops) if (height >= up) tall.push(box);
    return [0, radius, -radius].some(by => {
      const x = from[0] - dz / (long || 1) * by, z = from[1] + dx / (long || 1) * by;
      return !tall.some(box => through(x, z, dx, dz, box)) && this.rockOn(x, z, dx, dz, up) <= 1;
    });
  }

  // ---- drawing ----

  /**
   * Everything from the farthest to the nearest: a thing as its id, a body as its number in `bodies`.
   * Call it every frame with whoever moves. `view` leaves out what is not on screen.
   */
  order(bodies: readonly Body[], view?: Rect): Array<string | number> {
    const count = this.drawn.length, shown = this.drawn.map(({ rect }) => !view || meets(rect, view)), before = this.drawn.map(({ behind }) => behind.filter(i => shown[i]));
    const walkers = bodies.map(({ cell: [x, z], radius = 0.2, height = 1.05 }) => { const block: Block = [x - radius, x + radius, z - radius, z + radius, 0, height]; return { block, rect: this.rectOf(block) }; });
    walkers.forEach((walker, w) => {
      const mine: number[] = [];
      this.drawn.forEach((one, i) => {
        if (!shown[i] || !meets(one.rect, walker.rect)) return;
        if (one.thing.flat || nearer(walker.block, partAt(one, walker.block))) mine.push(i); else before[i]!.push(count + w);
      });
      for (let other = 0; other < w; other++) if (meets(walkers[other]!.rect, walker.rect)) { if (nearer(walker.block, walkers[other]!.block)) mine.push(count + other); else before[count + other]!.push(count + w); }
      before.push(mine);
    });
    const state = new Uint8Array(before.length), out: Array<string | number> = [];
    for (let i = 0; i < before.length; i++) {
      if (i < count && !shown[i]) continue;
      const stack = [i];
      while (stack.length) {
        const top = stack[stack.length - 1]!, next = state[top] === 2 ? undefined : before[top]!.find(b => state[b] === 0);
        if (state[top] === 0) state[top] = 1;
        if (next !== undefined) { stack.push(next); continue; }
        if (state[top] !== 2) { state[top] = 2; out.push(top < count ? this.drawn[top]!.thing.id : top - count); }
        stack.pop();
      }
    }
    return out;
  }

  /** The small map as RGBA pixels, seen like the game: streets in their colour with a light edge. `view` is in screen pixels. */
  smallMap(width: number, height: number, view: Rect = this.bounds()): Uint8ClampedArray<ArrayBuffer> {
    const pixels = new Uint8ClampedArray(width * height * 4), cell = (x: number, y: number) => this.toCell({ x: view.left + (x + 0.5) * (view.right - view.left) / width, y: view.top + (y + 0.5) * (view.bottom - view.top) / height });
    const open = Uint8Array.from({ length: width * height }, (_, i) => this.hasRoom(cell(i % width, Math.floor(i / width)), 0.02) ? 1 : 0);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!open[i]) continue;
      const inside = open[i - 1]! + open[i + 1]! + open[i - width]! + open[i + width]! === 4;
      const color = Number.parseInt((this.data.ground.kinds[this.groundAt(cell(x, y))]?.color ?? '#808080').slice(1), 16);
      pixels.set(inside ? [color >> 16, color >> 8 & 255, color & 255, 184] : [153, 171, 199, 242], i * 4);
    }
    return pixels;
  }

  /** The part of the screen the ground covers. */
  bounds(): Rect { return { left: -this.depth * this.tile / 2, right: this.width * this.tile / 2, top: 0, bottom: (this.width + this.depth) * this.tile / 4 }; }

  // ---- inside ----

  private thing(object: MapObject): Thing {
    const one = { ...this.data.kinds[object.kind]!, ...object } as Kind & MapObject, { covers, solid, flat, use } = one, [x, z] = object.at, flip = one.flip === true;
    const point = ([px, pz]: Cell): Cell => flip ? [x + pz, z + px] : [x + px, z + pz];
    return { ...one, flip, solid: one.wall === 'on' ? solid === true : solid !== false && flat !== true, flat: flat === true, ...(use ? { use: point(use) } : {}),
      covers: covers.map(([x0, z0, x1, z1]) => [...point([x0, z0]), ...point([x1, z1])] as unknown as Box) };
  }
  private addSolid(solid: Solid): void {
    this.walls.add(solid.id);
    const [x0, z0, x1, z1] = solid.box;
    for (let z = Math.max(0, Math.floor(z0) - 2); z < Math.min(this.depth, Math.ceil(z1) + 2); z++) for (let x = Math.max(0, Math.floor(x0) - 2); x < Math.min(this.width, Math.ceil(x1) + 2); x++) this.near[z * this.width + x]!.push(solid);
  }
  private addThing({ id, at, flip, covers, height, parts = [] }: Thing): void {
    const shape = parts.map(part => partBox(part, at, flip));
    for (const box of covers) {
      // A statue stands as high as a wall, the plinth around it does not.
      const tops = shape.map(([x0, x1, z0, z1, , y1]): [Box, number] => [[Math.max(x0, box[0]), Math.max(z0, box[1]), Math.min(x1, box[2]), Math.min(z1, box[3])], y1]).filter(([[x0, z0, x1, z1]]) => x0 < x1 && z0 < z1);
      this.addSolid({ id, box, tops: tops.length ? tops : [[box, height]] });
    }
  }
  /** How many cells of a line lead through rock as tall as this. The low wall towards the player only leaves the view open: one reaches over a corner of it, not into the next room. */
  private rockOn(x: number, z: number, dx: number, dz: number, up: number): number {
    if (!this.rock.size) return 0;
    const long = Math.hypot(dx, dz), n = Math.ceil(long * 4);
    let rock = 0;
    for (let i = 0; i < n; i++) if ((this.rock.get(this.groundAt([x + dx * (i + 0.5) / n, z + dz * (i + 0.5) / n])) ?? -1) >= up) rock++;
    return rock * long / n;
  }
  private solidsNear([x, z]: Cell): Solid[] {
    if (x < 0 || z < 0 || x >= this.width || z >= this.depth) return [];
    const all = this.near[Math.floor(z) * this.width + Math.floor(x)]!;
    return this.open.size ? all.filter(solid => !this.open.has(solid.id)) : all;
  }
  private fineCell(i: number): Cell { const wide = this.width * FINE; return [(i % wide + 0.5) / FINE, (Math.floor(i / wide) + 0.5) / FINE]; }
  private grid(radius: number): Uint8Array {
    let grid = this.grids.get(radius);
    if (!grid) this.grids.set(radius, grid = Uint8Array.from({ length: this.width * this.depth * FINE * FINE }, (_, i) => this.hasRoom(this.fineCell(i), radius) ? 1 : 0));
    return grid;
  }
  private clear(a: Cell, b: Cell, radius: number): boolean {
    const steps = Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / 0.12);
    for (let i = 1; i < steps; i++) if (!this.hasRoom([a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps], radius)) return false;
    return true;
  }
  /** The nearest open path cell, and for a body only one it can walk to in a straight line. */
  private openNear(grid: Uint8Array, cell: Cell, body = 0): number {
    const wide = this.width * FINE, deep = this.depth * FINE, x = Math.floor(cell[0] * FINE), z = Math.floor(cell[1] * FINE);
    let best = -1, far = Infinity;
    for (let dz = -10; dz <= 10; dz++) for (let dx = -10; dx <= 10; dx++) {
      const px = x + dx, pz = z + dz, d = dx * dx + dz * dz;
      if (px < 0 || pz < 0 || px >= wide || pz >= deep || d >= far || !grid[pz * wide + px] || (body > 0 && !this.clear(cell, this.fineCell(pz * wide + px), body))) continue;
      best = pz * wide + px; far = d;
    }
    return best;
  }
  /** A* in eight directions, never across a corner. Without a way it leads as near as it gets. */
  private search(grid: Uint8Array, from: number, to: number): number[] {
    const wide = this.width * FINE, cost = new Map<number, number>([[from, 0]]), before = new Map<number, number>(), done = new Set<number>(), heap: Array<[number, number]> = [];
    const left = (i: number) => { const dx = Math.abs(i % wide - to % wide), dz = Math.abs(Math.floor(i / wide) - Math.floor(to / wide)); return Math.max(dx, dz) + (ROOT - 1) * Math.min(dx, dz); };
    push(heap, [left(from), from]);
    let end = from;
    while (heap.length) {
      const i = pop(heap)[1];
      if (done.has(i)) continue;
      done.add(i);
      if (left(i) < left(end)) end = i;
      if (i === to) break;
      const x = i % wide;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const next = i + dz * wide + dx;
        if ((!dx && !dz) || x + dx < 0 || x + dx >= wide || !grid[next] || done.has(next) || (dx && dz && (!grid[i + dx] || !grid[i + dz * wide]))) continue;
        const total = cost.get(i)! + (dx && dz ? ROOT : 1);
        if (total >= (cost.get(next) ?? Infinity)) continue;
        cost.set(next, total); before.set(next, i); push(heap, [total + left(next), next]);
      }
    }
    const path: number[] = [];
    for (let i: number | undefined = end; i !== undefined; i = before.get(i)) path.push(i);
    return path.reverse();
  }
  /** The walls of a room, from the shape of its floor: tall on the far sides, low towards the player, open at its exits. The same rules as `pixo game map`. */
  private wallsOf(things: Thing[]): Thing[] {
    const { kinds, rows } = this.data.ground, edges: Edge[] = [], out: Thing[] = [];
    if (!Object.values(kinds).some(kind => kind.wall)) return out;
    const at = (x: number, z: number) => kinds[rows[z]?.[x] ?? ''], name = ({ x, z, alongX, far }: Edge, by = 0) => `${far} ${alongX} ${alongX ? x + by : x} ${alongX ? z : z + by}`;
    const look = (x: number, z: number, alongX: boolean, far: boolean) => {
      const here = at(x, z), step = far ? -1 : 1, wall = (alongX ? at(x, z + step) : at(x + step, z))?.wall;
      if (here && wall && !here.wall && (here.walk || here.color || here.open)) edges.push({ x: alongX || far ? x : x + 1, z: alongX && !far ? z + 1 : z, alongX, far, wall });
    };
    for (const far of [true, false]) {
      for (let z = 0; z < this.depth; z++) for (let x = 0; x < this.width; x++) look(x, z, true, far);
      for (let x = 0; x < this.width; x++) for (let z = 0; z < this.depth; z++) look(x, z, false, far);
    }

    const opened = new Set<string>();
    for (const { at: [x, z], side, width = 3 } of this.data.exits ?? []) if (!side) {
      let best: Edge | undefined, least = Infinity;
      for (const edge of edges) {
        const away = Math.abs(edge.alongX ? z - edge.z : x - edge.x), beside = edge.alongX ? x - edge.x : z - edge.z, back = edge.far ? 1 : -2;
        if (away > 1 || beside < 0 || beside >= 1) continue;
        // At the end of a passage, the end is where one walks straight on.
        const score = away + ((edge.alongX ? at(edge.x, edge.z + back) : at(edge.x + back, edge.z))?.walk ? 0 : 10);
        if (score < least - 1e-9) { best = edge; least = score; }
      }
      if (best) for (let i = Math.round((best.alongX ? x : z) - width / 2), n = 0; n < width; n++) opened.add(name({ ...best, ...(best.alongX ? { x: i + n } : { z: i + n }) }));
    }

    const built = things.filter(thing => thing.wall === 'in' && !thing.shuts), closed = new Map<string, 'wall' | 'in' | 'open' | 'none'>(), steps = new Map<string, number>();
    const add = (id: string, wall: 'far' | 'near' | 'corner', kind: string, x: number, z: number, flip: boolean) => { out.push({ ...this.thing({ id: `${id}:${x},${z}${flip ? ':z' : ''}`, kind, at: [x, z], flip }), wall }); };
    for (const edge of edges) {
      const { x, z, alongX, far, wall } = edge, from = alongX ? x : z, step = (steps.get(name(edge, -1)) ?? -1) + 1, of = far ? wall.far : wall.near, list = typeof of === 'string' ? [of] : of ?? [];
      steps.set(name(edge), step);
      const filled = built.some(({ at: foot, flip, covers }) => flip !== alongX && Math.abs(flip ? foot[0] - x : foot[1] - z) <= 0.25
        && Math.min(1, Math.max(...covers.map(box => box[flip ? 3 : 2])) - from) - Math.max(0, Math.min(...covers.map(box => box[flip ? 1 : 0])) - from) >= 0.5);
      const state = filled ? 'in' : opened.has(name(edge)) ? 'open' : list.length ? 'wall' : 'none';
      closed.set(name(edge), state);
      if (state === 'wall') add(far ? 'wall' : 'edge', far ? 'far' : 'near', list[step % list.length]!, x, z, !alongX);
    }
    const posts = new Set<string>();
    for (const edge of edges) {
      const { x, z, alongX, far, wall: { corner, nearCorner } } = edge, state = closed.get(name(edge)), before = closed.get(name(edge, -1)), after = closed.get(name(edge, 1));
      const close = (id: string, kind: string, px: number, pz: number) => {
        if (posts.has(`${id}:${px},${pz}`)) return;
        posts.add(`${id}:${px},${pz}`);
        if (id !== 'post') this.ends.add(`${id}:${px},${pz}`);
        add(id, id === 'post' ? 'corner' : 'near', kind, px, pz, false);
      };
      if (!far) {
        if (!nearCorner || state !== 'wall') continue;
        // Two low walls that meet share one piece. One that runs into a tall wall needs none.
        const joins = (next: string | undefined) => next === 'wall' || next === 'in', across = (by: number, back: number, tall: boolean) => closed.get(name({ ...edge, alongX: !alongX, far: tall, x: x + (alongX ? by : back), z: z + (alongX ? back : by) }));
        const first = across(0, 0, false), last = across(1, -1, false), px = alongX ? x + 1 : x, pz = alongX ? z : z + 1;
        if (before === 'open' || !(joins(before) || first === 'in' || joins(across(0, -1, true)))) close(before !== 'open' && first === 'wall' ? 'turn' : 'stop', nearCorner, x, z);
        if (after !== 'open' && (joins(after) || last === 'in' || joins(across(1, 0, true)))) continue;
        if (after === 'open' || last !== 'wall') {
          // An end keeps to its own wall, so that the way out stays as wide as it is.
          const short = Math.round((1 - Math.max(0, ...this.data.kinds[nearCorner]!.covers.map(box => box[alongX ? 2 : 3]))) * 100) / 100;
          close('end', nearCorner, alongX ? x + short : x, alongX ? z : z + short);
        } else if (at(px, pz)?.wall) close('turn', nearCorner, px, pz);
        continue;
      }
      if (!corner || state === 'open') continue;
      const post = (px: number, pz: number) => close('post', corner, px, pz);
      if (before === undefined && closed.has(name({ ...edge, alongX: !alongX })) && at(x - 1, z - 1)?.wall) post(x, z);
      else if (state === 'wall' && (before === undefined || before === 'open')) post(alongX ? x + 0.5 : x, alongX ? z : z + 0.5);
      if (state === 'wall' && (after === undefined || after === 'open')) post(alongX ? x + 1 : x, alongX ? z : z + 1);
    }
    return out;
  }
  private rectOf([x0, x1, z0, z1, y0, y1]: Block): Rect {
    const { tile, rise } = this, more = 0.5; // a painter goes a little past the shape
    return { left: (x0 - z1 - more) * tile / 2, right: (x1 - z0 + more) * tile / 2, top: (x0 + z0) * tile / 4 - (y1 + more) * rise, bottom: (x1 + z1) * tile / 4 - y0 * rise + more * tile / 4 };
  }
  private pairUp(): void {
    const by = this.drawn.map((_, i) => i).sort((a, b) => this.drawn[a]!.rect.left - this.drawn[b]!.rect.left);
    for (let p = 0; p < by.length; p++) for (let q = p + 1; q < by.length; q++) {
      const a = this.drawn[by[p]!]!, b = this.drawn[by[q]!]!;
      if (b.rect.left >= a.rect.right) break;
      if (!meets(a.rect, b.rect)) continue;
      const joined = a.rank && b.rank && a.rank !== b.rank && crosses(a.whole, b.whole);
      const over = joined ? a.rank > b.rank : a.thing.flat !== b.thing.flat ? b.thing.flat : nearer(partAt(a, b.whole), partAt(b, a.whole));
      if (over) a.behind.push(by[q]!); else b.behind.push(by[p]!);
    }
  }
}

const clamp = ([x, z]: Cell, [x0, z0, x1, z1]: Box): Cell => [Math.min(Math.max(x, x0), x1), Math.min(Math.max(z, z0), z1)];
/** Whether a line on the floor leads through a box. Touching it does not count. */
function through(x: number, z: number, dx: number, dz: number, [x0, z0, x1, z1]: Box): boolean {
  let first = 0, last = 1;
  for (const [at, by, low, high] of [[x, dx, x0, x1], [z, dz, z0, z1]] as const) {
    if (Math.abs(by) < 1e-6) { if (at <= low || at >= high) return false; continue; }
    first = Math.max(first, Math.min((low - at) / by, (high - at) / by)); last = Math.min(last, Math.max((low - at) / by, (high - at) / by));
  }
  return last - first > 1e-6;
}
/** Whether two pieces stand on the same bit of floor. */
const crosses = (a: Block, b: Block) => Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 1e-3 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > 1e-3;
const meets = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Its picture is wider than its foot: eaves, a crown, a banner. `parts` say how far it reaches. */
function reachOf({ at, flip, parts }: Thing, whole: Block): Block {
  const out = [...whole] as Block;
  for (const part of parts ?? []) {
    const box = partBox(part, at, flip);
    for (const i of [0, 2]) { out[i] = Math.min(out[i]!, box[i]!); out[i + 1] = Math.max(out[i + 1]!, box[i + 1]!); }
    out[5] = Math.max(out[5], box[5]);
  }
  return out;
}
/** The box around a part of a thing's shape, from the floor up, where the thing stands. */
function partBox(part: Part, [x, z]: Cell, flip: boolean): Block {
  const s = (part.roof ?? part.cylinder ?? part.arch ?? part.archway ?? {}) as { x?: Cell; z?: Cell; y?: Cell; at?: Cell; r?: number };
  const [a, b] = s.at ?? [0, 0], r = s.r ?? 0, [x0, x1, , y1, z0, z1] = (part.box ?? [...(s.x ?? [a - r, a + r]), 0, s.y?.[1] ?? b + r, ...(s.z ?? (s.x ? [a - r, a + r] : [b - r, b + r]))]) as [number, number, number, number, number, number];
  return flip ? [x + z0, x + z1, z + x0, z + x1, 0, y1] : [x + x0, x + x1, z + z0, z + z1, 0, y1];
}

/** Whether `a` stands before `b`: apart along one axis first, then above, then by the middle. */
function nearer(a: Block, b: Block): boolean {
  const E = 1e-4;
  if (a[0] >= b[1] - E && b[2] < a[3] - E) return true;
  if (b[0] >= a[1] - E && a[2] < b[3] - E) return false;
  if (a[2] >= b[3] - E && b[0] < a[1] - E) return true;
  if (b[2] >= a[3] - E && a[0] < b[1] - E) return false;
  if (a[4] >= b[5] - E) return true;
  if (b[4] >= a[5] - E) return false;
  return a[0] + a[1] + a[2] + a[3] > b[0] + b[1] + b[2] + b[3] + E;
}
/** Something curved is judged by its part at the other one's place on screen. */
function partAt({ whole, parts }: Drawn, other: Block): Block {
  if (parts.length < 2) return whole;
  const across = (block: Block) => block[0] + block[1] - block[2] - block[3], at = across(other);
  return parts.reduce((best, part) => Math.abs(across(part) - at) < Math.abs(across(best) - at) ? part : best);
}

function push(heap: Array<[number, number]>, item: [number, number]): void {
  let i = heap.push(item) - 1;
  while (i > 0) { const up = i - 1 >> 1; if (heap[up]![0] <= item[0]) break; heap[i] = heap[up]!; i = up; }
  heap[i] = item;
}
function pop(heap: Array<[number, number]>): [number, number] {
  const top = heap[0]!, last = heap.pop()!;
  if (!heap.length) return top;
  let i = 0;
  for (;;) {
    let down = 2 * i + 1;
    if (down >= heap.length) break;
    if (down + 1 < heap.length && heap[down + 1]![0] < heap[down]![0]) down++;
    if (heap[down]![0] >= last[0]) break;
    heap[i] = heap[down]!; i = down;
  }
  heap[i] = last;
  return top;
}
