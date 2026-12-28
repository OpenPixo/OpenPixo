import { GAME_MAP_RISE, type GameMap, type GameMapCell, type GameMapThing, type IsoPart } from '@openpixo/contracts';
import { fillPolygonDepth, type Point } from '../../assets/ops/iso/raster.js';
import { CAMERA, depthPlane, project, shade, solvePart, type Vec3 } from '../../assets/ops/iso/scene.js';

const MAX_WIDE = 4096;
/** Pixels of all shapes together: a second of work. A place of ordinary things takes a fiftieth of it. */
const MAX_PAINTED = 200_000_000;
/** Along the line of sight, larger is nearer. The same direction as the kit's own depth. */
const SIGHT: Vec3 = (() => { const v: Vec3 = [1, 1 / (2 * GAME_MAP_RISE), 1], long = Math.hypot(...v); return [v[0] / long, v[1] / long, v[2] / long]; })();
export const nearness = ([x, y, z]: Vec3): number => x * SIGHT[0] + y * SIGHT[1] + z * SIGHT[2];

/** Mirrors and moves a kind's shape to where the thing stands. */
export function standingParts(thing: GameMapThing): IsoPart[] {
  if (!thing.parts?.length) return thing.covers.map(([x0, z0, x1, z1]): IsoPart => ({ box: [x0, x1, 0, Math.max(thing.height, 0.02), z0, z1] }));
  const [dx, dz] = thing.at, { flip } = thing;
  const move = (pair: readonly number[] | undefined, by: number) => pair ? [pair[0]! + by, pair[1]! + by] as [number, number] : undefined;
  const along = (shape: { x?: [number, number]; z?: [number, number] }) => {
    const x = flip ? move(shape.z, dx) : move(shape.x, dx), z = flip ? move(shape.x, dz) : move(shape.z, dz);
    return { ...(x ? { x } : {}), ...(z ? { z } : {}) };
  };
  return thing.parts.map((part): IsoPart => {
    if ('box' in part) { const [x0, x1, y0, y1, z0, z1] = part.box; return { box: flip ? [z0 + dx, z1 + dx, y0, y1, x0 + dz, x1 + dz] : [x0 + dx, x1 + dx, y0, y1, z0 + dz, z1 + dz] }; }
    if ('roof' in part) { const { y, ridge } = part.roof, { x, z } = along(part.roof); return { roof: { x: x!, z: z!, y, ridge: flip ? ridge === 'x' ? 'z' : 'x' : ridge } }; }
    // Lying shapes are given by where they run and the cross point [the other floor axis, height].
    const lying = <T extends { x?: [number, number]; z?: [number, number]; at: [number, number] }>(shape: T): T => {
      const { x: _x, z: _z, ...rest } = shape, runs = along(shape);
      return { ...rest, ...runs, at: [shape.at[0] + (runs.x ? dz : dx), shape.at[1]] } as T;
    };
    if ('arch' in part) return { arch: lying(part.arch) };
    if ('archway' in part) return { archway: lying(part.archway) };
    const { cylinder } = part, axis = cylinder.axis ?? 'y';
    if (axis === 'y') { const [x, z] = cylinder.at; return { cylinder: { ...cylinder, at: flip ? [z + dx, x + dz] : [x + dx, z + dz] } }; }
    return { cylinder: { ...lying(cylinder), axis: flip ? axis === 'x' ? 'z' : 'x' : axis } };
  });
}

/** A map as the camera sees it: for every pixel how near the nearest thing is, and which one. */
export interface MapView {
  /** Pixels per cell. */
  tile: number;
  width: number;
  height: number;
  origin: Point;
  depth: Float32Array;
  /** Number of the thing in `things`, or -1 for open ground. */
  who: Int32Array;
  /** Light on the face that shows, 0 to 255. */
  light: Uint8Array;
}

export function viewMap(map: GameMap, things: GameMapThing[]): MapView {
  const across = map.ground.rows[0]!.length + map.ground.rows.length;
  const tile = Math.max(8, Math.min(64, map.tile, Math.floor(2 * MAX_WIDE / across))), tall = Math.max(1, ...things.map(thing => thing.height)) + 1;
  const width = Math.ceil(across * tile / 2) + 2, origin: Point = [Math.ceil(map.ground.rows.length * tile / 2) + 1, Math.ceil(tall * GAME_MAP_RISE * tile) + 1];
  const height = Math.ceil(across * tile / 4) + origin[1] + 2;
  const view: MapView = { tile, width, height, origin, depth: new Float32Array(width * height).fill(-1e9), who: new Int32Array(width * height).fill(-1), light: new Uint8Array(width * height) };
  let painted = 0;
  things.forEach((thing, number) => {
    for (const [i, part] of standingParts(thing).entries()) {
      for (const face of solvePart(part, `${thing.id}, part ${i + 1}`).faces) {
        if (face.normal[0] * CAMERA[0] + face.normal[1] * CAMERA[1] + face.normal[2] * CAMERA[2] <= 1e-9) continue;
        const points = face.points.map(point => project(point, origin, tile)), light = shade(face.normal);
        const span = (axis: 0 | 1, end: number) => { const all = points.map(point => Math.min(end, Math.max(0, point[axis]))); return Math.max(...all) - Math.min(...all); };
        if ((painted += span(0, width) * span(1, height)) > MAX_PAINTED) throw new Error('The things of this map are drawn far larger than a place is. Check the "height" and "parts" of its kinds: they are measured in cells');
        fillPolygonDepth(points, depthPlane(points, face.points), width, height, view.depth, (x, y) => { view.who[y * width + x] = number; view.light[y * width + x] = light; });
      }
    }
  });
  return view;
}

/** The thing that stands before a point `up` cells above the floor, or -1. */
export function hiddenBy(view: MapView, [x, z]: GameMapCell, up: number): number {
  const point: Vec3 = [x, up, z], [sx, sy] = project(point, view.origin, view.tile), px = Math.floor(sx), py = Math.floor(sy);
  if (px < 0 || py < 0 || px >= view.width || py >= view.height) return -1;
  const i = py * view.width + px;
  return view.depth[i]! > nearness(point) + 0.35 ? view.who[i]! : -1;
}
