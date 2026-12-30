import sharp from 'sharp';

/** Where a painting lies in a picture of the running game: a pixel of the painting is at `x * scale + left`, `y * scale + top` of the picture. */
export interface Placed { scale: number; left: number; top: number; /** How alike both are there, -1 to 1. */ alike: number }
interface Gray { width: number; height: number; data: Float32Array }

/** Widths of a wide picture. A tall one gets as many pixels, not as many across. */
const ROUGH = 96, FINE = [192, 384, 768], POINTS = 220, LEAST = 0.4, DETAIL = 768, LEAST_DETAIL = 0.35;
async function gray(image: Buffer, width: number): Promise<Gray> {
  const { data, info } = await sharp(image, { limitInputPixels: 40_000_000 }).flatten({ background: '#000000' }).greyscale().resize({ width: Math.max(8, Math.round(width)) }).raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: Float32Array.from({ length: info.width * info.height }, (_, i) => data[i * info.channels]!) };
}

/** Finds a painting in a picture of the game: its size there and its place, whatever stands on it. Null when it is not to be seen. */
export async function placePainting(picture: Buffer, painting: Buffer): Promise<Placed | null> {
  const [seen, whole] = await Promise.all([sharp(picture).metadata(), sharp(painting).metadata()]);
  if (!seen.width || !seen.height || !whole.width || !whole.height) return null;
  const tall = Math.sqrt(seen.width / seen.height / (16 / 9)), first = Math.round(ROUGH * tall), small = await sharp(painting).resize({ width: 1000, withoutEnlargement: true }).png({ compressionLevel: 1 }).toBuffer();
  const rough = await gray(picture, first), points = spots(rough, POINTS * 2);
  // The painting's width as a part of the picture's.
  let found: Array<{ part: number; left: number; top: number; alike: number }> = [];
  for (let part = 0.5; part < 4.2; part *= 1.07) {
    const there = await gray(small, first * part), best = { part, left: 0, top: 0, alike: -1 }, wide = Math.min(rough.width, there.width) * 0.35, high = Math.min(rough.height, there.height) * 0.35;
    const look = (left: number, top: number) => { const same = alike(rough, there, points, left, top); if (same > best.alike) { best.left = left; best.top = top; best.alike = same; } };
    for (let top = Math.ceil(high - there.height); top <= rough.height - high; top += 2) for (let left = Math.ceil(wide - there.width); left <= rough.width - wide; left += 2) look(left, top);
    const { left: x, top: y } = best;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) look(x + dx, y + dy);
    found.push({ ...best, left: best.left / first, top: best.top / first });
  }
  found = found.sort((a, b) => b.alike - a.alike).slice(0, 6);
  for (const usual of FINE) {
    const width = Math.round(usual * tall);
    if (width > seen.width * 1.2) break;
    const now = await gray(picture, width), some = spots(now, POINTS * 2), next: typeof found = [];
    for (const { part, left, top } of found) {
      let best = { part, left, top, alike: -1 };
      for (const by of [-0.03, -0.015, 0, 0.015, 0.03].map(v => v * first * 2 / width)) {
        const there = await gray(small, width * part * (1 + by)), size = there.width / width;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          // Growing keeps the middle where it is.
          const x = Math.round((left - part * by / 2) * width) + dx, y = Math.round((top - part * by / 2 * whole.height / whole.width) * width) + dy, same = alike(now, there, some, x, y);
          if (same > best.alike) best = { part: size, left: x / width, top: y / width, alike: same };
        }
      }
      next.push(best);
    }
    found = next.sort((a, b) => b.alike - a.alike).slice(0, usual === FINE[0] ? 2 : 1);
  }
  const [best] = found;
  // Two pictures with a bright middle are alike from afar. Only the same painting has the same small things in the same places.
  return best && best.alike >= LEAST && await sameDetail(picture, painting, best, Math.min(DETAIL * tall, seen.width)) >= LEAST_DETAIL ? { scale: best.part * seen.width / whole.width, left: best.left * seen.width, top: best.top * seen.width, alike: best.alike } : null;
}

async function sameDetail(picture: Buffer, painting: Buffer, { part, left, top }: { part: number; left: number; top: number }, width: number): Promise<number> {
  const [seen, there] = await Promise.all([gray(picture, width), gray(painting, width * part)]), near = await Promise.all([seen, there].map(fine)), points = spots(near[0]!, POINTS * 8);
  let best = -1;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) best = Math.max(best, alike(near[0]!, near[1]!, points, Math.round(left * width) + dx, Math.round(top * width) + dy));
  return best;
}
/** What is left of a picture without its large shapes. */
async function fine({ width, height, data }: Gray): Promise<Gray> {
  const { data: soft, info } = await sharp(Uint8Array.from(data), { raw: { width, height, channels: 1 } }).blur(3).raw().toBuffer({ resolveWithObject: true });
  return { width, height, data: data.map((v, i) => Math.max(-24, Math.min(24, v - soft[i * info.channels]!))) };
}

/** Places spread over the picture where something is to be seen. */
function spots({ width, height, data }: Gray, count: number): Int32Array {
  const step = Math.max(2, Math.sqrt(width * height / count)), found: number[] = [];
  for (let y = 0; y + step <= height; y += step) for (let x = 0; x + step <= width; x += step) {
    let best = -1, at = 0;
    for (let j = Math.floor(y); j < y + step - 1 && j < height - 1; j++) for (let i = Math.floor(x); i < x + step - 1 && i < width - 1; i++) { const n = j * width + i, edge = Math.abs(data[n]! - data[n + 1]!) + Math.abs(data[n]! - data[n + width]!); if (edge > best) { best = edge; at = n; } }
    // One where something is to be seen, and one anywhere: figures and signs of the game stand on the first kind more often.
    found.push(at, Math.floor(y + step / 2) * width + Math.floor(x + step / 2));
  }
  return Int32Array.from(found);
}

function alike(picture: Gray, painting: Gray, points: Int32Array, left: number, top: number): number {
  let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
  for (let i = 0; i < points.length; i++) {
    const at = points[i]!, x = at % picture.width - left, y = Math.floor(at / picture.width) - top;
    if (x < 0 || y < 0 || x >= painting.width || y >= painting.height) continue;
    const p = picture.data[at]!, q = painting.data[y * painting.width + x]!;
    n++; a += p; b += q; aa += p * p; bb += q * q; ab += p * q;
  }
  if (n < points.length * 0.3) return -1;
  const spread = (aa - a * a / n) * (bb - b * b / n);
  // A place that shows more of the painting is worth a little more.
  return spread > 0 ? (ab - a * b / n) / Math.sqrt(spread) * (0.9 + 0.1 * n / points.length) : -1;
}
