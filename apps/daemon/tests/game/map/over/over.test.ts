import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GameFlatMap, GameMap, GameMapPin, GameOverPoint } from '@openpixo/contracts';
import { layOver, type Laid } from '../../../../src/game/map/over/lay.js';
import { around, startOver } from '../../../../src/game/map/over/start.js';
import { offBy, paintFloor, paintRoad, type FloorPlan } from './paint.js';

let game: string;
beforeAll(async () => { game = await mkdtemp(path.join(tmpdir(), 'pixo-over-')); await mkdir(path.join(game, 'maps')); });
afterAll(async () => { await rm(game, { recursive: true, force: true }); });
const save = (file: string, image: Buffer) => writeFile(path.join(game, file), image);

// The bridge of the tactics game: a camera that is not quite the usual one, and no two tiles alike.
const BRIDGE: FloorPlan = { width: 1000, height: 640, wide: 8, deep: 10, origin: [520, 60], x: [50, 24.5], z: [-44, 23], loose: 3, rows: ['........', '..#.....', '........', '.....~~~', '.....~~~', '.....~~~', 'ss......', 'ss......', '........', '........'] };
const step = 53;
const map = (points: GameMapPin[], wide: number, deep: number, more: Partial<GameMap> = {}, over: Partial<GameMap['over'] & object> = {}): GameMap => ({ map: 1, name: 'bridge', over: { file: 'bridge.png', points, ...over }, ground: { kinds: { '.': { name: 'floor', walk: true } }, rows: Array.from({ length: deep }, () => '.'.repeat(wide)) }, kinds: {}, objects: [], start: [0.5, 0.5], ...more } as unknown as GameMap);
/** The corners as somebody reads them off a picture: each a third of a tile beside the painted one. */
const byEye = (nodes: GameOverPoint[][], wide: number, deep: number, off = 18): GameMapPin[] => ([[0, 0], [wide, 0], [wide, deep], [0, deep]] as const).map(([x, z], i) => { const [px, py] = nodes[z]![x]!; return { cell: [x, z], at: [Math.round(px + [off, -off, off, off][i]!), Math.round(py + [off, off, -off, off][i]! / 2)] }; });
async function laid<T = GameMap>(value: unknown): Promise<Laid<T & (GameMap | GameFlatMap)>> { const done = await layOver(game, 'maps', value); if ('faults' in done) throw new Error(done.faults.join('\n')); return done as Laid<T & (GameMap | GameFlatMap)>; }

describe('a grid over a painting', () => {
  it('lies on the painted tiles, though its corners were read off by eye', async () => {
    const { image, nodes } = await paintFloor(BRIDGE), pins = byEye(nodes, 8, 10);
    await save('bridge.png', image);
    const { value, report } = await laid(map(pins, 8, 10)), found = value.over!.nodes!;
    const before = offBy(pins.map(({ at }) => [at]), pins.map(({ cell: [x, z] }) => [nodes[z]![x]!]), step);
    expect(before.usual).toBeGreaterThan(0.3);
    const { usual, worst } = offBy(found, nodes, step);
    expect(usual).toBeLessThan(0.05);
    expect(worst).toBeLessThan(0.2);
    expect(report.grids).toEqual([{ cells: [8, 10], seen: expect.any(Number), sure: 'painted', moved: expect.any(Number) }]);
    // Such a camera is not the one the game's reader counts with, and the agent has to know.
    expect(report.lines.join('\n')).toContain('not the even diamonds');
    expect(value.pictures).toBeUndefined();
    // Run again with what it wrote, nothing moves.
    expect((await laid(value)).value).toEqual(value);
  });

  it('puts an even painting where the reader of the game has its cells', async () => {
    const plan: FloorPlan = { width: 900, height: 520, wide: 12, deep: 12, origin: [450, 50], x: [32, 16], z: [-32, 16], loose: 1 }, { image, nodes } = await paintFloor(plan);
    await save('bridge.png', image);
    const { value } = await laid(map(byEye(nodes, 12, 12, 10), 12, 12)), [picture] = value.pictures!;
    expect(value.tile).toBeCloseTo(64, 0);
    expect(picture!.file).toBe('bridge.png');
    // A cell of the reader, in the painting: the same place.
    for (const [x, z] of [[0, 0], [12, 0], [6, 7], [12, 12]] as const) {
      const [px, py] = [(x - z) * value.tile / 2 - picture!.left, (x + z) * value.tile / 4 - picture!.top];
      expect(Math.hypot(px - nodes[z]![x]![0], py - nodes[z]![x]![1])).toBeLessThan(4);
    }
  });

  it('says when there are more tiles than the file has', async () => {
    const plan: FloorPlan = { width: 900, height: 520, wide: 12, deep: 12, origin: [450, 50], x: [32, 16], z: [-32, 16], loose: 1 }, { image, nodes } = await paintFloor(plan);
    await save('bridge.png', image);
    const pins = byEye(nodes, 12, 12, 0).map(({ cell: [x, z], at }): GameMapPin => ({ cell: [x * 11 / 12, z * 11 / 12], at }));
    expect((await laid(map(pins, 11, 11))).report.lines.join('\n')).toMatch(/Count the tiles again: about 1[12][.\d]* by 1[12][.\d]* painted ones/u);
  });

  it('claims nothing where no tiles are painted, and leaves a grid alone that is meant exactly so', async () => {
    const { image, nodes } = await paintFloor({ ...BRIDGE, plain: true, rows: [], loose: 0 }), pins = byEye(nodes, 8, 10);
    await save('bridge.png', image);
    const { value, report } = await laid(map(pins, 8, 10));
    expect(report.grids[0]!.sure).toBe('points');
    const [[x, y]] = value.over!.nodes![0]! as [GameOverPoint];
    expect(Math.hypot(x - pins[0]!.at[0], y - pins[0]!.at[1])).toBeLessThan(step);
    const painted = await paintFloor(BRIDGE);
    await save('bridge.png', painted.image);
    const exact = await laid(map(byEye(painted.nodes, 8, 10), 8, 10, {}, { exact: true }));
    expect(exact.report.grids[0]).toMatchObject({ sure: 'points', seen: null });
    expect(offBy(exact.value.over!.nodes!, painted.nodes, step).usual).toBeGreaterThan(0.1);
  });

  it('refuses corners that make no floor', async () => {
    await save('bridge.png', (await paintFloor(BRIDGE)).image);
    const at = (points: GameOverPoint[]) => points.map((point, i): GameMapPin => ({ cell: ([[0, 0], [8, 0], [8, 10], [0, 10]] as Array<[number, number]>)[i]!, at: point }));
    await expect(layOver(game, 'maps', map(at([[100, 100], [500, 300], [510, 306], [110, 104]]), 8, 10))).rejects.toThrow('narrow strip');
    await expect(layOver(game, 'maps', map(at([[500, 60], [900, 260], [460, 480], [600, 300]]), 8, 10))).rejects.toThrow('not on one even grid');
    expect(await layOver(game, 'maps', { ...map([], 8, 10) })).toEqual({ faults: [expect.stringContaining('"points" must say')] });
  });

  it('begins with a file that knows the floor from water and walls', async () => {
    const { image, nodes } = await paintFloor(BRIDGE);
    await save('bridge.png', image);
    // In any order, as somebody clicks them.
    const corners = byEye(nodes, 8, 10, 8).map(({ at }) => at.join()), started = await startOver(game, 'maps', 'old-bridge', { file: 'bridge.png', corners: [corners[2], corners[0], corners[3], corners[1]].join(' '), cells: '8x10' }) as GameMap;
    expect(started).toMatchObject({ map: 1, name: 'old bridge', over: { file: 'bridge.png' } });
    const { rows } = started.ground;
    for (const [x, z] of [[5, 3], [6, 4], [7, 5], [2, 1]] as const) expect(`${x},${z} ${rows[z]![x]}`).toBe(`${x},${z} x`);
    // A floor in shade is still a floor.
    for (const [x, z] of [[0, 6], [1, 7], [4, 4], [3, 8], [7, 9]] as const) expect(`${x},${z} ${rows[z]![x]}`).toBe(`${x},${z} .`);
    expect(rows.join('').split('.').length - 1).toBeGreaterThan(60);
  });

  it('tells which cells of the file are painted as something else', async () => {
    const { image, nodes } = await paintFloor(BRIDGE);
    await save('bridge.png', image);
    const rows = ['........', '........', '........', '......~~', '.....~~~', '.....~~~', '........', '........', '....x...', '........'], kinds = { '.': { name: 'floor', walk: true }, '~': { name: 'water', walk: false }, x: { name: 'rock', walk: false } };
    const { report } = await laid(map(byEye(nodes, 8, 10, 6), 8, 10, { ground: { kinds, rows } })), text = report.lines.join('\n');
    expect(text).toMatch(/count as floor, and something else is painted there[^\n]*\b5,3\b/u);
    expect(text).toMatch(/count as floor, and something else is painted there[^\n]*\b2,1\b/u);
    expect(text).toMatch(/closed, and open floor is painted there: 4,8$/mu);
  });
});

describe('a board and a road over a painting', () => {
  it('lays the lines of a board into the middle of its broad gaps', async () => {
    const [left, top, size] = [80, 60, 70], tiles = Array.from({ length: 18 }, (_, n) => `<rect x="${left + n % 6 * size + 5}" y="${top + Math.floor(n / 6) * size + 5}" width="${size - 10}" height="${size - 10}" rx="6" fill="#4a9a20" stroke="#2c6612" stroke-width="3"/>`).join('');
    const { default: sharp } = await import('sharp');
    await save('board.png', await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="340"><rect width="600" height="340" fill="#6cc030"/><rect x="${left - 5}" y="${top - 5}" width="${6 * size + 10}" height="${3 * size + 10}" fill="#c4ec40"/>${tiles}</svg>`)).png().toBuffer());
    const started = await startOver(game, 'maps', 'field', { file: 'board.png', corners: '92,52 512,70 490,262 70,280', cells: '6x3' }) as GameFlatMap, [grid] = started.grids!;
    expect(started.flat).toBe(1);
    expect(grid!.rows).toEqual(['......', '......', '......']);
    for (const [x, z] of [[0, 0], [3, 1], [6, 3]] as const) { const [px, py] = grid!.nodes![z]![x]!; expect(Math.hypot(px - left - x * size, py - top - z * size)).toBeLessThan(4); }
  });

  it('shows where something else is painted under a way, and where the way leaves its road', async () => {
    const road: GameOverPoint[] = [[40, 80], [420, 80], [420, 460]];
    await save('road.png', await paintRoad([560, 520], road, 48, [{ points: [[420, 250], [420, 330]], color: '#8d8d96' }, { points: [[420, 330], [420, 400]], color: '#1f7fc0' }]));
    const way = (points: GameOverPoint[], width = 44): GameFlatMap => ({ flat: 1, name: 'pass', over: { file: 'road.png' }, ways: [{ id: 'orcs', width, points }] });
    const lines = (await laid<GameFlatMap>(way(road))).report.lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^orcs: from 420,2[45]\d to 420,(?:39\d|40\d) .*something else is painted.*: grey, then blue/u);
    const beside = (await laid<GameFlatMap>(way([[40, 80], [420, 80], [420, 160], [402, 200], [402, 240]]))).report.lines;
    expect(beside).toEqual([expect.stringMatching(/beside the middle of the painted road near point [45] \(at 40\d,(?:199|2\d\d) the middle is at 4[12]\d,2\d\d/u)]);
    expect((await laid<GameFlatMap>(way([[40, 80], [420, 80], [420, 230]], 90))).report.lines).toEqual([expect.stringContaining('90 pixels wide, and the road is painted about')]);
    expect((await laid<GameFlatMap>(way([[40, 80], [420, 80], [420, 230]]))).report.lines).toEqual([]);
  });

  it('knows a floor that stands on its corner from a board', () => {
    expect(around([[100, 200], [500, 20], [900, 200], [500, 400]])).toEqual({ diamond: true, points: [[500, 20], [900, 200], [500, 400], [100, 200]] });
    expect(around([[600, 300], [120, 60], [580, 50], [80, 310]])).toEqual({ diamond: false, points: [[120, 60], [580, 50], [600, 300], [80, 310]] });
  });
});
