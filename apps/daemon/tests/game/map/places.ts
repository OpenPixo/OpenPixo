import type { GameMap, GameMapObject, GameMapSide } from '@openpixo/contracts';

/** A yard behind a wall: grass around, a hut with a door, a tree before it, and a way out to the south. */
export function yard(change: Partial<GameMap> = {}): GameMap {
  return {
    map: 1, name: 'Yard', tile: 128,
    ground: { kinds: { g: { name: 'wild grass', walk: false, color: '#334433' }, '.': { name: 'earth', walk: true, color: '#665544' } },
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
