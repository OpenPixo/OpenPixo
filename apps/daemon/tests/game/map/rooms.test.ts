import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gameMapFaults, gameMapFindingText, gameMapThings, type GameMap, type GameMapObject } from '@openpixo/contracts';
import { checkMap } from '../../../src/game/map/check.js';
import { drawMap } from '../../../src/game/map/draw.js';
import { lookAtMap } from '../../../src/game/map/files.js';
import { groundWork } from '../../../src/game/map/ground.js';
import { layTrips } from '../../../src/game/map/trips.js';
import { Floor } from '../../../src/game/map/walk.js';
import { cellar, halls, piece, yard } from './places.js';

const found = (map: GameMap) => checkMap(map).report.findings.map(({ at: _at, ...one }) => one);
const pieces = (map: GameMap, wall: string) => gameMapThings(map).filter(thing => thing.wall === wall).map(({ kind, at, flip }) => `${kind} ${at.join()}${flip ? ' z' : ''}`);
const rows = (...lines: string[]) => ({ ...cellar().ground, rows: lines });
/** The same floor in ground that has no walls: what a room without them looks like. */
const bare = (rest: Partial<GameMap['ground']['kinds'][string]> = {}) => { const { ground } = cellar(); return cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': { name: 'underground', walk: false, color: '#101422', ...rest } } } }); };

describe('a room closes itself', () => {
  it('has a wall along every far edge, an edge towards the player and a post at each end and turn', () => {
    // Counted from the far corner outwards, so that the kinds take turns the same way in every room.
    expect(pieces(cellar(), 'far')).toEqual([
      'niche 2,2', 'plain 3,2', 'niche 4,2', 'plain 5,2', 'niche 6,2', 'plain 7,2', 'niche 8,2', 'plain 9,2',
      'niche 2,2 z', 'plain 2,3 z', 'niche 2,4 z', 'plain 2,5 z', 'niche 2,6 z', 'plain 2,7 z']);
    expect(pieces(cellar(), 'near')).toEqual([...[2, 3, 4, 5, 6, 7, 8, 9].map(x => `kerb ${x},8`), ...[2, 3, 4, 5, 6, 7].map(z => `kerb 10,${z} z`), 'cap 10,8']);
    expect(pieces(cellar(), 'corner')).toEqual(['post 2,2', 'post 10,2', 'post 2,8']);
    expect(checkMap(cellar()).report).toMatchObject({ ok: true, findings: [] });
  });

  it('goes around a block of rock that stands into the room', () => {
    const place = cellar({ ground: rows('########', '#......#', '#..##..#', '#..##..#', '#......#', '########') });
    expect(pieces(place, 'far')).toEqual(expect.arrayContaining(['niche 3,4', 'plain 4,4', 'niche 5,2 z', 'plain 5,3 z']));
    expect(pieces(place, 'near')).toEqual(expect.arrayContaining(['kerb 3,2', 'kerb 4,2', 'kerb 3,2 z', 'kerb 3,3 z']));
    // Its corner in the back joins two low walls. At their other ends they run into the tall ones.
    expect(pieces(place, 'near').filter(kerb => kerb.startsWith('cap')).sort()).toEqual(['cap 3,2', 'cap 7,5']);
    // Its one corner towards the player joins two walls, and one post covers it.
    expect(pieces(place, 'corner').filter(post => post === 'post 5,4')).toHaveLength(1);
  });

  it('is solid like everything else, also where a coffin was put into the wall', () => {
    const floor = new Floor(cellar());
    expect(floor.hasRoom([2.3, 5], 0.28)).toBe(true);
    expect(floor.hasRoom([2.2, 5], 0.28)).toBe(false);
    const inside: GameMapObject = { id: 'coffin', kind: 'coffin', at: [5, 2.2] };
    expect(found(cellar({ objects: [inside] }))).toEqual([expect.objectContaining({ level: 'problem', kind: 'overlap', ids: expect.arrayContaining(['coffin']) })]);
  });

  it('opens where an exit leads out, as wide as it says', () => {
    const far = cellar({ exits: [{ id: 'up', at: [4.5, 2.5], width: 1 }] }), near = cellar({ exits: [{ id: 'out', at: [9.5, 5.5] }] });
    expect(pieces(far, 'far')).not.toContain('niche 4,2');
    expect(pieces(far, 'far')).toHaveLength(13);
    expect(pieces(near, 'near').filter(kerb => kerb.endsWith('z'))).toEqual(['kerb 10,2 z', 'kerb 10,3 z', 'kerb 10,7 z']);
    // The low wall shows an end on both sides of the way out, and none where it runs into a tall one.
    expect(pieces(near, 'near').filter(kerb => kerb.startsWith('cap')).sort()).toEqual(['cap 10,3.7', 'cap 10,7', 'cap 10,8']);
    for (const map of [far, near]) expect(found(map)).toEqual([]);
    // One in the middle of the room is a stair or a hole, and the walls stay.
    expect(pieces(cellar({ exits: [{ id: 'hole', at: [6, 5.5] }] }), 'far')).toHaveLength(14);
  });

  it('shows an end wherever a wall stops, and asks for one when the map has none', () => {
    const { ground } = cellar(), wall = (parts: object) => cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': { ...ground.kinds['#']!, wall: parts as never } } }, exits: [{ id: 'up', at: [4.5, 2.5], width: 1 }, { id: 'out', at: [9.5, 5.5] }] });
    expect(found(wall({ far: 'plain', near: 'kerb', corner: 'post', nearCorner: 'cap' }))).toEqual([]);
    expect(found(wall({ far: 'plain', near: 'kerb', corner: 'post' }))).toEqual([{ level: 'note', kind: 'bare-ends', part: 'nearCorner', count: 3 }]);
    expect(found(wall({ far: 'plain', near: 'kerb' }))).toEqual([{ level: 'note', kind: 'bare-ends', part: 'corner', count: 5 }, { level: 'note', kind: 'bare-ends', part: 'nearCorner', count: 3 }]);
    expect(checkMap(wall({ far: 'plain', near: 'kerb', corner: 'post' })).report.findings.map(gameMapFindingText)[0]).toMatch(/low wall.*3 places.*"nearCorner"/u);
    // An end as deep as a post keeps to its own wall, so the way out stays as wide as it is.
    const wide = { ...wall({ far: 'plain', near: 'kerb', corner: 'post', nearCorner: 'cap' }) };
    wide.kinds = { ...wide.kinds, cap: { covers: [[0, 0, 0.4, 0.5]], height: 0.6 } };
    expect(gameMapThings(wide).filter(({ kind }) => kind === 'cap').map(({ covers }) => covers[0]!.map(value => Math.round(value * 10) / 10))).toEqual(expect.arrayContaining([[10, 3.5, 10.4, 4], [10, 7, 10.4, 7.5], [10, 8, 10.4, 8.5]]));
  });

  it('closes both rooms where only a thin wall lies between them', () => {
    for (const thick of [1, 2]) {
      const place = halls(thick), z = 4 + thick;
      expect(found(place).filter(({ kind }) => kind !== 'hidden-ground'), String(thick)).toEqual([]);
      expect(pieces(place, 'near')).toEqual(expect.arrayContaining(['kerb 2,4', 'kerb 5,4', 'kerb 8,4', 'cap 8,4']));
      expect(pieces(place, 'far')).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(` 5,${z}$`, 'u')), expect.stringMatching(new RegExp(` 8,${z}$`, 'u'))]));
    }
  });

  it('leaves room for what is built into the wall, and says when that does not close it', () => {
    const window = (at: [number, number], more: Partial<GameMapObject> = {}) => cellar({ objects: [{ id: 'window', kind: 'window', at, ...more }] });
    expect(pieces(window([5, 2]), 'far').slice(0, 6)).toEqual(['niche 2,2', 'plain 3,2', 'niche 6,2', 'plain 7,2', 'niche 8,2', 'plain 9,2']);
    expect(found(window([5, 2]))).toEqual([]);
    expect(pieces(window([2, 5], { flip: true }), 'far')).not.toContain('niche 2,4 z');
    // A gate is closed on both sides of the way through it, also where its posts are thinner than a cell.
    const gate = { covers: [[-1.5, -0.5, -1.2, 0], [1.2, -0.5, 1.5, 0]] as [number, number, number, number][], exits: [{ id: 'up', at: [5.5, 2.5] as [number, number], width: 2 }] };
    expect(found({ ...window([5.5, 2], { covers: gate.covers }), exits: gate.exits })).toEqual([]);
    // Half a cell off the grid it leaves a gap on one side.
    expect(found(window([5.3, 2]))).toEqual([{ level: 'problem', kind: 'open-room', far: 0.3, of: 14, near: 0, walls: true }]);
  });

  it('knows what hangs on a wall and what hangs in the air', () => {
    const candle = (at: [number, number], more: Partial<GameMapObject> = {}) => cellar({ objects: [{ id: 'candle', kind: 'candle', at, ...more }] });
    for (const map of [candle([4.5, 2]), candle([2, 4.5], { flip: true }), candle([5, 2]), candle([2, 5], { flip: true })]) expect(found(map)).toEqual([]);
    expect(gameMapThings(candle([4.5, 2])).find(({ id }) => id === 'candle')).toMatchObject({ solid: false, wall: 'on' });
    for (const map of [candle([4.5, 4]), candle([4.5, 2], { flip: true }), { ...candle([4.5, 2]), exits: [{ id: 'up', at: [4.5, 2.5] as [number, number] }] }]) expect(found(map)).toEqual([{ level: 'problem', kind: 'off-wall', id: 'candle' }]);
  });

  it('tells the same mistake a few times and not a thousand', () => {
    const objects = Array.from({ length: 1000 }, (_, i): GameMapObject => ({ id: `candle_${i}`, kind: 'candle', at: [4.5, 5] }));
    expect(found(cellar({ objects }))).toHaveLength(40);
  });

  it('joins with the next piece of an area without a wall between them', () => {
    const half = (side: '-x' | '+x'): GameMap => cellar({ start: [4.5, 4.5], ground: rows('#########', ...Array.from({ length: 7 }, (_, z) => z > 1 && z < 5 ? side === '+x' ? '##.......' : '.......##' : '##.....##'), '#########'), exits: [{ id: 'on', at: [side === '+x' ? 8.5 : 0.5, 4.5], side, width: 3 }] });
    const [trip] = layTrips({ map: 1, name: 'Cellars', pieces: ['a'], start: 'a', end: 'b', length: [0, 0], trips: 1 }, new Map([['a', half('+x')], ['b', half('-x')]]));
    // The wall between two rooms may hide a strip of floor behind it, which is only good to know.
    expect(found(trip!).filter(({ level }) => level === 'problem')).toEqual([]);
    expect(pieces(trip!, 'far').filter(wall => wall.endsWith(' z') && Number(wall.split(' ')[1]!.split(',')[0]) > 3)).toEqual([expect.stringContaining(' 11,1 z'), expect.stringContaining(' 11,2 z'), expect.stringContaining(' 11,6 z'), expect.stringContaining(' 11,7 z')]);
  });
});

describe('a place that ends in the dark', () => {
  it('is a problem also when nobody said that it is a room, and the report says how much of it is open', () => {
    expect(found(bare())).toEqual([{ level: 'problem', kind: 'open-room', far: 14, of: 14, near: 14, walls: false }]);
    expect(checkMap(bare()).report.findings.map(gameMapFindingText)[0]).toMatch(/14 of the 14 cells .* no wall.* 14 cells towards the player .*"wall"/u);
    // Ground without any colour is just as empty.
    const { color: _color, ...empty } = bare().ground.kinds['#']!;
    expect(found({ ...bare(), ground: { ...bare().ground, kinds: { ...bare().ground.kinds, '#': empty } } })).toHaveLength(1);
  });

  it('is not mended by giving the dark a colour', () => {
    // The first rooms built with this command: their rock had a tint and a name, and the report was silent (堕天, 2026-12-29).
    const tinted = bare({ name: '古墓墙体', color: '#283245' }), open = { level: 'problem', kind: 'open-room', far: 14, of: 14, near: 0, walls: false, ground: '古墓墙体' };
    expect(found(tinted)).toEqual([open]);
    expect(found(bare({ name: '古墓墙体', color: '#c0c0b8' }))).toEqual([open]);
    expect(checkMap(tinted).report.findings.map(gameMapFindingText)[0]).toMatch(/14 of the 14 cells .* no wall.*古墓墙体.*"wall".*\[\[0, -0\.5, 1, 0\]\].*trees.*"open": true/u);
    // One torch in the rock is no wall, and neither are the coffins before it.
    expect(found({ ...tinted, objects: [{ id: 'torch', kind: 'coffin', at: [5.5, 1.5], covers: [[-0.2, -0.2, 0.2, 0.2]] }, { id: 'coffin', kind: 'coffin', at: [3.2, 6] }] })).toEqual([{ ...open, far: 11 }]);
    expect(found({ ...tinted, camera: { at: [6, 5], size: [3000, 1700] } }).map(({ kind }) => kind)).toEqual(['open-room', 'empty-view']);
  });

  it('asks for a wall in the bare part of a room that has walls elsewhere', () => {
    const { ground } = cellar(), half = cellar({ ground: { kinds: { ...ground.kinds, r: { name: 'raw rock', walk: false, color: '#4a4f58' } }, rows: ground.rows.map((row, z) => z < 2 ? 'r'.repeat(row.length) : row) } });
    expect(found(half)).toEqual([{ level: 'problem', kind: 'open-room', far: 8, of: 14, near: 0, walls: true, ground: 'raw rock' }]);
    expect(checkMap(half).report.findings.map(gameMapFindingText)[0]).toMatch(/only "raw rock".*"wall": \{ "far", "near", "corner" \} in the ground behind the floor/u);
  });

  it('is fine where something shows why the floor ends, or where it is meant to end there', () => {
    const rock = bare({ name: 'hillside', color: '#4a4f58' }), stand = (kind: string, height: number, ...at: [number, number][]) => ({ ...rock, objects: at.map((cell, i): GameMapObject => ({ id: `${kind}_${i}`, kind: 'coffin', at: cell, covers: [[-0.3, -0.3, 0.3, 0.3]], height })) });
    expect(found(stand('tree', 3, [2.5, 1.2], [5.5, 0.8], [8.5, 1.4], [1.3, 3.5], [0.8, 6.5]))).toEqual([]);
    expect(found(stand('rock', 0.6, [3.5, 1.5], [6.5, 1.5], [9.5, 1.5], [1.5, 3.5], [1.5, 6.5]))).toEqual([]);
    expect(found(bare({ open: true }))).toEqual([]);
    for (const name of ['deep water', '黑水', '海', 'the Sea']) expect(found(bare({ name, color: '#24405a' }))).toEqual([]);
    expect(found(yard()).filter(({ kind }) => kind !== 'hidden-ground')).toEqual([]);
  });

  it('leaves the bare woods of a road piece alone, but not a dungeon piece whose walls are only a name', () => {
    expect(found(piece('road', ['-x', '+x']))).toEqual([]);
    const { ground } = piece('road', ['-x', '+x']);
    expect(found(piece('road', ['-x', '+x'], { ground: { ...ground, kinds: { ...ground.kinds, g: { name: 'dungeon wall', walk: false, color: '#283245' } } } }))).toEqual([expect.objectContaining({ level: 'problem', kind: 'open-room', far: 9, of: 9, ground: 'dungeon wall' })]);
  });

  it('is only good to know behind the houses of a town, where most of it is closed', () => {
    // The wall was laid by hand but for its last cells, and the map never says that this is a room.
    const wall = (id: string, at: [number, number], long: number, flip = false): GameMapObject => ({ id, kind: 'plain', at, flip, covers: [[0, -0.5, long, 0]] });
    expect(found({ ...bare(), objects: [wall('back', [2, 2], 5), wall('side', [2, 2], 6, true)] })).toEqual([{ level: 'note', kind: 'open-room', far: 3, of: 14, near: 14, walls: false }]);
  });

  it('needs an edge towards the player too, and none that the camera never shows', () => {
    const { ground } = cellar(), wall = { far: 'plain', corner: 'post' }, open = (change: object) => cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': { name: 'masonry', walk: false, wall, ...change } } } });
    expect(found(open({}))).toEqual([{ level: 'problem', kind: 'open-room', far: 0, of: 14, near: 14, walls: true }]);
    expect(found(open({ color: '#4a4f58' }))).toEqual([]);
    expect(found({ ...open({}), camera: { at: [3.5, 3.5], size: [560, 300] } })).toEqual([]);
  });

  it('is told where a room runs off its map', () => {
    expect(found(cellar({ ground: rows('########', '#.......', '#.......', '########'), start: [4, 2] }))).toEqual([{ level: 'problem', kind: 'open-room', far: 0, of: 9, near: 2, walls: true }]);
  });

  it('says that a wall with a step at every cell is no wall', () => {
    const steps = Array.from({ length: 16 }, (_, z) => `${'#'.repeat(Math.max(1, 14 - z))}${'.'.repeat(6)}${'#'.repeat(14)}`.slice(0, 21));
    expect(found(cellar({ ground: rows('#'.repeat(21), ...steps, '#'.repeat(21)), start: [12.5, 6.5] })).filter(({ kind }) => kind === 'jagged-wall')).toEqual([{ level: 'note', kind: 'jagged-wall', turns: expect.any(Number), cells: expect.any(Number) }]);
  });

  it('notes when most of what the camera shows is empty', () => {
    expect(found(cellar({ camera: { at: [6, 5], size: [3000, 1700] } }))).toEqual([{ level: 'note', kind: 'empty-view', share: expect.any(Number) }]);
    expect(found(cellar({ camera: { at: [6, 5], size: [640, 360] } }))).toEqual([]);
  });
});

describe('the file', () => {
  it('says in words what is wrong with a wall', () => {
    const { ground, kinds } = cellar(), wall = (change: object, more: object = {}) => gameMapFaults(cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': { ...ground.kinds['#']!, ...change } as never } }, kinds: { ...kinds, ...more } as never })).join('\n');
    expect(wall({ wall: { far: 'stone' } })).toMatch(/"stone"/u);
    expect(wall({ wall: { near: 'kerb' } })).toMatch(/"far"/u);
    expect(wall({ wall: { far: [] } })).toMatch(/"far"/u);
    expect(wall({ walk: true })).toMatch(/nobody walks/u);
    expect(wall({}, { plain: { covers: [[-1, -0.5, 1, 0]], height: 3 } })).toMatch(/plain.*one cell.*\[\[0, -0\.5, 1, 0\]\]/u);
    expect(wall({}, { kerb: { covers: [[0, -0.3, 1, 0]], height: 0.3 } })).toMatch(/kerb.*\[\[0, 0, 1, 0\.3\]\]/u);
    expect(wall({}, { candle: { covers: [[0, 0, 1, 1]], height: 1, wall: 'at' } })).toMatch(/candle.*"in" or "on"/u);
    expect(wall({})).toBe('');
  });

  it('answers in a moment for a floor that is all edges', () => {
    const from = performance.now(), chess = Array.from({ length: 300 }, (_, z) => Array.from({ length: 300 }, (_, x) => (x + z) % 2 ? '.' : '#').join(''));
    expect(checkMap(cellar({ ground: rows(...chess) })).report.faults.join()).toMatch(/edges/u);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});

describe('beside its picture', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-rooms-')); await mkdir(path.join(dir, 'maps')); });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const save = (name: string, map: GameMap) => writeFile(path.join(dir, 'maps', `${name}.json`), JSON.stringify(map));

  it('is drawn as large as its rooms, not as the rock around them', async () => {
    const wide = cellar({ ground: rows(...Array.from({ length: 60 }, (_, z) => z > 25 && z < 32 ? `${'#'.repeat(26)}........${'#'.repeat(26)}` : '#'.repeat(60))), start: [30, 29] });
    const size = async (map: GameMap) => { const { floor, view, report } = checkMap(map); return (await sharp(await drawMap(map, floor!, view!, report.findings)).metadata()).width!; };
    expect(await size(wide)).toBeLessThan(700);
    // Rock with a colour is seen around the room, and no further.
    const { ground } = wide;
    expect(await size({ ...wide, ground: { ...ground, kinds: { ...ground.kinds, '#': { ...ground.kinds['#']!, color: '#4a4f58' } } } })).toBeLessThan(900);
  });

  it('holds the other rooms of a place against the one laid out from the picture', async () => {
    const coffins = [3, 6, 9].map((x, i): GameMapObject => ({ id: `coffin_${i}`, kind: 'coffin', at: [x + 0.3, 6.5] })), candles = [3.5, 5.5, 7.5].map((x, i): GameMapObject => ({ id: `candle_${i}`, kind: 'candle', at: [x, 2] }));
    await save('hall', cellar({ objects: [...coffins.slice(0, 2), ...candles] }));
    const { ground, kinds } = cellar(), low = { ...kinds, plain: { ...kinds.plain!, height: 1.5 }, niche: { ...kinds.niche!, height: 1.5 } }, dry = { ...ground, rows: ground.rows.map(row => row.replaceAll('~', '.')) };
    await save('side', cellar({ ground: dry, kinds: low, like: 'hall' }));
    const { report } = (await lookAtMap(dir, 'maps', 'side'))!;
    expect(report.findings.map(({ at: _at, ...one }) => one)).toEqual([
      { level: 'note', kind: 'unlike', than: 'hall', what: 'height', is: 1.5, wanted: 3.2 },
      { level: 'note', kind: 'unlike', than: 'hall', what: 'full', is: 0, wanted: expect.any(Number) },
      { level: 'note', kind: 'unlike', than: 'hall', what: 'bare', is: 0, wanted: expect.any(Number) }]);
    expect(report.ok).toBe(true);
    await save('same', cellar({ objects: [...coffins.slice(0, 2), ...candles], like: 'hall' }));
    expect((await lookAtMap(dir, 'maps', 'same'))!.report.findings).toEqual([]);
    await save('lost', cellar({ like: 'nowhere' }));
    expect((await lookAtMap(dir, 'maps', 'lost'))!.report.faults.join()).toMatch(/nowhere/u);
  });

  it('is painted up to its walls in straight lines, and the rock behind them is not paid for', async () => {
    const { ground } = cellar(), rock = { ...ground.kinds['#']!, color: '#ff0000' }, map = cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': rock } } });
    const work = await groundWork(dir, 'cellar', map, 'maps'), { data, info } = await sharp(path.join(dir, work.guide!)).raw().toBuffer({ resolveWithObject: true });
    const red: Array<[number, number]> = [];
    for (let i = 0; i < info.width * info.height; i++) if (data[i * info.channels]! > 180 && data[i * info.channels + 1]! < 40) red.push([i % info.width, Math.floor(i / info.width)]);
    expect(red.length).toBeGreaterThan(0);
    expect(work.sections.total).toBe(1);
    // A cell is 124 px wide in the guide. Past two cells of rock there is nothing.
    const width = red.reduce((most, [x]) => Math.max(most, x), 0) - red.reduce((least, [x]) => Math.min(least, x), Infinity);
    expect(width / 124).toBeLessThan((8 + 6 + 8) / 2 + 0.2);
  });
});
