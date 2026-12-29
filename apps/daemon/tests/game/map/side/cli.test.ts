import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameMapResult, GameMapsResponse, GameSideMap } from '@openpixo/contracts';
import { runGameMapCli } from '../../../../src/game/map/map-cli.js';
import { registerGameMapRoutes, type RegisterGameMapRoutesDeps } from '../../../../src/routes/game-map.js';
import { hollow, paint } from './places.js';

const app = express(), server = app.listen(0, '127.0.0.1');
let base: string, root: string, game: string;
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-side-'));
  game = path.join(root, 'game');
  app.get('/api/projects/:id/game/verify/context', (_req, res) => { res.json({ projectDir: game, profile: { engine: 'godot', evidence: ['project.godot'], commands: {} } }); });
  registerGameMapRoutes(app, { sdkDir: path.resolve(import.meta.dirname, '../../../../../../game-sdk'), paths: { PROJECTS_DIR: root }, db: { prepare: () => ({ get: () => ({ id: 'game', name: 'Game' }) }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameMapRoutesDeps);
});
afterAll(async () => { await new Promise(done => server.close(done)); await rm(root, { recursive: true, force: true }); });
beforeEach(async () => {
  await rm(game, { recursive: true, force: true });
  await mkdir(path.join(game, 'maps'), { recursive: true });
  await mkdir(path.join(game, 'art'), { recursive: true });
  await writeFile(path.join(game, 'project.godot'), 'config_version=5\n');
});
const file = (name: string) => path.join(game, 'maps', `${name}.json`);
const write = (name: string, map: unknown) => writeFile(file(name), JSON.stringify(map));
const read = async (name: string) => JSON.parse(await readFile(file(name), 'utf8')) as GameSideMap;
const paintSheet = async ({ ground }: GameMapResult) => writeFile(path.join(game, ground!.painting!), await paint(await readFile(path.join(game, ground!.guide!))));

async function run<T = GameMapResult>(...args: string[]): Promise<{ answer: T; code: number }> {
  let text = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { text += String(chunk); return true; }), before = process.exitCode;
  process.exitCode = 0;
  try { await runGameMapCli(['map', ...args, '--project', 'game', '--daemon-url', base, '--json']); return { answer: JSON.parse(text) as T, code: Number(process.exitCode) }; } finally { out.mockRestore(); process.exitCode = before; }
}
type Failed = { error: { message: string } };

describe('pixo game map with a side-view place', () => {
  it('checks it, draws it and puts the side-view reader into the game', async () => {
    await write('hollow', hollow());
    const { answer, code } = await run('hollow');
    expect(code).toBe(0);
    expect(answer).toMatchObject({ id: 'hollow', ok: true, side: true, drawing: ['art/maps/hollow.png'], reader: { file: 'maps/pixo_side.gd', state: 'installed' } });
    expect(await readFile(path.join(game, 'maps/pixo_side.gd'), 'utf8')).toContain('class_name PixoSide');
    expect(await readdir(path.join(game, 'maps'))).not.toContain('pixo_map.gd');
  });

  it('asks for one painting whatever the length, and then lays out every place of that look for nothing', { timeout: 120_000 }, async () => {
    await write('hollow', hollow({ look: 'forest', note: 'mine' }));
    const { answer: first } = await run('hollow', '--ground');
    expect(first.ground).toMatchObject({ status: 'paint', guide: 'art/maps/forest.sheet.png', painting: 'art/maps/forest.sheet-painted.png', size: [1248, 1248], sections: { done: 0, total: 1 } });
    expect(first.ground!.colors!.map(({ color }) => color)).toContain('#ff00ff');
    await paintSheet(first);
    const { answer, code } = await run('hollow', '--ground');
    expect(code).toBe(0);
    expect(answer.ground).toMatchObject({ status: 'ready', sections: { done: 1, total: 1 } });
    const map = await read('hollow');
    expect(map.note).toBe('mine');
    expect(map.pictures).toEqual(answer.ground!.side);
    for (const { file: name, width } of [...map.pictures!.ground, ...map.pictures!.front]) expect(await sharp(await readFile(path.join(game, name))).metadata()).toMatchObject({ format: 'webp', width, hasAlpha: true });
    // Another place, five screens long, needs no painting any more.
    await write('ridge', hollow({ name: 'Ridge', look: 'forest', size: [6400, 720], ground: [[[0, 560], [6400, 560]]], exits: [] }));
    expect((await run('ridge', '--ground')).answer.ground!.status).toBe('ready');
    expect((await run<{ maps: GameMapResult[] }>()).code).toBe(0);
  });

  it('says so when the ground is moved afterwards, and takes away pictures that are no longer needed', { timeout: 120_000 }, async () => {
    await write('hollow', hollow({ mist: '#3e8c9e' }));
    await paintSheet((await run('hollow', '--ground')).answer);
    await run('hollow', '--ground');
    const map = await read('hollow'), files = (await readdir(path.join(game, 'maps'))).filter(name => name.endsWith('.webp'));
    expect(files.some(name => name.includes('mist'))).toBe(true);
    await write('hollow', { ...map, mist: undefined, ground: [[[0, 540], [3840, 540]]], ledges: [], start: [120, 540], exits: [] });
    expect(await run('hollow')).toMatchObject({ code: 1, answer: { findings: [{ kind: 'old-pictures' }] } });
    expect(await run('hollow', '--ground')).toMatchObject({ code: 0, answer: { ok: true, findings: [] } });
    expect((await readdir(path.join(game, 'maps'))).some(name => name.includes('mist'))).toBe(false);
    // Words that change nothing one sees leave the pictures as they are.
    await write('hollow', { ...await read('hollow'), name: 'Deep hollow', spawns: [{ id: 'seed', at: [300, 500] }] });
    expect(await run('hollow')).toMatchObject({ code: 0, answer: { findings: [] } });
  });

  it('joins the paintings behind the place, and says which one is missing', { timeout: 120_000 }, async () => {
    const back = [{ paintings: ['art/far.png'], speed: 0.2, haze: '#345060', fade: 0.4 }];
    await write('hollow', hollow({ back }));
    await paintSheet((await run('hollow', '--ground')).answer);
    expect(await run<Failed>('hollow', '--ground')).toMatchObject({ code: 1, answer: { error: { message: expect.stringContaining('art/far.png') } } });
    await sharp({ create: { width: 1536, height: 864, channels: 3, background: '#88aacc' } }).png().toFile(path.join(game, 'art/far.png'));
    const { answer } = await run('hollow', '--ground'), [layer] = answer.ground!.side!.back!;
    expect(layer!.speed).toBe(0.2);
    expect(layer!.parts[0]).toMatchObject({ file: 'maps/hollow-back-1-1.webp', left: 0, top: 0, height: 720 });
    expect(layer!.parts.reduce((sum, part) => sum + part.width, 0)).toBeCloseTo(layer!.width, 3);
    // A painting that is made again shows in the place.
    await sharp({ create: { width: 1536, height: 864, channels: 3, background: '#cc6644' } }).png().toFile(path.join(game, 'art/far.png'));
    await run('hollow', '--ground');
    expect((await sharp(await readFile(path.join(game, 'maps/hollow-back-1-1.webp'))).stats()).channels[0]!.mean).toBeGreaterThan(110);
  });

  it('paints nothing while something has to be moved, and names a painting it cannot use', async () => {
    await write('hollow', hollow({ things: [{ id: 'lamp', at: [1040, 400], size: [60, 200] }] }));
    expect(await run<Failed>('hollow', '--ground')).toMatchObject({ code: 1, answer: { error: { message: expect.stringContaining('before its ground is painted') } } });
    await write('hollow', hollow());
    const { answer } = await run('hollow', '--ground');
    await sharp({ create: { width: 1248, height: 1248, channels: 3, background: '#557744' } }).png().toFile(path.join(game, answer.ground!.painting!));
    expect((await run<Failed>('hollow', '--ground')).answer.error.message).toContain('art/maps/hollow.sheet-painted.png');
  });

  it('shows the place in the app', async () => {
    await write('hollow', hollow());
    await write('broken', { side: 1 });
    const { maps } = await (await fetch(`${base}/api/projects/game/game/maps`)).json() as GameMapsResponse;
    expect(maps.map(({ id, ok }) => [id, ok])).toEqual([['broken', false], ['hollow', true]]);
    const drawing = await fetch(`${base}/api/projects/game/game/maps/hollow/drawing`);
    expect(drawing.headers.get('content-type')).toContain('image/png');
    expect((await fetch(`${base}/api/projects/game/game/maps/broken/drawing`)).status).toBe(404);
  });
});
