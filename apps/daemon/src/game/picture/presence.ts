import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { GameDrawingFault, GamePictureScenePart } from '@openpixo/contracts';
import type { AtlasFrames } from './atlas.js';
import type { CutScreen } from './screen.js';

/**
 * Whether every part cut from the picture is on the captured screen. An agent leaves things out, or
 * covers and dims them, and still calls the screen the same. Looking part by part finds each one.
 */

/** What moves by itself stays within this many pixels of where it was painted. */
const REACH = 14, STEP = 2;
/** Only where a part differs this much from the empty stage can it be told from it. */
const TELLING = 30;
/** A pixel this far off is another one, and a part with more of those than this share is not the same. */
const OTHER = 45, MOST = 0.45;
/** The fewest pixels that say anything, counted on every other pixel both ways. */
const LEAST = 10;

interface Pixels { w: number; h: number; data: Buffer }
const load = async (image: Buffer | string, w: number, h: number): Promise<Pixels> => ({ w, h,
  data: await sharp(image, { limitInputPixels: 64_000_000 }).flatten({ background: '#000' }).toColourspace('srgb').removeAlpha().resize(w, h, { fit: 'fill' }).raw().toBuffer() });
const apart = (a: Buffer, i: number, b: Buffer, j: number) => Math.max(Math.abs(a[i]! - b[j]!), Math.abs(a[i + 1]! - b[j + 1]!), Math.abs(a[i + 2]! - b[j + 2]!));

export async function missingPictureParts({ dir, scene }: CutScreen, picture: string, captured: Buffer): Promise<GameDrawingFault[]> {
  const { width: w, height: h } = scene, page = await sharp(captured).metadata(), zoom = Math.min(page.width! / w, page.height! / h);
  // The picture sits in the middle of a window of another shape, and what is pinned keeps to the window's edge.
  const wide = Math.round(page.width! / zoom), high = Math.round(page.height! / zoom), left = Math.round((wide - w) / 2), top = Math.round((high - h) / 2);
  const [target, stage, shown, sheet, atlas] = await Promise.all([load(await readFile(picture), w, h), load(await readFile(path.join(dir, 'backdrop.png')), w, h), load(captured, wide, high),
    readFile(path.join(dir, 'atlas.png')).then(file => sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })), readFile(path.join(dir, 'atlas.json'), 'utf8').then(text => JSON.parse(text) as AtlasFrames)]);

  const missing = (part: GamePictureScenePart): number => {
    const frame = atlas.frames[part.id]?.frame;
    if (!frame) return 0;
    const spots: number[] = [];
    for (let y = Math.max(0, -part.y); y < frame.h && part.y + y < h; y += 2) for (let x = Math.max(0, -part.x); x < frame.w && part.x + x < w; x += 2) {
      const at = ((part.y + y) * w + part.x + x) * 3;
      if (sheet.data[((frame.y + y) * sheet.info.width + frame.x + x) * 4 + 3]! > 200 && apart(target.data, at, stage.data, at) > TELLING) spots.push(part.x + x, part.y + y);
    }
    const all = spots.length / 2;
    if (all < LEAST) return 0;
    let best = all;
    const look = (dx: number, dy: number) => {
      let wrong = 0;
      for (let i = 0; i < spots.length && wrong < best; i += 2) {
        const x = spots[i]! + dx, y = spots[i + 1]! + dy;
        if (x < 0 || y < 0 || x >= wide || y >= high || apart(target.data, (spots[i + 1]! * w + spots[i]!) * 3, shown.data, (y * wide + x) * 3) > OTHER) wrong++;
      }
      best = Math.min(best, wrong);
    };
    for (const x of new Set([left, 0, wide - w])) for (const y of new Set([top, 0, high - h])) {
      for (let dy = -REACH; dy <= REACH; dy += STEP) for (let dx = -REACH; dx <= REACH; dx += STEP) look(x + dx, y + dy);
    }
    return best / all;
  };
  // Glitter comes and goes, so its absence at one moment says nothing.
  return scene.parts.filter(part => part.does !== 'glitter').map(part => ({ kind: 'missing-part' as const, name: part.id, share: missing(part) }))
    .filter(fault => fault.share > MOST).sort((a, b) => b.share - a.share);
}
