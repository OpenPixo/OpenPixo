import { beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { gameSideGround, type GameSideMap } from '@openpixo/contracts';
import { loopPaintings } from '../../../../src/game/map/side/back.js';
import { layGround, type Part } from '../../../../src/game/map/side/lay.js';
import { drawSheetGuide, readSheet, SHEET, type Sheet } from '../../../../src/game/map/side/sheet.js';
import { hollow, paint } from './places.js';

let guide: Buffer, sheet: Sheet;
beforeAll(async () => { guide = await drawSheetGuide(); sheet = await readSheet(await paint(guide)); });

/** A pixel of the finished ground, by its place in the world. */
const at = (parts: readonly Part[], x: number, y: number): [number, number, number, number] => {
  const part = parts.find(({ left, top, width, height }) => x >= left && y >= top && x < left + width && y < top + height);
  if (!part) return [0, 0, 0, 0];
  const i = (Math.floor((y - part.top) * part.pixels.height / part.height) * part.pixels.width + Math.floor((x - part.left) * part.pixels.width / part.width)) * 4;
  return [...part.pixels.data.subarray(i, i + 4)] as [number, number, number, number];
};
/** Where the ground begins to be solid to the eye. Single blades do not count. */
const seenTop = (parts: readonly Part[], x: number, from: number): number | null => {
  const first = (column: number) => { for (let y = Math.max(0, from); y < 720; y++) if (at(parts, column, y)[3] > 200) return y; return Infinity; };
  const top = Math.max(...[-6, -3, 0, 3, 6].map(by => first(x + by)));
  return Number.isFinite(top) ? top : null;
};

describe('the sheet of ground pieces', () => {
  it('is a square that every image model paints, on flat magenta', async () => {
    expect(await sharp(guide).metadata()).toMatchObject({ width: SHEET.side, height: SHEET.side, format: 'png' });
    expect(SHEET.side).toBeLessThanOrEqual(1536);
  });

  it('is read from what the model painted, in whatever size it came back', async () => {
    const small = await readSheet(await sharp(await paint(guide)).resize(1024, 1024).jpeg({ quality: 92 }).toBuffer());
    expect(small.blocks).toHaveLength(SHEET.blocks.length);
    expect(small.ledges).toHaveLength(SHEET.ledges.length);
  });

  it('says what is wrong with a painting it cannot use', async () => {
    const painted = await paint(guide);
    await expect(readSheet(await sharp(painted).resize(1536, 864, { fit: 'fill' }).png().toBuffer())).rejects.toThrow('must be square');
    // A picture of its own instead of the pieces.
    await expect(readSheet(await sharp({ create: { width: 1248, height: 1248, channels: 3, background: '#557744' } }).png().toBuffer())).rejects.toThrow('flat #ff00ff');
    // The second block came out half as long.
    const half = await sharp(painted).composite([{ input: { create: { width: 640, height: 330, channels: 3, background: '#ff00ff' } }, left: 600, top: SHEET.blocks[1]![1] - 45 }]).png().toBuffer();
    await expect(readSheet(half)).rejects.toThrow('ground block 2');
    const moved = await sharp(painted).extract({ left: 0, top: 0, width: 1248, height: 1178 }).extend({ top: 70, background: '#ff00ff' }).png().toBuffer();
    await expect(readSheet(moved)).rejects.toThrow(/block \d .*moved/u);
  });

  it('keeps violet stones whole and in their colour', async () => {
    // The first castle came out green, because its stones have some of the empty colour in them.
    const { data, info } = await sharp(await paint(guide)).raw().toBuffer({ resolveWithObject: true });
    for (let i = 0; i < data.length; i += 3) if (!(data[i]! > 200 && data[i + 1]! < 60)) { data[i] = 104 + i % 11; data[i + 1] = 84; data[i + 2] = 124; }
    const violet = await readSheet(await sharp(data, { raw: info }).png().toBuffer()), parts = layGround(hollow(), violet).ground;
    for (const [x, y] of [[300, 620], [1000, 560], [2300, 520], [3500, 640]] as const) {
      const [red, green, blue, alpha] = at(parts, x, y);
      expect(alpha).toBe(255);
      expect(red / green, `${x}, ${y}`).toBeCloseTo(109 / 84, 0);
      expect(blue).toBeGreaterThan(red);
    }
  });

  it('leaves none of the empty colour between fine blades, and keeps a side straight whose lower corner was painted round', async () => {
    const { data, info } = await sharp(await paint(guide)).raw().toBuffer({ resolveWithObject: true }), set = (x: number, y: number, rgb: number[]) => rgb.forEach((value, c) => { data[(y * info.width + x) * 3 + c] = value; });
    for (const [left, top, wide, high] of SHEET.blocks) {
      // Between the blades the model mixed the empty colour with dark green, too wide to be an edge.
      for (let x = left + 200; x < left + 900; x++) for (let y = top - 14; y < top; y++) set(x, y, x % 24 < 10 ? [90, 150, 50] : [186, 32, 178]);
      for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) if ((60 - x) ** 2 + y ** 2 > 3600) { set(left + x, top + high - 60 + y, [214, 28, 206]); set(left + wide - 1 - x, top + high - 60 + y, [214, 28, 206]); }
    }
    const read = await readSheet(await sharp(data, { raw: info }).png().toBuffer()), { ground } = layGround(hollow(), read);
    let pink = 0;
    for (const { pixels: { data: all } } of ground) for (let i = 0; i < all.length; i += 4) if (all[i + 3]! > 40 && Math.min(all[i]!, all[i + 2]!) - all[i + 1]! > 60) pink++;
    expect(pink).toBeLessThan(60);
    for (let y = 520; y < 720; y += 5) expect(at(ground, 1240 - 22, y)[3], `${y}`).toBeGreaterThan(200);
  });
});

describe('the ground of a place', () => {
  it('shows exactly what is solid: slopes, walls, ends and gaps', () => {
    const map = hollow(), { ground } = layGround(map, sheet);
    for (let x = 12; x < 3830; x += 7) {
      const solid = gameSideGround(map, x), corner = [1240, 1510, 2060].some(edge => Math.abs(x - edge) < 45), ledge = map.ledges!.some(one => x > one.at[0] - 30 && x < one.at[0] + one.width + 30);
      if (corner) continue;
      if (solid === null) { expect(at(ground, x, 700)[3], `gap at ${x}`).toBe(0); continue; }
      expect(Math.abs(seenTop(ground, x, ledge ? solid - 45 : 0)! - solid), `ground at ${x}`).toBeLessThanOrEqual(6);
      expect(at(ground, x, 719)[3], `below ${x}`).toBe(255);
    }
    for (const { at: [left, y], width } of map.ledges!) for (const x of [left + 25, left + width / 2, left + width - 25]) expect(Math.abs(seenTop(ground, x, y - 60)! - y), `ledge at ${x}`).toBeLessThanOrEqual(6);
  });

  it('reaches the wall on both sides, and no farther than a hand past it', () => {
    const { ground } = layGround(hollow(), sheet), row = 660;
    expect(at(ground, 1240 - 24, row)[3]).toBeGreaterThan(200);
    expect(at(ground, 1510 + 24, row)[3]).toBeGreaterThan(200);
    expect(at(ground, 1240 + 12, row)[3]).toBe(0);
    expect(at(ground, 1510 - 12, row)[3]).toBe(0);
    // The wall on the ground stands on ground that goes on behind it.
    for (let x = 2000; x < 2200; x += 5) expect(at(ground, x, 640)[3], `${x}`).toBe(255);
  });

  it('never cuts through a thing that stands out in the painting', async () => {
    // The first castle had iron rings on its wall. A join went through some, and half a ring was left in the stone.
    const { data, info } = await sharp(await paint(guide)).raw().toBuffer({ resolveWithObject: true }), ring: Array<[number, number]> = [];
    const set = (x: number, y: number, rgb: number[]) => rgb.forEach((value, c) => { data[(y * info.width + x) * 3 + c] = value; });
    for (let y = -32; y <= 32; y++) for (let x = -32; x <= 32; x++) if (x * x + y * y <= 32 ** 2 && x * x + y * y >= 23 ** 2) ring.push([x, y]);
    // Stones of many tones with dark joints: a ring differs from them no more than they do from each other.
    SHEET.blocks.forEach(([left, top, wide, high], block) => {
      for (let y = 26; y < high; y++) for (let x = 0; x < wide; x++) {
        const row = Math.floor(y / 62), along = x + row * 71 + block * 37, tone = 34 * Math.sin((Math.floor(along / 118) * 12.9 + row * 78.2 + block * 37.7) * 43.7);
        set(left + x, top + y, y % 62 < 5 || along % 118 < 5 ? [34, 28, 40] : [100 + tone, 84 + tone, 120 + tone]);
      }
      for (const along of [215, 420, 700, 905]) for (const [x, y] of ring) set(left + along + block * 25 + x, top + 120 + y, [124, 112, 40]);
    });
    const rings = await readSheet(await sharp(data, { raw: info }).png().toBuffer()), sizes: number[] = [];
    for (const name of ['one', 'two', 'three']) {
      const { ground } = layGround(hollow({ name, size: [9000, 720], ground: [[[0, 460], [9000, 460]]], ledges: [], things: [], lamps: [], exits: [] }), rings, name), wide = 9000, high = 160, seen = new Uint8Array(wide * high);
      for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) { const [red, green, blue] = at(ground, x, 500 + y); if (green - blue > -4) seen[y * wide + x] = 1; }
      for (let i = 0; i < seen.length; i++) if (seen[i]) {
        const open = [i]; let size = 0; seen[i] = 0;
        while (open.length) { const j = open.pop()!; size++; for (const by of [1, -1, wide, -wide, wide + 1, wide - 1, -wide + 1, -wide - 1]) if (seen[j + by]) { seen[j + by] = 0; open.push(j + by); } }
        sizes.push(size / ring.length);
      }
    }
    expect(sizes.length).toBeGreaterThan(20);
    // A few pixels of a rim are not seen.
    expect(sizes.filter(size => size > 0.03 && size < 0.85).map(size => size.toFixed(2))).toEqual([]);
  });

  it('comes in parts that a phone can load, without a slit between them', () => {
    const { ground, front } = layGround(hollow({ size: [9000, 720], ground: [[[0, 560], [9000, 560]]], ledges: [], exits: [] }), sheet);
    for (const { pixels: { width, height } } of [...ground, ...front]) expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
    for (let x = 0; x < 9000; x += 1) if (at(ground, x, 620)[3] !== 255) throw new Error(`a slit at ${x}`);
  });

  it('lays blades over the feet and nothing higher', () => {
    const { front } = layGround(hollow(), sheet);
    expect(at(front, 300, 562)[3]).toBeGreaterThan(120);
    expect(at(front, 300, 540)[3]).toBe(0);
    expect(at(front, 300, 580)[3]).toBe(0);
    expect(at(front, 1700, 387)[3]).toBeGreaterThan(120);
  });

  it('goes on from one place into the next of the same look', () => {
    // An endless runner strings stretches together in any order.
    const flat = (name: string, size: number): GameSideMap => hollow({ name, size: [size, 720], ground: [[[0, 560], [size, 560]]], ledges: [], exits: [] });
    const one = layGround(flat('one', 2600), sheet, 'one').ground, two = layGround(flat('two', 1900), sheet, 'two').ground;
    const differs = (a: readonly Part[], ax: number, b: readonly Part[], bx: number) => { let sum = 0; for (let y = 580; y < 700; y++) for (const c of [0, 1, 2]) sum += Math.abs(at(a, ax, y)[c]! - at(b, bx, y)[c]!); return sum / 360; };
    const beside = differs(one, 1200, one, 1201);
    expect(differs(one, 2599, two, 0)).toBeLessThan(beside * 2 + 1.5);
    expect(differs(two, 1899, one, 0)).toBeLessThan(beside * 2 + 1.5);
  });

  it('is painted finer for a small world and coarser for a large one', () => {
    const small = hollow({ size: [1920, 360], view: [640, 360], ground: [[[0, 280], [1920, 280]]], ledges: [], exits: [], start: [60, 280] });
    const [part] = layGround(small, sheet).ground;
    expect(part!.pixels.width / part!.width).toBeCloseTo(2, 1);
    expect(at(layGround(small, sheet).ground, 900, 283)[3]).toBe(255);
    expect(at(layGround(small, sheet).ground, 900, 274)[3]).toBeLessThan(255);
  });

  it('gives a ledge that moves a picture of its own', () => {
    const { ground, ledges } = layGround(hollow({ ledges: [{ id: 'lift', at: [1660, 385], width: 270, moves: [[1660, 385], [1660, 200]] }] }), sheet);
    expect(at(ground, 1790, 392)[3]).toBe(0);
    const lift = ledges.lift!;
    expect(lift.left).toBeLessThanOrEqual(0);
    expect(lift.left + lift.width).toBeGreaterThanOrEqual(270);
    expect(at([lift], 135, 6)[3]).toBe(255);
  });

  it('darkens the ground under a prop and lights it beside a lamp', () => {
    const bright = (change: Partial<GameSideMap>, x: number) => { const parts = layGround(hollow(change), sheet).ground; let sum = 0; for (let i = -20; i <= 20; i++) for (let y = 563; y < 575; y++) sum += at(parts, x + i, y)[0]; return sum; };
    const plain = bright({}, 300);
    expect(bright({ things: [{ id: 'stone', at: [300, 560], size: [90, 70] }] }, 300)).toBeLessThan(plain * 0.85);
    expect(bright({ things: [{ id: 'sign', at: [300, 300], size: [90, 70], hangs: true }] }, 300)).toBe(plain);
    expect(bright({ lamps: [{ at: [300, 480], reach: 400 }] }, 300)).toBeGreaterThan(plain * 1.2);
  });
});

describe('a layer far behind', () => {
  const hills = (seed: number, alpha = false) => sharp(Buffer.from(Array.from({ length: 640 * 360 }, (_, i) => {
    const x = i % 640, y = Math.floor(i / 640), top = 180 + 60 * Math.sin(x / 90 + seed) + 20 * Math.sin(x / 31 + seed * 3), land = y > top;
    return land ? [60 + seed * 25, 110 + 20 * Math.sin(x / 20), 90, 255] : [150, 190, 220, alpha ? 0 : 255];
  }).flat()), { raw: { width: 640, height: 360, channels: 4 } }).png().toBuffer();

  it('starts again without a cut, from one painting or several', async () => {
    for (const paintings of [[await hills(1)], [await hills(1), await hills(2), await hills(4)]]) {
      const { width, height, data } = await loopPaintings(paintings, 360);
      expect(height).toBe(360);
      expect(width).toBeGreaterThan(paintings.length * 640 * 0.6);
      const differs = (a: number, b: number) => { let sum = 0; for (let y = 0; y < height; y++) for (const c of [0, 1, 2]) sum += Math.abs(data[(y * width + a) * 4 + c]! - data[(y * width + b) * 4 + c]!); return sum / height; };
      let most = 0;
      for (let x = 1; x < width; x++) most = Math.max(most, differs(x - 1, x));
      expect(differs(width - 1, 0)).toBeLessThanOrEqual(most);
      // Nowhere a jump as between two unlike pictures.
      expect(most).toBeLessThan(45);
    }
  });

  it('keeps see-through sky, and fades into the air', async () => {
    const clear = await loopPaintings([await hills(1, true)], 360);
    expect(clear.data[3]).toBe(0);
    const hazy = await loopPaintings([await hills(1)], 360, { haze: '#345060', fade: 1 }), last = (hazy.height * hazy.width - 1) * 4;
    expect([...hazy.data.subarray(last, last + 3)].map((value, c) => Math.abs(value - [0x34, 0x50, 0x60][c]!))).toEqual([expect.any(Number), expect.any(Number), expect.any(Number)]);
    expect(Math.abs(hazy.data[last]! - 0x34)).toBeLessThan(6);
  });
});
