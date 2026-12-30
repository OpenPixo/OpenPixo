import sharp from 'sharp';
import { gameHiddenOf, type GameWalkTrace } from '@openpixo/contracts';

/** One picture alone, and the side of a tile when there are several. */
const ALONE = 1280, TILE = 800, GAP = 10, LEGEND = 34;
const LINE = '#ffd400', STOP = '#ff2d2d', OTHERS = '#2fc6ff';

/** The game's pictures with every place the hero's feet went to, every place where a held key moved it no further, and the ways of the others below them. */
export async function gameWalkPicture(trace: GameWalkTrace, pictures: ReadonlyMap<string, Buffer>): Promise<Buffer | null> {
  // Without anybody there is nothing to draw, but what the game showed then says why.
  if (!trace.hero && !trace.others && pictures.has('pixo-walk#0')) return sharp(pictures.get('pixo-walk#0')!).jpeg({ quality: 84 }).toBuffer();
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
    const others = (trace.others ?? []).flatMap(({ ways }) => ways).map(way => {
      let path = '', on = false;
      for (const [x, y] of way.map(step => place(...step))) { if (near(x, y)) path += `${on ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; on = near(x, y); }
      return path;
    }).join('');
    // Thin, with a dark edge, so that it shows on grass and water and leaves the hero's way in front.
    const theirs = others ? `<g fill="none" stroke-linejoin="round"><path d="${others}" stroke="#062a40" stroke-opacity="0.55" stroke-width="4"/><path d="${others}" stroke="${OTHERS}" stroke-opacity="0.9" stroke-width="2"/></g>` : '';
    const marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${theirs}<path d="${line || 'M0 0'}" fill="none" stroke="${LINE}" stroke-opacity="0.45" stroke-width="3"/>`
      + `<g fill="${LINE}" stroke="#000" stroke-opacity="0.5" stroke-width="0.8">${dots.join('')}</g><g stroke="${STOP}" stroke-width="3.4" stroke-linecap="round">${stops.join('')}</g><g fill="none" stroke="#ff5cf4" stroke-width="4" stroke-linecap="round">${lost.join('')}</g></svg>`;
    return { width, height, input: await sharp(small.data).composite([{ input: Buffer.from(marks) }]).png().toBuffer() };
  }));
  const across = Math.max(...tiles.map(tile => tile.width)), rows = Math.ceil(tiles.length / columns), down = Math.max(...tiles.map(tile => tile.height));
  const width = across * columns + GAP * (columns - 1), { svg: legend, height: top } = legendOf(trace, width), height = top + rows * down + GAP * (rows - 1);
  return sharp({ create: { width, height, channels: 3, background: '#14181d' } })
    .composite([{ input: Buffer.from(legend), left: 0, top: 0 }, ...tiles.map(({ input }, index) => ({ input, left: (index % columns) * (across + GAP), top: top + Math.floor(index / columns) * (down + GAP) }))])
    .jpeg({ quality: 84 }).toBuffer();
}

/** What the marks mean, in as many rows as a narrow picture needs. */
function legendOf({ hero, others }: GameWalkTrace, width: number): { svg: string; height: number } {
  const items: { sign: string; words: string; long: number }[] = [...(hero ? [
    { sign: `<circle cx="6" cy="17" r="5" fill="${LINE}"/>`, words: "the hero's feet were here", long: 218 },
    { sign: `<path d="M6 10V24" stroke="${STOP}" stroke-width="4"/>`, words: 'a held key moved it no further', long: 254 },
    { sign: '<path d="M0 11l12 12m0 -12l-12 12" stroke="#ff5cf4" stroke-width="3"/>', words: 'the hero was lost here', long: 196 }] : []),
    ...(others ? [{ sign: `<path d="M0 17H14" stroke="${OTHERS}" stroke-width="4"/>`, words: 'others walked here', long: 170 }] : [])];
  let x = 10, y = 0;
  const drawn = items.map(({ sign, words, long }) => { if (x > 10 && x + long > width) { x = 10; y += LEGEND - 8; } const item = `<g transform="translate(${x} ${y})">${sign}<text x="20" y="22">${words}</text></g>`; x += long; return item; });
  return { height: y + LEGEND, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y + LEGEND}"><g font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#fff">${drawn.join('')}</g></svg>` };
}

/** The moments in which nobody could see the hero, health went down or something pushed the hero, side by side: each shows the hero's box and names what did it. */
export async function gameWalkHitsPicture(trace: GameWalkTrace, pictures: ReadonlyMap<string, Buffer>): Promise<Buffer | null> {
  // Taken as soon as it looked bad, so some of them turned out to be a moment only.
  const hid = new Set(gameHiddenOf(trace.hidden?.moments ?? []).map(({ name }) => name));
  const moments = [...(trace.hidden?.shots ?? []).filter(({ name }) => hid.has(name)).map(({ picture, box, name }) => ({ picture, box, says: `nobody could see the hero behind ${name}` })), ...trace.hits.map(({ picture, box, lost, by }) => {
    const names = by.slice(0, 3).join(', ');
    return { picture, box, says: lost ? `${lost} health lost, ${names ? `touched by ${names}` : 'touched by nothing that moves'}` : `pushed by ${names}, no health lost` };
  })].filter(({ picture }) => pictures.has(picture));
  if (!moments.length) return null;
  const wide = 620, words = (text: string) => text.replace(/[&<>]/gu, sign => `&#${sign.charCodeAt(0)};`);
  const tiles = await Promise.all(moments.map(async ({ picture, box, says }) => {
    const small = await sharp(pictures.get(picture)!).resize({ width: wide, withoutEnlargement: true }).toBuffer({ resolveWithObject: true }), { width, height } = small.info;
    const [x0, y0, x1, y1] = [box[0] * width, box[1] * height, box[2] * width, box[3] * height];
    const marks = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + LEGEND}"><rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${Math.max(1, y1 - y0).toFixed(1)}" fill="none" stroke="${LINE}" stroke-width="2.5"/>`
      + `<text x="8" y="${height + 22}" font-family="Segoe UI, Arial, sans-serif" font-size="15" fill="#fff">${words(says)}</text></svg>`;
    return { width, height: height + LEGEND, input: await sharp(small.data).extend({ bottom: LEGEND, background: '#14181d' }).composite([{ input: Buffer.from(marks) }]).png().toBuffer() };
  }));
  const columns = Math.min(2, tiles.length), across = Math.max(...tiles.map(tile => tile.width)), down = Math.max(...tiles.map(tile => tile.height)), rows = Math.ceil(tiles.length / columns);
  return sharp({ create: { width: across * columns + GAP * (columns - 1), height: rows * down, channels: 3, background: '#14181d' } })
    .composite(tiles.map(({ input }, index) => ({ input, left: (index % columns) * (across + GAP), top: Math.floor(index / columns) * down }))).jpeg({ quality: 84 }).toBuffer();
}
