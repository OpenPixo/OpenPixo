import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { GAME_MAP_WORK_DIR, gameSideScale, type GameMapGroundWork, type GameMapPicture, type GameSideMap, type GameSidePictures } from '@openpixo/contracts';
import { inProject, writeWhole } from '../files.js';
import { loopPaintings } from './back.js';
import { laidFrom } from './check.js';
import { layGround, type Part } from './lay.js';
import { drawSheetGuide, readSheet, SHEET } from './sheet.js';

/** The largest texture that every phone takes. */
const PART = 2048;

/**
 * One painted sheet is enough for every place of a look, however long. The first run makes the guide to paint over,
 * and every run after that lays the place out from the painting, so moving a hill costs nothing.
 */
export async function sideGroundWork(projectDir: string, name: string, map: GameSideMap, assets: string): Promise<GameMapGroundWork> {
  // A dot cannot be in the name of a place, so its drawing never has this name.
  const look = map.look ?? name, guide = `${GAME_MAP_WORK_DIR}/${look}.sheet.png`, painting = `${GAME_MAP_WORK_DIR}/${look}.sheet-painted.png`;
  const painted = await readFile(inProject(projectDir, painting)).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  const colors = [{ color: SHEET.edge, name: 'what one walks on' }, { color: SHEET.solid, name: 'the ground below it' }, { color: SHEET.empty, name: 'empty, stays flat #ff00ff' }];
  if (!painted) {
    await writeWhole(inProject(projectDir, guide), await drawSheetGuide());
    return { status: 'paint', guide, painting, size: [SHEET.side, SHEET.side], colors, sections: { done: 0, total: 1 } };
  }
  const sheet = await readSheet(painted).catch(error => { throw new Error(`${painting} cannot be used. ${error instanceof Error ? error.message : String(error)}. Paint it again over ${guide}`); });
  const laid = layGround(map, sheet, name), files = new Map<string, Buffer>();
  const save = async (kind: string, { left, top, width, height, pixels }: Part): Promise<GameMapPicture> => {
    const file = `${name}-${kind}.webp`;
    files.set(file, await sharp(Buffer.from(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength), { raw: { width: pixels.width, height: pixels.height, channels: 4 } }).webp({ quality: 92 }).toBuffer());
    return { file: `maps/${file}`, left, top, width, height };
  };
  const all = async (kind: string, parts: readonly Part[]) => { const saved: GameMapPicture[] = []; for (const [i, part] of parts.entries()) saved.push(await save(`${kind}-${i + 1}`, part)); return saved; };
  const pictures: GameSidePictures = { of: laidFrom(map), ground: await all('ground', laid.ground), front: await all('front', laid.front) };
  if (laid.mist.length) pictures.mist = await all('mist', laid.mist);
  const moving = Object.entries(laid.ledges);
  if (moving.length) { pictures.ledges = {}; for (const [i, [id, part]] of moving.entries()) pictures.ledges[id] = await save(`ledge-${i + 1}`, part); }
  if (map.back?.length) {
    pictures.back = [];
    for (const [i, { paintings, speed, haze, fade }] of map.back.entries()) pictures.back.push({ speed, ...await behind(await Promise.all(paintings.map(file => backPainting(projectDir, file))), map, { haze, fade }, parts => all(`back-${i + 1}`, parts)) });
  }

  const dir = inProject(projectDir, assets);
  await mkdir(dir, { recursive: true });
  for (const [file, data] of files) await writeWhole(path.join(dir, file), data);
  // The file is the game's, so only what has the name of our own pictures is taken away.
  const ours = new RegExp(`^${name}-(?:ground|front|mist|ledge|back-\\d+)-\\d+\\.webp$`, 'u');
  for (const { file } of listed(map.pictures)) { const old = path.posix.basename(String(file)); if (ours.test(old) && !files.has(old)) await rm(path.join(dir, old), { force: true }); }
  return { status: 'ready', colors, sections: { done: 1, total: 1 }, side: pictures };
}

/** What an earlier run wrote, as far as somebody left it whole. */
function listed(pictures: GameSidePictures | undefined): GameMapPicture[] {
  const list = (value: unknown) => Array.isArray(value) ? value : [];
  return [...list(pictures?.ground), ...list(pictures?.front), ...list(pictures?.mist), ...Object.values(pictures?.ledges ?? {}), ...list(pictures?.back).flatMap(layer => list(layer?.parts))].filter(one => one && typeof one === 'object');
}

async function backPainting(projectDir: string, file: string): Promise<Buffer> {
  const image = await readFile(inProject(projectDir, file)).catch(() => null);
  if (!image) throw new Error(`"back" names ${file}, which is not there. Paint it first`);
  return image;
}

async function behind(paintings: Buffer[], map: GameSideMap, air: { haze?: string | undefined; fade?: number | undefined }, save: (parts: Part[]) => Promise<GameMapPicture[]>): Promise<{ width: number; parts: GameMapPicture[] }> {
  const fine = 1 / gameSideScale(map), { width, height, data } = await loopPaintings(paintings, Math.round(map.view[1] * fine), air), parts: Part[] = [];
  for (let from = 0; from < width; from += PART) {
    const wide = Math.min(PART, width - from), piece = new Uint8ClampedArray(wide * height * 4);
    for (let y = 0; y < height; y++) piece.set(data.subarray((y * width + from) * 4, (y * width + from + wide) * 4), y * wide * 4);
    parts.push({ left: from / fine, top: 0, width: wide / fine, height: map.view[1], pixels: { width: wide, height, data: piece } });
  }
  return { width: width / fine, parts: await save(parts) };
}
