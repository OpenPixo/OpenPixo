export type Point = { x: number; y: number };
export type Perspective = 'side-2d' | 'top-down-2d' | 'isometric-2d' | 'ui-2d';

export function readPerspective(value: unknown): Perspective {
  if (value == null || value === 'hd-2d') return 'top-down-2d';
  if (value === 'side-2d' || value === 'top-down-2d' || value === 'isometric-2d' || value === 'ui-2d') return value;
  throw new Error('Unsupported 2D perspective in openpixo-view.json');
}

// Coordinates on the renderer use Phaser's logical canvas, after Scale.FIT.
// World coordinates stay independent of the browser's pixel ratio and zoom.
export function createView(mode: Perspective, width: number, height: number) {
  let origin = { x: 0, y: 0 };
  let axisX = { x: 1, y: 0 };
  let axisY = { x: 0, y: 1 };
  let limit = { x: width, y: height };
  if (mode === 'side-2d') {
    origin = { x: 0, y: height * 0.9 };
    axisY = { x: 0, y: -1 }; // Height above the floor.
    limit.y = origin.y;
  } else if (mode === 'isometric-2d') {
    // A square of 12 × 12 tiles, 64 world units to a tile, projected at 2:1.
    const extent = 12 * 64;
    const scale = Math.min(width * 0.45, height * 0.8) / extent;
    origin = { x: width / 2, y: height / 2 + 20 - scale * extent / 2 };
    axisX = { x: scale, y: scale / 2 };
    axisY = { x: -scale, y: scale / 2 };
    limit = { x: extent, y: extent };
  } else if (mode === 'ui-2d') {
    limit = { x: 8, y: 5 }; // Columns and rows.
    origin = { x: width * 0.1, y: height * 0.125 + 10 };
    axisX = { x: width * 0.8 / limit.x, y: 0 };
    axisY = { x: 0, y: height * 0.75 / limit.y };
  }

  const det = axisX.x * axisY.y - axisX.y * axisY.x;
  function project(p: Point): Point {
    return {
      x: origin.x + p.x * axisX.x + p.y * axisY.x,
      y: origin.y + p.x * axisX.y + p.y * axisY.y,
    };
  }
  // Keyboard directions need only the inverse basis. A click also needs the origin.
  function worldVector(v: Point): Point {
    return {
      x: (v.x * axisY.y - v.y * axisY.x) / det,
      y: (v.y * axisX.x - v.x * axisX.y) / det,
    };
  }
  function unproject(p: Point): Point {
    return worldVector({ x: p.x - origin.x, y: p.y - origin.y });
  }
  function cellAt(p: Point): Point | null {
    const { x, y } = unproject(p);
    if (x < 0 || y < 0 || x >= limit.x || y >= limit.y) return null;
    return { x: Math.floor(x), y: Math.floor(y) };
  }
  return { mode, limit, project, unproject, worldVector, cellAt };
}
