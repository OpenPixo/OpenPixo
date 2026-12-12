/** Integer world cells. Rendering and camera projection belong to the caller. */
export type Cell = { x: number; y: number };
export type Grid = { width: number; height: number; isBlocked?: (cell: Cell) => boolean };

export function inBounds(grid: Grid, cell: Cell): boolean {
  return Number.isSafeInteger(grid.width) && Number.isSafeInteger(grid.height)
    && Number.isSafeInteger(cell.x) && cell.x >= 0 && cell.x < grid.width
    && Number.isSafeInteger(cell.y) && cell.y >= 0 && cell.y < grid.height;
}

function open(grid: Grid, cell: Cell): boolean {
  return inBounds(grid, cell) && !grid.isBlocked?.(cell);
}

/** Ties follow a stable order, clockwise from north (negative y). */
export function neighbors(grid: Grid, cell: Cell): Cell[] {
  if (!open(grid, cell)) return [];
  const { x, y } = cell;
  return [{ x, y: y - 1 }, { x: x + 1, y }, { x, y: y + 1 }, { x: x - 1, y }]
    .filter(next => open(grid, next));
}

type Visit = { cell: Cell; steps: number; previous: Visit | null };
const key = ({ x, y }: Cell) => x + ',' + y;

// Store only discovered cells. Consumers can stop at the first shortest route.
function* search(grid: Grid, start: Cell, maxSteps: number): Generator<Visit> {
  if (!(maxSteps >= 0) || !open(grid, start)) return;
  const queue: Visit[] = [{ cell: { ...start }, steps: 0, previous: null }];
  const seen = new Set([key(start)]);
  for (const visit of queue) {
    yield visit;
    if (visit.steps + 1 > maxSteps) continue;
    for (const cell of neighbors(grid, visit.cell)) {
      const id = key(cell);
      if (seen.has(id)) continue;
      seen.add(id);
      queue.push({ cell, steps: visit.steps + 1, previous: visit });
    }
  }
}

/** Includes the start at distance zero. Each cardinal step costs one. */
export function reachable(grid: Grid, start: Cell, maxSteps = Infinity): Cell[] {
  return Array.from(search(grid, start, maxSteps), visit => visit.cell);
}

/** A shortest route including both endpoints, or null if no valid route exists. */
export function findPath(grid: Grid, start: Cell, end: Cell): Cell[] | null {
  if (!open(grid, end)) return null;
  for (const visit of search(grid, start, Infinity)) {
    if (visit.cell.x !== end.x || visit.cell.y !== end.y) continue;
    const path: Cell[] = [];
    for (let step: Visit | null = visit; step; step = step.previous) path.push(step.cell);
    return path.reverse();
  }
  return null;
}
