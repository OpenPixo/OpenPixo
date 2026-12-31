import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameEffect, GameEffectResult } from '@openpixo/contracts';
import { runGameEffectCli } from '../../../src/game/effects/effect-cli.js';
import { registerGameEffectRoutes } from '../../../src/routes/game-effects.js';
import type { RegisterGameMapRoutesDeps } from '../../../src/routes/game-map.js';
import { CHAT_TOOL_ENDPOINTS } from '../../../src/tool-tokens.js';

const app = express(), server = app.listen(0, '127.0.0.1');
let base: string, root: string, game: string;
beforeAll(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  root = await mkdtemp(path.join(tmpdir(), 'pixo-effects-'));
  game = path.join(root, 'game');
  app.get('/api/projects/:id/game/verify/context', (_req, res) => { res.json({ projectDir: game }); });
  registerGameEffectRoutes(app, { sdkDir: path.resolve(import.meta.dirname, '../../../../../game-sdk'), paths: { PROJECTS_DIR: root }, db: { prepare: () => ({ get: () => ({ id: 'game', name: 'Game' }) }) },
    authorizeProjectRequest: async () => true, authorizeProjectToolRequest: async () => true,
    http: { requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(), isLocalSameOrigin: () => true, resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) => res.status(status).json({ error: { code, message } }) } } as unknown as RegisterGameMapRoutesDeps);
});
afterAll(async () => { await new Promise(done => server.close(done)); await rm(root, { recursive: true, force: true }); });
beforeEach(async () => {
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
  it('starts an effect from a setup, with the player and the light nobody has to paint', async () => {
    const { answer, code } = await run('add', 'heavy-hit', '--as', 'slam');
    expect(answer.error).toBeUndefined();
    expect(code).toBe(0);
    expect(answer).toMatchObject({ written: ['effects/slam.json'], effects: [{ name: 'slam', ok: true }], player: { file: 'effects/pixo_effects.gd', state: 'installed' } });
    expect(answer.effects[0]!.missing.find(({ part }) => part === 'flash')?.paint).toContain('burst');
    expect(answer.effects[0]!.missing.map(({ part }) => part)).not.toContain('glow');
    expect((await sharp(inGame('effects/art/glow.png')).metadata()).hasAlpha).toBe(true);
    // A second one of the same name would take away what somebody has changed.
    expect((await run('add', 'explosion', '--as', 'slam')).answer.error?.message).toContain('is there already');
    expect((await run()).answer).toMatchObject({ setups: ['explosion', 'heavy-hit', 'projectile'], effects: [{ name: 'slam' }], player: { state: 'current' } });
  });

  it('brings the hit of a shot along, and draws the shot flying into it', async () => {
    expect((await run('add', 'projectile', '--as', 'bolt')).answer.written).toEqual(['effects/bolt.json', 'effects/bolt-hit.json']);
    const { answer, code } = await run('bolt', '--from', '100,100', '--at', '700,300', '--speed', '1200', '--then', 'bolt-hit');
    expect(code).toBe(0);
    expect(answer.effects[0]!.drawing).toBe('art/effects/bolt.jpg');
    expect(answer.effects[0]!.size![0]).toBeGreaterThan(600);
    expect(answer.effects[0]!.seconds).toBeGreaterThan(0.6);
  });

  it('draws over a picture of the game, at the spot in that picture', async () => {
    await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#203040' } }).png().toFile(inGame('shot.png'));
    await run('add', 'explosion');
    const { answer } = await run('explosion', '--over', 'shot.png', '--at', '300,500'), sheet = sharp(inGame(answer.effects[0]!.drawing!));
    const { data, info } = await sheet.raw().toBuffer({ resolveWithObject: true });
    // The first tile is bright in the middle, where the flash is, and shows the game at its border.
    const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    expect(Math.max(...at(8, 8))).toBeLessThan(110);
    let brightest = 0;
    for (let y = 60; y < 230; y += 4) for (let x = 60; x < 330; x += 4) brightest = Math.max(brightest, Math.min(...at(x, y)));
    expect(brightest).toBeGreaterThan(200);
    expect((await run('explosion', '--zoom', '2')).answer.error?.message).toContain('--over');
  });

  it('says what is wrong with a file instead of drawing it', async () => {
    await run('add', 'explosion');
    const effect = JSON.parse(await readFile(inGame('effects/explosion.json'), 'utf8')) as GameEffect;
    effect.layers[0]!.colour = 'red';
    effect.layers[1]!.grow = [[0.5, 1], [0.2, 0]];
    await writeFile(inGame('effects/explosion.json'), JSON.stringify(effect));
    const { answer, code } = await run('explosion');
    expect(code).toBe(1);
    expect(answer.effects[0]).toMatchObject({ ok: false, faults: ['Layer 1 (light in the air): "colour" is not known', expect.stringContaining('"grow"')] });
    expect(answer.effects[0]!.drawing).toBeUndefined();
    expect((await run('nowhere')).answer.error?.message).toContain('game effect add');
  });

  it('cuts light off its black and leaves solid parts whole, no larger than they are drawn', async () => {
    await run('add', 'explosion');
    // Two cells: a round light with a dim rim, and an empty one that is skipped.
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="1200" height="600"/><circle cx="300" cy="300" r="200" fill="#802000"/><circle cx="300" cy="300" r="90" fill="#ffffff"/></svg>')).png().toFile(inGame('light.png'));
    expect((await run('cut', 'light.png', '--grid', '2x1', '--names', 'spark,-', '--light')).answer.written).toEqual(['effects/art/spark.png']);
    const { data, info } = await sharp(inGame('effects/art/spark.png')).raw().toBuffer({ resolveWithObject: true }), at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
    // Sparks are drawn up to 44 pixels wide.
    expect([info.width, info.height]).toEqual([88, 88]);
    expect(at(44, 44)).toEqual([255, 255, 255, 255]);
    expect(at(44, 8)[0]).toBeGreaterThan(245);
    expect(at(44, 8)[3]).toBeGreaterThan(110);
    expect(at(44, 8)[3]).toBeLessThan(135);
    expect(at(1, 1)[3]).toBe(0);
    expect((await run('cut', 'light.png', '--grid', '2x1', '--names', 'bit1')).answer.error?.message).toContain('--light');
    await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect x="40" y="60" width="90" height="50" fill="#805030"/><rect x="250" y="20" width="150" height="90" fill="#805030"/></svg>')).png().toFile(inGame('solid.png'));
    const { answer } = await run('cut', 'solid.png', '--grid', '2x1', '--names', 'bit1,wing');
    expect(await sharp(inGame('effects/art/bit1.png')).metadata()).toMatchObject({ width: 80, height: 44 });
    expect(answer.notes).toEqual([expect.stringContaining('wing: runs into'), expect.stringContaining('No effect uses wing')]);
  });

  it('is open to an agent inside a run', () => { expect(CHAT_TOOL_ENDPOINTS).toContain('/api/projects/:id/game/effects/kit'); });
});
