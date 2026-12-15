import type { exchangeItems, Inventory, Stack } from './inventory.js';
import type { Cell, Grid } from './map.js';

export interface Blueprint {
  readonly id: string;
  readonly footprint: readonly Cell[];
  readonly cost: readonly Stack[];
}

export interface Building {
  readonly blueprint: string;
  readonly rotation: number;
  readonly cells: readonly Cell[];
}

const key = ({ x, y }: Cell) => x + ',' + y;

/** Preview an irregular footprint rotated clockwise in quarter turns about its bounding box.
 * Origin is the top left of the rotated box. A blocked or overlapping placement returns null. */
export function placementCells(grid: Grid, buildings: readonly Building[], footprint: readonly Cell[],
  origin: Cell, rotation = 0): Cell[] | null {
  if (!Number.isSafeInteger(grid.width) || grid.width < 1 || !Number.isSafeInteger(grid.height) || grid.height < 1
    || !Number.isInteger(rotation) || rotation < 0 || rotation > 3 || !footprint.length) {
    throw new RangeError('Invalid grid, footprint or rotation');
  }
  let maxX = 0, maxY = 0;
  const offsets = new Set<string>();
  for (const cell of footprint) {
    if (!Number.isSafeInteger(cell.x) || cell.x < 0 || !Number.isSafeInteger(cell.y) || cell.y < 0 || offsets.has(key(cell))) {
      throw new RangeError('Expected distinct nonnegative footprint cells');
    }
    maxX = Math.max(maxX, cell.x);
    maxY = Math.max(maxY, cell.y);
    offsets.add(key(cell));
  }
  if (!Number.isSafeInteger(origin.x) || origin.x < 0 || !Number.isSafeInteger(origin.y) || origin.y < 0) return null;
  const occupied = new Set(buildings.flatMap(building => building.cells.map(key)));
  const cells: Cell[] = [];
  for (let { x, y } of footprint) {
    if (rotation === 1) [x, y] = [maxY - y, x];
    if (rotation === 2) [x, y] = [maxX - x, maxY - y];
    if (rotation === 3) [x, y] = [y, maxX - x];
    const cell = { x: origin.x + x, y: origin.y + y };
    if (cell.x >= grid.width || cell.y >= grid.height || occupied.has(key(cell)) || grid.isBlocked?.(cell)) return null;
    cells.push(cell);
  }
  return cells;
}

/** Use the returned bag and buildings together. Failed placement never spends materials. */
export function placeBuilding(bag: Inventory, exchange: typeof exchangeItems, grid: Grid, buildings: readonly Building[],
  blueprint: Blueprint, origin: Cell, rotation = 0): { bag: Inventory; buildings: Building[] } | null {
  if (!blueprint.id.trim()) throw new RangeError('Expected a building ID');
  const cells = placementCells(grid, buildings, blueprint.footprint, origin, rotation);
  if (!cells) return null;
  const paid = exchange(bag, blueprint.cost, []);
  if (!paid) return null;
  return { bag: paid, buildings: [...buildings, { blueprint: blueprint.id, rotation, cells }] };
}

/** Replace a specified blueprint at its current origin. Only charge after its new footprint fits. */
export function upgradeBuilding(bag: Inventory, exchange: typeof exchangeItems, grid: Grid, buildings: readonly Building[],
  index: number, from: string, next: Blueprint): { bag: Inventory; buildings: Building[] } | null {
  const old = buildings[index];
  if (!Number.isSafeInteger(index) || !old || old.blueprint !== from || next.id === from || !old.cells.length) return null;
  const origin = old.cells.reduce((p, cell) => ({ x: Math.min(p.x, cell.x), y: Math.min(p.y, cell.y) }));
  const rest = buildings.filter((_, i) => i !== index);
  const result = placeBuilding(bag, exchange, grid, rest, next, origin, old.rotation);
  if (!result) return null;
  const upgraded = [...buildings];
  upgraded[index] = result.buildings.at(-1)!;
  return { bag: result.bag, buildings: upgraded };
}
