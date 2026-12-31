import { describe, expect, it } from 'vitest';
import { gameFlatFaults, gameMapCellAt, gameMapFaults, gameMapOwnFields, gameMapPlace, isGameFlatMap, type GameFlatMap, type GameMap, type GameOverPoint } from '../src/index.js';

const pins = [{ cell: [0, 0], at: [500, 40] }, { cell: [8, 0], at: [900, 240] }, { cell: [8, 8], at: [500, 440] }, { cell: [0, 8], at: [100, 240] }];
/** A square of 8 by 8 cells, with a table on two of them and a pool in one corner. */
const room = (change: Record<string, unknown> = {}) => ({
  map: 1, name: 'Room', tile: 100, ground: { kinds: { '.': { name: 'floor', walk: true }, '~': { name: 'water', walk: false } }, rows: ['........', '........', '........', '........', '........', '........', '......~~', '......~~'] },
  kinds: { table: { covers: [[-1, -0.5, 1, 0.5]], height: 1 } }, objects: [{ id: 'table', kind: 'table', at: [4, 3.5] }], start: [1.5, 1.5], ...change,
}) as unknown as GameMap;
const nodes = Array.from({ length: 9 }, (_, z) => Array.from({ length: 9 }, (_, x): GameOverPoint => [500 + (x - z) * 50, 40 + (x + z) * 25]));

describe('a place over its painting', () => {
  it('has a painting, points and ways, and the size of a tile only once it was laid', () => {
    const over = { file: 'art/room.png', points: pins };
    expect(gameMapFaults(room({ over, ways: [{ id: 'cat', points: [[1, 1], [6, 1]], width: 0.5 }] }))).toEqual([]);
    expect(gameMapFaults(room({ over, tile: undefined })).join('\n')).toContain('not laid');
    expect(gameMapFaults(room({ over: { file: '../room.png', points: pins } })).join('\n')).toContain('"over" must name the painting');
    expect(gameMapFaults(room({ over: { file: 'art/room.png', points: pins.slice(0, 1) } })).join('\n')).toContain('at least two');
    expect(gameMapFaults(room({ over: { file: 'art/room.png', points: [0, 4, 8].map(x => ({ cell: [x, 0], at: [500 + x * 50, 40 + x * 25] })) } })).join('\n')).toContain('lie on one line');
    // A map without a painting is what it was, also one whose game has fields of these names.
    expect(gameMapFaults(room())).toEqual([]);
    const own = room({ over: 'night', ways: [{ from: 'door' }], ground: { ...room().ground, kinds: { ...room().ground.kinds, '.': { name: 'floor', walk: true, up: 'stairs' } } } });
    expect(gameMapFaults(own)).toEqual([]);
    expect(gameMapOwnFields(own)).toEqual({ strays: [], own: ['over', 'ways', 'up'] });
    expect(gameMapOwnFields(room({ over, ways: [] }))).toEqual({ strays: [], own: [] });
  });

  it('is flat where it is no room, with boards and roads', () => {
    const field = (change: Record<string, unknown> = {}) => ({ flat: 1, name: 'Field', over: { file: 'public/field.png' }, ...change });
    expect(isGameFlatMap(field())).toBe(true);
    expect(isGameFlatMap({ map: 1 })).toBe(false);
    expect(gameFlatFaults(field({ grids: [{ id: 'east', cells: [6, 2], points: pins }], ways: [{ id: 'orcs', points: [[0, 0], [90, 40]], width: 30 }] }))).toEqual([]);
    const said = gameFlatFaults(field({ grids: [{ id: 'east', cells: [6, 2], rows: ['......'], points: pins }, { id: 'east', cells: [0, 2], points: pins }], ways: [{ id: 'orcs', points: [[0, 0]], width: 0 }] })).join('\n');
    for (const part of ['2 texts of 6 characters', 'Two grids are called east', '[across, down]', 'orcs: "points" must hold two', 'orcs: "width"']) expect(said).toContain(part);
  });

  it('knows the pixel of a cell and the cell of a pixel', () => {
    expect(gameMapPlace({ nodes, up: 40 }, [2.5, 1])).toEqual([575, 127.5]);
    expect(gameMapPlace({ nodes, up: 40 }, [2.5, 1], 2)).toEqual([575, 47.5]);
    // Also where the painter's cells differ, and on past the edge.
    const drawn = nodes.map((row, z) => row.map(([x, y], i): GameOverPoint => [x + Math.sin(i * 2 + z) * 6, y + Math.cos(i + z * 3) * 4]));
    for (const cell of [[0.2, 0.3], [3.7, 5.1], [7.9, 7.9], [-0.4, 3], [8.5, 8.2]] as Array<[number, number]>) {
      const [x, z] = gameMapCellAt({ nodes: drawn, up: 40 }, gameMapPlace({ nodes: drawn, up: 40 }, cell, 1.5), 1.5);
      expect(Math.hypot(x - cell[0], z - cell[1])).toBeLessThan(0.01);
    }
  });
});
