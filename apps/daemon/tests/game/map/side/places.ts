import sharp from 'sharp';
import type { GameSideMap } from '@openpixo/contracts';

/** Three screens with a slope, a gap, a wall, a long slope down and two ledges. */
export const hollow = (change: { [Key in keyof GameSideMap]?: GameSideMap[Key] | undefined } = {}): GameSideMap => ({
  side: 1, name: 'Mossy hollow', size: [3840, 720], view: [1280, 720], start: [120, 560],
  ground: [[[0, 560], [520, 560], [860, 470], [1240, 470]], [[1510, 530], [2060, 530], [2060, 440], [2640, 440], [3000, 560], [3840, 560]]],
  ledges: [{ id: 'root', at: [1660, 385], width: 270 }, { id: 'high', at: [2330, 290], width: 290 }],
  hero: { size: [40, 74], jump: [420, 160] },
  exits: [{ id: 'east', at: [3800, 560], to: 'cave' }],
  ...change,
} as GameSideMap);

/** What an image model makes of a guide: grass with blades that reach over the edge, earth in uneven patches, magenta that is not quite pure. */
export async function paint(guide: Buffer, seed = 1): Promise<Buffer> {
  const { data, info: { width, height, channels } } = await sharp(guide).removeAlpha().raw().toBuffer({ resolveWithObject: true }), out = Buffer.alloc(width * height * 3);
  const empty = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height || data[(y * width + x) * channels]! > 200 && data[(y * width + x) * channels + 1]! < 60;
  const grassy = (x: number, y: number) => !empty(x, y) && data[(y * width + x) * channels + 1]! > 140;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3, patch = 18 * Math.sin(x / 47 + seed) * Math.cos(y / 31 + seed * 2) + 9 * Math.sin(x / 13 + y / 9);
    const blade = empty(x, y) && x % 23 < 3 && [4, 8, 12].some(up => grassy(x, y + up));
    const rgb = blade || grassy(x, y) ? [70 + patch, 150 + patch, 60] : empty(x, y) ? [252, 3, 250] : [110 + patch, 78 + patch, 52 + patch / 2];
    for (let c = 0; c < 3; c++) out[i + c] = Math.max(0, Math.min(255, Math.round(rgb[c]!)));
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).png().toBuffer();
}
