import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameEffect, GameEffectDrawing, GameEffectDrawRequest, GameEffectResult } from '@openpixo/contracts';
import { drawEffect as draw } from '../../../src/game/effects/draw.js';
import { runGameEffectCli } from '../../../src/game/effects/effect-cli.js';
import { registerGameEffectRoutes } from '../../../src/routes/game-effects.js';
import type { RegisterGameMapRoutesDeps } from '../../../src/routes/game-map.js';
import { CHAT_TOOL_ENDPOINTS } from '../../../src/tool-tokens.js';

// Its browser is left out. What it is asked for is what the command decides.
vi.mock('../../../src/game/effects/draw.js', () => ({ drawEffect: vi.fn(async (_script: string, request: GameEffectDrawRequest) => { asked = request; return drawn; }) }));
let asked: GameEffectDrawRequest | undefined, drawn: GameEffectDrawing | null;
const app = express(), server = app.listen(0, '127.0.0.1');
let base: string, root: string, game: string;
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-effects-'));
  game = path.join(root, 'game');
  app.use(express.json({ limit: '4mb' }));
  app.get('/api/projects/:id/game/verify/context', (_req, res) => { res.json({ projectDir: game }); });
  registerGameEffectRoutes(app, { sdkDir: path.resolve(import.meta.dirname, '../../../../../game-sdk'), paths: { PROJECTS_DIR: root }, db: { prepare: () => ({ get: () => ({ id: 'game', name: 'Game' }) }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameMapRoutesDeps);
});
afterAll(async () => { await new Promise(done => server.close(done)); await rm(root, { recursive: true, force: true }); });
beforeEach(async () => {
  asked = undefined;
  drawn = { image: Buffer.from('a picture').toString('base64'), seconds: 1.2, most: 40, size: [300, 200] };
  await rm(game, { recursive: true, force: true });
  await mkdir(game, { recursive: true });
  await writeFile(path.join(game, 'project.godot'), 'config_version=5\n');
});
type Answer = GameEffectResult & { error?: { message: string } };
async function run(...args: string[]): Promise<{ answer: Answer; code: number }> {
  let text = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { text += String(chunk); return true; }), before = process.exitCode;
  process.exitCode = 0;
  try { await runGameEffectCli(['effect', ...args, '--project', 'game', '--daemon-url', base, '--json']); return { answer: JSON.parse(text) as Answer, code: Number(process.exitCode) }; } finally { out.mockRestore(); process.exitCode = before; }
}
const inGame = (file: string) => path.join(game, ...file.split('/'));

describe('pixo game effect', () => {
  it('starts an effect from a setup, with the player and the noise that Godot reads', async () => {
    const { answer, code } = await run('add', 'heavy-hit', '--as', 'slam');
    expect(answer.error).toBeUndefined();
    expect(code).toBe(0);
    expect(answer).toMatchObject({ written: ['effects/slam.json'], effects: [{ name: 'slam', ok: true, missing: [] }], player: { file: 'effects/pixo_effects.gd', state: 'installed' } });
    expect(await sharp(inGame('effects/pixo_effects_noise.png')).metadata()).toMatchObject({ width: 256, height: 256, channels: 3 });
    // A second one of the same name would take away what somebody has changed.
    expect((await run('add', 'explosion', '--as', 'slam')).answer.error?.message).toContain('is there already');
    const { answer: all } = await run();
    expect(all).toMatchObject({ effects: [{ name: 'slam' }], player: { state: 'current' } });
    expect(all.setups).toEqual(expect.arrayContaining(['explosion', 'projectile', 'swing', 'heal']));
    expect(all.setups).not.toContain('projectile-hit');
    expect((await run('add', 'swing', '--as', 'claw')).answer.written).toEqual(['effects/claw.json', 'effects/claw-hit.json']);
  });

  it('brings the hit of a shot along, and shows the shot flying into it', async () => {
    expect((await run('add', 'projectile', '--as', 'bolt')).answer.written).toEqual(['effects/bolt.json', 'effects/bolt-hit.json']);
    const { answer, code } = await run('bolt', '--from', '100,100', '--at', '700,300', '--speed', '1200', '--then', 'bolt-hit');
    expect(code).toBe(0);
    expect(asked).toMatchObject({ from: [100, 100], at: [700, 300], speed: 1200, effect: { layers: expect.any(Array) }, then: { layers: expect.any(Array) } });
    expect(answer.effects[0]).toMatchObject({ drawing: 'art/effects/bolt.jpg', seconds: 1.2, most: 40 });
    expect(await readFile(inGame('art/effects/bolt.jpg'), 'utf8')).toBe('a picture');
    drawn = null;
    expect((await run('bolt')).answer).toMatchObject({ effects: [{ ok: true }], notes: [expect.stringContaining('Edge')] });
  });

  it('sends a picture of the game along, with the spot in pixels of the game', async () => {
    await sharp({ create: { width: 2560, height: 1440, channels: 3, background: '#203040' } }).png().toFile(inGame('shot.png'));
    await run('add', 'explosion');
    await run('explosion', '--over', 'shot.png', '--at', '600,1000', '--zoom', '2');
    expect(asked).toMatchObject({ at: [300, 500], over: { width: 1280, height: 720 } });
    expect((await sharp(Buffer.from(asked!.over!.image, 'base64')).metadata()).width).toBe(1600);
    expect((await run('explosion', '--zoom', '2')).answer.error?.message).toContain('--over');
  });

  it('says what is wrong with a file instead of drawing it', async () => {
    await run('add', 'explosion');
    const effect = JSON.parse(await readFile(inGame('effects/explosion.json'), 'utf8')) as GameEffect, [first, second, third] = effect.layers;
    first!.tint = 'red';
    second!.grow = [[0.5, 1], [0.2, 0]];
    third!.look = 'thunder';
    third!.colour = 'reddish';
    await writeFile(inGame('effects/explosion.json'), JSON.stringify(effect));
    const { answer, code } = await run('explosion');
    expect(code).toBe(1);
    expect(answer.effects[0]).toMatchObject({ ok: false, faults: [`Layer 1 (${first!.name}): "tint" is not known`, expect.stringContaining('"grow"'), expect.stringContaining('"look" is one of soft, ring'), expect.stringContaining('"colour" is a name')] });
    expect(answer.effects[0]!.drawing).toBeUndefined();
    expect((await run('nowhere')).answer.error?.message).toContain('game effect add');
  });

  it('cuts light off its black and leaves solid parts whole, no larger than they are drawn', async () => {
    await mkdir(inGame('effects'), { recursive: true });
    await writeFile(inGame('effects/leaves.json'), JSON.stringify({ layers: [{ look: 'art', art: ['spark', 'bit1'], size: [20, 40], grow: [[0, 1], [1, 1.1]] }] }));
    expect((await run('leaves')).answer.effects[0]!.missing).toEqual(['spark', 'bit1']);
    // Two cells: a round light with a dim rim, and an empty one that is skipped.
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600"/><circle cx="300" cy="300" r="200" fill="#802000"/><circle cx="300" cy="300" r="90" fill="#ffffff"/></svg>')).png().toFile(inGame('light.png'));
    expect((await run('cut', 'light.png', '--grid', '2x1', '--names', 'spark,-', '--light')).answer.written).toEqual(['effects/art/spark.png']);
    const { data, info } = await sharp(inGame('effects/art/spark.png')).raw().toBuffer({ resolveWithObject: true }), at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
    // Drawn up to 44 pixels wide.
    expect([info.width, info.height]).toEqual([88, 88]);
    expect(at(44, 44)).toEqual([255, 255, 255, 255]);
    expect(at(44, 8)[0]).toBeGreaterThan(245);
    expect(at(44, 8)[3]).toBeGreaterThan(110);
    expect(at(44, 8)[3]).toBeLessThan(135);
    expect(at(1, 1)[3]).toBe(0);
    expect((await run('cut', 'light.png', '--grid', '2x1', '--names', 'bit1')).answer.error?.message).toContain('--light');
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect x="40" y="60" width="90" height="50" fill="#805030"/><rect x="250" y="20" width="150" height="90" fill="#805030"/></svg>')).png().toFile(inGame('solid.png'));
    const { answer } = await run('cut', 'solid.png', '--grid', '2x1', '--names', 'bit1,wing');
    expect(await sharp(inGame('effects/art/bit1.png')).metadata()).toMatchObject({ width: 88, height: 49 });
    expect(answer.notes).toEqual([expect.stringContaining('wing: runs into'), expect.stringContaining('No effect uses wing')]);
  });

  it('is open to an agent inside a run', () => { expect(CHAT_TOOL_ENDPOINTS).toEqual(expect.arrayContaining(['/api/projects/:id/game/effects/kit', '/api/projects/:id/game/effects/draw'])); });

  /** `PIXO_TEST_BROWSER=1` where Edge or Chrome is installed. */
  it.runIf(process.env.PIXO_TEST_BROWSER)('really draws it: a flash in the middle, the game around it', { timeout: 60_000 }, async () => {
    const { drawEffect } = await vi.importActual<typeof import('../../../src/game/effects/draw.js')>('../../../src/game/effects/draw.js');
    vi.mocked(draw).mockImplementationOnce(drawEffect);
    await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#203040' } }).png().toFile(inGame('shot.png'));
    await run('add', 'explosion');
    const { answer } = await run('explosion', '--over', 'shot.png', '--at', '640,400'), { data, info } = await sharp(inGame(answer.effects[0]!.drawing!)).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    expect(Math.max(...at(8, 8))).toBeLessThan(110);
    let brightest = 0;
    for (let y = 60; y < 230; y += 4) for (let x = 60; x < 330; x += 4) brightest = Math.max(brightest, Math.min(...at(x, y)));
    expect(brightest).toBeGreaterThan(200);
  });
});
