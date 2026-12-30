import { describe, expect, it } from 'vitest';
import { gameFlatFaults, gameMapCellAt, gameMapFaults, gameMapOwnFields, gameMapPlace, gameMapWalkFaults, isGameFlatMap, type GameFlatMap, type GameMap, type GameOverPoint, type GameWalkTrace } from '../src/index.js';

const gameMapWalkLines = (...args: Parameters<typeof gameMapWalkFaults>) => gameMapWalkFaults(...args).map(({ text }) => text);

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

describe('a walk beside its map', () => {
  /** Steps of a tenth of a cell, in a world where one of its units is half a pixel of the painting and its corner lies elsewhere. */
  const world = (cell: [number, number]): [number, number] => { const [x, y] = gameMapPlace({ nodes }, cell); return [(x - 30) * 2, (y + 10) * 2]; }, at: [number, number, number, number] = [0.5, 30, 0.5, -10];
  const walk = (...way: Array<[number, number]>): GameWalkTrace['trail'] => way.slice(1).flatMap(([x, z], i) => { const [fx, fz] = way[i]!, steps = Math.ceil(Math.hypot(x - fx, z - fz) * 10); return Array.from({ length: steps }, (_, n) => world([fx + (x - fx) * n / steps, fz + (z - fz) * n / steps])); });
  const stop = (from: [number, number], to: [number, number]): [number, number, number, number] => { const [a, b] = [world(from), world(to)], long = Math.hypot(b[0] - a[0], b[1] - a[1]); return [...a, (b[0] - a[0]) / long, (b[1] - a[1]) / long]; };
  const over = { over: { file: 'art/room.png', points: pins, nodes, up: 40 } };

  it('says nothing where the game counts what the map says', () => {
    const around = { trail: walk([1, 1], [7, 1], [7, 5.5], [1, 5.5], [1, 2.9], [3, 2.9]), stops: [stop([2.8, 3.5], [3.5, 3.5]), stop([4, 2.9], [4, 3.5]), stop([5.9, 7], [7, 7]), stop([7.9, 2], [9, 2])] };
    expect(gameMapWalkLines(room(over), around, at)).toEqual([]);
    // Brushing along an edge is no walk through the table.
    expect(gameMapWalkLines(room(over), { trail: walk([1, 3.1], [7, 3.1]), stops: [] }, at)).toEqual([]);
  });

  it('names what the hero went through and where nothing should have stopped them', () => {
    const lines = gameMapWalkLines(room(over), { trail: walk([1, 3.5], [7.3, 3.5], [7.3, 7.6]), stops: [stop([2, 1.5], [3, 1.5]), stop([2.1, 1.4], [3, 1.4]), stop([1.5, 5.5], [1.5, 6.5])] }, at);
    expect(lines).toEqual([
      'The hero walked through what the map calls solid: table at 3,3 4,3, water at 7,6 7,7. The game counts something else than its map',
      'Something stopped the hero where the map is open, at 2,1 1,5. The game has an edge there that its map does not have',
    ]);
  });

  it('reads a map that was painted from its plan, and every board of a flat one', () => {
    const plain = room({ tile: 100 }), trail = walk([1, 3.5], [7, 3.5]);
    // Without a painting a map counts from the corner of its first cell.
    expect(gameMapWalkLines(plain, { trail, stops: [] }, [0.5, 30 - 500, 0.5, -10 - 40])).toEqual([expect.stringContaining('table at 3,3 4,3')]);
    const flat: GameFlatMap = { flat: 1, name: 'Hall', over: { file: 'art/room.png' }, grids: [{ id: 'floor', cells: [8, 8], points: [], nodes, rows: ['........', '........', '........', '...xx...', '........', '........', '........', '........'] }] };
    expect(gameMapWalkLines(flat, { trail, stops: [] }, at)).toEqual(['floor: The hero walked through what the map calls solid: closed ground at 3,3 4,3. The game counts something else than its map']);
    // Somebody who never came near this place says nothing about it.
    expect(gameMapWalkLines(flat, { trail: trail.map(step => step && [step[0] + 9000, step[1]]), stops: [] }, at)).toEqual([]);
  });

  // night-shop and tower-path, 2026-12-30: guests in the furniture and orcs beside their painted road, and only the hero was looked at.
  const others = (name: string, count: number, ...ways: Array<ReturnType<typeof walk>>) => ({ name, count, through: [], ways: ways as Array<Array<[number, number]>> });
  it('says who else went through something solid, and for what part of their way', () => {
    const none = { trail: walk([1, 1], [7, 1]), stops: [] };
    expect(gameMapWalkLines(room(over), { ...none, others: [others('guest', 2, walk([1, 3.5], [7, 3.5]), walk([1, 1.5], [7, 1.5])), others('cat', 1, walk([1, 5], [5, 5]))] }, at))
      .toEqual(['Others walked through what the map calls solid: guest (2) for 13% of their way (table). The game sends them by something else than its map']);
    // Along the edge of the table is no way through it, and nobody has to be a hero for this.
    expect(gameMapWalkLines(room(over), { trail: [], stops: [], others: [others('guest', 1, walk([1, 3.1], [7, 3.1]))] }, at)).toEqual([]);
    // Who comes in by a door comes through the wall.
    const door = room({ over, exits: [{ id: 'door', at: [7.5, 6.5], width: 2 }] });
    expect(gameMapWalkLines(door, { trail: [], stops: [], others: [others('guest', 1, walk([7.8, 6.8], [7, 5.5], [2, 5.5]))] }, at)).toEqual([]);
  });

  it('says who left the road they follow', () => {
    const field: GameFlatMap = { flat: 1, name: 'Field', over: { file: 'art/field.png' }, ways: [{ id: 'orcs', points: [[0, 100], [600, 100], [600, 500]], width: 60 }] }, same: [number, number, number, number] = [1, 0, 1, 0];
    const line = (...stops: Array<[number, number]>) => stops.slice(1).flatMap((to, i) => Array.from({ length: 40 }, (_, n): [number, number] => [stops[i]![0] + (to[0] - stops[i]![0]) * n / 40, stops[i]![1] + (to[1] - stops[i]![1]) * n / 40]));
    const said = (...ways: Array<Array<[number, number]>>) => gameMapWalkLines(field, { trail: [], stops: [], others: [others('orc', ways.length, ...ways)] }, same);
    // On the road, at its edge, and across it like somebody who has nothing to do with it.
    expect(said(line([0, 110], [590, 110], [590, 500]))).toEqual([]);
    expect(said(line([0, 132], [600, 132]))).toEqual([]);
    expect(said(line([300, 0], [300, 500]), line([20, 300], [500, 300]))).toEqual([]);
    expect(said(line([0, 100], [300, 160], [600, 160], [600, 500]))).toEqual([expect.stringMatching(/^Others went beside the way "orcs": orc for 39% of their way\./)]);
  });
});
