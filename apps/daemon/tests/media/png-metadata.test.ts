import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { withoutPngMakerChunks } from '../../src/media/png-metadata.js';
import { signedCutout } from './signed-png.js';

describe('withoutPngMakerChunks', () => {
  it('drops credentials and text, and keeps the picture exactly', async () => {
    const signed = await signedCutout('vendor.example Inc.');
    expect(signed.toString('latin1')).toContain('vendor.example');
    const clean = withoutPngMakerChunks(signed)!;
    expect(clean.toString('latin1')).not.toContain('vendor.example');
    expect(clean.toString('latin1')).not.toMatch(/caBX|tEXt|iTXt/);
    const pixels = async (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();
    expect((await pixels(clean)).equals(await pixels(signed))).toBe(true);
    expect(await sharp(clean).metadata()).toMatchObject({ width: 6, height: 4, hasAlpha: true });
    // A file with nothing to drop comes back as it was.
    expect(withoutPngMakerChunks(clean)!.equals(clean)).toBe(true);
  });

  it('refuses what is not a whole PNG', async () => {
    const signed = await signedCutout('x');
    expect(withoutPngMakerChunks(Buffer.from('not a png'))).toBeNull();
    expect(withoutPngMakerChunks(signed.subarray(0, signed.length - 12))).toBeNull(); // no IEND
    expect(withoutPngMakerChunks(signed.subarray(0, 40))).toBeNull(); // a chunk runs past the end
  });
});
