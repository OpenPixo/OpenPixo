/**
 * Reads a place of a side-view game (`maps/<name>.json` with `"side": 1`): how high the ground is, how a body moves
 * on it, the light, and which picture lies where. What is solid comes from the same file as the pictures, so feet
 * stand where one sees ground. It draws nothing, so it works with Phaser or a plain canvas.
 * Units are pixels of the world: x runs right, y runs down. A body is known by its feet: the middle of its foot.
 */
export type Point = [x: number, y: number];
export interface SidePicture { file: string; left: number; top: number; width: number; height: number }
export interface Ledge { id: string; /** The left end of its top. The game may move it. */ at: Point; width: number; moves?: unknown; /** Its own picture, from `at`. Only a ledge that moves has one. */ picture?: SidePicture; [own: string]: unknown }
export interface Placed { id: string; at: Point; [own: string]: unknown }
export interface SideData {
  name: string; size: Point; view: Point; start: Point;
  ground: Point[][];
  ledges?: Ledge[];
  things?: Array<Placed & { size: Point; hangs?: boolean }>; spawns?: Placed[]; exits?: Array<Placed & { to?: string }>;
  lamps?: Array<{ at: Point; reach: number; color?: string }>;
  pictures?: { ground: SidePicture[]; front: SidePicture[]; mist?: SidePicture[]; ledges?: Record<string, SidePicture>; back?: Array<{ speed: number; width: number; parts: SidePicture[] }> };
  [own: string]: unknown;
}

/** Feet, whether they stand, and on which ledge. `wall`: something was in the way this time. Hand back what `move` gave. */
export interface Body { x: number; y: number; on: boolean; wall?: boolean; ledge?: string; /** The ledge it is dropping through. */ through?: string }
export interface Floor { y: number; /** Rise for each pixel to the right. Below 0 it goes up. */ slope: number; ledge?: string }
/** One picture to put up once. `speed` and `speedY` say how far it moves while the camera moves by one. */
export interface Shown { file: string; x: number; y: number; width: number; height: number; speed: number; speedY: number; depth: number; alpha: number }

/** For a view 720 pixels high: what a foot climbs without a jump, and how far below a ledge it still lands on it. */
const CLIMB = 16, CATCH = 6;
/** Who walks here is drawn at a depth from 1 to 9. */
const BEHIND = -100, MIST = 20, GROUND = 0, FRONT = 10;

export class PixoSide {
  /** The first stretch. */
  readonly data: SideData;
  readonly size: Point;
  readonly view: Point;
  readonly start: Point;
  /** Copies, so that a game can move them. */
  readonly ledges: Ledge[] = [];
  readonly things: NonNullable<SideData['things']> = [];
  readonly spawns: Placed[] = [];
  readonly exits: NonNullable<SideData['exits']> = [];
  private readonly scale: number;
  private readonly stretches: Array<{ left: number; data: SideData }> = [];
  private readonly lines: Point[][] = [];
  /** `open`: 1 where the air is to the right of it. */
  private walls: Array<{ x: number; top: number; open: 1 | -1 }> = [];

  constructor(data: SideData) {
    this.data = data;
    this.size = [0, data.size[1]];
    this.view = data.view;
    this.start = data.start;
    this.scale = Math.min(...data.view) / 720;
    this.take(data);
  }

  /**
   * Another stretch of the same look at the right end, for a runner that never stops. Gives back the pictures that
   * are new. Its ledges, things, spawn points and exits get a number before their names: `1-beam`, `2-beam`.
   */
  add(data: SideData): Shown[] {
    const key = ({ file, x, depth }: Shown) => `${file} ${x} ${depth}`, before = new Set(this.pictures().map(key));
    this.take(data);
    return this.pictures().filter(one => !before.has(key(one)));
  }

  private take(data: SideData): void {
    const left = this.size[0], number = this.stretches.length, placed = <T extends Placed>(items: readonly T[] | undefined): T[] => (items ?? []).map(item => ({ ...item, id: number ? `${number}-${item.id}` : item.id, at: [item.at[0] + left, item.at[1]] }));
    this.stretches.push({ left, data });
    this.ledges.push(...placed(data.ledges).map((ledge, i): Ledge => { const picture = data.pictures?.ledges?.[data.ledges![i]!.id]; return picture ? { ...ledge, picture } : ledge; }));
    this.things.push(...placed(data.things));
    this.spawns.push(...placed(data.spawns));
    this.exits.push(...placed(data.exits));
    for (const line of data.ground) {
      const moved = line.map(([x, y]): Point => [x + left, y]), last = this.lines[this.lines.length - 1], end = last?.[last.length - 1];
      // Ground that runs over the joint is one line. At another height it makes a wall there.
      if (last && end && end[0] === moved[0]![0]) last.push(...(Math.abs(end[1] - moved[0]![1]) < 0.5 ? moved.slice(1) : moved)); else this.lines.push(moved);
    }
    this.size[0] = left + data.size[0];
    this.walls = this.lines.flatMap(line => {
      const first = line[0]!, last = line[line.length - 1]!, walls: PixoSide['walls'] = [{ x: first[0], top: first[1], open: -1 }, { x: last[0], top: last[1], open: 1 }];
      for (let i = 1; i < line.length; i++) if (line[i]![0] === line[i - 1]![0]) walls.push({ x: line[i]![0], top: Math.min(line[i]![1], line[i - 1]![1]), open: line[i]![1] < line[i - 1]![1] ? -1 : 1 });
      return walls;
    });
  }

  ledge(id: string): Ledge | undefined { return this.ledges.find(one => one.id === id); }

  /** How high the ground is, or null over a gap. At a wall it is the upper end. */
  groundAt(x: number): number | null { return this.ground(x)?.y ?? null; }

  /** What lies below a point, for a shadow, a dropped coin or somebody who is set down. Null: a gap. */
  floorAt(x: number, y: number): Floor | null {
    let best: Floor | null = this.ground(x);
    for (const { id, at, width } of this.ledges) if (x >= at[0] && x <= at[0] + width && at[1] >= y - 1 && (!best || at[1] < best.y)) best = { y: at[1], slope: 0, ledge: id };
    return best;
  }

  /**
   * Moves a body by dx, dy and says where it got to. It keeps its feet on slopes, climbs small steps, stops at walls,
   * lands on ledges from above and passes them from below. Your own gravity and jump make dx and dy: set the speed
   * down to 0 when `on` comes back, and give a little downwards while it stands.
   * `half` is half its width. `drop` lets it fall through the ledge it stands on. Who stands on a ledge that the game
   * moved is taken up and down with it. Add how far it went sideways to dx.
   */
  move(body: Body, dx: number, dy: number, half: number, { drop = false }: { drop?: boolean } = {}): Body {
    const climb = CLIMB * this.scale, caught = CATCH * this.scale, steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (climb / 2))), sx = dx / steps, sy = dy / steps;
    let { x, y, on } = body, wall = false, ledge = on ? body.ledge : undefined, through = drop ? ledge ?? body.through : body.through;
    if (drop && ledge) { on = false; ledge = undefined; }
    const past = through ? this.ledge(through) : undefined;
    for (let i = 0; i < steps; i++) {
      const before = x;
      x = this.beside(Math.min(this.size[0] - half, Math.max(half, x + sx)), y, before, half, on);
      if (Math.abs(x - before - sx) > 1e-6) wall = true;
      let ground = this.groundAt(x);
      // Too tight for this body: it stays where it was.
      if (ground !== null && y > ground + climb) { x = before; ground = this.groundAt(x); wall = true; }
      const under = ledge ? this.ledge(ledge) : undefined;
      if (on && sy >= 0 && under && x >= under.at[0] && x <= under.at[0] + under.width) { y = under.at[1]; if (ground !== null && ground < y) { y = ground; ledge = undefined; } continue; }
      ledge = undefined;
      if (on && sy >= 0 && ground !== null && Math.abs(ground - y) <= climb + Math.abs(sx)) { y = ground; continue; }
      const from = y;
      y += sy;
      on = false;
      if (sy >= 0) for (const one of this.ledges) if (one !== past && x >= one.at[0] && x <= one.at[0] + one.width && from <= one.at[1] + caught && y >= one.at[1] && (ground === null || one.at[1] <= ground)) { y = one.at[1]; on = true; ledge = one.id; }
      if (ground !== null && y >= ground) { y = ground; on = sy >= 0; ledge = undefined; }
      if (on) continue;
      // Deeper beside a cliff it has to be farther from it.
      x = this.beside(x, y, x, half, false);
      ground = this.groundAt(x);
      if (ground !== null && y > ground) { y = ground; on = sy >= 0; }
    }
    if (past && (on || y < past.at[1] || y > past.at[1] + caught * 2)) through = undefined;
    return { x, y, on, wall, ...(ledge ? { ledge } : {}), ...(through ? { through } : {}) };
  }

  /** How bright each colour is at a point, 1 for as painted. The ground was painted with the same light. */
  light(x: number, y: number): [red: number, green: number, blue: number] {
    const { left, data } = this.stretches.reduce((found, one) => x >= one.left ? one : found), along = x - left, u = along / this.scale, ends = Math.min(1, Math.max(0, Math.min(along, data.size[0] - along) / (this.view[0] / 4)));
    const base = 1 + ends * (0.13 * Math.sin(u / 310 + 0.6) + 0.07 * Math.sin(u / 143 + 2) - 0.06), light: [number, number, number] = [base, base, base];
    for (const { at, reach, color = '#ffb060' } of data.lamps ?? []) {
      const glow = Math.exp(-(((along - at[0]) ** 2 + (y - at[1]) ** 2) / (reach / 2) ** 2));
      for (const c of [0, 1, 2] as const) light[c] *= 1 + 0.95 * glow * parseInt(color.slice(1 + c * 2, 3 + c * 2), 16) / 255;
    }
    return light;
  }

  /** The same light as a colour to multiply a picture with, 0xrrggbb, for whoever passes and for things. */
  tint(x: number, y: number): number {
    const light = this.light(x, y), most = Math.max(1, ...light);
    return light.reduce((all, one) => all * 256 + Math.round(255 * one / most), 0);
  }

  /**
   * Every picture of the place with its spot in the world, the farthest first. Layers behind are listed as often as the
   * whole way needs them, for a camera that shows `view` pixels at once.
   */
  pictures(view: number = this.view[0]): Shown[] {
    const put = ({ file, left, top, width, height }: SidePicture, depth: number, alpha = 1, across = 0, down = 0): Shown => ({ file, x: left + across, y: top + down, width, height, speed: 1, speedY: 1, depth, alpha }), shown: Shown[] = [];
    (this.data.pictures?.back ?? []).forEach(({ speed, width, parts }, i) => {
      const needed = Math.max(0, this.size[0] - view) * speed + view;
      for (let from = 0; from < needed; from += width) for (const part of parts) if (from + part.left < needed) shown.push({ ...put(part, BEHIND + i, 1, from), speed, speedY: 0 });
    });
    const each = (parts: (all: NonNullable<SideData['pictures']>) => SidePicture[] | undefined, depth: number, alpha = 1, down = 0) => { for (const { left, data: { pictures } } of this.stretches) for (const part of (pictures && parts(pictures)) ?? []) shown.push(put(part, depth, alpha, left, down)); };
    each(all => all.mist, -MIST, 0.75);
    each(all => all.ground, GROUND);
    each(all => all.front, FRONT);
    each(all => all.mist, MIST, 0.55, 26 * this.scale);
    return shown;
  }

  /** What to load, with the pictures of ledges that move and all of what lies behind, which a longer way shows more of. */
  files(): string[] { return [...new Set([...this.pictures().map(({ file }) => file), ...(this.data.pictures?.back ?? []).flatMap(({ parts }) => parts.map(({ file }) => file)), ...this.ledges.flatMap(({ picture }) => picture ? [picture.file] : [])])]; }

  private ground(x: number): Floor | null {
    for (const line of this.lines) {
      if (x < line[0]![0] || x > line[line.length - 1]![0]) continue;
      let best: Floor | null = null;
      for (let i = 1; i < line.length; i++) {
        const [a, b] = line[i - 1]!, [c, d] = line[i]!;
        if (a === c || x < a || x > c) continue;
        const slope = (d - b) / (c - a), y = b + slope * (x - a);
        if (!best || y < best.y) best = { y, slope };
      }
      return best;
    }
    return null;
  }

  /** Keeps a body out of the walls. In the air it is let past an edge little by little, so nothing jumps. */
  private beside(x: number, y: number, before: number, half: number, on: boolean): number {
    const climb = CLIMB * this.scale;
    for (const { x: at, top, open } of this.walls) {
      const deep = y - top;
      if (deep <= (on ? climb : 0) || (before - at) * open < -1e-6) continue;
      const least = half * Math.min(1, deep / climb);
      if ((x - at) * open < least) x = at + open * least;
    }
    return x;
  }
}
