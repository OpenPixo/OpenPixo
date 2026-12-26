import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { writeRgb } from '../../../src/game/picture/images.js';
import { peel } from '../../../src/game/picture/peel.js';
import { missingPictureParts } from '../../../src/game/picture/presence.js';
import { saveScene } from '../../../src/game/picture/save.js';
import { findCutScreen, recordCutScreen } from '../../../src/game/picture/screen.js';
import { auditVisualScreen } from '../../../src/game/visual-check.js';
import { BUTTON, COINS, draw, H, HERO, list, saved, source, W } from './painted.js';

let game: string, picture: string;
const inventory = async () => JSON.parse(await readFile(path.join(game, 'src/visuals.json'), 'utf8'));
beforeAll(async () => {
  game = await mkdtemp(path.join(tmpdir(), 'pixo-cut-'));
  picture = path.join(game, 'art/target/level.png');
  for (const dir of ['src', 'art/target']) await mkdir(path.join(game, dir), { recursive: true });
  await writeRgb(picture, saved.plate0!);
  await saveScene(path.join(game, 'public/assets/picture/level'), await peel(list, source));
});
afterAll(() => rm(game, { recursive: true, force: true }));
const shot = async (shapes: Parameters<typeof draw>[0], width = W, height = H) => {
  const file = path.join(game, 'shot.png');
  await writeRgb(file, draw(shapes));
  const page = sharp(await readFile(file));
  return width === W ? page.png().toBuffer() : page.extend({ left: (width - W) / 2, right: (width - W) / 2, top: (height - H) / 2, bottom: (height - H) / 2, background: '#123' }).png().toBuffer();
};
const missing = async (captured: Buffer) => (await missingPictureParts((await findCutScreen(game, list.picture))!, picture, captured)).map(fault => fault.name);

describe('a screen built from its cut picture', () => {
  it('finds the cut by its picture, however the path is written', async () => {
    expect((await findCutScreen(game, './art/target/level.png'))?.scene.name).toBe('level');
    expect(await findCutScreen(game, 'art/target/other.png')).toBeNull();
  });

  it('misses nothing on the screen itself, in another window, or with other live numbers', async () => {
    expect(await missing(await shot([HERO, ...COINS, BUTTON]))).toEqual([]);
    expect(await missing(await shot([HERO, ...COINS, BUTTON], W + 160, H))).toEqual([]);
  });

  it('names what is gone and what looks different', async () => {
    expect(await missing(await shot([HERO, COINS[1]!, BUTTON]))).toEqual(['coin2']);
    const dimmed = await sharp(await shot([HERO, ...COINS, BUTTON])).modulate({ brightness: 0.45 }).png().toBuffer();
    expect((await missing(dimmed)).sort()).toEqual(['coin1', 'coin2', 'fire', 'hero']);
  });

  it('takes the place of the drafted components of that target and leaves other screens alone', async () => {
    const bag = { id: 'bag', target: 'concept/bag.png', components: [{ id: 'panel' }] };
    await writeFile(path.join(game, 'src/visuals.json'), JSON.stringify({ version: 1, width: 1280, height: 720, screens: [{ id: 'play', target: list.picture, components: [{ id: 'hud' }] }, bag] }));
    await recordCutScreen(game, 'level', list.picture);
    expect((await inventory()).screens).toEqual([{ id: 'level', target: list.picture, picture: 'level' }, bag]);
    await recordCutScreen(game, 'win', 'concept/win.png');
    await recordCutScreen(game, 'level', list.picture);
    expect((await inventory()).screens.map((screen: { id: string }) => screen.id)).toEqual(['level', 'bag', 'win']);
  });

  it('is accepted as the first screen, notices a changed cut, and says when a file is gone', async () => {
    const probe = JSON.stringify({ screen: 'level', visible: ['hero', 'coin1'], issues: [] }), audit = () => auditVisualScreen(game, probe, undefined, list.picture), backdrop = path.join(game, 'public/assets/picture/level/backdrop.png');
    const before = await audit();
    expect(before).toMatchObject({ screen: 'level', target: list.picture, issues: [] });
    expect((await audit())?.revision).toBe(before?.revision);
    await sharp({ create: { width: W, height: H, channels: 3, background: '#fff' } }).png().toFile(backdrop);
    expect((await audit())?.revision).not.toBe(before?.revision);
    await rm(backdrop);
    expect((await audit())?.issues).toEqual([expect.stringMatching(/pixo game picture level/)]);
  });
});
