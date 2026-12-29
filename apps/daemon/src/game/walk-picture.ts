import sharp from 'sharp';
import type { GameWalkTrace } from '@openpixo/contracts';

/** One picture alone, and the side of a tile when there are several. */
const ALONE = 1280, TILE = 800, GAP = 10, LEGEND = 34;
const LINE = '#ffd400', STOP = '#ff2d2d';

/** The game's pictures with every place the hero's feet went to and every place where a held key moved it no further. */
export async function gameWalkPicture(trace: GameWalkTrace, pictures: ReadonlyMap<string, Buffer>): Promise<Buffer | null> {
  // Without a hero there is nothing to draw, but what the game showed then says why.
  if (!trace.hero && pictures.has('pixo-walk#0')) return sharp(pictures.get('pixo-walk#0')!).jpeg({ quality: 84 }).toBuffer();
  const views = trace.views.flatMap(({ picture, at }) => pictures.has(picture) ? [{ image: pictures.get(picture)!, at }] : []);
  if (!views.length) return null;
  const wide = views.length === 1 ? ALONE : TILE, columns = views.length === 1 ? 1 : 2;
  const tiles = await Promise.all(views.map(async ({ image, at }) => {
    const small = await sharp(image).resize({ width: wide, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
    const { width, height } = small.info, place = (x: number, y: number) => [(x * at[0] + at[1]) * width, (y * at[2] + at[3]) * height] as const;
    const near = (x: number, y: number) => x > -40 && y > -40 && x < width + 40 && y < height + 40;
    let line = '', open = false;
    const dots: string[] = [];
    for (const step of trace.trail) {
      const [x, y] = step ? place(...step) : [NaN, NaN];
      if (!step || !near(x, y)) { open = false; continue; }
      line += `${open ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; open = true;
      dots.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6"/>`);
    }
    const stops = trace.stops.flatMap(([x, y, dx, dy]) => {
      const [px, py] = place(x, y);
      return near(px, py) ? [`<path d="M${(px + dx * 3 - dy * 7).toFixed(1)} ${(py + dy * 3 - dx * 7).toFixed(1)}L${(px + dx * 3 + dy * 7).toFixed(1)} ${(py + dy * 3 + dx * 7).toFixed(1)}"/>`] : [];
    });
    // Who falls out of the picture is lost below it, so the mark goes to the edge.
    const lost = trace.lost.flatMap(([x, y]) => { const [px, below] = place(x, y), py = Math.min(Math.max(below, 12), height - 12); return px > -9 && px < width + 9 && Math.abs(py - below) < height ? [`<path d="M${(px - 9).toFixed(1)} ${(py - 9).toFixed(1)}l18 18m0 -18l-18 18"/>`] : []; });
    const marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${line || 'M0 0'}" fill="none" stroke="${LINE}" stroke-opacity="0.45" stroke-width="3"/>`
      + `<g fill="${LINE}" stroke="#000" stroke-opacity="0.5" stroke-width="0.8">${dots.join('')}</g><g stroke="${STOP}" stroke-width="3.4" stroke-linecap="round">${stops.join('')}</g><g fill="none" stroke="#ff5cf4" stroke-width="4" stroke-linecap="round">${lost.join('')}</g></svg>`;
    return { width, height, input: await sharp(small.data).composite([{ input: Buffer.from(marks) }]).png().toBuffer() };
  }));
  const across = Math.max(...tiles.map(tile => tile.width)), rows = Math.ceil(tiles.length / columns), down = Math.max(...tiles.map(tile => tile.height));
  const width = across * columns + GAP * (columns - 1), height = LEGEND + rows * down + GAP * (rows - 1);
  const legend = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LEGEND}"><g font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#fff">`
    + `<circle cx="16" cy="17" r="5" fill="${LINE}"/><text x="28" y="22">the hero's feet were here</text><path d="M236 10V24" stroke="${STOP}" stroke-width="4"/><text x="246" y="22">a held key moved it no further</text><path d="M494 11l12 12m0 -12l-12 12" stroke="#ff5cf4" stroke-width="3"/><text x="514" y="22">the hero was lost here</text></g></svg>`;
  return sharp({ create: { width, height, channels: 3, background: '#14181d' } })
    .composite([{ input: Buffer.from(legend), left: 0, top: 0 }, ...tiles.map(({ input }, index) => ({ input, left: (index % columns) * (across + GAP), top: LEGEND + Math.floor(index / columns) * (down + GAP) }))])
    .jpeg({ quality: 84 }).toBuffer();
}

/** The moments in which health went down or something pushed the hero, side by side: each shows the hero's box and names what touched it. */
export async function gameWalkHitsPicture(trace: GameWalkTrace, pictures: ReadonlyMap<string, Buffer>): Promise<Buffer | null> {
  const moments = trace.hits.filter(hit => pictures.has(hit.picture));
  if (!moments.length) return null;
  const wide = 620, words = (text: string) => text.replace(/[&<>]/gu, sign => `&#${sign.charCodeAt(0)};`);
  const tiles = await Promise.all(moments.map(async hit => {
    const small = await sharp(pictures.get(hit.picture)!).resize({ width: wide, withoutEnlargement: true }).toBuffer({ resolveWithObject: true }), { width, height } = small.info;
    const [x0, y0, x1, y1] = [hit.box[0] * width, hit.box[1] * height, hit.box[2] * width, hit.box[3] * height];
    const by = hit.by.slice(0, 3).join(', '), says = hit.lost ? `${hit.lost} health lost, ${by ? `touched by ${by}` : 'touched by nothing that moves'}` : `pushed by ${by}, no health lost`;
    const marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + LEGEND}"><rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${Math.max(1, y1 - y0).toFixed(1)}" fill="none" stroke="${LINE}" stroke-width="2.5"/>`
      + `<text x="8" y="${height + 22}" font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#fff">${words(says)}</text></svg>`;
    return { width, height: height + LEGEND, input: await sharp(small.data).extend({ bottom: LEGEND, background: '#14181d' }).composite([{ input: Buffer.from(marks) }]).png().toBuffer() };
  }));
  const columns = Math.min(2, tiles.length), across = Math.max(...tiles.map(tile => tile.width)), down = Math.max(...tiles.map(tile => tile.height)), rows = Math.ceil(tiles.length / columns);
  return sharp({ create: { width: across * columns + GAP * (columns - 1), height: rows * down, channels: 3, background: '#14181d' } })
    .composite(tiles.map(({ input }, index) => ({ input, left: (index % columns) * (across + GAP), top: Math.floor(index / columns) * down }))).jpeg({ quality: 84 }).toBuffer();
}
