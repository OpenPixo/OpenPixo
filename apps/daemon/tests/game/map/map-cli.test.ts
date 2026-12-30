import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameMap, GameMapResult, GameMapsResponse } from '@openpixo/contracts';
import { runGameMapCli } from '../../../src/game/map/map-cli.js';
import { registerGameMapRoutes, type RegisterGameMapRoutesDeps } from '../../../src/routes/game-map.js';
import { toolTokenRegistry } from '../../../src/tool-tokens.js';
import { paintFloor } from './over/paint.js';
import { cellar, piece, yard } from './places.js';

const meanwhile = vi.hoisted(() => ({ edit: async () => {} }));
vi.mock('../../../src/game/map/ground.js', async original => {
  const real = await original<typeof import('../../../src/game/map/ground.js')>();
  return { ...real, groundWork: async (...args: Parameters<typeof real.groundWork>) => { const work = await real.groundWork(...args); await meanwhile.edit(); return work; } };
});

const app = express(), server = app.listen(0, '127.0.0.1');
let base: string, root: string, game: string;
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-maps-'));
  game = path.join(root, 'game');
  app.get('/api/projects/:id/game/verify/context', (_req, res) => { res.json({ projectDir: game, profile: { engine: 'godot', evidence: ['project.godot'], commands: {} } }); });
  registerGameMapRoutes(app, { sdkDir: path.resolve(import.meta.dirname, '../../../../../game-sdk'), paths: { PROJECTS_DIR: root }, db: { prepare: () => ({ get: () => ({ id: 'game', name: 'Game' }) }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameMapRoutesDeps);
});
afterAll(async () => { await new Promise(done => server.close(done)); await rm(root, { recursive: true, force: true }); });
beforeEach(async () => {
  await rm(game, { recursive: true, force: true });
  await mkdir(path.join(game, 'maps'), { recursive: true });
  await writeFile(path.join(game, 'project.godot'), 'config_version=5\n');
});
const write = (name: string, map: unknown) => writeFile(path.join(game, 'maps', `${name}.json`), JSON.stringify(map));
const read = async (name: string) => JSON.parse(await readFile(path.join(game, 'maps', `${name}.json`), 'utf8')) as GameMap;

async function run<T = GameMapResult>(...args: string[]): Promise<{ answer: T; code: number }> {
  let text = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { text += String(chunk); return true; }), before = process.exitCode;
  process.exitCode = 0;
  try { await runGameMapCli(['map', ...args, '--project', 'game', '--daemon-url', base, '--json']); return { answer: JSON.parse(text) as T, code: Number(process.exitCode) }; } finally { out.mockRestore(); process.exitCode = before; }
}

describe('pixo game map', () => {
  it('checks a place, draws it and puts the reader into the game', async () => {
    await write('yard', yard());
    const { answer, code } = await run('yard');
    expect(code).toBe(0);
    expect(answer).toMatchObject({ id: 'yard', file: 'maps/yard.json', ok: true, drawing: ['art/maps/yard.png'], reader: { file: 'maps/pixo_map.gd', state: 'installed' } });
    expect((await sharp(await readFile(path.join(game, 'art/maps/yard.png'))).metadata()).format).toBe('png');
    expect(await readFile(path.join(game, 'maps/pixo_map.gd'), 'utf8')).toContain('class_name PixoMap');
  });

  it('ends with 1 while a problem is left, and paints no ground for such a place', async () => {
    await write('yard', yard({ objects: [...yard().objects, { id: 'cart', kind: 'wall', at: [4, 4.1] }] }));
    expect(await run('yard')).toMatchObject({ code: 1, answer: { ok: false, findings: expect.arrayContaining([expect.objectContaining({ level: 'problem', kind: 'blocked', id: 'hut', by: 'cart' })]) } });
    const { answer, code } = await run<{ error: { message: string } }>('yard', '--ground');
    expect(code).toBe(1);
    expect(answer.error.message).toContain('before its ground is painted');
    expect(await run<{ error: { message: string } }>('nowhere')).toMatchObject({ code: 1, answer: { error: { message: 'Write the map first: maps/nowhere.json' } } });
  });

  it('says in words what to do also to somebody who asked for JSON', async () => {
    const { ground } = cellar();
    await write('crypt', { ...cellar({ ground: { ...ground, kinds: { ...ground.kinds, '#': { name: '古墓墙体', walk: false, color: '#283245' } } } }), wallHeight: 4.6, theme: 'crypt' });
    const { answer, code } = await run('crypt');
    expect(code).toBe(1);
    expect(answer.findings.map(({ kind, text }) => [kind, text])).toEqual([['open-room', expect.stringContaining('Say what its walls are')], ['stray-field', expect.stringContaining('"wall" of the ground')]]);
    expect(answer.own).toEqual(['theme']);
    expect((await run<{ maps: GameMapResult[] }>()).answer.maps[0]!.findings[0]!.text).toContain('Say what its walls are');
  });

  it('asks for the ground one painting at a time and enters the finished one in the map', { timeout: 60_000 }, async () => {
    await write('yard', yard({ name: 'Long yard', ground: { ...yard().ground, rows: yard().ground.rows.map(row => row.slice(0, 11) + '....'.repeat(3) + 'g') } }));
    const seen: string[] = [];
    let answer: GameMapResult;
    for (;;) {
      ({ answer } = await run('yard', '--ground'));
      if (answer.ground!.status === 'ready') break;
      const { guide, painting, size, sections } = answer.ground!;
      expect(sections.done).toBe(seen.length);
      expect(answer.ground!.colors).toEqual([{ color: '#334433', name: 'wild grass' }, { color: '#665544', name: 'earth' }]);
      // Painted a little lighter each time, as image models do.
      const painted = await sharp(await readFile(path.join(game, guide!))).linear(1 + seen.length * 0.05, 0).png().toBuffer();
      expect(await sharp(painted).metadata()).toMatchObject({ width: size![0], height: size![1] });
      await writeFile(path.join(game, painting!), painted);
      seen.push(guide!);
    }
    expect(seen.length).toBeGreaterThan(1);
    const { pictures } = await read('yard');
    expect(pictures).toEqual(answer.ground!.pictures);
    for (const { file, width, height } of pictures!) expect(await sharp(await readFile(path.join(game, file))).metadata()).toMatchObject({ format: 'webp', width, height });
    // The middle of the yard is where the map says, in one colour, whichever painting it came from.
    const { file, left, top } = pictures![0]!, { data, info } = await sharp(await readFile(path.join(game, file))).raw().toBuffer({ resolveWithObject: true });
    for (const [x, z] of [[2.5, 8.5], [5.5, 5.5], [9.5, 2.5]] as const) {
      const at = (Math.round((x + z) * 32 - top) * info.width + Math.round((x - z) * 64 - left)) * info.channels;
      expect(Math.abs(data[at]! - 0x66), `${x}, ${z}`).toBeLessThan(14);
    }
    expect(await run('yard')).toMatchObject({ code: 0 });
  });

  /** Paints every section that is asked for, and says how many that were. */
  async function paint(name: string): Promise<number> {
    for (let count = 0; ; count++) {
      const { answer } = await run(name, '--ground');
      if (answer.ground!.status === 'ready') return count;
      await writeFile(path.join(game, answer.ground!.painting!), await readFile(path.join(game, answer.ground!.guide!)));
    }
  }
  const grass = (width: number, depth: number, change: Partial<GameMap> = {}) => yard({ objects: [], spawns: [], exits: [], ground: { kinds: yard().ground.kinds, rows: Array.from({ length: depth }, () => '.'.repeat(width)) }, ...change });

  it('keeps the paintings that a change of the ground does not touch', { timeout: 100_000 }, async () => {
    await write('field', grass(30, 24));
    const all = await paint('field'), changed = await read('field');
    expect(all).toBeGreaterThan(3);
    changed.ground.rows[1] = `.g${'.'.repeat(28)}`;
    await write('field', changed);
    expect(await paint('field')).toBeLessThan(all);
    expect(await paint('field')).toBe(0);
  });

  it('paints no more than the camera ever shows, and that without a gap', { timeout: 60_000 }, async () => {
    const field = grass(30, 24, { start: [5, 5] });
    await write('field', field);
    const { answer: { ground: whole } } = await run('field', '--ground');
    expect(whole!.sections.total).toBeGreaterThan(3);
    expect(whole!.hint).toContain('"camera"');
    // It looks past the edge of the map in the north, where the ground goes on as it is.
    await write('field', { ...field, camera: { at: [3, 3], size: [1400, 900] } });
    const { answer: { ground: shown } } = await run('field', '--ground');
    expect(shown!.sections.total).toBe(1);
    expect(shown!.hint).toBeUndefined();
    await paint('field');
    const [picture, ...more] = (await read('field')).pictures!;
    expect(more).toEqual([]);
    expect(picture).toMatchObject({ left: -700, top: -258, width: 1400, height: 900 });
    const { data, info } = await sharp(await readFile(path.join(game, picture!.file))).raw().toBuffer({ resolveWithObject: true });
    for (const [x, y] of [[4, 4], [1395, 4], [4, 895], [1395, 895], [700, 450]] as const) expect(data[(y * info.width + x) * info.channels]!, `${x}, ${y}`).toBeGreaterThan(0x66 - 30);
  });

  it('changes nothing but the pictures in a file that somebody works on', { timeout: 60_000 }, async () => {
    const field = { ...grass(6, 6, { start: [3, 3] }), ground: { ...grass(6, 6).ground, note: 'mine' } };
    await write('field', field);
    const { answer } = await run('field', '--ground');
    await writeFile(path.join(game, answer.ground!.painting!), await readFile(path.join(game, answer.ground!.guide!)));
    try {
      meanwhile.edit = () => write('field', { ...field, objects: [{ id: 'tree', kind: 'tree', at: [1, 1] }] });
      expect(await run('field', '--ground')).toMatchObject({ code: 0, answer: { ground: { status: 'ready' } } });
      meanwhile.edit = async () => write('field', { ...await read('field'), tile: 160 });
      expect(await run<{ error: { message: string } }>('field', '--ground')).toMatchObject({ code: 1, answer: { error: { message: expect.stringContaining('was changed while it was joined') } } });
    } finally { meanwhile.edit = async () => {}; }
    const now = await read('field');
    expect(now.objects.map(({ id }) => id)).toEqual(['tree']);
    expect(now.pictures).toHaveLength(1);
    expect(now.ground).toHaveProperty('note', 'mine');
  });

  it('holds an area against its pieces and the number of trips it asks for', async () => {
    const walls = { objects: [{ id: 'block', kind: 'log', at: [4.5, 4.5] as [number, number], flip: true, covers: [[-1.5, -0.25, 1.5, 0.25]] as [[number, number, number, number]] }, ...piece('camp', ['-x', '+x']).objects], start: [3.5, 4.5] as [number, number] };
    await write('gate', piece('gate', ['+x'])); await write('camp', piece('camp', ['-x', '+x'], walls)); await write('graves', piece('graves', ['-x']));
    await write('road', { map: 1, name: 'Old road', pieces: ['camp'], start: 'gate', end: 'graves', length: [1, 1], trips: 5 });
    expect(await run('road')).toMatchObject({ code: 1, answer: { ok: false, faults: ['camp has problems of its own. Settle them first: pixo game map camp'], drawing: [] } });
    await write('camp', piece('camp', ['-x', '+x']));
    expect(await run('road')).toMatchObject({ code: 1, answer: { ok: false, trips: 1, findings: [{ kind: 'few-trips', found: 1, wanted: 5 }] } });
    await write('road', { map: 1, name: 'Old road', pieces: ['camp'], start: 'gate', end: 'graves', length: [40, 40], trips: 1 });
    await write('camp', { ...piece('camp', ['-x', '+x']), ground: { ...piece('camp', ['-x', '+x']).ground, rows: piece('camp', ['-x', '+x']).ground.rows.map(row => row[0]!.repeat(8) + row + row[8]!.repeat(8)) }, objects: piece('camp', ['-x', '+x']).objects.map(one => ({ ...one, at: [one.at[0] + 8, one.at[1]] })), start: [12, 4.5],
      exits: [{ id: '-x', side: '-x', at: [0.5, 4.5] }, { id: '+x', side: '+x', at: [24.5, 4.5] }] });
    expect((await run('road')).answer.faults[0]).toContain('A map is at most 400 cells');
  });

  it('writes the trips of a wild area and takes old ones away', async () => {
    await write('gate', piece('gate', ['+x'])); await write('camp', piece('camp', ['-x', '+x'])); await write('bend', piece('bend', ['-x', '+z'])); await write('rise', piece('rise', ['-z', '+x'])); await write('graves', piece('graves', ['-x']));
    const area = { map: 1, name: 'Old road', pieces: ['camp', 'bend', 'rise'], start: 'gate', end: 'graves', length: [2, 6], trips: 5 };
    await write('road', area);
    expect(await run('road')).toMatchObject({ code: 0, answer: { trips: 5, drawing: ['art/maps/road-trip-1.png', 'art/maps/road-trip-2.png', 'art/maps/road-trip-3.png'] } });
    expect((await readdir(path.join(game, 'maps/road'))).sort()).toEqual(['1.json', '2.json', '3.json', '4.json', '5.json']);
    await write('road', { ...area, trips: 2 });
    await run('road');
    expect((await readdir(path.join(game, 'maps/road'))).sort()).toEqual(['1.json', '2.json']);
  });

  it('lists every map of the game, for the app as well, and checks again after a change', async () => {
    await write('yard', yard());
    await write('broken', { map: 1 });
    const list = async () => (await (await fetch(`${base}/api/projects/game/game/maps`)).json() as GameMapsResponse).maps.map(({ id, ok }) => [id, ok]);
    expect(await list()).toEqual([['broken', false], ['yard', true]]);
    expect(await run<GameMapsResponse>()).toMatchObject({ code: 1, answer: { maps: [{ id: 'broken' }, { id: 'yard' }] } });
    await write('broken', yard({ name: 'Mended' }));
    expect(await list()).toEqual([['broken', true], ['yard', true]]);
    expect(await stat(path.join(game, 'art')).catch(() => null)).toBeNull(); // Asking changes nothing.
    const drawing = await fetch(`${base}/api/projects/game/game/maps/yard/drawing`);
    expect(drawing.headers.get('content-type')).toBe('image/png');
    expect((await fetch(`${base}/api/projects/game/game/maps/${encodeURIComponent('../project')}/drawing`)).status).toBe(404);
  });

  it('tells the app of every change, once for all who ask, and never leaves the game', async () => {
    type List = GameMapsResponse['maps'];
    const list = async (): Promise<List> => (await (await fetch(`${base}/api/projects/game/game/maps`)).json() as GameMapsResponse).maps;
    await write('yard', yard()); await write('hut', yard()); await write('odd', yard({ joined: 'nonsense' as never }));
    const [first, ...others] = await Promise.all(Array.from({ length: 6 }, list));
    expect(first!.map(({ id, ok }) => [id, ok])).toEqual([['hut', true], ['odd', false], ['yard', true]]);
    for (const other of others) expect(other).toEqual(first);
    // The report stays the same, and the drawing does not.
    await write('yard', yard({ objects: [yard().objects[0]!, { id: 'tree', kind: 'tree', at: [8.75, 7.5] }] }));
    const after = await list(), version = (maps: List, id: string) => maps.find(map => map.id === id)!.version;
    expect(version(after, 'yard')).not.toBe(version(first!, 'yard'));
    expect(version(after, 'hut')).toBe(version(first!, 'hut'));
    // A folder that leads out of the game is not the game's.
    const outside = path.join(root, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'secret.json'), 'TOKEN=abc');
    await rm(path.join(game, 'maps'), { recursive: true });
    await symlink(outside, path.join(game, 'maps'), 'junction');
    expect(await list()).toEqual([]);
    expect(await run<{ error: { message: string } }>('secret')).toMatchObject({ code: 1, answer: { error: { message: 'Write the map first: maps/secret.json' } } });
    await rm(path.join(game, 'maps'));
  });

  it('answers an agent only for its own game', async () => {
    const ask = (projectId: string, end: string) => fetch(`${base}/api/projects/game/game/maps${end}`, { headers: { authorization: `Bearer ${toolTokenRegistry.mint({ projectId, runId: `run-${projectId}` }).token}` } });
    await write('yard', yard());
    for (const end of ['', '/reader', '/yard/drawing']) {
      expect((await ask('game', end)).status).toBe(200);
      expect((await ask('other', end)).status).toBe(403);
    }
  });
});

describe('pixo game map --over', () => {
  const plan = { width: 900, height: 560, wide: 8, deep: 8, origin: [450, 60] as [number, number], x: [52, 26] as [number, number], z: [-52, 26] as [number, number], loose: 1, rows: ['........', '..#.....', '........', '.....~~~', '.....~~~', '........', '........', '........'] };
  const corners = '458,66 860,266 450,470 40,270';
  beforeEach(async () => { await mkdir(path.join(game, 'art')); await writeFile(path.join(game, 'art/hall.png'), (await paintFloor(plan)).image); });

  it('reads a place off a painting, draws the grid on it and lets the agent correct the file', async () => {
    const { answer, code } = await run('hall', '--over', 'art/hall.png', '--corners', corners, '--cells', '8x8');
    expect(code).toBe(0);
    expect(answer).toMatchObject({ file: 'maps/hall.json', ok: true, over: { file: 'art/hall.png', grids: [{ cells: [8, 8], sure: 'painted' }] }, reader: { state: 'installed' }, unused: expect.stringContaining('maps/hall.json is not named anywhere') });
    expect(answer.drawing![0]).toBe('art/maps/hall.png');
    for (const file of answer.drawing!) expect((await sharp(await readFile(path.join(game, file))).metadata()).format).toBe('png');
    const map = await read('hall');
    expect(map.ground.rows[3]!.slice(5)).toBe('xxx');
    expect(map).toMatchObject({ tile: expect.any(Number), over: { points: [{ cell: [0, 0] }, { cell: [8, 0] }, { cell: [8, 8] }, { cell: [0, 8] }] }, pictures: [{ width: 900 }] });
    // Whatever somebody corrects stays, and nothing is measured again without a reason.
    map.ground.kinds.w = { name: 'water', walk: false }; map.ground.rows[4] = '.....www';
    await write('hall', { ...map, mood: 'calm' });
    expect((await run('hall')).answer).toMatchObject({ ok: true, own: ['mood'] });
    const again = await read('hall');
    expect(again).toEqual({ ...map, mood: 'calm' });
    const text = await readFile(path.join(game, 'maps/hall.json'), 'utf8');
    await run('hall');
    expect(await readFile(path.join(game, 'maps/hall.json'), 'utf8')).toBe(text);
    // The list knows such a place as well.
    expect((await run<GameMapsResponse>()).answer.maps).toEqual([expect.objectContaining({ id: 'hall', ok: true, over: expect.objectContaining({ file: 'art/hall.png' }) })]);
  });

  it('lays a road that is given as points, and needs no reader for a flat place', async () => {
    const { answer } = await run('road', '--over', 'art/hall.png');
    expect(answer).toMatchObject({ ok: true, flat: true });
    expect(answer.reader).toBeUndefined();
    await write('road', { ...await read('road'), ways: [{ id: 'orcs', width: 40, points: [[250, 220], [700, 220]] }] });
    expect((await run('road')).answer).toMatchObject({ ok: true, over: { lines: expect.any(Array) }, drawing: expect.arrayContaining(['art/maps/road.png']) });
    // The app shows the painting with the road on it as well.
    const shown = await fetch(`${base}/api/projects/game/game/maps/road/drawing`);
    expect(shown.status).toBe(200);
    expect(await sharp(Buffer.from(await shown.arrayBuffer())).metadata()).toMatchObject({ format: 'png', width: 900 });
  });

  it('never writes over a map, and says what is wrong with what it was given', async () => {
    const fails = async (...args: string[]) => { const { answer, code } = await run<{ error: { message: string } }>(...args); expect(code).toBe(1); return answer.error.message; };
    await write('hall', yard());
    expect(await fails('hall', '--over', 'art/hall.png', '--corners', corners, '--cells', '8x8')).toContain('is there already');
    expect(await read('hall')).toEqual(yard());
    expect(await fails('new', '--over', 'art/none.png', '--corners', corners, '--cells', '8x8')).toContain('art/none.png');
    expect(await fails('new', '--over', '../hall.png')).toContain('outside of the project');
    expect(await fails('new', '--over', 'art/hall.png', '--corners', corners)).toContain('--cells');
    expect(await fails('new', '--corners', corners)).toContain('Usage');
    await expect(stat(path.join(game, 'maps/new.json'))).rejects.toThrow();
    expect((await run('new', '--over', 'art/hall.png', '--corners', corners, '--cells', '8x8')).code).toBe(0);
    expect(await fails('new', '--ground')).toContain('no ground left to paint');
  });
});
