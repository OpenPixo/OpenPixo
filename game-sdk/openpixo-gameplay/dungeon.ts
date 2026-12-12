/** World cells. Project their centers into the active camera when rendering. */
export interface DungeonCell { x: number; y: number }
export interface Dungeon {
  width: number;
  height: number;
  rows: string[];
  entrance: DungeonCell;
  exit: DungeonCell;
  spawns: DungeonCell[];
}

/**
 * Split an open floor into connected rooms. Each '#' is blocked, each '.' is
 * walkable. A closed outer wall surrounds the map. The entrance and exit
 * occupy opposite interior corners. Save the seed and dimensions to replay.
 */
export function generateDungeon(seed: number, width = 15, height = 9, spawnCount = 3): Dungeon {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new RangeError('Expected a uint32 dungeon seed');
  for (const size of [width, height]) {
    if (!Number.isInteger(size) || size < 5 || size > 256) throw new RangeError('Dungeon sides must be 5 to 256 cells');
  }
  let wallBudget = (width - 2) * (height - 2) - 2 - spawnCount;
  if (!Number.isInteger(spawnCount) || spawnCount < 0 || wallBudget < 0) throw new RangeError('Invalid dungeon spawn count');

  // Mulberry32 keeps random choices local, including for seed zero.
  function pick(count: number) {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let n = Math.imul(seed ^ seed >>> 15, 1 | seed);
    n ^= n + Math.imul(n ^ n >>> 7, 61 | n);
    return Math.floor(((n ^ n >>> 14) >>> 0) / 0x100000000 * count);
  }

  const cells = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) =>
    x === 0 || y === 0 || x === width - 1 || y === height - 1 ? '#' : '.'));
  function split(x: number, y: number, w: number, h: number) {
    const vertical = w > h || (w === h && pick(2) === 1);
    const length = vertical ? w : h;
    const across = vertical ? h : w;
    // Reserve two rooms at least three cells wide and a single dividing wall.
    if (length < 7 || wallBudget < across - 1) return;
    wallBudget -= across - 1;
    const cut = 3 + pick(length - 6);
    if (vertical) {
      split(x, y, cut, h);
      split(x + cut + 1, y, w - cut - 1, h);
    } else {
      split(x, y, w, cut);
      split(x, y + cut + 1, w, h - cut - 1);
    }
    // Both end positions always face open room corners. Other doors may
    // face a child wall, so check the two neighbors before opening a door.
    const doors: DungeonCell[] = [];
    for (let i = 0; i < across; i++) {
      const col = x + (vertical ? cut : i), row = y + (vertical ? i : cut);
      cells[row]![col] = '#';
      const clear = vertical
        ? cells[row]![col - 1] === '.' && cells[row]![col + 1] === '.'
        : cells[row - 1]![col] === '.' && cells[row + 1]![col] === '.';
      if (clear) doors.push({ x: col, y: row });
    }
    const door = doors[pick(doors.length)]!;
    cells[door.y]![door.x] = '.';
  }
  split(1, 1, width - 2, height - 2);

  const entrance = { x: 1, y: 1 }, exit = { x: width - 2, y: height - 2 };
  const free: DungeonCell[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (cells[y]![x] === '.' && (x !== 1 || y !== 1) && (x !== exit.x || y !== exit.y)) free.push({ x, y });
    }
  }
  // Sampling without replacement terminates even when every cell is needed.
  for (let i = 0; i < spawnCount; i++) {
    const j = i + pick(free.length - i);
    [free[i], free[j]] = [free[j]!, free[i]!];
  }
  return { width, height, rows: cells.map(row => row.join('')), entrance, exit, spawns: free.slice(0, spawnCount) };
}
