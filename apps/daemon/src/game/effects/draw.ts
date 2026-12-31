import sharp from 'sharp';
import { FRAME, type Shown } from './film.js';

/** A picture with its halves, quarters and so on, so that a part drawn small stays clean. */
export interface Art { width: number; height: number; levels: { width: number; height: number; pixels: Buffer }[] }
const COLUMNS = 4, PICTURES = 12, TILE = 384, GAP = 4, CAPTION = 24, SHAPE = 0.75, SMALLEST = 280;

export async function readArt(file: string | Buffer): Promise<Art> {
  const { width, height } = await sharp(file).metadata(), levels: Art['levels'] = [];
  for (let part = 1; levels.length < 8; part /= 2) {
    const w = Math.max(1, Math.round(width * part)), h = Math.max(1, Math.round(height * part));
    levels.push({ width: w, height: h, pixels: await sharp(file).ensureAlpha().toColourspace('srgb').resize(w, h, { fit: 'fill' }).raw().toBuffer() });
    if (w <= 4 || h <= 4) break;
  }
  return { width, height, levels };
}
/** For a part that nobody has painted yet: a plain blob as large as the part will be, so that the timing can be judged first. */
export const standIn = (light: boolean): Buffer => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><defs><radialGradient id="a"><stop offset="0" stop-color="${light ? '#d0c090' : '#fff'}"/><stop offset=".6" stop-color="${light ? '#a08a50' : '#d8d2c8'}" stop-opacity=".9"/><stop offset="1" stop-color="${light ? '#ffb040' : '#8d877e'}" stop-opacity="${light ? 0 : 0.7}"/></radialGradient></defs><path d="M32 1 41 17 60 14 52 32 62 47 42 47 34 63 24 48 4 52 12 34 1 20 22 18Z" fill="url(#a)"/></svg>`);
/** The soft round light that every setup uses. */
export async function glow(): Promise<Buffer> {
  const size = 128, pixels = Buffer.alloc(size * size * 4, 255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels[(y * size + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - Math.hypot(x - 63.5, y - 63.5) / 64) ** 2.2);
  return sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

/** Lays one picture on, turned and stretched. `left`, `top` and `scale` say which part of the game the canvas shows. */
function lay(canvas: Buffer, width: number, height: number, art: Art, one: Shown, left: number, top: number, scale: number): void {
  const wide = one.wide * scale, tall = one.tall * scale;
  if (!wide || !tall) return;
  const level = art.levels[Math.min(art.levels.length - 1, Math.max(0, Math.floor(-Math.log2(Math.max(Math.abs(wide), Math.abs(tall))) + 0.35)))]!;
  const sx = wide * art.width / level.width, sy = tall * art.height / level.height, cos = Math.cos(one.turn), sin = Math.sin(one.turn), px = one.pivot[0] * level.width, py = one.pivot[1] * level.height;
  const x0 = (one.x - left) * scale, y0 = (one.y - top) * scale, xs: number[] = [], ys: number[] = [];
  for (const [u, v] of [[0, 0], [level.width, 0], [0, level.height], [level.width, level.height]] as const) {
    const a = (u - px) * sx, b = (v - py) * sy;
    xs.push(x0 + a * cos - b * sin);
    ys.push(y0 + a * sin + b * cos);
  }
  const { pixels } = level, w = level.width, h = level.height, tint = one.tint ?? 0xffffff, shade = [(tint >> 16 & 255) / 255, (tint >> 8 & 255) / 255, (tint & 255) / 255] as const;
  const at = (u: number, v: number, channel: number) => u < 0 || v < 0 || u >= w || v >= h ? 0 : pixels[(v * w + u) * 4 + channel]!;
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(height, Math.ceil(Math.max(...ys))); y++) for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(width, Math.ceil(Math.max(...xs))); x++) {
    const dx = x + 0.5 - x0, dy = y + 0.5 - y0, u = (dx * cos + dy * sin) / sx + px - 0.5, v = (dy * cos - dx * sin) / sy + py - 0.5;
    if (u < -1 || v < -1 || u > w || v > h) continue;
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0, corners = [[u0, v0, (1 - fu) * (1 - fv)], [u0 + 1, v0, fu * (1 - fv)], [u0, v0 + 1, (1 - fu) * fv], [u0 + 1, v0 + 1, fu * fv]] as const;
    let alpha = 0;
    const colour = [0, 0, 0];
    for (const [cu, cv, part] of corners) {
      const a = at(cu, cv, 3) * part;
      if (!a) continue;
      alpha += a;
      for (let c = 0; c < 3; c++) colour[c]! += at(cu, cv, c) * a;
    }
    if (alpha < 0.5) continue;
    const cover = alpha / 255 * Math.min(1, Math.max(0, one.alpha)), i = (y * width + x) * 3;
    for (let c = 0; c < 3; c++) {
      const own = colour[c]! / alpha * shade[c]!, under = canvas[i + c]!;
      canvas[i + c] = Math.min(255, Math.round(one.light ? under + own * cover : under + (own - under) * cover));
    }
  }
}

/** The part of the game that the effect reaches, in the shape of a tile. */
function reach(frames: readonly Shown[][], arts: ReadonlyMap<string, Art>): { x0: number; y0: number; x1: number; y1: number } {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const one of frames.flat()) {
    if (one.alpha < 0.12) continue;
    const { width, height } = arts.get(one.art)!, half = Math.hypot(width * one.wide, height * one.tall) / 2 * (one.light ? 0.6 : 0.8);
    box.x0 = Math.min(box.x0, one.x - half); box.x1 = Math.max(box.x1, one.x + half); box.y0 = Math.min(box.y0, one.y - half); box.y1 = Math.max(box.y1, one.y + half);
  }
  return box;
}

/** Which frames are shown. Where many pieces are on the way the pictures lie close together, the quiet end gets few. */
function moments(frames: readonly Shown[][], even: boolean): number[] {
  const last = frames.length - 1, sums: number[] = [];
  if (even) return [...new Set(Array.from({ length: PICTURES }, (_, i) => Math.round(last * i / (PICTURES - 1))))];
  for (const frame of frames) sums.push((sums.at(-1) ?? 0) + frame.reduce((sum, one) => sum + Math.min(1, one.alpha), 0.2));
  return [...new Set(Array.from({ length: PICTURES }, (_, i) => i === PICTURES - 1 ? last : sums.findIndex(sum => sum >= sums.at(-1)! * (i / (PICTURES - 1)) ** 1.3)))];
}

export interface Sheet { image: Buffer; seconds: number; most: number; size: [number, number] }
/** Moments of an effect in one picture, over the game. `zoom` is how many pixels of `over` one pixel of the game takes. */
export async function drawEffect(frames: readonly Shown[][], arts: ReadonlyMap<string, Art>, { over, zoom, flies }: { over: string | null; zoom: number; flies: boolean }): Promise<Sheet> {
  const box = reach(frames, arts), middle = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2] as const, size: [number, number] = [Math.round(box.x1 - box.x0), Math.round(box.y1 - box.y0)];
  const backdrop = over ? await sharp(over).metadata() : null, scene = backdrop ? { width: backdrop.width / zoom, height: backdrop.height / zoom } : null;
  let wide = Math.max(SMALLEST, size[0] * 1.08, size[1] * 1.08 / SHAPE);
  if (scene) wide = Math.min(wide, scene.width, scene.height / SHAPE);
  const inside = (value: number, most: number) => Math.max(0, Math.min(value, most)), left = scene ? inside(middle[0] - wide / 2, scene.width - wide) : middle[0] - wide / 2, top = scene ? inside(middle[1] - wide * SHAPE / 2, scene.height - wide * SHAPE) : middle[1] - wide * SHAPE / 2;
  const height = Math.round(TILE * SHAPE), scale = TILE / wide;
  let ground: Buffer;
  if (backdrop) {
    const x = Math.floor(left * zoom), y = Math.floor(top * zoom);
    ground = await sharp(over!).flatten({ background: '#000' }).toColourspace('srgb').extract({ left: x, top: y, width: Math.max(1, Math.min(backdrop.width - x, Math.round(wide * zoom))), height: Math.max(1, Math.min(backdrop.height - y, Math.round(wide * SHAPE * zoom))) }).resize(TILE, height, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  } else {
    // Squares of 100 pixels, so that sizes can be read off.
    ground = Buffer.alloc(TILE * height * 3);
    for (let y = 0; y < height; y++) for (let x = 0; x < TILE; x++) ground.fill((Math.floor((x / scale + left) / 100) + Math.floor((y / scale + top) / 100)) % 2 ? 84 : 76, (y * TILE + x) * 3, (y * TILE + x) * 3 + 3);
  }
  const chosen = moments(frames, flies), rows = Math.ceil(chosen.length / COLUMNS), columns = Math.min(COLUMNS, chosen.length), full = { width: columns * (TILE + GAP) + GAP, height: rows * (height + CAPTION) + GAP };
  const tiles = await Promise.all(chosen.map(async (frame, i) => {
    const canvas = Buffer.from(ground);
    for (const one of frames[frame]!) lay(canvas, TILE, height, arts.get(one.art)!, one, left, top, scale);
    const x = GAP + i % columns * (TILE + GAP), y = GAP + Math.floor(i / columns) * (height + CAPTION);
    return [{ input: await sharp(canvas, { raw: { width: TILE, height, channels: 3 } }).png().toBuffer(), left: x, top: y },
      { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${CAPTION}"><text x="4" y="17" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#fff">${(frame * FRAME).toFixed(2)} s</text></svg>`), left: x, top: y + height }];
  }));
  const image = await sharp({ create: { ...full, channels: 3, background: '#1b1b22' } }).composite(tiles.flat()).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  return { image, seconds: Math.round((frames.length - 1) * FRAME * 100) / 100, most: Math.max(...frames.map(frame => frame.length)), size };
}
