import { createHash } from 'node:crypto';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { ASSET_REPAINT_DIR } from '@openpixo/contracts';
import sharp from 'sharp';
import type { Size, Sprite } from '../../game/picture/raster.js';

const PICTURE = /\.(?:png|webp|jpe?g)$/iu;
const slashed = (file: string) => file.split(path.sep).join('/');
export const hashOf = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex').slice(0, 16);

/** `*` and `?` in names, for shells that pass them on as they are. */
async function matching(root: string, pattern: string): Promise<string[]> {
  let found = [path.parse(path.resolve(root, pattern)).root];
  for (const name of path.resolve(root, pattern).slice(found[0]!.length).split(path.sep).filter(Boolean)) {
    if (!/[*?]/u.test(name)) { found = found.map(dir => path.join(dir, name)); continue; }
    const like = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 'iu');
    found = (await Promise.all(found.map(async dir => (await readdir(dir).catch(() => [])).filter(one => like.test(one) && !one.startsWith('.')).map(one => path.join(dir, one))))).flat();
  }
  return found;
}

/** The pictures that are meant, relative to the project and in the order of their numbers. Names count from the project, or from the folder the command runs in. */
export async function findPictures(projectDir: string, names: string[], cwd = process.cwd()): Promise<string[]> {
  const root = await realpath(projectDir), found = new Set<string>();
  for (const name of names) {
    let here: string[] = [];
    for (const from of new Set([root, cwd])) {
      for (const file of await matching(from, name)) {
        const info = await stat(file).catch(() => null);
        if (info?.isFile()) here.push(file);
        else if (info) here.push(...(await readdir(file)).filter(one => PICTURE.test(one)).map(one => path.join(file, one)));
      }
      if (here.length) break;
    }
    here = await Promise.all(here.map(file => realpath(file)));
    if (!here.length) throw new Error(`There is no picture ${name} in this project`);
    for (const file of here) {
      const own = slashed(path.relative(root, file));
      if (own.startsWith('../') || path.isAbsolute(own)) throw new Error(`${name} is not in this project`);
      if (!PICTURE.test(own)) throw new Error(`${own} is not a png, webp or jpg picture`);
      if (!own.startsWith(`${ASSET_REPAINT_DIR}/`)) found.add(own);
    }
  }
  if (!found.size) throw new Error(`Name the pictures the game uses, not the copies in ${ASSET_REPAINT_DIR}`);
  return [...found].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export async function decode(data: Buffer, name: string): Promise<Sprite> {
  const picture = sharp(data, { limitInputPixels: 64_000_000 });
  if (((await picture.metadata()).pages ?? 1) > 1) throw new Error(`${name} is a moving picture. Take its frames apart first.`);
  const { data: raw, info } = await picture.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8Array(raw) };
}
/** In the format of the file it goes to, without loss where the format can. */
export function encode({ w, h, data }: Sprite, name: string): Promise<Buffer> {
  let solid = true;
  for (let i = 3; solid && i < data.length; i += 4) solid = data[i] === 255;
  const raw = sharp(data, { raw: { width: w, height: h, channels: 4 } }), own = solid ? raw.removeAlpha() : raw;
  return (/\.png$/iu.test(name) ? own.png({ compressionLevel: 9 }) : /\.webp$/iu.test(name) ? own.webp({ lossless: true, exact: true }) : own.jpeg({ quality: 95, chromaSubsampling: '4:4:4' })).toBuffer();
}

/** The cells of a packed sheet, from the file `asset export-spritesheet` writes beside it. */
export async function cellOf(file: string): Promise<Size | undefined> {
  const text = await readFile(file.replace(PICTURE, '.sheet.json'), 'utf8').catch(() => null);
  if (text === null) return undefined;
  try {
    const { cell } = JSON.parse(text) as { cell?: { width?: unknown; height?: unknown } }, w = Number(cell?.width), h = Number(cell?.height);
    return w > 0 && h > 0 ? { w, h } : undefined;
  } catch { return undefined; }
}
