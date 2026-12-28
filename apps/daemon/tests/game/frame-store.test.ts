import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { GAME_CLOSEUP_SIZE } from '@openpixo/contracts';
import { GAME_FRAME_MAX_WIDTH, gameCompareViewport, pruneGameVerifyArtifacts, saveGameBurst, saveGameCloseups, saveGameComparison, saveGameFrame, saveGamePlaytestOverview } from '../../src/game/frame-store.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'pixo-frames-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** Smooth shapes with fine grain compress like painted game art, not like a flat test colour. */
async function paintedPng(width = 1280, height = 720): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * 3);
  let seed = 7;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3, u = x / width, v = y / height;
    for (let c = 0; c < 3; c++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const shade = 128 + 90 * Math.sin(u * (7 + c) + v * 5) * Math.cos(v * (4 + c) - u * 3);
      pixels[i + c] = Math.max(0, Math.min(255, Math.round(shade + (seed % 17) - 8)));
    }
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

it('keeps a frame it cannot re-encode as the PNG it came as', async () => {
  // Valid PNG header and size, but image data a decoder rejects.
  const broken = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1sAAAAASUVORK5CYII=', 'base64');
  const shot = await saveGameFrame(dir, broken);
  expect(shot).toEqual({ ref: shot.ref, width: 1, height: 1, path: path.join(dir, `${shot.ref}.png`) });
  expect(await readFile(shot.path!)).toEqual(broken);
});

it('saves a playtest frame as a JPEG far smaller than the PNG the capture host sent', async () => {
  const png = await paintedPng();
  const shot = await saveGameFrame(dir, png);
  const bytes = await readFile(shot.path!);
  expect(shot.path).toBe(path.join(dir, `${shot.ref}.jpg`));
  expect(bytes.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  expect({ width: shot.width, height: shot.height }).toEqual({ width: 1280, height: 720 });
  expect(bytes.length).toBeLessThan(png.length / 3);
});

it('stores a playtest frame that came as a JPEG, and refuses bytes that only start like one', async () => {
  const jpeg = await sharp(await paintedPng()).jpeg({ quality: 90 }).toBuffer();
  const shot = await saveGameFrame(dir, jpeg);
  expect(shot).toEqual({ ref: shot.ref, width: 1280, height: 720, path: path.join(dir, `${shot.ref}.jpg`) });
  expect((await readFile(shot.path!)).length).toBeLessThan(jpeg.length);
  await expect(saveGameFrame(dir, Buffer.concat([Buffer.from('ffd8ff', 'hex'), Buffer.alloc(40)]))).rejects.toThrow(/Invalid screenshot/);
  expect(await readdir(dir)).toEqual([`${shot.ref}.jpg`]);
});

it('scales a high-DPI capture down to the 1280 px game viewport', async () => {
  const shot = await saveGameFrame(dir, await paintedPng(2560, 1440));
  expect({ width: shot.width, height: shot.height }).toEqual({ width: GAME_FRAME_MAX_WIDTH, height: 720 });
  expect(await sharp(shot.path!).metadata()).toMatchObject({ width: 1280, height: 720, format: 'jpeg' });
});

it('draws every frame of a playtest into one overview image', async () => {
  const frames = [];
  for (let i = 0; i < 12; i++) frames.push({ ...await saveGameFrame(dir, await paintedPng()), atMs: i * 500, ...(i === 3 ? { label: 'after-jump' } : {}) });
  const overview = await saveGamePlaytestOverview(dir, frames);
  const meta = await sharp(overview!.path!).metadata();
  const frameBytes = (await Promise.all(frames.map(frame => stat(frame.path!)))).reduce((sum, info) => sum + info.size, 0);
  expect(meta).toMatchObject({ format: 'jpeg', width: overview!.width, height: overview!.height });
  expect(overview!.width).toBeLessThanOrEqual(1300);
  expect((await stat(overview!.path!)).size).toBeLessThan(frameBytes / 4);
});

it('makes a lone frame fill the overview instead of shrinking it to a tile', async () => {
  const frame = { ...await saveGameFrame(dir, await paintedPng()), atMs: 0 };
  const overview = await saveGamePlaytestOverview(dir, [frame]);
  expect(overview!.width).toBeGreaterThanOrEqual(1280);
  expect(await saveGamePlaytestOverview(dir, [])).toBeNull();
});

it('writes a note under the overview without shrinking its tiles', async () => {
  const frame = { ...await saveGameFrame(dir, await paintedPng()), atMs: 0 };
  const plain = await saveGamePlaytestOverview(dir, [frame, frame]), noted = await saveGamePlaytestOverview(dir, [frame, frame], 'About 25 s apart');
  expect(noted!.width).toBe(plain!.width);
  expect(noted!.height).toBeGreaterThan(plain!.height);
});

/** A still room with one bright thing that moves a little from picture to picture. */
const moving = (index: number, width = 1280, height = 720) => sharp({ create: { width, height, channels: 3, background: '#203040' } })
  .composite([{ input: { create: { width: 40, height: 40, channels: 3, background: '#ffe000' } }, left: Math.round(width * 0.7) + index * 4, top: Math.round(height * 0.65) }]).png().toBuffer();
const film = async (width?: number, height?: number) => Promise.all(Array.from({ length: 12 }, async (_, index) => ({ atMs: 5000 + index * 100, image: await moving(index, width, height) })));
/** How much of the first picture of a sheet is the bright thing. */
const seen = async (file: string) => {
  const { data, info } = await sharp(file).extract({ left: 4, top: 4, width: 514, height: 280 }).raw().toBuffer({ resolveWithObject: true });
  let bright = 0;
  for (let i = 0; i < data.length; i += info.channels) if (data[i]! > 180 && data[i + 1]! > 160 && data[i + 2]! < 110) bright++;
  return bright / (info.width * info.height);
};

it('puts a burst on one sheet, cut to where something moves', async () => {
  const pictures = await film(), sheet = await saveGameBurst(dir, { burst: 'swing' }, pictures);
  expect(await sharp(sheet!.path!).metadata()).toMatchObject({ format: 'jpeg', width: sheet!.width, height: sheet!.height });
  // Three across and four down, each tile wide enough to see a fighter in.
  expect(sheet!.width).toBe(1560);
  expect(sheet!.height).toBeGreaterThan(1200);
  expect(await seen(sheet!.path!)).toBeGreaterThan(0.005);
  // What moves stands near the middle of the cut, not at its edge.
  const { data, info } = await sharp(sheet!.path!).extract({ left: 4 + 100, top: 4 + 60, width: 314, height: 160 }).raw().toBuffer({ resolveWithObject: true });
  expect(Array.from({ length: info.width * info.height }, (_, i) => data[i * info.channels]! > 180).filter(Boolean).length).toBeGreaterThan(300);
  const whole = await saveGameBurst(dir, { burst: 'swing', zoom: 1 }, pictures), closer = await saveGameBurst(dir, { burst: 'swing', zoom: 4 }, pictures);
  expect(await seen(closer!.path!)).toBeGreaterThan(3 * await seen(sheet!.path!));
  expect(await seen(sheet!.path!)).toBeGreaterThan(3 * await seen(whole!.path!));
});

it('cuts a burst where it was told to, in the coordinates of the window or of the picture', async () => {
  const pictures = await film(2560, 1440);
  const asked = async (around: [number, number], viewport?: { width: number; height: number }) => seen((await saveGameBurst(dir, { burst: 'swing', around, zoom: 4 }, pictures, viewport))!.path!);
  expect(await asked([916, 488], { width: 1280, height: 720 })).toBeGreaterThan(0);
  expect(await asked([1832, 976])).toBeGreaterThan(0);
  expect(await asked([100, 100], { width: 1280, height: 720 })).toBe(0);
  // A place in the corner keeps the cut inside the picture, and a burst nobody filmed gives no sheet.
  expect(await asked([2559, 1439])).toBe(0);
  expect(await saveGameBurst(dir, { burst: 'none' }, [])).toBeNull();
});

/** One flat colour with a mark of another where both pictures should show it. */
const marked = (width: number, height: number, colour: string, mark: string) => sharp({ create: { width, height, channels: 3, background: colour } })
  .composite([{ input: { create: { width: Math.round(width / 10), height: Math.round(height / 10), channels: 3, background: mark } }, left: Math.round(width * 0.7), top: Math.round(height * 0.7) }]).png().toBuffer();

it('cuts the same spots out of the target and the screenshot at the screenshot\'s own size', async () => {
  const target = path.join(dir, 'target.png');
  await writeFile(target, await marked(800, 450, '#204060', '#ff0000'));
  const drawing = { width: 1600, height: 900, items: [{ kind: 'text' as const, name: 'Go <now>', box: [0.7, 0.7, 0.1, 0.1] as [number, number, number, number], scale: [1, 1] as [number, number], size: 40 }] };
  const shot = await saveGameCloseups(dir, target, await marked(1600, 900, '#206040', '#00ff00'), drawing);
  const image = sharp(shot!.path!), { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([shot!.width, shot!.height]);
  expect(info.width).toBeGreaterThan(2 * GAME_CLOSEUP_SIZE.width);
  expect(info.width).toBeLessThan(2 * GAME_CLOSEUP_SIZE.width + 40);
  // The middle of each half is the mark: red in the target, green in the game.
  const at = (x: number) => { const i = (Math.round(info.height / 2 + 9) * info.width + Math.round(x)) * info.channels; return [data[i]!, data[i + 1]!, data[i + 2]!].map(value => value > 128); };
  expect(at(GAME_CLOSEUP_SIZE.width / 2)).toEqual([true, false, false]);
  expect(at(GAME_CLOSEUP_SIZE.width * 1.5 + 8)).toEqual([false, true, false]);
});

it('covers a screen it could not measure in six places, and a tiny one without failing', async () => {
  const target = path.join(dir, 'target.png');
  await writeFile(target, await marked(1600, 900, '#204060', '#ff0000'));
  const large = await saveGameCloseups(dir, target, await marked(1280, 720, '#206040', '#00ff00'), null);
  expect(large!.width).toBeLessThanOrEqual(1600);
  expect(large!.height).toBeGreaterThan(3 * GAME_CLOSEUP_SIZE.height);
  expect(await saveGameCloseups(dir, target, await marked(20, 20, '#206040', '#00ff00'), null)).toMatchObject({ ref: expect.any(String) });
});

it('captures a screen at the size of the picture it is compared with, when a game is played in that shape', async () => {
  const size = async (width: number, height: number) => { const file = path.join(dir, `${width}x${height}.png`); await writeFile(file, await marked(width, height, '#204060', '#ff0000')); return gameCompareViewport(file); };
  expect(await size(1600, 900)).toEqual({ width: 1600, height: 900 });
  expect(await size(3840, 2160)).toEqual({ width: 1920, height: 1080 });
  expect(await size(90, 160)).toEqual({ width: 720, height: 1280 });
  expect(await size(1536, 1024)).toBeUndefined();
  expect(await size(2000, 200)).toBeUndefined();
});

async function record(name: string, refs: { logRef: string; shots: string[]; overview?: string }, ageMs: number, now: number) {
  const result = { status: 'passed', steps: [{ name: 'run', logRef: refs.logRef }], screenshots: refs.shots.map(ref => ({ ref })),
    ...(refs.overview ? { playtest: { frames: refs.shots.map(ref => ({ ref })), overview: { ref: refs.overview } } } : {}) };
  const file = path.join(dir, name);
  await writeFile(file, JSON.stringify(result));
  await utimes(file, (now - ageMs) / 1000, (now - ageMs) / 1000);
  for (const [ref, ext] of [[refs.logRef, 'log'], ...refs.shots.map(ref => [ref, 'jpg']), ...(refs.overview ? [[refs.overview, 'jpg']] : [])] as const) {
    const artifact = path.join(dir, `${ref}.${ext}`);
    await writeFile(artifact, 'x');
    await utimes(artifact, (now - ageMs) / 1000, (now - ageMs) / 1000);
  }
  return result;
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('keeps the newest playtests and deletes older frames, logs and records from disk', async () => {
  const now = Date.now(), day = 24 * 3600_000;
  for (let i = 0; i < 14; i++) await record(`${uuid(100 + i)}.json`, { logRef: uuid(200 + i), shots: [uuid(300 + i)], overview: uuid(400 + i) }, (14 - i) * day, now);
  // The UI reads these pointers, so whatever they name survives however old it is.
  const pinned = await record('latest.json', { logRef: uuid(500), shots: [uuid(501)] }, 30 * day, now);
  const screen = await record(`screen-${'ab'.repeat(16)}.json`, { logRef: uuid(510), shots: [uuid(511)] }, 30 * day, now);
  await writeFile(path.join(dir, `${uuid(600)}.png`), 'old orphan');
  await utimes(path.join(dir, `${uuid(600)}.png`), (now - day) / 1000, (now - day) / 1000);
  await writeFile(path.join(dir, `${uuid(601)}.jpg`), 'frame of a playtest still running');

  const removed = await pruneGameVerifyArtifacts(dir, { keep: 10, now });

  const left = new Set(await readdir(dir));
  for (let i = 0; i < 4; i++) for (const name of [`${uuid(100 + i)}.json`, `${uuid(200 + i)}.log`, `${uuid(300 + i)}.jpg`, `${uuid(400 + i)}.jpg`]) expect(left.has(name)).toBe(false);
  for (let i = 4; i < 14; i++) for (const name of [`${uuid(100 + i)}.json`, `${uuid(200 + i)}.log`, `${uuid(300 + i)}.jpg`, `${uuid(400 + i)}.jpg`]) expect(left.has(name)).toBe(true);
  expect(left.has('latest.json') && left.has(`${pinned.steps[0]!.logRef}.log`) && left.has(`${uuid(501)}.jpg`)).toBe(true);
  // So does the last comparison of each screen with its picture.
  expect(left.has(`screen-${'ab'.repeat(16)}.json`) && left.has(`${screen.steps[0]!.logRef}.log`) && left.has(`${uuid(511)}.jpg`)).toBe(true);
  expect(left.has(`${uuid(600)}.png`)).toBe(false);
  expect(left.has(`${uuid(601)}.jpg`)).toBe(true);
  expect(removed).toBe(17);
});

it('leaves files alone when it cannot read a record', async () => {
  const now = Date.now();
  await writeFile(path.join(dir, `${uuid(1)}.json`), '{not json');
  await writeFile(path.join(dir, `${uuid(2)}.jpg`), 'x');
  await utimes(path.join(dir, `${uuid(2)}.jpg`), (now - 7 * 24 * 3600_000) / 1000, (now - 7 * 24 * 3600_000) / 1000);
  expect(await pruneGameVerifyArtifacts(dir, { keep: 10, now })).toBe(0);
  expect((await readdir(dir)).sort()).toEqual([`${uuid(1)}.json`, `${uuid(2)}.jpg`]);
});

// 堕天, 2026-12-29: builder and checker both looked at the pair with its item box and missed three lines of it.
it('asks under a comparison for what the picture has before anyone judges the two', async () => {
  const target = path.join(dir, 'target.png');
  const flat = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#203040' } }).png().toBuffer();
  await writeFile(target, await flat(1280, 720));
  const wide = await saveGameComparison(dir, target, 'concept/bag.png', await saveGameFrame(dir, await flat(1280, 720)));
  const footer = async (shot: { path?: string; width: number; height: number }) => {
    const { data } = await sharp(shot.path!).extract({ left: 0, top: shot.height - 22, width: Math.min(700, shot.width), height: 20 }).raw().toBuffer({ resolveWithObject: true });
    let yellow = 0; for (let i = 0; i < data.length; i += 3) if (data[i]! > 180 && data[i + 1]! > 140 && data[i + 2]! < 170) yellow++;
    return yellow;
  };
  expect(await footer(wide)).toBeGreaterThan(200);
  // A tiny pair has no room for the line.
  await writeFile(target, await flat(160, 90));
  expect(await footer(await saveGameComparison(dir, target, 'concept/icon.png', await saveGameFrame(dir, await flat(160, 90))))).toBe(0);
});
