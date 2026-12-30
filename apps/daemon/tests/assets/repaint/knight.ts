import type { Rgb, Sprite } from '../../../src/game/picture/raster.js';
import type { RepaintPlan } from '../../../src/assets/repaint/repaint.js';
import { SHEET } from '../../../src/assets/repaint/layout.js';
import { drawSheet, flat } from '../../../src/assets/repaint/sheet.js';

/** A small knight as games have them: a cream cape beside cream wax, a pale sword and a gold clasp, with soft edges and see-through smoke at the cape's end. */
export type Thing = 'cape' | 'smoke' | 'wax' | 'sword' | 'clasp' | 'body' | 'hat' | 'sash';
export interface Pose { lean: number; cape?: boolean; hat?: 'none' | 'small' | 'wide' }
export interface Paint { cape: 'cream' | 'red' | 'blue'; /** The model also touched the belt. */ sash?: boolean; hat?: Pose['hat'] }
export const SIZE = 168;

const FOLD = { cream: [[214, 200, 172], [150, 136, 112]], red: [[168, 30, 36], [104, 14, 24]], blue: [[44, 70, 170], [20, 34, 100]] } as const;
/** What lies at a point, the nearest first. */
function at(x: number, y: number, { lean, cape = true, hat = 'none' }: Pose): Thing | null {
  const cx = 84 + lean, head = Math.abs(x - cx) < 17 && y > 34 && y < 66;
  if (hat === 'small' && Math.abs(x - cx) < 20 && y > 20 && y <= 36) return 'hat';
  if (hat === 'wide' && ((x - cx) / 44) ** 2 + ((y - 30) / 9) ** 2 < 1) return 'hat';
  if (head && y < 46) return 'wax';
  if (Math.hypot(x - cx - 6, y - 70) < 5) return 'clasp';
  if (Math.abs(y - 92 + lean / 2) < 4 && x > cx + 10 && x < cx + 66) return 'sword';
  if (head || (Math.abs(x - cx - 4) < 16 && y >= 66 && y < 140)) return x > cx - 12 && y > 104 && y < 110 ? 'sash' : 'body';
  if (cape && x > cx - 48 - lean && x <= cx - 10 && y > 66 && y < 128) return 'cape';
  if (cape && x > cx - 60 - lean && x <= cx - 40 && y >= 128 && y < 142) return 'smoke';
  return null;
}
function colour(thing: Thing, x: number, y: number, { cape, sash }: Paint): readonly [number, number, number, number] {
  if (thing === 'cape' || thing === 'smoke') {
    const [light, dark] = FOLD[cape], t = 0.5 + 0.5 * Math.sin((x + y / 3) / 4.5), mix = light.map((v, c) => v * t + dark[c]! * (1 - t));
    return [mix[0]!, mix[1]!, mix[2]!, thing === 'smoke' ? 0.5 : 1];
  }
  if (thing === 'wax') return [216, 203, 176, 1];
  if (thing === 'sword') return [205, 200, 188, 1];
  if (thing === 'clasp') return [214, 170, 70, 1];
  if (thing === 'hat') return [60, 66, 120, 1];
  if (thing === 'sash') return sash ? [90, 130, 60, 1] : [96, 72, 50, 1];
  return [58 + (y % 9) * 2, 58 + (y % 9) * 2, 64, 1];
}
export function knight(pose: Pose, paint: Paint = { cape: 'cream' }): Sprite {
  const data = new Uint8Array(SIZE * SIZE * 4), own = { ...pose, hat: paint.hat ?? pose.hat ?? 'none' };
  for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i += 4) {
    const sum = [0, 0, 0, 0];
    for (let n = 0; n < 9; n++) {
      const px = x + (n % 3) / 3 + 1 / 6, py = y + Math.floor(n / 3) / 3 + 1 / 6, thing = at(px, py, own);
      if (!thing) continue;
      const [r, g, b, a] = colour(thing, px, py, paint);
      sum[0]! += r * a; sum[1]! += g * a; sum[2]! += b * a; sum[3]! += a;
    }
    if (sum[3]) { for (let c = 0; c < 3; c++) data[i + c] = Math.round(sum[c]! / sum[3]!); data[i + 3] = Math.round(sum[3]! / 9 * 255); }
  }
  return { w: SIZE, h: SIZE, data };
}
/** Pixels that are nothing but this. */
export function only(thing: Thing, pose: Pose): number[] {
  const found: number[] = [];
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if ([[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].every(([dx, dy]) => at(x + dx!, y + dy!, pose) === thing)) found.push(y * SIZE + x);
  return found;
}
/** Several pictures in one, as the engine loads them. */
export function packed(frames: Sprite[], columns: number): Sprite {
  const w = columns * SIZE, h = Math.ceil(frames.length / columns) * SIZE, data = new Uint8Array(w * h * 4);
  for (const [n, frame] of frames.entries()) for (let y = 0; y < SIZE; y++) data.set(frame.data.subarray(y * SIZE * 4, (y + 1) * SIZE * 4), ((Math.floor(n / columns) * SIZE + y) * w + (n % columns) * SIZE) * 4);
  return { w, h, data };
}

/** The sheets as a model gives them back: the pictures as it painted them, in another size, a shade lighter and not quite in place. */
export function edited(plan: RepaintPlan, painted: Sprite[]): Rgb[] {
  const tiles: Rgb[] = [];
  for (const { drawing, picture, box } of plan.figures) tiles[drawing] ??= flat(painted[picture]!, box, plan.plain);
  return plan.sheets.map(({ placed }) => slipped(drawSheet(SHEET, tiles, placed, plan.plain)));
}
export function slipped(from: Rgb): Rgb {
  const w = 1672, h = 941, data = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const fx = Math.min(from.w - 1.001, Math.max(0, (x + 0.5) / w * from.w - 0.5 - 1.2)), fy = Math.min(from.h - 1.001, Math.max(0, (y + 0.5) / h * from.h - 0.5 + 0.8)), x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const v = (i: number, j: number) => from.data[(j * from.w + i) * 3 + c]!;
    data[(y * w + x) * 3 + c] = Math.min(255, 2 + (v(x0, y0) * (1 - tx) + v(x0 + 1, y0) * tx) * (1 - ty) + (v(x0, y0 + 1) * (1 - tx) + v(x0 + 1, y0 + 1) * tx) * ty);
  }
  return { w, h, data };
}
