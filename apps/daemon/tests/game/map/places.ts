import type { GameMap, GameMapObject, GameMapSide } from '@openpixo/contracts';

/** A yard on a plain that lies open: grass around, a hut with a door, a tree before it, and a way out to the south. */
export function yard(change: Partial<GameMap> = {}): GameMap {
  return {
    map: 1, name: 'Yard', tile: 128,
    ground: { kinds: { g: { name: 'wild grass', walk: false, color: '#334433', open: true }, '.': { name: 'earth', walk: true, color: '#665544' } },
      rows: ['gggggggggggg', ...Array.from({ length: 9 }, () => 'g..........g'), 'gggg...ggggg', 'gggg...ggggg'] },
    kinds: {
      hut: { covers: [[-1.5, -1, 1.5, 1]], height: 2.6, use: [0, 1.5], parts: [{ box: [-1.5, 1.5, 0, 1.6, -1, 1] }, { roof: { x: [-1.7, 1.7], z: [-1.2, 1.2], y: [1.5, 2.6], ridge: 'x' } }] },
      tree: { covers: [[-0.3, -0.3, 0.3, 0.3]], height: 2.6, parts: [{ cylinder: { at: [0, 0], r: 0.7, y: [0.5, 2.6], top: 0 } }] },
      wall: { covers: [[-1, -0.2, 1, 0.2]], height: 1.2 },
    },
    objects: [{ id: 'hut', kind: 'hut', at: [4, 2.5] }, { id: 'tree', kind: 'tree', at: [8.5, 7.5] }],
    start: [5.5, 6.5],
    spawns: [{ id: 'rats', at: [9.5, 2.5] }],
    exits: [{ id: 'south', at: [5.5, 10.5], to: 'road', arrive: [5.5, 9.5] }],
    ...change,
  };
}

/** A piece of a wild area: 9 by 9 cells, open at the sides that are named. */
export function piece(name: string, sides: GameMapSide[], change: Partial<GameMap> = {}): GameMap {
  const rows = Array.from({ length: 9 }, (_, z) => Array.from({ length: 9 }, (_, x) => {
    const middle = (value: number) => value >= 3 && value <= 5;
    return (middle(x) && middle(z)) || (middle(z) && ((x < 3 && sides.includes('-x')) || (x > 5 && sides.includes('+x')))) || (middle(x) && ((z < 3 && sides.includes('-z')) || (z > 5 && sides.includes('+z')))) ? '.' : 'g';
  }).join(''));
  const at = { '-x': [0.5, 4.5], '+x': [8.5, 4.5], '-z': [4.5, 0.5], '+z': [4.5, 8.5] } as const;
  const log = (side: GameMapSide): GameMapObject => ({ id: `log_${side}`, kind: 'log', at: [Math.min(7, Math.max(2, at[side][0])), Math.min(7, Math.max(2, at[side][1]))], ...(side.endsWith('x') ? { flip: true } : {}), shuts: side });
  return {
    map: 1, name, tile: 128,
    ground: { kinds: { g: { name: 'wood', walk: false, color: '#223322' }, '.': { name: 'road', walk: true, color: '#665544' } }, rows },
    kinds: { log: { covers: [[-1.5, -0.25, 1.5, 0.25]], height: 0.5 } },
    objects: sides.map(log), start: [4.5, 4.5],
    exits: sides.map(side => ({ id: side, at: [...at[side]] as [number, number], side, width: 3 })),
    ...change,
  };
}

/** A cellar in the rock: a floor of 8 by 6 cells, water in its back corner, and walls that nobody has laid by hand. */
export function cellar(change: Partial<GameMap> = {}): GameMap {
  return {
    map: 1, name: 'Cellar', tile: 128,
    ground: { kinds: { '#': { name: 'masonry', walk: false, wall: { far: ['niche', 'plain'], near: 'kerb', corner: 'post', nearCorner: 'cap' } }, '.': { name: 'flagstones', walk: true, color: '#665544' }, '~': { name: 'water', walk: false, color: '#224455' } },
      rows: ['############', '############', '##......~~##', '##......~~##', ...Array.from({ length: 4 }, () => '##........##'), '############', '############'] },
    kinds: {
      plain: { covers: [[0, -0.5, 1, 0]], height: 3 }, niche: { covers: [[0, -0.5, 1, 0]], height: 3.2 },
      kerb: { covers: [[0, 0, 1, 0.3]], height: 0.3 }, post: { covers: [[-0.5, -0.5, 0, 0]], height: 3.4 }, cap: { covers: [[0, 0, 0.3, 0.3]], height: 0.4 },
      window: { covers: [[-1, -0.5, 1, 0]], height: 3, wall: 'in' }, candle: { covers: [[-0.15, 0, 0.15, 0.15]], height: 1.8, wall: 'on' },
      coffin: { covers: [[-1, -0.5, 1, 0.5]], height: 0.9 },
    },
    objects: [], start: [5.5, 5.5],
    ...change,
  };
}

/** The cellar with what a fight goes on around: low things, tall ones, and some that are both. Everything stands in the middle, at 6, 5. */
export function arena(kind: string, change: Partial<GameMapObject> = {}): GameMap {
  const one = (half: number, height: number, more: Partial<GameMap['kinds'][string]> = {}) => ({ covers: [[-half, -half, half, half]] as [number, number, number, number][], height, ...more });
  return cellar({
    kinds: {
      ...cellar().kinds,
      stand: one(0.36, 1.7), pillar: one(0.6, 2.4), door: { covers: [[-0.2, -1.5, 0.2, 1.5]], height: 2, door: true },
      arch: { covers: [[-0.3, -1.5, 0.3, -0.8], [-0.3, 0.8, 0.3, 1.5]], height: 3.2, parts: [{ box: [-0.3, 0.3, 0, 2.4, -1.5, -0.8] }, { box: [-0.3, 0.3, 0, 2.4, 0.8, 1.5] }, { box: [-0.3, 0.3, 2.4, 3.2, -1.5, 1.5] }] },
      statue: one(0.9, 2.9, { parts: [{ box: [-0.9, 0.9, 0, 0.7, -0.9, 0.9] }, { cylinder: { at: [0, 0.4], r: 0.3, y: [0.7, 2.9] } }] }),
      lamp: one(0.4, 2.4, { parts: [{ box: [-0.4, 0.4, 0, 2.4, -0.4, 0.4] }, { box: [-0.1, 2, 2, 2.4, -0.1, 0.1] }] }),
    },
    objects: [{ id: 'it', kind, at: [6, 5], ...change }],
  });
}

/** Two rooms side by side on screen, with a cell of rock between them, and the front one bent around a corner of it. */
export function wings(): GameMap {
  return cellar({ start: [3.5, 9.5], ground: { ...cellar().ground, rows: ['#############', '#######....##', '#######....##', '#######....##', '#######....##', '#############', '#.....#######', '#.....#######', '#.........###', '#.........###', '#....########', '#....########', '#############'] } });
}

/** Two rooms, one behind the other, with `thick` cells of rock and a doorway between them. The front one stands further to the right. */
export function halls(thick: number, change: Partial<GameMap> = {}): GameMap {
  const rows = ['##############', ...Array.from({ length: 3 }, () => '##........####'), ...Array.from({ length: thick }, () => '######..######'), ...Array.from({ length: 3 }, () => '####........##'), '##############', '##############'];
  return cellar({ tile: 32, start: [6.5, 2.5], ground: { ...cellar().ground, rows }, ...change });
}
