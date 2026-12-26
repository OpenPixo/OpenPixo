import sharp from 'sharp';
import type { GamePictureScenePart } from '@openpixo/contracts';
import type { Sprite } from './raster.js';

const CELL = 190, LINE = 16, ROOM = 14;
/** Every part with its id, half on light and half on dark, for one look at the edges. */
export async function contactSheet(parts: GamePictureScenePart[], sprites: ReadonlyMap<string, Sprite>): Promise<Buffer> {
  const cols = Math.min(8, Math.max(1, parts.length)), w = cols * CELL, h = Math.max(1, Math.ceil(parts.length / cols)) * (CELL + LINE), scenery: string[] = [], names: string[] = [];
  const images = await Promise.all(parts.map(async (part, i) => {
    const { w: width, h: height, data } = sprites.get(part.id)!, x = i % cols * CELL, y = Math.floor(i / cols) * (CELL + LINE);
    scenery.push(`<rect x="${x}" y="${y}" width="${CELL / 2}" height="${CELL}" fill="#f2f2f2"/><rect x="${x + CELL / 2}" y="${y}" width="${CELL / 2}" height="${CELL}" fill="#141419"/>`);
    names.push(`<text x="${x + 6}" y="${y + CELL + 12}" font-family="Arial, sans-serif" font-size="12" fill="#fff">${part.id}</text>`);
    const input = await sharp(data, { raw: { width, height, channels: 4 } }).resize(CELL - ROOM, CELL - ROOM, { fit: 'inside', withoutEnlargement: true }).png().toBuffer({ resolveWithObject: true });
    return { input: input.data, left: x + Math.floor((CELL - input.info.width) / 2), top: y + Math.floor((CELL - input.info.height) / 2) };
  }));
  const layer = (inner: string[]) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${inner.join('')}</svg>`);
  return sharp({ create: { width: w, height: h, channels: 3, background: '#4a4a55' } }).composite([{ input: layer(scenery), left: 0, top: 0 }, ...images, { input: layer(names), left: 0, top: 0 }]).jpeg({ quality: 92 }).toBuffer();
}
