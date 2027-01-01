/**
 * The pictures of an exported web game, packed smaller without changing a pixel.
 * See `export-routes.test.ts` for the files that leave with them.
 */
import { crc32, deflateSync } from 'node:zlib';
import sharp, { type Sharp } from 'sharp';
import { describe, expect, it } from 'vitest';
import { packedPicture as pack } from '../../src/game/export-pictures.js';

/** As for a Phaser game, which never shows the colours under clear pixels. */
const packedPicture = (png: Buffer) => pack(png, true);

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
/** The same PNG with one more block right after its header. */
const withChunk = (png: Buffer, type: string, data: Buffer) => Buffer.concat([png.subarray(0, 33), chunk(type, data), png.subarray(33)]);
const number = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; };

/** Soft colours everywhere, also under the pixels nobody sees: a game that draws with its own shader reads those at an edge. */
function painted(width = 64, height = 48): { data: Buffer; raw: { width: number; height: number; channels: 4 } } {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const away = Math.hypot(x - width / 2, y - height / 2) / (height / 2);
    data.set([x * 3 % 256, y * 5 % 256, (x + y) * 2 % 256, Math.max(0, Math.min(255, Math.round((1 - away) * 400)))], (y * width + x) * 4);
  }
  return { data, raw: { width, height, channels: 4 } };
}
const png = () => { const { data, raw } = painted(); return sharp(data, { raw }).png().toBuffer(); };
const pixels = (bytes: Buffer) => sharp(bytes).ensureAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
const isWebp = (bytes: Buffer) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';

describe('packing one picture', () => {
  it('makes it smaller and keeps every pixel, the colours under clear pixels included', async () => {
    const before = await png(), after = await packedPicture(before);
    expect(isWebp(after)).toBe(true);
    expect(after.length).toBeLessThan(before.length);
    const { data } = painted();
    expect(data.some((_, at) => at % 4 === 3 && data[at] === 0 && data[at - 1]! > 0)).toBe(true);
    expect((await pixels(after)).data.equals(data)).toBe(true);
  });

  // 2027-01-02: Safari's engine reads those colours from a PNG and gives black from a WebP. three.js
  // blends them into the edge of a picture, where black would show as a dark rim.
  it('leaves a picture with colours under its clear pixels to a game that may show them', async () => {
    const coloured = await png();
    expect(await pack(coloured, false) === coloured).toBe(true);
    const { data, raw } = painted();
    for (let at = 0; at < data.length; at += 4) if (!data[at + 3]) data.fill(0, at, at + 3);
    expect(isWebp(await pack(await sharp(data, { raw }).png().toBuffer(), false))).toBe(true);
    expect(isWebp(await pack(await sharp(data, { raw }).removeAlpha().png().toBuffer(), false))).toBe(true);
  });

  it.each([
    ['without transparency', (image: Sharp) => image.removeAlpha().png()],
    ['with a palette', (image: Sharp) => image.png({ palette: true, colours: 32 })],
    ['in grey', (image: Sharp) => image.removeAlpha().greyscale().png()],
    ['interlaced', (image: Sharp) => image.png({ progressive: true })],
  ])('keeps the pixels of a picture %s', async (_, encode) => {
    const { data, raw } = painted(200, 160);
    const before = await encode(sharp(data, { raw })).toBuffer(), after = await packedPicture(before);
    expect(isWebp(after)).toBe(true);
    const [one, two] = [await pixels(before), await pixels(after)];
    expect(two.info).toMatchObject({ width: one.info.width, height: one.info.height });
    expect(two.data.equals(one.data)).toBe(true);
  });

  it('packs a picture that only says how large it prints or that its colours are the usual ones', async () => {
    const plain = await png();
    for (const marked of [withChunk(plain, 'pHYs', Buffer.concat([number(2835), number(2835), Buffer.from([1])])),
      withChunk(withChunk(plain, 'sRGB', Buffer.from([0])), 'gAMA', number(45455)), withChunk(plain, 'gAMA', number(45455))]) {
      expect(isWebp(await packedPicture(marked))).toBe(true);
    }
  });

  it('leaves a picture as it is that carries more than its pixels', async () => {
    const plain = await png();
    const { data, raw } = painted();
    const kept: Record<string, Buffer> = {
      'its own brightness': withChunk(plain, 'gAMA', number(100000)),
      'its own colours': withChunk(plain, 'cHRM', Buffer.alloc(32, 1)),
      'moving frames': withChunk(plain, 'acTL', Buffer.concat([number(2), number(0)])),
      'where it comes from': withChunk(plain, 'caBX', Buffer.from('manifest')),
      'a note': withChunk(plain, 'tEXt', Buffer.from('Author\0somebody', 'latin1')),
      'something behind its end': Buffer.concat([plain, Buffer.from('level data')]),
      'finer colours': await sharp(data, { raw }).toColourspace('rgb16').png().toBuffer(),
    };
    for (const [what, bytes] of Object.entries(kept)) expect(await packedPicture(bytes) === bytes, what).toBe(true);
  });

  it('leaves alone what it cannot read or cannot make smaller', async () => {
    const plain = await png();
    const dot = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
    // WebP ends at 16383 pixels a side.
    const long = await sharp({ create: { width: 16_400, height: 2, channels: 3, background: 'red' } }).png().toBuffer();
    const broken = Buffer.concat([plain.subarray(0, 33), chunk('IDAT', deflateSync(Buffer.alloc(5))), chunk('IEND', Buffer.alloc(0))]);
    for (const bytes of [Buffer.alloc(0), Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('not a picture'), plain.subarray(0, 200), long, broken,
      await sharp(plain).webp().toBuffer()]) expect(await packedPicture(bytes) === bytes).toBe(true);
    expect((await packedPicture(dot)).length).toBeLessThanOrEqual(dot.length);
  });
});
