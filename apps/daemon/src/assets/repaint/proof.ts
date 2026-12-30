import sharp from 'sharp';
import type { Sprite } from '../../game/picture/raster.js';

const PAGE = 1536, TALL = 1536, LINE = 16, GAP = 10;
export interface Compared { name: string; before: Sprite; after: Sprite }

/** Every drawing before and after, beside each other and enlarged, for one look at them all. */
export async function compareSheets(pairs: Compared[]): Promise<Buffer[]> {
  if (!pairs.length) return [];
  // As large as they fit on one page, and never so small that nothing can be told.
  const middle = pairs.map(({ before }) => before.h).sort((a, b) => a - b)[pairs.length >> 1]!;
  let pages: Array<Array<{ pair: Compared; x: number; y: number; w: number; h: number }>> = [];
  for (let height = 460; height >= 150; height -= 10) {
    pages = [[]];
    let x = GAP, y = GAP, row = 0;
    for (const pair of pairs) {
      const scale = Math.min(height / Math.max(middle, pair.before.h * 0.6), (PAGE - 3 * GAP) / 2 / pair.before.w), w = Math.max(1, Math.round(pair.before.w * scale)), h = Math.max(1, Math.round(pair.before.h * scale));
      if (x > GAP && x + 2 * w + 2 * GAP > PAGE) { x = GAP; y += row + LINE + GAP; row = 0; }
      if (y > GAP && y + h + LINE + GAP > TALL) { pages.push([]); x = GAP; y = GAP; row = 0; }
      pages[pages.length - 1]!.push({ pair, x, y, w, h });
      x += 2 * w + 3 * GAP;
      row = Math.max(row, h);
    }
    if (pages.length === 1) break;
  }
  return Promise.all(pages.map(async page => {
    const high = Math.max(...page.map(one => one.y + one.h)) + LINE + GAP, names: string[] = [];
    const images = await Promise.all(page.flatMap(({ pair, x, y, w, h }) => {
      names.push(`<text x="${x}" y="${y + h + 12}" font-family="Arial, sans-serif" font-size="12" fill="#fff">${pair.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</text>`);
      return [pair.before, pair.after].map(async (image, i) => ({ left: x + i * (w + 2), top: y, input: await sharp(image.data, { raw: { width: image.w, height: image.h, channels: 4 } })
        .resize(w, h, { fit: 'fill', kernel: w > 2 * image.w ? 'nearest' : 'lanczos3' }).png().toBuffer() }));
    }));
    return sharp({ create: { width: PAGE, height: high, channels: 3, background: '#59636e' } }).composite([...images, { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE}" height="${high}">${names.join('')}</svg>`), left: 0, top: 0 }]).jpeg({ quality: 92 }).toBuffer();
  }));
}
